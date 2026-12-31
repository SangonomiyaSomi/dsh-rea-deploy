# dsh-rea-deploy

[![npm](https://img.shields.io/npm/v/dsh-rea-deploy.svg)](https://www.npmjs.com/package/dsh-rea-deploy)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

- 为 DeepSeek Harness 提供可视化的可靠部署、启动和维护 [REA](https://github.com/morluto/rea) 的插件。
- REA 固定使用 npm 最新发布 **7.2.0**，自带独立受管运行时、完整性校验、引擎/外部工具矩阵、能力体检与维护入口。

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

![REA 部署控制面板实机截图：运行时概览与 DSH 能力接入](assest/screenshots/control-panel-overview.webp)

## 快速开始

要求：DeepSeek Harness `>=0.3.0-rc.1`、可被独立调用的 Node（REA 7.2.0 要求 `^22.23.4 || ^24.22.1 || >=26.12.1`，本机实测 v26.15.1）与随 Node 安装的 npm；首次部署需要访问 npm registry，解包后约 210 MB。

1. 从 [npm](https://www.npmjs.com/package/dsh-rea-deploy) 安装 `dsh-rea-deploy@1.2.5`，或在 DSH 中用 `plugin_manager` 的 `install_bundle` 指定同一版本；也可以在「插件 → 添加插件 → 本地目录」选择仓库目录进行开发调试。
2. 重启 DSH 或让新配置生效。首次 MCP 启动会自动下载并校验 REA，再幂等安装官方技能；也可先通过 npm 上的 CLI 手动部署（运行时和官方技能一起完成）：

```powershell
npx --yes dsh-rea-deploy@1.2.5 install 7.2.0 --json
npx --yes dsh-rea-deploy@1.2.5 status
npx --yes dsh-rea-deploy@1.2.5 health --json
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

## 测试与验证

```powershell
npm test                     # 纯单元/离线测试，不下载大文件
$env:REA_DEPLOY_LIVE_TESTS='1'; npm run test:live
```

**边界**：未在 Linux/macOS 实机验证（相关目录、包名按通用逻辑实现，Windows 是本轮完整实测平台）；Ghidra、Rizin、IDA Pro 本体等自备/商业工具不提供自动下载；`frida-tools`/`mitmproxy` 的 pip 安装分支未做从零联网安装的真实测试（只在旧环境已安装实例上验证了用户脚本目录探测）；未对真实 APK/DEX 做反编译产物正确性回归（那属于 REA/引擎本身的验证）。Windows 下的 objdump 与 Wireshark 套件目前只冻结了 win32-x64 资产，其他平台可继续用自动探测/导入。`doctor` 的 `reaHealthy=false` 可能仍因可选 provider/配置漂移出现，应结合逐项 `providers` 与 `coreRuntimeOk` 查看，不等同于上述四项安装失败。

![控制面板：DSH 能力接入与引擎矩阵（可用 16、缺少 0）](assests/screenshots/engine-installed-via-panel.webp)

![能力体检结果：只保留 doctor 与 MCP 握手统计，不含环境变量路径](assests/screenshots/capability-health.webp)

## 安装到 DSH 时的已知环境问题

- **不要同时启用两个 `serverName: rea` 的 MCP 行**：本插件与 `dsh-rea-powerpack` 都占用 `rea` 命名空间。切换前先禁用旧 bundle，再启用本插件；工具名保持不变（`mcp__rea__*`）。
- **pnpm `ERR_PNPM_IGNORED_BUILDS`**：若 profile 的 `pnpm-workspace.yaml` 中 `allowBuilds` 保存了类似 `frida@17.31.1: set this to true or false` 的占位文本，任何 `install_bundle` 都会因既有可选依赖 `frida` 的构建脚本未决而失败（不是本插件有依赖或安装脚本）。由用户在「允许构建 / 禁止构建」之间作出明确选择并修正该策略后，再重试安装；如选择允许，`plugin_manager install_bundle` 的 `approvedBuilds` 只应在用户明确同意后传入。

## 许可

本插件代码 MIT。REA 为 MIT；Hopper、IDA、JEB 等为商业软件，需自行合法取得许可。各引擎许可证见对应上游。

## 参与贡献

问题与功能建议请提交到 [GitHub Issues](https://github.com/SangonomiyaSomi/dsh-rea-deploy/issues)。提交前请先运行 `npm test`；涉及真实下载的集成测试通过 `REA_DEPLOY_LIVE_TESTS=1 npm run test:live` 显式启用。