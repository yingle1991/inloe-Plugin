import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  clearGatewaySession,
  defaultGatewaySessionPath,
  persistGatewaySession,
} from '../src/gateway-session';

test('defaultGatewaySessionPath follows DSH_HOME', () => {
  const previous = process.env.DSH_HOME;
  process.env.DSH_HOME = '/tmp/dsh-home-example';
  try {
    assert.equal(
      defaultGatewaySessionPath(),
      '/tmp/dsh-home-example/zc-gateway.session.json'
    );
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
  }
});

test('persistGatewaySession writes 0600 JSON and clear removes it', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'inloe-session-'));
  const file = join(directory, 'nested', 'session.json');
  try {
    await persistGatewaySession(file, {
      url: 'http://127.0.0.1:8710',
      token: 'gw-token',
      expiresAt: 1_800_000_000,
      identity: { username: 'smokeadmin', role: 'analyst' },
      permissions: ['admin'],
    });
    assert.equal(statSync(file).mode & 0o777, 0o600);
    const parsed = JSON.parse(
      await import('node:fs/promises').then((fs) => fs.readFile(file, 'utf8'))
    ) as { url: string; token: string; expires_at: number };
    assert.deepEqual(parsed, {
      url: 'http://127.0.0.1:8710',
      token: 'gw-token',
      expires_at: 1_800_000_000,
      identity: { username: 'smokeadmin', role: 'analyst' },
      permissions: ['admin'],
    });

    await clearGatewaySession(file);
    assert.equal(
      await import('node:fs/promises').then((fs) =>
        fs.access(file).then(
          () => true,
          () => false
        )
      ),
      false
    );
    await clearGatewaySession(file);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
