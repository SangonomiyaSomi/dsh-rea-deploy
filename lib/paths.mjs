import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function nonBlank(value) {
  return typeof value === 'string' && value.trim() !== '';
}

export function expandHome(input, env = process.env) {
  if (input === '~') return os.homedir();
  if (input.startsWith('~/') || input.startsWith('~\\')) {
    return path.join(os.homedir(), input.slice(2));
  }
  return input;
}

export function resolveDeployHome(env = process.env) {
  if (nonBlank(env.DSH_REA_DEPLOY_HOME)) {
    return path.resolve(expandHome(env.DSH_REA_DEPLOY_HOME.trim(), env));
  }
  if (process.platform === 'win32') {
    const base = nonBlank(env.LOCALAPPDATA)
      ? env.LOCALAPPDATA.trim()
      : path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'dsh-rea-deploy');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'dsh-rea-deploy');
  }
  const base = nonBlank(env.XDG_DATA_HOME)
    ? env.XDG_DATA_HOME.trim()
    : path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'dsh-rea-deploy');
}

export function deployPaths(home = resolveDeployHome()) {
  const absolute = path.resolve(home);
  return {
    home: absolute,
    runtimesDir: path.join(absolute, 'runtimes'),
    currentFile: path.join(absolute, 'current.json'),
    cacheDir: path.join(absolute, 'cache'),
    tmpDir: path.join(absolute, 'tmp'),
    lockDir: path.join(absolute, 'install.lock'),
    enginesDir: path.join(absolute, 'engines'),
    engineRegistryFile: path.join(absolute, 'engines.registry.json'),
    healthFile: path.join(absolute, 'health.json'),
  };
}

export function runtimeDirFor(home, version) {
  return path.join(deployPaths(home).runtimesDir, version);
}

export function legacyPowerpackDataDir(env = process.env) {
  if (process.platform !== 'win32') return undefined;
  const base = nonBlank(env.LOCALAPPDATA)
    ? env.LOCALAPPDATA.trim()
    : path.join(os.homedir(), 'AppData', 'Local');
  return path.join(base, 'rea-powerpack');
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
