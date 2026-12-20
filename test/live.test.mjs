import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { getCatalogEntry } from '../lib/catalog.mjs';
import { installEngine, importEngine, removeEngine } from '../lib/engine-install.mjs';
import { getHealthReport } from '../lib/health.mjs';
import { probeReaMcp } from '../lib/mcp-probe.mjs';
import { findReaNode } from '../lib/node-tools.mjs';
import { resolveDeployHome } from '../lib/paths.mjs';
import { evaluateEngine, probeEngine, readEngineRegistry } from '../lib/probes.mjs';
import { ensureRuntime, getRuntimeStatus, resolveLaunchRuntime, validateReaRuntime } from '../lib/runtime.mjs';
import { publicError } from '../lib/util.mjs';

const LIVE = process.env.REA_DEPLOY_LIVE_TESTS === '1';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const live = { skip: !LIVE, timeout: 240000 };

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function rm(dir) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
}

function runInstallChild(home, version = '7.2.0') {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(HERE, 'helpers', 'install-child.mjs'), version], {
      env: { ...process.env, DSH_REA_DEPLOY_HOME: home },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => {
      const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
      let parsed;
      try { parsed = JSON.parse(lines.at(-1) ?? '{}'); } catch {}
      resolve({ code, parsed, stderr });
    });
  });
}

test('真实部署：隔离目录安装 7.2.0、幂等复用、篡改检测并自动修复', live, async () => {
  const home = tempDir('dsh-rea-live-install-');
  const env = { ...process.env, DSH_REA_DEPLOY_HOME: home };
  try {
    const logs = [];
    const first = await ensureRuntime('7.2.0', { env, home, log: (message) => logs.push(message) });
    assert.equal(first.ok, true);
    assert.equal(first.version, '7.2.0');
    assert.equal(first.installed, true);
    assert.equal(first.activated, true);
    assert.equal(first.packageIntegrity, 'sha512-cI5q3PhNHIhvpKtY3tqkIDcdfo79S2gcM3xtzzkkz1YYqEyfk7uvu20niLCqvMqyS4Eel03cEfxzg3xj8Ku4pg==');
    assert.equal(first.runtimeDir, path.join(home, 'runtimes', '7.2.0'));
    assert.equal(first.node.version, '26.15.1');
    if (process.platform === 'win32') {
      assert.equal(first.addon.packageVersion, '7.2.0');
      assert.equal(first.addon.sha256, 'd6a066407b06139f3a70f33d36f8800c65dc8b5de3004775abd035d7e038b043');
      assert.equal(first.addon.nodeApiVersion, 8);
    }
    assert.equal(validateReaRuntime(first.runtimeDir, '7.2.0').ok, true);
    assert.ok(logs.some((line) => /Verified tarball sha512/.test(line)));
    assert.equal(fs.existsSync(path.join(home, 'install.lock')), false);
    assert.deepEqual(fs.readdirSync(path.join(home, 'tmp')), []);
    const cached = path.join(home, 'cache', 'rea-agents-7.2.0.tgz');
    assert.ok(fs.statSync(cached).size > 10 * 1024 * 1024);

    const second = await ensureRuntime('7.2.0', { env, home });
    assert.equal(second.installed, false);
    assert.equal(second.alreadyActive, true);
    assert.equal(second.version, '7.2.0');
    assert.equal(second.packageIntegrity, first.packageIntegrity);
    assert.equal(second.runtimeDir, first.runtimeDir);

    const tamperTarget = process.platform === 'win32'
      ? path.join(first.runtimeDir, 'native', 'windows', 'build', 'rea-windows-x64.node')
      : path.join(first.runtimeDir, 'dist', 'mcp', 'main.js');
    fs.appendFileSync(tamperTarget, Buffer.from('\n// tampered by dsh-rea-deploy live test\n'));
    const broken = validateReaRuntime(first.runtimeDir, '7.2.0');
    assert.equal(broken.ok, false);
    if (process.platform === 'win32') assert.ok(broken.reasons.some((reason) => reason.includes('SHA-256')));

    const repaired = await ensureRuntime('7.2.0', { env, home });
    assert.equal(repaired.installed, true, 'a tampered runtime must be re-downloaded, not reused');
    assert.equal(validateReaRuntime(repaired.runtimeDir, '7.2.0').ok, true);
    assert.equal(fs.existsSync(path.join(home, 'install.lock')), false);
  } finally {
    rm(home);
  }
});

