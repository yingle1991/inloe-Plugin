import { promises as fs } from 'node:fs';
import path from 'node:path';

import { dshHomePath } from './gateway-session';

/** Gateway tool bridge plugin and the procurement skill it ships. */
const PLUGIN_NAME = 'dsh-zc-gateway';
const SKILL_NAME = 'zc-procurement';
const DISABLED_DIR = '.disabled';

const HEALTH_TIMEOUT_MS = 3000;

export interface PluginStatus {
  installed: boolean;
  version: string | null;
  profile: string | null;
  config: {
    url?: string;
    sessionFile?: string;
    retryDelayMs?: string;
    maxAttempts?: string;
  } | null;
}

export interface SkillStatus {
  name: string;
  root: string;
  activePath: string;
  installed: boolean;
  enabled: boolean;
  linked: boolean;
  linkTarget: string | null;
  broken: boolean;
}

export interface HealthStatus {
  url: string;
  ok: boolean;
  status?: string;
  latencyMs?: number;
  error?: string;
}

export interface SessionFileStatus {
  exists: boolean;
  username: string | null;
  name: string | null;
  role: string | null;
  dept: string | null;
  expiresAt: number | null;
  expired: boolean | null;
}

export interface GatewayOpsStatus {
  plugin: PluginStatus;
  skill: SkillStatus;
  health: HealthStatus;
  sessionFile: SessionFileStatus;
}

function skillsRoot(): string {
  return path.join(dshHomePath(), 'skills');
}

/** Locate the DSH profile that installed inloe (first match wins). */
async function findProfileDir(): Promise<string | null> {
  const profilesRoot = path.join(dshHomePath(), 'profiles');
  let names: string[];
  try {
    names = await fs.readdir(profilesRoot);
  } catch {
    return null;
  }
  for (const name of names) {
    const manifestPath = path.join(profilesRoot, name, 'package.json');
    let manifest: { dependencies?: Record<string, string> };
    try {
      manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as {
        dependencies?: Record<string, string>;
      };
    } catch {
      continue;
    }
    if (manifest.dependencies && 'inloe' in manifest.dependencies) {
      return path.join(profilesRoot, name);
    }
  }
  return null;
}

/**
 * Extract the `- id: zc-gateway / config:` block from the profile patch file.
 * Deliberately tiny: the file is host-authored, so a line-based scan over one
 * controlled block is enough; anything unexpected yields null.
 */
