import { spawn } from 'node:child_process';
import path from 'node:path';
import { resolveDeployHome } from './paths.mjs';
import { composeReaEnv } from './probes.mjs';
import { resolveLaunchRuntime } from './runtime.mjs';
import { DeployError, errorText } from './util.mjs';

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
