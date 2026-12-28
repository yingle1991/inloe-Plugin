import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

import type { Context } from '@deepseek-ai/cordis';

import { GatewayClient } from './gateway';
import { dshHomePath } from './gateway-session';

export type PackageKind = 'plugin' | 'skill';

/** 网关扩展目录条目（/packages/v1/list 单项，已规范化）。 */
export interface CatalogEntry {
  kind: PackageKind;
  name: string;
  version: string;
  description: string;
  managed: boolean;
  size: number;
  sha256: string;
  uploadedAt: string;
}

/** 合并网关目录与本地已装状态后的客户端视图。 */
export interface PackageView {
  kind: PackageKind;
  name: string;
  /** 本地已装版本（未装为 null）。 */
  version: string | null;
  /** 网关可装版本（不在目录为 null）。 */
  catalogVersion: string | null;
  description: string;
  managed: boolean;
  installed: boolean;
  enabled: boolean;
  inCatalog: boolean;
  removable: boolean;
  updateAvailable: boolean;
}

export interface PackageActionResult {
  kind: PackageKind;
  name: string;
  action: 'install' | 'remove' | 'toggle';
  ok: boolean;
  message: string;
  application: string;
}

export class PackageError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

/** DSH pluginManager 服务的最小结构类型（web 环境无此服务，静默降级）。 */
interface BundleInfoLike {
  name: string;
  version?: string;
  enabled: boolean;
  installed: boolean;
  removable: boolean;
  description?: string;
  availability?: string;
}

interface ChangeResultLike {
  application: string;
  error?: { message?: string; code?: string };
}

interface PluginManagerLike {
  listBundles(): Promise<BundleInfoLike[]>;
  installBundle(
    spec: string,
    options?: {
      expected?: { name: string; version: string };
      enabled?: boolean;
    }
  ): Promise<ChangeResultLike>;
  setBundleEnabled(name: string, enabled: boolean): Promise<ChangeResultLike>;
  removeBundle(name: string): Promise<ChangeResultLike>;
}

interface LocalState {
  installed: boolean;
  enabled: boolean;
  removable: boolean;
  version: string | null;
  description: string;
}

const DISABLED_DIR = '.disabled';
const TAR_BLOCK = 512;
const MAX_EXTRACT_BYTES = 50 * 1024 * 1024;

function skillsRoot(): string {
  return path.join(dshHomePath(), 'skills');
}

function normalizeCatalog(raw: unknown): CatalogEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: CatalogEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const spec = item as Record<string, unknown>;
    const name = typeof spec.name === 'string' ? spec.name.trim() : '';
    if (!name) continue;
    entries.push({
      kind: spec.kind === 'skill' ? 'skill' : 'plugin',
      name,
      version: typeof spec.version === 'string' ? spec.version : '0.0.0',
      description: typeof spec.description === 'string' ? spec.description : '',
      managed: spec.managed === true,
      size: typeof spec.size === 'number' ? spec.size : 0,
      sha256: typeof spec.sha256 === 'string' ? spec.sha256 : '',
      uploadedAt: typeof spec.uploaded_at === 'string' ? spec.uploaded_at : '',
    });
  }
  return entries;
}

