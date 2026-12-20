# dsh-rea-deploy

[![npm](https://img.shields.io/npm/v/dsh-rea-deploy.svg)](https://www.npmjs.com/package/dsh-rea-deploy)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

为 DeepSeek Harness 可靠部署、启动和维护 [REA](https://github.com/morluto/rea) 的自研插件。REA 固定使用 npm 最新发布 **7.2.0**，自带独立受管运行时、完整性校验、引擎/外部工具矩阵、能力体检与维护入口。插件当前版本 **1.1.0**，补齐了 objdump、TShark/capinfos、Python 工具与 IDA 接入的一键部署。

> 本插件只负责运行时与工具链的部署和检测，不代替 REA，也不内置或重新分发任何第三方逆向工具。

## 功能

- **部署 REA 7.2.0**：`rea_deploy_install` 或 CLI `install` 使用 `npm pack rea-agents@<version> --ignore-scripts` 下载官方自包含发布包；校验 npm registry 的 `sha512` SRI，解包后校验 `dist` 关键文件、`package.json`、Windows `rea-windows-x64.node` 清单与 addon SHA-256，再原子发布到独立数据目录并激活。
- **自动启动**：`cordis.patch.yml` 向 DSH 注册 `dsh-rea-deploy-mcp`（`@deepseek-ai/dsh-mcp-client`，stdio，`serverName: rea`）。MCP 启动器 `lib/rea-mcp.mjs` 首次启动时自动部署、从独立 `node.exe` 启动 `rea.mjs mcp`，之后复用已校验运行时；默认 `toolCallTimeoutMs` 与 `startupTimeoutMs` 都是 900000 ms，覆盖 Ghidra 默认 330 秒启动预算。
- **检测运行时**：区分系统 Node、npm-cli、受管运行时、当前激活版本、各版本健康状态；不把 DSH 的 Electron 可执行文件误当独立 Node，只在必要时回退到 Electron-as-Node（需其内嵌 Node 满足 REA engines）。
- **引擎/外部工具矩阵**：每项都声明适用系统、用途、是否必需、环境变量、安装方式与上游文档。不适用当前系统的条目显示为 `unsupported_platform`，安装、导入、导出环境都会被拒绝。
- **自动安装、导入已有安装、移除**：见下表。可自动安装的解码、反编译和网络取证工具均已实现受管安装；下载强制固定 SHA-256（无发布摘要的 Google latest 归档记录实际 SHA-256 并要求实测版本通过）；所有安装完成后重新探测真实可执行文件，绝不只凭退出码标绿。
- **能力体检**：组合七项工具真实探测、将注入的环境和 REA 自带只读 `doctor`，并通过真实 MCP stdio 握手读取 `tools/list`（当前 288 个工具）和 `binary_session` 能力分组/操作可用性。
- **维护**：导入非标准目录安装、幂等重装/修复、切换已验证 REA 版本、移除本插件托管文件或取消登记、查看数据目录与工具来源。修改引擎登记后，正在运行的 REA MCP 需要重启/重新加载才能继承新环境。
- **可视化控制面板**：Client 半注册到 DSH Web 的 `main`、`plugins.bundle.config` 与 `plugins.row.config`。点击左侧「REA 部署」入口，或在「插件」中点击 **REA 部署** 组件/行的名称，即可进入完整控制面板：运行时状态与校验摘要、版本部署/修复/切换、全部引擎与外部工具的用途/适用系统/版本/路径/原因、每个可用工具的安装/移除按钮、每个缺失工具的安装按钮与已有安装导入框、能力体检按钮与最近结果、将注入 REA 的环境变量。宽表格改为响应式卡片，深浅主题只使用 DSH 主题 token。
- **侧栏固定开关**：控制面板顶部「固定在左侧栏」开关即时注册/撤销 `sidebar.panellist` 入口，并持久化到浏览器 `localStorage`（键 `dsh-rea-deploy.sidebar-pinned.v1`，默认固定）。关闭后入口从左侧栏移除，但主面板仍注册，仍可从插件页的组件详情打开控制面板并重新打开开关。全部面板操作通过 `/rea-deploy-api/status` 与 `/rea-deploy-api/action`（`auth: required`、同源、JSON、请求体 64 KiB 上限、`Cache-Control: no-store`）调用与六个 Host 工具相同的一套 `lib/operations.mjs` 核心，不在 Client 重复业务逻辑。

![控制面板实机截图：运行时概览与侧栏固定开关](docs/screenshots/control-panel-overview.webp)

## 快速开始

要求：DeepSeek Harness `^0.3.0-rc.4`（实测 `0.3.0-rc.4`）、可被独立调用的 Node（REA 7.2.0 要求 `^22.23.4 || ^24.22.1 || >=26.12.1`，本机实测 v26.15.1）与随 Node 安装的 npm；首次部署需要访问 npm registry，解包后约 210 MB。

1. 从 [npm](https://www.npmjs.com/package/dsh-rea-deploy) 安装包 `dsh-rea-deploy`，或下载 [v1.1.0 Release](https://github.com/SangonomiyaSomi/dsh-rea-deploy/releases/tag/v1.1.0) 后安装；本地源码可在 DSH 的 **插件 → 添加插件 → 本地目录** 中选择仓库目录。
2. 重启 DSH 或让新配置生效。首次 MCP 启动会自动下载并校验 REA；也可先手动部署：

```powershell
npx --yes dsh-rea-deploy@1.1.0 install 7.2.0 --json
npx --yes dsh-rea-deploy@1.1.0 status
npx --yes dsh-rea-deploy@1.1.0 health --json
```

3. 在 DSH 中直接使用 `mcp__rea__*`；另可使用本插件的六个管理工具：

| 工具 | 作用 |
|---|---|
| `rea_deploy_status` | 只读：受管运行时/激活版本/Node/npm/全部引擎矩阵/将注入的环境变量 |
| `rea_deploy_install` | 安装、修复或激活 REA（默认 7.2.0，也用于回退到已安装旧版本） |
| `rea_deploy_install_engine` | 安装受支持的引擎/外部工具到本插件数据目录并验证 |
| `rea_deploy_import_engine` | 探测并登记已有安装（不复制、不移动、不改系统） |
| `rea_deploy_remove_engine` | 移除本插件托管文件或取消登记；不动外部/系统/旧插件文件 |
| `rea_deploy_health` | 能力体检：工具矩阵 + REA `doctor` + MCP 握手/能力探针；可带 `provider` |

CLI 对应命令：`status`、`install [VERSION]`、`engines [list|install|import|remove]`、`health [--provider ID]`、`mcp`、`version`；除 `version/mcp/help` 外可加 `--json`。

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

**边界**：未在 Linux/macOS 实机验证（相关目录、包名按通用逻辑实现，Windows 是本轮完整实测平台）；Ghidra、Rizin、IDA Pro 本体等自备/商业工具不提供自动下载；`frida-tools`/`mitmproxy` 的 pip 安装分支未做从零联网安装的真实测试（只在旧环境已安装实例上验证了用户脚本目录探测）；未对真实 APK/DEX 做反编译产物正确性回归（那属于 REA/引擎本身的验证）。Windows 下的 objdump 与 Wireshark 套件目前只冻结了 win32-x64 资产，其他平台可继续用自动探测/导入。`doctor` 的 `reaHealthy=false` 可能仍因可选 provider/配置漂移出现，应结合逐项 `providers` 与 `coreRuntimeOk` 查看，不等同于上述四项安装失败。

**控制面板视觉验证边界**：已在真实 DSH Desktop 窗口确认主面板、侧栏入口、滚动、引擎安装/移除与体检交互。侧栏开关的默认「开」与入口显示已实机确认；关闭/重新固定分支由 Client 注册单元测试与持久化逻辑覆盖，但视觉核验期间用户接管了桌面，未继续在用户窗口内点击该开关。插件详情页的 `plugins.bundle.config` / `plugins.row.config` 注入由注册单元测试验证，视觉核验同样受此限制。如需自行检查：关闭开关应立即隐藏左侧入口，重新打开后入口恢复；从「插件 → 已安装 → REA 部署」进入详情页应看到同一控制面板。

![引擎矩阵与真实安装结果](docs/screenshots/engine-installed-via-panel.webp)

![控制面板中的能力体检结果](docs/screenshots/capability-health.webp)

## 安装到 DSH 时的已知环境问题

- **不要同时启用两个 `serverName: rea` 的 MCP 行**：本插件与 `dsh-rea-powerpack` 都占用 `rea` 命名空间。切换前先禁用旧 bundle，再启用本插件；工具名保持不变（`mcp__rea__*`）。
- **pnpm `ERR_PNPM_IGNORED_BUILDS`**：若 profile 的 `pnpm-workspace.yaml` 中 `allowBuilds` 保存了类似 `frida@17.31.1: set this to true or false` 的占位文本，任何 `install_bundle` 都会因既有可选依赖 `frida` 的构建脚本未决而失败（不是本插件有依赖或安装脚本）。由用户在「允许构建 / 禁止构建」之间作出明确选择并修正该策略后，再重试安装；如选择允许，`plugin_manager install_bundle` 的 `approvedBuilds` 只应在用户明确同意后传入。

## 许可

本插件代码 MIT。REA 为 MIT；Hopper、IDA、JEB 等为商业软件，需自行合法取得许可。各引擎许可证见对应上游。

## 参与贡献

问题与功能建议请提交到 [GitHub Issues](https://github.com/SangonomiyaSomi/dsh-rea-deploy/issues)。提交前请先运行 `npm test`；涉及真实下载的集成测试通过 `REA_DEPLOY_LIVE_TESTS=1 npm run test:live` 显式启用。
