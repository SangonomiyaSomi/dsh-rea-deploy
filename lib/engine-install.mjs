import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { getCatalogEntry, hostKey, platformApplies } from './catalog.mjs';
import { deployPaths, expandHome, resolveDeployHome } from './paths.mjs';
import {
  apktoolLauncherName,
  composeReaEnv,
  evaluateEngine,
  managedEngineDir,
  probeEngine,
  pythonScriptDirs,
  readEngineRegistry,
  requireApplicableEngine,
  writeEngineRegistry,
} from './probes.mjs';
import {
  DeployError,
  errorText,
  findInPath,
  formatBytes,
  hashFile,
  nonBlank,
  removeTree,
  runCapture,
  sha256FileSync,
  timingSafeEqualText,
} from './util.mjs';

function logSafe(log, message) {
  try {
    log?.(message);
  } catch {}
}

function tarCommand(env) {
  return process.platform === 'win32'
    ? path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
    : 'tar';
}

function isPathInside(parent, candidate) {
  if (!nonBlank(candidate)) return false;
  const normalize = (value) => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
  const root = normalize(parent);
  const target = normalize(candidate);
  return target === root || target.startsWith(`${root}${path.sep}`);
}

function findPipScript(id, install, pythonPath, env) {
  const scriptName = install.scripts?.[process.platform] ?? `${id}.exe`;
  for (const dir of pythonScriptDirs(pythonPath, env)) {
    const candidate = path.join(dir, scriptName);
    if (isExecutableFile(candidate)) return { path: candidate, scriptName, searched: pythonScriptDirs(pythonPath, env) };
  }
  const inPath = findInPath([scriptName], env);
  return { path: inPath ?? null, scriptName, searched: pythonScriptDirs(pythonPath, env) };
}

function findIdaInstallation(env) {
  const roots = [];
  const addRoot = (dir) => {
    if (nonBlank(dir) && path.isAbsolute(dir) && !roots.includes(dir)) roots.push(dir);
  };
  addRoot(nonBlank(env.DSH_REA_DEPLOY_IDA_DIR) ? String(env.DSH_REA_DEPLOY_IDA_DIR).trim().replace(/^"(.*)"$/, '$1') : '');
  addRoot(env.IDADIR);
  if (process.platform === 'win32') {
    const parents = [
      env.ProgramFiles,
      env['ProgramFiles(x86)'],
      env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs'),
      env.SystemDrive && `${env.SystemDrive}\\`,
      'C:\\',
      'D:\\',
    ].filter(Boolean);
    for (const parent of new Set(parents)) {
      addRoot(path.join(parent, 'IDA'));
      try {
        for (const item of fs.readdirSync(parent, { withFileTypes: true })) {
          if (item.isDirectory() && /^IDA(\s|_|-|$)/i.test(item.name)) addRoot(path.join(parent, item.name));
        }
      } catch {}
    }
  } else {
    const parents = ['/opt', '/usr/local', '/Applications', path.join(env.HOME || '', 'ida'), path.join(env.HOME || '', 'tools')];
    for (const parent of parents) {
      if (!parent) continue;
      addRoot(parent);
      try {
        for (const item of fs.readdirSync(parent, { withFileTypes: true })) {
          if (item.isDirectory() && /^ida/i.test(item.name)) addRoot(path.join(parent, item.name));
        }
      } catch {}
    }
  }
  for (const root of roots) {
    // Official ida-mcp's headless provider needs both the IDA executable and
    // idalib. Merely finding an unrelated directory named "IDA" is insufficient.
    const hasExe = process.platform === 'win32'
      ? fs.existsSync(path.join(root, 'ida.exe')) || fs.existsSync(path.join(root, 'idat.exe'))
      : fs.existsSync(path.join(root, 'ida')) || fs.existsSync(path.join(root, 'idat'));
    if (hasExe && fs.existsSync(path.join(root, 'idalib.dll'))) return root;
  }
  return null;
}

