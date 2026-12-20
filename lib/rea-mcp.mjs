#!/usr/bin/env node
import { errorText, publicError } from './util.mjs';
import { runMcpLauncher } from './launcher.mjs';

try {
  const outcome = await runMcpLauncher();
  process.exitCode = outcome.code ?? 1;
} catch (error) {
  const info = publicError(error);
  process.stderr.write(`[dsh-rea-deploy] ${info.code}: ${info.message}\n`);
  if (process.env.DSH_REA_DEPLOY_DEBUG === '1') process.stderr.write(`${errorText(error)}\n${error?.stack ?? ''}\n`);
  process.exitCode = 1;
}
