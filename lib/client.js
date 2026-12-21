/**
 * dsh-rea-deploy — Client half.
 *
 * Registers one standalone control panel in the `main` slot under `dsh-rea-deploy`,
 * a compact action bar on the native plugin detail page, and an optional sidebar
 * entry under `sidebar.panellist` controlled by the persisted pin preference.
 *
 * The native detail contribution is intentionally only a few buttons, not the
 * deployment UI: its "included components" section remains close to the top.
 * It never contributes to `plugins.row.config`. The panel talks to this plugin's own Host routes under
 * /rea-deploy-api; it never imports Harness Client packages or writes to DOM
 * outside its React tree.
 */
window.__ModuleLoader__.load({
  id: 'dsh-rea-deploy',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback, useRef, useReducer } = React;

    const NS = 'dsh-rea-deploy';
    const PANEL_ID = 'dsh-rea-deploy';
    const PIN_KEY = 'dsh-rea-deploy.sidebar-pinned.v1';
    const REFRESH_MS = 20000;

    const ZH = {
      title: 'REA 部署',
      subtitle: '部署、启动并体检 REA 7.2.0：运行时、分析引擎与外部工具统一管理',
      refresh: '刷新',
      loading: '正在读取部署状态…',
      loadFailedTitle: '无法读取状态',
      retry: '重试',
      pinLabel: '固定在左侧栏',
      pinOn: '入口已固定在左侧栏，可直接打开控制面板。',
      pinOff: '入口当前未固定；打开此开关即可在左侧栏直接进入。',
      openPanel: '打开部署面板',
      quickTitle: 'REA 部署快捷操作',
      quickHint: '运行时、官方技能、引擎与体检详情在独立控制面板中查看。',
      quickDeploy: '部署 / 修复 REA',
      quickHealth: '运行能力体检',
      quickDone: '操作完成',
      quickFailed: '操作失败',
      overview: '概览',
      runtimeTitle: 'REA 运行时',
      officialTitle: 'DSH 能力接入',
      officialOk: '官方技能已接入',
      officialNeedsRepair: '官方技能需修复',
      officialMissing: '官方技能未安装',
      officialUnavailable: '等待 REA 运行时',
      officialReadyDesc: 'REA 官方 reverse-engineer-anything 技能已安装，受管文件与当前运行时完全一致；DSH 可以按自身节奏发现它。',
      officialRepairDesc: '发现官方技能副本，但它与当前运行时不一致或缺少文件。点击下方按钮由官方安装器自动备份并修复。',
      officialMissingDesc: '尚未把 REA 官方工作流与参考文档安装到 DSH 的技能发现目录。部署 REA 时会自动安装，也可以现在点击按钮补齐。',
      officialUnavailableDesc: '还没有可用的 REA 运行时，无法读取它自带的官方技能安装器。请先部署或修复 REA 运行时。',
      skillRevision: '技能清单版本',
      skillReaVersion: '配套 REA 运行时',
      skillToolCount: '技能标注工具数',
      skillFiles: '受管文件',
      skillDestination: 'DSH 技能目录',
      officialIssues: '检查发现',
      installSkill: '安装 / 修复官方技能',
      officialBusy: '正在安装并回读官方技能…',
      officialComplete: '官方技能已完整',
      officialNote: 'REA MCP 桥由本插件 bundle 内置声明并随 DSH 加载；官方技能提供工作流、参考文档和工具地图，两者缺一不可。这里调用当前运行时自带的官方安装器，不下载第二份技能包；新技能通常在下一次会话发现，已运行会话需要重新加载 DSH。',
      filesUnit: '个',
      enginesTitle: '引擎与外部工具',
      healthTitle: '能力体检',
      envTitle: '注入 REA 子进程的环境变量',
      ready: 'REA 已就绪',
      notReady: 'REA 未就绪',
      activeVersion: '激活版本',
      desiredVersion: '期望版本',
      dataDir: '数据目录',
      activatedAt: '激活时间',
      node: 'Node.js',
      npm: 'npm',
      autoInstall: '首次启动自动部署',
      on: '开',
      off: '关',
      integrity: '发布包完整性 (SRI)',
      addon: 'Windows 原生插件',
      addonVersion: '包版本',
      sha256: 'SHA-256',
      path: '路径',
      source: '来源',
      envVar: '环境变量',
      applicable: '适用系统',
      usage: '用途',
      version: '版本',
      pinnedVersion: '目录固定版本',
      actualVersion: '实测版本',
      installRea: '部署 / 修复 / 切换 REA',
      installBusy: '正在处理…',
      versionPlaceholder: '精确版本号，例如 7.2.0',
      installReaHint: '默认安装并激活目录固定的 7.2.0；输入已安装的旧版本号可回退激活。修改引擎或切换版本后，请重新加载 MCP 行或重启 DSH，正在运行的 REA 才会继承新环境。',
      installedVersions: '已安装的 REA 版本',
      noRuntime: '尚未部署 REA 运行时。点击上方按钮手动部署，或让 MCP 首次启动时自动部署。',
      activate: '激活此版本',
      active: '当前激活',
      broken: '损坏',
      valid: '完整',
      install: '安装',
      importing: '正在验证…',
      importingLabel: '验证中…',
      importBtn: '导入已有安装',
      importPlaceholder: '已有安装的绝对路径',
      removeBtn: '移除托管 / 取消登记',
      hint: '说明',
      officialLinks: '官方下载 / 文档',
      digestVerified: 'SHA-256 已校验',
      status_ok: '可用',
      status_missing: '缺少',
      status_misconfigured: '异常',
      status_unsupported_platform: '不适用',
      status_optional_external: '外部服务',
      installable: '本插件可自动安装',
      manualOnly: '需自备后导入',
      notApplicable: '不属于当前系统的适用工具',
      countsReady: '可用',
      countsMissing: '缺少',
      countsMisconfigured: '异常',
      countsUnsupported: '不适用',
      countsOptional: '外部服务',
      engineNote: '只有真实探测通过的工具才计为可用并注入环境变量。不适用当前系统的工具不会安装、不会探测、也不会注入。',
      envEmpty: '当前没有额外注入的环境变量。',
      envNote: '这些变量只进入本插件启动的 REA 子进程，不写入注册表或系统环境变量。来源 registry 表示本插件自行登记；PATH/auto 表示自动探测到的外部安装。',
      runHealth: '运行能力体检',
      healthBusy: '正在体检，可能需要约 20 秒…',
      healthProviderPlaceholder: '可选：只检查一个 provider，例如 ghidra、ida、jadx',
      healthNotRun: '尚未运行能力体检。点击按钮将实测工具矩阵、调用 REA 只读 doctor，并通过 stdio 握手读取 tools/list 与 binary_session。',
      healthGeneratedAt: '体检时间',
      doctorTitle: 'REA doctor',
      doctorCore: '核心运行时',
      doctorNormal: '正常',
      doctorAbnormal: '异常',
      providers: 'Providers',
      providerOk: '可用',
      providerNo: '不可用',
      unavailable: '不可用',
      details: '详细信息',
      doctorChecks: '查看 REA doctor 全部检查项',
      mcpTitle: 'MCP 握手与能力',
      mcpServer: '服务器',
      mcpProtocol: '协议版本',
      mcpTools: 'tools/list 工具数',
      mcpProviders: '能力提供者',
      mcpGroups: '工具组（可用 / 总数）',
      mcpOps: '可用操作数',
      mcpUnavailableReasons: '暂不可用原因',
      mcpProviderDetail: '各 Provider 分组可用性',
      mcpNotRun: 'MCP 探针未运行',
      successTitle: '操作完成',
      failedTitle: '操作失败',
      networkFailed: '无法连接控制面板后端。请确认 dsh-rea-deploy Host 插件已加载并重新加载页面。',
      logs: '查看过程日志',
      engineActions: '操作',
      bytes: '字节',
      noAddon: '非 Windows 平台或未提供原生插件信息',
    };

    const EN = {
      title: 'REA deploy',
      subtitle: 'Deploy, launch, and diagnose REA 7.2.0: runtime, analysis engines, and external tools in one place',
      refresh: 'Refresh',
      loading: 'Reading deployment status…',
      loadFailedTitle: 'Could not read status',
      retry: 'Retry',
      pinLabel: 'Pin to left sidebar',
      pinOn: 'The entry is pinned to the left sidebar and opens this panel directly.',
      pinOff: 'The entry is not pinned; turn this on to open it directly from the left sidebar.',
      openPanel: 'Open deployment panel',
      quickTitle: 'REA deployment shortcuts',
      quickHint: 'Runtime, official skill, engines, and diagnostics live in the separate control panel.',
      quickDeploy: 'Deploy / repair REA',
      quickHealth: 'Run health check',
      quickDone: 'Done',
      quickFailed: 'Failed',
      overview: 'Overview',
      runtimeTitle: 'REA runtime',
      officialTitle: 'DSH integration',
      officialOk: 'Official skill connected',
      officialNeedsRepair: 'Official skill needs repair',
      officialMissing: 'Official skill not installed',
      officialUnavailable: 'Waiting for REA runtime',
      officialReadyDesc: 'The official REA reverse-engineer-anything skill is installed and its managed files exactly match the active runtime. DSH can discover it on its own schedule.',
      officialRepairDesc: 'An official skill copy exists, but it differs from the active runtime or is missing files. Use the button below to let the official installer back it up and repair it.',
      officialMissingDesc: 'The official REA workflows and references are not yet in DSH’s skill discovery directory. Deploying REA installs them automatically; you can also install them now.',
      officialUnavailableDesc: 'There is no healthy REA runtime yet, so its bundled official skill installer cannot be loaded. Deploy or repair the REA runtime first.',
      skillRevision: 'Skill manifest version',
      skillReaVersion: 'Matching REA runtime',
      skillToolCount: 'Documented tools',
      skillFiles: 'Managed files',
      skillDestination: 'DSH skill directory',
      officialIssues: 'Findings',
      installSkill: 'Install / repair official skill',
      officialBusy: 'Installing and verifying official skill…',
      officialComplete: 'Official skill is complete',
      officialNote: 'The REA MCP bridge is declared by this bundle and loaded with DSH; the official skill supplies workflows, references, and the tool map. Both are required. This panel calls the active runtime’s own installer and never downloads a second skill bundle. New skills are usually discovered on the next session; an already running session needs a DSH reload.',
      filesUnit: 'files',
      enginesTitle: 'Engines and external tools',
      healthTitle: 'Capability health',
      envTitle: 'Environment injected into the REA child process',
      ready: 'REA is ready',
      notReady: 'REA is not ready',
      activeVersion: 'Active version',
      desiredVersion: 'Desired version',
      dataDir: 'Data directory',
      activatedAt: 'Activated at',
      node: 'Node.js',
      npm: 'npm',
      autoInstall: 'Auto-deploy on first launch',
      on: 'On',
      off: 'Off',
      integrity: 'Package integrity (SRI)',
      addon: 'Windows native add-on',
      addonVersion: 'Package version',
      sha256: 'SHA-256',
      path: 'Path',
      source: 'Source',
      envVar: 'Environment variable',
      applicable: 'Applicable systems',
      usage: 'Purpose',
      version: 'Version',
      pinnedVersion: 'Pinned catalog version',
      actualVersion: 'Observed version',
      installRea: 'Deploy / repair / switch REA',
      installBusy: 'Working…',
      versionPlaceholder: 'Exact version, for example 7.2.0',
      installReaHint: 'Installs and activates the pinned 7.2.0 by default; enter an already installed older version to roll back. After changing engines or the active version, reload the MCP row or restart DSH so the running REA inherits the new environment.',
      installedVersions: 'Installed REA versions',
      noRuntime: 'No REA runtime is deployed. Use the button above, or let the MCP launcher deploy it on first start.',
      activate: 'Activate this version',
      active: 'Active',
      broken: 'Broken',
      valid: 'Valid',
      install: 'Install',
      importing: 'Verifying…',
      importingLabel: 'Verifying…',
      importBtn: 'Import existing installation',
      importPlaceholder: 'Absolute path to an existing installation',
      removeBtn: 'Remove managed files / unregister',
      hint: 'Notes',
      officialLinks: 'Official download / docs',
      digestVerified: 'SHA-256 verified',
      status_ok: 'Available',
      status_missing: 'Missing',
      status_misconfigured: 'Misconfigured',
      status_unsupported_platform: 'Not applicable',
      status_optional_external: 'External service',
      installable: 'Installable by this plugin',
      manualOnly: 'Bring your own, then import',
      notApplicable: 'Not applicable on this system',
      countsReady: 'Available',
      countsMissing: 'Missing',
      countsMisconfigured: 'Misconfigured',
      countsUnsupported: 'Not applicable',
      countsOptional: 'External services',
      engineNote: 'Only tools that pass a real probe are counted as available and injected. Tools not applicable to this system are never installed, probed, or injected.',
      envEmpty: 'No extra environment variables are currently injected.',
      envNote: 'These variables are only injected into the REA child process launched by this plugin; they do not change the registry or system environment. Source registry means registered by this plugin; PATH/auto means an auto-detected external installation.',
      runHealth: 'Run capability health check',
      healthBusy: 'Checking, this can take about 20 seconds…',
      healthProviderPlaceholder: 'Optional: check one provider, for example ghidra, ida, or jadx',
      healthNotRun: 'No health check has run yet. The button probes the tool matrix, runs REA read-only doctor, and performs an stdio handshake for tools/list and binary_session.',
      healthGeneratedAt: 'Generated at',
      doctorTitle: 'REA doctor',
      doctorCore: 'Core runtime',
      doctorNormal: 'Healthy',
      doctorAbnormal: 'Unhealthy',
      providers: 'Providers',
      providerOk: 'Available',
      providerNo: 'Unavailable',
      unavailable: 'Unavailable',
      details: 'Details',
      doctorChecks: 'Show every REA doctor check',
      mcpTitle: 'MCP handshake and capabilities',
      mcpServer: 'Server',
      mcpProtocol: 'Protocol version',
      mcpTools: 'tools/list tool count',
      mcpProviders: 'Capability providers',
      mcpGroups: 'Tool groups (available / total)',
      mcpOps: 'Available operations',
      mcpUnavailableReasons: 'Currently unavailable because',
      mcpProviderDetail: 'Availability by provider',
      mcpNotRun: 'The MCP probe did not run',
      successTitle: 'Operation complete',
      failedTitle: 'Operation failed',
      networkFailed: 'Could not reach the control-panel backend. Confirm the dsh-rea-deploy Host plugin is loaded and reload the page.',
      logs: 'Show progress log',
      engineActions: 'Actions',
      bytes: 'bytes',
      noAddon: 'Not on Windows or no native add-on information is available',
    };

    const CSS = `
.dshrea-root{box-sizing:border-box;width:100%;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:13.5px;line-height:1.55}
.dshrea-root *,.dshrea-root *::before,.dshrea-root *::after{box-sizing:border-box}
.dshrea-page{width:100%;height:100%;max-height:100%;overflow-y:auto;overscroll-behavior:contain;padding:32px 28px 64px}
.dshrea-page-inner{max-width:1120px;margin:0 auto}
.dshrea-embedded{width:100%;max-width:none;padding:0 0 16px}
.dshrea-header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:18px}
.dshrea-heading{min-width:0;flex:1 1 320px}
.dshrea-title{margin:0;font-size:24px;line-height:1.25;font-weight:650;letter-spacing:.01em}
.dshrea-subtitle{margin:6px 0 0;color:var(--dsw-alias-label-secondary);font-size:13px;max-width:760px}
.dshrea-headerActions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dshrea-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:32px;padding:5px 12px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;font-weight:550;line-height:1.3;cursor:pointer;white-space:nowrap;transition:background .12s ease,border-color .12s ease}
.dshrea-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-brand-primary)}
.dshrea-btn:focus-visible,.dshrea-input:focus-visible,.dshrea-switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.dshrea-btn:disabled{opacity:.55;cursor:default}
.dshrea-btn-primary{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
.dshrea-btn-danger{color:var(--dsw-alias-state-error-primary)}
.dshrea-btn-small{min-height:28px;padding:3px 9px;font-size:12px}
.dshrea-icon{width:15px;height:15px;flex:none;display:inline-block}
.dshrea-spin{display:inline-flex;animation:dshrea-spin .85s linear infinite}
@keyframes dshrea-spin{to{transform:rotate(360deg)}}
.dshrea-card{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:14px;padding:16px 18px;margin:0 0 14px;min-width:0}
.dshrea-card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:12px}
.dshrea-section-title{margin:0;font-size:15px;font-weight:650;line-height:1.4}
.dshrea-muted{color:var(--dsw-alias-label-secondary)}
.dshrea-mono{font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;font-size:12px;overflow-wrap:anywhere;word-break:break-word}
.dshrea-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,250px),1fr));gap:10px 16px;margin:0}
.dshrea-field{min-width:0;padding:9px 11px;border-radius:10px;background:var(--dsw-alias-bg-layer-2)}
.dshrea-field dt{margin:0 0 2px;color:var(--dsw-alias-label-secondary);font-size:11.5px;font-weight:500;letter-spacing:.02em}
.dshrea-field dd{margin:0;min-width:0;overflow-wrap:anywhere}
.dshrea-wide{grid-column:1/-1}
.dshrea-banner{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 12px;border-radius:10px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);margin-bottom:12px;font-weight:550}
.dshrea-banner[data-tone="ok"]{color:var(--dsw-alias-state-success-primary)}
.dshrea-banner[data-tone="warn"]{color:var(--dsw-alias-state-warn-primary)}
.dshrea-banner[data-tone="bad"]{color:var(--dsw-alias-state-error-primary)}
.dshrea-banner .dshrea-banner-detail{color:var(--dsw-alias-label-primary);font-weight:400;min-width:0;overflow-wrap:anywhere}
.dshrea-chip{display:inline-flex;align-items:center;gap:4px;padding:1px 8px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);font-size:11.5px;font-weight:550;line-height:1.65;white-space:nowrap}
.dshrea-chip[data-tone="ok"]{color:var(--dsw-alias-state-success-primary)}
.dshrea-chip[data-tone="warn"]{color:var(--dsw-alias-state-warn-primary)}
.dshrea-chip[data-tone="bad"]{color:var(--dsw-alias-state-error-primary)}
.dshrea-chip[data-tone="idle"]{color:var(--dsw-alias-state-idle-primary)}
.dshrea-chips{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.dshrea-pin{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 16px;border:1px solid var(--dsw-alias-border-l1);border-radius:14px;background:var(--dsw-alias-bg-layer-1);margin-bottom:14px}
.dshrea-pin-copy{min-width:0}
.dshrea-pin-label{font-weight:600;font-size:13.5px}
.dshrea-pin-help{color:var(--dsw-alias-label-secondary);font-size:12px;margin-top:2px}
.dshrea-switch{position:relative;flex:none;width:42px;height:24px;padding:0;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);cursor:pointer;transition:background .14s ease,border-color .14s ease}
.dshrea-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
.dshrea-switch:disabled{opacity:.55;cursor:default}
.dshrea-switch-thumb{position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:var(--dsw-alias-label-secondary);transition:transform .14s ease,background .14s ease}
.dshrea-switch[aria-checked="true"] .dshrea-switch-thumb{transform:translateX(18px);background:var(--dsw-alias-bg-layer-1)}
.dshrea-quick{display:flex;align-items:center;justify-content:space-between;gap:10px 18px;flex-wrap:wrap;padding:12px 16px;border:1px solid var(--dsw-alias-border-l1);border-radius:14px;background:var(--dsw-alias-bg-layer-1)}
.dshrea-quick-main{min-width:0;flex:1 1 240px}
.dshrea-quick-title{font-weight:650;font-size:13.5px}
.dshrea-quick-hint{color:var(--dsw-alias-label-secondary);font-size:12px;margin-top:2px}
.dshrea-quick-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dshrea-pin-inline{display:inline-flex;align-items:center;gap:8px;margin-left:2px;color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:550;white-space:nowrap}
.dshrea-quick-notice{display:flex;align-items:flex-start;gap:6px;flex-basis:100%;min-width:0;font-size:12px;overflow-wrap:anywhere}
.dshrea-quick-notice[data-kind="success"]{color:var(--dsw-alias-state-success-primary)}
.dshrea-quick-notice[data-kind="error"]{color:var(--dsw-alias-state-error-primary)}
.dshrea-subheading{font-weight:600;font-size:13.5px}
.dshrea-install-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:12px}
.dshrea-input{flex:1 1 260px;min-width:0;min-height:32px;padding:5px 10px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px}
.dshrea-input::placeholder{color:var(--dsw-alias-label-secondary);opacity:.8}
.dshrea-input-small{flex:1 1 220px;min-height:29px;padding:3px 8px;font-size:12px}
.dshrea-hint{margin:10px 0 0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.55}
.dshrea-doc-link{align-self:flex-start;width:fit-content;color:var(--dsw-alias-brand-primary);font-size:12.5px;font-weight:550;line-height:1.5;text-decoration:none}
.dshrea-doc-link:hover{text-decoration:underline}
.dshrea-doc-link:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;border-radius:4px}
.dshrea-notice{padding:11px 14px;border-radius:12px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);margin-bottom:14px;overflow-wrap:anywhere}
.dshrea-notice[data-kind="success"] .dshrea-notice-title{color:var(--dsw-alias-state-success-primary)}
.dshrea-notice[data-kind="error"] .dshrea-notice-title{color:var(--dsw-alias-state-error-primary)}
.dshrea-notice-title{font-weight:650;margin-bottom:2px;display:flex;gap:6px;align-items:center}
.dshrea-notice pre{margin:8px 0 0;padding:9px 10px;border-radius:9px;background:var(--dsw-alias-bg-layer-2);white-space:pre-wrap;overflow-wrap:anywhere;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11.5px;line-height:1.5;max-height:220px;overflow:auto}
.dshrea-notice details{margin-top:6px}
.dshrea-notice summary,.dshrea-health-details summary{cursor:pointer;color:var(--dsw-alias-label-secondary);font-size:12px}
.dshrea-versions{display:flex;flex-direction:column;gap:6px;margin-top:10px}
.dshrea-version-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:7px 9px;border-radius:9px;background:var(--dsw-alias-bg-layer-2)}
.dshrea-engine-list{display:flex;flex-direction:column;gap:10px}
.dshrea-engine{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-base);padding:12px 13px;min-width:0}
.dshrea-engine[data-status="ok"]{border-left:3px solid var(--dsw-alias-state-success-primary)}
.dshrea-engine[data-status="missing"]{border-left:3px solid var(--dsw-alias-state-warn-primary)}
.dshrea-engine[data-status="misconfigured"]{border-left:3px solid var(--dsw-alias-state-error-primary)}
.dshrea-engine[data-status="unsupported_platform"],.dshrea-engine[data-status="optional_external"]{border-left:3px solid var(--dsw-alias-state-idle-primary)}
.dshrea-engine-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:5px}
.dshrea-engine-name{font-weight:650;font-size:14px}
.dshrea-engine-id{color:var(--dsw-alias-label-secondary);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11.5px}
.dshrea-engine-usage{margin:0 0 8px;color:var(--dsw-alias-label-primary);font-size:12.5px;line-height:1.55}
.dshrea-engine-meta{display:flex;flex-direction:column;gap:3px;font-size:12px;min-width:0}
.dshrea-engine-meta-row{display:flex;gap:6px;flex-wrap:wrap;min-width:0}
.dshrea-engine-meta-key{color:var(--dsw-alias-label-secondary);flex:none;min-width:70px}
.dshrea-engine-meta-val{min-width:0;flex:1 1 220px;overflow-wrap:anywhere}
.dshrea-engine-reason{color:var(--dsw-alias-label-secondary);margin-top:5px;font-size:12px;overflow-wrap:anywhere}
.dshrea-engine-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:9px}
.dshrea-engine-actions .dshrea-btn{flex:none}
.dshrea-engine-actions .dshrea-input{flex:1 1 220px}
.dshrea-health-empty{color:var(--dsw-alias-label-secondary);font-size:12.5px;margin:0}
.dshrea-health-result{display:flex;flex-direction:column;gap:10px;margin-top:12px}
.dshrea-health-block{padding:11px 12px;border-radius:11px;background:var(--dsw-alias-bg-layer-2);min-width:0}
.dshrea-health-block h4{margin:0 0 7px;font-size:13px;font-weight:650}
.dshrea-health-list{display:flex;flex-direction:column;gap:5px;margin:0;padding:0;list-style:none}
.dshrea-health-list li{display:flex;align-items:flex-start;gap:7px;flex-wrap:wrap;font-size:12px;min-width:0}
.dshrea-health-list .dshrea-reason{color:var(--dsw-alias-label-secondary);flex:1 1 200px;min-width:0;overflow-wrap:anywhere}
.dshrea-health-details{margin-top:7px}
.dshrea-kv{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:7px;margin:0}
.dshrea-kv>div{padding:7px 9px;border-radius:8px;background:var(--dsw-alias-bg-layer-1);min-width:0}
.dshrea-kv dt{font-size:11px;color:var(--dsw-alias-label-secondary);margin:0}
.dshrea-kv dd{margin:1px 0 0;font-weight:600;font-size:12.5px;overflow-wrap:anywhere}
.dshrea-footnote{margin:12px 0 0;color:var(--dsw-alias-label-secondary);font-size:12px}
.dshrea-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
@media (max-width:640px){.dshrea-page{padding:20px 14px 48px}.dshrea-title{font-size:21px}.dshrea-card{padding:13px 12px}.dshrea-pin{padding:11px 12px}.dshrea-engine{padding:11px 10px}.dshrea-engine-meta-key{min-width:62px}}
@media (prefers-reduced-motion:reduce){.dshrea-spin{animation:none}.dshrea-btn,.dshrea-switch,.dshrea-switch-thumb{transition:none}}
`;

    function cx() {
      return Array.prototype.slice.call(arguments).filter(Boolean).join(' ');
    }

    function Icon(props) {
      const paths = {
        refresh: ['M20 11a8 8 0 1 0-2.34 5.66', 'M20 4v7h-7'],
        download: ['M12 3v12', 'm7 10 5 5 5-5', 'M5 21h14'],
        shield: ['M12 3 4.5 6v5.5c0 4.6 3.1 8.1 7.5 9.5 4.4-1.4 7.5-4.9 7.5-9.5V6L12 3Z', 'm8.5 12 2.4 2.4 4.6-4.8'],
        pin: ['M9 4h6l-1 6 3 3v2H7v-2l3-3-1-6Z', 'M12 15v5'],
        check: ['m5 12 4.5 4.5L19 7'],
        alert: ['M12 4 3.5 19h17L12 4Z', 'M12 10v4', 'M12 16.5v.2'],
        x: ['M6 6l12 12', 'M18 6 6 18'],
        activity: ['M3 12h4l2.5-7 4 14 2.5-7H21'],
      };
      const selected = paths[props.name] || paths.alert;
      return h('svg', {
        className: cx('dshrea-icon', props.className),
        viewBox: '0 0 24 24',
        width: props.size || 15,
        height: props.size || 15,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.9,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        focusable: 'false',
      }, selected.map((d, index) => h('path', { key: index, d })));
    }

    function BrandIcon(props) {
      return h('svg', {
        width: props.size || 18,
        height: props.size || 18,
        viewBox: '0 0 36 36',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        focusable: 'false',
      },
      h('path', { d: 'M18 3.6 29.9 10.55v13.9L18 32.4 6.1 24.45v-13.9Z' }),
      h('path', { d: 'M18 9.4v12.2m0 0-4.4-4.4m4.4 4.4 4.4-4.4M11.6 25.6h12.8' }));
    }

    async function requestJson(url, options) {
      let response;
      try {
        response = await fetch(url, Object.assign({ credentials: 'same-origin', cache: 'no-store' }, options || {}));
      } catch (cause) {
        const error = new Error(cause && cause.message ? cause.message : String(cause));
        error.network = true;
        throw error;
      }
      let payload;
      try {
        payload = await response.json();
      } catch {
        throw new Error('HTTP ' + response.status + ' returned a non-JSON response');
      }
      if (!payload || typeof payload !== 'object') throw new Error('HTTP ' + response.status + ' returned an empty response');
      return { response, payload };
    }

    function formatTime(value) {
      if (!value) return '—';
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
    }

    function statusTone(status) {
      if (status === 'ok') return 'ok';
      if (status === 'missing') return 'warn';
      if (status === 'misconfigured') return 'bad';
      return 'idle';
    }

    function Field(props) {
      return h('div', { className: cx('dshrea-field', props.wide && 'dshrea-wide') },
        h('dt', null, props.label),
        h('dd', { className: props.mono ? 'dshrea-mono' : undefined }, props.children));
    }

    function EngineRow(props) {
      const { engine, t, busy, run, localeTick } = props;
      const [input, setInput] = useState('');
      void localeTick;
      const tone = statusTone(engine.status);
      const installBusy = busy === 'install-engine:' + engine.id;
      const importBusy = busy === 'import-engine:' + engine.id;
      const removeBusy = busy === 'remove-engine:' + engine.id;
      const anyBusy = Boolean(busy);
      const removable = engine.ok && (engine.source === 'registry' || engine.source === 'managed' || engine.source === 'pip-user');
      const showImport = engine.applicable && engine.status !== 'optional_external' && !engine.ok;
      const showInstall = engine.applicable && !engine.ok && engine.install && engine.install.supported;
      const hint = engine.remediation || engine.install && engine.install.hint || null;
      const statusLabel = t('status_' + engine.status);
      return h('article', { className: 'dshrea-engine', 'data-status': engine.status, 'data-engine-id': engine.id },
        h('div', { className: 'dshrea-engine-head' },
          h('span', { className: 'dshrea-engine-name' }, engine.name),
          h('code', { className: 'dshrea-engine-id' }, engine.id),
          h('span', { className: 'dshrea-chip', 'data-tone': tone }, statusLabel),
          engine.ok && engine.version ? h('span', { className: 'dshrea-chip' }, engine.version) : null,
          engine.ok && engine.digestVerified ? h('span', { className: 'dshrea-chip', 'data-tone': 'ok' }, t('digestVerified')) : null,
          engine.applicable && engine.tier === 2 ? h('span', { className: 'dshrea-chip', 'data-tone': 'idle' }, 'Tier 2') : null),
        h('p', { className: 'dshrea-engine-usage' }, engine.usage),
        h('div', { className: 'dshrea-engine-meta' },
          h('div', { className: 'dshrea-engine-meta-row' },
            h('span', { className: 'dshrea-engine-meta-key' }, t('applicable')),
            h('span', { className: 'dshrea-engine-meta-val' }, engine.applicableSystems)),
          h('div', { className: 'dshrea-engine-meta-row' },
            h('span', { className: 'dshrea-engine-meta-key' }, t('envVar')),
            h('span', { className: 'dshrea-engine-meta-val dshrea-mono' }, engine.envVar || '(PATH)')),
          engine.ok ? h('div', { className: 'dshrea-engine-meta-row' },
            h('span', { className: 'dshrea-engine-meta-key' }, t('path')),
            h('span', { className: 'dshrea-engine-meta-val dshrea-mono' }, engine.path)) : null,
          engine.ok && engine.source ? h('div', { className: 'dshrea-engine-meta-row' },
            h('span', { className: 'dshrea-engine-meta-key' }, t('source')),
            h('span', { className: 'dshrea-engine-meta-val dshrea-mono' }, engine.source)) : null,
          !engine.ok && engine.reason ? h('div', { className: 'dshrea-engine-reason' }, engine.reason) : null,
          engine.pinnedVersion && engine.applicable ? h('div', { className: 'dshrea-engine-meta-row' },
            h('span', { className: 'dshrea-engine-meta-key' }, t('pinnedVersion')),
            h('span', { className: 'dshrea-engine-meta-val dshrea-mono' }, engine.pinnedVersion)) : null,
          hint && engine.applicable ? h('div', { className: 'dshrea-engine-reason' }, t('hint') + ': ' + hint) : null,
          engine.install && engine.install.notes && engine.applicable ? h('div', { className: 'dshrea-engine-reason' }, engine.install.notes) : null,
          engine.docs ? h('a', {
            className: 'dshrea-doc-link',
            href: engine.docs,
            target: '_blank',
            rel: 'noopener noreferrer',
            'aria-label': t('officialLinks') + ' — ' + engine.name,
          }, t('officialLinks') + ' ↗') : null),
        (showInstall || showImport || removable) ? h('div', { className: 'dshrea-engine-actions' },
          showInstall ? h('button', {
            type: 'button',
            className: 'dshrea-btn dshrea-btn-small dshrea-btn-primary',
            disabled: anyBusy,
            onClick: () => run('install-engine', { id: engine.id }, t('install')),
          }, installBusy ? h('span', { className: 'dshrea-spin', 'aria-hidden': true }, h(Icon, { name: 'refresh' })) : h(Icon, { name: 'download' }), installBusy ? t('importingLabel') : t('install')) : null,
          showImport ? h(React.Fragment, null,
            h('input', {
              className: 'dshrea-input dshrea-input-small',
              type: 'text',
              value: input,
              placeholder: t('importPlaceholder'),
              'aria-label': t('importPlaceholder') + ' — ' + engine.name,
              spellCheck: false,
              autoComplete: 'off',
              disabled: anyBusy,
              onChange: (event) => setInput(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Enter' && input.trim() && !anyBusy) run('import-engine', { id: engine.id, path: input.trim() }, t('importBtn'));
              },
            }),
            h('button', {
              type: 'button',
              className: 'dshrea-btn dshrea-btn-small',
              disabled: anyBusy || !input.trim(),
              onClick: () => run('import-engine', { id: engine.id, path: input.trim() }, t('importBtn')),
            }, importBusy ? t('importingLabel') : t('importBtn'))) : null,
          removable ? h('button', {
            type: 'button',
            className: 'dshrea-btn dshrea-btn-small dshrea-btn-danger',
            disabled: anyBusy,
            onClick: () => run('remove-engine', { id: engine.id }, t('removeBtn')),
          }, removeBusy ? t('importingLabel') : t('removeBtn')) : null) : null);
    }

    function providerRow(p, t) {
      return h('li', { key: p.id },
        h('span', { className: 'dshrea-chip', 'data-tone': p.available ? 'ok' : 'idle' }, p.available ? t('providerOk') : t('providerNo')),
        h('strong', null, p.id + (p.version ? ' ' + p.version : '')),
        h('span', { className: 'dshrea-reason' }, p.available ? '' : p.reason || t('providerNo')));
    }

    function HealthResult(props) {
      const { report, t } = props;
      if (!report) return null;
      const doctor = report.doctor || {};
      const mcp = report.mcp || {};
      const capability = mcp.capabilities || null;
      const availability = capability && capability.toolAvailability;
      return h('div', { className: 'dshrea-health-result' },
        h('div', { className: 'dshrea-chips' },
          h('span', { className: 'dshrea-chip' }, t('healthGeneratedAt') + ': ' + formatTime(report.generatedAt))),
        h('div', { className: 'dshrea-health-block' },
          h('h4', null, t('doctorTitle')),
          doctor.ran ? h(React.Fragment, null,
            h('div', { className: 'dshrea-chips', style: { marginBottom: '8px' } },
              h('span', { className: 'dshrea-chip', 'data-tone': doctor.coreRuntimeOk ? 'ok' : 'bad' }, t('doctorCore') + ': ' + (doctor.coreRuntimeOk ? t('doctorNormal') : t('doctorAbnormal'))),
              h('span', { className: 'dshrea-chip' }, 'exit ' + String(doctor.exitCode)),
              h('span', { className: 'dshrea-chip', 'data-tone': doctor.availableEngineCount > 0 ? 'ok' : 'idle' }, t('providers') + ': ' + String(doctor.availableEngineCount))),
            Array.isArray(doctor.providers) && doctor.providers.length > 0
              ? h('ul', { className: 'dshrea-health-list' }, doctor.providers.map((p) => providerRow(p, t)))
              : h('p', { className: 'dshrea-health-empty' }, t('mcpNotRun')),
            doctor.note ? h('p', { className: 'dshrea-hint' }, doctor.note) : null,
            Array.isArray(doctor.checks) && doctor.checks.length > 0 ? h('details', { className: 'dshrea-health-details' },
              h('summary', null, t('doctorChecks') + ' (' + doctor.checks.length + ')'),
              h('ul', { className: 'dshrea-health-list', style: { marginTop: '6px' } }, doctor.checks.map((c) => h('li', { key: c.name },
                h('span', { className: 'dshrea-chip', 'data-tone': c.ok ? 'ok' : 'idle' }, c.ok ? t('valid') : (c.classification || t('unavailable'))),
                h('strong', null, c.name),
                h('span', { className: 'dshrea-reason' }, c.detail || ''))))) : null
          ) : h('p', { className: 'dshrea-health-empty' }, doctor.reason || t('mcpNotRun'))),
        h('div', { className: 'dshrea-health-block' },
          h('h4', null, t('mcpTitle')),
          !mcp.ran ? h('p', { className: 'dshrea-health-empty' }, mcp.reason || t('mcpNotRun'))
            : mcp.ok ? h(React.Fragment, null,
              h('dl', { className: 'dshrea-kv' },
                h('div', null, h('dt', null, t('mcpServer')), h('dd', null, (mcp.server && mcp.server.name ? mcp.server.name : '?') + ' ' + (mcp.server && mcp.server.version ? mcp.server.version : ''))),
                h('div', null, h('dt', null, t('mcpProtocol')), h('dd', null, mcp.protocolVersion || '—')),
                h('div', null, h('dt', null, t('mcpTools')), h('dd', null, String(mcp.tools && mcp.tools.count != null ? mcp.tools.count : '—'))),
                h('div', null, h('dt', null, t('mcpProviders')), h('dd', null, capability && capability.ok ? capability.providers.filter((p) => p.groups.available > 0).length + ' / ' + capability.providerCount : '—'))),
              capability && capability.ok ? h('div', { style: { marginTop: '9px' } },
                h('dl', { className: 'dshrea-kv' },
                  h('div', null, h('dt', null, t('mcpGroups')), h('dd', null, availability && availability.groups ? availability.availableGroups + ' / ' + availability.groups : '—')),
                  h('div', null, h('dt', null, t('mcpOps')), h('dd', null, availability && availability.availableOperations != null ? String(availability.availableOperations) : (capability.operations ? String(capability.operations.available) : '—')))),
                availability && availability.unavailableByReason && Object.keys(availability.unavailableByReason).length > 0 ? h('div', { className: 'dshrea-chips', style: { marginTop: '8px' } },
                  h('span', { className: 'dshrea-muted' }, t('mcpUnavailableReasons') + ':'),
                  Object.keys(availability.unavailableByReason).map((reason) => h('span', { key: reason, className: 'dshrea-chip' }, reason + ' × ' + availability.unavailableByReason[reason]))) : null,
                capability.providers && capability.providers.length > 0 ? h('details', { className: 'dshrea-health-details' },
                  h('summary', null, t('mcpProviderDetail')),
                  h('ul', { className: 'dshrea-health-list', style: { marginTop: '6px' } }, capability.providers.map((p) => h('li', { key: p.id },
                    h('strong', null, p.name),
                    h('span', { className: 'dshrea-chip', 'data-tone': p.groups.available > 0 ? 'ok' : 'idle' }, p.groups.available + ' / ' + p.groups.total + ' groups'),
                    h('span', { className: 'dshrea-reason' }, p.operations.available + ' / ' + (p.operations.available + p.operations.unavailable) + ' operations'))))) : null
              ) : h('p', { className: 'dshrea-hint' }, capability && capability.reason ? capability.reason : t('mcpNotRun'))
            ) : h('p', { className: 'dshrea-health-empty' }, mcp.reason || t('mcpNotRun'))));
    }

    function makeControlPanel(ctx, store, localeTick) {
      return function ControlPanel() {
        const t = ctx.locale.bind(NS);
        const pinned = usePinned(store);
        const [status, setStatus] = useState(null);
        const [healthData, setHealthData] = useState(null);
        const [loading, setLoading] = useState(true);
        const [loadError, setLoadError] = useState(null);
        const [busy, setBusy] = useState('');
        const [notice, setNotice] = useState(null);
        const [versionInput, setVersionInput] = useState('');
        const [providerInput, setProviderInput] = useState('');
        const mounted = useRef(true);
        const busyRef = useRef('');
        void localeTick;

        const loadStatus = useCallback(async (silent) => {
          if (!silent && mounted.current) setLoading(true);
          try {
            const { payload } = await requestJson('/rea-deploy-api/status', { method: 'GET', headers: { accept: 'application/json' } });
            if (!mounted.current) return;
            if (!payload.ok) throw new Error(payload.error && payload.error.message ? payload.error.message : 'Status request failed');
            setStatus(payload);
            if (payload.lastHealth) setHealthData(payload.lastHealth);
            setLoadError(null);
          } catch (error) {
            if (mounted.current) setLoadError(error && error.message ? error.message : String(error));
          } finally {
            if (mounted.current) setLoading(false);
          }
        }, []);

        useEffect(() => {
          mounted.current = true;
          loadStatus(false);
          const timer = setInterval(() => {
            if (!busyRef.current) loadStatus(true);
          }, REFRESH_MS);
          return () => {
            mounted.current = false;
            clearInterval(timer);
          };
        }, [loadStatus]);

        const run = useCallback(async (action, payload, label) => {
          busyRef.current = action;
          setBusy(action);
          setNotice(null);
          try {
            const { payload: response } = await requestJson('/rea-deploy-api/action', {
              method: 'POST',
              headers: { 'content-type': 'application/json', accept: 'application/json' },
              body: JSON.stringify(Object.assign({ action }, payload || {})),
            });
            if (!mounted.current) return response;
            if (!response.ok) {
              setNotice({ kind: 'error', title: t('failedTitle'), label: label || '', error: response.error || { code: 'UNKNOWN', message: 'Action failed' }, logs: response.logs || [] });
              return response;
            }
            if (action === 'health') {
              setHealthData(response.result || null);
            }
            const result = response.result || {};
            setNotice({ kind: 'success', title: t('successTitle'), label: label || '', detail: result.message || '', logs: response.logs || [] });
            await loadStatus(true);
            return response;
          } catch (error) {
            if (!mounted.current) return null;
            setNotice({ kind: 'error', title: error && error.network ? t('networkFailed') : t('failedTitle'), error: { code: 'NETWORK_OR_HTTP_ERROR', message: error && error.message ? error.message : String(error) }, logs: [] });
            return null;
          } finally {
            busyRef.current = '';
            if (mounted.current) setBusy('');
          }
        }, [loadStatus]);

        function submitRuntime(event) {
          if (event && event.preventDefault) event.preventDefault();
          if (busy) return;
          const version = versionInput.trim() || (status && status.runtime && status.runtime.desiredVersion) || '7.2.0';
          run('install-runtime', { version }, t('installRea'));
        }

        function submitHealth(event) {
          if (event && event.preventDefault) event.preventDefault();
          if (busy) return;
          const provider = providerInput.trim();
          run('health', provider ? { provider } : {}, t('runHealth'));
        }

        const runtime = status && status.runtime;
        const active = runtime && runtime.active;
        const node = runtime && runtime.node;
        const addon = active && active.addon;
        const engineBundle = status && status.engines;
        const envInfo = status && status.environment;
        const officialInfo = status && status.official ? status.official : null;
        let officialLabel = null;
        let officialDescription = null;
        let officialTone = 'idle';
        if (officialInfo) {
          if (officialInfo.ready) {
            officialLabel = t('officialOk');
            officialDescription = t('officialReadyDesc');
            officialTone = 'ok';
          } else if (!officialInfo.available) {
            officialLabel = t('officialUnavailable');
            officialDescription = t('officialUnavailableDesc');
            officialTone = 'bad';
          } else if (officialInfo.installed) {
            officialLabel = t('officialNeedsRepair');
            officialDescription = t('officialRepairDesc');
            officialTone = 'warn';
          } else {
            officialLabel = t('officialMissing');
            officialDescription = t('officialMissingDesc');
            officialTone = 'warn';
          }
        }
        const officialIssues = officialInfo && Array.isArray(officialInfo.issues) ? officialInfo.issues : [];
        const officialFileSummary = officialInfo && officialInfo.available
          ? String(officialInfo.expectedFileCount) + ' ' + t('filesUnit') + (officialInfo.canonical ? ' · canonical' : '')
          : null;
        const health = healthData || (status && status.lastHealth) || null;
        const anyBusy = Boolean(busy);
        const healthy = Boolean(runtime && runtime.ready);
        const body = h('div', { className: cx('dshrea-root', 'dshrea-page-inner') },
          h('style', null, CSS),
          h('header', { className: 'dshrea-header' },
            h('div', { className: 'dshrea-heading' },
              h('h1', { className: 'dshrea-title' }, t('title')),
              h('p', { className: 'dshrea-subtitle' }, t('subtitle'))),
            h('div', { className: 'dshrea-headerActions' },
              h('button', {
                type: 'button',
                className: 'dshrea-btn dshrea-btn-small',
                disabled: anyBusy || loading,
                onClick: () => loadStatus(false),
              }, h(Icon, { name: 'refresh', className: loading ? 'dshrea-spin' : '' }), t('refresh')))),
          h('div', { className: 'dshrea-pin' },
            h('div', { className: 'dshrea-pin-copy' },
              h('div', { className: 'dshrea-pin-label' }, t('pinLabel')),
              h('div', { className: 'dshrea-pin-help' }, pinned ? t('pinOn') : t('pinOff'))),
            h('button', {
              type: 'button',
              role: 'switch',
              className: 'dshrea-switch',
              'aria-checked': pinned,
              'aria-label': t('pinLabel'),
              onClick: () => store.set(!pinned),
            }, h('span', { className: 'dshrea-switch-thumb', 'aria-hidden': true }))),
          notice ? h('div', { className: cx('dshrea-notice'), 'data-kind': notice.kind, role: notice.kind === 'error' ? 'alert' : 'status' },
            h('div', { className: 'dshrea-notice-title' },
              h(Icon, { name: notice.kind === 'error' ? 'alert' : 'check' }),
              notice.title,
              notice.label ? h('span', { className: 'dshrea-muted', style: { fontWeight: 400 } }, ' · ' + notice.label) : null),
            notice.detail ? h('div', null, notice.detail) : null,
            notice.error ? h('div', null, h('span', { className: 'dshrea-mono' }, (notice.error.code || 'ERROR') + ': ' + (notice.error.message || ''))) : null,
            notice.error && notice.error.details ? h('details', null, h('summary', null, t('details')), h('pre', null, JSON.stringify(notice.error.details, null, 2))) : null,
            notice.logs && notice.logs.length > 0 ? h('details', null,
              h('summary', null, t('logs') + ' (' + notice.logs.length + ')'),
              h('pre', null, notice.logs.join('\n'))) : null) : null,
          loading && !status ? h('section', { className: 'dshrea-card', role: 'status' }, h('div', { className: 'dshrea-banner' }, h(Icon, { name: 'refresh', className: 'dshrea-spin' }), t('loading'))) : null,
          loadError && !status ? h('section', { className: 'dshrea-card', role: 'alert' },
            h('div', { className: 'dshrea-banner', 'data-tone': 'bad' }, h(Icon, { name: 'alert' }), t('loadFailedTitle')),
            h('div', { className: 'dshrea-mono' }, loadError),
            h('div', { className: 'dshrea-install-row' }, h('button', { type: 'button', className: 'dshrea-btn', onClick: () => loadStatus(false) }, h(Icon, { name: 'refresh' }), t('retry')))) : null,
          loadError && status ? h('div', { className: 'dshrea-notice', 'data-kind': 'error', role: 'alert' }, h('div', { className: 'dshrea-notice-title' }, h(Icon, { name: 'alert' }), t('loadFailedTitle') + ' · ' + loadError)) : null,
          status && runtime ? h(React.Fragment, null,
            h('section', { className: 'dshrea-card', 'aria-labelledby': 'dshrea-runtime-title' },
              h('div', { className: 'dshrea-card-head' },
                h('h2', { id: 'dshrea-runtime-title', className: 'dshrea-section-title' }, t('runtimeTitle')),
                h('div', { className: 'dshrea-chips' },
                  h('span', { className: 'dshrea-chip', 'data-tone': healthy ? 'ok' : 'warn' }, healthy ? t('ready') : t('notReady')),
                  active ? h('span', { className: 'dshrea-chip' }, 'REA ' + active.version) : null,
                  h('span', { className: 'dshrea-chip' }, 'dsh-rea-deploy ' + status.plugin.version))),
              h('div', { className: 'dshrea-banner', 'data-tone': healthy ? 'ok' : 'bad' },
                h(Icon, { name: healthy ? 'shield' : 'alert' }),
                healthy ? t('ready') + ' · REA ' + active.version : t('notReady'),
                active && !active.ok && active.reasons ? h('span', { className: 'dshrea-banner-detail' }, active.reasons.join(' ')) : null),
              h('dl', { className: 'dshrea-grid' },
                h(Field, { label: t('desiredVersion') }, runtime.desiredVersion || '—'),
                h(Field, { label: t('activeVersion') }, active ? active.version + (active.ok ? '' : ' · ' + t('broken')) : '—'),
                h(Field, { label: t('autoInstall') }, runtime.autoInstall ? t('on') : t('off')),
                h(Field, { label: t('activatedAt') }, active ? formatTime(active.activatedAt) : '—'),
                h(Field, { label: t('dataDir'), wide: true, mono: true }, runtime.home || '—'),
                active && active.runtimeDir ? h(Field, { label: t('path'), wide: true, mono: true }, active.runtimeDir) : null,
                active && active.packageIntegrity ? h(Field, { label: t('integrity'), wide: true, mono: true }, active.packageIntegrity) : null,
                h(Field, { label: t('node') }, node && node.found && node.supported ? 'v' + node.version + (node.source === 'electron-run-as-node' ? ' (Electron)' : '') : (node && node.error ? node.error : '—')),
                h(Field, { label: t('npm') }, node && node.npm && node.npm.found ? 'npm-cli.js' : (node && node.npm && node.npm.error ? node.npm.error : '—')),
                node && node.found ? h(Field, { label: t('node') + ' · ' + t('path'), wide: true, mono: true }, node.path) : null,
                node && node.npm && node.npm.found ? h(Field, { label: t('npm') + ' · ' + t('path'), wide: true, mono: true }, node.npm.path) : null,
                addon ? h(Field, { label: t('addon'), mono: true, wide: true }, addon.artifact + ' · ' + addon.packageVersion + ' · Node-API ' + addon.nodeApiVersion + ' · ' + addon.bytes + ' ' + t('bytes')) : null,
                addon ? h(Field, { label: t('addon') + ' · ' + t('sha256'), wide: true, mono: true }, addon.sha256) : null),
              !active ? h('p', { className: 'dshrea-hint' }, t('noRuntime')) : null,
              active && !active.ok && active.reasons && active.reasons.length > 0 ? h('ul', { className: 'dshrea-health-list', style: { marginTop: '8px' } }, active.reasons.map((reason) => h('li', { key: reason }, h(Icon, { name: 'alert' }), h('span', { className: 'dshrea-reason' }, reason)))) : null,
              h('form', { className: 'dshrea-install-row', onSubmit: submitRuntime },
                h('input', {
                  className: 'dshrea-input',
                  type: 'text',
                  value: versionInput,
                  placeholder: t('versionPlaceholder') + ' — ' + (runtime.desiredVersion || '7.2.0'),
                  'aria-label': t('versionPlaceholder'),
                  spellCheck: false,
                  autoComplete: 'off',
                  disabled: anyBusy,
                  onChange: (event) => setVersionInput(event.target.value),
                }),
                h('button', { type: 'submit', className: 'dshrea-btn dshrea-btn-primary', disabled: anyBusy },
                  busy === 'install-runtime' ? h('span', { className: 'dshrea-spin', 'aria-hidden': true }, h(Icon, { name: 'refresh' })) : h(Icon, { name: 'download' }),
                  busy === 'install-runtime' ? t('installBusy') : t('installRea'))),
              h('p', { className: 'dshrea-hint' }, t('installReaHint')),
              h('div', { className: 'dshrea-versions' },
                h('div', { className: 'dshrea-subheading' }, t('installedVersions')),
                runtime.installed && runtime.installed.length > 0 ? runtime.installed.map((item) => h('div', { key: item.version, className: 'dshrea-version-row' },
                  h('strong', { className: 'dshrea-mono' }, item.version),
                  h('span', { className: 'dshrea-chip', 'data-tone': item.ok ? 'ok' : 'bad' }, item.ok ? t('valid') : t('broken')),
                  active && active.version === item.version ? h('span', { className: 'dshrea-chip', 'data-tone': 'ok' }, t('active')) : null,
                  active && active.version !== item.version && item.ok ? h('button', {
                    type: 'button',
                    className: 'dshrea-btn dshrea-btn-small',
                    disabled: anyBusy,
                    onClick: () => run('install-runtime', { version: item.version }, t('activate')),
                  }, t('activate')) : null,
                  !item.ok && item.reasons ? h('span', { className: 'dshrea-reason' }, item.reasons.join(' ')) : null)) : h('div', { className: 'dshrea-muted' }, '—'))),
            officialInfo ? h('section', { className: 'dshrea-card', 'aria-labelledby': 'dshrea-official-title' },
              h('div', { className: 'dshrea-card-head' },
                h('h2', { id: 'dshrea-official-title', className: 'dshrea-section-title' }, t('officialTitle')),
                h('div', { className: 'dshrea-chips' },
                  h('span', { className: 'dshrea-chip', 'data-tone': officialTone }, officialLabel))),
              h('div', { className: 'dshrea-banner', 'data-tone': officialTone },
                h(Icon, { name: officialInfo.ready ? 'shield' : 'alert' }),
                officialDescription),
              h('dl', { className: 'dshrea-grid' },
                officialInfo.version ? h(Field, { label: t('skillRevision') }, String(officialInfo.version)) : null,
                officialInfo.reaVersion ? h(Field, { label: t('skillReaVersion') }, 'REA ' + officialInfo.reaVersion) : null,
                typeof officialInfo.toolCount === 'number' ? h(Field, { label: t('skillToolCount') }, String(officialInfo.toolCount)) : null,
                officialFileSummary ? h(Field, { label: t('skillFiles') }, officialFileSummary) : null,
                officialInfo.skillDirectory ? h(Field, { label: t('skillDestination'), wide: true, mono: true }, officialInfo.skillDirectory) : null),
              officialIssues.length > 0 ? h('div', { className: 'dshrea-health-list', style: { marginTop: '8px' } },
                h('div', { className: 'dshrea-subheading' }, t('officialIssues')),
                h('ul', null, officialIssues.map((issue, index) => h('li', { key: index },
                  h(Icon, { name: 'alert' }),
                  h('span', { className: 'dshrea-reason' }, [issue.kind, issue.client, issue.detail].filter(Boolean).join(' · ')))))) : null,
              officialInfo.error ? h('div', { className: 'dshrea-notice', 'data-kind': 'error' },
                h('div', { className: 'dshrea-mono' }, (officialInfo.error.code || 'ERROR') + ': ' + (officialInfo.error.message || ''))) : null,
              h('div', { className: 'dshrea-install-row' },
                h('button', {
                  type: 'button',
                  className: 'dshrea-btn dshrea-btn-primary',
                  disabled: anyBusy || !officialInfo.available || officialInfo.ready,
                  onClick: () => run('install-skill', {}, t('installSkill')),
                },
                  busy === 'install-skill' ? h('span', { className: 'dshrea-spin', 'aria-hidden': true }, h(Icon, { name: 'refresh' })) : h(Icon, { name: 'shield' }),
                  busy === 'install-skill' ? t('officialBusy') : officialInfo.ready ? t('officialComplete') : t('installSkill'))),
              h('p', { className: 'dshrea-footnote' }, t('officialNote'))) : null,
            h('section', { className: 'dshrea-card', 'aria-labelledby': 'dshrea-engines-title' },
              h('div', { className: 'dshrea-card-head' },
                h('h2', { id: 'dshrea-engines-title', className: 'dshrea-section-title' }, t('enginesTitle')),
                engineBundle ? h('div', { className: 'dshrea-chips' },
                  h('span', { className: 'dshrea-chip', 'data-tone': 'ok' }, t('countsReady') + ' ' + engineBundle.counts.ok),
                  h('span', { className: 'dshrea-chip', 'data-tone': 'warn' }, t('countsMissing') + ' ' + engineBundle.counts.missing),
                  h('span', { className: 'dshrea-chip', 'data-tone': engineBundle.counts.misconfigured > 0 ? 'bad' : 'idle' }, t('countsMisconfigured') + ' ' + engineBundle.counts.misconfigured),
                  h('span', { className: 'dshrea-chip', 'data-tone': 'idle' }, t('countsUnsupported') + ' ' + engineBundle.counts.unsupported),
                  h('span', { className: 'dshrea-chip' }, t('countsOptional') + ' ' + engineBundle.counts.optionalExternal)) : null),
              h('div', { className: 'dshrea-engine-list' }, (engineBundle ? engineBundle.items : []).map((engine) => h(EngineRow, {
                key: engine.id, engine, t, busy, run, localeTick,
              }))),
              h('p', { className: 'dshrea-footnote' }, t('engineNote'))),
            h('section', { className: 'dshrea-card', 'aria-labelledby': 'dshrea-health-title' },
              h('div', { className: 'dshrea-card-head' },
                h('h2', { id: 'dshrea-health-title', className: 'dshrea-section-title' }, t('healthTitle')),
                health ? h('span', { className: 'dshrea-chip' }, formatTime(health.generatedAt)) : null),
              h('form', { className: 'dshrea-install-row', style: { marginTop: 0 }, onSubmit: submitHealth },
                h('input', {
                  className: 'dshrea-input',
                  type: 'text',
                  value: providerInput,
                  placeholder: t('healthProviderPlaceholder'),
                  'aria-label': t('healthProviderPlaceholder'),
                  spellCheck: false,
                  autoComplete: 'off',
                  disabled: anyBusy,
                  onChange: (event) => setProviderInput(event.target.value),
                }),
                h('button', { type: 'submit', className: 'dshrea-btn dshrea-btn-primary', disabled: anyBusy },
                  busy === 'health' ? h('span', { className: 'dshrea-spin', 'aria-hidden': true }, h(Icon, { name: 'refresh' })) : h(Icon, { name: 'activity' }),
                  busy === 'health' ? t('healthBusy') : t('runHealth'))),
              health ? h(HealthResult, { report: health, t }) : h('p', { className: 'dshrea-health-empty', style: { marginTop: '12px' } }, t('healthNotRun'))),
            h('section', { className: 'dshrea-card', 'aria-labelledby': 'dshrea-env-title' },
              h('h2', { id: 'dshrea-env-title', className: 'dshrea-section-title' }, t('envTitle')),
              envInfo && envInfo.exported && envInfo.exported.length > 0
                ? h('div', { className: 'dshrea-engine-meta', style: { marginTop: '10px', gap: '6px' } }, envInfo.exported.map((item) => h('div', { key: item.envVar, className: 'dshrea-engine-meta-row' },
                  h('span', { className: 'dshrea-engine-meta-key dshrea-mono', style: { minWidth: '190px' } }, item.envVar),
                  h('span', { className: 'dshrea-engine-meta-val dshrea-mono' }, '=' + item.value + '  [' + item.source + ']'))))
                : h('p', { className: 'dshrea-health-empty', style: { marginTop: '8px' } }, t('envEmpty')),
              envInfo && envInfo.pathPrepend && envInfo.pathPrepend.length > 0 ? h('div', { className: 'dshrea-engine-meta-row', style: { marginTop: '8px' } },
                h('span', { className: 'dshrea-engine-meta-key' }, 'PATH+'),
                h('span', { className: 'dshrea-engine-meta-val dshrea-mono' }, envInfo.pathPrepend.join('; '))) : null,
              h('p', { className: 'dshrea-footnote' }, t('envNote'))),
            h('div', { className: 'dshrea-sr', role: 'status', 'aria-live': 'polite' }, busy ? (busy === 'install-skill' ? t('officialBusy') : t('installBusy')) : '')
          ) : null);
        return h('div', { className: 'dshrea-page' }, body);
      };
    }

    function usePinned(store) {
      const [pinned, setPinned] = useState(() => store.get());
      useEffect(() => store.subscribe(setPinned), [store]);
      return pinned;
    }

    // Native plugin details only get shortcuts. Heavy status cards stay in the standalone panel.
    function makeQuickActions(ctx, store, openPanel, localeTick) {
      return function QuickActions() {
        const t = ctx.locale.bind(NS);
        const pinned = usePinned(store);
        const [busy, setBusy] = useState('');
        const [notice, setNotice] = useState(null);
        const mounted = useRef(true);
        void localeTick;

        useEffect(() => {
          mounted.current = true;
          return () => { mounted.current = false; };
        }, []);

        async function runQuick(action, label) {
          if (busy) return;
          setBusy(action);
          setNotice(null);
          try {
            const { payload } = await requestJson('/rea-deploy-api/action', {
              method: 'POST',
              headers: { 'content-type': 'application/json', accept: 'application/json' },
              body: JSON.stringify({ action }),
            });
            if (!mounted.current) return;
            if (!payload.ok) {
              const error = payload.error || {};
              setNotice({ kind: 'error', text: t('quickFailed') + ' · ' + label + ' — ' + (error.message || error.code || 'ERROR') });
              return;
            }
            setNotice({ kind: 'success', text: t('quickDone') + ' · ' + label + ' — ' + ((payload.result && payload.result.message) || '') });
          } catch (error) {
            if (!mounted.current) return;
            setNotice({ kind: 'error', text: error && error.network ? t('networkFailed') : t('quickFailed') + ' · ' + (error && error.message ? error.message : String(error)) });
          } finally {
            if (mounted.current) setBusy('');
          }
        }

        const actionButton = (action, label, icon) => h('button', {
          type: 'button',
          className: 'dshrea-btn',
          disabled: Boolean(busy),
          onClick: () => runQuick(action, label),
        }, busy === action
          ? h('span', { className: 'dshrea-spin', 'aria-hidden': true }, h(Icon, { name: 'refresh' }))
          : h(Icon, { name: icon }), busy === action ? t('installBusy') : label);

        return h('div', { className: cx('dshrea-root', 'dshrea-embedded') },
          h('style', null, CSS),
          h('div', { className: 'dshrea-quick' },
            h('div', { className: 'dshrea-quick-main' },
              h('div', { className: 'dshrea-quick-title' }, t('quickTitle')),
              h('div', { className: 'dshrea-quick-hint' }, t('quickHint'))),
            h('div', { className: 'dshrea-quick-actions' },
              h('button', { type: 'button', className: 'dshrea-btn dshrea-btn-primary', onClick: () => openPanel() },
                h(Icon, { name: 'shield' }), t('openPanel')),
              actionButton('install-runtime', t('quickDeploy'), 'download'),
              actionButton('health', t('quickHealth'), 'activity'),
              h('div', { className: 'dshrea-pin-inline' },
                h('span', null, t('pinLabel')),
                h('button', {
                  type: 'button',
                  role: 'switch',
                  className: 'dshrea-switch',
                  'aria-checked': pinned,
                  'aria-label': t('pinLabel'),
                  onClick: () => store.set(!pinned),
                }, h('span', { className: 'dshrea-switch-thumb', 'aria-hidden': true })))),
            notice ? h('div', { className: 'dshrea-quick-notice', 'data-kind': notice.kind, role: notice.kind === 'error' ? 'alert' : 'status' },
              h(Icon, { name: notice.kind === 'error' ? 'alert' : 'check' }),
              h('span', null, notice.text)) : null));
      };
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const localeListeners = new Set();
        let localeTick = 0;
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }));
        ctx.effect(() => ctx.locale.subscribe(() => {
          localeTick += 1;
          for (const listener of localeListeners) listener(localeTick);
        }));

        function useLocaleTick() {
          const [, force] = useReducer((count) => count + 1, 0);
          useEffect(() => {
            const listener = () => force();
            localeListeners.add(listener);
            return () => localeListeners.delete(listener);
          }, []);
          return localeTick;
        }

        const readPinned = () => {
          try {
            const value = window.localStorage.getItem(PIN_KEY);
            return value === null ? true : value !== 'false';
          } catch {
            return true;
          }
        };
        let pinnedValue = readPinned();
        const pinListeners = new Set();
        const store = {
          get: () => pinnedValue,
          set(next) {
            pinnedValue = Boolean(next);
            try {
              window.localStorage.setItem(PIN_KEY, pinnedValue ? 'true' : 'false');
            } catch {}
            for (const listener of pinListeners) listener(pinnedValue);
          },
          subscribe(listener) {
            pinListeners.add(listener);
            return () => pinListeners.delete(listener);
          },
        };

        let layout = null;
        if (typeof ctx.inject === 'function') {
          ctx.inject(['layout'], (scoped) => { layout = scoped.layout; });
        }
        const openPanel = () => {
          if (layout && typeof layout.selectPanel === 'function') {
            layout.selectPanel(PANEL_ID);
            return true;
          }
          return false;
        };

        const inner = makeControlPanel(ctx, store, localeTick);
        const quick = makeQuickActions(ctx, store, openPanel, localeTick);
        function Page() {
          const tick = useLocaleTick();
          void tick;
          return h(inner, { localeTick: tick });
        }
        function QuickActions() {
          const tick = useLocaleTick();
          void tick;
          return h(quick, { localeTick: tick });
        }
        function SidebarIcon() {
          return h(BrandIcon, { size: 19 });
        }

        ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, Page)));
        ctx.effect(() => ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({ name: 'plugins.bundle.config', key: 'dsh-rea-deploy' }, QuickActions)));

        let sidebarDispose = null;
        const syncSidebar = () => {
          if (store.get() && !sidebarDispose) {
            sidebarDispose = ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
              name: 'sidebar.panellist',
              id: PANEL_ID,
              order: 40,
              label: () => ctx.locale.bind(NS)('title'),
            }, SidebarIcon));
          } else if (!store.get() && sidebarDispose) {
            const dispose = sidebarDispose;
            sidebarDispose = null;
            dispose();
          }
        };
        const unsubscribePinned = store.subscribe(syncSidebar);
        ctx.effect(() => () => {
          unsubscribePinned();
          if (sidebarDispose) {
            const dispose = sidebarDispose;
            sidebarDispose = null;
            dispose();
          }
        });
        syncSidebar();
      },
    };
  },
});
