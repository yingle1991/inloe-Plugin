import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  defaultOwnershipPath,
  OwnershipRegistry,
} from '../src/ownership';

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'inloe-ownership-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('ownership default path lives under DSH home', () => {
  const previous = process.env.DSH_HOME;
  process.env.DSH_HOME = '/tmp/inloe-home-fixture';
  try {
    assert.equal(
      defaultOwnershipPath(),
      path.join('/tmp/inloe-home-fixture', 'inloe', 'ownership.json')
    );
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
  }
});

test('records are append-only and survive reload', async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, 'ownership.json');
    const registry = await OwnershipRegistry.open(file);
    assert.equal(registry.ownerOfSession('s1'), undefined);
    assert.equal(registry.ownerOfWorkspace('w1'), undefined);

    assert.equal(registry.recordSession('s1', 'alice'), true);
    assert.equal(registry.recordSession('s1', 'bob'), false);
    assert.equal(registry.ownerOfSession('s1'), 'alice');

    assert.equal(registry.recordWorkspace('w1', 'alice'), true);
    assert.equal(registry.recordWorkspace('w1', 'bob'), false);
    assert.equal(registry.ownerOfWorkspace('w1'), 'alice');

    assert.equal(registry.recordSession('', 'alice'), false);
    assert.equal(registry.recordWorkspace('w2', ''), false);
    assert.deepEqual(registry.allSessions(), [{ id: 's1', owner: 'alice' }]);
    assert.deepEqual(registry.allWorkspaces(), [{ id: 'w1', owner: 'alice' }]);

    await registry.flush();
    const reloaded = await OwnershipRegistry.open(file);
    assert.equal(reloaded.ownerOfSession('s1'), 'alice');
    assert.equal(reloaded.ownerOfWorkspace('w1'), 'alice');
  });
});

test('removeSession rolls back a just-recorded session', async () => {
  await withTempDir(async (dir) => {
    const registry = await OwnershipRegistry.open(path.join(dir, 'ownership.json'));
    registry.recordSession('s-new', 'alice');
    assert.equal(registry.ownerOfSession('s-new'), 'alice');
    assert.equal(registry.removeSession('s-new'), true);
    assert.equal(registry.removeSession('s-new'), false);
    assert.equal(registry.ownerOfSession('s-new'), undefined);
    await registry.flush();
  });
});

test('invalid persisted data is ignored', async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, 'ownership.json');
    await fs.writeFile(
      file,
      JSON.stringify({
        version: 1,
        sessions: { good: 'alice', empty: '', bad: 5 },
        workspaces: { w: 'bob' },
      })
    );
    const registry = await OwnershipRegistry.open(file);
    assert.equal(registry.ownerOfSession('good'), 'alice');
    assert.equal(registry.ownerOfSession('empty'), undefined);
    assert.equal(registry.ownerOfSession('bad'), undefined);
    assert.equal(registry.ownerOfWorkspace('w'), 'bob');

    await fs.writeFile(file, '{not json');
    const broken = await OwnershipRegistry.open(file);
    assert.equal(broken.ownerOfSession('good'), undefined);
  });
});
