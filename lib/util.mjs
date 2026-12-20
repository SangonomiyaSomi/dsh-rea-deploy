import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export class DeployError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'DeployError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export function publicError(error) {
  if (error instanceof DeployError) {
    return {
      code: error.code,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
    };
  }
  return {
    code: 'INTERNAL_ERROR',
    message: error instanceof Error ? error.message : String(error),
  };
}

export function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}

export function nonBlank(value) {
  return typeof value === 'string' && value.trim() !== '';
}

export function parseSemver(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(String(value ?? '').trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined;
}

export function compareSemver(left, right) {
  for (let index = 0; index < 3; index += 1) {
    const delta = (left[index] ?? 0) - (right[index] ?? 0);
    if (delta !== 0) return delta < 0 ? -1 : 1;
  }
  return 0;
}

export function isExactReaVersion(value) {
  return typeof value === 'string'
    && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/.test(value)
    && value.length <= 64;
}

export function normalizeReaVersion(value) {
  const version = String(value ?? '').trim();
  if (!isExactReaVersion(version)) {
    throw new DeployError(
      'INVALID_VERSION',
      `REA version must be one exact semver such as 7.2.0, got ${JSON.stringify(value)}`,
    );
  }
  return version;
}

export function requestedReaVersion(env = process.env) {
  return nonBlank(env.DSH_REA_DEPLOY_VERSION)
    ? normalizeReaVersion(env.DSH_REA_DEPLOY_VERSION)
    : undefined;
}

export function isSupportedReaNode(version) {
  const parsed = parseSemver(version);
  if (parsed === undefined) return false;
  const [major] = parsed;
  if (major === 22) return compareSemver(parsed, [22, 23, 4]) >= 0;
  if (major === 24) return compareSemver(parsed, [24, 22, 1]) >= 0;
  if (major >= 26) return compareSemver(parsed, [26, 12, 1]) >= 0;
  return false;
}

export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DeployError('ABORTED', 'Operation cancelled'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(new DeployError('ABORTED', 'Operation cancelled'));
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function readJsonFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

export function readJsonFileStrict(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function writeJsonAtomicSync(file, value) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  try {
    fs.renameSync(tmp, file);
  } catch (error) {
    try {
      fs.rmSync(file, { force: true });
      fs.renameSync(tmp, file);
    } catch {
      fs.rmSync(tmp, { force: true });
      throw error;
    }
  }
}

export async function writeJsonAtomic(file, value) {
  const dir = path.dirname(file);
  await fsp.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  await fsp.writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  try {
    await fsp.rename(tmp, file);
  } catch (error) {
    try {
      await fsp.rm(file, { force: true });
      await fsp.rename(tmp, file);
    } catch {
      await fsp.rm(tmp, { force: true });
      throw error;
    }
  }
}

export async function hashFile(file, algorithm, encoding = 'hex') {
  return await new Promise((resolve, reject) => {
    const hash = crypto.createHash(algorithm);
    const stream = fs.createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest(encoding)));
  });
}

export function sha256FileSync(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

export function timingSafeEqualText(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function quoteCmdArg(value) {
  const text = String(value);
  return /[\s"&|<>^]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function runSync(command, args = [], options = {}) {
  const {
    env = process.env,
    cwd = undefined,
    timeoutMs = 15000,
    shell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(command),
    input = undefined,
    maxBuffer = 2 * 1024 * 1024,
  } = options;
  const startedAt = Date.now();
  let result;
  let actualCommand = command;
  let actualArgs = args;
  let actualShell = shell;
  if (shell) {
    // Avoid Node's shell:true argument concatenation/deprecation. cmd.exe /s /c
    // receives one explicitly quoted command line for .cmd/.bat launchers.
    actualCommand = env.ComSpec || env.COMSPEC || 'cmd.exe';
    actualArgs = ['/d', '/s', '/c', [command, ...args].map(quoteCmdArg).join(' ')];
    actualShell = false;
  }
  try {
    result = spawnSync(actualCommand, actualArgs, {
      env,
      cwd,
      timeout: timeoutMs,
      shell: actualShell,
      input,
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer,
    });
  } catch (error) {
    return {
      ok: false,
      exitCode: null,
      stdout: '',
      stderr: '',
      error: errorText(error),
      timedOut: false,
      elapsedMs: Date.now() - startedAt,
    };
  }
  return {
    ok: !result.error && result.status === 0,
    exitCode: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error ? errorText(result.error) : undefined,
    timedOut: Boolean(result.error && result.error.code === 'ETIMEDOUT'),
    elapsedMs: Date.now() - startedAt,
  };
}

export async function runCapture(command, args = [], options = {}) {
  const {
    env = process.env,
    cwd = undefined,
    timeoutMs = 120000,
    signal = undefined,
    maxBuffer = 2 * 1024 * 1024,
    shell = false,
  } = options;
  return await new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DeployError('ABORTED', 'Operation cancelled'));
      return;
    }
    let child;
    try {
      child = spawn(command, args, {
        env,
        cwd,
        shell,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (error) {
      reject(new DeployError('SPAWN_FAILED', `Could not start ${command}: ${errorText(error)}`));
      return;
    }
    let stdout = '';
    let stderr = '';
    let overflow = false;
    let timedOut = false;
    let aborted = false;
    let settled = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    timer.unref?.();
    const onAbort = () => {
      aborted = true;
      child.kill();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    const finish = (value, error = undefined) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else resolve(value);
    };
    const collect = (target, chunk) => {
      const text = chunk.toString('utf8');
      if (target === 'stdout') {
        if (Buffer.byteLength(stdout) + Buffer.byteLength(text) > maxBuffer) {
          overflow = true;
          child.kill();
          return;
        }
        stdout += text;
      } else if (Buffer.byteLength(stderr) + Buffer.byteLength(text) > maxBuffer) {
        overflow = true;
        child.kill();
      } else {
        stderr += text;
      }
    };
    child.stdout.on('data', (chunk) => collect('stdout', chunk));
    child.stderr.on('data', (chunk) => collect('stderr', chunk));
    child.on('error', (error) => finish(undefined, new DeployError('SPAWN_FAILED', `Could not start ${command}: ${errorText(error)}`)));
    child.on('close', (code, closeSignal) => {
      if (aborted) {
        finish(undefined, new DeployError('ABORTED', 'Operation cancelled'));
        return;
      }
      finish({
        ok: code === 0 && !timedOut && !overflow,
        exitCode: code,
        signal: closeSignal,
        stdout,
        stderr,
        timedOut,
        aborted,
        overflow,
      });
    });
  });
}

export function findInPath(names, env = process.env, platform = process.platform) {
  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path');
  const raw = pathKey ? env[pathKey] : '';
  if (typeof raw !== 'string') return undefined;
  const dirs = raw.split(path.delimiter).map((entry) => entry.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean);
  const extensions = platform === 'win32'
    ? (env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
    : [''];
  const list = Array.isArray(names) ? names : [names];
  for (const dir of dirs) {
    for (const name of list) {
      const candidates = platform === 'win32' && !/\.(exe|cmd|bat|com)$/i.test(name)
        ? extensions.map((extension) => name + extension.toLowerCase())
        : [name];
      for (const candidate of candidates) {
        const full = path.join(dir, candidate);
        try {
          if (fs.statSync(full).isFile()) return full;
        } catch {}
      }
    }
  }
  return undefined;
}

export function quotePosix(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

export async function removeTree(target) {
  await fsp.rm(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 });
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return undefined;
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${bytes} B`;
}
