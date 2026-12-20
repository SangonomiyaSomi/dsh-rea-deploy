import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_REA_VERSION,
  INSTALL_LOCK_STALE_MS,
  INSTALL_LOCK_WAIT_MS,
  PLUGIN_VERSION,
  REQUIRED_RUNTIME_FILES,
  STATE_FORMAT,
} from './constants.mjs';
import { deployPaths, resolveDeployHome, runtimeDirFor } from './paths.mjs';
import { findNpmCli, findReaNode, nodeProbeSummary } from './node-tools.mjs';
import {
  DeployError,
  errorText,
  formatBytes,
  hashFile,
  nonBlank,
  normalizeReaVersion,
  readJsonFile,
  removeTree,
  requestedReaVersion,
  runCapture,
  sha256FileSync,
  sleep,
  timingSafeEqualText,
  writeJsonAtomicSync,
} from './util.mjs';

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

export function validateReaRuntime(runtimeDir, expectedVersion = undefined) {
  const reasons = [];
  const info = {
    ok: false,
    runtimeDir,
    version: null,
    packageName: null,
    enginesNode: null,
    packageIntegrity: null,
    addon: null,
    reasons,
  };
  if (!isDir(runtimeDir)) {
    reasons.push('Runtime directory does not exist.');
    return info;
  }
  const packageFile = path.join(runtimeDir, 'package.json');
  const pkg = readJsonFile(packageFile);
  if (!pkg || typeof pkg !== 'object') {
    reasons.push('package.json is missing or unreadable.');
    return info;
  }
  info.packageName = typeof pkg.name === 'string' ? pkg.name : null;
  info.version = typeof pkg.version === 'string' ? pkg.version : null;
  info.enginesNode = typeof pkg.engines?.node === 'string' ? pkg.engines.node : null;
  if (info.packageName !== 'rea-agents') reasons.push(`Unexpected package name ${JSON.stringify(info.packageName)}; expected "rea-agents".`);
  if (expectedVersion !== undefined && info.version !== expectedVersion) {
    reasons.push(`Installed version ${JSON.stringify(info.version)} does not match requested ${expectedVersion}.`);
  }
  for (const relative of REQUIRED_RUNTIME_FILES) {
    if (!isFile(path.join(runtimeDir, ...relative.split('/')))) reasons.push(`Missing runtime file ${relative}.`);
  }
  if (!isDir(path.join(runtimeDir, 'node_modules'))) reasons.push('Bundled node_modules directory is missing.');
  if (process.platform === 'win32') {
    const addonDir = path.join(runtimeDir, 'native', 'windows', 'build');
    const manifestFile = path.join(addonDir, 'manifest.json');
    const manifest = readJsonFile(manifestFile);
    if (!manifest || typeof manifest !== 'object') {
      reasons.push('Windows native add-on manifest is missing or unreadable.');
    } else {
      if (manifest.platform !== 'win32' || manifest.architecture !== 'x64') {
        reasons.push(`Windows add-on targets ${manifest.platform}/${manifest.architecture}, expected win32/x64.`);
      }
      if (manifest.packageVersion !== info.version) {
        reasons.push(`Windows add-on was built for rea-agents ${manifest.packageVersion}, runtime is ${info.version}.`);
      }
      if (manifest.nodeApiVersion !== 8) {
        reasons.push(`Windows add-on Node-API version is ${manifest.nodeApiVersion}; expected 8.`);
      }
      const artifactName = typeof manifest.artifact === 'string' ? manifest.artifact : '';
      if (artifactName !== 'rea-windows-x64.node' || path.basename(artifactName) !== artifactName) {
        reasons.push('Windows add-on manifest names an unexpected artifact.');
      } else {
        const artifactFile = path.join(addonDir, artifactName);
        if (!isFile(artifactFile)) {
          reasons.push(`Windows native add-on ${artifactName} is missing.`);
        } else {
          let actual = null;
          try {
            actual = sha256FileSync(artifactFile);
          } catch (error) {
            reasons.push(`Could not read Windows native add-on: ${errorText(error)}`);
          }
          if (actual !== null) {
            if (!/^[0-9a-f]{64}$/i.test(String(manifest.artifactSha256))) {
              reasons.push('Windows add-on manifest has no valid SHA-256.');
            } else if (actual.toLowerCase() !== String(manifest.artifactSha256).toLowerCase()) {
              reasons.push('Windows native add-on SHA-256 does not match its manifest.');
            } else {
              info.addon = {
                artifact: artifactName,
                bytes: fs.statSync(artifactFile).size,
                sha256: actual,
                nodeApiVersion: manifest.nodeApiVersion,
                packageVersion: manifest.packageVersion,
              };
            }
          }
        }
      }
    }
  }
  info.ok = reasons.length === 0;
  return info;
}

