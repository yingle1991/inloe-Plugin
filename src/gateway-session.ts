import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/** Harness home shared with the gateway plugin and the procurement skill. */
export function dshHomePath(): string {
  return (
    process.env.DSH_HOME ??
    process.env.DSH_CONFIG_DIR ??
    path.join(homedir(), '.dsh')
  );
}

/** Default handoff file read by dsh-zc-gateway (`sessionFile`). */
export function defaultGatewaySessionPath(): string {
  return path.join(dshHomePath(), 'zc-gateway.session.json');
}

/** One persisted gateway login session (desktop single-user handoff). */
export interface GatewaySessionRecord {
  /** Gateway origin, e.g. `http://127.0.0.1:8710`; binds the token to one gateway. */
  url: string;
  /** Inloe gateway session token (Bearer). */
  token: string;
  /** Absolute expiry in seconds since the epoch. */
  expiresAt: number;
  identity: Record<string, unknown>;
  permissions: string[];
}

/**
 * Atomically persist the gateway session for local tools.
 *
 * This is a single-user desktop handoff: enable it only when one OS user owns
 * the harness home. On a shared web deployment the file would identify whoever
 * logged in last.
 * @param filePath - destination, normally `$DSH_HOME/zc-gateway.session.json`.
 * @param record - token plus its identity and absolute expiry.
 */
export async function persistGatewaySession(
  filePath: string,
  record: GatewaySessionRecord
): Promise<void> {
  const directory = path.dirname(filePath);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = path.join(
    directory,
    `.zc-gateway-${process.pid}-${randomUUID()}.tmp`
  );
  const payload = {
    url: record.url,
    token: record.token,
    expires_at: record.expiresAt,
    identity: record.identity,
    permissions: record.permissions,
  };
  try {
    await fs.writeFile(temporary, JSON.stringify(payload, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
    await fs.rename(temporary, filePath);
  } catch (error) {
    await fs.unlink(temporary).catch(() => undefined);
    throw error;
  }
}

/** Remove the handoff file; a missing file is already the desired state. */
export async function clearGatewaySession(filePath: string): Promise<void> {
  try {
    await fs.unlink(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
}

/**
 * Read a persisted gateway session (desktop handoff file).
 *
 * Returns undefined when the file is missing, malformed, or expired so callers
 * can treat every failure as "no session" without extra error handling.
 */
export async function readGatewaySession(
  filePath: string
): Promise<GatewaySessionRecord | undefined> {
  try {
    const data = JSON.parse(await fs.readFile(filePath, 'utf8')) as {
      url?: unknown;
      token?: unknown;
      expires_at?: unknown;
      identity?: unknown;
      permissions?: unknown;
    };
    if (
      typeof data.url !== 'string' ||
      typeof data.token !== 'string' ||
      typeof data.expires_at !== 'number'
    ) {
      return undefined;
    }
    return {
      url: data.url,
      token: data.token,
      expiresAt: data.expires_at,
      identity:
        !!data.identity && typeof data.identity === 'object'
          ? (data.identity as Record<string, unknown>)
          : {},
      permissions: Array.isArray(data.permissions)
        ? data.permissions.filter(
            (item): item is string => typeof item === 'string'
          )
        : [],
    };
  } catch {
    return undefined;
  }
}
