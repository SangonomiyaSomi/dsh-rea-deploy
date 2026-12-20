import path from 'node:path';
import { deployPaths, resolveDeployHome } from './paths.mjs';
import { findReaNode } from './node-tools.mjs';
import { probeReaMcp } from './mcp-probe.mjs';
import { composeReaEnv, getEngineStatus } from './probes.mjs';
import { getRuntimeStatus } from './runtime.mjs';
import { errorText, runCapture, writeJsonAtomicSync } from './util.mjs';

function compact(text, limit = 500) {
  if (typeof text !== 'string') return text ?? null;
  const value = text.replace(/\s+/g, ' ').trim();
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

function summarizeCheck(check) {
  return {
    name: check.name ?? check.id ?? 'unknown',
    ok: check.ok === true,
    classification: check.classification ?? null,
    code: check.code ?? null,
    detail: compact(check.detail ?? check.message ?? '', 320),
    ...(check.remediation ? { remediation: compact(check.remediation, 600) } : {}),
  };
}

export function summarizeDoctorReport(report, rawMeta = {}) {
  const checks = Array.isArray(report?.checks) ? report.checks.map(summarizeCheck) : [];
  const providers = (Array.isArray(report?.providerInspections) ? report.providerInspections : []).map((item) => ({
    id: item.id ?? 'unknown',
    configured: item.configured === true,
    available: item.available === true,
    version: item.providerVersion ?? null,
    checks: Array.isArray(item.checks) ? item.checks.map(summarizeCheck) : [],
    ...(item.available === false ? {
      reason: compact((item.checks ?? []).find((check) => check.ok !== true)?.detail ?? '不可用', 400),
    } : {}),
  }));
  const availableProviders = providers.filter((item) => item.available).map((item) => item.id);
  const unavailableProviders = providers.filter((item) => !item.available).map((item) => ({ id: item.id, reason: item.reason ?? null }));
  const coreChecks = checks.filter((check) => check.name === 'node' || check.name === 'host');
  const availableEngineCount = availableProviders.length;
  return {
    ran: true,
    ok: true,
    exitCode: rawMeta.exitCode ?? null,
    elapsedMs: rawMeta.elapsedMs ?? null,
    reaHealthy: report?.healthy ?? null,
    environmentHealthy: report?.environment_healthy ?? null,
    coreRuntimeOk: coreChecks.length > 0 && coreChecks.every((check) => check.ok),
    checks,
    providers,
    availableProviders,
    unavailableProviders,
    availableEngineCount,
    note: 'reaHealthy 为 false 可能仅因未注册 REA 自带 setup 客户端、未装可选引擎或未安装 REA skill；请按 providers/checks 的具体条目判断真实能力。',
  };
}

export async function runDoctor(options = {}) {
  const env = options.env ?? process.env;
  const home = options.home ?? resolveDeployHome(env);
  const startedAt = Date.now();
  const status = getRuntimeStatus(env, { home });
  if (!status.ready) {
    return { ran: false, ok: false, reason: 'REA 运行时尚未部署或激活；请先运行 rea_deploy_install 或 CLI install。', active: status.active };
  }
  const provider = typeof options.provider === 'string' && options.provider.trim() !== '' ? options.provider.trim() : undefined;
  if (provider !== undefined && !/^[a-z0-9_-]{1,32}$/i.test(provider)) {
    return { ran: false, ok: false, reason: `无效的 provider 名称：${JSON.stringify(options.provider)}` };
  }
  const node = findReaNode(env);
  if (!node.found) return { ran: false, ok: false, reason: node.error ?? '未找到可用的 Node.js' };
  const composed = composeReaEnv(env, { home });
  const childEnv = { ...composed.env };
  if (node.electron) childEnv.ELECTRON_RUN_AS_NODE = '1';
  else delete childEnv.ELECTRON_RUN_AS_NODE;
  const args = [path.join(status.active.runtimeDir, 'scripts', 'rea.mjs'), 'doctor'];
  if (provider) args.push('--provider', provider);
  args.push('--json');
  let result;
  try {
    result = await runCapture(node.path, args, {
      env: childEnv,
      cwd: status.active.runtimeDir,
      timeoutMs: options.timeoutMs ?? 180000,
      signal: options.signal,
      maxBuffer: 8 * 1024 * 1024,
    });
  } catch (error) {
    return { ran: false, ok: false, reason: errorText(error) };
  }
  let report;
  try {
    report = JSON.parse(result.stdout.replace(/^\uFEFF/, '').trim());
  } catch {
    return {
      ran: true,
      ok: false,
      exitCode: result.exitCode,
      elapsedMs: Date.now() - startedAt,
      reason: 'REA doctor 未输出可解析的 JSON。',
      stdoutTail: result.stdout.slice(-1200),
      stderrTail: result.stderr.slice(-1200),
    };
  }
  return {
    provider: provider ?? null,
    ...summarizeDoctorReport(report, { exitCode: result.exitCode, elapsedMs: Date.now() - startedAt }),
    runtimeVersion: status.active.version,
  };
}

export async function getHealthReport(options = {}) {
  const env = options.env ?? process.env;
  const home = options.home ?? resolveDeployHome(env);
  const runtime = getRuntimeStatus(env, { home });
  const engineStatus = getEngineStatus({ env, home });
  const composed = composeReaEnv(env, { home });
  const result = {
    generatedAt: new Date().toISOString(),
    platform: process.platform,
    arch: process.arch,
    runtime: {
      ready: runtime.ready,
      active: runtime.active,
      node: runtime.node,
      desiredVersion: runtime.desiredVersion,
    },
    engines: {
      counts: engineStatus.counts,
      ready: engineStatus.engines.filter((engine) => engine.ok).map((engine) => ({ id: engine.id, version: engine.version, path: engine.path, envVar: engine.envVar })),
      missing: engineStatus.engines.filter((engine) => engine.applicable && !engine.ok && engine.status === 'missing').map((engine) => engine.id),
      misconfigured: engineStatus.engines.filter((engine) => engine.status === 'misconfigured').map((engine) => ({ id: engine.id, path: engine.path, reason: engine.reason })),
      unsupported: engineStatus.engines.filter((engine) => !engine.applicable).map((engine) => ({ id: engine.id, name: engine.name, applicableSystems: engine.applicableSystems, reason: engine.reason })),
      optionalExternal: engineStatus.engines.filter((engine) => engine.status === 'optional_external').map((engine) => engine.id),
    },
    injectedEnvironment: {
      exported: composed.exported,
      pathPrepend: composed.pathPrepend,
      note: '仅进入本插件启动的 REA 子进程；不会修改注册表或系统环境变量。',
    },
  };
  if (options.doctor === false) {
    result.doctor = { ran: false, reason: '本次未请求运行 REA doctor。' };
  } else {
    result.doctor = await runDoctor({ env, home, provider: options.provider, signal: options.signal, timeoutMs: options.timeoutMs });
  }
  if (options.mcp === false) {
    result.mcp = { ran: false, reason: '本次未请求 MCP 能力探针。' };
  } else if (!runtime.ready || !runtime.node.found) {
    result.mcp = { ran: false, ok: false, reason: 'REA 运行时或 Node.js 尚未就绪，跳过 MCP 握手。' };
  } else {
    result.mcp = { ran: true, ...(await probeReaMcp({
      env,
      home,
      node: runtime.node,
      initTimeoutMs: options.mcpInitTimeoutMs,
      capabilityTimeoutMs: options.mcpCapabilityTimeoutMs,
    })) };
  }
  try {
    writeJsonAtomicSync(deployPaths(home).healthFile, result);
  } catch {}
  return result;
}