export function readCurrentActivation(home) {
  const { currentFile } = deployPaths(home);
  if (!fs.existsSync(currentFile)) return { state: null };
  const state = readJsonFile(currentFile);
  if (!state || typeof state !== 'object' || state.format !== STATE_FORMAT || typeof state.activeVersion !== 'string') {
    return { state: null, error: `${currentFile} is malformed.` };
  }
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/.test(state.activeVersion)) {
    return { state: null, error: `${currentFile} contains an invalid activeVersion.` };
  }
  return { state };
}

function activationRecord(version, integrity, now = new Date().toISOString()) {
  return {
    format: STATE_FORMAT,
    activeVersion: version,
    packageIntegrity: integrity ?? null,
    activatedAt: now,
  };
}

function activeResult(home, env, version, validation, state, { installed, alreadyActive }) {
  const node = findReaNode(env);
  if (!node.found) throw new DeployError('NODE_NOT_FOUND', node.error ?? 'No supported Node.js runtime was found.', { inspected: node.inspected });
  return {
    ok: true,
    version,
    runtimeDir: validation.runtimeDir,
    installed,
    activated: !alreadyActive,
    alreadyActive: Boolean(alreadyActive),
    packageIntegrity: state?.packageIntegrity ?? validation.packageIntegrity ?? null,
    activatedAt: state?.activatedAt ?? null,
    addon: validation.addon,
    enginesNode: validation.enginesNode,
    node: { path: node.path, version: node.version, source: node.source, electron: node.electron },
  };
}

