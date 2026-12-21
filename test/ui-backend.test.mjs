import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createReaDeployApi } from '../lib/web-api.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function withApi(handler, run) {
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/rea-deploy-api/status') return handler.status(req, res);
    if (pathname === '/rea-deploy-api/action') return handler.action(req, res);
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{"ok":false}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('控制面板 HTTP API：状态、错误方法、未知动作、输入校验与不适用系统拒绝', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-rea-deploy-api-'));
  try {
    const api = createReaDeployApi({ env: process.env, home });
    await withApi(api, async (base) => {
      const response = await fetch(`${base}/rea-deploy-api/status`);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.match(response.headers.get('content-type'), /application\/json/);
      const status = await response.json();
      assert.equal(status.ok, true);
      assert.equal(status.plugin.name, 'dsh-rea-deploy');
      assert.equal(typeof status.runtime.ready, 'boolean');
      assert.ok(status.engines.items.length >= 25);
      assert.ok(Array.isArray(status.environment.exported));
      assert.equal(status.lastHealth, null);
      assert.ok(status.engines.items.some((item) => item.id === 'mitmproxy' && item.status === 'unsupported_platform'));

      const wrongMethod = await fetch(`${base}/rea-deploy-api/status`, { method: 'POST', body: '{}' });
      assert.equal(wrongMethod.status, 405);
      assert.equal(wrongMethod.headers.get('allow'), 'GET, HEAD');

      const getAction = await fetch(`${base}/rea-deploy-api/action`);
      assert.equal(getAction.status, 405);
      assert.equal(getAction.headers.get('allow'), 'POST');

      const post = async (body) => {
        const res = await fetch(`${base}/rea-deploy-api/action`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });
        return { res, json: await res.json() };
      };
      const invalidJson = await post('{not json');
      assert.equal(invalidJson.res.status, 400);
      assert.equal(invalidJson.json.error.code, 'INVALID_JSON');
      const notObject = await post('[]');
      assert.equal(notObject.res.status, 400);
      assert.equal(notObject.json.error.code, 'INVALID_REQUEST');
      const unknown = await post({ action: 'rm -rf /' });
      assert.equal(unknown.res.status, 400);
      assert.equal(unknown.json.error.code, 'UNKNOWN_ACTION');
      const invalidVersion = await post({ action: 'install-runtime', version: '../7.2.0' });
      assert.equal(invalidVersion.res.status, 400);
      assert.equal(invalidVersion.json.ok, false);
      assert.equal(invalidVersion.json.error.code, 'INVALID_VERSION');
      const unsupported = await post({ action: 'install-engine', id: 'hopper' });
      assert.equal(unsupported.res.status, 422);
      assert.equal(unsupported.json.error.code, 'UNSUPPORTED_PLATFORM');
      assert.deepEqual(unsupported.json.logs, []);
      const manual = await post({ action: 'install-engine', id: 'ghidra' });
      assert.equal(manual.res.status, 422);
      assert.equal(manual.json.error.code, 'MANUAL_INSTALL_REQUIRED');
      const unknownEngine = await post({ action: 'remove-engine', id: 'no-such' });
      assert.equal(unknownEngine.res.status, 400);
      assert.equal(unknownEngine.json.error.code, 'UNKNOWN_ENGINE');
    });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('控制面板 HTTP API：导入与移除走与工具相同的核心并只写自己的登记表', { skip: process.platform !== 'win32' }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-rea-deploy-api-import-'));
  const rizin = 'C:\\Program Files\\Rizin\\bin\\rizin.exe';
  if (!fs.existsSync(rizin)) return;
  try {
    const api = createReaDeployApi({ env: process.env, home });
    await withApi(api, async (base) => {
      const post = async (body) => {
        const res = await fetch(`${base}/rea-deploy-api/action`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
        return { res, json: await res.json() };
      };
      const imported = await post({ action: 'import-engine', id: 'rizin', path: rizin });
      assert.equal(imported.res.status, 200, JSON.stringify(imported.json));
      assert.equal(imported.json.ok, true);
      assert.equal(imported.json.result.status, 'imported');
      assert.equal(imported.json.result.version, '0.9.1');
      const registryFile = path.join(home, 'engines.registry.json');
      const registry = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
      assert.equal(registry.engines.rizin.source, 'imported');
      assert.equal(registry.engines.rizin.path, rizin);
      assert.equal(fs.existsSync(rizin), true);
      const status = await (await fetch(`${base}/rea-deploy-api/status`)).json();
      assert.equal(status.engines.items.find((item) => item.id === 'rizin').ok, true);
      const rejected = await post({ action: 'import-engine', id: 'ghidra', path: process.execPath });
      assert.equal(rejected.res.status, 400);
      assert.equal(rejected.json.error.code, 'VERIFICATION_FAILED');
      const removed = await post({ action: 'remove-engine', id: 'rizin' });
      assert.equal(removed.res.status, 200);
      assert.equal(removed.json.result.forgotRegistration, true);
      assert.equal(removed.json.result.removedManaged, false);
      assert.equal(fs.existsSync(rizin), true, 'external installation must remain');
      assert.equal(JSON.parse(fs.readFileSync(registryFile, 'utf8')).engines.rizin, undefined);
    });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

function loadClientFactory() {
  const source = fs.readFileSync(path.join(ROOT, 'lib', 'client.js'), 'utf8');
  let loaded;
  const sandbox = { window: { __ModuleLoader__: { load(definition) { loaded = definition; } }, localStorage: { getItem() { return null; }, setItem() {} } } };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox, { filename: 'lib/client.js' });
  const ReactFake = {
    createElement() { return null; },
    Fragment: Symbol('Fragment'),
    useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}]; },
    useEffect() {},
    useCallback(fn) { return fn; },
    useRef(value) { return { current: value }; },
    useReducer(initial) { return [initial, () => {}]; },
  };
  return loaded.factory((name) => {
    if (name === 'react') return ReactFake;
    throw new Error(`unexpected Client require: ${name}`);
  });
}