function parseFrontmatter(text: string): {
  description?: string;
  version?: string;
} {
  if (!text.startsWith('---')) return {};
  const end = text.indexOf('\n---', 3);
  if (end === -1) return {};
  const out: { description?: string; version?: string } = {};
  for (const line of text.slice(3, end).split('\n')) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    if (key !== 'description' && key !== 'version') continue;
    out[key] = line
      .slice(idx + 1)
      .trim()
      .replace(/^['"]|['"]$/g, '');
  }
  return out;
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/** 扫描本地技能目录（启用 + 停用），以目录名为技能名。 */
async function scanSkills(): Promise<
  Array<{ name: string; enabled: boolean } & LocalState>
> {
  const root = skillsRoot();
  const result: Array<{ name: string; enabled: boolean } & LocalState> = [];
  const readDir = async (dir: string, enabled: boolean): Promise<void> => {
    let names: string[];
    try {
      names = await fs.readdir(dir);
    } catch {
      return;
    }
    for (const name of names) {
      if (name.startsWith('.')) continue;
      const skillDir = path.join(dir, name);
      let stat;
      try {
        stat = await fs.stat(skillDir);
      } catch {
        continue;
      }
      if (!stat.isDirectory()) continue;
      let meta: { description?: string; version?: string } = {};
      try {
        meta = parseFrontmatter(
          await fs.readFile(path.join(skillDir, 'SKILL.md'), 'utf8')
        );
      } catch {
        continue;
      }
      result.push({
        name,
        enabled,
        installed: true,
        removable: true,
        version: meta.version ?? null,
        description: meta.description ?? '',
      });
    }
  };
  await readDir(root, true);
  await readDir(path.join(root, DISABLED_DIR), false);
  return result;
}

function tarString(buf: Buffer, offset: number, length: number): string {
  const slice = buf.subarray(offset, offset + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? length : end).toString('utf8');
}

function tarOctal(buf: Buffer, offset: number, length: number): number {
  const text = tarString(buf, offset, length).trim();
  return text ? parseInt(text, 8) || 0 : 0;
}

/** 安全解压 tgz 到目标目录：拒绝绝对路径/.. 穿越，跳过链接，限制总大小。 */
async function extractTgz(raw: Buffer, targetDir: string): Promise<void> {
  let data: Buffer;
  try {
    data = gunzipSync(raw);
  } catch {
    throw new PackageError('扩展包不是有效的 gzip', 400);
  }
  await fs.mkdir(targetDir, { recursive: true });
  let offset = 0;
  let total = 0;
  while (offset + TAR_BLOCK <= data.length) {
    const header = data.subarray(offset, offset + TAR_BLOCK);
    if (header.every((byte) => byte === 0)) break;
    const name = tarString(header, 0, 100);
    const prefix = tarString(header, 345, 155);
    const size = tarOctal(header, 124, 12);
    const typeflag = String.fromCharCode(header[156] || 0x30);
    offset += TAR_BLOCK;
    const fullName = prefix ? `${prefix}/${name}` : name;
    const normalized = path.normalize(fullName);
    if (
      path.isAbsolute(normalized) ||
      normalized.split(path.sep).includes('..')
    ) {
      throw new PackageError('扩展包含非法路径', 400);
    }
    const dest = path.join(targetDir, normalized);
    if (typeflag === '5') {
      await fs.mkdir(dest, { recursive: true });
    } else if (typeflag === '0' || typeflag === '\0' || typeflag === '7') {
      total += size;
      if (total > MAX_EXTRACT_BYTES) {
        throw new PackageError('扩展包解压后超过 50 MiB 上限', 400);
      }
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, data.subarray(offset, offset + size));
    }
    offset += Math.ceil(size / TAR_BLOCK) * TAR_BLOCK;
  }
}

/**
 * 扩展目录服务：拉取网关扩展仓库目录，受管扩展自动安装并锁定，
 * 提供插件（pluginManager）与技能（filesystem 热加载）的安装/卸载/启停。
 */
export class PackagesService {
  private catalog: CatalogEntry[] = [];
  private readonly managedFailures = new Map<string, string>();

  constructor(private readonly ctx: Context) {}

  private optionalService<T>(name: string): T | undefined {
    try {
      return (this.ctx as unknown as { get(name: string): T }).get(name);
    } catch {
      return undefined;
    }
  }

  private findCatalog(
    kind: PackageKind,
    name: string
  ): CatalogEntry | undefined {
    return this.catalog.find(
      (entry) => entry.kind === kind && entry.name === name
    );
  }

  /** 拉取目录并自动安装受管扩展（登录刷新与定时刷新调用）。 */
  async refresh(token: string, gatewayUrl: string): Promise<void> {
    await this.refreshCatalog(token, gatewayUrl);
    await this.ensureManaged(token, gatewayUrl);
  }

  private async refreshCatalog(
    token: string,
    gatewayUrl: string
  ): Promise<void> {
    const client = new GatewayClient(gatewayUrl);
    const payload = await client.getPackages(token);
    this.catalog = normalizeCatalog(payload.packages);
  }

  private async ensureManaged(
    token: string,
    gatewayUrl: string
  ): Promise<void> {
    const local = await this.localState();
    for (const entry of this.catalog) {
      if (!entry.managed) continue;
      const key = `${entry.kind}:${entry.name}`;
      const state = local.get(key);
      try {
        if (!state?.installed) {
          await this.install(entry.kind, entry.name, token, gatewayUrl);
        } else if (!state.enabled) {
          await this.toggle(entry.kind, entry.name, true);
        }
        this.managedFailures.delete(key);
      } catch (error) {
        const message = (error as Error).message;
        if (this.managedFailures.get(key) !== message) {
          console.warn(`[Inloe] 受管扩展自动安装失败（${key}）：${message}`);
          this.managedFailures.set(key, message);
        }
      }
    }
  }

  private async localState(): Promise<Map<string, LocalState>> {
    const map = new Map<string, LocalState>();
    const manager = this.optionalService<PluginManagerLike>('pluginManager');
    if (manager) {
      try {
        for (const bundle of await manager.listBundles()) {
          map.set(`plugin:${bundle.name}`, {
            installed: bundle.installed && bundle.availability !== 'missing',
            enabled: bundle.enabled,
            removable: bundle.removable,
            version: bundle.version ?? null,
            description: bundle.description ?? '',
          });
        }
      } catch (error) {
        console.warn(`[Inloe] 读取已装插件失败：${(error as Error).message}`);
      }
    }
    for (const skill of await scanSkills()) {
      map.set(`skill:${skill.name}`, {
        installed: true,
        enabled: skill.enabled,
        removable: true,
        version: skill.version,
        description: skill.description,
      });
    }
    return map;
  }

  /** 合并网关目录与本地状态。本地独有项仅暴露技能，避免误管核心 bundle。 */
  async list(): Promise<PackageView[]> {
    const local = await this.localState();
    const views = new Map<string, PackageView>();
    for (const entry of this.catalog) {
      const key = `${entry.kind}:${entry.name}`;
      const state = local.get(key);
      views.set(key, {
        kind: entry.kind,
        name: entry.name,
        version: state?.version ?? null,
        catalogVersion: entry.version,
        description: entry.description || state?.description || '',
        managed: entry.managed,
        installed: state?.installed ?? false,
        enabled: state?.enabled ?? false,
        inCatalog: true,
        removable: state?.removable ?? false,
        updateAvailable:
          !!state?.installed &&
          !!state.version &&
          state.version !== entry.version,
      });
    }
    for (const [key, state] of local) {
      if (views.has(key)) continue;
      const idx = key.indexOf(':');
      const kind = key.slice(0, idx) as PackageKind;
      if (kind !== 'skill') continue;
      views.set(key, {
        kind,
        name: key.slice(idx + 1),
        version: state.version,
        catalogVersion: null,
        description: state.description,
        managed: false,
        installed: state.installed,
        enabled: state.enabled,
        inCatalog: false,
        removable: state.removable,
        updateAvailable: false,
      });
    }
    return [...views.values()].sort(
      (a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)
    );
  }

  async install(
    kind: PackageKind,
    name: string,
    token: string,
    gatewayUrl: string
  ): Promise<PackageActionResult> {
    let entry = this.findCatalog(kind, name);
    if (!entry) {
      await this.refreshCatalog(token, gatewayUrl);
      entry = this.findCatalog(kind, name);
    }
    if (!entry) throw new PackageError('网关目录中不存在该扩展', 404);
    const client = new GatewayClient(gatewayUrl);
    const raw = await client.downloadPackage(token, kind, name);
    return kind === 'plugin'
      ? this.installPlugin(raw, entry)
      : this.installSkill(raw, entry);
  }

  private async installPlugin(
    raw: Buffer,
    entry: CatalogEntry
  ): Promise<PackageActionResult> {
    const manager = this.optionalService<PluginManagerLike>('pluginManager');
    if (!manager) {
      throw new PackageError('当前环境不支持插件安装（桌面版专属）', 409);
    }
    const tmp = path.join(os.tmpdir(), `inloe-pkg-${randomUUID()}.tgz`);
    await fs.writeFile(tmp, raw);
    try {
      const result = await manager.installBundle(tmp, {
        expected: { name: entry.name, version: entry.version },
        enabled: true,
      });
      return this.changeResult('plugin', entry.name, 'install', result);
    } finally {
      await fs.rm(tmp, { force: true }).catch(() => undefined);
    }
  }

  private async installSkill(
    raw: Buffer,
    entry: CatalogEntry
  ): Promise<PackageActionResult> {
    const target = path.join(skillsRoot(), entry.name);
    await fs.rm(target, { recursive: true, force: true });
    await fs.rm(path.join(skillsRoot(), DISABLED_DIR, entry.name), {
      recursive: true,
      force: true,
    });
    await extractTgz(raw, target);
    if (!(await pathExists(path.join(target, 'SKILL.md')))) {
      throw new PackageError('技能包缺少 SKILL.md', 400);
    }
    return {
      kind: 'skill',
      name: entry.name,
      action: 'install',
      ok: true,
      message: '技能已安装（DSH 热加载，立即生效）',
      application: 'applied',
    };
  }

  async remove(kind: PackageKind, name: string): Promise<PackageActionResult> {
    if (this.findCatalog(kind, name)?.managed) {
      throw new PackageError('受管扩展不可卸载', 403);
    }
    if (kind === 'plugin') {
      const manager = this.optionalService<PluginManagerLike>('pluginManager');
      if (!manager) {
        throw new PackageError('当前环境不支持插件管理（桌面版专属）', 409);
      }
      const result = await manager.removeBundle(name);
      return this.changeResult('plugin', name, 'remove', result);
    }
    await fs.rm(path.join(skillsRoot(), name), {
      recursive: true,
      force: true,
    });
    await fs.rm(path.join(skillsRoot(), DISABLED_DIR, name), {
      recursive: true,
      force: true,
    });
    return {
      kind,
      name,
      action: 'remove',
      ok: true,
      message: '技能已卸载',
      application: 'applied',
    };
  }

  async toggle(
    kind: PackageKind,
    name: string,
    enabled: boolean
  ): Promise<PackageActionResult> {
    if (this.findCatalog(kind, name)?.managed) {
      throw new PackageError('受管扩展已锁定，不可切换启停', 403);
    }
    if (kind === 'plugin') {
      const manager = this.optionalService<PluginManagerLike>('pluginManager');
      if (!manager) {
        throw new PackageError('当前环境不支持插件管理（桌面版专属）', 409);
      }
      const result = await manager.setBundleEnabled(name, enabled);
      return this.changeResult('plugin', name, 'toggle', result);
    }
    const active = path.join(skillsRoot(), name);
    const disabled = path.join(skillsRoot(), DISABLED_DIR, name);
    const ok = (message: string): PackageActionResult => ({
      kind,
      name,
      action: 'toggle',
      ok: true,
      message,
      application: 'applied',
    });
    if (enabled) {
      if (await pathExists(active)) return ok('技能已是启用状态');
      if (!(await pathExists(disabled))) {
        throw new PackageError('技能未安装', 404);
      }
      await fs.rename(disabled, active);
      return ok('技能已启用（DSH 热加载，立即生效）');
    }
    if (!(await pathExists(active))) return ok('技能已是停用状态');
    await fs.mkdir(path.join(skillsRoot(), DISABLED_DIR), { recursive: true });
    await fs.rename(active, disabled);
    return ok('技能已停用（DSH 热加载，立即生效）');
  }

  private changeResult(
    kind: PackageKind,
    name: string,
    action: 'install' | 'remove' | 'toggle',
    result: ChangeResultLike
  ): PackageActionResult {
    const verb =
      action === 'install' ? '安装' : action === 'remove' ? '卸载' : '切换';
    if (result.application === 'failed' || result.application === 'cancelled') {
      const reason = result.error?.message ?? result.error?.code ?? '操作失败';
      throw new PackageError(`插件${verb}失败：${reason}`, 400);
    }
    const restart = result.application === 'restart-required';
    return {
      kind,
      name,
      action,
      ok: true,
      message: restart
        ? `插件已${verb}，重启 DSH 后生效`
        : `插件已${verb}并生效`,
      application: result.application,
    };
  }
}
