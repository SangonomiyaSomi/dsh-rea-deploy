### 1.2.5 移除宿主版本上限

- **兼容范围调整**：`engines.dsh` 由 `>=0.3.0-rc.1 <=0.4.0` 调整为 `>=0.3.0-rc.1`，删除上限并保留最低版本；不设上限只表示宿主版本门禁不再拦截，未来 DSH 若出现破坏性变更仍需按 Release note 重新评估。DSH 以 `includePrerelease: true` 比较声明，`0.4.1-alpha.1` 及后续预发布/正式版不再因旧上限被 `incompatible-version` 拒绝。
- **变更范围**：只调整宿主版本声明、插件版本号、对应测试与文档；Host 工具、Web API、Client 面板与 MCP 启动逻辑保持不变。对照 `0.4.1-alpha.1` 的 Release note、升级指南及安装制品源码，本插件使用的 `tools.register`、`webServer.register`、`dsh-mcp-client` stdio 配置、Client `slots`/`locale`/`layout` 与 `__ModuleLoader__` 均仍保留。
- **1.2.5 隔离验证**：在独立版本槽中用最终 `npm pack` 产物安装并启动 Web 模板测试 profile。`0.4.1-alpha.1`、`0.4.0-rc.2` 与 `0.3.0-rc.5` 均成功加载 `dsh-rea-deploy@1.2.5`，认证访问 `/rea-deploy-api/status` 返回 `HTTP 200`、`ok=true`、`plugin.version=1.2.5`、`defaultReaVersion=7.2.0`；无 `incompatible-version`、`FiberError`、`NOT_LIVE` 或 `MODULE_NOT_FOUND`。隔离槽内的 Node 旁没有 npm，因此状态中的 `runtime.ready`/`official.ready` 为 `false` 并记录 `NPM_NOT_FOUND`；本次未进行真实 REA 部署、引擎安装或浏览器渲染验证。
- **声明与自动化检查**：DSH 自带的 semver 7.8.6 验证新声明接受 `0.3.0-rc.1`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.3.0`、`0.4.0-alpha.1`、`0.4.0-rc.2`、`0.4.0`、`0.4.1-alpha.1`、`0.4.1-rc.1`、`0.4.1`、`0.5.0-alpha.1`、`0.5.0`、`0.10.0`、`1.0.0`，拒绝低于 `0.3.0-rc.1` 的 `0.2.9`、`0.3.0-alpha.1`、`0.3.0-rc.0` 与 `0.3.0-0`；旧声明 `<=0.4.0` 则拒绝 `0.4.1-alpha.1`。`npm run check`：32 项测试中 **26 通过、0 失败、6 项需显式开启的集成测试跳过**。

### 1.2.4 适配 DSH 0.4.0 与跨 profile 的 MCP 启动路径

- **0.4.0 兼容性核对**：逐项核对 `0.4.0-alpha.1` 的 Release note 与随版本升级指南后，本插件使用的 Host 工具注册、`webServer.register` 路由、Client `slots`/`locale`/`layout` 以及 `@deepseek-ai/dsh-mcp-client` 配置在 0.4.0 中仍保留。隔离 Desktop 实测 1.2.3 已能加载，但官方 `web` profile 下 MCP 行启动失败，因此发布本适配版本。
- **MCP 启动器路径修复**：`cordis.patch.yml` 的 `dsh-rea-deploy-mcp` 行现在优先用当前 profile 的 `profileContext.dir` 定位 `lib/rea-mcp.mjs`；仅当旧运行时没有该服务时，才依次回退到 `DSH_PROFILE_DIR`、`ctx.dshHomePath('profiles', process.env.DSH_PROFILE || 'desktop')`。旧版在 0.4.0 官方 `web` profile 的进程环境没有 `DSH_PROFILE_DIR`/`DSH_PROFILE`，会把路径固定回退到 `<DSH_HOME>/profiles/desktop/node_modules/...` 并报 `MODULE_NOT_FOUND`。修复后 Desktop、`web` 等 profile 都从自己安装的插件位置启动 MCP。
- **宿主声明更新**：`engines.dsh` 由 `>=0.3.0-rc.1 <0.4.0` 更新为 `>=0.3.0-rc.1 <=0.4.0`，显式支持 `0.3.x` 全部版本以及 `0.4.0` 的预发布与稳定版，仍不放行 `0.4.1` 及以后版本。DSH 用 `includePrerelease: true` 比较声明，旧上界 `<0.4.0` 实际已匹配 `0.4.0-alpha.1`，却排除了 `0.4.0` 稳定版；1.2.3 文档中“不纳入 0.4.0 预发布”的描述与实际不符，本版予以更正。
- **1.2.4 隔离验证**：在独立 `DSH_HOME` 与独立 Electron `userData` 下加载隔离安装的 DSH `0.4.0-alpha.1`。官方 `web` profile 与 Desktop profile 的 `/rea-deploy-api/status` 均返回 `plugin.version=1.2.4`、运行时 `7.2.0` 就绪与官方技能 `canonical=true`；两者的 MCP 启动路径分别解析为当前 profile 下的 `profiles/web` 与 `profiles/desktop`，旧版在 `web` 中的 `MODULE_NOT_FOUND` 不再出现。无头 Edge 实际渲染 Desktop 界面：控制面板加载出 REA 运行时、DSH 能力接入、引擎与外部工具、能力体检等完整状态；插件详情显示 `v1.2.4`、紧凑快捷操作条，以及「包含的组件」中两个组件均为「运行中」，未捕获到严重控制台异常。自动化测试为 **26 通过、0 失败、6 项需显式开启的集成测试跳过**；`engines.dsh` 另以 DSH 自带的 semver 验证接受 `0.4.0-alpha.1` 与 `0.4.0` 稳定版、拒绝 `0.4.1` 及以后版本。

### 1.2.3 不在原生插件页显示部署界面

- **原生插件页只嵌入紧凑工具条**：通过 `ctx.slots.register({ name: 'plugins.bundle.config', key: 'dsh-rea-deploy' }, QuickActions)` 注册；工具条只含「打开部署面板」（经 `ctx.inject(['layout'], …)` 的 `layout.selectPanel('dsh-rea-deploy')` 导航）、「部署 / 修复 REA」、「运行能力体检」和固定开关，不显示运行时概览、引擎卡片或长环境变量列表。操作复用 `/rea-deploy-api/action`，按钮忙碌时禁用，结果以一行成功/失败反馈显示。仍不注册 `plugins.row.config`，不在每行或整个控制台重复出现。
- **宿主版本声明修正**：`engines.dsh` 为 `>=0.3.0-rc.1 <0.4.0`，覆盖 0.3.0 的所有 rc/稳定版本及 0.4.0 之前的后续开发版本，但不擅自纳入 `0.4.0` 预发布或 `0.4.1`。之后放宽兼容范围只需更新这一处声明并重新发版。

### 1.2.0 真正接入 DSH：官方技能与 MCP 桥缺一不可

1.1.0 已经能让 DSH 启动 REA 的 MCP 服务，但只做到这一步并不完整：REA 的 `binary_session` 还会报告 `skill.expected_version=64`；官方 `reverse-engineer-anything` 技能不会被 DSH 自动从 npm 包内发现，需要安装到 DSH 的技能目录。缺少它时，MCP 工具虽然可调用，但 `doctor` 可能报技能身份漂移，DSH 也缺少 REA 官方的操作指南。1.2.0 补齐了这一层，并且不再把「MCP 握手成功」等同于「DSH 接入完整」。

- **调用官方安装器，不重写一套技能**：`lib/official.mjs` 从当前已校验的 `rea-agents` 运行时动态加载官方 `dist/application/SetupSkill.js`，直接调用它的 `installCanonicalSkill(userHome, ['dsh'], env, platform)` 和 `readInstalledSkillIdentity(...)`。安装的是与当前激活 REA 版本配套的官方 10 个文件，不把技能内容复制进本插件维护第二份；官方安装器的阶段、冲突、回滚路径保留在错误详情中。
- **安装时严格，启动时宽容**：`rea_deploy_install`、CLI `install`、控制面板「部署 / 修复 / 切换 REA」在激活运行时后立即安装并校验官方技能；官方安装失败会抛出 `OFFICIAL_SKILL_INSTALL_FAILED`，并明示「运行时已激活，但官方技能接入未完成」。MCP 启动器每次启动也会幂等调用官方安装器；若技能目录临时不可写，只警告而不阻断 MCP，状态仍如实显示需要修复。
- **可独立自检与修复**：第七个 Host 工具 `rea_deploy_install_skill`、控制面板「安装 / 修复官方技能」按钮和 `/rea-deploy-api/action` 的 `install-skill` 使用同一份核心逻辑；`rea_deploy_status`、CLI `status` 与 `GET /rea-deploy-api/status` 只读检查官方技能，不下载也不写入。控制面板「DSH 能力接入」卡片显示已就绪、需要修复或不可用，以及技能修订号、配套运行时版本、工具数、受管文件数与目录。
- **严格回读验证**：仅当官方结果 `canonical === true`，且 `SKILL.md` 与 `references/` 的 10 个受管文件逐个匹配当前运行时清单，才显示已就绪。官方 `version` 是技能身份修订号（REA 7.2.0 为 `64`，来自官方 metadata），不是插件或 REA 的发布版本；状态另给 `reaVersion`，两者不混淆。
- **写入边界**：只请求官方安装器面向 `dsh` 客户端安装；不会改动 MCP 行、分析引擎、Windows 注册表或用户的其他技能。技能安装位置由 REA 官方安装器决定，Windows 实测为 `%USERPROFILE%\.agents\skills\reverse-engineer-anything`。

1.2.0 实机验证（Windows 10.0.26300 x64、DSH 0.3.0-rc.4、受管 REA 7.2.0、Node v26.15.1）：

- 在真实用户目录执行 `install 7.2.0 --json`，已有校验运行时被复用，官方安装器返回 `changed=true`；回读 `canonical=true`、技能修订 `64`、配套 `reaVersion=7.2.0`、`toolCount=288`、受管文件数 `10`。随后 DSH 的技能清单自动出现 `reverse-engineer-anything`，本会话无需重启就成功加载了完整官方技能。
- 在该会话中真实调用 `mcp__rea__binary_session` 成功：服务身份为 `rea 7.2.0`，`root_path` 指向本插件自己的 `…\dsh-rea-deploy\runtimes\7.2.0`，协商协议 `2026-07-28`，`skill.expected_version=64`，目录含 288 个 MCP 工具；IDA 助手此时也已在实际启动的 REA 中登记为可用。另有 7 项官方技能自动化测试，覆盖缺失只读检查、幂等安装、官方错误详情、假成功回读拒绝、启动降级、真实运行时临时目录安装及漂移修复、HTTP 修复接口。
- 自动化：`npm test` 共 **31 项，25 通过、0 失败、6 项需显式开启的联网/隔离集成测试跳过**；新增的官方技能测试不跳过，全部实际执行。另用隔离的 React/Cordis 替身实际执行安装版 `lib/client.js` 的懒工厂、`apply()` 与全部 disposer，确认新版 Client 可注册、可释放；这不是 DSH 窗口的视觉验证。
- 在已经运行的 DSH 0.3.0-rc.4 中，用官方 `plugin_manager.install_bundle` 将本机 `dsh-rea-deploy` 从 1.1.0 升到 1.2.0（`version: "1.2.0"`、`changed: true`、`application: "applied"`、`warnings: []`）。重载后实际调用 `rea_deploy_status`：`plugin.version=1.2.0`、`official.ready=true`、`available=true`、`canonical=true`、`version="64"`、`toolCount=288`、`reaVersion=7.2.0`、`expectedFileCount=10`；已登记的 16 项适用工具全部可用（0 缺少、0 异常），另有 8 项不适用与 1 项外部服务；实际导出 13 个环境变量（含 `REA_IDA_MCP_CONFIG`、`REA_TSHARK_COMMAND`、`REA_CAPINFOS_COMMAND`、`REA_OBJDUMP_COMMAND`）。再次实际调用第七个工具 `rea_deploy_install_skill` 返回 `ok=true, outcome="unchanged", canonical=true`，证明修复入口幂等且不会重写已匹配的文件。
- 升级重载后的新 MCP 进程中，真实 `mcp__rea__binary_session` 再次成功：`server_identity.package.root_path` 指向 profile 中的本插件所启动的受管运行时 `…\dsh-rea-deploy\runtimes\7.2.0`，协议协商为 `2026-07-28`，288 个 MCP 工具，预期技能修订 `64`；DSH 本会话的可用技能目录也确实出现并成功加载了 `reverse-engineer-anything`。

### 1.1.0 补全的四类部署

- **GNU objdump**：自动安装固定并校验 SHA-256 的 9 个官方 MSYS2 UCRT64 包，解包到私有 `engines/objdump`，不要求系统已安装 MSYS2/pacman，也不改系统 PATH。Windows x64 实测得到 GNU objdump `2.47.20260726`，注入 `REA_OBJDUMP_COMMAND`。
- **TShark + capinfos**：从官方固定镜像下载 Wireshark `5.0.1` x64 MSI，校验固定 SHA-256 后以 `msiexec /a` 管理安装方式展开到私有目录，不执行常规系统安装、不动注册表。只有两个可执行文件都探测通过才一起登记 `REA_TSHARK_COMMAND` / `REA_CAPINFOS_COMMAND`；移除任一套件入口会同时移除两份受管登记与目录。
- **IDA Pro 接入**：`ida` 自身不捆绑商业 IDA。助手先定位本机 IDA Pro 9.4+ 及 `idalib.dll`（支持 `DSH_REA_DEPLOY_IDA_DIR`/`IDADIR` 与 Windows 常见安装目录），然后用所选 Python 安装固定版本官方 `ida-mcp==20261207.0.1`、定位 pip 生成的可执行文件，写入本插件私有的 `engines/ida/ida-mcp.json`（`hexrays` 无头模式、`stdio --agent=rea`、该安装的 `IDADIR`）。只在检测到 IDA 且 pip 安装成功后才登记并注入 `REA_IDA_MCP_CONFIG`。卸载此助手登记不删除 Python 用户脚本、IDA 或商业许可；IDA MCP 本身仍会在 REA 实际调用时启动并校验其上游运行环境。
- **Python 工具入口**：`frida` 等 pip 分支使用与 IDA 相同的解释器定位逻辑，优先取实际生成的用户脚本位置，不再假设一定位于 `Program Files`。
- **官方入口可见**：控制面板每一张引擎/工具卡片底部都显示「官方下载 / 文档 ↗」可点击链接，直接打开目录中登记的上游 HTTPS 页面（如 [Ghidra Releases](https://github.com/NationalSecurityAgency/ghidra/releases)、[Hex-Rays ida-mcp](https://github.com/HexRaysSA/ida-mcp)、[Temurin](https://adoptium.net/temurin/releases/)、[Rizin](https://rizin.re/download/)），不能一键安装或当前系统不适用的工具也能看到来源；链接在新窗口打开并隔离 `opener`。