async function readPluginPatchConfig(
  profileDir: string | null
): Promise<PluginStatus['config']> {
  if (!profileDir) return null;
  let text: string;
  try {
    text = await fs.readFile(path.join(profileDir, 'cordis.patch.yml'), 'utf8');
  } catch {
    return null;
  }
  const lines = text.split('\n');
  let inBlock = false;
  const config: NonNullable<PluginStatus['config']> = {};
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    if (/^- id:\s*zc-gateway\s*$/.test(line)) {
      inBlock = true;
      continue;
    }
    if (!inBlock) continue;
    if (line.startsWith('- ')) break;
    const match = /^\s{4,}([\w-]+):\s*(.*)$/.exec(line);
    if (!match) continue;
    const value = match[2].replace(/^['"]|['"]$/g, '').trim();
    if (value === '') continue;
    const key = match[1];
    if (
      key === 'url' ||
      key === 'sessionFile' ||
      key === 'retryDelayMs' ||
      key === 'maxAttempts'
    ) {
      config[key] = value;
    }
  }
  return Object.keys(config).length > 0 ? config : null;
}

async function readPluginStatus(): Promise<PluginStatus> {
  const profile = await findProfileDir();
  let installed = false;
  let version: string | null = null;
  if (profile) {
    const packageJson = path.join(
      profile,
      'node_modules',
      PLUGIN_NAME,
      'package.json'
    );
    try {
      const manifest = JSON.parse(await fs.readFile(packageJson, 'utf8')) as {
        version?: string;
      };
      installed = true;
      version = manifest.version ?? null;
    } catch {
      installed = false;
    }
  }
  return {
    installed,
    version,
    profile,
    config: await readPluginPatchConfig(profile),
  };
}

async function lstatQuiet(
  p: string
): Promise<Awaited<ReturnType<typeof fs.lstat>> | null> {
  try {
    return await fs.lstat(p);
  } catch {
    return null;
  }
}

async function readSkillStatus(): Promise<SkillStatus> {
  const root = skillsRoot();
  const activePath = path.join(root, SKILL_NAME);
  const disabledPath = path.join(root, DISABLED_DIR, SKILL_NAME);
  const active = await lstatQuiet(activePath);
  const disabled = await lstatQuiet(disabledPath);
  const linked =
    (active?.isSymbolicLink() ?? false) ||
    (disabled?.isSymbolicLink() ?? false);
  let linkTarget: string | null = null;
  let broken = false;
  const linkPath = active?.isSymbolicLink()
    ? activePath
    : disabled?.isSymbolicLink()
      ? disabledPath
      : null;
  if (linkPath) {
    try {
      const target = await fs.readlink(linkPath);
      const real = await fs.realpath(
        path.resolve(path.dirname(linkPath), target)
      );
      linkTarget = real;
      const stat = await fs.stat(path.join(real, 'SKILL.md'));
      broken = !stat.isFile();
    } catch {
      broken = true;
    }
  }
  return {
    name: SKILL_NAME,
    root,
    activePath,
    installed: active !== null || disabled !== null,
    enabled: active !== null,
    linked,
    linkTarget,
    broken,
  };
}

async function probeHealth(urlHint: string | undefined): Promise<HealthStatus> {
  const target = urlHint?.trim() ? urlHint : 'http://127.0.0.1:8710';
  let healthUrl: string;
  try {
    const parsed = new URL(target);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { url: target, ok: false, error: '网关地址仅支持 http/https' };
    }
    healthUrl = new URL('/health', parsed.origin).toString();
  } catch {
    return { url: target, ok: false, error: '网关地址不是合法 URL' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
  const start = Date.now();
  try {
    const response = await fetch(healthUrl, { signal: controller.signal });
    const latencyMs = Date.now() - start;
    let healthy = false;
    try {
      const body = (await response.json()) as { status?: unknown };
      healthy = body.status === 'ok';
    } catch {
      healthy = false;
    }
    return {
      url: healthUrl,
      ok: response.ok && healthy,
      status: String(response.status),
      latencyMs,
    };
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError';
    return {
      url: healthUrl,
      ok: false,
      latencyMs: Date.now() - start,
      error: aborted
        ? `超过 ${HEALTH_TIMEOUT_MS}ms 未响应`
        : (error as Error).message,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function readSessionFileStatus(
  sessionFile: string | undefined
): Promise<SessionFileStatus> {
  const filePath = sessionFile?.trim();
  if (!filePath) {
    return {
      exists: false,
      username: null,
      name: null,
      role: null,
      dept: null,
      expiresAt: null,
      expired: null,
    };
  }
  try {
    const raw = JSON.parse(await fs.readFile(filePath, 'utf8')) as {
      identity?: Record<string, unknown>;
      expires_at?: number;
    };
    const identity = raw.identity ?? {};
    const expiresAt =
      typeof raw.expires_at === 'number' ? raw.expires_at : null;
    return {
      exists: true,
      username:
        typeof identity.username === 'string' ? identity.username : null,
      name: typeof identity.name === 'string' ? identity.name : null,
      role: typeof identity.role === 'string' ? identity.role : null,
      dept: typeof identity.dept === 'string' ? identity.dept : null,
      expiresAt,
      expired: expiresAt === null ? null : Date.now() / 1000 >= expiresAt,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {
        exists: false,
        username: null,
        name: null,
        role: null,
        dept: null,
        expiresAt: null,
        expired: null,
      };
    }
    throw error;
  }
}

export async function collectGatewayOpsStatus(
  gatewayUrl: string
): Promise<GatewayOpsStatus> {
  const plugin = await readPluginStatus();
  const skill = await readSkillStatus();
  const health = await probeHealth(plugin.config?.url ?? gatewayUrl);
  const sessionFile = await readSessionFileStatus(plugin.config?.sessionFile);
  return { plugin, skill, health, sessionFile };
}

export type SkillAction = 'enable' | 'disable' | 'sync';

export interface SkillActionResult {
  action: SkillAction;
  ok: boolean;
  message: string;
  skill: SkillStatus;
}

async function pluginSkillSourceDir(): Promise<string | null> {
  const profile = await findProfileDir();
  if (!profile) return null;
  const source = path.join(
    profile,
    'node_modules',
    PLUGIN_NAME,
    'skill',
    SKILL_NAME
  );
  try {
    const stat = await fs.stat(source);
    return stat.isDirectory() ? source : null;
  } catch {
    return null;
  }
}

async function copySkillFiles(source: string, target: string): Promise<void> {
  await fs.mkdir(target, { recursive: true });
  for (const name of ['SKILL.md', 'zc_call.py']) {
    const from = path.join(source, name);
    try {
      await fs.copyFile(from, path.join(target, name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
}

export async function applySkillAction(
  action: SkillAction
): Promise<SkillActionResult> {
  const root = skillsRoot();
  const activePath = path.join(root, SKILL_NAME);
  const disabledPath = path.join(root, DISABLED_DIR, SKILL_NAME);
  const active = await lstatQuiet(activePath);
  const disabled = await lstatQuiet(disabledPath);

  const result = async (message: string): Promise<SkillActionResult> => ({
    action,
    ok: true,
    message,
    skill: await readSkillStatus(),
  });

  if (action === 'enable') {
    if (active) return result('技能已是启用状态');
    if (!disabled) {
      const source = await pluginSkillSourceDir();
      if (source) {
        await copySkillFiles(source, activePath);
        return result(`已从 ${PLUGIN_NAME} 重新安装并启用技能`);
      }
      throw new Error('技能未安装且未找到插件包，请先安装 dsh-zc-gateway 插件');
    }
    await fs.rename(disabledPath, activePath);
    return result('技能已启用（DSH 热加载，立即生效）');
  }

  if (action === 'disable') {
    if (!active) return result('技能已是停用状态');
    await fs.mkdir(path.join(root, DISABLED_DIR), { recursive: true });
    await fs.rename(activePath, disabledPath);
    return result('技能已停用（DSH 热加载，立即生效）');
  }

  // sync
  const source = await pluginSkillSourceDir();
  if (!source) {
    throw new Error(
      '未找到 dsh-zc-gateway 插件包中的技能目录，请确认插件已安装'
    );
  }
  if (active?.isSymbolicLink()) {
    return result('符号链接安装，始终跟随插件源码，无需同步');
  }
  await copySkillFiles(source, activePath);
  return result('已从插件包同步 SKILL.md 与 zc_call.py');
}
