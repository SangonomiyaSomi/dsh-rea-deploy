import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getRuntimeStatus } from './runtime.mjs';
import { DeployError, errorText } from './util.mjs';

// REA 官方技能是运行时的一部分。这里只调用运行时自带的安装器，不复制它的文案或维护第二份技能包。
const OFFICIAL_CLIENTS = Object.freeze(['dsh']);
const moduleCache = new Map();

function officialContext(options = {}) {
  const env = options.env ?? process.env;
  const userHome = options.userHome ?? os.homedir();
  const platform = options.platform ?? process.platform;
  const runtime = options.runtime ?? getRuntimeStatus(env, { home: options.home });
  const runtimeDir = runtime?.ready && runtime.active?.ok !== false ? runtime.active?.runtimeDir ?? null : null;
  return { env, userHome, platform, runtime, runtimeDir };
}

async function officialModule(context, override) {
  if (override) return override;
  if (!context.runtimeDir) {
    throw new DeployError('RUNTIME_NOT_READY', 'REA 运行时尚未就绪；请先运行 rea_deploy_install 或点击“部署 / 修复 / 切换 REA”。');
  }
  const entry = path.join(context.runtimeDir, 'dist', 'application', 'SetupSkill.js');
  if (!moduleCache.has(entry)) {
    moduleCache.set(entry, import(pathToFileURL(entry).href));
  }
  try {
    return await moduleCache.get(entry);
  } catch (error) {
    moduleCache.delete(entry);
    throw new DeployError('OFFICIAL_SKILL_MODULE_UNAVAILABLE', `无法加载当前 REA 运行时自带的官方技能安装器（${entry}）：${errorText(error)}`);
  }
}

function skillIssue(issue) {
  if (!issue || typeof issue !== 'object') return {};
  return {
    ...(typeof issue.client === 'string' ? { client: issue.client } : {}),
    ...(typeof issue.path === 'string' ? { path: issue.path } : {}),
    ...(typeof issue.kind === 'string' ? { kind: issue.kind } : {}),
    ...(typeof issue.detail === 'string' ? { detail: issue.detail } : {}),
  };
}

function officialErrorDetails(error) {
  if (!error || typeof error !== 'object') return {};
  const details = {};
  for (const key of ['stage', 'path', 'reason', 'rollbackFailures', 'recoveryBackupPaths', 'completed']) {
    if (error[key] !== undefined) details[key] = error[key];
  }
  return details;
}

function skillBase(module) {
  const expectedFiles = Array.isArray(module.MANAGED_SKILL_FILES) ? [...module.MANAGED_SKILL_FILES] : [];
  return { expectedFileCount: expectedFiles.length, expectedFiles };
}

/**
 * 只读检查官方技能副本。返回值总会是 JSON 友好的对象；运行时缺失或模块损坏用 ready=false 表达。
 */
export async function inspectOfficialSkill(options = {}) {
  const context = officialContext(options);
  if (!context.runtimeDir) {
    return {
      ready: false,
      available: false,
      installed: false,
      canonical: false,
      version: null,
      toolCount: null,
      reaVersion: null,
      expectedFileCount: 0,
      expectedFiles: [],
      destinations: [],
      skillDirectory: null,
      issues: [],
      reason: 'REA 运行时尚未就绪；部署运行时后才会安装官方技能。',
    };
  }
  try {
    const module = await officialModule(context, options.module);
    const base = skillBase(module);
    const destinations = (await module.skillDestinations(context.userHome, [...OFFICIAL_CLIENTS], context.env, context.platform))
      .map((item) => ({ client: item.client, path: item.path }));
    const identity = await module.readInstalledSkillIdentity(context.userHome, [...OFFICIAL_CLIENTS], context.env, context.platform);
    const issues = Array.isArray(identity?.issues) ? identity.issues.map(skillIssue).filter((item) => Object.keys(item).length > 0) : [];
    // 官方 7.2.0 在文件缺失时仍返回身份对象（canonical=false、version=null，issues 全为 missing），
    // 而不是文档注释中的 undefined；只有全部缺失才表示未安装，有版本或存在非 missing 问题表示发现了副本。
    const absent = identity === undefined || identity === null
      || (identity.canonical !== true && identity.version == null && issues.length > 0 && issues.every((item) => item.kind === 'missing'));
    const installed = !absent;
    return {
      ready: installed && identity?.canonical === true,
      available: true,
      installed,
      canonical: installed && identity?.canonical === true,
      // 官方字段 version 是技能清单的 metadata.version（当前为 "64"），不是 rea-agents 发布版本。
      version: typeof identity?.version === 'string' ? identity.version : null,
      toolCount: typeof identity?.toolCount === 'number' ? identity.toolCount : null,
      reaVersion: typeof context.runtime?.active?.version === 'string' ? context.runtime.active.version : null,
      ...base,
      destinations,
      skillDirectory: destinations[0]?.path ?? null,
      issues,
      reason: installed
        ? (identity?.canonical === true ? 'REA 官方技能已安装，文件与当前运行时完全一致。' : '已发现官方技能副本，但与当前运行时不一致或缺少受管文件，可修复。')
        : '尚未安装 REA 官方技能。',
    };
  } catch (error) {
    const info = error instanceof DeployError ? { code: error.code, message: error.message } : { code: 'OFFICIAL_SKILL_CHECK_FAILED', message: errorText(error) };
    return {
      ready: false,
      available: false,
      installed: false,
      canonical: false,
      version: null,
      toolCount: null,
      reaVersion: typeof context.runtime?.active?.version === 'string' ? context.runtime.active.version : null,
      expectedFileCount: 0,
      expectedFiles: [],
      destinations: [],
      skillDirectory: null,
      issues: [],
      reason: '无法检查 REA 官方技能。',
      error: info,
    };
  }
}

/**
 * 调用 REA 官方安装器写入 DSH 用户技能目录，并重新读取验证；重复调用幂等。
 * 显式安装要求最终 canonical=true；失败会抛出带官方阶段/路径/回滚信息的 DeployError。
 */
export async function installOfficialSkill(options = {}) {
  const context = officialContext(options);
  const module = await officialModule(context, options.module);
  let outcome;
  try {
    outcome = await module.installCanonicalSkill(context.userHome, [...OFFICIAL_CLIENTS], context.env, context.platform);
  } catch (error) {
    throw new DeployError('OFFICIAL_SKILL_INSTALL_FAILED', `安装 REA 官方技能失败：${errorText(error)}`, officialErrorDetails(error));
  }
  if (!outcome?.ok) {
    const error = outcome?.error;
    throw new DeployError('OFFICIAL_SKILL_INSTALL_FAILED', `安装 REA 官方技能失败：${errorText(error)}`, officialErrorDetails(error));
  }
  const post = await inspectOfficialSkill({ ...options, runtime: { ready: true, active: { runtimeDir: context.runtimeDir, ok: true, version: context.runtime?.active?.version } } });
  if (!post.canonical) {
    throw new DeployError('OFFICIAL_SKILL_VERIFY_FAILED', `官方技能安装器已返回 ${outcome.value}，但回读未通过完整性验证。`, {
      outcome: outcome.value,
      issues: post.issues,
      error: post.error ?? null,
    });
  }
  const changed = outcome.value === 'installed';
  return {
    ok: true,
    changed,
    outcome: outcome.value,
    message: changed ? `已安装并校验 REA 官方技能，DSH 下一次发现技能时将加载 ${post.expectedFileCount} 个受管文件。` : 'REA 官方技能已安装且与当前运行时一致，无需修改。',
    ...post,
  };
}
