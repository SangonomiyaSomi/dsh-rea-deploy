import { DEFAULT_REA_VERSION, PLUGIN_NAME, PLUGIN_VERSION } from './constants.mjs';
import { getCatalogEntry } from './catalog.mjs';
import { importEngine, installEngine, removeEngine } from './engine-install.mjs';
import { getHealthReport } from './health.mjs';
import { resolveDeployHome } from './paths.mjs';
import { envPreview, getEngineStatus } from './probes.mjs';
import { ensureRuntime, getRuntimeStatus } from './runtime.mjs';
import { normalizeReaVersion, requestedReaVersion } from './util.mjs';

export function statusReport(options = {}) {
  const env = options.env ?? process.env;
  const home = options.home ?? resolveDeployHome(env);
  const runtime = getRuntimeStatus(env, { home });
  const engines = getEngineStatus({ env, home });
  return {
    plugin: { name: PLUGIN_NAME, version: PLUGIN_VERSION, defaultReaVersion: DEFAULT_REA_VERSION },
    runtime,
    engines: { counts: engines.counts, items: engines.engines },
    environment: envPreview(env, { home }),
    note: 'engine.status=unsupported_platform 表示 REA 不支持在当前系统使用该工具；此类项不会安装也不会注入环境变量。environment.exported 只是将注入 REA 子进程的变量，不是系统环境变量。',
  };
}

export async function installReaOperation(options = {}) {
  const env = options.env ?? process.env;
  const version = normalizeReaVersion(options.version ?? requestedReaVersion(env) ?? DEFAULT_REA_VERSION);
  return ensureRuntime(version, {
    env,
    home: options.home,
    log: options.log,
    signal: options.signal,
  });
}

export async function installEngineOperation(options = {}) {
  return installEngine(options.id, {
    env: options.env ?? process.env,
    home: options.home,
    log: options.log,
    signal: options.signal,
  });
}

export function importEngineOperation(options = {}) {
  return importEngine(options.id, options.path, {
    env: options.env ?? process.env,
    home: options.home,
  });
}

export function removeEngineOperation(options = {}) {
  return removeEngine(options.id, {
    env: options.env ?? process.env,
    home: options.home,
  });
}

export async function healthOperation(options = {}) {
  return getHealthReport({
    env: options.env ?? process.env,
    home: options.home,
    provider: options.provider,
    signal: options.signal,
    doctor: options.doctor,
    mcp: options.mcp,
  });
}

export function validateOperationId(id) {
  const entry = getCatalogEntry(id);
  return entry ?? undefined;
}