function findExtractedWireshark(root) {
  const preferred = path.join(root, 'PFiles64', 'Wireshark');
  const queue = [preferred, root];
  const seen = new Set();
  while (queue.length > 0) {
    const dir = queue.shift();
    const key = process.platform === 'win32' ? dir.toLowerCase() : dir;
    if (seen.has(key) || !isExecutableFile(path.join(dir, 'tshark.exe')) || !isExecutableFile(path.join(dir, 'capinfos.exe'))) {
      if (!seen.has(key)) {
        seen.add(key);
        try {
          for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
            if (item.isDirectory()) queue.push(path.join(dir, item.name));
          }
        } catch {}
      }
      continue;
    }
    return dir;
  }
  return null;
}

async function downloadToFile(url, destination, { signal, log } = {}) {
  logSafe(log, `Downloading ${url}`);
  let response;
  try {
    response = await fetch(url, {
      redirect: 'follow',
      signal,
      headers: { 'user-agent': 'dsh-rea-deploy/1.1 (+local DSH plugin)' },
    });
  } catch (error) {
    if (signal?.aborted) throw new DeployError('ABORTED', 'Operation cancelled');
    throw new DeployError('DOWNLOAD_FAILED', `Could not download ${url}: ${errorText(error)}`, { url });
  }
  if (!response.ok) {
    try {
      await response.body?.cancel();
    } catch {}
    throw new DeployError('DOWNLOAD_FAILED', `Download failed with HTTP ${response.status} for ${url}`, { status: response.status, url });
  }
  if (!response.body) throw new DeployError('DOWNLOAD_FAILED', `Download returned no body for ${url}`, { url });
  const totalHeader = response.headers.get('content-length');
  const total = totalHeader ? Number(totalHeader) : undefined;
  let received = 0;
  let lastLogged = 0;
  const counter = new Transform({
    transform(chunk, _encoding, callback) {
      received += chunk.byteLength;
      if (total && received - lastLogged > 16 * 1024 * 1024) {
        lastLogged = received;
        logSafe(log, `Downloaded ${formatBytes(received)} / ${formatBytes(total)}`);
      }
      callback(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(response.body), counter, fs.createWriteStream(destination));
  } catch (error) {
    if (signal?.aborted) throw new DeployError('ABORTED', 'Operation cancelled');
    throw new DeployError('DOWNLOAD_FAILED', `Download interrupted for ${url}: ${errorText(error)}`, { url, received });
  }
  return { bytes: fs.statSync(destination).size, sha256: await hashFile(destination, 'sha256', 'hex') };
}

function registrySet(home, id, record) {
  const registry = readEngineRegistry(home);
  registry.engines[id] = record;
  writeEngineRegistry(home, registry);
}

function registryDelete(home, id) {
  const registry = readEngineRegistry(home);
  const existed = Object.prototype.hasOwnProperty.call(registry.engines, id);
  delete registry.engines[id];
  if (existed) writeEngineRegistry(home, registry);
  return existed;
}

function dependencyReport(entry, env, home) {
  const missing = [];
  for (const id of entry.requires ?? []) {
    const dependency = getCatalogEntry(id);
    if (!dependency) continue;
    const status = evaluateEngine(dependency, env, home);
    if (!status.ok) missing.push({ id, name: dependency.name, reason: status.reason ?? status.status });
  }
  return missing;
}

function requireDependencies(entry, env, home) {
  const missing = dependencyReport(entry, env, home);
  if (missing.length > 0) {
    throw new DeployError('DEPENDENCY_MISSING', `${entry.name} 需要先就绪：${missing.map((item) => item.name).join('、')}。`, { missing });
  }
}

export async function installEngine(id, options = {}) {
  const env = options.env ?? process.env;
  const home = options.home ?? resolveDeployHome(env);
  const log = options.log ?? (() => {});
  const signal = options.signal;
  const startedAt = Date.now();
  const entry = requireApplicableEngine(id);
  if (id === 'jeb') {
    throw new DeployError('MANUAL_INSTALL_REQUIRED', `${entry.name} 是需要商业许可的外部服务，本插件不安装。${entry.installHint}`, { id });
  }
  if (!entry.install) {
    throw new DeployError('MANUAL_INSTALL_REQUIRED', `${entry.name} 需要按上游说明安装，本插件不自动下载。${entry.installHint}`, { id, docs: entry.docs });
  }
  const before = evaluateEngine(entry, env, home);
  if (before.ok) {
    return {
      ok: true,
      id,
      changed: false,
      status: 'already_installed',
      version: before.version,
      path: before.path,
      source: before.source,
      envVar: before.envVar,
      message: `${entry.name} 已就绪，无需重复安装。`,
      elapsedMs: Date.now() - startedAt,
    };
  }
  requireDependencies(entry, env, home);
  const install = entry.install;
  if (install.assets && !install.assets[hostKey()]) {
    throw new DeployError('NO_ARTIFACT_FOR_HOST', `${entry.name} 没有为 ${process.platform}/${process.arch} 提供固定安装产物。${entry.installHint ?? ''}`, {
      id,
      host: hostKey(),
      available: Object.keys(install.assets),
    });
  }
  const paths = deployPaths(home);
  const tmpRoot = path.join(paths.tmpDir, `engine-${id}-${process.pid}-${crypto.randomBytes(5).toString('hex')}`);
  await fsp.mkdir(tmpRoot, { recursive: true });
  const startedAtEntry = Date.now();
  try {
    if (install.kind === 'file' || install.kind === 'apktool') {
      const download = path.join(tmpRoot, install.filename ?? install.jarName);
      const artifact = await downloadToFile(install.url, download, { signal, log });
      if (!timingSafeEqualText(artifact.sha256, install.sha256.toLowerCase())) {
        throw new DeployError('CHECKSUM_MISMATCH', `${entry.name} 下载文件的 SHA-256 与目录固定值不一致，已拒绝安装。`, {
          expected: install.sha256,
          actual: artifact.sha256,
        });
      }
      logSafe(log, `Verified ${path.basename(download)} SHA-256; publishing.`);
      const targetDir = managedEngineDir(home, id);
      await removeTree(targetDir);
      await fsp.mkdir(targetDir, { recursive: true });
      const jarName = install.filename ?? install.jarName;
      const jarTarget = path.join(targetDir, jarName);
      await fsp.rename(download, jarTarget);
      let recordedPath = jarTarget;
      if (install.kind === 'apktool') {
        const launcher = path.join(targetDir, apktoolLauncherName());
        if (process.platform === 'win32') {
          const text = [
            '@echo off',
            'setlocal',
            'if defined JAVA_HOME (',
            '  set "JAVA_EXE=%JAVA_HOME%\\bin\\java.exe"',
            ') else (',
            '  set "JAVA_EXE=java"',
            ')',
            `"%JAVA_EXE%" -jar "%~dp0${jarName}" %*`,
            '',
          ].join('\r\n');
          await fsp.writeFile(launcher, text, 'utf8');
        } else {
          const text = [
            '#!/bin/sh',
            'DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"',
            'if [ -n "$JAVA_HOME" ]; then JAVA="$JAVA_HOME/bin/java"; else JAVA=java; fi',
            `exec "$JAVA" -jar "$DIR/${jarName}" "$@"`,
            '',
          ].join('\n');
          await fsp.writeFile(launcher, text, { encoding: 'utf8', mode: 0o755 });
          await fsp.chmod(launcher, 0o755);
        }
        recordedPath = launcher;
      }
      const probe = probeEngine(id, recordedPath, env);
      if (!probe.ok) {
        await removeTree(targetDir);
        throw new DeployError('INSTALL_VERIFICATION_FAILED', `${entry.name} 安装后探测失败：${probe.reason}`, { id, path: recordedPath });
      }
      registrySet(home, id, {
        source: 'managed',
        path: probe.path,
        envPath: recordedPath,
        version: probe.version ?? entry.version ?? null,
        installedAt: new Date().toISOString(),
        archiveSha256: artifact.sha256,
        artifactSha256: probe.sha256 ?? null,
      });
    } else if (install.kind === 'archive') {
      const asset = install.assets[hostKey()];
      const archiveName = path.basename(new URL(asset.url).pathname) || `${id}.${asset.format}`;
      const archive = path.join(tmpRoot, archiveName);
      const artifact = await downloadToFile(asset.url, archive, { signal, log });
      if (asset.sha256 && !timingSafeEqualText(artifact.sha256, asset.sha256.toLowerCase())) {
        throw new DeployError('CHECKSUM_MISMATCH', `${entry.name} 下载归档的 SHA-256 与目录固定值不一致，已拒绝解包。`, {
          expected: asset.sha256,
          actual: artifact.sha256,
        });
      }
      logSafe(log, `Downloaded ${archiveName} (${formatBytes(artifact.bytes)} sha256 ${artifact.sha256.slice(0, 12)}…). Extracting.`);
      const stage = path.join(tmpRoot, 'extract');
      await fsp.mkdir(stage, { recursive: true });
      const format = asset.format ?? (archiveName.endsWith('.zip') ? 'zip' : 'tar.gz');
      let command;
      let args;
      if (format === 'tar.gz') {
        command = tarCommand(env);
        args = ['-xzf', archive, '-C', stage];
        if (install.stripRoot) args.push('--strip-components=1');
      } else if (format === 'zip') {
        if (process.platform === 'win32' || process.platform === 'darwin') {
          command = process.platform === 'win32' ? tarCommand(env) : 'tar';
          args = ['-xf', archive, '-C', stage];
        } else {
          const unzip = findInPath(['unzip'], env);
          if (unzip) {
            command = unzip;
            args = ['-q', archive, '-d', stage];
          } else {
            command = 'tar';
            args = ['-xf', archive, '-C', stage];
          }
        }
        if (install.stripRoot) args.push('--strip-components=1');
      } else {
        throw new DeployError('UNSUPPORTED_ARCHIVE', `不支持的归档格式：${format}`);
      }
      const extract = await runCapture(command, args, { env, cwd: tmpRoot, timeoutMs: 300000, signal, maxBuffer: 524288 });
      if (!extract.ok) {
        throw new DeployError('EXTRACTION_FAILED', `${entry.name} 归档解包失败。`, { exitCode: extract.exitCode, output: (extract.stderr || extract.stdout).slice(0, 1600) });
      }
      const expectedRel = asset.relativeExecutable ?? (id === 'wabt' ? `bin/wasm2wat${process.platform === 'win32' ? '.exe' : ''}` : undefined);
      if (expectedRel && !fs.existsSync(path.join(stage, ...expectedRel.split('/')))) {
        throw new DeployError('ARCHIVE_LAYOUT_MISMATCH', `${entry.name} 归档解包后缺少预期的 ${expectedRel}；已拒绝登记，实际布局与目录假设不符。`, { expectedRel, topLevel: fs.readdirSync(stage).slice(0, 30) });
      }
      const targetDir = managedEngineDir(home, id);
      await removeTree(targetDir);
      await fsp.mkdir(path.dirname(targetDir), { recursive: true });
      await fsp.rename(stage, targetDir);
      const recordedPath = id === 'wabt' ? path.join(targetDir, 'bin') : path.join(targetDir, ...expectedRel.split('/'));
      if (!isExecutableFile(recordedPath) && id !== 'wabt') {
        throw new DeployError('ARCHIVE_LAYOUT_MISMATCH', `${entry.name} 解包后未找到 ${recordedPath}。`);
      }
      const probe = probeEngine(id, recordedPath, env);
      if (!probe.ok) {
        throw new DeployError('INSTALL_VERIFICATION_FAILED', `${entry.name} 已解包但实测失败：${probe.reason}`, { id, path: recordedPath });
      }
      registrySet(home, id, {
        source: 'managed',
        path: probe.path,
        version: probe.version ?? null,
        installedAt: new Date().toISOString(),
        archiveSha256: artifact.sha256,
        pinnedSha256: asset.sha256 ?? null,
        archiveUrl: asset.url,
      });
    } else if (install.kind === 'ida-mcp') {
      const pythonStatus = evaluateEngine(getCatalogEntry('python'), env, home);
      if (!pythonStatus.ok) throw new DeployError('DEPENDENCY_MISSING', 'IDA 官方 MCP 的自动配置需要可用的 Python；请先安装 Python 3.11+。');
      const idaDir = findIdaInstallation(env);
      if (!idaDir) {
        throw new DeployError('IDA_INSTALLATION_NOT_FOUND', '未找到带 idalib.dll 的 IDA 安装（官方 ida-mcp 需要自备并激活 IDA Pro 9.4+）。请先安装 IDA，或设置 DSH_REA_DEPLOY_IDA_DIR 指向 IDA 安装根目录后重试；本插件不下载 IDA。', { docs: entry.docs });
      }
      logSafe(log, `Installing ${install.package} with ${pythonStatus.path} -m pip; IDA directory ${idaDir}.`);
      const pip = await runCapture(pythonStatus.path, ['-m', 'pip', 'install', '--user', '--upgrade', '--disable-pip-version-check', '--no-input', install.package], {
        env,
        cwd: tmpRoot,
        timeoutMs: 600000,
        signal,
        maxBuffer: 2 * 1024 * 1024,
      });
      if (!pip.ok) {
        throw new DeployError('PIP_FAILED', `pip install ${install.package} 失败。`, { exitCode: pip.exitCode, output: (pip.stderr || pip.stdout).slice(-2400) });
      }
      const located = findPipScript(id, install, pythonStatus.path, env);
      if (!located.path) {
        throw new DeployError('INSTALL_VERIFICATION_FAILED', `pip 返回成功，但找不到官方 MCP 启动器 ${located.scriptName}。`, { python: pythonStatus.path, searched: located.searched, output: (pip.stderr || pip.stdout).slice(-1200) });
      }
      const targetDir = managedEngineDir(home, id);
      await removeTree(targetDir);
      await fsp.mkdir(targetDir, { recursive: true });
      const configPath = path.join(targetDir, 'ida-mcp.json');
      const config = {
        protocol: 'hexrays',
        mode: 'headless',
        command: located.path,
        args: ['stdio', '--agent=rea'],
        env: { IDADIR: idaDir },
      };
      await fsp.writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
      const probe = probeEngine('ida', configPath, env);
      if (!probe.ok) {
        await removeTree(targetDir);
        throw new DeployError('INSTALL_VERIFICATION_FAILED', `已写入官方 ida-mcp 注册，但探测失败：${probe.reason}`, { id, path: configPath });
      }
      registrySet(home, id, {
        source: 'managed',
        path: probe.path,
        envPath: probe.path,
        version: probe.version ?? null,
        installedAt: new Date().toISOString(),
        package: install.package,
        commandPath: located.path,
        idaDir,
      });
      logSafe(log, `Registered official Hex-Rays ida-mcp (${located.path}) for IDA at ${idaDir}.`);
    } else if (install.kind === 'wireshark-msi') {
      const asset = install.assets[hostKey()];
      const archiveName = asset.fileName ?? path.basename(new URL(asset.url).pathname);
      const archive = path.join(tmpRoot, archiveName);
      const artifact = await downloadToFile(asset.url, archive, { signal, log });
      if (!timingSafeEqualText(artifact.sha256, asset.sha256.toLowerCase())) {
        throw new DeployError('CHECKSUM_MISMATCH', `${entry.name} 下载的 Wireshark MSI SHA-256 与目录固定值不一致，已拒绝解包。`, { expected: asset.sha256, actual: artifact.sha256 });
      }
      logSafe(log, `Verified ${archiveName} SHA-256; expanding with Windows Installer.`);
      const stage = path.join(tmpRoot, 'msi-extract');
      await fsp.mkdir(stage, { recursive: true });
      const msiexec = path.join(env.SystemRoot || env.windir || 'C:\\Windows', 'System32', 'msiexec.exe');
      const extract = await runCapture(msiexec, ['/a', archive, '/qn', '/norestart', `TARGETDIR=${stage}`], {
        env,
        cwd: tmpRoot,
        timeoutMs: 300000,
        signal,
        maxBuffer: 2 * 1024 * 1024,
      });
      if (!extract.ok) {
        throw new DeployError('MSI_EXTRACTION_FAILED', `${entry.name} 的 Wireshark MSI 管理员展开失败。`, { exitCode: extract.exitCode, signal: extract.signal, output: (extract.stderr || extract.stdout || extract.error || '').slice(0, 1600) });
      }
      const extracted = findExtractedWireshark(stage);
      if (!extracted) {
        throw new DeployError('MSI_LAYOUT_MISMATCH', `${entry.name} 的 MSI 已展开，但未找到同时含 tshark.exe 与 capinfos.exe 的目录；已拒绝登记。`, { files: fs.readdirSync(stage).slice(0, 30) });
      }
      const targetDir = managedEngineDir(home, id);
      await removeTree(targetDir);
      await fsp.mkdir(path.dirname(targetDir), { recursive: true });
      await fsp.rename(extracted, targetDir);
      const members = install.suiteMembers ?? [id];
      const probes = new Map();
      for (const member of members) {
        const executable = path.join(targetDir, `${member}.exe`);
        const probe = probeEngine(member, executable, env);
        if (!probe.ok) {
          await removeTree(targetDir);
          throw new DeployError('INSTALL_VERIFICATION_FAILED', `${entry.name} 已解包，但 ${member} 实测失败：${probe.reason}`, { id: member, path: executable });
        }
        probes.set(member, probe);
      }
      const installedAt = new Date().toISOString();
      for (const member of members) {
        const probe = probes.get(member);
        registrySet(home, member, {
          source: 'managed',
          path: probe.path,
          version: probe.version ?? null,
          installedAt,
          archiveSha256: artifact.sha256,
          pinnedSha256: asset.sha256,
          archiveUrl: asset.url,
          suite: 'wireshark',
        });
      }
      logSafe(log, `Published managed Wireshark suite at ${targetDir} (${[...probes.values()].map((probe) => `${probe.version}`).join(', ')}).`);
    } else if (install.kind === 'msys2-packages') {
      const asset = install.assets[hostKey()];
      const downloaded = [];
      for (const pkg of install.packages ?? []) {
        const fileName = path.basename(new URL(pkg.url).pathname);
        const destination = path.join(tmpRoot, fileName);
        const artifact = await downloadToFile(pkg.url, destination, { signal, log });
        if (!timingSafeEqualText(artifact.sha256, pkg.sha256.toLowerCase())) {
          throw new DeployError('CHECKSUM_MISMATCH', `${entry.name} 的软件包 ${pkg.name} SHA-256 与目录固定值不一致，已拒绝解包。`, { package: pkg.name, expected: pkg.sha256, actual: artifact.sha256 });
        }
        logSafe(log, `Verified ${fileName} (${formatBytes(artifact.bytes)}).`);
        downloaded.push({ ...pkg, path: destination });
      }
      if (downloaded.length === 0) throw new DeployError('INSTALL_ARTIFACT_MISSING', `${entry.name} 的安装目录没有声明任何软件包。`, { id });
      const stage = path.join(tmpRoot, 'packages');
      await fsp.mkdir(stage, { recursive: true });
      for (const pkg of downloaded) {
        const extract = await runCapture(tarCommand(env), ['-xf', pkg.path, '-C', stage], { env, cwd: tmpRoot, timeoutMs: 120000, signal, maxBuffer: 524288 });
        if (!extract.ok) {
          throw new DeployError('EXTRACTION_FAILED', `${entry.name} 的软件包 ${pkg.name} 解包失败。`, { package: pkg.name, exitCode: extract.exitCode, output: (extract.stderr || extract.stdout).slice(0, 1600) });
        }
      }
      const sourceBin = path.join(stage, ...(asset.repository === 'ucrt64' ? ['ucrt64'] : []), 'bin');
      if (!fs.existsSync(path.join(sourceBin, 'objdump.exe'))) {
        throw new DeployError('ARCHIVE_LAYOUT_MISMATCH', `${entry.name} 的 MSYS2 软件包已解包，但缺少 ucrt64/bin/objdump.exe；已拒绝登记。`, { topLevel: fs.readdirSync(stage).slice(0, 30) });
      }
      const targetDir = managedEngineDir(home, id);
      await removeTree(targetDir);
      await fsp.mkdir(path.dirname(targetDir), { recursive: true });
      await fsp.rename(sourceBin, targetDir);
      const recordedPath = path.join(targetDir, 'objdump.exe');
      const probe = probeEngine(id, recordedPath, env);
      if (!probe.ok) {
        await removeTree(targetDir);
        throw new DeployError('INSTALL_VERIFICATION_FAILED', `${entry.name} 已解包，但实测失败：${probe.reason}`, { id, path: recordedPath });
      }
      registrySet(home, id, {
        source: 'managed',
        path: probe.path,
        version: probe.version ?? null,
        installedAt: new Date().toISOString(),
        packages: downloaded.map(({ name, version, url, sha256 }) => ({ name, version, url, sha256 })),
      });
      logSafe(log, `Published standalone ${probe.version} at ${recordedPath}.`);
    } else if (install.kind === 'pip') {
      const pythonStatus = evaluateEngine(getCatalogEntry('python'), env, home);
      if (!pythonStatus.ok) throw new DeployError('DEPENDENCY_MISSING', 'Python 尚未就绪，不能安装 pip 工具。');
      logSafe(log, `Installing ${install.package} with ${pythonStatus.path} -m pip.`);
      const pip = await runCapture(pythonStatus.path, ['-m', 'pip', 'install', '--user', '--upgrade', '--disable-pip-version-check', '--no-input', install.package], {
        env,
        cwd: tmpRoot,
        timeoutMs: 600000,
        signal,
        maxBuffer: 2 * 1024 * 1024,
      });
      if (!pip.ok) {
        throw new DeployError('PIP_FAILED', `pip install ${install.package} 失败。`, { exitCode: pip.exitCode, output: (pip.stderr || pip.stdout).slice(-2400) });
      }
      const located = findPipScript(id, install, pythonStatus.path, env);
      const scriptName = located.scriptName;
      const foundPath = located.path;
      if (!foundPath) {
        throw new DeployError('INSTALL_VERIFICATION_FAILED', `pip 返回成功，但在解释器的用户脚本目录中找不到 ${scriptName}。已检查 sysconfig/site --user-base 对应的目录，而不是假定 Program Files。`, {
          python: pythonStatus.path,
          script: scriptName,
          searched: located.searched,
          output: (pip.stderr || pip.stdout).slice(-1200),
        });
      }
      const probe = probeEngine(id, foundPath, env);
      if (!probe.ok) throw new DeployError('INSTALL_VERIFICATION_FAILED', `pip 已安装，但 ${foundPath} 探测失败：${probe.reason}`);
      registrySet(home, id, {
        source: 'pip-user',
        path: probe.path,
        version: probe.version ?? null,
        package: install.package,
        installedAt: new Date().toISOString(),
      });
    } else {
      throw new DeployError('UNSUPPORTED_INSTALLER', `未实现的安装类型：${install.kind}`);
    }
    const after = evaluateEngine(entry, env, home);
    if (!after.ok) {
      throw new DeployError('INSTALL_VERIFICATION_FAILED', `${entry.name} 安装流程结束，但重新检测未通过：${after.reason ?? after.status}`);
    }
    logSafe(log, `${entry.name} ${after.version ?? ''} verified at ${after.path}.`);
    return {
      ok: true,
      id,
      changed: true,
      status: 'installed',
      version: after.version,
      path: after.path,
      envVar: after.envVar,
      source: after.source,
      message: `${entry.name} 安装并通过实测验证。正在运行的 REA MCP 子进程需重启后才会继承新的引擎环境。`,
      restartRequiredForRunningServer: true,
      elapsedMs: Date.now() - startedAt,
    };
  } finally {
    await removeTree(tmpRoot).catch(() => {});
  }
}

function isExecutableFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

export function importEngine(id, inputPath, options = {}) {
  const env = options.env ?? process.env;
  const home = options.home ?? resolveDeployHome(env);
  const entry = requireApplicableEngine(id);
  if (id === 'jeb') throw new DeployError('MANUAL_INSTALL_REQUIRED', 'JEB 是外部 MCP 服务，不支持路径导入。');
  if (!nonBlank(inputPath)) throw new DeployError('INVALID_PATH', '需要提供已有安装的绝对路径。');
  let expanded = expandHome(String(inputPath).trim(), env);
  expanded = expanded.replace(/%([^%]+)%/g, (whole, name) => {
    const key = Object.keys(env).find((item) => item.toLowerCase() === name.toLowerCase());
    return key ? env[key] : whole;
  });
  if (!path.isAbsolute(expanded)) throw new DeployError('INVALID_PATH', `路径必须是绝对路径：${inputPath}`);
  if (!fs.existsSync(expanded)) throw new DeployError('PATH_NOT_FOUND', `路径不存在：${expanded}`);
  const probe = probeEngine(id, expanded, env);
  if (!probe.ok) {
    throw new DeployError('VERIFICATION_FAILED', `${entry.name} 在 ${expanded} 未通过探测：${probe.reason}`, { id, path: expanded });
  }
  const record = {
    source: 'imported',
    path: probe.path,
    version: probe.version ?? null,
    importedAt: new Date().toISOString(),
  };
  registrySet(home, id, record);
  return {
    ok: true,
    id,
    status: 'imported',
    version: probe.version ?? null,
    path: probe.path,
    ...(entry.envVar ? { envVar: entry.envVar, envValue: probe.envValue } : {}),
    message: `${entry.name} 已验证并登记为外部安装（不复制、不移动原文件）。`,
    restartRequiredForRunningServer: true,
  };
}

export function removeEngine(id, options = {}) {
  const env = options.env ?? process.env;
  const home = options.home ?? resolveDeployHome(env);
  const entry = getCatalogEntry(id);
  if (!entry) throw new DeployError('UNKNOWN_ENGINE', `未知引擎 id：${JSON.stringify(id)}`);
  const registry = readEngineRegistry(home);
  const record = registry.engines[id];
  const managed = managedEngineDir(home, id);
  const managedExists = fs.existsSync(managed);
  const recordIsManaged = Boolean(record && record.source === 'managed'
    && (isPathInside(managed, record.path) || isPathInside(managed, record.envPath)));
  // Also honor the conventional envPath of an apktool wrapper under managed dir.
  const envIsManaged = Boolean(record && record.source === 'managed' && isPathInside(managed, record.envPath));
  // Wireshark's official installer ships TShark and capinfos together. Keep the
  // shared managed directory and the two registrations atomic: removing either
  // UI entry removes the suite, never leaving the other pointing at deleted files.
  const companions = (entry.install?.suiteMembers ?? [])
    .filter((member) => member !== id)
    .filter((member) => {
      const other = registry.engines[member];
      return other?.source === 'managed' && (isPathInside(managed, other.path) || isPathInside(managed, other.envPath));
    });
  const cleanupSuite = Boolean((!record || recordIsManaged || envIsManaged) && companions.length > 0);
  let removedManaged = false;
  if (managedExists && (!record || recordIsManaged || envIsManaged)) {
    fs.rmSync(managed, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 });
    removedManaged = true;
  }
  const forgottenIds = [];
  if (registryDelete(home, id)) forgottenIds.push(id);
  if (cleanupSuite) {
    for (const member of companions) if (registryDelete(home, member)) forgottenIds.push(member);
  }
  const forgot = forgottenIds.length > 0;
  const suiteRemoved = removedManaged && forgottenIds.length > 1;
  return {
    ok: true,
    id,
    changed: removedManaged || forgot,
    removedManaged,
    forgotRegistration: forgot,
    removedRegistrations: forgottenIds,
    externalFilesUntouched: Boolean(record && record.source !== 'managed') || !removedManaged,
    message: suiteRemoved
      ? `共享的 Wireshark 托管套件（${forgottenIds.map((member) => getCatalogEntry(member)?.name ?? member).join('、')}）与本插件登记已移除。`
      : removedManaged
      ? `${entry.name} 的托管文件与本插件登记已移除。${forgottenIds.length > 1 ? '同一受管目录下的共享登记也已清理。' : ''}`
      : forgot
        ? `已移除本插件对 ${entry.name} 的登记；外部安装文件保持原样。`
        : `本插件没有托管或登记 ${entry.name}；外部环境变量/旧插件文件未被改动。`,
    restartRequiredForRunningServer: removedManaged || forgot,
  };
}

export function effectiveEnvironment(env = process.env, options = {}) {
  return composeReaEnv(env, options);
}
