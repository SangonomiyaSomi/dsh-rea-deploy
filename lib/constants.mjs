export const PLUGIN_NAME = 'dsh-rea-deploy';
export const PLUGIN_VERSION = '1.0.0';
export const DEFAULT_REA_VERSION = '7.2.0';
export const DEFAULT_SERVER_NAME = 'rea';
export const STATE_FORMAT = 1;
export const ENGINE_REGISTRY_FORMAT = 1;
export const MCP_CALL_TIMEOUT_MS = 900000;
export const MCP_STARTUP_TIMEOUT_MS = 900000;
export const INSTALL_LOCK_STALE_MS = 60 * 60 * 1000;
export const INSTALL_LOCK_WAIT_MS = 15 * 60 * 1000;
export const NODE_ENGINES = '^22.23.4 || ^24.22.1 || >=26.12.1';

export const REQUIRED_RUNTIME_FILES = [
  'scripts/rea.mjs',
  'dist/mcp/main.js',
  'dist/cli-runtime/cliBuiltinArguments.js',
  'dist/cli-runtime/cli.js',
  'dist/cli-runtime/cliOneShot.js',
  'dist/cli-runtime/cliResultOutput.js',
];

export const ENGINE_IDS = [
  'java',
  'ghidra',
  'ida',
  'hopper',
  'kuna',
  'jeb',
  'jadx',
  'apktool',
  'adb',
  'wabt',
  'python',
  'frida',
  'dotnet',
  'ilspy',
  'rizin',
  'objdump',
  'mitmproxy',
  'tshark',
  'capinfos',
  'binwalk',
  'unblob',
  'sigrok',
  'pwntools',
  'wakaru',
  'browser',
];
