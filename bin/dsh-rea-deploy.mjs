#!/usr/bin/env node
import process from 'node:process';
import { DEFAULT_REA_VERSION, PLUGIN_NAME, PLUGIN_VERSION } from '../lib/constants.mjs';
import { getHealthReport } from '../lib/health.mjs';
import { importEngine, installEngine, removeEngine } from '../lib/engine-install.mjs';
import { runMcpLauncher } from '../lib/launcher.mjs';
import { inspectOfficialOperation, installReaOperation } from '../lib/operations.mjs';
import { resolveDeployHome } from '../lib/paths.mjs';
import { envPreview, getEngineStatus } from '../lib/probes.mjs';
import { getRuntimeStatus } from '../lib/runtime.mjs';
import { normalizeReaVersion, publicError, requestedReaVersion } from '../lib/util.mjs';

const args = process.argv.slice(2);
const command = args[0] ?? 'help';
const rest = args.slice(1);
const json = rest.includes('--json');
const positional = rest.filter((arg) => !arg.startsWith('--'));
const log = (message) => process.stderr.write(`[dsh-rea-deploy] ${message}\n`);

function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function help() {
  const lines = [
    'dsh-rea-deploy ' + PLUGIN_VERSION,
    '',
    '用法:',
    '  dsh-rea-deploy status [--json]             检查运行时、REA 与全部引擎/工具',
    '  dsh-rea-deploy install [VERSION] [--json]  安装/修复/激活 REA（默认 ' + DEFAULT_REA_VERSION + '）',
    '  dsh-rea-deploy engines [list] [--json]     列出引擎/外部工具矩阵',
    '  dsh-rea-deploy engines install ID          安装受管引擎/外部工具',
    '  dsh-rea-deploy engines import ID PATH      探测并登记已有安装',
    '  dsh-rea-deploy engines remove ID           移除托管文件或取消登记',
    '  dsh-rea-deploy health [--provider ID] [--json]  能力体检（会运行 REA doctor）',
    '  dsh-rea-deploy mcp                         以 stdio 转发 REA MCP（供 DSH 调用）',
    '  dsh-rea-deploy version',
    '',
    '数据目录: ' + resolveDeployHome(process.env),
    '',
  ];
  process.stdout.write(lines.join('\n'));
}

function humanStatus(status, engines, preview, official) {
  const lines = [];
  lines.push(`${PLUGIN_NAME} ${PLUGIN_VERSION}`);
  lines.push(`数据目录: ${status.home}`);
  lines.push(`Node: ${status.node.found ? `v${status.node.version} (${status.node.path})` : '未找到受支持版本'}；npm: ${status.node.npm?.found ? status.node.npm.path : '未找到'}`);
  lines.push(`REA 期望版本: ${status.desiredVersion}；自动安装: ${status.autoInstall ? '开' : '关'}`);
  if (status.active) lines.push(`当前激活: ${status.active.version} — ${status.active.ok ? '完整可用' : `损坏：${status.active.reasons.join(' ')}`}`);
  else lines.push('当前激活: 尚未安装（首次启动 MCP 时自动部署，或运行 install）');
  if (official) {
    lines.push(official.ready
      ? `官方 REA 技能: 已完整安装 ${official.version ?? ''}（${official.toolCount ?? '?'} 个工具）— ${official.skillDirectory ?? official.destinations.map((item) => item.path).join(', ')}`
      : `官方 REA 技能: ${official.installed ? '需修复' : '未安装'} — ${official.reason}${official.skillDirectory ? ` (${official.skillDirectory})` : ''}`);
  }
  lines.push(`引擎/外部工具: 当前系统适用 ${engines.counts.applicable}，可用 ${engines.counts.ok}，缺少 ${engines.counts.missing}，配置异常 ${engines.counts.misconfigured}，不适用 ${engines.counts.unsupported}，可选外部服务 ${engines.counts.optionalExternal}`);
  for (const engine of engines.engines) {
    if (engine.ok) lines.push(`  [可用] ${engine.name} ${engine.version ?? ''} — ${engine.envVar ?? 'PATH'} ← ${engine.path}`);
    else if (engine.status === 'unsupported_platform') lines.push(`  [不适用] ${engine.name}（仅 ${engine.applicableSystems}）`);
    else if (engine.status === 'optional_external') lines.push(`  [外部服务] ${engine.name} — ${engine.reason}`);
    else lines.push(`  [${engine.status === 'misconfigured' ? '异常' : '缺少'}] ${engine.name} — ${engine.reason}`);
  }
  if (preview.exported.length > 0) {
    lines.push('将注入 REA 子进程的环境变量:');
    for (const item of preview.exported) lines.push(`  ${item.envVar}=${item.value}  (${item.source})`);
  }
  process.stdout.write(`${lines.join('\n')}\n`);
}