test('并发首次启动：两个独立进程争抢同一数据目录，只安装一次且都能得到有效运行时', live, async () => {
  const home = tempDir('dsh-rea-live-concurrent-');
  const env = { ...process.env, DSH_REA_DEPLOY_HOME: home };
  try {
    const [left, right] = await Promise.all([runInstallChild(home), runInstallChild(home)]);
    assert.equal(left.code, 0, `${left.stderr}\n${JSON.stringify(left.parsed)}`);
    assert.equal(right.code, 0, `${right.stderr}\n${JSON.stringify(right.parsed)}`);
    const results = [left.parsed, right.parsed];
    assert.ok(results.every((item) => item?.ok === true), JSON.stringify(results));
    assert.equal(results.filter((item) => item.installed === true).length, 1, JSON.stringify(results.map((item) => ({ installed: item.installed, alreadyActive: item.alreadyActive }))));
    const waiter = results.find((item) => item.installed === false);
    assert.equal(waiter.alreadyActive, true);
    assert.equal(validateReaRuntime(path.join(home, 'runtimes', '7.2.0'), '7.2.0').ok, true);
    assert.equal(fs.existsSync(path.join(home, 'install.lock')), false);
    const launch = await resolveLaunchRuntime({ env, home });
    assert.equal(launch.version, '7.2.0');
    assert.equal(launch.reused, true);
  } finally {
    rm(home);
  }
});

test('已取消的信号在需要下载时立即返回 ABORTED，不留下锁或临时目录', live, async () => {
  const home = tempDir('dsh-rea-live-abort-');
  const env = { ...process.env, DSH_REA_DEPLOY_HOME: home };
  try {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(() => ensureRuntime('7.2.0', { env, home, signal: controller.signal }), (error) => error.code === 'ABORTED');
    assert.equal(fs.existsSync(path.join(home, 'install.lock')), false);
    assert.equal(fs.existsSync(path.join(home, 'runtimes')), false);
  } finally {
    rm(home);
  }
});

test('真实 REA 7.2.0：能力体检、MCP stdio 握手、tools/list、binary_session', live, async () => {
  const env = process.env;
  const home = resolveDeployHome(env);
  const status = getRuntimeStatus(env, { home });
  assert.equal(status.ready, true, 'live tests expect REA already installed; run CLI install first');
  assert.equal(status.active.version, '7.2.0');
  assert.equal(status.active.packageIntegrity, 'sha512-cI5q3PhNHIhvpKtY3tqkIDcdfo79S2gcM3xtzzkkz1YYqEyfk7uvu20niLCqvMqyS4Eel03cEfxzg3xj8Ku4pg==');
  const health = await getHealthReport({ env, home });
  assert.equal(health.runtime.ready, true);
  assert.ok(health.engines.counts.ok >= 1);
  assert.equal(health.doctor.ran, true);
  assert.equal(health.doctor.ok, true);
  assert.equal(health.doctor.coreRuntimeOk, true);
  assert.ok(Array.isArray(health.doctor.providers));
  assert.equal(health.mcp.ran, true);
  assert.equal(health.mcp.ok, true, JSON.stringify(health.mcp));
  assert.equal(health.mcp.server.name, 'rea');
  assert.equal(health.mcp.server.version, '7.2.0');
  assert.ok(health.mcp.tools.count >= 280, `expected >=280 tools, got ${health.mcp.tools.count}`);
  assert.equal(health.mcp.tools.hasBinarySession, true);
  assert.equal(health.mcp.capabilities.ok, true, JSON.stringify(health.mcp.capabilities));
  assert.ok(health.mcp.capabilities.groups.total >= 5);
  assert.ok(health.mcp.capabilities.providers.length >= 1);
  const reportFile = path.join(home, 'health.json');
  assert.equal(fs.existsSync(reportFile), true);
});

