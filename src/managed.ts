import { createHash } from 'node:crypto';

import type { Context } from '@deepseek-ai/cordis';

import {
  EMPTY_MODEL_POLICY,
  policyFromSections,
  type ModelPolicy,
} from './common/model-policy';
import { GatewayClient } from './gateway';

/** 网关受管配置段（/managed/v1/get 的 sections 单项，已规范化）。 */
export interface ManagedSection {
  managed: boolean;
  label: string;
  settings: Array<{ ns: string; patch: Record<string, unknown> }>;
  credentials: Array<{ ref: string; value: string }>;
  hiddenSections: string[];
}

/** 当前受管状态：managed=存在受管段，applied=配置已写入 DSH 设置/凭据服务。 */
export interface ManagedState {
  managed: boolean;
  applied: boolean;
  sections: ManagedSection[];
}

/** DSH 桌面版设置/凭据服务的最小结构类型（web 环境无此服务，静默降级）。 */
export interface SettingsServiceLike {
  update(ns: string, patch: Record<string, unknown>): Promise<unknown>;
  /** 可选：整段替换可热更字段（用于清掉受管模式外的旧服务商）。 */
  replace?(
    ns: string,
    patch: Record<string, unknown>
  ): Promise<unknown>;
}

export interface CredentialsServiceLike {
  set(ref: string, value: string): Promise<unknown>;
  unset(ref: string): Promise<unknown>;
}

const REF_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SENSITIVE_KEY = /key|secret|token|password|credential/i;

function normalizeSections(raw: unknown): ManagedSection[] {
  if (!raw || typeof raw !== 'object') return [];
  return Object.values(raw as Record<string, unknown>)
    .filter(
      (spec): spec is Record<string, unknown> =>
        !!spec && typeof spec === 'object'
    )
    .map((spec) => {
      const settings = Array.isArray(spec.settings)
        ? spec.settings
            .filter(
              (item): item is Record<string, unknown> =>
                !!item &&
                typeof item === 'object' &&
                typeof item.ns === 'string' &&
                !!item.ns &&
                !!item.patch &&
                typeof item.patch === 'object'
            )
            .map((item) => ({
              ns: item.ns as string,
              patch: item.patch as Record<string, unknown>,
            }))
        : [];
      const credentials = Array.isArray(spec.credentials)
        ? spec.credentials
            .filter(
              (item): item is Record<string, unknown> =>
                !!item &&
                typeof item === 'object' &&
                typeof item.ref === 'string' &&
                !!item.ref &&
                typeof item.value === 'string' &&
                !!item.value
            )
            .map((item) => ({
              ref: item.ref as string,
              value: item.value as string,
            }))
        : [];
      const hiddenSections = Array.isArray(spec.hidden_sections)
        ? spec.hidden_sections.filter(
            (item): item is string => typeof item === 'string' && !!item
          )
        : [];
      return {
        managed: spec.managed === true,
        label: typeof spec.label === 'string' ? spec.label : '',
        settings,
        credentials,
        hiddenSections,
      };
    });
}

/** 密钥展示脱敏（与网关管理端同风格：前 4 后 4）。 */
export function maskSecret(value: string): string {
  if (value.length <= 8) return '*'.repeat(value.length);
  return `${value.slice(0, 4)}${'*'.repeat(8)}${value.slice(-4)}`;
}

/** 客户端展示用：patch 中疑似密钥字段脱敏。 */
export function maskPatch(
  patch: Record<string, unknown>
): Record<string, unknown> {
  const masked: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    masked[key] =
      SENSITIVE_KEY.test(key) && typeof value === 'string' && value
        ? maskSecret(value)
        : value;
  }
  return masked;
}

export class ManagedService {
  private snapshot: ManagedState = {
    managed: false,
    applied: false,
    sections: [],
  };
  private appliedHash = '';
  private lastFailedHash = '';
  /** 上次成功写入的受管凭据 ref，配置下线时回收（unset）已消失的凭据。 */
  private appliedCreds = new Set<string>();

  constructor(private readonly ctx: Context) {}

  current(): ManagedState {
    return this.snapshot;
  }

  /** 当前受管模型策略（未受管时 active=false，不做任何限制）。 */
  modelPolicy(): ModelPolicy {
    if (!this.snapshot.managed || this.snapshot.sections.length === 0) {
      return EMPTY_MODEL_POLICY;
    }
    return policyFromSections(this.snapshot.sections);
  }

