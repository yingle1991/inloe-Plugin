import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

import {
  DEFAULT_SETTINGS,
  parseStoredSettings,
  type SettingsUpdate,
  type StoredInloeSettings,
} from './config';

/** 桌面壳把 profile 目录作为位置参数传入，web 通过 `--profile` 或默认 web。 */
export function detectProfile(): string | undefined {
  const argv = process.argv;
  const flagIndex = argv.findIndex((arg) => arg === '--profile');
  if (flagIndex >= 0 && argv[flagIndex + 1]) return argv[flagIndex + 1];
  for (const arg of argv) {
    if (arg.startsWith('--profile=')) return arg.slice('--profile='.length);
    const match = arg.match(/[\\/]profiles[\\/]([^\\/]+)[\\/]?$/);
    if (match) return match[1];
  }
  return undefined;
}

export function settingsPath(): string {
  const home =
    process.env.DSH_HOME ??
    process.env.DSH_CONFIG_DIR ??
    path.join(homedir(), '.dsh');
  const profile = detectProfile();
  if (profile && profile !== 'web') {
    return path.join(home, 'profiles', profile, 'inloe', 'config.json');
  }
  return path.join(home, 'inloe', 'config.json');
}

async function persistSettings(
  filePath: string,
  settings: StoredInloeSettings
): Promise<void> {
  const directory = path.dirname(filePath);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = path.join(
    directory,
    `.config-${process.pid}-${randomUUID()}.tmp`
  );
  try {
    await fs.writeFile(temporary, JSON.stringify(settings, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
    await fs.rename(temporary, filePath);
  } catch (error) {
    await fs.unlink(temporary).catch(() => undefined);
    throw error;
  }
}

export class SettingsStore {
  private queue: Promise<void> = Promise.resolve();

  private constructor(
    private readonly filePath: string,
    private settings: StoredInloeSettings
  ) {}

  static async open(filePath = settingsPath()): Promise<SettingsStore> {
    let settings = structuredClone(DEFAULT_SETTINGS);
    let migrated = false;
    try {
      const content = await fs.readFile(filePath, 'utf8');
      const raw = JSON.parse(content) as {
        login?: Record<string, unknown>;
      };
      migrated =
        raw.login !== undefined &&
        (raw.login.passwordHash !== undefined ||
          raw.login.gatewayUrl === undefined);
      settings = parseStoredSettings(raw);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn(
          `[Inloe] 配置文件读取失败，暂用默认配置：${(error as Error).message}`
        );
      }
    }
    const store = new SettingsStore(filePath, settings);
    if (migrated) {
      await persistSettings(filePath, settings);
      console.log('[Inloe] 已迁移旧版登录配置，本地密码字段已清除');
    } else if (!(await store.exists())) {
      await persistSettings(filePath, settings);
    }
    return store;
  }

  get current(): StoredInloeSettings {
    return this.settings;
  }

  async exists(): Promise<boolean> {
    try {
      await fs.access(this.filePath);
      return true;
    } catch {
      return false;
    }
  }

  update(patch: SettingsUpdate): Promise<StoredInloeSettings> {
    const operation = this.queue.then(async () => {
      const next = parseStoredSettings({
        login: {
          enabled: patch.login.enabled,
          gatewayUrl: patch.login.gatewayUrl,
          sessionHours: patch.login.sessionHours,
          title: patch.login.title,
          subtitle: patch.login.subtitle,
        },
        sidebar: patch.sidebar,
        memory: patch.memory,
      });
      if (next.login.enabled && !next.login.gatewayUrl) {
        throw new Error('启用登录控制前必须填写网关地址');
      }
      await persistSettings(this.filePath, next);
      this.settings = next;
      return next;
    });
    this.queue = operation.then(
      () => undefined,
      () => undefined
    );
    return operation;
  }
}
