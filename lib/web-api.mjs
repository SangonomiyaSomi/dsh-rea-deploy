import { deployPaths, resolveDeployHome } from './paths.mjs';
import {
  healthOperation,
  importEngineOperation,
  installEngineOperation,
  installReaOperation,
  inspectOfficialOperation,
  officialSkillOperation,
  removeEngineOperation,
  statusReport,
} from './operations.mjs';
import { DeployError, publicError, readJsonFile } from './util.mjs';

const MAX_BODY_BYTES = 64 * 1024;

function sendJson(res, status, payload, headOnly = false) {
  if (res.writableEnded || res.destroyed) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(headOnly ? undefined : body);
}

async function readJsonBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) {
      throw new DeployError('PAYLOAD_TOO_LARGE', `Request body exceeds ${MAX_BODY_BYTES} bytes.`);
    }
    chunks.push(buffer);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (raw.trim() === '') return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new DeployError('INVALID_JSON', 'Request body must be valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new DeployError('INVALID_REQUEST', 'Request body must be a JSON object.');
  }
  return parsed;
}

function errorStatus(error) {
  if (!(error instanceof DeployError)) return 500;
  if (error.code === 'ABORTED') return 409;
  if (error.code === 'DOWNLOAD_FAILED' || error.code === 'REGISTRY_LOOKUP_FAILED' || error.code === 'NPM_NOT_FOUND' || error.code === 'NODE_NOT_FOUND' || error.code === 'PIP_FAILED' || error.code === 'SPAWN_FAILED') return 502;
  if (error.code === 'UNSUPPORTED_PLATFORM' || error.code === 'NO_ARTIFACT_FOR_HOST' || error.code === 'MANUAL_INSTALL_REQUIRED') return 422;
  if (error.code === 'INSTALL_BUSY') return 423;
  return 400;
}

export function createReaDeployApi(options = {}) {
  const env = options.env ?? process.env;
  const home = options.home ?? resolveDeployHome(env);
  const paths = deployPaths(home);

  async function status(req, res) {
    const headOnly = req.method === 'HEAD';
    if (req.method !== 'GET' && !headOnly) {
      res.setHeader?.('allow', 'GET, HEAD');
      sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Use GET for status.' } });
      return;
    }
    try {
      const report = statusReport({ env, home });
      report.official = await inspectOfficialOperation({ env, home, userHome: options.userHome, platform: options.platform, officialModule: options.officialModule });
      const lastHealth = readJsonFile(paths.healthFile) ?? null;
      sendJson(res, 200, { ok: true, ...report, lastHealth }, headOnly);
    } catch (error) {
      sendJson(res, 500, { ok: false, error: publicError(error) });
    }
  }

  async function action(req, res) {
    if (req.method !== 'POST') {
      res.setHeader?.('allow', 'POST');
      sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST for actions.' } });
      return;
    }
    const logs = [];
    try {
      const input = await readJsonBody(req);
      const name = typeof input.action === 'string' ? input.action : '';
      const log = (message) => logs.push(message);
      if (name === 'install-runtime') {
        const result = await installReaOperation({
          env,
          home,
          version: typeof input.version === 'string' ? input.version : undefined,
          log,
        });
        sendJson(res, 200, { ok: true, action: name, result, logs });
        return;
      }
      if (name === 'install-engine') {
        const result = await installEngineOperation({ env, home, id: input.id, log });
        sendJson(res, 200, { ok: true, action: name, result, logs });
        return;
      }
      if (name === 'install-skill') {
        const result = await officialSkillOperation({ env, home, userHome: options.userHome, platform: options.platform, officialModule: options.officialModule, log });
        sendJson(res, 200, { ok: true, action: name, result, logs });
        return;
      }
      if (name === 'import-engine') {
        const result = importEngineOperation({ env, home, id: input.id, path: input.path });
        sendJson(res, 200, { ok: true, action: name, result, logs });
        return;
      }
      if (name === 'remove-engine') {
        const result = removeEngineOperation({ env, home, id: input.id });
        sendJson(res, 200, { ok: true, action: name, result, logs });
        return;
      }
      if (name === 'health') {
        const result = await healthOperation({
          env,
          home,
          provider: typeof input.provider === 'string' && input.provider.trim() !== '' ? input.provider.trim() : undefined,
        });
        sendJson(res, 200, { ok: true, action: name, result, logs });
        return;
      }
      throw new DeployError('UNKNOWN_ACTION', `Unknown dsh-rea-deploy action: ${JSON.stringify(name)}`);
    } catch (error) {
      sendJson(res, errorStatus(error), { ok: false, error: publicError(error), logs });
    }
  }

  return { status, action };
}
