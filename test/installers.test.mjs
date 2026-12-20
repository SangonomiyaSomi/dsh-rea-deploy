import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getCatalogEntry } from '../lib/catalog.mjs';
import { installEngine, removeEngine } from '../lib/engine-install.mjs';
import {
  composeReaEnv,
  evaluateEngine,
  managedEngineDir,
  readEngineRegistry,
  writeEngineRegistry,
} from '../lib/probes.mjs';

function tempDir(prefix = 'dsh-rea-deploy-installers-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

test('新增安装器使用固定官方产物、SHA-256 与小写摘要', () => {
  for (const id of ['objdump', 'tshark', 'capinfos', 'ida']) {
    const entry = getCatalogEntry(id);
    assert.ok(entry.install, id);
    assert.equal(typeof entry.install.kind, 'string', id);
  }
  assert.equal(getCatalogEntry('tshark').install, getCatalogEntry('capinfos').install);
  const wireshark = getCatalogEntry('tshark').install;
  assert.equal(wireshark.kind, 'wireshark-msi');
  assert.deepEqual(wireshark.suiteMembers, ['tshark', 'capinfos']);
  assert.match(wireshark.assets['win32:x64'].url, /^https:\/\/2\.na\.dl\.wireshark\.org\/win64\/all-versions\/Wireshark-5\.0\.1-x64\.msi$/);
  assert.match(wireshark.assets['win32:x64'].sha256, /^[0-9a-f]{64}$/);

  const packages = getCatalogEntry('objdump').install.packages;
  assert.equal(packages.length, 9);
  assert.equal(new Set(packages.map((pkg) => pkg.name)).size, packages.length);
  for (const pkg of packages) {
    assert.ok(pkg.url.startsWith('https://repo.msys2.org/mingw/ucrt64/'), pkg.name);
    assert.ok(pkg.url.endsWith(`-${pkg.version}-any.pkg.tar.zst`), pkg.name);
    assert.match(pkg.sha256, /^[0-9a-f]{64}$/, pkg.name);
  }
  assert.ok(packages.some((pkg) => pkg.name.endsWith('-binutils') && pkg.version === '2.47-5'));

  const ida = getCatalogEntry('ida').install;
  assert.equal(ida.kind, 'ida-mcp');
  assert.equal(ida.package, 'ida-mcp==20261207.0.1');
  assert.equal(ida.scripts.win32, 'ida-mcp.exe');
  assert.match(ida.notes, /DSH_REA_DEPLOY_IDA_DIR/);
  assert.match(ida.notes, /不覆盖.*ida-mcp\.json/);
});

test('Windows 上面向本次范围的工具声明可一键安装，非 Windows 不误报', { skip: process.platform !== 'win32' }, () => {
  const home = tempDir();
  try {
    for (const id of ['objdump', 'tshark', 'capinfos', 'ida']) {
      const entry = getCatalogEntry(id);
      assert.equal(evaluateEngine(entry, process.env, home).install.supported, true, id);
    }
    // Linux/Windows tools still keep their existing platform boundary.
    const mac = { ...getCatalogEntry('tshark'), platforms: ['darwin'] };
    assert.equal(evaluateEngine(mac, process.env, home).install.supported, false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('IDA 注册只在 REA 调用时注入；共享 Wireshark 目录不会污染/删除外部安装', () => {
  const home = tempDir();
  const outside = tempDir('dsh-rea-deploy-outside-');
  try {
    const managedTshark = managedEngineDir(home, 'tshark');
    assert.equal(managedTshark, managedEngineDir(home, 'capinfos'));
    write(path.join(managedTshark, 'tshark.exe'), 'managed fixture');
    write(path.join(managedTshark, 'capinfos.exe'), 'managed fixture');
    const externalTshark = path.join(outside, 'tshark.exe');
    write(externalTshark, 'external fixture');
    writeEngineRegistry(home, {
      engines: {
        tshark: { source: 'managed', path: path.join(managedTshark, 'tshark.exe'), version: '5.0.1', suite: 'wireshark' },
        capinfos: { source: 'managed', path: path.join(managedTshark, 'capinfos.exe'), version: '5.0.1', suite: 'wireshark' },
        rizin: { source: 'imported', path: externalTshark, version: 'fixture' },
      },
    });
    const removed = removeEngine('capinfos', { home });
    assert.equal(removed.removedManaged, true);
    assert.deepEqual(removed.removedRegistrations.sort(), ['capinfos', 'tshark']);
    assert.equal(fs.existsSync(managedTshark), false);
    assert.deepEqual(Object.keys(readEngineRegistry(home).engines), ['rizin']);

    const externalRemoved = removeEngine('rizin', { home });
    assert.equal(externalRemoved.removedManaged, false);
    assert.equal(externalRemoved.forgotRegistration, true);
    assert.equal(fs.readFileSync(externalTshark, 'utf8'), 'external fixture');
    assert.deepEqual(readEngineRegistry(home).engines, {});

    const config = path.join(home, 'config', 'ida-mcp.json');
    write(config, JSON.stringify({
      protocol: 'hexrays',
      mode: 'headless',
      command: process.execPath,
      args: ['stdio', '--agent=rea'],
      env: { IDADIR: outside },
    }));
    writeEngineRegistry(home, { engines: { ida: { source: 'managed', path: config } } });
    const env = { ...process.env };
    delete env.REA_IDA_MCP_CONFIG;
    const status = evaluateEngine(getCatalogEntry('ida'), env, home);
    assert.equal(status.status, 'ok', status.reason ?? '');
    assert.equal(status.version, 'hexrays-ida-mcp');
    assert.equal(status.envVar, 'REA_IDA_MCP_CONFIG');
    assert.equal(status.envValue, config);
    assert.equal(env.REA_IDA_MCP_CONFIG, undefined, '探测不能把注册变量写进调用者的进程环境');
    assert.equal(composeReaEnv(env, { home }).env.REA_IDA_MCP_CONFIG, config, '只有 REA 子进程环境应收到注册变量');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('IDA 自动配置在缺少 Python 时于下载/修改前明确失败', async () => {
  const home = tempDir();
  const empty = tempDir('dsh-rea-deploy-nodeps-');
  try {
    const env = {
      PATH: '',
      LOCALAPPDATA: empty,
      APPDATA: empty,
      ProgramFiles: empty,
      'ProgramFiles(x86)': empty,
      USERPROFILE: empty,
      SystemRoot: process.env.SystemRoot ?? 'C:\\Windows',
    };
    // The Python probe is platform-specific; only Windows is exercised here.
    if (process.platform === 'win32') {
      await assert.rejects(
        () => installEngine('ida', { home, env }),
        (error) => error.code === 'DEPENDENCY_MISSING' && /Python/.test(error.message),
      );
    }
    assert.deepEqual(readEngineRegistry(home).engines, {});
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(empty, { recursive: true, force: true });
  }
});
