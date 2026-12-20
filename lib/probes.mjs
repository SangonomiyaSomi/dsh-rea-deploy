import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ENGINE_CATALOG,
  describePlatforms,
  getCatalogEntry,
  hostKey,
  platformApplies,
  VISIBLE_ENGINE_CATALOG,
} from './catalog.mjs';
import { ENGINE_REGISTRY_FORMAT } from './constants.mjs';
import { deployPaths, legacyPowerpackDataDir, resolveDeployHome } from './paths.mjs';
import {
  DeployError,
  errorText,
  findInPath,
  nonBlank,
  readJsonFile,
  runSync,
  sha256FileSync,
  writeJsonAtomicSync,
} from './util.mjs';

const isWin = process.platform === 'win32';
const exe = isWin ? '.exe' : '';

function normKey(value) {
  const resolved = path.resolve(value);
  return isWin ? resolved.toLowerCase() : resolved;
}

function pathKeyOf(env) {
  return Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
}

function getPathValue(env) {
  return String(env[pathKeyOf(env)] ?? '');
}

function expand(value, env) {
  let text = String(value).trim().replace(/^"(.*)"$/, '$1');
  if (text === '~') return os.homedir();
  if (text.startsWith('~/') || text.startsWith('~\\')) text = path.join(os.homedir(), text.slice(2));
  text = text.replace(/%([^%]+)%/g, (whole, name) => {
    const key = Object.keys(env).find((entry) => entry.toLowerCase() === name.toLowerCase());
    return key && typeof env[key] === 'string' ? env[key] : whole;
  });
  return text;
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function isDir(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function subdirs(parent, pattern) {
  try {
    return fs.readdirSync(parent, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && pattern.test(entry.name))
      .map((entry) => path.join(parent, entry.name))
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

export function readEngineRegistry(home) {
  const file = deployPaths(home).engineRegistryFile;
  const raw = readJsonFile(file);
  if (!raw || typeof raw !== 'object' || raw.format !== ENGINE_REGISTRY_FORMAT || typeof raw.engines !== 'object') {
    return { format: ENGINE_REGISTRY_FORMAT, engines: {} };
  }
  return { format: ENGINE_REGISTRY_FORMAT, engines: { ...raw.engines } };
}

export function writeEngineRegistry(home, registry) {
  writeJsonAtomicSync(deployPaths(home).engineRegistryFile, {
    format: ENGINE_REGISTRY_FORMAT,
    updatedAt: new Date().toISOString(),
    engines: registry.engines,
  });
}

function legacyRecords(env) {
  const dir = legacyPowerpackDataDir(env);
  if (!dir) return [];
  const json = readJsonFile(path.join(dir, 'engines.json'));
  return Array.isArray(json?.engines) ? json.engines : [];
}

function legacyPath(env, id) {
  return legacyRecords(env).find((record) => record?.id === id && nonBlank(record.path))?.path;
}

function addCandidate(list, value, source, env, kind = 'file') {
  if (!nonBlank(value)) return;
  const text = expand(value, env);
  if (!path.isAbsolute(text)) return;
  const target = kind === 'launcher-dir' ? text : text;
  const key = `${kind}:${normKey(target)}`;
  if (list.some((item) => `${item.kind}:${normKey(item.path)}` === key)) return;
  list.push({ path: target, source, kind });
}

function firstExisting(list, env, kind = 'file') {
  for (const raw of list) {
    if (!nonBlank(raw)) continue;
    const file = expand(raw, env);
    if ((kind === 'dir' ? isDir(file) : fs.existsSync(file))) addCandidate(list, file, 'auto', env, kind);
  }
}

export function managedEngineDir(home, id) {
  const directory = id === 'tshark' || id === 'capinfos' ? 'wireshark' : id;
  return path.join(deployPaths(home).enginesDir, directory);
}

export function apktoolLauncherName() {
  return isWin ? 'apktool.cmd' : 'apktool.sh';
}

function candidatesFor(id, env, home, registry) {
  const list = [];
  const entry = getCatalogEntry(id);
  const managed = managedEngineDir(home, id);
  const envValue = entry?.envVar ? env[entry.envVar] : undefined;
  const envExists = nonBlank(envValue);
  // An explicit environment path is preferred, but only if it validates.
  if (envExists) addCandidate(list, envValue, 'environment', env, entry?.envKind ?? 'file');
  addCandidate(list, registry.engines[id]?.path, 'registry', env, entry?.envKind ?? 'file');
  addCandidate(list, legacyPath(env, id), 'legacy-powerpack', env, entry?.envKind ?? 'file');
  const addFound = (names, source, kind = 'file') => {
    const found = findInPath(names, env);
    if (found) addCandidate(list, found, source, env, kind);
  };
  switch (id) {
    case 'java': {
      const javac = findInPath(isWin ? ['javac.exe', 'javac'] : ['javac'], env);
      if (javac) addCandidate(list, path.dirname(path.dirname(javac)), 'PATH', env, 'dir');
      if (isWin) {
        const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs')].filter(Boolean);
        for (const root of roots) {
          for (const parent of [path.join(root, 'Eclipse Adoptium'), path.join(root, 'Java'), path.join(root, 'Microsoft'), path.join(root, 'Zulu'), path.join(root, 'BellSoft'), path.join(root, 'Amazon Corretto')]) {
            for (const dir of subdirs(parent, /jdk|java/i)) addCandidate(list, dir, 'auto', env, 'dir');
          }
        }
      } else {
        for (const dir of ['/usr/lib/jvm', '/opt/homebrew/opt', '/Library/Java/JavaVirtualMachines']) {
          for (const item of subdirs(dir, /jdk|java|temurin|openjdk/i)) addCandidate(list, dir === '/opt/homebrew/opt' ? path.join(item, 'libexec/openjdk.jdk/Contents/Home') : item, 'auto', env, 'dir');
        }
      }
      break;
    }
    case 'python': {
      addFound(isWin ? ['python.exe', 'python3.exe'] : ['python3', 'python'], 'PATH');
      if (isWin) {
        for (const root of [env.ProgramFiles, env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs')].filter(Boolean)) {
          for (const dir of subdirs(root, /^Python\s*\d|^Python3\d/i)) addCandidate(list, path.join(dir, 'python.exe'), 'auto', env);
          try {
            for (const dir of subdirs(path.join(root, 'Python'), /^Python3/i)) addCandidate(list, path.join(dir, 'python.exe'), 'auto', env);
          } catch {}
        }
      } else {
        for (const p of ['/usr/bin/python3', '/usr/local/bin/python3', '/opt/homebrew/bin/python3']) addCandidate(list, p, 'auto', env);
      }
      break;
    }
    case 'dotnet': {
      addFound(isWin ? ['dotnet.exe', 'dotnet'] : ['dotnet'], 'PATH');
      if (isWin && env.ProgramFiles) addCandidate(list, path.join(env.ProgramFiles, 'dotnet', 'dotnet.exe'), 'auto', env);
      break;
    }
    case 'ghidra': {
      if (isWin) {
        for (const root of [env.ProgramFiles, env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs'), 'C:\\', 'D:\\tools', path.join(os.homedir(), 'Downloads')].filter(Boolean)) {
          for (const dir of subdirs(root, /^ghidra/i)) addCandidate(list, dir, 'auto', env, 'dir');
        }
      } else {
        for (const dir of ['/opt', '/usr/local', '/Applications', path.join(os.homedir(), 'tools')]) {
          for (const item of subdirs(dir, /ghidra/i)) addCandidate(list, item, 'auto', env, 'dir');
        }
      }
      break;
    }
    case 'ida': {
      addCandidate(list, path.join(os.homedir(), '.dsh', 'ida-mcp.json'), 'auto', env);
      break;
    }
    case 'hopper': {
      addFound(['hopper'], 'PATH');
      if (process.platform === 'darwin') addCandidate(list, '/Applications/Hopper Disassembler v4.app/Contents/MacOS/hopper', 'auto', env);
      break;
    }
    case 'kuna': {
      addFound(['kuna'], 'PATH');
      addCandidate(list, path.join(os.homedir(), '.local/bin/kuna'), 'auto', env);
      break;
    }
    case 'jadx': {
      addCandidate(list, path.join(managed, 'jadx-headless-mcp-0.8.0-all.jar'), 'managed', env);
      const legacyDir = legacyPowerpackDataDir(env);
      if (legacyDir) {
        try {
          for (const name of fs.readdirSync(path.join(legacyDir, 'engines', 'jadx'))) {
            if (name.startsWith('jadx-headless-mcp-') && name.endsWith('.jar')) addCandidate(list, path.join(legacyDir, 'engines', 'jadx', name), 'legacy-powerpack', env);
          }
        } catch {}
      }
      break;
    }
    case 'apktool': {
      addCandidate(list, path.join(managed, apktoolLauncherName()), 'managed', env);
      const legacyDir = legacyPowerpackDataDir(env);
      if (legacyDir) addCandidate(list, path.join(legacyDir, 'engines', 'apktool', 'apktool.cmd'), 'legacy-powerpack', env);
      addFound(isWin ? ['apktool.bat', 'apktool.cmd'] : ['apktool'], 'PATH');
      break;
    }
    case 'adb': {
      addCandidate(list, path.join(managed, 'platform-tools', `adb${exe}`), 'managed', env);
      addFound(isWin ? ['adb.exe'] : ['adb'], 'PATH');
      for (const root of [env.ANDROID_HOME, env.ANDROID_SDK_ROOT, env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Android', 'Sdk'), env['ProgramFiles(x86)'] && path.join(env['ProgramFiles(x86)'], 'Android', 'android-sdk')]) {
        if (root) addCandidate(list, path.join(root, 'platform-tools', `adb${exe}`), 'auto', env);
      }
      break;
    }
    case 'wabt': {
      addCandidate(list, path.join(managed, 'bin'), 'managed', env, 'dir');
      addCandidate(list, path.join(managed, 'wabt-1.0.42', 'bin'), 'managed', env, 'dir');
      const legacyDir = legacyPowerpackDataDir(env);
      if (legacyDir) {
        addCandidate(list, path.join(legacyDir, 'engines', 'wabt', 'bin'), 'legacy-powerpack', env, 'dir');
        addCandidate(list, path.join(legacyDir, 'engines', 'wabt'), 'legacy-powerpack', env, 'dir');
      }
      addFound(isWin ? ['wasm2wat.exe'] : ['wasm2wat'], 'PATH');
      break;
    }
    case 'frida':
    case 'mitmproxy': {
      const pythonCandidates = candidatesFor('python', env, home, registry);
      const seen = new Set();
      for (const python of pythonCandidates.slice(0, 4)) {
        for (const dir of pythonScriptDirs(python.path, env)) {
          if (seen.has(normKey(dir))) continue;
          seen.add(normKey(dir));
          const script = id === 'frida' ? (isWin ? 'frida-ps.exe' : 'frida-ps') : (isWin ? 'mitmdump.exe' : 'mitmdump');
          addCandidate(list, path.join(dir, script), 'python-scripts', env);
        }
      }
      addFound(isWin ? [`${id === 'frida' ? 'frida-ps' : 'mitmdump'}.exe`] : [id === 'frida' ? 'frida-ps' : 'mitmdump'], 'PATH');
      break;
    }
    case 'ilspy': {
      const toolsRoot = path.join(os.homedir(), '.dotnet', 'tools', '.store', 'ilspycmd');
      const findApphost = (dir, depth) => {
        if (depth > 6) return [];
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
        const found = [];
        for (const item of entries) {
          const full = path.join(dir, item.name);
          if (item.isDirectory()) found.push(...findApphost(full, depth + 1));
          else if (item.isFile() && (item.name === `ilspycmd${exe}` || (!isWin && item.name === 'ilspycmd'))) found.push(full);
        }
        return found;
      };
      for (const apphost of findApphost(toolsRoot, 0)) addCandidate(list, apphost, 'auto', env);
      addFound(isWin ? ['ilspycmd.exe', 'ilspycmd.cmd', 'ilspycmd'] : ['ilspycmd'], 'PATH');
      addCandidate(list, path.join(os.homedir(), '.dotnet', 'tools', `ilspycmd${exe}`), 'auto', env);
      if (isWin) addCandidate(list, path.join(os.homedir(), '.dotnet', 'tools', 'ilspycmd.cmd'), 'auto', env);
      break;
    }
    case 'rizin': {
      addFound(isWin ? ['rizin.exe', 'rizin'] : ['rizin'], 'PATH');
      if (isWin && env.ProgramFiles) {
        addCandidate(list, path.join(env.ProgramFiles, 'Rizin', 'bin', 'rizin.exe'), 'auto', env);
        addCandidate(list, path.join(env.ProgramFiles, 'Rizin', 'rizin.exe'), 'auto', env);
      } else {
        for (const p of ['/usr/bin/rizin', '/usr/local/bin/rizin', '/opt/homebrew/bin/rizin']) addCandidate(list, p, 'auto', env);
      }
      break;
    }
    case 'objdump': {
      addCandidate(list, path.join(managed, `objdump${exe}`), 'managed', env);
      addFound(isWin ? ['objdump.exe'] : ['objdump'], 'PATH');
      if (isWin) {
        const local = env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
        for (const suffix of ['ucrt64\\bin\\objdump.exe', 'mingw64\\bin\\objdump.exe', 'usr\\bin\\objdump.exe']) addCandidate(list, path.join(local, 'Programs', 'MSYS2', suffix), 'auto', env);
        for (const root of [env.ProgramFiles, env['ProgramFiles(x86)']].filter(Boolean)) {
          for (const suffix of ['Git\\usr\\bin\\objdump.exe', 'Git\\mingw64\\bin\\objdump.exe', 'msys64\\ucrt64\\bin\\objdump.exe', 'msys64\\mingw64\\bin\\objdump.exe', 'msys64\\usr\\bin\\objdump.exe']) addCandidate(list, path.join(root, suffix), 'auto', env);
        }
      }
      break;
    }
    case 'tshark':
    case 'capinfos': {
      const name = id === 'tshark' ? 'tshark' : 'capinfos';
      addCandidate(list, path.join(managed, `${name}${exe}`), 'managed', env);
      addFound(isWin ? [`${name}.exe`, name] : [name], 'PATH');
      if (isWin && env.ProgramFiles) addCandidate(list, path.join(env.ProgramFiles, 'Wireshark', `${name}.exe`), 'auto', env);
      break;
    }
    case 'browser': {
      if (isWin) {
        for (const base of [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA].filter(Boolean)) {
          addCandidate(list, path.join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), 'auto', env);
          addCandidate(list, path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'), 'auto', env);
          addCandidate(list, path.join(base, 'Chromium', 'Application', 'chrome.exe'), 'auto', env);
        }
      } else if (process.platform === 'darwin') {
        for (const p of ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']) addCandidate(list, p, 'auto', env);
      } else {
        for (const name of ['microsoft-edge', 'google-chrome', 'chromium', 'chromium-browser']) addFound([name], 'PATH');
      }
      break;
    }
    default: {
      if (entry?.envKind === 'dir') addCandidate(list, managed, 'managed', env, 'dir');
      else addCandidate(list, managed, 'managed', env);
      addFound([id], 'PATH');
    }
  }
  return list;
}

export function pythonScriptDirs(pythonExe, env) {
  const dirs = [];
  const add = (dir) => {
    if (nonBlank(dir) && !dirs.some((existing) => normKey(existing) === normKey(dir))) dirs.push(path.resolve(dir));
  };
  if (isWin) {
    add(path.join(path.dirname(pythonExe), 'Scripts'));
    const base = runSync(pythonExe, ['-m', 'site', '--user-base'], { env, timeoutMs: 8000 });
    if (base.ok) add(path.join(base.stdout.trim(), 'Scripts'));
    if (env.APPDATA) {
      const versionDir = subdirs(path.join(env.APPDATA, 'Python'), /^Python3\d+$/);
      for (const dir of versionDir) add(path.join(dir, 'Scripts'));
      try {
        const baseName = path.basename(path.dirname(pythonExe)).match(/(Python3\d+)/i)?.[1];
        if (baseName) add(path.join(env.APPDATA, 'Python', baseName, 'Scripts'));
      } catch {}
    }
  } else {
    add(path.join(path.dirname(pythonExe), 'bin'));
    const base = runSync(pythonExe, ['-m', 'site', '--user-base'], { env, timeoutMs: 8000 });
    if (base.ok) add(path.join(base.stdout.trim(), 'bin'));
  }
  return dirs;
}

function trimOutput(text, limit = 600) {
  const value = String(text ?? '').trim();
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

function execProbe(command, args, options = {}) {
  const result = runSync(command, args, {
    env: options.env ?? process.env,
    timeoutMs: options.timeoutMs ?? 12000,
    shell: options.shell ?? (isWin && /\.(cmd|bat)$/i.test(command)),
  });
  return { ...result, text: `${result.stdout}\n${result.stderr}`.trim() };
}

function failed(reason, extra = {}) {
  return { ok: false, reason, ...extra };
}

function probeVersionCandidate(id, candidatePath, env) {
  switch (id) {
    case 'java': {
      const root = isDir(candidatePath) ? candidatePath : path.dirname(candidatePath);
      const home = path.basename(root).toLowerCase() === 'bin' ? path.dirname(root) : root;
      const javac = path.join(home, 'bin', `javac${exe}`);
      if (!isFile(javac)) return failed(`javac 不存在：${javac}`);
      const probe = execProbe(javac, ['-version'], { env });
      const version = probe.text.match(/javac\s+(\d+(?:\.\d+)+)/)?.[1];
      if (!probe.ok || !version) return failed(`javac -version 失败：${trimOutput(probe.text || probe.error)}`);
      return { ok: true, path: home, envValue: home, version, detail: trimOutput(probe.text) };
    }
    case 'python': {
      if (!isFile(candidatePath)) return failed('python 可执行文件不存在');
      const probe = execProbe(candidatePath, ['--version'], { env });
      const version = probe.text.match(/Python\s+(\d+\.\d+(?:\.\d+)?)/i)?.[1];
      if (!probe.ok || !version) return failed(`python --version 失败：${trimOutput(probe.text || probe.error)}`);
      const [major, minor] = version.split('.').map(Number);
      if (major !== 3 || minor < 9) return failed(`Python ${version} 不受支持，需要 Python 3.9+`);
      return { ok: true, path: candidatePath, envValue: path.dirname(candidatePath), version, detail: trimOutput(probe.text) };
    }
    case 'dotnet': {
      if (!isFile(candidatePath)) return failed('dotnet 可执行文件不存在');
      const probe = execProbe(candidatePath, ['--version'], { env });
      const version = probe.text.match(/(\d+\.\d+\.\d+(?:\.\d+)?)/)?.[1];
      if (!probe.ok || !version) return failed(`dotnet --version 失败：${trimOutput(probe.text || probe.error)}`);
      return { ok: true, path: candidatePath, envValue: path.dirname(candidatePath), version, detail: trimOutput(probe.text) };
    }
    case 'ghidra': {
      const root = candidatePath;
      if (!isDir(root)) return failed('Ghidra 目录不存在');
      const marker = path.join(root, 'support', isWin ? 'analyzeHeadless.bat' : 'analyzeHeadless');
      if (!isFile(marker)) return failed(`缺少 ${path.relative(root, marker)}，不是 Ghidra 安装根目录`);
      const props = readJsonFile(path.join(root, 'Ghidra', 'application.properties'));
      let version;
      try {
        const text = fs.readFileSync(path.join(root, 'Ghidra', 'application.properties'), 'utf8');
        version = /^application\.version=(.+)$/m.exec(text)?.[1]?.trim();
      } catch {}
      if (!version) return failed('无法从 Ghidra/application.properties 读取 application.version');
      const parsed = version.match(/^(\d+)\.(\d+)/);
      if (!parsed) return failed(`无法解析 Ghidra 版本 ${version}`);
      const major = Number(parsed[1]);
      const minor = Number(parsed[2]);
      if (major < 12 || (major === 12 && minor < 2)) return failed(`Ghidra ${version} 过旧；REA 7.2.0 需要 12.2 或更高的 12.x`);
      return { ok: true, path: root, envValue: root, version, detail: `Ghidra ${version}；标记 ${path.relative(root, marker)} 存在` };
    }
    case 'ida': {
      const file = candidatePath;
      if (!isFile(file)) return failed(`IDA MCP 注册文件不存在：${file}`);
      if (fs.statSync(file).size > 65536) return failed('IDA MCP 注册文件超过 REA 的 64 KiB 限制');
      const config = readJsonFile(file);
      if (!config || typeof config !== 'object') return failed('IDA MCP 注册文件不是有效 JSON');
      if (config.protocol === 'legacy') return failed('protocol: legacy 已被 REA 7.x 移除；请迁移到 native 或 headless 上游');
      if (typeof config.command === 'string' && config.command.length > 0) {
        const commandPath = path.isAbsolute(config.command) ? config.command : findInPath([config.command], env);
        if (!commandPath || !isFile(commandPath)) return failed(`IDA MCP command 不可执行：${config.command}`);
        const mode = typeof config.mode === 'string' ? config.mode : 'headless?';
        if (config.protocol === 'hexrays') {
          if (config.mode !== 'headless') return failed('官方 Hex-Rays 注册需要 mode: "headless"');
          return { ok: true, path: file, envValue: file, version: 'hexrays-ida-mcp', detail: `上游命令 ${commandPath}；mode=${config.mode} protocol=hexrays` };
        }
        if (config.protocol === undefined && config.mode === 'headless') {
          return { ok: true, path: file, envValue: file, version: 'ida-pro-mcp-supervisor', detail: `上游命令 ${commandPath}；无头数据库监督器模式` };
        }
        if (config.protocol === 'native') {
          return { ok: true, path: file, envValue: file, version: 'native-ida-mcp', detail: `上游命令 ${commandPath}；protocol=native` };
        }
        return failed('无法识别 IDA MCP 模式：需要 headless + hexrays、headless 数据库监督器，或 attached + native');
      }
      if (typeof config.url === 'string') {
        if (config.protocol !== 'native') return failed('URL 形式的附加注册需要 protocol: "native"');
        return { ok: true, path: file, envValue: file, version: 'native-ida-mcp', detail: `附加端点 ${config.url}` };
      }
      return failed('IDA MCP 注册缺少 command 或 url');
    }
    case 'jadx': {
      if (!isFile(candidatePath)) return failed('JADX headless MCP JAR 不存在');
      let actual;
      try {
        actual = sha256FileSync(candidatePath);
      } catch (error) {
        return failed(`无法读取 JADX JAR：${errorText(error)}`);
      }
      const expected = getCatalogEntry('jadx').install.sha256;
      if (actual !== expected) {
        const named = path.basename(candidatePath).match(/jadx-headless-mcp-(\d+\.\d+\.\d+)-all\.jar/)?.[1];
        return failed(`${named ? `发现 jadx-headless-mcp ${named}` : 'JAR'}，但 SHA-256 不匹配 REA 7.2.0 要求的 0.8.0 固定构建（实际 ${actual.slice(0, 12)}…）`, { sha256: actual });
      }
      return { ok: true, path: candidatePath, envValue: candidatePath, version: '0.8.0', sha256: actual, digestVerified: true, detail: `SHA-256 与 REA 7.2.0 固定的 0.8.0 发布一致` };
    }
    case 'apktool': {
      if (!isFile(candidatePath)) return failed('Apktool 启动器不存在');
      const probe = execProbe(candidatePath, ['--version'], { env });
      const version = probe.text.match(/\b([23]\.\d+\.\d+)\b/)?.[1];
      if (!probe.ok || !version) return failed(`Apktool 启动器探测失败：${trimOutput(probe.text || probe.error)}`);
      return { ok: true, path: candidatePath, envValue: candidatePath, version, detail: trimOutput(probe.text) };
    }
    case 'adb': {
      if (!isFile(candidatePath)) return failed('adb 可执行文件不存在');
      const probe = execProbe(candidatePath, ['version'], { env });
      const version = probe.text.match(/Android Debug Bridge version\s+(\S+)/)?.[1];
      if (!probe.ok || !version) return failed(`adb version 探测失败：${trimOutput(probe.text || probe.error)}`);
      return { ok: true, path: candidatePath, envValue: candidatePath, version, detail: trimOutput(probe.text) };
    }
    case 'wabt': {
      let root = candidatePath;
      if (!isDir(root)) return failed('WABT 目录不存在');
      if (!isFile(path.join(root, `wasm2wat${exe}`))) {
        const nested = path.join(root, 'bin');
        if (isFile(path.join(nested, `wasm2wat${exe}`))) root = nested;
        else return failed(`未找到 wasm2wat${exe}（需要指向含它的 bin 目录）`);
      }
      const probe = execProbe(path.join(root, `wasm2wat${exe}`), ['--version'], { env });
      const version = probe.text.match(/(\d+\.\d+\.\d+)/)?.[1];
      if (!probe.ok || !version) return failed(`wasm2wat --version 失败：${trimOutput(probe.text || probe.error)}`);
      const parsed = version.split('.').map(Number);
      if (!(parsed[0] === 1 && parsed[1] === 0 && parsed[2] >= 42)) return failed(`WABT ${version} 不在 REA 接受的 >=1.0.42 <1.1.0 范围`);
      return { ok: true, path: root, envValue: root, version, detail: trimOutput(probe.text) };
    }
    case 'frida': {
      if (!isFile(candidatePath)) return failed('Frida 命令行入口不存在');
      const probe = execProbe(candidatePath, ['--version'], { env });
      const version = probe.text.match(/(\d+\.\d+\.\d+(?:\.\d+)?)/)?.[1];
      if (!probe.ok || !version) return failed(`frida-ps --version 失败：${trimOutput(probe.text || probe.error)}`);
      return { ok: true, path: candidatePath, envValue: path.dirname(candidatePath), version, detail: trimOutput(probe.text) };
    }
    case 'mitmproxy': {
      if (!isFile(candidatePath)) return failed('mitmdump 可执行文件不存在');
      const probe = execProbe(candidatePath, ['--version'], { env });
      const version = probe.text.match(/Mitmproxy:\s*([0-9][^\s]*)/i)?.[1];
      if (!probe.ok || !version) return failed(`mitmdump --version 失败：${trimOutput(probe.text || probe.error)}`);
      return { ok: true, path: candidatePath, envValue: candidatePath, version, detail: trimOutput(probe.text) };
    }
    case 'ilspy': {
      if (!isFile(candidatePath)) return failed('ilspycmd 启动器不存在');
      if (/\.(cmd|bat|ps1)$/i.test(candidatePath)) {
        return failed('这只是 dotnet tool 生成的 shell shim；REA doctor 拒绝 .cmd，REA_ILSPY_CMD_PATH 必须指向 ilspycmd.exe 实际 apphost（通常位于 ~/.dotnet/tools/.store/ilspycmd/.../tools/any/*/ilspycmd.exe）');
      }
      const probe = execProbe(candidatePath, ['--version'], { env });
      const version = probe.text.match(/(\d+\.\d+\.\d+(?:\.\d+)?)/)?.[1];
      if (!probe.ok || !version) return failed(`ilspycmd --version 失败：${trimOutput(probe.text || probe.error)}`);
      return { ok: true, path: candidatePath, envValue: candidatePath, version, detail: trimOutput(probe.text) };
    }
    case 'rizin': {
      if (!isFile(candidatePath)) return failed('rizin 可执行文件不存在');
      const probe = execProbe(candidatePath, ['-v'], { env });
      const version = probe.text.match(/rizin\s+(\d+(?:\.\d+)+)/i)?.[1];
      if (!probe.ok || !version) return failed(`rizin -v 失败：${trimOutput(probe.text || probe.error)}`);
      return { ok: true, path: candidatePath, envValue: candidatePath, version, detail: trimOutput(probe.text) };
    }
    case 'objdump': {
      if (!isFile(candidatePath)) return failed('objdump 可执行文件不存在');
      const probe = execProbe(candidatePath, ['--version'], { env });
      if (!probe.ok || !/GNU objdump/i.test(probe.text)) return failed(`不是可用的 GNU objdump：${trimOutput(probe.text || probe.error)}`);
      const version = probe.text.match(/GNU objdump[^\d]*(\d+(?:\.\d+)+)/)?.[1];
      return { ok: true, path: candidatePath, envValue: candidatePath, version: version ?? 'GNU objdump', detail: trimOutput(probe.text) };
    }
    case 'tshark':
    case 'capinfos': {
      if (!isFile(candidatePath)) return failed(`${id} 可执行文件不存在`);
      const probe = execProbe(candidatePath, ['--version'], { env, timeoutMs: 15000 });
      const version = probe.text.match(/(?:TShark|Capinfos)[^\d]{0,30}(\d+\.\d+(?:\.\d+)?)/i)?.[1];
      if (!probe.ok || !version) return failed(`${id} --version 失败：${trimOutput(probe.text || probe.error)}`);
      const major = Number(version.split('.')[0]);
      if (major < 4 || major > 5) return failed(`${id} ${version} 不受支持；REA 需要 Wireshark 4.x 或 5.x`);
      return { ok: true, path: candidatePath, envValue: candidatePath, version, detail: trimOutput(probe.text) };
    }
    case 'browser': {
      if (!isFile(candidatePath)) return failed('浏览器可执行文件不存在');
      const base = path.basename(candidatePath).toLowerCase();
      if (!/^(msedge|chrome|chromium|brave)(\.exe)?$/.test(base)) return failed('不是受支持的 Chromium 系浏览器可执行文件');
      return { ok: true, path: candidatePath, envValue: candidatePath, version: null, detail: '已发现 Chromium 系浏览器（版本未探测）' };
    }
    default:
      return failed(`此宿主暂不支持 ${id} 的可执行探测`);
  }
}

export function probeEngine(id, candidatePath, env = process.env) {
  const entry = getCatalogEntry(id);
  if (!entry) return failed(`未知引擎 id：${id}`);
  if (!platformApplies(entry, process.platform)) {
    return failed(`REA 不支持在当前系统 ${describePlatforms([process.platform])} 使用 ${entry.name}`, { unsupported: true });
  }
  return probeVersionCandidate(id, candidatePath, env);
}

export function evaluateEngine(entry, env = process.env, home = resolveDeployHome(env)) {
  const applicable = platformApplies(entry, process.platform);
  const registry = readEngineRegistry(home);
  const base = {
    id: entry.id,
    name: entry.name,
    kind: entry.kind,
    tier: entry.tier,
    usage: entry.usage,
    platforms: [...entry.platforms],
    applicableSystems: describePlatforms(entry.platforms),
    hostSystem: describePlatforms([process.platform]),
    applicable,
    envVar: entry.envVar ?? null,
    requires: [...(entry.requires ?? [])],
    docs: entry.docs ?? null,
    pinnedVersion: entry.version ?? null,
  };
  const installAsset = entry.install?.assets ? entry.install.assets[hostKey()] : undefined;
  const installKind = entry.install?.kind;
  const installSupported = Boolean(applicable && entry.install && (
    (installKind === 'archive' && installAsset)
    || ((installKind === 'wireshark-msi' || installKind === 'msys2-packages') && installAsset)
    || installKind === 'file'
    || installKind === 'apktool'
    || (installKind === 'pip' && (entry.install.scripts?.[process.platform] || isWin))
    || (installKind === 'ida-mcp' && (entry.install.scripts?.[process.platform] || isWin))
  ));
  const installInfo = {
    supported: installSupported,
    kind: installKind ?? null,
    hint: entry.installHint ?? null,
    notes: entry.install?.notes ?? null,
  };
  if (!applicable) {
    return {
      ...base,
      status: 'unsupported_platform',
      ok: false,
      path: null,
      version: null,
      source: null,
      envValue: null,
      reason: `${entry.name} 不适用于 ${describePlatforms([process.platform])}；REA 的适用系统为 ${base.applicableSystems}。本插件不会在当前系统安装、探测或注入它。`,
      install: { ...installInfo, supported: false },
    };
  }
  if (entry.id === 'jeb') {
    const configured = nonBlank(env.REA_JEB_MCP_URL);
    return {
      ...base,
      status: 'optional_external',
      ok: false,
      path: configured ? env.REA_JEB_MCP_URL : null,
      version: null,
      source: configured ? 'environment' : null,
      envValue: null,
      reason: configured ? '已设置外部 JEB MCP 地址；服务是否在线由能力体检向 REA 查询。' : '可选外部服务：需自行启动带 MCP 的 JEB；不参与安装计数。',
      install: { ...installInfo, supported: false },
    };
  }
  const candidates = candidatesFor(entry.id, env, home, registry);
  const attempts = [];
  for (const candidate of candidates) {
    const exists = entry.envKind === 'dir' || ['java', 'ghidra', 'wabt', 'apktool', 'ida', 'jadx', 'frida', 'mitmproxy'].includes(entry.id)
      ? isFile(candidate.path) || isDir(candidate.path)
      : fs.existsSync(candidate.path);
    if (!exists) {
      attempts.push({ path: candidate.path, source: candidate.source, ok: false, existed: false, reason: '路径不存在' });
      continue;
    }
    const probe = probeEngine(entry.id, candidate.path, env);
    attempts.push({ path: candidate.path, source: candidate.source, ok: probe.ok, existed: true, reason: probe.ok ? undefined : probe.reason, version: probe.version });
    if (probe.ok) {
      return {
        ...base,
        status: 'ok',
        ok: true,
        path: probe.path,
        version: probe.version ?? null,
        source: candidate.source,
        envValue: entry.envVar ? probe.envValue : null,
        digestVerified: probe.digestVerified === true,
        sha256: probe.sha256 ?? null,
        detail: probe.detail ?? null,
        reason: null,
        attempts: attempts.length > 1 ? attempts : undefined,
        install: installInfo,
      };
    }
  }
  const explicit = attempts.find((attempt) => attempt.source === 'environment' || attempt.source === 'registry');
  const relevant = explicit ?? attempts.find((attempt) => attempt.existed === true);
  const status = relevant ? 'misconfigured' : 'missing';
  let reason;
  if (relevant) reason = `${relevant.path} 未通过验证：${relevant.reason}`;
  else {
    reason = '未发现已安装实例。';
    const missingEnv = attempts.find((attempt) => attempt.source === 'environment' && attempt.existed === false);
    if (missingEnv) reason += ` 环境变量指向不存在的路径：${missingEnv.path}`;
  }
  const manualUnavailable = !installSupported;
  return {
    ...base,
    status,
    ok: false,
    path: relevant?.path ?? null,
    version: null,
    source: relevant?.source ?? null,
    envValue: null,
    reason,
    attempts: attempts.length > 0 ? attempts : undefined,
    remediation: manualUnavailable ? entry.installHint : `运行 rea_deploy_install_engine {"id":"${entry.id}"} 安装，或通过 rea_deploy_import_engine 登记已有安装。`,
    install: installInfo,
  };
}

export function getEngineStatus(options = {}) {
  const env = options.env ?? process.env;
  const home = options.home ?? resolveDeployHome(env);
  const entries = (options.ids ? options.ids.map(getCatalogEntry).filter(Boolean) : VISIBLE_ENGINE_CATALOG);
  const engines = entries.map((entry) => evaluateEngine(entry, env, home));
  const counts = { applicable: 0, ok: 0, missing: 0, misconfigured: 0, unsupported: 0, optionalExternal: 0 };
  for (const engine of engines) {
    if (!engine.applicable) counts.unsupported += 1;
    else if (engine.status === 'optional_external') counts.optionalExternal += 1;
    else {
      counts.applicable += 1;
      if (engine.ok) counts.ok += 1;
      else if (engine.status === 'misconfigured') counts.misconfigured += 1;
      else counts.missing += 1;
    }
  }
  return { home, platform: process.platform, arch: process.arch, engineCount: engines.length, counts, engines };
}

function setPath(env, value) {
  const key = Object.keys(env).find((name) => name.toLowerCase() === 'path') ?? 'PATH';
  env[key] = value;
}

export function composeReaEnv(baseEnv = process.env, options = {}) {
  const home = options.home ?? resolveDeployHome(baseEnv);
  const report = getEngineStatus({ ...options, env: baseEnv, home });
  const env = { ...baseEnv };
  const exported = [];
  const pathPrepend = [];
  for (const engine of report.engines) {
    if (!engine.ok) continue;
    if (engine.envVar && engine.envValue) {
      env[engine.envVar] = engine.envValue;
      exported.push({ id: engine.id, envVar: engine.envVar, value: engine.envValue, source: engine.source });
    }
    const entry = getCatalogEntry(engine.id);
    if (entry?.pathPrepend && engine.envValue) {
      const dir = path.isAbsolute(engine.envValue) && isDir(engine.envValue) ? engine.envValue : path.dirname(engine.envValue);
      const current = getPathValue(env);
      if (!current.split(path.delimiter).some((part) => part && normKey(part) === normKey(dir))) {
        setPath(env, `${dir}${path.delimiter}${current}`);
        pathPrepend.push(dir);
      }
    }
  }
  return { env, exported, pathPrepend, engines: report };
}

export function envPreview(baseEnv = process.env, options = {}) {
  const composed = composeReaEnv(baseEnv, options);
  return {
    exported: composed.exported.map(({ id, envVar, value, source }) => ({ id, envVar, value, source })),
    pathPrepend: composed.pathPrepend,
    note: '这些变量只注入本插件启动的 REA 子进程；不写入注册表或系统环境变量。',
  };
}

export function requireApplicableEngine(id) {
  const entry = getCatalogEntry(id);
  if (!entry) throw new DeployError('UNKNOWN_ENGINE', `未知引擎 id：${JSON.stringify(id)}。可用 id：${VISIBLE_ENGINE_CATALOG.map((item) => item.id).join(', ')}`);
  if (!platformApplies(entry, process.platform)) {
    throw new DeployError('UNSUPPORTED_PLATFORM', `${entry.name} 不属于当前系统 ${describePlatforms([process.platform])} 的 REA 适用工具（适用：${describePlatforms(entry.platforms)}），已拒绝安装与登记。`, {
      id,
      host: process.platform,
      platforms: entry.platforms,
    });
  }
  return entry;
}
