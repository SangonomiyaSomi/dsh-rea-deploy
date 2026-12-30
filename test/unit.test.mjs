import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  ENGINE_IDS,
  DEFAULT_REA_VERSION,
  REQUIRED_RUNTIME_FILES,
} from '../lib/constants.mjs';
import { ENGINE_CATALOG, VISIBLE_ENGINE_CATALOG, getCatalogEntry, platformApplies } from '../lib/catalog.mjs';
import { installEngine, importEngine, removeEngine } from '../lib/engine-install.mjs';
import { summarizeDoctorReport } from '../lib/health.mjs';
import { evaluateEngine, getEngineStatus } from '../lib/probes.mjs';
import { validateReaRuntime } from '../lib/runtime.mjs';
import {
  isExactReaVersion,
  isSupportedReaNode,
  normalizeReaVersion,
  publicError,
  errorText,
} from '../lib/util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function tempDir(prefix = 'dsh-rea-deploy-unit-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function fakeRuntime(dir, version = '7.2.0') {
  write(path.join(dir, 'package.json'), JSON.stringify({ name: 'rea-agents', version, type: 'module', engines: { node: '^22.23.4 || ^24.22.1 || >=26.12.1' } }));
  for (const relative of REQUIRED_RUNTIME_FILES) write(path.join(dir, ...relative.split('/')), '// fixture\n');
  fs.mkdirSync(path.join(dir, 'node_modules'), { recursive: true });
  if (process.platform === 'win32') {
    const addonContent = Buffer.from('fixture native addon bytes');
    const sha = crypto.createHash('sha256').update(addonContent).digest('hex');
    const addonDir = path.join(dir, 'native', 'windows', 'build');
    write(path.join(addonDir, 'rea-windows-x64.node'), addonContent);
    write(path.join(addonDir, 'manifest.json'), JSON.stringify({
      platform: 'win32', architecture: 'x64', abiVersion: 1, nodeApiVersion: 8,
      artifact: 'rea-windows-x64.node', packageVersion: version, artifactSha256: sha,
    }));
  }
}

test('REA 版本边界与 Node engines 判断', () => {
  const cases = [
    ['22.23.3', false], ['22.23.4', true], ['22.99.0', true],
    ['24.22.0', false], ['24.22.1', true], ['24.22.3', true],
    ['25.0.0', false], ['26.12.0', false], ['26.12.1', true], ['26.15.1', true], ['27.0.0', true],
    ['garbage', false], ['', false],
  ];
  for (const [version, expected] of cases) assert.equal(isSupportedReaNode(version), expected, version);
});

test('REA 版本必须是精确 semver，拒绝标签、路径与范围', () => {
  assert.equal(DEFAULT_REA_VERSION, '7.2.0');
  assert.equal(normalizeReaVersion(' 7.2.0 '), '7.2.0');
  for (const bad of ['latest', 'v7.2.0', '7.2', '7.2.x', '^7.2.0', '../7.2.0', '7.2.0/evil', '', null, 720]) {
    assert.equal(isExactReaVersion(bad), false, String(bad));
    assert.throws(() => normalizeReaVersion(bad), (error) => error.code === 'INVALID_VERSION');
  }
});

