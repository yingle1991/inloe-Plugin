export interface LoginSettings {
  enabled: boolean;
  /** Inloe Java 认证服务地址：校验账号密码并签发用户令牌。 */
  authUrl: string;
  /** 招采网关地址：凭用户令牌调用工具、记忆与扩展包。 */
  gatewayUrl: string;
  sessionHours: number;
  title: string;
  subtitle: string;
}

export type StoredLoginSettings = LoginSettings;

export interface MenuSettings {
  id: string;
  label: string;
  description: string;
  visible: boolean;
  order: number;
}

export interface SidebarSettings {
  brandName: string;
  logoUrl: string;
  showBrandName: boolean;
  showWorkspaces: boolean;
  menus: MenuSettings[];
}

export interface MemorySettings {
  /** 根据对话自动汇总长期记忆（需登录控制与用户记忆开关同时启用）。 */
  autoSummarize: boolean;
}

export interface InloeSettings {
  login: LoginSettings;
  sidebar: SidebarSettings;
  memory: MemorySettings;
}

export type StoredInloeSettings = InloeSettings;

export interface InloeContext {
  login: {
    enabled: boolean;
    title: string;
    subtitle: string;
  };
  sidebar: SidebarSettings;
}

export interface SettingsUpdate {
  login: LoginSettings;
  sidebar: SidebarSettings;
  memory: MemorySettings;
}

export const DEFAULT_SETTINGS: StoredInloeSettings = {
  login: {
    enabled: false,
    authUrl: 'http://127.0.0.1:18081',
    gatewayUrl: 'http://127.0.0.1:8710',
    sessionHours: 12,
    title: '登录 Inloe',
    subtitle: '请输入 Inloe 账号以继续使用 DSH',
  },
  sidebar: {
    brandName: 'Inloe',
    logoUrl: '',
    showBrandName: true,
    showWorkspaces: true,
    menus: [
      {
        id: 'inloe-overview',
        label: 'Inloe 概览',
        description: '查看登录控制、左侧栏配置与网关状态。',
        visible: true,
        order: 10,
      },
      {
        id: 'inloe-agents',
        label: 'AI 员工',
        description: '选择数字员工，在插件内直接创建任务并查看结果。',
        visible: true,
        order: 20,
      },
      {
        id: 'inloe-app-workshop',
        label: '应用工坊',
        description: '与应用工坊工程师对话创建应用，自动部署到容器并处理审批。',
        visible: true,
        order: 30,
      },
      {
        id: 'inloe-apps',
        label: '我的应用',
        description: '查看已部署应用，打开访问、切换权限或继续修改。',
        visible: true,
        order: 40,
      },
    ],
  },
  memory: {
    autoSummarize: false,
  },
};

export function publicSettings(settings: StoredInloeSettings): InloeSettings {
  return structuredClone(settings);
}

