const styles = `
.inloe-brand-mark{display:block;object-fit:contain;border-radius:7px;pointer-events:none}
.inloe-brand-name{font-size:14px;font-weight:650;color:var(--dsw-alias-label-primary,currentColor);white-space:nowrap;letter-spacing:.01em}
/* 首页 Hero：隐藏原生「预览版」徽标；标题文字由 hero-brand.ts 替换为 Inloe 品牌名。 */
[class*="_previewBadge"]{display:none!important}
.inloe-account{display:flex;align-items:center;gap:2px;width:100%;height:42px;min-width:0;margin:4px 0;box-sizing:border-box;border-inline:var(--dsh-sidebar-paint-inset,3px) solid transparent;border-radius:var(--dsw-radius-md,12px);background:transparent;background-clip:padding-box;color:var(--dsw-alias-label-primary,currentColor);font-size:14px;line-height:22px}
.inloe-account-main{display:flex;flex:1;align-items:center;gap:var(--dsh-sidebar-label-gap,6px);min-width:0;height:100%;padding:0 calc(var(--dsh-sidebar-row-padding,12px) - var(--dsh-sidebar-paint-inset,3px));border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.inloe-account-user{display:flex;flex:1;align-items:center;gap:var(--dsh-sidebar-label-gap,6px);min-width:0;overflow:hidden}
.inloe-account-user>svg{flex:none}
.inloe-account-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.inloe-account-actions{display:flex;align-items:center;gap:2px;flex:none;padding-right:calc(var(--dsh-sidebar-row-padding,12px) - var(--dsh-sidebar-paint-inset,3px) - 4px)}
.inloe-account-icon{display:grid;place-items:center;width:28px;height:28px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,currentColor);cursor:pointer}
@media(hover:hover){.inloe-account:hover{background:var(--dsw-alias-interactive-bg-hover,#0f111512)}.inloe-account-icon:hover{background:var(--dsw-alias-interactive-bg-hover-solid,#0f11151f)}}
.inloe-account-icon:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#0f1115));outline-offset:-1px}
.inloe-account-main:focus-visible,.inloe-account-rail:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#0f1115));outline-offset:-2px}
.inloe-account-rail{justify-content:center;gap:0;width:36px;height:36px;margin:4px 0;padding:0;border:0;border-inline:0;border-radius:var(--dsw-radius-md,12px);background:transparent;color:var(--dsw-alias-label-primary,currentColor);font:inherit;cursor:pointer}
/* 侧栏 foot 的 .footerActions 是 row flex，壳不伸展时 width:100% 会退化成内容宽，整行填不满。
   只给展开态（有 .inloe-account-main）伸展，折叠 rail 仍由原生 justify-content 居中。 */
.inloe-account-anchor{display:block}
.inloe-account-anchor:has(.inloe-account-main){flex:1;min-width:0}
/* 官方「账号菜单(⋯ 更多)」入口已并入 Inloe 账号行（系统设置项），原生按钮兜底隐藏。
   仅在账号行真实渲染时生效，避免未登录/未开门时误伤原生入口。 */
.inloe-account-live button[aria-label='账号菜单']{display:none!important}
.inloe-account-menu-head{display:flex;flex-direction:column;gap:2px;padding:10px 14px 12px;border-bottom:1px solid var(--dsw-alias-line-regular,#e2e7f0)}
.inloe-account-menu-head strong{font-size:14px}
.inloe-account-menu-head span{color:var(--dsw-alias-label-secondary,#697386);font-size:12px;line-height:1.5;word-break:break-all}
/* 左侧栏功能入口分组（WorkBuddy 式）。sidebar.panellist 槽没有分组概念，只能按行的
   aria-label 归组、用 flex order 重排；组名写死，未识别的行统一落到末尾（order:90）。
   展开态下整个 nav 退出主列改由底部「能力中心」承载（见下方重排规则），折叠 rail 保持原样。 */
nav[aria-label='全局面板'] > *{order:90}
nav[aria-label='全局面板'] > button[aria-label='BBMG 控制']{order:10}
nav[aria-label='全局面板'] > button[aria-label='插件']{order:11}
nav[aria-label='全局面板'] > button[aria-label='自动化任务']{order:12}
nav[aria-label='全局面板'] > span:has(> button[aria-haspopup='menu']){order:13}
nav[aria-label='全局面板'] > button[aria-label='医疗记录']{order:20}
nav[aria-label='全局面板'] > button[aria-label='人力洞察']{order:21}
nav[aria-label='全局面板'] > button[aria-label='招采洞察']{order:22}
nav[aria-label='全局面板'] > button[aria-label='HR 数据查询']{order:23}
nav[aria-label='全局面板'] > button[aria-label='AI 员工']{order:30}
nav[aria-label='全局面板'] > button[aria-label='步骤演示']{order:31}
nav[aria-label='全局面板'] > button[aria-label='招投标']{order:40}
/* 以下只在展开态生效：折叠 rail 的行没有标题 span，压行距会让组标题叠到相邻图标上。 */
nav[aria-label='全局面板']:has(> button > span + span){gap:1px}
nav[aria-label='全局面板']:has(> button > span + span) > button[aria-label],
nav[aria-label='全局面板']:has(> button > span + span) > span:has(> button[aria-haspopup='menu']) > button{min-height:30px;padding-block:4px;gap:7px}
nav[aria-label='全局面板']:has(> button > span + span) > button[aria-label] > span:first-child > svg,
nav[aria-label='全局面板']:has(> button > span + span) > span:has(> button[aria-haspopup='menu']) > button > span:first-child > svg{width:15px;height:15px}
nav[aria-label='全局面板']:has(> button > span + span) > button[aria-label='BBMG 控制'],
nav[aria-label='全局面板']:has(> button > span + span) > button[aria-label='医疗记录'],
nav[aria-label='全局面板']:has(> button > span + span) > button[aria-label='AI 员工'],
nav[aria-label='全局面板']:has(> button > span + span) > button[aria-label='招投标']{position:relative;margin-top:22px}
nav[aria-label='全局面板']:has(> button > span + span) > button[aria-label='BBMG 控制']::before{content:'平台'}
nav[aria-label='全局面板']:has(> button > span + span) > button[aria-label='医疗记录']::before{content:'数据洞察'}
nav[aria-label='全局面板']:has(> button > span + span) > button[aria-label='AI 员工']::before{content:'AI 能力'}
nav[aria-label='全局面板']:has(> button > span + span) > button[aria-label='招投标']::before{content:'业务作业'}
nav[aria-label='全局面板']:has(> button > span + span) > button[aria-label='BBMG 控制']::before,
nav[aria-label='全局面板']:has(> button > span + span) > button[aria-label='医疗记录']::before,
nav[aria-label='全局面板']:has(> button > span + span) > button[aria-label='AI 员工']::before,
nav[aria-label='全局面板']:has(> button > span + span) > button[aria-label='招投标']::before{position:absolute;bottom:100%;left:calc(var(--dsh-sidebar-row-padding,12px) - var(--dsh-sidebar-paint-inset,3px));padding-bottom:5px;font-size:11px;font-weight:600;letter-spacing:.04em;line-height:1;color:var(--dsw-alias-label-secondary,#697386);pointer-events:none}
/* 折叠头由 sidebar-cap.ts 注入为 nav 首个子节点（.inloe-cap-btn），展开态才显示。 */
nav[aria-label='全局面板'] > .inloe-cap-btn{order:0;display:none;align-items:stretch;box-sizing:border-box;width:100%;min-height:32px;padding:5px calc(var(--dsh-sidebar-row-padding,12px) - var(--dsh-sidebar-paint-inset,3px));border:0;border-inline:var(--dsh-sidebar-paint-inset,3px) solid transparent;border-radius:var(--dsw-radius-md,12px);background:transparent;background-clip:padding-box;color:var(--dsw-alias-label-secondary,#697386);font:inherit;font-size:13px;font-weight:650;line-height:22px;text-align:left;cursor:pointer}
@media(hover:hover){nav[aria-label='全局面板'] > .inloe-cap-btn:hover{background:var(--dsw-alias-interactive-bg-hover,#0f111512);color:var(--dsw-alias-label-primary,currentColor)}}
.inloe-cap-inner{display:flex;align-items:center;gap:7px;flex:1;min-width:0}
.inloe-cap-glyph{display:inline-flex;flex:none}
.inloe-cap-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.inloe-cap-chevron{display:inline-flex;flex:none;transition:transform .15s ease}
nav[aria-label='全局面板'] > .inloe-cap-btn[aria-expanded='false'] .inloe-cap-chevron{transform:rotate(-90deg)}
html.inloe-cap-wide nav[aria-label='全局面板'] > .inloe-cap-btn{display:flex}
/* 展开态列重排：新会话 → 工作区/会话列表(regionArea) → 能力中心(nav) → 账号(footArea 置底)。
   inloe-cap-wide 由 sidebar-cap.ts 按外壳宽度判定（CSS 不支持嵌套 :has()，故不用结构选择器）。
   能力中心限高可滚动，避免挤占对话区；设置入口已并入底部账号行，不再为原生「更多」预留浮层空间。 */
html.inloe-cap-wide div:has(> nav[aria-label='全局面板']) > nav[aria-label='全局面板']{order:20;flex:none;margin:6px 0 4px;max-height:min(46vh,420px);overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin}
html.inloe-cap-wide div:has(> nav[aria-label='全局面板']) > nav[aria-label='全局面板'] + div{order:10}
html.inloe-cap-wide div:has(> nav[aria-label='全局面板']) > div:last-child{order:30}
/* 折叠：只留「能力中心」标题行，点开后恢复各分组。 */
html.inloe-cap-wide.inloe-cap-closed div:has(> nav[aria-label='全局面板']) > nav[aria-label='全局面板'] > :not(.inloe-cap-btn){display:none}
.inloe-settings{max-width:900px;padding:4px 0 40px;color:var(--dsw-alias-label-primary,currentColor)}
.inloe-settings-header{margin-bottom:24px}.inloe-settings-header h2{margin:0 0 8px;font-size:22px}.inloe-settings-header p{margin:0;color:var(--dsw-alias-label-secondary,#697386);line-height:1.6}
.inloe-settings-section{margin:18px 0;padding:22px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:14px;background:var(--dsw-alias-bg-primary,transparent)}
.inloe-settings-section h3{margin:0 0 6px;font-size:16px}.inloe-section-description{margin:0 0 20px;color:var(--dsw-alias-label-secondary,#697386);font-size:13px;line-height:1.6}
.inloe-form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.inloe-field{display:flex;flex-direction:column;gap:7px;margin-bottom:15px}.inloe-field.full{grid-column:1/-1}.inloe-field>span{font-size:13px;font-weight:600}
.inloe-field input,.inloe-field textarea,.inloe-menu-order input{width:100%;padding:10px 11px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:8px;background:var(--dsw-alias-bg-primary,#fff);color:inherit;font:inherit;box-sizing:border-box}
.inloe-field input:focus,.inloe-field textarea:focus{outline:2px solid #0f11152e;border-color:#0f1115}.inloe-field textarea{resize:vertical;min-height:72px}
.inloe-check{display:flex;align-items:flex-start;gap:10px;margin:14px 0;cursor:pointer}.inloe-check input{width:16px;height:16px;margin:2px 0 0;accent-color:var(--dsw-alias-label-primary,#0f1115)}.inloe-check span{display:flex;flex-direction:column;gap:3px}.inloe-check small{color:var(--dsw-alias-label-secondary,#697386);line-height:1.5}
.inloe-menu{padding:16px 0;border-top:1px solid var(--dsw-alias-line-regular,#e2e7f0)}.inloe-menu:first-child{border-top:0;padding-top:0}.inloe-menu-heading{display:flex;align-items:center;justify-content:space-between;gap:12px}.inloe-menu-heading .inloe-check{margin:0}.inloe-menu-order{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary,#697386)}.inloe-menu-order input{width:76px;padding:6px 8px}
.inloe-save-row{display:flex;align-items:center;gap:14px;position:sticky;bottom:0;padding:14px 0;background:var(--dsw-alias-bg-primary,#fff)}.inloe-save{padding:10px 22px;border:0;border-radius:9px;background:var(--dsw-alias-label-primary,#0f1115);color:var(--dsw-alias-bg-primary,#fff);font:inherit;font-weight:600;cursor:pointer}.inloe-save:disabled{opacity:.55;cursor:wait}.inloe-message{font-size:13px;color:var(--dsw-alias-label-secondary,#697386)}.inloe-message.error{color:#d13b55}
.inloe-ops{display:flex;flex-direction:column;gap:10px}
.inloe-ops-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:11px 13px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:10px;font-size:13px}
.inloe-ops-label{width:104px;flex:none;color:var(--dsw-alias-label-secondary,#697386);font-weight:600}
.inloe-ops-main{flex:1;min-width:220px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.inloe-ops-dot{width:8px;height:8px;border-radius:50%;background:#9aa4b2;flex:none}
.inloe-ops-dot.ok{background:#18a058}.inloe-ops-dot.bad{background:#d13b55}
.inloe-ops-actions{display:flex;gap:6px;flex:none}
.inloe-ops-actions button{padding:4px 10px;font-size:12px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:7px;background:transparent;color:inherit;font:inherit;cursor:pointer}
@media(hover:hover){.inloe-ops-actions button:hover{border-color:#0f111566}}
.inloe-ops-actions button:disabled{opacity:.55;cursor:wait}
.inloe-ops-note{margin-top:10px;font-size:12px;color:var(--dsw-alias-label-secondary,#697386);line-height:1.6}
.inloe-ops-note.error{color:#d13b55}
.inloe-ops-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;color:var(--dsw-alias-label-secondary,#697386);word-break:break-all}
.inloe-ops-badge{padding:2px 8px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:999px;font-size:11px;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-panel{height:100%;overflow-y:auto;overscroll-behavior:contain;box-sizing:border-box;padding:calc(var(--dsh-frame-top-clearance,0px) + 42px) 30px 42px}
.inloe-panel-inner{max-width:960px;margin:0 auto}
.inloe-panel-actions{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 18px}
.inloe-panel-actions button{padding:8px 16px;font-size:13px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:8px;background:transparent;color:inherit;font:inherit;font-weight:600;cursor:pointer}
.inloe-panel-actions small{font-size:12px;color:var(--dsw-alias-label-secondary,#697386)}
@media(hover:hover){.inloe-panel-actions button:hover{border-color:#0f111566}}
.inloe-panel-heading{display:flex;align-items:center;gap:16px;margin-bottom:28px}.inloe-panel-heading h1{margin:0 0 6px;font-size:26px}.inloe-panel-heading p{margin:0;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-panel-sec{margin:30px 0 12px;font-size:15px;color:var(--dsw-alias-label-primary,currentColor)}
/* 受管模型配置只读面板（原生单色） */
.inloe-managed{display:flex;flex-direction:column;gap:14px;max-width:760px;color:var(--dsw-alias-label-primary,currentColor)}
.inloe-managed-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.inloe-managed-head h2{margin:0;font-size:18px}
.inloe-managed-badge{padding:2px 10px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:999px;font-size:12px;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-managed-badge.applied{border-color:#18a05866;color:#18a058}
.inloe-managed-badge.pending{border-color:#d13b5566;color:#d13b55}
.inloe-managed-note{margin:0;font-size:13px;color:var(--dsw-alias-label-secondary,#697386);line-height:1.7}
.inloe-managed-error{color:#d13b55}
.inloe-managed-retry{align-self:flex-start;padding:6px 16px;font-size:13px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:8px;background:transparent;color:inherit;font:inherit;cursor:pointer}
.inloe-managed-sec{padding:16px 17px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:12px}
.inloe-managed-sec h3{margin:0 0 6px;font-size:15px}
.inloe-managed-item{margin:12px 0 0}
.inloe-managed-ns{font-size:12px;color:var(--dsw-alias-label-secondary,#697386);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.inloe-managed-json{margin:6px 0 0;padding:10px 12px;border-radius:8px;background:#0f11150d;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.6;white-space:pre-wrap;word-break:break-all;overflow:auto}
.inloe-managed-creds{display:flex;flex-direction:column;gap:6px;margin-top:12px}
.inloe-managed-cred{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:13px}
.inloe-managed-cred code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}
.inloe-managed-mask{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-managed-src{padding:1px 8px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:999px;font-size:11px;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-managed-default{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:6px;font-size:13px}
.inloe-managed-default code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-managed-providers{display:flex;flex-direction:column;gap:10px;margin-top:8px}
.inloe-managed-provider{padding:10px 12px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:10px}
.inloe-managed-provider-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.inloe-managed-provider-head code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-managed-provider-head span{font-size:12px;color:var(--dsw-alias-label-secondary,#697386);word-break:break-all}
.inloe-managed-models{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.inloe-managed-model{padding:1px 8px;border-radius:999px;background:#0f11150d;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}
.inloe-summary-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}.inloe-summary-grid article{display:flex;flex-direction:column;gap:9px;padding:20px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:13px}.inloe-summary-grid span,.inloe-summary-grid small{color:var(--dsw-alias-label-secondary,#697386)}.inloe-summary-grid strong{font-size:18px}.inloe-native-note{margin-top:22px;padding:16px 18px;border-radius:12px;background:#0f11150d;color:var(--dsw-alias-label-secondary,#697386);line-height:1.7}
.inloe-memory{display:flex;flex-direction:column;gap:12px}
.inloe-memory-desc{margin:0;color:var(--dsw-alias-label-secondary,#697386);font-size:13px;line-height:1.6}
.inloe-memory-toggle{margin:0}
.inloe-memory-entry{display:flex;flex-direction:column;gap:6px;padding:12px 13px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:10px}
.inloe-memory-entry textarea{width:100%;padding:10px 11px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:8px;background:var(--dsw-alias-bg-primary,#fff);color:inherit;font:inherit;box-sizing:border-box;resize:vertical;min-height:52px}
.inloe-memory-entry textarea:focus{outline:2px solid #0f11152e;border-color:#0f1115}
.inloe-memory-entry-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-memory-entry-foot>span{display:flex;align-items:center;gap:8px}
.inloe-memory-auto{font-style:normal;padding:1px 7px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:999px;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-memory-entry-foot button{padding:3px 9px;font-size:12px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:7px;background:transparent;color:inherit;font:inherit;cursor:pointer}
@media(hover:hover){.inloe-memory-entry-foot button:hover{border-color:#0f111566}}
.inloe-memory-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.inloe-memory-spacer{flex:1}
.inloe-memory-actions button{padding:7px 14px;font-size:13px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:8px;background:transparent;color:inherit;font:inherit;cursor:pointer}
@media(hover:hover){.inloe-memory-actions button:hover{border-color:#0f111566}}
.inloe-memory-actions button:disabled{opacity:.55;cursor:wait}
.inloe-memory-actions .inloe-save{padding:7px 18px;border:0;background:var(--dsw-alias-label-primary,#0f1115);color:var(--dsw-alias-bg-primary,#fff);font-weight:600}
/* 扩展管理面板（原生单色） */
.inloe-pkg{display:flex;flex-direction:column;gap:6px}
.inloe-pkg-toolbar{margin-bottom:8px}
.inloe-pkg-name{width:180px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;color:var(--dsw-alias-label-primary,currentColor);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.inloe-pkg-badge{padding:1px 8px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:999px;font-size:11px;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-pkg-badge.managed{border-color:#0f111566;color:var(--dsw-alias-label-primary,#0f1115)}
.inloe-pkg-badge.update{border-color:#18a05866;color:#18a058}
.inloe-pkg-desc{flex-basis:100%;font-size:12px;color:var(--dsw-alias-label-secondary,#697386);line-height:1.5}
/* AI 员工目录与任务创建（原生单色） */
.inloe-agents-inner{max-width:1120px}
.inloe-agents-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:16px}
.inloe-agents-toolbar button{padding:5px 11px;font-size:12px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:8px;background:transparent;color:inherit;font:inherit;cursor:pointer}
@media(hover:hover){.inloe-agents-toolbar button:hover{border-color:#0f111566}}
.inloe-agents-toolbar button:disabled{opacity:.55;cursor:wait}
.inloe-agents-note{font-size:12px;color:var(--dsw-alias-label-secondary,#697386);line-height:1.6;word-break:break-all}
.inloe-agents-layout{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(320px,.85fr);gap:20px;align-items:start}
.inloe-agents-directory{display:flex;flex-direction:column;gap:22px;min-width:0}
.inloe-agents-group-head{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:10px}
.inloe-agents-group-head h2{margin:0;font-size:15px}
.inloe-agents-group-head span{font-size:12px;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-agents-cards{display:flex;flex-direction:column;gap:8px}
.inloe-agents-card{display:flex;flex-direction:column;gap:6px;width:100%;box-sizing:border-box;padding:12px 14px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:12px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
@media(hover:hover){.inloe-agents-card:hover{border-color:#0f111566}}
.inloe-agents-card.selected{border-color:var(--dsw-alias-label-primary,#0f1115);box-shadow:inset 0 0 0 1px var(--dsw-alias-label-primary,#0f1115)}
.inloe-agents-card:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-label-primary,#0f1115));outline-offset:-2px}
.inloe-agents-card-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.inloe-agents-card-title{font-size:14px;font-weight:650;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.inloe-agents-card-desc{font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary,#697386);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.inloe-agents-card-meta{display:flex;gap:6px;flex-wrap:wrap}
.inloe-agents-card-meta:empty{display:none}
.inloe-agents-card-meta span{padding:1px 7px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:999px;font-size:11px;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-agents-badge{flex:none;padding:2px 8px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:999px;font-size:11px;color:var(--dsw-alias-label-secondary,#697386);white-space:nowrap}
.inloe-agents-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;color:var(--dsw-alias-label-secondary,#697386);word-break:break-all}
.inloe-agents-side{display:flex;flex-direction:column;gap:14px;min-width:0;position:sticky;top:16px}
.inloe-agents-open-wrap{display:flex;flex-direction:column;gap:6px}
.inloe-agents-open{display:flex;gap:6px;align-items:center}
.inloe-agents-open input{flex:1;min-width:0;box-sizing:border-box;padding:7px 9px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:8px;background:var(--dsw-alias-bg-primary,#fff);color:inherit;font:inherit;font-size:12px}
.inloe-agents-open input:focus{outline:2px solid #0f11152e;border-color:#0f1115}
.inloe-agents-open button{flex:none;padding:7px 11px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:12px;cursor:pointer}
@media(hover:hover){.inloe-agents-open button:hover{border-color:#0f111566}}
.inloe-agents-open button:disabled{opacity:.55;cursor:wait}
.inloe-agents-composer,.inloe-agents-task{display:flex;flex-direction:column;gap:12px;padding:16px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:14px;background:var(--dsw-alias-bg-primary,transparent)}
.inloe-agents-composer-head,.inloe-agents-task-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}
.inloe-agents-composer-head h2{margin:0 0 4px;font-size:15px;line-height:1.35}
.inloe-agents-desc{margin:0;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-agents-hint{margin:0;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-agents-empty{padding:18px;border:1px dashed var(--dsw-alias-line-regular,#d7deea);border-radius:12px;font-size:13px;line-height:1.6;color:var(--dsw-alias-label-secondary,#697386);text-align:center}
.inloe-agents-field{display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600}
.inloe-agents-field small{align-self:flex-start;font-weight:400;line-height:1.55;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-agents-field input,.inloe-agents-field textarea,.inloe-agents-field select{width:100%;box-sizing:border-box;padding:9px 10px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:8px;background:var(--dsw-alias-bg-primary,#fff);color:inherit;font:inherit;font-weight:400}
.inloe-agents-field input:focus,.inloe-agents-field textarea:focus,.inloe-agents-field select:focus{outline:2px solid #0f11152e;border-color:#0f1115}
.inloe-agents-field textarea{resize:vertical;min-height:96px;line-height:1.55}
.inloe-agents-field-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.inloe-agents-field-tools{display:flex;gap:6px}
.inloe-agents-field-tools button{padding:2px 8px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:6px;background:transparent;color:inherit;font:inherit;font-size:11px;font-weight:500;cursor:pointer}
@media(hover:hover){.inloe-agents-field-tools button:hover{border-color:#0f111566}}
.inloe-agents-field-tools button:disabled{opacity:.55;cursor:wait}
.inloe-agents-project-meta{display:flex;gap:5px;flex-wrap:wrap;font-weight:400}
.inloe-agents-project-meta span{padding:1px 7px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:999px;font-size:11px;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-agents-check{display:flex;align-items:flex-start;gap:8px;font-size:12px;font-weight:600;cursor:pointer}
.inloe-agents-check input{margin:2px 0 0;accent-color:var(--dsw-alias-label-primary,#0f1115)}
.inloe-agents-check span{display:flex;flex-direction:column;gap:2px}
.inloe-agents-check small{font-weight:400;line-height:1.5;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-agents-demos{display:flex;flex-direction:column;gap:6px}
.inloe-agents-demos>span{font-size:12px;font-weight:600}
.inloe-agents-demos>div{display:flex;flex-direction:column;gap:5px}
.inloe-agents-demos button{padding:6px 9px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:12px;line-height:1.45;text-align:left;cursor:pointer}
@media(hover:hover){.inloe-agents-demos button:hover{border-color:#0f111566}}
.inloe-agents-primary{padding:9px 16px;border:0;border-radius:9px;background:var(--dsw-alias-label-primary,#0f1115);color:var(--dsw-alias-bg-primary,#fff);font:inherit;font-size:13px;font-weight:600;cursor:pointer}
.inloe-agents-primary:disabled{opacity:.55;cursor:wait}
.inloe-agents-error{padding:8px 10px;border:1px solid #d13b5555;border-radius:8px;font-size:12px;line-height:1.55;color:#d13b55}
.inloe-agents-task-label{display:block;margin-bottom:3px;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-agents-state{flex:none;padding:2px 9px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:999px;font-size:11px;font-weight:600;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-agents-state.active{border-color:#2563eb66;color:#2563eb}
.inloe-agents-state.ok{border-color:#18a05866;color:#18a058}
.inloe-agents-state.error{border-color:#d13b5566;color:#d13b55}
.inloe-agents-activity{display:flex;flex-direction:column;gap:4px;padding:10px 12px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:10px;background:#0f111508}
.inloe-agents-activity-title{font-size:12px;font-weight:650}
.inloe-agents-activity-detail{font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary,#697386);word-break:break-word}
.inloe-agents-activity-meta{display:flex;gap:10px;flex-wrap:wrap;font-size:11px;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-agents-task-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.inloe-agents-task-actions button{padding:4px 11px;font-size:12px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:7px;background:transparent;color:inherit;font:inherit;cursor:pointer}
@media(hover:hover){.inloe-agents-task-actions button:hover{border-color:#0f111566}}
.inloe-agents-task-actions button:disabled{opacity:.55;cursor:wait}
.inloe-agents-task-actions small{font-size:12px;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-agents-notice{padding:8px 10px;border:1px solid #18a05855;border-radius:8px;font-size:12px;line-height:1.55;color:#18a058}
.inloe-agents-section-title{font-size:12px;font-weight:650}
.inloe-agents-approvals{display:flex;flex-direction:column;gap:8px}
.inloe-agents-approval{display:flex;flex-direction:column;gap:7px;padding:10px 11px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:10px}
.inloe-agents-approval.pending{border-color:#d9770655;background:#d9770608}
.inloe-agents-approval-head{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.inloe-agents-approval-reason{margin:0;font-size:12px;line-height:1.6;word-break:break-word}
.inloe-agents-approval-meta{font-size:11px;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-agents-approval textarea{width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:8px;background:var(--dsw-alias-bg-primary,#fff);color:inherit;font:inherit;font-size:12px;line-height:1.5;resize:vertical;min-height:52px}
.inloe-agents-approval textarea:focus{outline:2px solid #0f11152e;border-color:#0f1115}
.inloe-agents-approval textarea:disabled{opacity:.6}
.inloe-agents-approval-actions{display:flex;gap:8px}
.inloe-agents-approval-actions button{padding:5px 14px;border-radius:7px;background:transparent;font:inherit;font-size:12px;font-weight:600;cursor:pointer}
.inloe-agents-approval-actions button:disabled{opacity:.55;cursor:wait}
.inloe-agents-btn-approve{border:1px solid #18a05888;color:#18a058}
@media(hover:hover){.inloe-agents-btn-approve:hover{background:#18a05812}}
.inloe-agents-btn-reject{border:1px solid #d13b5588;color:#d13b55}
@media(hover:hover){.inloe-agents-btn-reject:hover{background:#d13b5512}}
.inloe-agents-badge-ok{border-color:#18a05866;color:#18a058}
.inloe-agents-badge-bad{border-color:#d13b5566;color:#d13b55}
.inloe-agents-result{display:flex;flex-direction:column;gap:4px}
.inloe-agents-json{margin:0;padding:11px 12px;max-height:320px;overflow:auto;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:9px;background:#0f111508;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.55;white-space:pre-wrap;word-break:break-word}
.inloe-agents-events{font-size:12px}
.inloe-agents-events summary{cursor:pointer;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-agents-events ul{display:flex;flex-direction:column;gap:7px;margin:9px 0 0;padding:0;list-style:none}
.inloe-agents-events li{display:flex;flex-direction:column;gap:3px;padding:8px 9px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:8px}
.inloe-agents-event-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
.inloe-agents-event-label{font-size:12px;font-weight:650}
.inloe-agents-event-at{flex:none;font-size:11px;color:var(--dsw-alias-label-secondary,#697386);white-space:nowrap}
.inloe-agents-event-detail{margin:0;font-size:11px;line-height:1.55;color:var(--dsw-alias-label-secondary,#697386);word-break:break-word}
.inloe-agents-thinking-btn{align-self:flex-start;padding:2px 8px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:6px;background:transparent;color:inherit;font:inherit;font-size:11px;cursor:pointer}
@media(hover:hover){.inloe-agents-thinking-btn:hover{border-color:#0f111566}}
.inloe-agents-thinking{margin:2px 0 0;padding:8px 9px;border-radius:7px;background:#0f111508;font-family:inherit;font-size:11px;line-height:1.6;white-space:pre-wrap;word-break:break-word}
.inloe-agents-layout.inloe-agents-single{grid-template-columns:minmax(0,1fr)}
.inloe-app-tabs{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0 0 14px}
.inloe-app-tabs button{padding:6px 12px;font-size:12px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:8px;background:transparent;color:inherit;font:inherit;cursor:pointer}
.inloe-app-tabs button.active{border-color:var(--dsw-alias-label-primary,#0f1115);font-weight:600}
@media(hover:hover){.inloe-app-tabs button:hover{border-color:#0f111566}}
.inloe-app-tabs button:disabled{opacity:.55;cursor:wait}
.inloe-app-tabs .inloe-app-refresh{margin-left:auto}
.inloe-app-toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:16px}
.inloe-app-search{flex:1;min-width:200px;box-sizing:border-box;padding:8px 10px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:8px;background:var(--dsw-alias-bg-primary,#fff);color:inherit;font:inherit;font-size:13px}
.inloe-app-search:focus{outline:2px solid #0f11152e;border-color:#0f1115}
.inloe-app-new{padding:8px 14px;border:0;border-radius:8px;background:var(--dsw-alias-label-primary,#0f1115);color:var(--dsw-alias-bg-primary,#fff);font:inherit;font-size:12px;font-weight:600;cursor:pointer}
.inloe-app-list{display:flex;flex-direction:column;gap:12px}
.inloe-app-card{display:flex;flex-direction:column;gap:10px;padding:16px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:14px;background:var(--dsw-alias-bg-primary,transparent)}
.inloe-app-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}
.inloe-app-head h3{margin:0 0 4px;font-size:15px}
.inloe-app-badges{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.inloe-app-meta{display:flex;gap:6px;flex-wrap:wrap;font-size:12px;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-app-meta span{padding:1px 8px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:999px}
.inloe-app-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.inloe-app-actions button{padding:5px 11px;font-size:12px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:8px;background:transparent;color:inherit;font:inherit;cursor:pointer}
.inloe-app-actions button.primary{border-color:var(--dsw-alias-label-primary,#0f1115);font-weight:600}
.inloe-app-actions button.danger{border-color:#d13b5588;color:#d13b55}
@media(hover:hover){.inloe-app-actions button:hover{border-color:#0f111566}}
.inloe-app-actions button:disabled{opacity:.55;cursor:wait}
.inloe-app-form{display:flex;flex-direction:column;gap:10px;padding:12px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:10px;background:#0f111508}
.inloe-app-form label{display:flex;flex-direction:column;gap:5px;font-size:12px;font-weight:600}
.inloe-app-form input,.inloe-app-form select{width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:8px;background:var(--dsw-alias-bg-primary,#fff);color:inherit;font:inherit;font-weight:400;font-size:12px}
.inloe-app-form input:focus,.inloe-app-form select:focus{outline:2px solid #0f11152e;border-color:#0f1115}
.inloe-app-form small{font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-app-logs pre{margin:0;padding:11px 12px;max-height:260px;overflow:auto;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:9px;background:#0f111508;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:1.55;white-space:pre-wrap;word-break:break-word}
/* 桌面端 Inloe 登录门：全屏遮罩，原生单色 */
.inloe-door{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;background:#f5f6f8;color:#0f1115}
.inloe-door-card{width:min(400px,100%);box-sizing:border-box;padding:36px 32px 28px;border:1px solid #e2e7f0;border-radius:16px;background:#fff;box-shadow:0 12px 40px #0f111514}
.inloe-door-title{margin:0 0 8px;font-size:24px;font-weight:700}
.inloe-door-subtitle{margin:0 0 26px;font-size:14px;line-height:1.6;color:#697386}
.inloe-door-form{display:flex;flex-direction:column;gap:14px}
.inloe-door-field{display:flex;flex-direction:column;gap:7px;font-size:13px;font-weight:600}
.inloe-door-field input{width:100%;padding:10px 11px;border:1px solid #d7deea;border-radius:8px;background:#fff;color:#0f1115;font:inherit;font-weight:400;box-sizing:border-box}
.inloe-door-field input:focus{outline:2px solid #0f11152e;border-color:#0f1115}
.inloe-door-error{min-height:18px;font-size:13px;color:#d13b55}
.inloe-door-submit{padding:11px 0;border:0;border-radius:9px;background:#0f1115;color:#fff;font:inherit;font-size:14px;font-weight:600;cursor:pointer}
.inloe-door-submit:disabled{opacity:.55;cursor:wait}
.inloe-door-foot{margin:18px 0 0;font-size:12px;color:#9aa4b2;text-align:center}
.inloe-agents-toolbar-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.inloe-agents-view-switch{display:inline-flex;padding:2px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:9px;gap:2px}
.inloe-agents-view-switch button{border:0!important;border-radius:7px!important;padding:4px 10px!important}
.inloe-agents-view-switch button.active{background:var(--dsw-alias-label-primary,#0f1115);color:var(--dsw-alias-bg-primary,#fff)}
/* 快捷任务面板 */
.inloe-qr{display:grid;grid-template-columns:260px minmax(0,1fr);gap:16px;align-items:start}
.inloe-qr-list,.inloe-qr-main{border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:14px;background:var(--dsw-alias-bg-primary,transparent);padding:14px;min-width:0;box-sizing:border-box}
.inloe-qr-list-head{display:flex;flex-direction:column;gap:8px;margin-bottom:10px}
.inloe-qr-list-head h3{margin:0;font-size:14px}
.inloe-qr input,.inloe-qr select,.inloe-qr textarea{box-sizing:border-box;padding:7px 9px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:8px;background:var(--dsw-alias-bg-primary,#fff);color:inherit;font:inherit;font-size:12px;line-height:1.45;width:100%}
.inloe-qr input:focus,.inloe-qr select:focus,.inloe-qr textarea:focus{outline:2px solid #0f11152e;border-color:#0f1115}
.inloe-qr input[type=file]{width:auto;max-width:220px;padding:4px 6px}
.inloe-qr textarea{resize:vertical;min-height:72px}
.inloe-qr select:disabled,.inloe-qr input:disabled,.inloe-qr textarea:disabled{opacity:.6}
.inloe-qr button{font:inherit;font-size:12px;cursor:pointer;border-radius:8px;border:1px solid var(--dsw-alias-line-regular,#d7deea);background:transparent;color:inherit;padding:6px 11px;box-sizing:border-box}
@media(hover:hover){.inloe-qr button:hover{border-color:#0f111566}}
.inloe-qr button:disabled{opacity:.55;cursor:not-allowed}
.inloe-qr-caps{display:flex;flex-direction:column;gap:6px;max-height:calc(100vh - 280px);overflow:auto}
.inloe-qr-cap{display:flex;flex-direction:column;gap:5px;width:100%;text-align:left;padding:10px 11px!important;border-radius:11px!important;background:transparent}
.inloe-qr-cap.active{border-color:var(--dsw-alias-label-primary,#0f1115);box-shadow:inset 0 0 0 1px var(--dsw-alias-label-primary,#0f1115)}
.inloe-qr-cap-top{display:flex;align-items:center;justify-content:space-between;gap:6px}
.inloe-qr-cap-top b{font-size:13px;font-weight:650;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.inloe-qr-cap-sub{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
.inloe-qr-cap-desc{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary,#697386);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.inloe-qr-badge{flex:none;padding:1px 7px;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:999px;font-size:10px;line-height:1.5;color:var(--dsw-alias-label-secondary,#697386);white-space:nowrap}
.inloe-qr-badge.req{border-color:#d13b5566;color:#d13b55}
.inloe-qr-badge.opt{border-color:var(--dsw-alias-line-regular,#d7deea)}
.inloe-qr-badge.inloe-qr-autonomy{background:var(--dsw-alias-label-primary,#0f1115);border-color:var(--dsw-alias-label-primary,#0f1115);color:var(--dsw-alias-bg-primary,#fff)}
.inloe-qr-family-bbmg{border-color:#d99a2b66;color:#b47712}
.inloe-qr-family-solution{border-color:#18a05866;color:#18a058}
.inloe-qr-family-app-workshop{border-color:#3b82f666;color:#2563eb}
.inloe-qr-state-ok{border-color:#18a05866;color:#18a058}
.inloe-qr-state-bad{border-color:#d13b5566;color:#d13b55}
.inloe-qr-state-warn{border-color:#d99a2b66;color:#b47712}
.inloe-qr-state-active{border-color:#3b82f666;color:#2563eb}
.inloe-qr-need{font-size:10px;color:var(--dsw-alias-label-secondary,#697386);border:1px dashed var(--dsw-alias-line-regular,#d7deea);border-radius:999px;padding:1px 6px}
.inloe-qr-hint,.inloe-qr-muted{font-size:11px;line-height:1.55;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-qr-muted{margin:0}
.inloe-qr-empty{padding:18px;border:1px dashed var(--dsw-alias-line-regular,#d7deea);border-radius:12px;font-size:13px;line-height:1.6;color:var(--dsw-alias-label-secondary,#697386);text-align:center}
.inloe-qr-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.inloe-qr-title{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.inloe-qr-title h2{margin:0;font-size:17px;line-height:1.35}
.inloe-qr-summary{margin:6px 0 0;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-qr-tags{display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-top:7px}
.inloe-qr-chip{padding:1px 7px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:999px;font-size:10px;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-qr-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;color:var(--dsw-alias-label-secondary,#697386);word-break:break-all}
.inloe-qr-entry{flex:none;font-size:12px;color:inherit;text-decoration:none;border:1px solid var(--dsw-alias-line-regular,#d7deea);border-radius:8px;padding:5px 10px}
@media(hover:hover){.inloe-qr-entry:hover{border-color:#0f111566}}
.inloe-qr-hint-bar{margin-top:10px;padding:8px 10px;border-radius:9px;background:var(--dsw-alias-interactive-bg-hover,#f5f7fb);font-size:11px;line-height:1.6;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-qr-flash{margin-top:10px;padding:8px 10px;border-radius:9px;font-size:12px;line-height:1.5;border:1px solid var(--dsw-alias-line-regular,#d7deea)}
.inloe-qr-flash.ok{border-color:#18a05866;color:#18a058}
.inloe-qr-flash.err{border-color:#d13b5566;color:#d13b55}
.inloe-qr-error{margin-top:10px;padding:8px 10px;border-radius:9px;border:1px solid #d13b5566;color:#d13b55;font-size:12px;line-height:1.5}
.inloe-qr-section{margin-top:14px;display:flex;flex-direction:column;gap:12px}
.inloe-qr-section h4,.inloe-qr-acceptance h4{margin:0 0 8px;font-size:13px}
.inloe-qr-field{display:flex;flex-direction:column;gap:6px}
.inloe-qr-label{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12px;font-weight:600}
.inloe-qr-project-row{display:flex;align-items:center;gap:8px}
.inloe-qr-project-row select{flex:1;min-width:0}
.inloe-qr-link-btn{border:0!important;background:transparent!important;color:var(--dsw-alias-label-primary,#0f1115);padding:4px 6px!important;text-decoration:underline;text-underline-offset:2px}
.inloe-qr-field-hint{font-size:11px;line-height:1.55;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-qr-create-box{margin-top:6px;padding:10px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:10px;display:flex;flex-direction:column;gap:8px}
.inloe-qr-create-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.inloe-qr-create-row input{flex:1;min-width:120px}
.inloe-qr-upload-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.inloe-qr-file-picked{display:inline-flex;align-items:center;gap:4px;font-size:11px;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-qr-acceptance{margin-top:14px;padding:10px 12px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:10px}
.inloe-qr-acceptance ul{margin:0;padding-left:18px;font-size:11px;line-height:1.7;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-qr-missing{margin-top:12px;padding:11px 12px;border:1px solid #d99a2b66;border-radius:10px;background:#d99a2b0a;display:flex;flex-direction:column;gap:8px}
.inloe-qr-missing-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px}
.inloe-qr-spacer{flex:1}
.inloe-qr-missing-row{display:flex;align-items:center;gap:10px;padding-top:8px;border-top:1px solid #d99a2b33}
.inloe-qr-missing-info{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}
.inloe-qr-missing-info b{font-size:12px}
.inloe-qr-missing-reason{font-size:10px;color:#b47712}
.inloe-qr-missing-suggestion{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-qr-suggest-btn{flex:none;border-color:#0f111566!important;padding:5px 10px!important}
.inloe-qr-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:14px}
.inloe-qr-primary{background:var(--dsw-alias-label-primary,#0f1115)!important;border-color:var(--dsw-alias-label-primary,#0f1115)!important;color:var(--dsw-alias-bg-primary,#fff)!important;padding:7px 15px!important;font-weight:600}
.inloe-qr-danger{border-color:#d13b5566!important;color:#d13b55!important;padding:7px 13px!important}
.inloe-qr-task{margin-top:14px;padding:12px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:12px;display:flex;flex-direction:column;gap:10px}
.inloe-qr-task-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.inloe-qr-task-id-wrap{display:flex;align-items:center;gap:6px;min-width:0}
.inloe-qr-progress{display:flex;align-items:center;gap:8px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary,#697386)}
.inloe-qr-pulse{width:8px;height:8px;border-radius:50%;background:#18a058;flex:none;animation:inloe-qr-pulse 1.2s ease-in-out infinite}
@keyframes inloe-qr-pulse{0%,100%{opacity:.35;transform:scale(.85)}50%{opacity:1;transform:scale(1.1)}}
.inloe-qr-result{display:flex;flex-direction:column;gap:10px}
.inloe-qr-validation{padding:10px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:10px;display:flex;flex-direction:column;gap:5px}
.inloe-qr-validation-title{font-size:12px;font-weight:650}
.inloe-qr-check-row{display:flex;align-items:baseline;gap:7px;flex-wrap:wrap;font-size:11px}
.inloe-qr-check-row.failed{color:#d13b55}
.inloe-qr-check-icon{font-weight:700;color:#18a058}
.inloe-qr-check-row.failed .inloe-qr-check-icon{color:#d13b55}
.inloe-qr-check-label{font-weight:600}
.inloe-qr-result-card{padding:10px 12px;border:1px solid var(--dsw-alias-line-regular,#e2e7f0);border-radius:10px}
.inloe-qr-result-card h5{margin:0 0 6px;font-size:12px}
.inloe-qr-result-card p{margin:0;font-size:12px;line-height:1.65}
.inloe-qr-result-card ul,.inloe-qr-result-card ol{margin:0;padding-left:18px;font-size:12px;line-height:1.7}
.inloe-qr-citations{display:flex;gap:5px;flex-wrap:wrap}
.inloe-qr-json{margin:0;padding:10px;border-radius:9px;background:var(--dsw-alias-interactive-bg-hover,#f5f7fb);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:1.55;white-space:pre-wrap;word-break:break-word;max-height:360px;overflow:auto}
.inloe-qr-raw summary{font-size:11px;color:var(--dsw-alias-label-secondary,#697386);cursor:pointer}
.inloe-qr-raw[open] summary{margin-bottom:6px}
@media(max-width:820px){.inloe-qr{grid-template-columns:1fr}.inloe-qr-caps{max-height:none}}
@media(max-width:720px){.inloe-form-grid,.inloe-summary-grid{grid-template-columns:1fr}.inloe-settings-section{padding:17px}.inloe-panel{padding:26px 18px}.inloe-agents-layout{grid-template-columns:1fr}.inloe-agents-side{position:static}}
@media(max-width:960px){.inloe-agents-layout{grid-template-columns:1fr}.inloe-agents-side{position:static}}
`;

export function ensureStyles(): void {
  if (document.querySelector('style[data-inloe]')) return;
  const element = document.createElement('style');
  element.dataset.inloe = 'true';
  element.textContent = styles;
  document.head.appendChild(element);
}
