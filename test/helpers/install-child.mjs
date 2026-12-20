import { ensureRuntime } from '../../lib/runtime.mjs';
import { publicError } from '../../lib/util.mjs';

const version = process.argv[2] ?? '7.2.0';
try {
  const result = await ensureRuntime(version, {
    env: process.env,
    home: process.env.DSH_REA_DEPLOY_HOME,
    log: (message) => process.stderr.write(`[child ${process.pid}] ${message}\n`),
  });
  process.stdout.write(`${JSON.stringify(result)}\n`);
} catch (error) {
  process.stdout.write(`${JSON.stringify({ ok: false, error: publicError(error) })}\n`);
  process.exitCode = 1;
}