  /** 通知模型目录读者重新读取（受管白名单/默认模型变化时）。 */
  private notifyModelCatalogChanged(): void {
    try {
      const getter = this.ctx as unknown as {
        get?: (name: string) => unknown;
      };
      const llm = getter.get?.('llm');
      const runtime = llm as { emitAdaptersUpdated?: () => void } | undefined;
      runtime?.emitAdaptersUpdated?.();
    } catch {
      // 忽略内部通知失败
    }
    try {
      const emitter = this.ctx as unknown as {
        emit?: (event: string, ...args: unknown[]) => unknown;
      };
      emitter.emit?.('llm/adapters-updated');
    } catch {
      // 事件通知失败不影响受管配置写入
    }
  }

  async refresh(token: string, gatewayUrl: string): Promise<void> {
    const client = new GatewayClient(gatewayUrl);
    const payload = await client.getManaged(token);
    const sections = normalizeSections(payload.sections);
    const managed = sections.some((section) => section.managed);
    if (!managed) {
      await this.revokeCreds(new Set());
      this.appliedCreds.clear();
      const hadManaged = this.snapshot.managed;
      this.snapshot = { managed: false, applied: false, sections };
      this.appliedHash = '';
      if (hadManaged) this.notifyModelCatalogChanged();
      return;
    }
    const hash = createHash('sha256')
      .update(JSON.stringify(sections))
      .digest('hex');
    if (hash === this.appliedHash) {
      this.snapshot = { managed: true, applied: true, sections };
      return;
    }
    const settings = this.optionalService<SettingsServiceLike>('settings');
    const credentials =
      this.optionalService<CredentialsServiceLike>('credentials');
    if (!settings || !credentials) {
      if (this.lastFailedHash !== hash) {
        console.warn(
          '[Inloe] 已收到受管配置，但当前环境缺少 DSH 设置/凭据服务（桌面版专属能力）'
        );
        this.lastFailedHash = hash;
      }
      this.snapshot = { managed: true, applied: false, sections };
      return;
    }
    try {
      const newCreds = new Set<string>();
      for (const section of sections) {
        if (!section.managed) continue;
        for (const entry of section.credentials) {
          if (!REF_PATTERN.test(entry.ref)) {
            console.warn(`[Inloe] 受管凭据引用名无效，已跳过：${entry.ref}`);
            continue;
          }
          newCreds.add(entry.ref);
          await credentials.set(entry.ref, entry.value);
        }
      }
      // 配置下线/移除的凭据立即回收，避免残留旧密钥。
      await this.revokeCreds(newCreds, credentials);
      for (const section of sections) {
        if (!section.managed) continue;
        for (const entry of section.settings) {
          if (entry.ns === 'llm-pi-ai' && settings.replace) {
            // 受管模型以控制台为唯一定义：整段替换 providers，清掉旧的本机服务商。
            await settings.replace(entry.ns, entry.patch);
          } else {
            await settings.update(entry.ns, entry.patch);
          }
        }
      }
    } catch (error) {
      if (this.lastFailedHash !== hash) {
        console.warn(`[Inloe] 受管配置应用失败：${(error as Error).message}`);
        this.lastFailedHash = hash;
      }
      this.snapshot = { managed: true, applied: false, sections };
      return;
    }
    this.appliedHash = hash;
    this.appliedCreds = new Set<string>();
    for (const section of sections) {
      if (!section.managed) continue;
      for (const entry of section.credentials) {
        if (REF_PATTERN.test(entry.ref)) this.appliedCreds.add(entry.ref);
      }
    }
    this.snapshot = { managed: true, applied: true, sections };
    this.notifyModelCatalogChanged();
  }

  /** 回收不再出现在当前受管配置中的凭据（服务缺失时静默跳过）。 */
  private async revokeCreds(
    keep: Set<string>,
    credentials?: CredentialsServiceLike
  ): Promise<void> {
    const service =
      credentials ??
      this.optionalService<CredentialsServiceLike>('credentials');
    if (!service) return;
    for (const ref of this.appliedCreds) {
      if (keep.has(ref)) continue;
      try {
        await service.unset(ref);
      } catch (error) {
        console.warn(
          `[Inloe] 回收受管凭据失败（${ref}）：${(error as Error).message}`
        );
      }
    }
  }

  /** 服务可能不存在（web 版 harness 无 DSH 设置/凭据服务），缺失时返回 undefined。 */
  private optionalService<T>(name: string): T | undefined {
    try {
      return (this.ctx as unknown as { get(name: string): T }).get(name);
    } catch {
      return undefined;
    }
  }
}
