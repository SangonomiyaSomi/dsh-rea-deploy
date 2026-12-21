import { spawn } from 'node:child_process';
import path from 'node:path';
import { installOfficialSkill } from './official.mjs';
import { resolveDeployHome } from './paths.mjs';
import { composeReaEnv } from './probes.mjs';
import { resolveLaunchRuntime } from './runtime.mjs';
import { DeployError, errorText } from './util.mjs';

/**
 * MCP 启动前的官方技能补齐。显式安装路径要求失败即报错；这里只记录警告，不让技能目录的 ACL
 * 或磁盘问题连带阻断已经完整的 REA MCP 运行时。返回值供诊断/测试观察。
 */
export async function prepareOfficialSkillForLaunch(runtime, options = {}, log = () => {}) {
  try {
    const official = await installOfficialSkill({
      env: options.env ?? process.env,
      home: options.home,
      userHome: options.userHome,
      platform: options.platform,
      module: options.officialModule,
      runtime: { ready: true, active: { runtimeDir: runtime.runtimeDir, version: runtime.version, ok: true } },
    });
    log(official.changed ? `Installed official REA skill (${official.version ?? 'unknown version'}, ${official.toolCount ?? '?'} tools) at ${official.skillDirectory}.` : `Official REA skill is complete at ${official.skillDirectory}.`);
    return { ok: true, official };
  } catch (error) {
    log(`Warning: official REA skill was not installed: ${errorText(error)}`);
    return { ok: false, error: errorText(error) };
  }
}

export async function runMcpLauncher(options = {}) {
  const env = options.env ?? process.env;
  const stderr = options.stderr ?? process.stderr;
  const home = options.home ?? resolveDeployHome(env);
  const prefix = '[dsh-rea-deploy] ';
  const log = (message) => {
    try {
      stderr.write(`${prefix}${message}\n`);
    } catch {}
  };
  const extra = options.argv ?? process.argv.slice(2);
  if (extra.some((argument) => argument !== 'mcp')) {
    throw new DeployError('INVALID_ARGUMENT', 'dsh-rea-deploy MCP launcher accepts no arguments (or the single word "mcp").');
  }
  const runtime = await resolveLaunchRuntime({ env, home, log, signal: options.signal });
  // 每次启动都由官方安装器做幂等回读：新装运行时、首次升级到 1.2 或技能被篡改时都会自动补齐。
  // 技能安装失败不能阻断 MCP 本身；在 stderr 留下原因，面板和 rea_deploy_status 仍会显示未就绪。
  if (options.autoSkill !== false) {
    await prepareOfficialSkillForLaunch(runtime, { ...options, env, home }, log);
  }
  const composed = composeReaEnv(env, { home });
  const childEnv = { ...composed.env };
  if (runtime.node.electron) childEnv.ELECTRON_RUN_AS_NODE = '1';
  else delete childEnv.ELECTRON_RUN_AS_NODE;
  const entry = path.join(runtime.runtimeDir, 'scripts', 'rea.mjs');
  log(`Launching REA ${runtime.version} on Node ${runtime.node.version} (${runtime.node.source}); engines: ${composed.exported.map((item) => item.envVar).join(', ') || 'built-in only'}.`);

  return await new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(runtime.node.path, [entry, 'mcp'], {
        cwd: runtime.runtimeDir,
        env: childEnv,
        stdio: 'inherit',
        windowsHide: true,
      });
    } catch (error) {
      reject(new DeployError('MCP_SPAWN_FAILED', `Could not start REA MCP with ${runtime.node.path}: ${errorText(error)}`));
      return;
    }
    const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
    const handlers = new Map();
    for (const signal of signals) {
      const handler = () => {
        try {
          child.kill(signal);
        } catch {}
      };
      handlers.set(signal, handler);
      try {
        process.on(signal, handler);
      } catch {}
    }
    const cleanup = () => {
      for (const [signal, handler] of handlers) process.removeListener(signal, handler);
    };
    child.once('error', (error) => {
      cleanup();
      reject(new DeployError('MCP_SPAWN_FAILED', `Could not start REA MCP with ${runtime.node.path}: ${errorText(error)}`));
    });
    child.once('close', (code, signal) => {
      cleanup();
      if (code !== 0) log(`REA MCP exited with code ${code ?? 'null'}${signal ? ` (${signal})` : ''}.`);
      resolve({ code: code ?? 1, signal: signal ?? null });
    });
  });
}
