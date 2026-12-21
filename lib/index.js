import { PLUGIN_NAME, PLUGIN_VERSION } from './constants.mjs';
import { resolveDeployHome } from './paths.mjs';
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
import { publicError } from './util.mjs';
import { createReaDeployApi } from './web-api.mjs';

export const name = PLUGIN_NAME;
export const inject = ['tools'];

const OUTPUT = Object.freeze({
  schema: { type: 'object' },
  render(_args, value) {
    return [{ type: 'text', text: JSON.stringify(value, null, 2) }];
  },
});

function argumentsObject(args) {
  return args && typeof args === 'object' && !Array.isArray(args) ? args : {};
}

function failure(error, logs = undefined) {
  return {
    ok: false,
    error: publicError(error),
    ...(logs && logs.length > 0 ? { progress: logs } : {}),
  };
}

// DSH 的工具值通道只接受无损 JSON；探测结果中的可选字段可能为 undefined。
// 在返回边界统一做一次 JSON 规范化，避免可选字段导致整个工具调用被判为无效输出。
function jsonValue(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function statusTool() {
  return {
    name: 'rea_deploy_status',
    description: '只读检查 dsh-rea-deploy 的部署状态：数据目录、当前激活的 REA 运行时及 Windows 原生插件完整性、已安装版本、发现的系统 Node/npm、所有引擎/外部工具在当前系统的适用性与可用性（含版本、路径、环境变量、用途），以及将注入 REA 子进程的环境。不会下载或修改任何内容。',
    parameters: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    output: OUTPUT,
    async execute() {
      try {
        const official = await inspectOfficialOperation({ env: process.env });
        return jsonValue({ ok: true, ...statusReport({ env: process.env }), official });
      } catch (error) {
        return jsonValue(failure(error));
      }
    },
  };
}

function installTool() {
  return {
    name: 'rea_deploy_install',
    description: '安装、修复或激活受管 REA 运行时，并自动安装或修复对应的 REA 官方 DSH 技能（官方 10 个受管文件，回读校验 canonical）。以 npm pack 下载官方 rea-agents 自包含发布包（默认 7.2.0），校验 registry sha512、解包后校验 dist/原生插件清单及 addon SHA-256，再原子发布并设为当前版本；幂等。首次安装约 210 MB，需要网络。也用于把已安装的旧版本切回为当前版本。此工具不安装分析引擎；需要时使用 rea_deploy_install_engine。',
    parameters: {
      type: 'object',
      properties: {
        version: {
          type: 'string',
          description: '要安装并激活的精确 rea-agents 版本，例如 7.2.0。省略时使用 DSH_REA_DEPLOY_VERSION 或默认 7.2.0。不接受范围、标签或 URL。',
        },
      },
      additionalProperties: false,
    },
    timeoutMs: 1800000,
    output: OUTPUT,
    async execute(args, exec) {
      const logs = [];
      try {
        const input = argumentsObject(args);
        const result = await installReaOperation({
          env: process.env,
          version: typeof input.version === 'string' ? input.version : undefined,
          log: (message) => logs.push(message),
          signal: exec?.signal,
        });
        return jsonValue({ ...result, logs });
      } catch (error) {
        return jsonValue(failure(error, logs));
      }
    },
  };
}

function installEngineTool() {
  return {
    name: 'rea_deploy_install_engine',
    description: '在 REA 实际适用且当前系统受支持时，安装一个引擎或外部工具到 dsh-rea-deploy 自己的 engines 目录，并用真实可执行探测（及固定 SHA-256）验证后登记、导出到 REA 子进程环境。支持的自动安装：jadx、apktool、adb、wabt、frida（pip）、Windows x64 上的 objdump（固定 MSYS2 UCRT64 包）、tshark/capinfos（Wireshark MSI 管理展开）；ida 助手在已有 Python 与 IDA Pro 9.4+ 时安装固定版本官方 ida-mcp 并登记，Linux 上的 mitmproxy。不自动安装商业 IDA Pro 本体、Ghidra、Hopper、Kuna、JEB、Rizin 等；它们或自定义安装请用 rea_deploy_import_engine 登记。不适用当前系统的工具会被拒绝，绝不下载或标记为可用。',
    parameters: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: '引擎/工具 id。常见：java, ghidra, ida, jadx, apktool, adb, wabt, python, frida, rizin, objdump, browser, ilspy; 另见 rea_deploy_status。',
        },
      },
      required: ['id'],
      additionalProperties: false,
    },
    timeoutMs: 1800000,
    output: OUTPUT,
    isConcurrencySafe() {
      return false;
    },
    async execute(args, exec) {
      const logs = [];
      try {
        const input = argumentsObject(args);
        const result = await installEngineOperation({
          id: input.id,
          env: process.env,
          log: (message) => logs.push(message),
          signal: exec?.signal,
        });
        return jsonValue({ ...result, logs });
      } catch (error) {
        return jsonValue(failure(error, logs));
      }
    },
  };
}