test('运行时校验：完整、版本不符、缺文件、addon 被篡改', { skip: process.platform !== 'win32' }, () => {
  const dir = tempDir();
  try {
    fakeRuntime(dir, '7.2.0');
    const ok = validateReaRuntime(dir, '7.2.0');
    assert.equal(ok.ok, true, ok.reasons.join(' '));
    assert.equal(ok.version, '7.2.0');
    assert.equal(ok.addon.artifact, 'rea-windows-x64.node');
    assert.match(ok.addon.sha256, /^[0-9a-f]{64}$/);

    const wrongVersion = validateReaRuntime(dir, '7.1.0');
    assert.equal(wrongVersion.ok, false);
    assert.ok(wrongVersion.reasons.some((reason) => reason.includes('does not match requested')));

    fs.appendFileSync(path.join(dir, 'native', 'windows', 'build', 'rea-windows-x64.node'), 'tampered');
    const tampered = validateReaRuntime(dir, '7.2.0');
    assert.equal(tampered.ok, false);
    assert.ok(tampered.reasons.some((reason) => reason.includes('SHA-256')));

    fs.rmSync(path.join(dir, 'dist', 'mcp', 'main.js'));
    const missing = validateReaRuntime(dir, '7.2.0');
    assert.ok(missing.reasons.some((reason) => reason.includes('dist/mcp/main.js')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('目录元数据：每个 id 唯一，用途/适用系统/文档完整，Windows 上不适用项明确', () => {
  assert.equal(ENGINE_CATALOG.filter((entry) => entry.hidden).length, 0);
  const ids = VISIBLE_ENGINE_CATALOG.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ENGINE_IDS) assert.ok(getCatalogEntry(id), `missing catalog entry ${id}`);
  for (const entry of VISIBLE_ENGINE_CATALOG) {
    assert.ok(entry.name && entry.usage && entry.usage.length > 10, entry.id);
    assert.ok(Array.isArray(entry.platforms) && entry.platforms.length > 0, entry.id);
    assert.ok(entry.docs && entry.docs.startsWith('https://'), entry.id);
    if (entry.install) assert.ok(entry.installHint || entry.install.kind, entry.id);
  }
  assert.deepEqual(getCatalogEntry('mitmproxy').platforms, ['linux']);
  assert.deepEqual(getCatalogEntry('hopper').platforms, ['darwin', 'linux']);
  assert.deepEqual(getCatalogEntry('kuna').platforms, ['darwin', 'linux']);
  assert.deepEqual(getCatalogEntry('wabt').install.assets['win32:x64'].format, 'tar.gz');
  assert.ok(getCatalogEntry('wabt').install.assets['win32:x64'].url.endsWith('.tar.gz'));
  assert.equal(getCatalogEntry('jadx').version, '0.8.0');
  assert.equal(getCatalogEntry('jadx').install.sha256, '4b9a01c23845c123c217840182d2b5f2c26a7ca20dec3d08810b310fc80a2372');
});

test('不适用当前系统的工具：状态为 unsupported_platform，安装与导入都在下载前拒绝', { skip: process.platform !== 'win32' }, async () => {
  const home = tempDir();
  try {
    for (const id of ['hopper', 'kuna', 'mitmproxy', 'binwalk', 'unblob', 'sigrok', 'pwntools', 'wakaru']) {
      const status = evaluateEngine(getCatalogEntry(id), { ...process.env, REA_DEPLOY_TEST: '1' }, home);
      assert.equal(status.applicable, false, id);
      assert.equal(status.status, 'unsupported_platform', id);
      assert.equal(status.install.supported, false, id);
      assert.match(status.reason, /不适用/, id);
      await assert.rejects(() => installEngine(id, { home }), (error) => error.code === 'UNSUPPORTED_PLATFORM', id);
      assert.throws(() => importEngine(id, process.execPath, { home }), (error) => error.code === 'UNSUPPORTED_PLATFORM', id);
    }
    assert.equal(platformApplies(getCatalogEntry('tshark'), 'win32'), true);
    assert.equal(platformApplies(getCatalogEntry('tshark'), 'linux'), true);
    assert.equal(platformApplies(getCatalogEntry('tshark'), 'darwin'), false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('干净环境下缺失工具保持 missing，不会因自动候选路径不存在而误报 misconfigured', () => {
  const home = tempDir();
  const local = tempDir();
  try {
    const env = { PATH: '', LOCALAPPDATA: local, APPDATA: local, ProgramFiles: local, 'ProgramFiles(x86)': local, SystemRoot: process.env.SystemRoot ?? 'C:\\Windows' };
    for (const id of ['wabt', 'jadx', 'apktool', 'adb', 'rizin', 'objdump', 'frida', 'tshark']) {
      const status = evaluateEngine(getCatalogEntry(id), env, home);
      assert.equal(status.status, 'missing', `${id}: ${status.reason}`);
    }
    const status = getEngineStatus({ env, home });
    assert.equal(status.counts.misconfigured, 0);
    assert.ok(status.counts.unsupported >= 8);
    assert.ok(status.engines.find((item) => item.id === 'jeb').status === 'optional_external');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(local, { recursive: true, force: true });
  }
});

test('手工安装专属工具返回可读的 MANUAL_INSTALL_REQUIRED，未知 id 被拒绝', async () => {
  await assert.rejects(() => installEngine('ghidra'), (error) => error.code === 'MANUAL_INSTALL_REQUIRED' && /Ghidra/.test(error.message));
  await assert.rejects(() => installEngine('no-such-engine'), (error) => error.code === 'UNKNOWN_ENGINE');
  assert.throws(() => removeEngine('no-such-engine'), (error) => error.code === 'UNKNOWN_ENGINE');
});

function registerFake() {
  const tools = new Map();
  const disposers = [];
  const ctx = {
    effect(fn) {
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose);
      return dispose;
    },
    tools: {
      register(tool) {
        assert.equal(tools.has(tool.name), false);
        tools.set(tool.name, tool);
        return () => tools.delete(tool.name);
      },
    },
  };
  return { tools, disposers, ctx };
}

test('Host 插件注册七个工具，状态工具真实返回矩阵与官方技能状态，卸载清理生效', async () => {
  const plugin = await import('../lib/index.js');
  assert.equal(plugin.name, 'dsh-rea-deploy');
  assert.deepEqual(plugin.inject, ['tools']);
  const { tools, disposers, ctx } = registerFake();
  plugin.apply(ctx);
  assert.deepEqual([...tools.keys()].sort(), [
    'rea_deploy_health', 'rea_deploy_import_engine', 'rea_deploy_install',
    'rea_deploy_install_engine', 'rea_deploy_install_skill', 'rea_deploy_remove_engine', 'rea_deploy_status',
  ]);
  for (const tool of tools.values()) {
    assert.equal(typeof tool.description, 'string');
    assert.equal(typeof tool.execute, 'function');
    assert.equal(typeof tool.output.render, 'function');
    assert.equal(tool.parameters.type, 'object');
    const blocks = tool.output.render({}, { ok: true });
    assert.equal(blocks[0].type, 'text');
    assert.deepEqual(JSON.parse(blocks[0].text), { ok: true });
  }
  const status = await tools.get('rea_deploy_status').execute({}, { signal: new AbortController().signal });
  assert.equal(status.ok, true, JSON.stringify(status.error));
  // DSH 工具结果通道要求无损 JSON；可选探测字段为 undefined 时不能原样透传。
  assert.deepEqual(status, JSON.parse(JSON.stringify(status)));
  assert.equal(status.plugin.version, '1.2.5');
  assert.equal(status.runtime.desiredVersion, '7.2.0');
  assert.equal(typeof status.official.available, 'boolean');
  assert.equal(typeof status.official.ready, 'boolean');
  assert.equal(status.official.available, status.runtime.ready, '运行时健康时可加载其官方技能安装器');
  if (status.runtime.ready) assert.equal(status.official.expectedFileCount, 10);
  assert.ok(Array.isArray(status.engines.items));
  assert.ok(status.engines.items.some((item) => item.id === 'mitmproxy' && item.status === 'unsupported_platform'));
  assert.ok(status.environment.exported.every((item) => typeof item.envVar === 'string'));
  const bad = await tools.get('rea_deploy_install').execute({ version: '../evil' }, {});
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, 'INVALID_VERSION');
  for (const dispose of disposers.reverse()) dispose();
  assert.equal(tools.size, 0);
});

test('doctor 摘要保留 provider 可用性与失败原因，不把可选缺失误当核心失败', () => {
  const summary = summarizeDoctorReport({
    healthy: false,
    environment_healthy: false,
    checks: [
      { name: 'node', ok: true, classification: 'healthy', detail: '26.15.1' },
      { name: 'host', ok: true, classification: 'healthy', detail: 'win32 x64' },
      { name: 'skill:identity', ok: false, classification: 'config_drift', detail: 'missing', remediation: 'x'.repeat(900) },
    ],
    providerInspections: [
      { id: 'ghidra', configured: true, available: true, providerVersion: '12.2', checks: [] },
      { id: 'kuna', configured: false, available: false, checks: [{ name: 'installation', ok: false, classification: 'unsupported_host', detail: 'Use Linux or macOS', code: 'unsupported_host' }] },
    ],
  }, { exitCode: 1, elapsedMs: 42 });
  assert.equal(summary.ran, true);
  assert.equal(summary.exitCode, 1);
  assert.equal(summary.coreRuntimeOk, true);
  assert.deepEqual(summary.availableProviders, ['ghidra']);
  assert.equal(summary.unavailableProviders[0].id, 'kuna');
  assert.match(summary.unavailableProviders[0].reason, /Linux or macOS/);
  assert.ok(summary.checks.find((check) => check.name === 'skill:identity').remediation.length <= 601);
  assert.match(summary.note, /reaHealthy/);
});

test('安装配置与静态资源：patch、locale、icon、files 与包出口一致', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'dsh-rea-deploy');
  assert.equal(pkg.version, '1.2.5');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(pkg.engines.dsh, '>=0.3.0-rc.1', '宿主声明保留最低版本，不再设置上限');
  assert.ok(pkg.exports['./locale/*.json']);
  assert.ok(pkg.exports['./icon']);
  assert.equal(pkg.exports['./client'], './lib/client.js');
  assert.equal(pkg.dsh.client.platform, 'web');
  assert.equal(pkg.dsh.client.immediately, true);
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-slots'));
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-locale'));
  for (const dir of ['bin', 'lib', 'locale']) assert.ok(pkg.files.includes(dir), dir);
  assert.ok(pkg.files.includes('screenshots.json'), '市场截图清单必须随 npm 包发布');
  const marketShots = JSON.parse(fs.readFileSync(path.join(ROOT, 'screenshots.json'), 'utf8'));
  assert.equal(marketShots.length, 3);
  for (const rel of marketShots) {
    assert.match(rel, /^docs\/screenshots\/[a-z0-9-]+\.webp$/);
    assert.ok(fs.statSync(path.join(ROOT, rel)).size > 0, rel);
  }
  const patch = fs.readFileSync(path.join(ROOT, 'cordis.patch.yml'), 'utf8');
  for (const needle of ["id: dsh-rea-deploy", "id: dsh-rea-deploy-mcp", "name: '@deepseek-ai/dsh-mcp-client'", 'serverName: rea', 'transport: stdio', 'toolCallTimeoutMs: 900000', 'startupTimeoutMs: 900000', 'node_modules/dsh-rea-deploy/lib/rea-mcp.mjs', 'ELECTRON_RUN_AS_NODE']) {
    assert.ok(patch.includes(needle), needle);
  }
  for (const locale of ['en', 'zh']) {
    const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'locale', `${locale}.json`), 'utf8')).meta;
    assert.ok(meta.title.length > 1);
    assert.ok(meta.description.includes('mcp__rea__') || meta.description.includes('rea_deploy_status'));
    assert.equal(meta.detail, undefined, '没有详情图时不声明 meta.detail');
  }
  const icon = fs.readFileSync(path.join(ROOT, 'icon.svg'), 'utf8');
  assert.match(icon, /^<svg[^>]+width="36"[^>]+height="36"[^>]+viewBox="0 0 36 36"/);
  assert.ok(!/<script|<style|<text|<image|foreignObject/i.test(icon));
  assert.ok(Buffer.byteLength(icon) <= 256 * 1024);
  for (const file of ['lib/index.js', 'lib/client.js', 'lib/web-api.mjs', 'lib/operations.mjs', 'lib/official.mjs', 'lib/rea-mcp.mjs', 'bin/dsh-rea-deploy.mjs', 'README.md', 'LICENSE', 'icon.svg', 'cordis.patch.yml']) {
    assert.ok(fs.existsSync(path.join(ROOT, file)), file);
  }
  const error = publicError(Object.assign(new Error('x'), { code: 'X' }));
  assert.equal(error.code, 'INTERNAL_ERROR');
  assert.equal(errorText(new Error('boom')), 'boom');
});

test('MCP 启动器优先使用当前 profileContext.dir，并为旧运行时保留回退', () => {
  const patch = fs.readFileSync(path.join(ROOT, 'cordis.patch.yml'), 'utf8');
  const literal = /^\s*args: !!js "(.+)"\s*$/m.exec(patch)?.[1];
  assert.ok(literal, 'patch 中应包含单行 !!js args 表达式');
  const resolveArgs = (ctx, env) => {
    const sandbox = { ctx, process: { env } };
    // vm 在不同 realm 创建数组；展开到当前 realm，便于用严格深度比较断言。
    return [...vm.runInNewContext(literal, sandbox, { filename: 'cordis.patch.yml#mcp-args' })];
  };
  const expected = (profile) => [profile + '/node_modules/dsh-rea-deploy/lib/rea-mcp.mjs'];

  // DSH 0.4.0 的 web profile：进程环境没有 DSH_PROFILE_DIR/DSH_PROFILE，必须跟随当前 profileContext。
  const webProfile = 'D:\\dsh-home\\profiles\\web';
  let dshHomePathCalled = false;
  assert.deepEqual(resolveArgs({
    get: (name) => {
      assert.equal(name, 'profileContext');
      return { name: 'web', dir: webProfile };
    },
    dshHomePath: () => {
      dshHomePathCalled = true;
      throw new Error('must not fall back');
    },
  }, {}), expected(webProfile));
  assert.equal(dshHomePathCalled, false);

  // 0.3.x 等旧运行时：没有 profileContext 服务时沿用 DSH_PROFILE_DIR。
  const legacyProfile = 'D:\\legacy-home\\profiles\\desktop';
  assert.deepEqual(resolveArgs({
    get: () => undefined,
    dshHomePath: () => { throw new Error('must not fall back'); },
  }, { DSH_PROFILE_DIR: legacyProfile }), expected(legacyProfile));

  // 无 profileContext 且无 profile 环境变量时，保留原 dshHomePath('profiles', 'desktop') 回退。
  let homeArgs;
  const fallbackCtx = {
    get: () => undefined,
    dshHomePath: (...parts) => {
      homeArgs = parts;
      return 'C:\\fallback-home';
    },
  };
  assert.deepEqual(resolveArgs(fallbackCtx, {}), expected('C:\\fallback-home'));
  assert.deepEqual(homeArgs, ['profiles', 'desktop']);

  // 进程环境提供 DSH_PROFILE 时仍作为最后一级回退。
  assert.deepEqual(resolveArgs(fallbackCtx, { DSH_PROFILE: 'tui' }), expected('C:\\fallback-home'));
  assert.deepEqual(homeArgs, ['profiles', 'tui']);
});
