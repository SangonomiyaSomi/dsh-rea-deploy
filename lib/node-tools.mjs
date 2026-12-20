import fs from 'node:fs';
import path from 'node:path';
import { DeployError, errorText, findInPath, isSupportedReaNode, nonBlank, parseSemver, runSync } from './util.mjs';

function pathKeyOf(env) {
  return Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
}

function externalCandidates(env) {
  const platform = process.platform;
  const candidates = [];
  const add = (executable, source) => {
    if (!nonBlank(executable)) return;
    const resolved = executable.trim().replace(/^"(.*)"$/, '$1');
    if (!candidates.some((entry) => entry.executable.toLowerCase() === resolved.toLowerCase())) {
      candidates.push({ executable: resolved, source, electron: false });
    }
  };
  if (nonBlank(env.DSH_REA_DEPLOY_NODE)) add(env.DSH_REA_DEPLOY_NODE, 'env:DSH_REA_DEPLOY_NODE');
  const pathValue = env[pathKeyOf(env)] ?? '';
  const exeNames = platform === 'win32' ? ['node.exe', 'node'] : ['node'];
  for (const dir of fileDir(String(pathValue))) {
    for (const name of exeNames) add(path.join(dir, name), 'PATH');
  }
  if (platform === 'win32') {
    for (const base of [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs'), env.NVM_SYMLINK]) {
      if (!nonBlank(base)) continue;
      add(path.join(base, 'nodejs', 'node.exe'), 'well-known');
      add(path.join(base, 'node.exe'), 'well-known');
    }
  } else {
    for (const exe of ['/usr/local/bin/node', '/usr/bin/node', '/opt/homebrew/bin/node']) add(exe, 'well-known');
  }
  return candidates;
}

function fileDir(value) {
  return value.split(path.delimiter).map((entry) => entry.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean);
}

function inspectNodeCandidate(candidate, env) {
  if (!fs.existsSync(candidate.executable)) return undefined;
  try {
    if (!fs.statSync(candidate.executable).isFile()) return undefined;
  } catch {
    return undefined;
  }
  const probeEnv = { ...env };
  if (candidate.electron) probeEnv.ELECTRON_RUN_AS_NODE = '1';
  else delete probeEnv.ELECTRON_RUN_AS_NODE;
  const result = runSync(candidate.executable, ['--version'], { env: probeEnv, timeoutMs: 8000 });
  const version = (result.stdout || '').trim().match(/^v?(\d+\.\d+\.\d+)/)?.[1];
  return {
    path: candidate.executable,
    version,
    source: candidate.source,
    electron: candidate.electron,
    supported: version !== undefined && isSupportedReaNode(version),
    probeError: result.ok ? undefined : (result.error || result.stderr.trim() || `exit ${result.exitCode}`),
  };
}

export function findReaNode(env = process.env) {
  const inspected = [];
  for (const candidate of externalCandidates(env)) {
    const info = inspectNodeCandidate(candidate, env);
    if (info === undefined) continue;
    inspected.push(info);
    if (info.supported) return { found: true, ...info, inspected };
  }
  if (process.versions.electron && isSupportedReaNode(process.versions.node)) {
    return {
      found: true,
      path: process.execPath,
      version: process.versions.node,
      source: 'electron-run-as-node',
      electron: true,
      supported: true,
      inspected,
    };
  }
  return {
    found: false,
    supported: false,
    error: inspected.length === 0
      ? 'No standalone Node.js executable was found on PATH or in well-known locations.'
      : 'Node.js was found, but no candidate satisfies REA engines ^22.23.4 || ^24.22.1 || >=26.12.1.',
    inspected,
  };
}

export function findNpmCli(nodeInfo, env = process.env) {
  if (!nodeInfo?.found) {
    throw new DeployError('NODE_NOT_FOUND', nodeInfo?.error ?? 'Node.js was not found');
  }
  const candidates = [];
  if (nonBlank(env.DSH_REA_DEPLOY_NPM_CLI)) candidates.push(env.DSH_REA_DEPLOY_NPM_CLI.trim());
  if (!nodeInfo.electron) {
    const dir = path.dirname(nodeInfo.path);
    candidates.push(
      path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
      path.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    );
    try {
      const realDir = path.dirname(fs.realpathSync(nodeInfo.path));
      candidates.push(
        path.join(realDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
        path.join(realDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
      );
    } catch {}
  }
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) return path.resolve(candidate);
    } catch {}
  }
  throw new DeployError(
    'NPM_NOT_FOUND',
    'npm-cli.js was not found next to the selected Node.js runtime. Install npm or set DSH_REA_DEPLOY_NPM_CLI to its absolute npm-cli.js path.',
    { node: nodeInfo.path, tried: candidates },
  );
}

export function nodeProbeSummary(env = process.env) {
  const node = findReaNode(env);
  let npm = { found: false };
  try {
    npm = { found: true, path: findNpmCli(node, env) };
  } catch (error) {
    npm = { found: false, error: errorText(error) };
  }
  const summary = {
    found: node.found,
    supported: node.supported === true,
    ...(node.found ? { path: node.path, version: node.version, source: node.source, electron: node.electron } : {}),
    ...(node.error ? { error: node.error } : {}),
    npm,
    requirements: {
      reaEnginesNode: '^22.23.4 || ^24.22.1 || >=26.12.1',
      runningDshNode: process.versions.node,
      runningElectron: process.versions.electron,
    },
  };
  summary.rejected = (node.inspected ?? []).filter((entry) => !entry.supported).map((entry) => ({
    path: entry.path,
    version: entry.version ?? null,
    source: entry.source,
    reason: entry.probeError ?? 'Node.js version is outside REA engines',
  }));
  return summary;
}

export function parseNodeVersion(text) {
  const match = /v?(\d+\.\d+\.\d+)/.exec(String(text ?? ''));
  return match ? parseSemver(match[1]) : undefined;
}