function tryExisting(home, env, version, log) {
  const paths = deployPaths(home);
  const validation = validateReaRuntime(runtimeDirFor(home, version), version);
  if (!validation.ok) return undefined;
  const current = readCurrentActivation(home);
  const alreadyActive = current.state?.activeVersion === version;
  let state = current.state;
  if (!alreadyActive) {
    state = activationRecord(version, current.state?.activeVersion === version ? current.state.packageIntegrity ?? null : null);
    writeJsonAtomicSync(paths.currentFile, state);
    log?.(`Activated existing verified REA ${version}.`);
  }
  return activeResult(home, env, version, validation, state, { installed: false, alreadyActive });
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

function lockIsStale(paths) {
  try {
    const owner = readJsonFile(path.join(paths.lockDir, 'owner.json'));
    const age = Date.now() - fs.statSync(paths.lockDir).mtimeMs;
    if (age > INSTALL_LOCK_STALE_MS) return true;
    if (owner && Number.isInteger(owner.pid) && owner.pid !== process.pid && !processAlive(owner.pid)) return true;
    return false;
  } catch {
    return false;
  }
}

function tryAcquireLock(paths) {
  fs.mkdirSync(paths.home, { recursive: true });
  try {
    fs.mkdirSync(paths.lockDir);
  } catch (error) {
    if (error?.code === 'EEXIST') return undefined;
    throw error;
  }
  try {
    fs.writeFileSync(
      path.join(paths.lockDir, 'owner.json'),
      `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }, null, 2)}\n`,
      'utf8',
    );
  } catch (error) {
    fs.rmSync(paths.lockDir, { recursive: true, force: true });
    throw error;
  }
  return {
    release() {
      try {
        fs.rmSync(paths.lockDir, { recursive: true, force: true });
      } catch {}
    },
  };
}

function npmEnvironment(nodeInfo, env) {
  const childEnv = {
    ...env,
    npm_config_update_notifier: 'false',
    npm_config_fund: 'false',
    npm_config_audit: 'false',
    npm_config_progress: 'false',
  };
  if (nodeInfo.electron) childEnv.ELECTRON_RUN_AS_NODE = '1';
  else delete childEnv.ELECTRON_RUN_AS_NODE;
  return childEnv;
}

function summarizeOutput(result) {
  const text = [result?.stderr, result?.stdout].filter(Boolean).join('\n').trim();
  return text.length > 2400 ? `${text.slice(0, 2400)}\n…` : text;
}

function parseRegistryIntegrity(stdout) {
  let parsed;
  try {
    parsed = JSON.parse(stdout.trim());
  } catch {
    return undefined;
  }
  if (typeof parsed === 'string') return parsed;
  if (parsed && typeof parsed === 'object' && typeof parsed['dist.integrity'] === 'string') return parsed['dist.integrity'];
  return undefined;
}

function pickSha512(integrity) {
  if (typeof integrity !== 'string') return undefined;
  return integrity.split(/\s+/).find((token) => token.startsWith('sha512-'));
}

async function performFreshInstall(home, env, version, log, signal, startedAt) {
  const paths = deployPaths(home);
  const nodeInfo = findReaNode(env);
  if (!nodeInfo.found) {
    throw new DeployError('NODE_NOT_FOUND', nodeInfo.error ?? 'No supported Node.js runtime was found.', { inspected: nodeInfo.inspected });
  }
  const npmCli = findNpmCli(nodeInfo, env);
  const npmEnv = npmEnvironment(nodeInfo, env);
  const tmpRoot = path.join(paths.tmpDir, `install-${version}-${process.pid}-${crypto.randomBytes(5).toString('hex')}`);
  await fsp.mkdir(tmpRoot, { recursive: true });
  try {
    log?.(`Checking npm registry integrity for rea-agents@${version}.`);
    const view = await runCapture(nodeInfo.path, [npmCli, 'view', `rea-agents@${version}`, 'dist.integrity', '--json'], {
      env: npmEnv,
      cwd: tmpRoot,
      timeoutMs: 120000,
      signal,
      maxBuffer: 262144,
    });
    if (!view.ok) {
      throw new DeployError('REGISTRY_LOOKUP_FAILED', `Could not read rea-agents@${version} integrity from npm.`, {
        exitCode: view.exitCode,
        output: summarizeOutput(view),
      });
    }
    const expectedIntegrity = pickSha512(parseRegistryIntegrity(view.stdout));
    if (!expectedIntegrity) {
      throw new DeployError('REGISTRY_INTEGRITY_MISSING', `npm did not return a sha512 integrity for rea-agents@${version}.`, {
        output: summarizeOutput(view),
      });
    }

    log?.(`Downloading rea-agents@${version} with npm pack (scripts disabled).`);
    const pack = await runCapture(
      nodeInfo.path,
      [npmCli, 'pack', `rea-agents@${version}`, '--ignore-scripts', '--silent', '--pack-destination', tmpRoot],
      { env: npmEnv, cwd: tmpRoot, timeoutMs: 900000, signal, maxBuffer: 524288 },
    );
    if (!pack.ok) {
      throw new DeployError('DOWNLOAD_FAILED', `npm pack rea-agents@${version} failed.`, {
        exitCode: pack.exitCode,
        output: summarizeOutput(pack),
      });
    }
    const archives = fs.readdirSync(tmpRoot).filter((name) => name.toLowerCase().endsWith('.tgz'));
    if (archives.length !== 1) {
      throw new DeployError('ARCHIVE_NOT_FOUND', `Expected one downloaded tarball, found ${archives.length}.`, {
        files: archives,
        output: summarizeOutput(pack),
      });
    }
    const tarball = path.join(tmpRoot, archives[0]);

    const actualIntegrity = `sha512-${await hashFile(tarball, 'sha512', 'base64')}`;
    if (!timingSafeEqualText(actualIntegrity, expectedIntegrity)) {
      throw new DeployError('INTEGRITY_MISMATCH', 'Downloaded rea-agents tarball does not match the registry sha512 integrity.', {
        expected: expectedIntegrity,
        actual: actualIntegrity,
      });
    }
    const archiveSha256 = await hashFile(tarball, 'sha256', 'hex');
    const archiveBytes = fs.statSync(tarball).size;
    log?.(`Verified tarball sha512 (${formatBytes(archiveBytes)}). Extracting.`);

    const stage = path.join(tmpRoot, 'stage');
    await fsp.mkdir(stage, { recursive: true });
    const tarCommand = process.platform === 'win32'
      ? path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
      : 'tar';
    const extract = await runCapture(tarCommand, ['-xzf', tarball, '-C', stage, '--strip-components=1'], {
      env,
      cwd: tmpRoot,
      timeoutMs: 300000,
      signal,
      maxBuffer: 524288,
    });
    if (!extract.ok) {
      throw new DeployError('EXTRACTION_FAILED', 'Could not extract the verified rea-agents tarball.', {
        exitCode: extract.exitCode,
        output: summarizeOutput(extract),
      });
    }
    const staged = validateReaRuntime(stage, version);
    if (!staged.ok) {
      throw new DeployError('RUNTIME_INVALID', `Extracted rea-agents@${version} failed runtime validation.`, { reasons: staged.reasons });
    }

    let cachedArchive = null;
    try {
      fs.mkdirSync(paths.cacheDir, { recursive: true });
      cachedArchive = path.join(paths.cacheDir, `rea-agents-${version}.tgz`);
      fs.rmSync(cachedArchive, { force: true });
      fs.renameSync(tarball, cachedArchive);
    } catch (error) {
      cachedArchive = null;
      log?.(`Warning: could not retain verified tarball in cache: ${errorText(error)}`);
    }

    const target = runtimeDirFor(home, version);
    fs.mkdirSync(paths.runtimesDir, { recursive: true });
    if (fs.existsSync(target)) {
      const quarantine = path.join(tmpRoot, 'replaced-runtime');
      try {
        await fsp.rename(target, quarantine);
      } catch {
        await removeTree(target);
      }
    }
    try {
      await fsp.rename(stage, target);
    } catch (error) {
      throw new DeployError('ACTIVATION_FAILED', `Could not publish verified runtime to ${target}: ${errorText(error)}`);
    }
    const published = validateReaRuntime(target, version);
    if (!published.ok) {
      throw new DeployError('RUNTIME_INVALID', 'Published runtime failed re-validation.', { reasons: published.reasons });
    }
    const activatedAt = new Date().toISOString();
    const state = {
      ...activationRecord(version, expectedIntegrity, activatedAt),
      source: 'npm-pack',
      installedAt: activatedAt,
      archive: { sha256: archiveSha256, bytes: archiveBytes, cached: cachedArchive !== null },
    };
    writeJsonAtomicSync(paths.currentFile, state);
    log?.(`Activated REA ${version} at ${target}.`);
    return {
      ok: true,
      version,
      runtimeDir: target,
      installed: true,
      activated: true,
      alreadyActive: false,
      packageIntegrity: expectedIntegrity,
      activatedAt,
      addon: published.addon,
      enginesNode: published.enginesNode,
      node: { path: nodeInfo.path, version: nodeInfo.version, source: nodeInfo.source, electron: nodeInfo.electron },
      archive: state.archive,
      elapsedMs: Date.now() - startedAt,
    };
  } finally {
    await removeTree(tmpRoot).catch(() => {});
  }
}

export async function ensureRuntime(versionInput = undefined, options = {}) {
  const env = options.env ?? process.env;
  const log = options.log ?? (() => {});
  const signal = options.signal;
  const startedAt = Date.now();
  const version = normalizeReaVersion(versionInput ?? requestedReaVersion(env) ?? DEFAULT_REA_VERSION);
  const home = options.home ?? resolveDeployHome(env);
  const paths = deployPaths(home);
  const waitMs = options.lockWaitMs ?? INSTALL_LOCK_WAIT_MS;
  const deadline = Date.now() + waitMs;

  const existing = tryExisting(home, env, version, log);
  if (existing) return existing;
  fs.mkdirSync(paths.home, { recursive: true });

  for (;;) {
    if (signal?.aborted) throw new DeployError('ABORTED', 'Operation cancelled');
    const ready = tryExisting(home, env, version, log);
    if (ready) return ready;
    const lock = tryAcquireLock(paths);
    if (lock) {
      try {
        const again = tryExisting(home, env, version, log);
        if (again) return again;
        return await performFreshInstall(home, env, version, log, signal, startedAt);
      } finally {
        lock.release();
      }
    }
    if (lockIsStale(paths)) {
      log?.('Removing stale install lock.');
      try {
        fs.rmSync(paths.lockDir, { recursive: true, force: true });
      } catch {}
      continue;
    }
    if (Date.now() >= deadline) {
      throw new DeployError('INSTALL_BUSY', 'Another dsh-rea-deploy process is installing REA.', { lock: paths.lockDir });
    }
    await sleep(250 + Math.floor(Math.random() * 200), signal);
  }
}

export async function resolveLaunchRuntime(options = {}) {
  const env = options.env ?? process.env;
  const log = options.log ?? (() => {});
  const home = options.home ?? resolveDeployHome(env);
  const requested = requestedReaVersion(env);
  if (requested) {
    const result = await ensureRuntime(requested, { ...options, env, log, home });
    return { ...result, reused: !result.installed && result.alreadyActive };
  }
  const current = readCurrentActivation(home);
  if (current.error) log?.(`Ignoring invalid activation file: ${current.error}`);
  const activeVersion = current.state?.activeVersion;
  if (activeVersion) {
    const validation = validateReaRuntime(runtimeDirFor(home, activeVersion), activeVersion);
    if (validation.ok) {
      const result = activeResult(home, env, activeVersion, validation, current.state, { installed: false, alreadyActive: true });
      return { ...result, reused: true };
    }
    log?.(`Active REA ${activeVersion} failed validation (${validation.reasons.join(' ')}); repairing ${DEFAULT_REA_VERSION}.`);
  }
  const result = await ensureRuntime(DEFAULT_REA_VERSION, { ...options, env, log, home });
  return { ...result, reused: !result.installed && result.alreadyActive };
}

export function getRuntimeStatus(env = process.env, options = {}) {
  const home = options.home ?? resolveDeployHome(env);
  const paths = deployPaths(home);
  const node = nodeProbeSummary(env);
  const current = readCurrentActivation(home);
  let active = null;
  if (current.state) {
    const version = current.state.activeVersion;
    const validation = validateReaRuntime(runtimeDirFor(home, version), version);
    active = {
      version,
      runtimeDir: validation.runtimeDir,
      ok: validation.ok,
      reasons: validation.reasons,
      packageIntegrity: current.state.packageIntegrity ?? null,
      activatedAt: current.state.activatedAt ?? null,
      addon: validation.addon,
    };
  }
  const installed = [];
  if (isDir(paths.runtimesDir)) {
    for (const name of fs.readdirSync(paths.runtimesDir).sort().reverse()) {
      const dir = path.join(paths.runtimesDir, name);
      if (!isDir(dir)) continue;
      const validation = validateReaRuntime(dir, name);
      installed.push({ version: name, ok: validation.ok, path: dir, reasons: validation.reasons });
    }
  }
  return {
    plugin: { name: 'dsh-rea-deploy', version: PLUGIN_VERSION },
    home,
    desiredVersion: requestedReaVersion(env) ?? DEFAULT_REA_VERSION,
    ready: Boolean(active?.ok),
    active,
    activationError: current.error ?? null,
    installed,
    node,
    autoInstall: !/^(0|false|no|off)$/i.test(String(env.DSH_REA_DEPLOY_AUTO_INSTALL ?? '1').trim()),
    mcp: { serverName: 'rea', transport: 'stdio', toolCallTimeoutMs: 900000, startupTimeoutMs: 900000 },
  };
}