test('Client 模块：懒工厂格式、双语字典完整、注册主面板/原生详情快捷按钮/默认固定的侧栏入口，无 Harness 包导入', () => {
  const source = fs.readFileSync(path.join(ROOT, 'lib', 'client.js'), 'utf8');
  assert.match(source, /window\.__ModuleLoader__\.load\(\{\s*id: 'dsh-rea-deploy'/);
  assert.ok(!/require\(['"]@deepseek-ai\//.test(source), 'Client must not require Harness Client packages');
  assert.ok(!/document\.body|innerHTML|createPortal/.test(source));
  const plugin = loadClientFactory();
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'locale']);
  const registrations = [];
  const disposers = [];
  const dictionaries = {};
  const fakeCtx = {
    effect(fn) {
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose);
      return dispose;
    },
    locale: {
      register(ns, dicts) {
        assert.equal(ns, 'dsh-rea-deploy');
        Object.assign(dictionaries, dicts);
        return () => {};
      },
      subscribe() { return () => {}; },
      bind(ns) {
        assert.equal(ns, 'dsh-rea-deploy');
        return (key) => dictionaries.zh[key] ?? key;
      },
    },
    slots: {
      inject(name, callback) {
        assert.equal(typeof name, 'string');
        return callback();
      },
      register(options, component) {
        registrations.push({ options, component });
        return () => {};
      },
    },
  };
  plugin.apply(fakeCtx);
  assert.deepEqual(Object.keys(dictionaries).sort(), ['en', 'zh']);
  const zhKeys = Object.keys(dictionaries.zh).sort();
  const enKeys = Object.keys(dictionaries.en).sort();
  assert.deepEqual(zhKeys, enKeys, 'zh/en dictionaries must expose the same keys');
  const used = new Set([...source.matchAll(/\bt\('([^']+)'\)/g)].map((match) => match[1]));
  for (const key of used) {
    if (key.startsWith('status_')) continue;
    assert.ok(Object.hasOwn(dictionaries.zh, key), `missing zh key ${key}`);
    assert.ok(Object.hasOwn(dictionaries.en, key), `missing en key ${key}`);
  }
  for (const state of ['ok', 'missing', 'misconfigured', 'unsupported_platform', 'optional_external']) {
    assert.ok(Object.hasOwn(dictionaries.zh, 'status_' + state));
    assert.ok(Object.hasOwn(dictionaries.en, 'status_' + state));
  }
  // 每个引擎卡片都显示其目录中的官方下载/文档 HTTPS 入口，新窗口打开且隔离 opener。
  assert.match(source, /href: engine\.docs/);
  assert.match(source, /target: '_blank'/);
  assert.match(source, /rel: 'noopener noreferrer'/);
  assert.equal(dictionaries.zh.officialLinks, '官方下载 / 文档');
  assert.equal(dictionaries.en.officialLinks, 'Official download / docs');
  const byName = (name) => registrations.filter((entry) => entry.options.name === name);
  assert.equal(byName('main').length, 1);
  assert.equal(byName('main')[0].options.key, 'dsh-rea-deploy');
  assert.deepEqual(registrations.map((entry) => entry.options.name).sort(), ['main', 'plugins.bundle.config', 'sidebar.panellist']);
  assert.equal(byName('plugins.bundle.config').length, 1, '原生插件详情页只注册紧凑工具栏');
  assert.equal(byName('plugins.bundle.config')[0].options.key, 'dsh-rea-deploy');
  assert.equal(byName('plugins.row.config').length, 0, '原生插件行不嵌入部署界面');
  assert.equal(byName('sidebar.panellist').length, 1, '默认固定时注册侧栏入口');
  const sidebar = byName('sidebar.panellist')[0];
  assert.equal(sidebar.options.id, 'dsh-rea-deploy');
  assert.equal(sidebar.options.order, 40);
  assert.equal(sidebar.options.label(), 'REA 部署');
  assert.equal(dictionaries.en.title, 'REA deploy');
  for (const entry of registrations) assert.equal(typeof entry.component, 'function');
  for (const dispose of disposers.reverse()) dispose();
});

test('Client 注册生命周期：默认固定，偏好持久化，主面板/原生快捷工具栏/侧栏随作用域释放', () => {
  const source = fs.readFileSync(path.join(ROOT, 'lib', 'client.js'), 'utf8');
  assert.match(source, /localStorage\.getItem\(PIN_KEY\)/);
  assert.match(source, /localStorage\.setItem\(PIN_KEY, pinnedValue \? 'true' : 'false'\)/);
  assert.match(source, /ctx\.inject\(\['layout'\], \(scoped\) => \{ layout = scoped\.layout; \}\)/);
  assert.match(source, /layout\.selectPanel\(PANEL_ID\)/);
  assert.match(source, /const unsubscribePinned = store\.subscribe\(syncSidebar\)/);
  assert.ok(!/['"]plugins\.row\.config['"]/.test(source), '不在每行入口注册重复快捷栏');
  const plugin = loadClientFactory();
  const disposers = [];
  const registered = { main: 0, 'plugins.bundle.config': 0, 'sidebar.panellist': 0 };
  const disposed = { main: 0, 'plugins.bundle.config': 0, 'sidebar.panellist': 0 };
  const fakeCtx = {
    effect(fn) {
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose);
      return dispose;
    },
    inject(names, callback) {
      assert.deepEqual(Array.from(names), ['layout']);
      callback({ layout: { selectPanel() {} } });
      return () => {};
    },
    locale: { register() { return () => {}; }, subscribe() { return () => {}; }, bind() { return (key) => key; } },
    slots: {
      inject(name, callback) {
        const dispose = callback();
        return () => { if (typeof dispose === 'function') dispose(); };
      },
      register(options) {
        registered[options.name] += 1;
        let active = true;
        return () => { if (active) { active = false; disposed[options.name] += 1; } };
      },
    },
  };
  plugin.apply(fakeCtx);
  assert.deepEqual(registered, { main: 1, 'plugins.bundle.config': 1, 'sidebar.panellist': 1 });
  assert.deepEqual(disposed, { main: 0, 'plugins.bundle.config': 0, 'sidebar.panellist': 0 });
  assert.ok(disposers.length >= 3, '插槽入口由 effect 管理并返回清理函数');
  for (const dispose of disposers.reverse()) dispose();
  assert.deepEqual(disposed, { main: 1, 'plugins.bundle.config': 1, 'sidebar.panellist': 1 });
  for (const dispose of disposers) dispose();
  assert.deepEqual(disposed, { main: 1, 'plugins.bundle.config': 1, 'sidebar.panellist': 1 }, '重复释放不会重复撤销');
});
