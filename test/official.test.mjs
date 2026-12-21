import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectOfficialSkill, installOfficialSkill } from '../lib/official.mjs';
import { prepareOfficialSkillForLaunch } from '../lib/launcher.mjs';
import { resolveDeployHome } from '../lib/paths.mjs';
import { createReaDeployApi } from '../lib/web-api.mjs';
import { getRuntimeStatus } from '../lib/runtime.mjs';
import { DeployError } from '../lib/util.mjs';

function fakeSkillModule({ destination, install } = {}) {
  const state = { installed: false };
  return {
    state,
    MANAGED_SKILL_FILES: ['SKILL.md', 'references/guide.md', 'scripts/check.mjs'],
    async skillDestinations() { return [{ client: 'shared', path: destination }]; },
    async readInstalledSkillIdentity() {
      if (!state.installed) return undefined;
      return state.identity ?? { canonical: true, version: '64', toolCount: 34 };
    },
    async installCanonicalSkill(...args) {
      if (install) return install(state, ...args);
      const changed = !state.installed;
      state.installed = true;
      return { ok: true, value: changed ? 'installed' : 'unchanged' };
    },
  };
}

function optionsFor(module, root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-rea-official-unit-'))) {
  return {
    env: {},
    home: path.join(root, 'deploy'),
    userHome: path.join(root, 'user'),
    platform: 'win32',
    runtime: { ready: true, active: { runtimeDir: path.join(root, 'runtime'), ok: true } },
    module,
  };
}