function objectValue(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${name} 必须是对象`);
  }
  return value as Record<string, unknown>;
}

function stringValue(
  value: unknown,
  name: string,
  min: number,
  max: number
): string {
  if (typeof value !== 'string') throw new Error(`${name} 必须是字符串`);
  const result = value.trim();
  if (result.length < min || result.length > max) {
    throw new Error(`${name} 长度应为 ${min}-${max} 个字符`);
  }
  return result;
}

function booleanValue(value: unknown, name: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`${name} 必须是布尔值`);
  return value;
}

function sessionHoursValue(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > 168
  ) {
    throw new Error('会话有效期必须是 1-168 小时的整数');
  }
  return value;
}

function httpUrlValue(value: unknown, name: string): string {
  const url = stringValue(value, name, 7, 2048);
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`${name}格式无效`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`${name}仅支持 HTTP 或 HTTPS`);
  }
  return parsed.href.replace(/\/+$/, '');
}

function logoUrlValue(value: unknown): string {
  const url = stringValue(value, 'Logo URL', 0, 2048);
  if (!url) return '';
  // 站内绝对路径由本插件同源直出，
  // 跨机部署不必依赖门户或外网可达
  if (url.startsWith('/')) {
    if (url.startsWith('//') || url.includes('\\')) {
      throw new Error('Logo 站内路径需以单个 / 开头');
    }
    return url;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Logo URL 格式无效');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Logo URL 仅支持 HTTP 或 HTTPS');
  }
  return parsed.href;
}

function loginValue(value: unknown): LoginSettings {
  const input = objectValue(value, '登录配置');
  return {
    enabled: booleanValue(input.enabled, '登录开关'),
    authUrl: httpUrlValue(input.authUrl, '认证服务地址'),
    gatewayUrl: httpUrlValue(input.gatewayUrl, '网关地址'),
    sessionHours: sessionHoursValue(input.sessionHours),
    title: stringValue(input.title, '登录标题', 1, 60),
    subtitle: stringValue(input.subtitle, '登录副标题', 0, 120),
  };
}

function sidebarValue(value: unknown): SidebarSettings {
  const input = objectValue(value, '左侧栏配置');
  if (!Array.isArray(input.menus)) throw new Error('菜单配置必须是数组');
  const expectedIds = new Set(
    DEFAULT_SETTINGS.sidebar.menus.map((item) => item.id)
  );
  const parsed = new Map<string, MenuSettings>();
  for (const raw of input.menus) {
    const item = objectValue(raw, '菜单项');
    const id = stringValue(item.id, '菜单 ID', 1, 64);
    if (!expectedIds.has(id)) continue; // 旧版已合并/移除的菜单项直接丢弃
    if (parsed.has(id)) throw new Error(`菜单 ID 重复：${id}`);
    if (
      typeof item.order !== 'number' ||
      !Number.isInteger(item.order) ||
      item.order < -1000 ||
      item.order > 1000
    ) {
      throw new Error('菜单排序必须是 -1000 至 1000 的整数');
    }
    parsed.set(id, {
      id,
      label: stringValue(item.label, '菜单名称', 1, 30),
      description: stringValue(item.description, '菜单说明', 0, 200),
      visible: booleanValue(item.visible, '菜单显示状态'),
      order: item.order,
    });
  }
  // 新版本新增的菜单项按默认值补齐，兼容旧版已落盘配置
  const menus = DEFAULT_SETTINGS.sidebar.menus.map(
    (item) => parsed.get(item.id) ?? structuredClone(item)
  );
  return {
    brandName: stringValue(input.brandName, '品牌名称', 1, 40),
    logoUrl: logoUrlValue(input.logoUrl),
    showBrandName: booleanValue(input.showBrandName, '品牌名称显示状态'),
    showWorkspaces: booleanValue(input.showWorkspaces, '工作区显示状态'),
    menus,
  };
}

function memoryValue(value: unknown): MemorySettings {
  const input = objectValue(value, '记忆配置');
  return {
    autoSummarize: booleanValue(input.autoSummarize, '自动汇总开关'),
  };
}

export function parseSidebarUpdate(value: unknown): SidebarSettings {
  return sidebarValue(value);
}

export function parseSettingsUpdate(value: unknown): SettingsUpdate {
  const input = objectValue(value, '配置');
  return {
    login: loginValue(input.login),
    sidebar: sidebarValue(input.sidebar),
    memory: memoryValue(input.memory),
  };
}

export function parseStoredSettings(value: unknown): StoredInloeSettings {
  const input = objectValue(value, '配置');
  const rawLogin = objectValue(input.login, '登录配置');
  // 旧版本配置曾存本地密码哈希；网关模式下忽略该字段，缺地址时回退默认值。
  const login = loginValue({
    ...rawLogin,
    authUrl: rawLogin.authUrl ?? DEFAULT_SETTINGS.login.authUrl,
    gatewayUrl: rawLogin.gatewayUrl ?? DEFAULT_SETTINGS.login.gatewayUrl,
  });
  // 旧版配置无记忆段时按默认值补齐
  const memory =
    input.memory === undefined
      ? structuredClone(DEFAULT_SETTINGS.memory)
      : memoryValue(input.memory);
  return { login, sidebar: sidebarValue(input.sidebar), memory };
}