test('真实引擎安装：隔离目录安装/验证/移除 WABT、JADX、Apktool；不依赖旧插件目录', live, async () => {
  const home = tempDir('dsh-rea-live-engines-');
  const local = tempDir('dsh-rea-live-localappdata-');
  const env = { ...process.env, LOCALAPPDATA: local, APPDATA: local, DSH_REA_DEPLOY_HOME: home };
  try {
    const wabtBefore = evaluateEngine(getCatalogEntry('wabt'), env, home);
    assert.equal(wabtBefore.ok, false);
    assert.equal(wabtBefore.status, 'missing');
    const wabt = await installEngine('wabt', { env, home });
    assert.equal(wabt.ok, true, JSON.stringify(wabt));
    assert.equal(wabt.changed, true);
    assert.equal(wabt.version, '1.0.42');
    assert.equal(wabt.path, path.join(home, 'engines', 'wabt', 'bin'));
    assert.equal(wabt.envVar, 'REA_WABT_BIN_DIRECTORY');
    assert.equal(fs.existsSync(path.join(home, 'engines', 'wabt', 'bin', process.platform === 'win32' ? 'wasm2wat.exe' : 'wasm2wat')), true);
    const registryAfterWabt = readEngineRegistry(home);
    assert.equal(registryAfterWabt.engines.wabt.archiveSha256, '62f1eb2b51aa57cf0f0b8ba333bf2c72a049930aa9c5de01dcad271c4fe48c88');
    const wabtAgain = await installEngine('wabt', { env, home });
    assert.equal(wabtAgain.status, 'already_installed');
    assert.equal(wabtAgain.changed, false);
    const removedWabt = removeEngine('wabt', { env, home });
    assert.equal(removedWabt.removedManaged, true);
    assert.equal(fs.existsSync(path.join(home, 'engines', 'wabt')), false);
    assert.equal(evaluateEngine(getCatalogEntry('wabt'), env, home).ok, false);

    const corruptJar = path.join(home, 'engines', 'jadx', 'jadx-headless-mcp-0.7.1-all.jar');
    fs.mkdirSync(path.dirname(corruptJar), { recursive: true });
    fs.writeFileSync(corruptJar, 'not the pinned 0.8.0 jar');
    writeRegistryForTest(home, { format: 1, engines: { jadx: { source: 'imported', path: corruptJar } } });
    const corrupt = evaluateEngine(getCatalogEntry('jadx'), env, home);
    assert.equal(corrupt.ok, false);
    assert.equal(corrupt.status, 'misconfigured', 'a stale/mismatching JADX jar must never be green');
    assert.match(corrupt.reason, /SHA-256|0\.8\.0/);
    fs.rmSync(path.join(home, 'engines'), { recursive: true, force: true });
    writeRegistryForTest(home, { format: 1, engines: {} });
    const jadxBefore = evaluateEngine(getCatalogEntry('jadx'), env, home);
    assert.equal(jadxBefore.ok, false);
    const jadx = await installEngine('jadx', { env, home });
    assert.equal(jadx.ok, true, JSON.stringify(jadx));
    assert.equal(jadx.version, '0.8.0');
    assert.equal(jadx.path, path.join(home, 'engines', 'jadx', 'jadx-headless-mcp-0.8.0-all.jar'));
    assert.equal(readEngineRegistry(home).engines.jadx.path, jadx.path);
    assert.equal(evaluateEngine(getCatalogEntry('jadx'), env, home).sha256, '4b9a01c23845c123c217840182d2b5f2c26a7ca20dec3d08810b310fc80a2372');
    const removedJadx = removeEngine('jadx', { env, home });
    assert.equal(removedJadx.removedManaged, true);

    const apktoolBefore = evaluateEngine(getCatalogEntry('apktool'), env, home);
    assert.equal(apktoolBefore.ok, false);
    const apktool = await installEngine('apktool', { env, home });
    assert.equal(apktool.ok, true, JSON.stringify(apktool));
    assert.equal(apktool.version, '3.0.3');
    assert.match(apktool.path, /apktool\.(cmd|sh)$/);
    assert.equal(registryAfterApktool(home).archiveSha256, 'dbf930b076c6b9be08d57c449cacefc3bdd6b71ebd59b3066fc0e1f5b14f9423');
    assert.equal(removeEngine('apktool', { env, home }).removedManaged, true);
  } finally {
    rm(home);
    rm(local);
  }
});