test('官方技能：无运行时返回可解释的未就绪状态，不尝试写磁盘', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-rea-official-none-'));
  try {
    const inspected = await inspectOfficialSkill({ env: {}, home: root, userHome: root });
    assert.equal(inspected.available, false);
    assert.equal(inspected.ready, false);
    assert.equal(inspected.installed, false);
    assert.equal(inspected.version, null);
    assert.equal(inspected.skillDirectory, null);
    assert.match(inspected.reason, /运行时尚未就绪/);
    await assert.rejects(() => installOfficialSkill({ env: {}, home: root, userHome: root }), (error) => error instanceof DeployError && error.code === 'RUNTIME_NOT_READY');
    assert.equal(fs.existsSync(path.join(root, '.agents')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('官方技能：调用运行时安装器、回读验证、幂等且报告文件清单', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-rea-official-flow-'));
  const destination = path.join(root, 'user', '.agents', 'skills', 'reverse-engineer-anything');
  const module = fakeSkillModule({ destination });
  const options = optionsFor(module, root);
  try {
    const before = await inspectOfficialSkill(options);
    assert.equal(before.available, true);
    assert.equal(before.ready, false);
    assert.equal(before.installed, false);
    assert.equal(before.canonical, false);
    assert.equal(before.expectedFileCount, 3);
    assert.deepEqual(before.expectedFiles, ['SKILL.md', 'references/guide.md', 'scripts/check.mjs']);
    assert.deepEqual(before.destinations, [{ client: 'shared', path: destination }]);
    assert.equal(before.skillDirectory, destination);
    assert.equal(module.state.installed, false, '只读检查不能安装');

    const first = await installOfficialSkill(options);
    assert.equal(first.ok, true);
    assert.equal(first.changed, true);
    assert.equal(first.outcome, 'installed');
    assert.equal(first.ready, true);
    assert.equal(first.canonical, true);
    assert.equal(first.version, '64');
    assert.equal(first.toolCount, 34);
    assert.equal(first.reaVersion, null);
    assert.equal(first.expectedFileCount, 3);
    assert.equal(first.skillDirectory, destination);
    const second = await installOfficialSkill(options);
    assert.equal(second.ok, true);
    assert.equal(second.changed, false);
    assert.equal(second.outcome, 'unchanged');
    assert.equal(second.canonical, true);
    assert.deepEqual(second.destinations, [{ client: 'shared', path: destination }]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('官方技能：官方错误保留阶段、路径与回滚信息，不伪装成安装成功', async () => {
  let mode = 'result';
  const module = fakeSkillModule({
    destination: 'C:/skills/reverse-engineer-anything',
    install() {
      if (mode === 'throw') throw new Error('permission denied');
      return {
        ok: false,
        error: Object.assign(new Error('write failed'), {
          stage: 'write', path: 'C:/skills/reverse-engineer-anything/SKILL.md', reason: 'EACCES',
          rollbackFailures: [{ path: 'x', reason: 'busy' }], recoveryBackupPaths: [], completed: false,
        }),
      };
    },
  });
  const options = optionsFor(module);
  try {
    await assert.rejects(() => installOfficialSkill(options), (error) => {
      assert.equal(error.code, 'OFFICIAL_SKILL_INSTALL_FAILED');
      assert.equal(error.details.stage, 'write');
      assert.match(error.details.path, /SKILL\.md$/);
      assert.equal(error.details.reason, 'EACCES');
      assert.equal(error.details.rollbackFailures[0].reason, 'busy');
      assert.match(error.message, /write failed/);
      return true;
    });
    mode = 'throw';
    await assert.rejects(() => installOfficialSkill(options), (error) => error.code === 'OFFICIAL_SKILL_INSTALL_FAILED' && /permission denied/.test(error.message));
  } finally {
    fs.rmSync(options.home.slice(0, options.home.lastIndexOf(path.sep)), { recursive: true, force: true });
  }
});

test('官方技能：安装器声称成功但回读非 canonical 时拒绝报告成功', async () => {
  const module = fakeSkillModule({
    destination: 'C:/skills/reverse-engineer-anything',
    async install(state) {
      state.installed = true;
      state.identity = { canonical: false, version: '7.2.0', toolCount: 34, issues: [{ client: 'shared', path: 'p', kind: 'content', detail: 'drift' }] };
      return { ok: true, value: 'installed' };
    },
  });
  const options = optionsFor(module);
  try {
    await assert.rejects(() => installOfficialSkill(options), (error) => {
      assert.equal(error.code, 'OFFICIAL_SKILL_VERIFY_FAILED');
      assert.equal(error.details.outcome, 'installed');
      assert.equal(error.details.issues[0].detail, 'drift');
      return true;
    });
  } finally {
    fs.rmSync(options.home.slice(0, options.home.lastIndexOf(path.sep)), { recursive: true, force: true });
  }
});

test('MCP 启动前自动补技能：失败只记录警告并返回状态，不向启动器抛出', async () => {
  const logs = [];
  const broken = { MANAGED_SKILL_FILES: [] };
  const failed = await prepareOfficialSkillForLaunch({ runtimeDir: 'C:/fake/runtime', version: '7.2.0' }, { env: {}, officialModule: broken }, (line) => logs.push(line));
  assert.equal(failed.ok, false);
  assert.match(failed.error, /installCanonicalSkill/);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /^Warning: official REA skill was not installed:/);

  const destination = 'C:/fake/skills/reverse-engineer-anything';
  const module = fakeSkillModule({ destination });
  const successLogs = [];
  const prepared = await prepareOfficialSkillForLaunch({ runtimeDir: 'C:/fake/runtime', version: '7.2.0' }, { env: {}, officialModule: module }, (line) => successLogs.push(line));
  assert.equal(prepared.ok, true);
  assert.equal(prepared.official.changed, true);
  assert.equal(module.state.installed, true);
  assert.match(successLogs[0], /^Installed official REA skill \(64, 34 tools\)/);
});

const actualHome = resolveDeployHome(process.env);
const actualRuntime = getRuntimeStatus(process.env, { home: actualHome });

test('真实官方安装器：在隔离的用户目录安装 10 个文件、回读、幂等并修复漂移', { skip: !actualRuntime.ready }, async () => {
  const userHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-rea-official-real-'));
  const options = { env: {}, home: actualHome, userHome, platform: process.platform };
  try {
    const before = await inspectOfficialSkill(options);
    assert.equal(before.available, true);
    assert.equal(before.installed, false);
    assert.equal(before.expectedFileCount, 10);
    assert.equal(before.skillDirectory, path.join(userHome, '.agents', 'skills', 'reverse-engineer-anything'));
    const installed = await installOfficialSkill(options);
    assert.equal(installed.changed, true);
    assert.equal(installed.outcome, 'installed');
    assert.equal(installed.canonical, true);
    assert.equal(installed.version, '64');
    assert.equal(installed.reaVersion, actualRuntime.active.version);
    assert.ok(installed.toolCount > 0);
    for (const relative of installed.expectedFiles) assert.ok(fs.existsSync(path.join(installed.skillDirectory, relative)), relative);
    const again = await installOfficialSkill(options);
    assert.equal(again.changed, false);
    assert.equal(again.outcome, 'unchanged');
    assert.equal(again.canonical, true);

    const manifest = path.join(installed.skillDirectory, 'SKILL.md');
    const pristine = fs.readFileSync(manifest, 'utf8');
    fs.appendFileSync(manifest, '\n<!-- simulated local drift -->\n');
    const drifted = await inspectOfficialSkill(options);
    assert.equal(drifted.installed, true);
    assert.equal(drifted.canonical, false);
    assert.equal(drifted.ready, false);
    assert.ok(drifted.issues.length > 0);
    const repaired = await installOfficialSkill(options);
    assert.equal(repaired.changed, true);
    assert.equal(repaired.canonical, true);
    assert.equal(fs.readFileSync(manifest, 'utf8'), pristine);
  } finally {
    fs.rmSync(userHome, { recursive: true, force: true });
  }
});

test('HTTP API：status 带官方技能状态，install-skill 走同一安装器', { skip: !actualRuntime.ready }, async () => {
  const userHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-rea-official-api-'));
  const api = createReaDeployApi({ env: process.env, home: actualHome, userHome, platform: process.platform });
  const server = (await import('node:http')).createServer((req, res) => {
    if (req.url === '/rea-deploy-api/status') void api.status(req, res);
    else if (req.url === '/rea-deploy-api/action') void api.action(req, res);
    else { res.statusCode = 404; res.end(); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const before = await (await fetch(`http://127.0.0.1:${port}/rea-deploy-api/status`)).json();
    assert.equal(before.ok, true);
    assert.equal(before.official.available, true);
    assert.equal(before.official.installed, false);
    const response = await fetch(`http://127.0.0.1:${port}/rea-deploy-api/action`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'install-skill' }),
    });
    const installed = await response.json();
    assert.equal(response.status, 200, JSON.stringify(installed));
    assert.equal(installed.ok, true);
    assert.equal(installed.action, 'install-skill');
    assert.equal(installed.result.changed, true);
    assert.equal(installed.result.canonical, true);
    assert.equal(installed.result.expectedFileCount, 10);
    const after = await (await fetch(`http://127.0.0.1:${port}/rea-deploy-api/status`)).json();
    assert.equal(after.official.ready, true);
    assert.equal(after.official.version, '64');
    assert.equal(after.official.reaVersion, actualRuntime.active.version);
    const again = await (await fetch(`http://127.0.0.1:${port}/rea-deploy-api/action`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'install-skill' }),
    })).json();
    assert.equal(again.result.changed, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userHome, { recursive: true, force: true });
  }
});