function importEngineTool() {
  return {
    name: 'rea_deploy_import_engine',
    description: '探测并登记一个已经安装在自定义位置的引擎或外部工具（例如非标准目录中的 Ghidra、Rizin、GNU objdump、Wireshark、IDA 上游 MCP 注册 JSON）。只写 dsh-rea-deploy 自己的登记表，不复制、不移动、不修改外部文件；探测失败会拒绝登记并说明原因。不需要管理员权限或修改系统环境变量。',
    parameters: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: '引擎/工具 id，例如 ghidra、rizin、objdump、ida、tshark、capinfos、java、python、ilspy。',
        },
        path: {
          type: 'string',
          description: '已有安装的路径：目录类工具给根目录（JDK/Ghidra），可执行类给可执行文件/启动器，IDA 给上游 MCP 注册 JSON 文件。支持绝对路径；相对路径和 ~ 不建议。',
        },
      },
      required: ['id', 'path'],
      additionalProperties: false,
    },
    output: OUTPUT,
    async execute(args) {
      try {
        const input = argumentsObject(args);
        return jsonValue(importEngineOperation({ id: input.id, path: input.path, env: process.env }));
      } catch (error) {
        return jsonValue(failure(error));
      }
    },
  };
}

function removeEngineTool() {
  return {
    name: 'rea_deploy_remove_engine',
    description: '维护：移除本插件托管的引擎安装及其登记，或仅取消对某个外部安装的登记。不会删除外部/系统/旧插件的文件，也不会卸载通过 pip 安装到用户 Python 的包。正在运行的 REA 子进程需要重启才会丢弃已注入的环境变量。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '要移除或取消登记的引擎/工具 id。' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    output: OUTPUT,
    isConcurrencySafe() {
      return false;
    },
    async execute(args) {
      try {
        const input = argumentsObject(args);
        return jsonValue(removeEngineOperation({ id: input.id, env: process.env }));
      } catch (error) {
        return jsonValue(failure(error));
      }
    },
  };
}

function healthTool() {
  return {
    name: 'rea_deploy_health',
    description: '能力体检：组合检查 REA 运行时与原生插件完整性、所有引擎/外部工具的真实探测结果、将注入的环境变量，并用合成环境运行 REA 自带的只读 doctor，汇总各 provider 的可用性与失败原因。可选 provider 只检查一个引擎（如 ghidra、ida、jadx）。不会安装或修改引擎。',
    parameters: {
      type: 'object',
      properties: {
        provider: {
          type: 'string',
          description: '可选的 REA doctor provider 限定名，例如 ghidra、ida、jadx、kuna、hopper。省略时做整体检查。',
        },
      },
      additionalProperties: false,
    },
    timeoutMs: 300000,
    output: OUTPUT,
    async execute(args, exec) {
      try {
        const input = argumentsObject(args);
        return jsonValue(await healthOperation({
          env: process.env,
          provider: typeof input.provider === 'string' ? input.provider : undefined,
          signal: exec?.signal,
        }));
      } catch (error) {
        return jsonValue(failure(error));
      }
    },
  };
}

function installSkillTool() {
  return {
    name: 'rea_deploy_install_skill',
    description: '调用当前受管 REA 运行时自带的官方安装器，安装或修复 REA 的 DSH 用户技能（reverse-engineer-anything，10 个受管文件，含工作流、参考文档和工具清单）。写入 DSH 的官方技能发现目录（默认 ~/.agents/skills，可由 DSH_AGENTS_HOME 覆盖，只写本插件的 DSH 客户端副本），不下载额外文件、不覆盖与受管文件无关的技能，并回读校验 canonical。幂等；已完整时不做修改。需要先有可用的 REA 运行时。',
    parameters: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    timeoutMs: 120000,
    output: OUTPUT,
    isConcurrencySafe() {
      return false;
    },
    async execute(_args, exec) {
      try {
        return jsonValue(await officialSkillOperation({ env: process.env, signal: exec?.signal }));
      } catch (error) {
        return jsonValue(failure(error));
      }
    },
  };
}

export function apply(ctx) {
  const register = (tool) => {
    ctx.effect(() => ctx.tools.register(tool));
  };
  register(statusTool());
  register(installTool());
  register(installEngineTool());
  register(importEngineTool());
  register(removeEngineTool());
  register(healthTool());
  register(installSkillTool());

  const env = process.env;
  const home = resolveDeployHome(env);
  const api = createReaDeployApi({ env, home });
  const attachRoutes = (webServer) => {
    if (!webServer || typeof webServer.register !== 'function') return;
    ctx.effect(() => webServer.register({
      kind: 'exact',
      path: '/rea-deploy-api/status',
      handler: api.status,
      auth: 'required',
    }));
    ctx.effect(() => webServer.register({
      kind: 'exact',
      path: '/rea-deploy-api/action',
      handler: api.action,
      auth: 'required',
    }));
  };
  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], (sub) => {
      const dispose = () => {
        if (typeof sub.effect === 'function') sub.effect(() => attachRoutes(sub.webServer));
        else attachRoutes(sub.webServer);
      };
      dispose();
    });
  } else if (typeof ctx.get === 'function') {
    attachRoutes(ctx.get('webServer'));
  }
}