function registryAfterApktool(home) {
  const registry = readEngineRegistry(home);
  return { archiveSha256: registry.engines.apktool?.archiveSha256 };
}

function writeRegistryForTest(home, registry) {
  fs.writeFileSync(path.join(home, 'engines.registry.json'), `${JSON.stringify(registry, null, 2)}\n`);
}

test('真实主机探测：已安装工具保持可用，缺失或不适用工具不被误报，导入外部文件不删除原文件', live, async () => {
  const home = tempDir('dsh-rea-live-import-');
  const env = { ...process.env, DSH_REA_DEPLOY_HOME: home };
  try {
    const matrix = new (await import('../lib/probes.mjs')).getEngineStatus({ env, home });
    const byId = new Map(matrix.engines.map((item) => [item.id, item]));
    if (process.platform === 'win32') {
      assert.equal(byId.get('mitmproxy').status, 'unsupported_platform');
      // Optional tools may legitimately be absent after the powerpack rollback.
      // If they are present, discovery must use the real executable and version.
      if (byId.get('frida').ok) {
        assert.match(byId.get('frida').path.replaceAll('\\', '/'), /Roaming\/Python\/Python3\d+\/Scripts\/frida-ps\.exe$/);
        assert.match(byId.get('frida').version, /^\d+\./);
      } else {
        assert.ok(['missing', 'misconfigured'].includes(byId.get('frida').status));
      }
      if (byId.get('objdump').ok) assert.match(byId.get('objdump').version, /^2\./);
      else assert.ok(['missing', 'misconfigured'].includes(byId.get('objdump').status));
      assert.equal(byId.get('rizin').ok, true, JSON.stringify(byId.get('rizin')));
      assert.equal(byId.get('rizin').version, '0.9.1');
      assert.equal(byId.get('ilspy').ok, true, JSON.stringify(byId.get('ilspy')));
      assert.ok(byId.get('ilspy').path.toLowerCase().endsWith('ilspycmd.exe'), 'must use apphost exe, never .cmd shim');
      const cmdShim = path.join(os.homedir(), '.dotnet', 'tools', 'ilspycmd.cmd');
      if (fs.existsSync(cmdShim)) {
        const rejected = probeEngine('ilspy', cmdShim, env);
        assert.equal(rejected.ok, false, 'the dotnet-tool .cmd shim must be rejected by the ilspy probe');
        assert.match(rejected.reason, /shim|\.cmd/);
      }
      assert.equal(byId.get('java').ok, true, JSON.stringify(byId.get('java')));
      assert.equal(byId.get('adb').ok, true, JSON.stringify(byId.get('adb')));
      assert.match(byId.get('adb').path, /platform-tools[\\/]adb\.exe$/);
      assert.equal(byId.get('browser').ok, true, JSON.stringify(byId.get('browser')));
    }
    if (process.platform === 'win32' && byId.get('rizin').ok) {
      const original = byId.get('rizin').path;
      assert.equal(fs.existsSync(original), true);
      // Import from an explicit path while hiding the automatic candidates is not possible for a real file,
      // so remove any temporary registry first and assert importing is idempotent and records our own entry.
      const imported = importEngine('rizin', original, { env, home });
      assert.equal(imported.ok, true);
      assert.equal(imported.version, '0.9.1');
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, 'engines.registry.json'), 'utf8')).engines.rizin.source, 'imported');
      const removed = removeEngine('rizin', { env, home });
      assert.equal(removed.forgotRegistration, true);
      assert.equal(removed.removedManaged, false);
      assert.equal(fs.existsSync(original), true, 'external binary must never be deleted');
    }
    // A wrong executable for an id is rejected rather than registered.
    assert.throws(() => importEngine('objdump', process.execPath, { env, home }), (error) => error.code === 'VERIFICATION_FAILED');
    assert.throws(() => importEngine('ghidra', process.execPath, { env, home }), (error) => error.code === 'VERIFICATION_FAILED');
    assert.equal(fs.existsSync(path.join(home, 'install.lock')), false);
  } finally {
    rm(home);
  }
});
