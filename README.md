# dsh-rea-deploy

[![npm](https://img.shields.io/npm/v/dsh-rea-deploy.svg)](https://www.npmjs.com/package/dsh-rea-deploy)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

为 DeepSeek Harness 可靠部署、启动和维护 [REA](https://github.com/morluto/rea) 的自研插件。REA 固定使用 npm 最新发布 **7.2.0**，自带独立受管运行时、完整性校验、引擎/外部工具矩阵、能力体检与维护入口。当前版本 **1.2.3**：恢复「固定在左侧栏」开关与偏好持久化，并把原生插件详情页里的长部署界面换成紧凑快捷操作条（打开完整面板、部署/修复、能力体检、固定开关）。完整状态仍只在独立侧栏面板展示，因此原生详情中的「包含的组件」不会被推到下面。宿主兼容声明为 `>=0.3.0-rc.1 <0.4.0`。1.2.1 的界面收敛与截图卫生修订见下文。

> 本插件只负责运行时与工具链的部署和检测，不代替 REA，也不内置或重新分发任何第三方逆向工具。

## 功能

- **部署 REA 7.2.0**：`rea_deploy_install` 或 CLI `install` 使用 `npm pack rea-agents@<version> --ignore-scripts` 下载官方自包含发布包；校验 npm registry 的 `sha512` SRI，解包后校验 `dist` 关键文件、`package.json`、Windows `rea-windows-x64.node` 清单与 addon SHA-256，再原子发布到独立数据目录并激活。
- **自动启动**：`cordis.patch.yml` 向 DSH 注册 `dsh-rea-deploy-mcp`（`@deepseek-ai/dsh-mcp-client`，stdio，`serverName: rea`）。MCP 启动器 `lib/rea-mcp.mjs` 首次启动时自动部署、从独立 `node.exe` 启动 `rea.mjs mcp`，之后复用已校验运行时；默认 `toolCallTimeoutMs` 与 `startupTimeoutMs` 都是 900000 ms，覆盖 Ghidra 默认 330 秒启动预算。
- **检测运行时**：区分系统 Node、npm-cli、受管运行时、当前激活版本、各版本健康状态；不把 DSH 的 Electron 可执行文件误当独立 Node，只在必要时回退到 Electron-as-Node（需其内嵌 Node 满足 REA engines）。
- **引擎/外部工具矩阵**：每项都声明适用系统、用途、是否必需、环境变量、安装方式与上游文档。不适用当前系统的条目显示为 `unsupported_platform`，安装、导入、导出环境都会被拒绝。
- **自动安装、导入已有安装、移除**：见下表。可自动安装的解码、反编译和网络取证工具均已实现受管安装；下载强制固定 SHA-256（无发布摘要的 Google latest 归档记录实际 SHA-256 并要求实测版本通过）；所有安装完成后重新探测真实可执行文件，绝不只凭退出码标绿。
- **DSH 能力接入**：除了在 `cordis.patch.yml` 中常驻声明 MCP 桥，还在部署运行时、手动修复以及每次 MCP 启动时调用当前运行时自带的官方技能安装器，把 `reverse-engineer-anything` 的 10 个受管文件安装到 DSH 的技能发现目录并验证 `canonical=true`。状态、控制面板和服务端均有独立的 DSH 接入状态与修复入口，不用「MCP 握手成功」代替「官方技能已接入」。
- **能力体检**：组合引擎真实探测、将注入的环境和 REA 自带只读 `doctor`，并通过真实 MCP stdio 握手读取 `tools/list`（当前 288 个工具）和 `binary_session` 能力分组/操作可用性。
- **维护**：导入非标准目录安装、幂等重装/修复、切换已验证 REA 版本、移除本插件托管文件或取消登记、查看数据目录与工具来源。修改引擎登记后，正在运行的 REA MCP 需要重启/重新加载才能继承新环境。
- **独立可视化控制面板 + 原生详情快捷操作**：Client 注册 `main` 面板（`dsh-rea-deploy`）、`plugins.bundle.config`（仅 `dsh-rea-deploy` 一个紧凑工具条，不注册逐行的 `plugins.row.config`），以及可开关的 `sidebar.panellist`「REA 部署」入口。侧栏入口默认固定，开关位于主面板与原生详情工具条中，偏好持久化到 `localStorage` 的 `dsh-rea-deploy.sidebar-pinned.v1`。完整控制面板包含运行时状态与校验摘要、版本部署/修复/切换、DSH 官方技能接入、全部引擎与外部工具的用途/适用系统/版本/路径/原因、受管安装/导入/移除、能力体检按钮与最近结果、将注入 REA 的环境变量；宽表格为响应式卡片，深浅主题只使用 DSH 主题 token。原生插件详情页只显示一行紧凑操作条与成功/失败反馈，长状态卡片不会挤占 DSH 自己的描述和「包含的组件」。
- **面板与工具共用核心**：全部面板操作通过 `/rea-deploy-api/status` 与 `/rea-deploy-api/action`（`auth: required`、同源、JSON、请求体 64 KiB 上限、`Cache-Control: no-store`）调用与七个 Host 工具相同的一套 `lib/operations.mjs` 核心，不在 Client 重复业务逻辑。

![REA 部署控制面板实机截图（仅保留主面板、已裁剪并脱敏）：运行时概览与 DSH 能力接入](docs/screenshots/control-panel-overview.webp)

## 快速开始

要求：DeepSeek Harness `>=0.3.0-rc.1 <=0.4.0`（含 `0.3.0-rc.1`、`0.3.0-rc.4` 等 `0.3.0` 预发布、`0.3.x` 稳定版与 `0.4.0`；本机实测 `0.3.0-rc.4`）、可被独立调用的 Node（REA 7.2.0 要求 `^22.23.4 || ^24.22.1 || >=26.12.1`，本机实测 v26.15.1）与随 Node 安装的 npm；首次部署需要访问 npm registry，解包后约 210 MB。

1. 从 [npm](https://www.npmjs.com/package/dsh-rea-deploy) 安装 `dsh-rea-deploy@1.2.3`，或在 DSH 中用 `plugin_manager` 的 `install_bundle` 指定同一版本；也可以在「插件 → 添加插件 → 本地目录」选择仓库目录进行开发调试。
2. 重启 DSH 或让新配置生效。首次 MCP 启动会自动下载并校验 REA，再幂等安装官方技能；也可先通过 npm 上的 CLI 手动部署（运行时和官方技能一起完成）：

```powershell
npx --yes dsh-rea-deploy@1.2.3 install 7.2.0 --json
npx --yes dsh-rea-deploy@1.2.3 status
npx --yes dsh-rea-deploy@1.2.3 health --json
```

3. DSH 发现新技能后（通常下一次会话；也可重新加载 DSH）可使用 `reverse-engineer-anything`，并直接调用 `mcp__rea__*`。另可使用本插件的七个管理工具：

| 工具 | 作用 |
|---|---|
| `rea_deploy_status` | 只读：受管运行时/激活版本/Node/npm/全部引擎矩阵/将注入的环境变量/`official` 官方技能状态 |
| `rea_deploy_install` | 安装、修复或激活 REA（默认 7.2.0，也用于回退到已安装旧版本），并自动安装/修复官方 DSH 技能 |
| `rea_deploy_install_skill` | 单独安装或修复 REA 官方 DSH 技能；调用当前运行时自带安装器，幂等并回读校验，不改动 MCP 或引擎 |
| `rea_deploy_install_engine` | 安装受支持的引擎/外部工具到本插件数据目录并验证 |
| `rea_deploy_import_engine` | 探测并登记已有安装（不复制、不移动、不改系统） |
| `rea_deploy_remove_engine` | 移除本插件托管文件或取消登记；不动外部/系统/旧插件文件 |
| `rea_deploy_health` | 能力体检：工具矩阵 + REA `doctor` + MCP 握手/能力探针；可带 `provider` |

CLI 对应命令：`status`、`install [VERSION]`、`engines [list|install|import|remove]`、`health [--provider ID]`、`mcp`、`version`；除 `version/mcp/help` 外可加 `--json`。`install` 与面板的「部署 / 修复 / 切换 REA」都会返回嵌套的 `official` 结果；MCP 启动器若无法写技能目录，只在 stderr 警告并继续提供 MCP，`status`/面板仍会明确显示技能缺失，可稍后用 `rea_deploy_install_skill` 或面板按钮单独修复。

## 引擎与外部工具

“自动安装”表示本插件实现了下载、校验、受管目录安装；`—` 表示自备/探测后导入。未列出的不适用项详见 `rea_deploy_status`。

| id | 名称 | 适用系统 | 用途 | 安装 |
|---|---|---|---|---|
| `java` | 完整 JDK | Windows/Linux/macOS | Ghidra、JADX、Apktool 运行时；探测 `javac` 而非 JRE | — |
| `ghidra` | Ghidra | Windows*/Linux/macOS | 原生反编译；*Windows 仅实验性只读 P0，ELF/Mach-O 需 IDA 或 WSL2/Linux | — |
| `ida` | IDA Pro + 上游 MCP | Windows/Linux/macOS | 商业原生反编译；`hexrays` 无头桥接，自动生成受管登记并注入 `REA_IDA_MCP_CONFIG` | 需自备 IDA Pro 并已导入；助手安装固定版本官方 `ida-mcp` 并登记 |
| `jadx` | JADX headless MCP **0.8.0** | Windows/Linux/macOS | APK 反编译、manifest、引用；固定 SHA-256，0.7.1 等不匹配构建会报错而不是标绿 | 自动安装 |
| `apktool` | Apktool **3.0.3** | Windows/Linux/macOS | APK 资源解码；下载固定 SHA-256 的 JAR，生成 `.cmd`/`.sh` 启动器 | 自动安装 |
| `adb` | Android Platform Tools | Windows/Linux/macOS | 设备/包/日志/截图；`REA_ADB_PATH` 必须指向可执行文件 | 自动安装（Google latest，实测版本验收） |
| `wabt` | WABT **1.0.42** | Windows x64/Linux x64+arm64/macOS arm64 | WASM 工具集；从官方 `.tar.gz` 解包，校验固定 SHA-256，导出 `bin` 目录 | 自动安装 |
| `frida` | Frida tools 14.13.2 | Windows/Linux/macOS | 额外动态插桩 CLI；REA 自带 frida npm 绑定，此项非硬依赖；用解释器 `site --user-base` 定位用户脚本 | pip（仅适用系统） |
| `python` | Python 3.9+ | Windows/Linux/macOS | pip 工具宿主；按真实解释器发现脚本目录 | — |
| `dotnet` / `ilspy` | .NET SDK / ilspycmd | Windows/Linux/macOS | ilspycmd 为可选验证 oracle；必须指向真实 apphost `ilspycmd.exe`，REA 拒绝 `.cmd` shim | — |
| `rizin` | Rizin | Windows/Linux/macOS | 静态逆向/命令；调试会话仅 Linux | —（自动探测标准目录） |
| `objdump` | GNU objdump 2.47 | Windows/Linux/macOS | 头/节/符号/DWARF/反汇编；要求实际报告 GNU objdump | Windows x64 自动安装（固定 MSYS2 UCRT64 包）；其余系统探测/导入 |
| `browser` | Chromium 系浏览器 | Windows/Linux/macOS | Web/JS 观察；自动发现 Edge/Chrome/Chromium | — |
| `tshark` / `capinfos` | Wireshark 5.0.1 | **Windows/Linux**（不含 macOS） | pcap 摘要、字段提取；逐字段抓包解析仅 Linux | Windows x64 自动安装为同一受管套件；Linux 探测/导入 |
| `mitmproxy` | mitmdump 12.3.2 | **仅 Linux** | 原生 mitmproxy 抓包 Evidence；Windows 上不可用也不可装 | pip（仅 Linux） |
| `binwalk` / `unblob` | Binwalk 3.1.x / Unblob 26.6.x | **仅 Linux** | 固件扫描/提取 | — |
| `sigrok` | sigrok-cli 0.7.2 | **仅 Linux** | 逻辑信号解码 | — |
| `pwntools` / `wakaru` | pwntools / Wakaru | **仅 Linux** | ELF/core 诊断、JS 恢复 | — |
| `hopper` | Hopper | **macOS/Linux**（不含 Windows） | 商业 GUI/反编译引擎 | — |
| `kuna` | Kuna | **macOS/Linux**（不含 Windows） | 静态反编译器；Windows 需 WSL2 中另跑 REA | — |
| `jeb` | JEB | 外部商业服务 | 需自行启动 JEB MCP；不计入可安装工具 | — |

适用系统来自 REA 文档与各能力的真实平台限制；`installEngine` 在开始任何网络/磁盘操作前调用 `requireApplicableEngine`，不适用立即抛 `UNSUPPORTED_PLATFORM`。

### 1.1.0 补全的四类部署

- **GNU objdump**：自动安装固定并校验 SHA-256 的 9 个官方 MSYS2 UCRT64 包，解包到私有 `engines/objdump`，不要求系统已安装 MSYS2/pacman，也不改系统 PATH。Windows x64 实测得到 GNU objdump `2.47.20260726`，注入 `REA_OBJDUMP_COMMAND`。
- **TShark + capinfos**：从官方固定镜像下载 Wireshark `5.0.1` x64 MSI，校验固定 SHA-256 后以 `msiexec /a` 管理安装方式展开到私有目录，不执行常规系统安装、不动注册表。只有两个可执行文件都探测通过才一起登记 `REA_TSHARK_COMMAND` / `REA_CAPINFOS_COMMAND`；移除任一套件入口会同时移除两份受管登记与目录。
- **IDA Pro 接入**：`ida` 自身不捆绑商业 IDA。助手先定位本机 IDA Pro 9.4+ 及 `idalib.dll`（支持 `DSH_REA_DEPLOY_IDA_DIR`/`IDADIR` 与 Windows 常见安装目录），然后用所选 Python 安装固定版本官方 `ida-mcp==20261207.0.1`、定位 pip 生成的可执行文件，写入本插件私有的 `engines/ida/ida-mcp.json`（`hexrays` 无头模式、`stdio --agent=rea`、该安装的 `IDADIR`）。只在检测到 IDA 且 pip 安装成功后才登记并注入 `REA_IDA_MCP_CONFIG`。卸载此助手登记不删除 Python 用户脚本、IDA 或商业许可；IDA MCP 本身仍会在 REA 实际调用时启动并校验其上游运行环境。
- **Python 工具入口**：`frida` 等 pip 分支使用与 IDA 相同的解释器定位逻辑，优先取实际生成的用户脚本位置，不再假设一定位于 `Program Files`。
- **官方入口可见**：控制面板每一张引擎/工具卡片底部都显示「官方下载 / 文档 ↗」可点击链接，直接打开目录中登记的上游 HTTPS 页面（如 [Ghidra Releases](https://github.com/NationalSecurityAgency/ghidra/releases)、[Hex-Rays ida-mcp](https://github.com/HexRaysSA/ida-mcp)、[Temurin](https://adoptium.net/temurin/releases/)、[Rizin](https://rizin.re/download/)），不能一键安装或当前系统不适用的工具也能看到来源；链接在新窗口打开并隔离 `opener`。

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

### 1.2.3 恢复固定开关、原生详情快捷操作与截图脱敏

- **主面板恢复固定开关**：左侧「REA 部署」默认固定，主面板顶部有 `role="switch"` 的「固定在左侧栏」开关；关闭后撤销侧栏注册但保留独立面板与原生详情入口，重新开启后恢复；偏好通过 `localStorage` 持久化。注册与清理由 scoped `ctx.inject` / `ctx.slots.inject` 管理，重复释放幂等。
- **原生插件详情只嵌入紧凑工具条**：通过 `ctx.slots.register({ name: 'plugins.bundle.config', key: 'dsh-rea-deploy' }, QuickActions)` 注册；工具条只含「打开部署面板」（经 `ctx.inject(['layout'], …)` 的 `layout.selectPanel('dsh-rea-deploy')` 导航）、「部署 / 修复 REA」、「运行能力体检」和固定开关，不显示运行时概览、引擎卡片或长环境变量列表。操作复用 `/rea-deploy-api/action`，按钮忙碌时禁用，结果以一行成功/失败反馈显示。仍不注册 `plugins.row.config`，不在每行或整个控制台重复出现。
- **宿主版本声明修正**：`engines.dsh` 为 `>=0.3.0-rc.1 <0.4.0`，覆盖 0.3.0 的所有 rc/稳定版本及 0.4.0 之前的后续开发版本，但不擅自纳入 `0.4.0` 预发布或 `0.4.1`。之后放宽兼容范围只需更新这一处声明并重新发版。
- **1.2.3 自动化**：`npm test` 共 31 项，25 通过、0 失败、6 项显式开启的真实联网集成测试跳过；`node --check lib/client.js` 通过。测试核对当前版本号、宿主范围、`screenshots.json` 随包发布、Client 默认注册 `main` / `plugins.bundle.config` / `sidebar.panellist`、偏好读写契约及三个插槽作用域释放。
- **1.2.3 真实 DSH Desktop（Windows 深色主题）复测**：官方 `plugin_manager.install_bundle` 安装本机候选包，返回 `version=1.2.3`、`changed=true`、`application=applied`、`warnings=[]`。打开侧栏「REA 部署」，主面板顶部恢复「固定在左侧栏」开关，运行时标签显示 `dsh-rea-deploy 1.2.3`，其余运行时/DSH 技能/引擎内容正常加载。打开原生插件详情：DSH 标题下版本徽标为 `v1.2.3`，说明与 README 之后只有一行「REA 部署快捷操作」，包含「打开部署面板」「部署 / 修复 REA」「运行能力体检」与固定开关，DSH 自己的「包含的组件 共 2 个，2 运行中」仍在首屏可见。实测关闭固定开关后侧栏入口立即消失而原生详情工具条仍在，再打开后侧栏入口恢复；点击原生工具条的「打开部署面板」成功导航到独立主面板。部署/修复与体检按钮复用此前真实点击验证过的同一 `/rea-deploy-api/action` 接口；本轮未重新触发两次下载/体检。
- **市场截图隐私修订**：1.2.1 截图中曾包含 DSH 左侧栏、工作区名称、会话列表、头像/账号名称及个人安装路径，这是公开交付物的隐私失误。总览图已由 1.2.3 真实桌面重新截取（含恢复的固定开关与版本徽标）；三张 `docs/screenshots/*.webp` 均重新裁剪为 **只保留主面板**（去掉整个左侧栏、顶栏、右侧桌面宠物/浮层），将用户名路径替换为 `C:\Users\<user>` / `D:\Tools\ghidra` 等通用占位，并从能力体检图中裁掉环境变量区域。成品尺寸分别为 1000×961、1020×966 与 1020×535；市场截图不再包含账号名、工作区或私人目录。`screenshots.json` 已加入 npm `files`，只引用这三张脱敏后的文件。
- **历史版本清理**：含未脱敏截图的 1.2.1 npm 发布及 Git 标签/Release 已撤回，修复版本为 1.2.3。GitHub 仓库 1.2.0 及更早历史不包含本轮截图。

### 1.2.1 控制面板收敛与宿主兼容范围（历史，部分行为已被 1.2.3 取代）

- **原生插件页只保留 DSH 自己的内容**：删除 `plugins.bundle.config`、`plugins.row.config` 的内嵌部署界面以及顶部「固定在左侧栏」开关和 `localStorage` 偏好。Client 仅注册独立 `main` 面板与常驻 `sidebar.panellist` 入口，两个入口都有独立 `effect` 清理；不再存在关闭入口后必须回插件详情页寻找开关的循环。
- **宿主版本声明**：`engines.dsh` 从 `^0.3.0-rc.4` 放宽为 `>=0.3.0-rc.1 <=0.4.0`。用 semver 逐边界核对：`0.3.0-rc.0`、`0.2.9`、`0.4.0-rc.1`、`0.4.1` 不匹配；`0.3.0-rc.1`、`0.3.0-rc.4`、`0.3.0`、`0.3.9`、`0.4.0` 匹配。范围有意不接受 `0.4.0` 的预发布版或 `0.4.1`，后续若宿主发布新的兼容版本再扩展。
- **自动化**：`npm test` 在 1.2.1 修订后为 **31 项，25 通过、0 失败、6 项需显式开启的真实集成测试跳过**。Client 测试改为验证仅注册 `main` 与 `sidebar.panellist`、不注册两个原生插件页槽位、无偏好存储/旧开关依赖、重复释放幂等；`node --check lib/client.js` 通过。新增界面逻辑只切换展示与注册，不改变运行时、官方技能或引擎下载实现。
- **真实 DSH Desktop 复测（Windows 10.0.26300 x64 / DSH Desktop 深色主题 / 已运行 1.2.1 候选包）**：通过官方 `plugin_manager.install_bundle` 从本地候选 tgz 安装，返回 `version=1.2.1`、`changed=true`、`application=applied`、`warnings=[]`。随后实际打开左侧常驻「REA 部署」入口，页首即「REA 运行时」，标签显示 `REA 已就绪 / REA 7.2.0 / dsh-rea-deploy 1.2.1`，顶部已无固定开关；向下滚动可看到完整的「DSH 能力接入」卡片（官方技能修订 `64`、配套 REA `7.2.0`、技能标注工具数 `288`、受管文件 `10` 个且 `canonical`、安装目录 `%USERPROFILE%\.agents\skills\reverse-engineer-anything`）以及 `可用 16 / 缺少 0 / 异常 0 / 不适用 8 / 外部服务 1` 的引擎矩阵。
- **原生插件详情实测**：在「插件 → 已安装」点击 REA 部署，详情页直接展示 DSH 自身的标题、版本、说明与 README，随后在首屏底部即可看到「包含的组件 共 2 个，2 运行中」；没有任何部署界面、安装按钮或引擎列表被注入该详情页。左侧「REA 部署」仍独立存在并可直接打开控制面板。
- **能力体检实测**：在 1.2.1 界面点击「运行能力体检」，按钮进入「正在体检，可能需要约 20 秒…」状态；完成后时间刷新为 `2026/12/21 20:38:57`。本次结果：doctor 核心运行时正常、`provider` 数 3（`ghidra 12.2`、`ida`、`jadx` 可用；`kuna` 因 Windows 平台限制不可用）；MCP 握手 `rea 7.2.0`、`tools/list` **288** 个工具、能力提供者 `4/5`、工具组 `61/93` 可用、可用操作 **196** 个。`doctor` 的 `exit 1` 与 `reaHealthy=false` 仍来自可选/配置项检查（含 Windows 上不支持的 Kuna），面板同时明确显示核心运行时正常与逐 provider 原因，不将其误报为运行时失败。
- **截图已更新为 1.2.1 实机画面**：当时三张文档截图为未裁剪的 1666×1006 WebP，包含不应公开的侧栏与私人路径；1.2.3 已用裁剪脱敏后的版本替换它们。

## 数据目录与安全边界

默认数据目录：Windows `%LOCALAPPDATA%\dsh-rea-deploy`；macOS `~/Library/Application Support/dsh-rea-deploy`；Linux `$XDG_DATA_HOME/dsh-rea-deploy` 或 `~/.local/share/dsh-rea-deploy`。可用 `DSH_REA_DEPLOY_HOME` 覆盖（补丁会把该变量从 DSH 主进程显式传给 MCP 子进程，因为 `dsh-mcp-client` 会清洗继承的 `DSH_*` 环境）。

```text
<home>/
  current.json                  激活版本、registry 完整性、激活时间（原子写入）
  runtimes/<version>/           已校验解包的 rea-agents 运行时
  cache/rea-agents-<version>.tgz  验证过的原始 tarball 缓存
  engines/<id>/                本插件自动安装的引擎/工具
  engines.registry.json        导入/托管登记（仅本插件）
  health.json                  最近一次能力体检
  tmp/ install.lock/           临时目录与跨进程安装锁
```

- **所有下载** 使用 HTTPS；有固定摘要的必须匹配；npm 运行时使用 registry SRI + 本地重算 `sha512` 双重校验。
- **不改系统环境变量/注册表**：`JAVA_HOME`、`GHIDRA_INSTALL_DIR`、`REA_*` 等只在启动 REA 子进程时注入。`rea_deploy_status` 的 `environment.exported` 会明确标注来源为 `environment`/`registry`/`managed`/`legacy-powerpack`/`auto`/`python-scripts` 等。
- **迁移友好**：会只读扫描旧 `dsh-rea-powerpack` 的 `%LOCALAPPDATA%\rea-powerpack\engines.json` 与托管引擎目录作为候选，但每个候选都由本插件重新实测；本插件自己的安装永远写入自己的数据目录/登记表。
- **并发首次启动**：`dsh-mcp-client` 的 stdio 协商会先起一个临时探测进程，可能和正式进程同时触发首次部署。本插件用原子 `mkdir` 锁 + 心跳存活/超时陈旧判断，等待方轮询已校验运行时；只下载/发布一次。异常退出的残留锁可按 PID/年龄回收。
- **启动器 stdio 纪律**：诊断只写 stderr，stdout 完全留给 MCP；实际 REA 用独立系统 Node 运行，不把 `ELECTRON_RUN_AS_NODE` 传给系统 Node。
- **删除边界**：`rea_deploy_remove_engine` 只删除本插件创建的私有受管目录/配置与登记（TShark 与 capinfos 作为套件一起清理）；pip `--user` 安装的脚本与包、外部二进制、旧插件目录不会被删除。没有自动删除 REA 版本的破坏性命令，回退只需 `install <旧版本>` 激活保留的版本。

## 已规避的 dsh-rea-powerpack 0.2.1 具体问题

结合旧插件 `dsh-rea-powerpack` 0.2.1 的真实故障与本插件实现：

1. **WABT 404 与错误目录假设**：0.2.1 请求不存在的 `wabt-1.0.42-windows-x64.zip` 并假设 exe 在根目录。本插件使用真实 `.tar.gz`、固定 SHA-256、`--strip-components=1` 后检查 `bin/wasm2wat.exe`，探测到 1.0.42 才登记。
2. **pip 成功却被误报找不到**：0.2.1 只在 `Program Files\Python\...\Scripts` 找脚本。本插件通过解释器 `python -m site --user-base` 与 `sysconfig` 思路定位用户脚本目录、解释器旁 Scripts；找不到时报告实际搜索目录而不是把 pip 退出码当成功。
3. **PATH 快照过期/误判未安装**：用户 PATH 已更新但 DSH 进程仍是旧快照。本插件探测标准绝对路径（如 `%ProgramFiles%\Rizin\bin\rizin.exe`、MSYS2 UCRT64 objdump），并允许导入非标准位置；不依赖刷新 PATH。
4. **GNU objdump 假安装**：只有 MSYS2 基础环境不等于有 objdump。本插件要求真实可执行文件输出 `GNU objdump`，否则拒绝登记。
5. **JADX 版本陈旧误绿**：0.2.1 固定 0.7.1 且仅查文件存在；REA 7.2.0 需要 0.8.0。本插件固定 0.8.0 的完整 SHA-256；错误版本/篡改文件报告 `misconfigured`，不会计入可用。
6. **ilspycmd `.cmd` shim 误绿**：REA doctor 明确拒绝 `.cmd`。本插件拒绝 `.cmd/.bat/.ps1`，自动定位 `.dotnet/tools/.store/ilspycmd/.../ilspycmd.exe` 实际 apphost，doctor 实测通过。
7. **REA 本体未自动安装、依赖 pnpm/PATH**：0.2.1 需用户先装 pnpm 再手动安装核心包。本插件直接调用 Node 运行 npm-cli.js，用 `npm pack` 获取自包含官方包，MCP 首次启动自动部署，不依赖 pnpm 或 profile 已有 `rea-agents`。
8. **只能扫描有限目录、非标准安装识别失败**：本插件支持 `rea_deploy_import_engine` 导入并真实探测任意绝对路径；同时合并旧插件登记作为只读候选，避免升级后重复安装。
9. **把不适用系统的工具当可装/显示可更新**：每项适用系统独立建模；如 mitmproxy 在 Windows、TShark 在 macOS、Hopper/Kuna 在 Windows 均明确不可装且不注入。
10. **环境变量说明歧义**：明确区分“将注入子进程”与“系统已有”；状态逐项列出导出值/来源。

## 测试与验证

```powershell
npm test                     # 纯单元/离线测试，不下载大文件
$env:REA_DEPLOY_LIVE_TESTS='1'; npm run test:live
```

实测环境：Windows 10.0.26300 x64、Node v26.15.1、npm 11.21.3、DSH 0.3.0-rc.4、Eclipse Temurin JDK 25.0.5。

- 真实从 npm 部署 `rea-agents@7.2.0`：下载 tarball 48.8 MiB，SRI 与本地 SHA-512 一致；解包后 `dist`、package.json 与 addon 均通过；addon SHA-256 `d6a06640…38b043` 与 7.2.0 清单一致。
- 幂等复用、隔离目录篡改 addon 后检测并自动重装修复、两个独立进程并发首次部署只安装一次（见 `test/live.test.mjs`）。
- MCP stdio 实测：server `rea 7.2.0`，协议协商成功，`tools/list` 返回 **288** 个工具，`binary_session` 返回能力分组。
- REA `doctor` 在合成环境下实测 `ghidra`（12.2）、`ida`（hexrays-ida-mcp）、`jadx`（0.8.0）provider 可用，`ilspycmd` 使用真实 apphost 后检查通过；core node/host 健康。`reaHealthy` 仍可能因缺少可选 REA skill/注册而为 false，体检结果把功能可用性与这类配置漂移分开呈现。这是回退旧插件之前的实测；回退后全新工具状态中只剩用户原本自行安装的 Ghidra 12.2 作为深分析 provider。
- 引擎真实安装：在隔离数据目录实际下载、校验、解包、探测并移除 WABT 1.0.42、JADX 0.8.0、Apktool 3.0.3；同时验证 0.7.1/内容不符的 JADX 会被判为 `misconfigured`，`ilspycmd.cmd` 被拒绝并自动选择 `.store` 内真实 `ilspycmd.exe`，外部文件在取消登记后仍保留。
- 1.1.0 新增安装器实测（Windows 10.0.26300 x64，REA 7.2.0）：先在隔离的临时 home 里真实下载、校验、解包、探测、幂等重装并移除 objdump、TShark/capinfos、IDA 助手登记；随后在本机正式数据目录实际安装四项。正式状态从「12 可用 / 4 缺少」变为 **16 项适用工具全部可用、0 缺少、0 配置错误**（另有 8 项不适用、1 项可选外部 JEB 不计入）。
  - objdump：9 个固定摘要包全部匹配，得到 `2.47.20260726`。
  - TShark + capinfos：Wireshark `5.0.1` MSI 下载并校验通过，两份可执行文件均可用。
  - IDA：Python 3.15 下安装官方 `ida-mcp 20261207.0.1`，找到 `C:\Program Files\IDA Professional 9.5`，受管配置登记成功；REA 自身 `doctor` 返回 `ida` **configured=true / available=true**（登记与私有工作区检查健康）。这项验证证明 REA 接受该配置，并未声称对真实目标完成过 IDA 反编译。
  - 真实 `rea_deploy_health`：核心运行时与 MCP 握手正常；注入列表新增 `REA_IDA_MCP_CONFIG`、`REA_OBJDUMP_COMMAND`、`REA_TSHARK_COMMAND`、`REA_CAPINFOS_COMMAND`；能力从 58/94 分组、187 个可用操作提升到 **61/93 分组、196 个可用操作**（`inspect_with_objdump`、`inspect_pcap_capture`、`inspect_pcap_client` 等现在可用）。仍按平台正确保持不可用的是 Windows 不适合的逐字段抓包、固件/信号/原生 Mach-O 等能力，以及外部可选 JEB。
- 自动化结果：离线 **24 项中 18 项通过、0 失败、6 项需显式启用的真实集成测试跳过**（含控制面板 API、Client 懒工厂注册、双语字典与偏好存储约定，以及四类新安装器的固定摘要/平台声明/IDA 配置注入/共享套件原子移除/缺 Python 依赖保护）；设置 `REA_DEPLOY_LIVE_TESTS=1` 后 6 项真实集成测试全部通过（约 110 秒）。设置该开关的测试会访问网络并在隔离临时目录下载，不默认运行。
- DSH 实机装载：通过 `plugin_manager install_bundle` 安装到正在运行的 DSH 0.3.0-rc.4；`rea_deploy_install` Host 工具在 DSH 内成功调用；MCP 行经热重载后 `mcp__rea__*` 恢复注册（`binary_session` 实测成功，`server_identity.package.root_path` 指向本插件受管目录 `…\dsh-rea-deploy\runtimes\7.2.0`，协议协商为 2026-07-28，288 个工具）。随后按用户要求卸载 `dsh-rea-powerpack` 并回退其全部配置/安装痕迹；本插件现在不依赖任何旧插件文件。
- 控制面板实机（DSH Desktop Windows，中文/深色主题，经 CUA 截图逐项确认）：左侧栏出现「REA 部署」并打开完整面板；运行时、Node/npm、SRI、addon 摘要正确；面板可滚动到全部 25 项引擎卡片；缺失的 JADX 显示安装/导入控件，不适用工具无安装控件；点击 JADX「安装」后真实变为「可用 0.8.0 / SHA-256 已校验」并显示本插件 engines 目录，再点击「移除托管 / 取消登记」恢复为缺少；点击「运行能力体检」显示处理中状态并在约 20 秒后刷新为最新结果（REA 7.2.0、288 个 tools/list 工具、doctor 仅 Ghidra 可用，与回退后的全新状态一致）。
- 1.2.0 官方技能接入：CLI 真实安装后，DSH 在本会话自动发现并加载 `reverse-engineer-anything`；真实 Host 工具 `mcp__rea__binary_session` 返回上述 `rea 7.2.0` 身份、受管运行时路径、协议 `2026-07-28`、288 工具与技能预期修订 `64`。这与单元测试里仅模拟官方模块的返回不同，是正在运行的 DSH 会话与真实 MCP 进程之间的端到端证据。升级到 1.2.0 后再次通过官方安装器重载、调用第七个 Host 工具 `rea_deploy_install_skill`、查验 `official` 状态并再次调用 MCP，结果见 1.2.0 实测节。本段测试计数是 1.2.0 阶段的历史记录，不代表 1.2.1 界面的校验结论。

**边界**：未在 Linux/macOS 实机验证（相关目录、包名按通用逻辑实现，Windows 是本轮完整实测平台）；Ghidra、Rizin、IDA Pro 本体等自备/商业工具不提供自动下载；`frida-tools`/`mitmproxy` 的 pip 安装分支未做从零联网安装的真实测试（只在旧环境已安装实例上验证了用户脚本目录探测）；未对真实 APK/DEX 做反编译产物正确性回归（那属于 REA/引擎本身的验证）。Windows 下的 objdump 与 Wireshark 套件目前只冻结了 win32-x64 资产，其他平台可继续用自动探测/导入。`doctor` 的 `reaHealthy=false` 可能仍因可选 provider/配置漂移出现，应结合逐项 `providers` 与 `coreRuntimeOk` 查看，不等同于上述四项安装失败。

**控制面板视觉验证边界**：`docs/screenshots/` 中总览图来自 1.2.3 真实 DSH Desktop 深色主题；引擎/体检两张派生自 1.2.1 的真实画面。三张均经二次处理：只裁出主面板、不含左侧栏/工作区/账号/桌面宠物，私人路径以通用占位替换，健康图的注入环境变量区已裁掉。它们覆盖运行时、DSH 接入、引擎概览、能力体检；并非每次发版都重新制图。1.1.0 阶段的 JADX 安装/移除等交互验证保留为历史记录。未在 Linux/macOS 宿主实机复测，不把 Windows 的界面与计数外推到其他平台；`screenshots.json` 仅引用上述脱敏文件。

![脱敏后的控制面板：DSH 能力接入与引擎矩阵（可用 16、缺少 0）](docs/screenshots/engine-installed-via-panel.webp)

![脱敏后的能力体检结果：只保留 doctor 与 MCP 握手统计，不含环境变量路径](docs/screenshots/capability-health.webp)

## 安装到 DSH 时的已知环境问题

- **不要同时启用两个 `serverName: rea` 的 MCP 行**：本插件与 `dsh-rea-powerpack` 都占用 `rea` 命名空间。切换前先禁用旧 bundle，再启用本插件；工具名保持不变（`mcp__rea__*`）。
- **pnpm `ERR_PNPM_IGNORED_BUILDS`**：若 profile 的 `pnpm-workspace.yaml` 中 `allowBuilds` 保存了类似 `frida@17.31.1: set this to true or false` 的占位文本，任何 `install_bundle` 都会因既有可选依赖 `frida` 的构建脚本未决而失败（不是本插件有依赖或安装脚本）。由用户在「允许构建 / 禁止构建」之间作出明确选择并修正该策略后，再重试安装；如选择允许，`plugin_manager install_bundle` 的 `approvedBuilds` 只应在用户明确同意后传入。

## 许可

本插件代码 MIT。REA 为 MIT；Hopper、IDA、JEB 等为商业软件，需自行合法取得许可。各引擎许可证见对应上游。

## 参与贡献

问题与功能建议请提交到 [GitHub Issues](https://github.com/SangonomiyaSomi/dsh-rea-deploy/issues)。提交前请先运行 `npm test`；涉及真实下载的集成测试通过 `REA_DEPLOY_LIVE_TESTS=1 npm run test:live` 显式启用。