function humanHealth(report) {
  const lines = [];
  lines.push(`能力体检 ${report.generatedAt}`);
  lines.push(`REA 运行时: ${report.runtime.ready ? report.runtime.active.version : '未就绪'}`);
  lines.push(`引擎矩阵: 可用 ${report.engines.counts.ok} / 适用 ${report.engines.counts.applicable}；缺少 ${report.engines.counts.missing}；异常 ${report.engines.counts.misconfigured}；不适用 ${report.engines.counts.unsupported}`);
  if (report.doctor?.ran) {
    lines.push(`REA doctor: exit=${report.doctor.exitCode}；核心运行时 ${report.doctor.coreRuntimeOk ? '正常' : '异常'}；可用 provider: ${report.doctor.availableProviders.join(', ') || '无'}`);
    for (const provider of report.doctor.providers ?? []) {
      lines.push(`  [${provider.available ? '可用' : '不可用'}] ${provider.id}${provider.version ? ` ${provider.version}` : ''}${provider.reason ? ` — ${provider.reason}` : ''}`);
    }
  } else {
    lines.push(`REA doctor: 未运行 — ${report.doctor?.reason ?? '未知原因'}`);
  }
  if (report.mcp?.ran) {
    if (report.mcp.ok) {
      lines.push(`MCP 能力探针: 握手成功，server ${report.mcp.server?.name ?? '?'} ${report.mcp.server?.version ?? ''}；tools/list ${report.mcp.tools?.count ?? 0} 个工具`);
      if (report.mcp.capabilities?.ok) {
        lines.push(`能力分组: 可用 ${report.mcp.capabilities.groups.available} / ${report.mcp.capabilities.groups.total}；可用操作 ${report.mcp.capabilities.operations.available}；有可用能力的 provider: ${report.mcp.capabilities.providersWithAvailableGroups.join(', ') || '无'}`);
        const availability = report.mcp.capabilities.toolAvailability;
        if (availability) lines.push(`工具可用性: 可用工具组 ${availability.availableGroups} / ${availability.groups}，可用操作 ${availability.availableOperations}；不可用原因 ${JSON.stringify(availability.unavailableByReason)}`);
      } else if (report.mcp.capabilities) {
        lines.push(`binary_session 能力报告: ${report.mcp.capabilities.reason ?? '不可用'}`);
      }
    } else {
      lines.push(`MCP 能力探针: 失败 — ${report.mcp.reason ?? '未知原因'}`);
    }
  }
  process.stdout.write(`${lines.join('\n')}\n`);
}

try {
  if (command === 'version' || command === '--version' || command === '-v') {
    process.stdout.write(`${PLUGIN_VERSION}\n`);
  } else if (command === 'help' || command === '--help' || command === '-h') {
    help();
  } else if (['status', 'engines', 'st', 'engine'].includes(command)) {
    const env = process.env;
    const home = resolveDeployHome(env);
    let action = 'status';
    let engineArgs = [];
    if (command === 'engines' || command === 'engine') {
      action = positional[0] === undefined || positional[0] === 'list' ? 'list' : positional[0];
      engineArgs = positional.slice(action === 'list' ? 1 : 1);
    }
    if (action === 'install') {
      if (!engineArgs[0]) throw new Error('engines install 需要引擎 id');
      printJson(await installEngine(engineArgs[0], { env, home, log }));
    } else if (action === 'import') {
      if (!engineArgs[0] || !engineArgs[1]) throw new Error('用法: engines import ID PATH');
      printJson(importEngine(engineArgs[0], engineArgs[1], { env, home }));
    } else if (action === 'remove') {
      if (!engineArgs[0]) throw new Error('engines remove 需要引擎 id');
      printJson(removeEngine(engineArgs[0], { env, home }));
    } else if (action === 'list' || action === 'status') {
      const status = getRuntimeStatus(env, { home });
      const engines = getEngineStatus({ env, home });
      const preview = envPreview(env, { home });
      const official = action === 'status' ? await inspectOfficialOperation({ env, home }) : undefined;
      if (json) printJson({ ok: true, runtime: status, ...(official ? { official } : {}), engines: { counts: engines.counts, items: engines.engines }, environment: preview });
      else if (action === 'list') {
        for (const engine of engines.engines) {
          process.stdout.write(`${engine.status === 'ok' ? '[可用]' : engine.status === 'unsupported_platform' ? '[不适用]' : engine.status === 'optional_external' ? '[外部]' : `[${engine.status}]`} ${engine.id} — ${engine.name}${engine.version ? ` ${engine.version}` : ''}${engine.docs ? `  ${engine.docs}` : ''}\n    用途: ${engine.usage}\n    适用系统: ${engine.applicableSystems}\n`);
        }
      } else humanStatus(status, engines, preview, official);
    } else {
      throw new Error(`未知 engines 子命令: ${action}`);
    }
  } else if (command === 'install') {
    const env = process.env;
    const version = normalizeReaVersion(positional[0] ?? requestedReaVersion(env) ?? DEFAULT_REA_VERSION);
    printJson(await installReaOperation({ env, version, log }));
  } else if (command === 'health' || command === 'doctor') {
    const providerIndex = rest.indexOf('--provider');
    const provider = providerIndex >= 0 ? rest[providerIndex + 1] : undefined;
    const report = await getHealthReport({ env: process.env, provider, doctor: true });
    if (json) printJson(report);
    else humanHealth(report);
  } else if (command === 'mcp' || command === 'launch') {
    const outcome = await runMcpLauncher();
    process.exitCode = outcome.code ?? 1;
  } else {
    throw new Error(`未知命令: ${command}。运行 dsh-rea-deploy help 查看用法。`);
  }
} catch (error) {
  const info = publicError(error);
  process.stderr.write(`[dsh-rea-deploy] ${info.code}: ${info.message}\n`);
  if (process.env.DSH_REA_DEPLOY_DEBUG === '1' && error?.stack) process.stderr.write(`${error.stack}\n`);
  process.exitCode = 1;
}
