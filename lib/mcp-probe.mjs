import { spawn } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { resolveDeployHome } from './paths.mjs';
import { errorText } from './util.mjs';
import { PLUGIN_VERSION } from './constants.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function summarizeCapabilities(result) {
  const capabilities = Array.isArray(result?.capabilities) ? result.capabilities : [];
  const availabilityGroups = (Array.isArray(result?.tool_availability?.groups) ? result.tool_availability.groups : [])
    .map((group) => ({
      names: Array.isArray(group.names) ? group.names : [],
      available: group.available === true,
      reason: group.reason ?? null,
      ...(Array.isArray(group.modes) ? { modes: group.modes.map((mode) => ({ name: mode.name, available: mode.available === true, missingOperations: mode.missing_operations ?? [] })) } : {}),
    }))
    .filter((group) => group.names.length > 0 || group.modes);
  const reasonCounts = {};
  for (const group of availabilityGroups) {
    if (group.available) continue;
    const reason = group.reason ?? 'unknown';
    reasonCounts[reason] = (reasonCounts[reason] ?? 0) + 1;
  }
  const toolAvailability = {
    groups: availabilityGroups.length,
    availableGroups: availabilityGroups.filter((group) => group.available).length,
    availableOperations: availabilityGroups.filter((group) => group.available).reduce((sum, group) => sum + group.names.length, 0),
    unavailableByReason: reasonCounts,
    details: availabilityGroups.map((group) => ({
      available: group.available,
      operations: group.names.length || (group.modes?.length ?? 0),
      reason: group.reason,
      ...(group.modes ? { modes: group.modes } : {}),
      sampleOperations: group.available ? group.names.slice(0, 12) : group.names.slice(0, 4),
    })),
  };
  const providers = [];
  let totalGroups = 0;
  let availableGroups = 0;
  let availableOperations = 0;
  let unavailableOperations = 0;
  for (const capability of capabilities) {
    const provider = capability.provider ?? {};
    const groups = Array.isArray(capability.groups) ? capability.groups : [];
    let available = 0;
    let operationsAvailable = 0;
    let operationsUnavailable = 0;
    const blocked = [];
    for (const group of groups) {
      totalGroups += 1;
      const operations = Array.isArray(group.operations) ? group.operations : [];
      if (group.available === true) {
        available += 1;
        availableGroups += 1;
        operationsAvailable += operations.length;
        availableOperations += operations.length;
      } else {
        operationsUnavailable += operations.length;
        unavailableOperations += operations.length;
        blocked.push({
          operations: operations.slice(0, 6),
          operationCount: operations.length,
          reason: group.reason ?? null,
          availabilityCode: group.availability_code ?? null,
        });
      }
    }
    providers.push({
      id: provider.id ?? 'unknown',
      name: provider.name ?? provider.id ?? 'unknown',
      version: provider.version ?? null,
      groups: { total: groups.length, available, unavailable: groups.length - available },
      operations: { available: operationsAvailable, unavailable: operationsUnavailable },
      unavailableGroups: blocked,
    });
  }
  return {
    open: result?.open ?? null,
    providers,
    providerCount: providers.length,
    groups: { total: totalGroups, available: availableGroups, unavailable: totalGroups - availableGroups },
    operations: { available: availableOperations, unavailable: unavailableOperations },
    providersWithAvailableGroups: providers.filter((item) => item.groups.available > 0).map((item) => item.id),
    providersWithoutAvailableGroups: providers.filter((item) => item.groups.available === 0).map((item) => item.id),
    toolAvailability,
  };
}

export async function probeReaMcp(options = {}) {
  const envIn = options.env ?? process.env;
  const home = options.home ?? resolveDeployHome(envIn);
  const node = options.node;
  if (!node?.path) return { ok: false, reason: '没有可用的 Node.js 来启动 REA MCP 探针。' };
  const env = { ...envIn, DSH_REA_DEPLOY_HOME: home };
  delete env.DSH_REA_DEPLOY_VERSION;
  env.DSH_REA_DEPLOY_AUTO_INSTALL = '0';
  if (node.electron) env.ELECTRON_RUN_AS_NODE = '1';
  else delete env.ELECTRON_RUN_AS_NODE;
  const startedAt = Date.now();
  const child = spawn(node.path, [path.join(HERE, 'rea-mcp.mjs')], {
    env,
    cwd: home,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    if (stderr.length < 8192) stderr += chunk.toString('utf8');
  });
  child.stdin.on('error', () => {});
  const rl = readline.createInterface({ input: child.stdout });
  const pending = new Map();
  const notifications = [];
  let nextId = 1;
  let exited = false;
  let exitInfo = null;
  rl.on('line', (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (message.id !== undefined && pending.has(message.id)) {
      pending.get(message.id).resolve(message);
      pending.delete(message.id);
    } else if (message.method) {
      notifications.push(message.method);
      if (message.method === 'tools/list_changed') {
        // Not handled; probes read one complete generation.
      }
    }
  });
  const done = new Promise((resolve) => {
    child.once('close', (code, signal) => {
      exited = true;
      exitInfo = { code, signal };
      for (const [, entry] of pending) entry.reject(new Error(`REA MCP probe exited early (code ${code}, signal ${signal}). ${stderr.slice(-600)}`));
      pending.clear();
      resolve();
    });
  });
  function request(method, params, timeoutMs = 90000) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      if (exited) {
        reject(new Error(`REA MCP probe already exited. ${stderr.slice(-600)}`));
        return;
      }
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method} timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      pending.set(id, {
        resolve(message) {
          clearTimeout(timer);
          resolve(message);
        },
        reject(error) {
          clearTimeout(timer);
          reject(error);
        },
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }
  async function close() {
    try {
      child.stdin.end();
    } catch {}
    await Promise.race([
      done,
      new Promise((resolve) => setTimeout(resolve, 4000)),
    ]);
    if (!exited) {
      try {
        child.kill();
      } catch {}
      await Promise.race([done, new Promise((resolve) => setTimeout(resolve, 4000))]);
    }
    rl.close();
  }
  try {
    const init = await request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'dsh-rea-deploy/health', version: PLUGIN_VERSION },
    }, options.initTimeoutMs ?? 120000);
    if (init.error) throw new Error(`initialize failed: ${init.error.message ?? JSON.stringify(init.error)}`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    const tools = [];
    let cursor;
    let pages = 0;
    do {
      const reply = await request('tools/list', cursor ? { cursor } : {}, 60000);
      if (reply.error) throw new Error(`tools/list failed: ${reply.error.message ?? JSON.stringify(reply.error)}`);
      tools.push(...(reply.result?.tools ?? []));
      cursor = reply.result?.nextCursor;
      pages += 1;
      if (pages > 100) throw new Error('tools/list pagination did not terminate within 100 pages');
    } while (cursor);
    const toolNames = tools.map((tool) => tool.name);
    const result = {
      ok: true,
      elapsedMs: Date.now() - startedAt,
      server: init.result?.serverInfo ?? null,
      protocolVersion: init.result?.protocolVersion ?? null,
      tools: {
        count: tools.length,
        pages,
        hasBinarySession: toolNames.includes('binary_session'),
        hasOpenBinary: toolNames.includes('open_binary'),
        sample: toolNames.slice(0, 8),
      },
      capabilities: null,
      stderrTail: stderr.trim() ? stderr.trim().split('\n').slice(-6) : [],
    };
    if (toolNames.includes('binary_session')) {
      const call = await request('tools/call', { name: 'binary_session', arguments: { detail: 'complete' } }, options.capabilityTimeoutMs ?? 90000);
      if (call.error) {
        result.capabilities = { ok: false, reason: call.error.message ?? JSON.stringify(call.error) };
      } else {
        const text = (call.result?.content ?? []).filter((block) => block.type === 'text').map((block) => block.text).join('\n');
        let parsed;
        try {
          parsed = call.result?.structuredContent?.result ?? JSON.parse(text)?.result ?? call.result?.structuredContent;
        } catch {}
        if (call.result?.isError) {
          result.capabilities = { ok: false, reason: text.slice(0, 1200) || 'binary_session returned isError' };
        } else if (!parsed || !Array.isArray(parsed.capabilities)) {
          result.capabilities = { ok: false, reason: 'binary_session returned no capabilities array', preview: text.slice(0, 700) };
        } else {
          result.capabilities = { ok: true, ...summarizeCapabilities(parsed) };
        }
      }
    }
    return result;
  } catch (error) {
    return {
      ok: false,
      elapsedMs: Date.now() - startedAt,
      reason: errorText(error),
      stderrTail: stderr.trim() ? stderr.trim().split('\n').slice(-8) : [],
    };
  } finally {
    await close();
  }
}
