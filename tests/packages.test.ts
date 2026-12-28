import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';

import type { Context } from '@deepseek-ai/cordis';

import { PackageError, PackagesService } from '../src/packages';

function stubFetch(
  responder: (url: string, init?: RequestInit) => Response | Promise<Response>
) {
  const original = globalThis.fetch;
  globalThis.fetch = (async (
    input: string | URL | Request,
    init?: RequestInit
  ) => responder(String(input), init)) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function tarHeader(name: string, size: number, typeflag: string): Buffer {
  const header = Buffer.alloc(512);
  header.write(name, 0, 100, 'utf8');
  header.write('0000644\0', 100, 8);
  header.write('0000000\0', 108, 8);
  header.write('0000000\0', 116, 8);
  header.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 12);
  header.write('00000000000\0', 136, 12);
  header.write('        ', 148, 8);
  header.write(typeflag, 156, 1);
  header.write('ustar\0', 257, 6);
  header.write('00', 263, 2);
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8);
  return header;
}

function makeTgz(files: Record<string, string>): Buffer {
  const chunks: Buffer[] = [];
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content, 'utf8');
    chunks.push(tarHeader(name, data.length, '0'));
    chunks.push(data);
    const pad = (512 - (data.length % 512)) % 512;
    if (pad) chunks.push(Buffer.alloc(pad));
  }
  chunks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(chunks));
}

interface BundleLike {
  name: string;
  version?: string;
  enabled: boolean;
  installed: boolean;
  removable: boolean;
  description?: string;
  availability?: string;
}

function pluginManagerMock(bundles: BundleLike[], calls: unknown[]) {
  return {
    async listBundles() {
      return bundles;
    },
    async installBundle(spec: string, options?: unknown) {
      calls.push({ op: 'install', spec, options });
      return { application: 'applied' };
    },
    async setBundleEnabled(name: string, enabled: boolean) {
      calls.push({ op: 'enable', name, enabled });
      return { application: 'applied' };
    },
    async removeBundle(name: string) {
      calls.push({ op: 'remove', name });
      return { application: 'applied' };
    },
  };
}

function contextWith(manager?: unknown): Context {
  return {
    get(name: string) {
      if (name === 'pluginManager' && manager) return manager;
      throw new Error(`service ${name} not found`);
    },
  } as unknown as Context;
}

const PLUGIN_ENTRY = {
  kind: 'plugin',
  name: 'dsh-zc-gateway',
  version: '0.1.3',
  description: '招采网关',
  managed: false,
  size: 10,
  sha256: 'x',
  uploaded_at: '2026-11-14T00:00:00',
};

const SKILL_ENTRY = {
  kind: 'skill',
  name: 'zc-procurement',
  version: '0.0.0',
  description: '招采技能',
  managed: false,
  size: 10,
  sha256: 'y',
  uploaded_at: '2026-11-14T00:00:00',
};

function catalogFetch(
  packages: unknown[],
  download: Buffer,
  onDownload?: () => void
) {
  return stubFetch((url) => {
    if (url.includes('/packages/v1/list')) return jsonResponse({ packages });
    if (url.includes('/packages/v1/download')) {
      onDownload?.();
      return new Response(new Uint8Array(download));
    }
    throw new Error(`unexpected url ${url}`);
  });
}

async function tempHome(): Promise<{ home: string; restore: () => void }> {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'inloe-pkg-test-'));
  const original = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  return {
    home,
    restore: () => {
      if (original === undefined) delete process.env.DSH_HOME;
      else process.env.DSH_HOME = original;
    },
  };
}

test('list merges gateway catalog with local plugin state', async () => {
  const manager = pluginManagerMock(
    [
      {
        name: 'dsh-zc-gateway',
        version: '0.1.3',
        enabled: true,
        installed: true,
        removable: true,
      },
    ],
    []
  );
  const restore = catalogFetch([PLUGIN_ENTRY], Buffer.alloc(0));
  try {
    const service = new PackagesService(contextWith(manager));
    await service.refresh('token', 'http://127.0.0.1:8710');
    const views = await service.list();
    const plugin = views.find((v) => v.name === 'dsh-zc-gateway');
    assert.ok(plugin);
    assert.equal(plugin.installed, true);
    assert.equal(plugin.enabled, true);
    assert.equal(plugin.version, '0.1.3');
    assert.equal(plugin.catalogVersion, '0.1.3');
    assert.equal(plugin.updateAvailable, false);
    assert.equal(plugin.inCatalog, true);
  } finally {
    restore();
  }
});

test('refresh auto-installs a managed plugin with expected validation', async () => {
  const calls: unknown[] = [];
  const manager = pluginManagerMock([], calls);
  const restore = catalogFetch(
    [{ ...PLUGIN_ENTRY, managed: true }],
    makeTgz({ 'package/package.json': '{"name":"dsh-zc-gateway"}' })
  );
  try {
    const service = new PackagesService(contextWith(manager));
    await service.refresh('token', 'http://127.0.0.1:8710');
    const install = calls.find(
      (c) => (c as { op: string }).op === 'install'
    ) as { options: { expected: { name: string; version: string } } };
    assert.ok(install, 'managed plugin must be auto-installed');
    assert.deepEqual(install.options.expected, {
      name: 'dsh-zc-gateway',
      version: '0.1.3',
    });
  } finally {
    restore();
  }
});

test('install skill extracts into the skills root', async () => {
  const { home, restore: restoreHome } = await tempHome();
  const restore = catalogFetch(
    [SKILL_ENTRY],
    makeTgz({
      'SKILL.md': '---\nname: zc-procurement\ndescription: 招采\n---\nbody',
      'zc_call.py': 'print(1)',
    })
  );
  try {
    const service = new PackagesService(contextWith());
    await service.refresh('token', 'http://127.0.0.1:8710');
    const result = await service.install(
      'skill',
      'zc-procurement',
      'token',
      'http://127.0.0.1:8710'
    );
    assert.equal(result.ok, true);
    const skillDir = path.join(home, 'skills', 'zc-procurement');
    assert.ok(await fs.readFile(path.join(skillDir, 'SKILL.md'), 'utf8'));
    assert.equal(
      await fs.readFile(path.join(skillDir, 'zc_call.py'), 'utf8'),
      'print(1)'
    );
    const views = await service.list();
    const skill = views.find((v) => v.name === 'zc-procurement');
    assert.equal(skill?.installed, true);
    assert.equal(skill?.enabled, true);
  } finally {
    restore();
    restoreHome();
    await fs.rm(home, { recursive: true, force: true });
  }
});

test('toggle skill moves between active and disabled directories', async () => {
  const { home, restore: restoreHome } = await tempHome();
  const restore = catalogFetch(
    [SKILL_ENTRY],
    makeTgz({ 'SKILL.md': '---\nname: zc-procurement\n---\nbody' })
  );
  try {
    const service = new PackagesService(contextWith());
    await service.refresh('token', 'http://127.0.0.1:8710');
    await service.install(
      'skill',
      'zc-procurement',
      'token',
      'http://127.0.0.1:8710'
    );
    await service.toggle('skill', 'zc-procurement', false);
    const active = path.join(home, 'skills', 'zc-procurement');
    const disabled = path.join(home, 'skills', '.disabled', 'zc-procurement');
    await assert.rejects(fs.access(active));
    assert.ok(await fs.readFile(path.join(disabled, 'SKILL.md'), 'utf8'));
    await service.toggle('skill', 'zc-procurement', true);
    assert.ok(await fs.readFile(path.join(active, 'SKILL.md'), 'utf8'));
    await assert.rejects(fs.access(disabled));
  } finally {
    restore();
    restoreHome();
    await fs.rm(home, { recursive: true, force: true });
  }
});

test('managed extensions reject remove and toggle', async () => {
  const restore = catalogFetch(
    [
      { ...PLUGIN_ENTRY, managed: true },
      { ...SKILL_ENTRY, managed: true },
    ],
    Buffer.alloc(0)
  );
  try {
    const service = new PackagesService(contextWith(pluginManagerMock([], [])));
    await service.refresh('token', 'http://127.0.0.1:8710');
    await assert.rejects(
      service.remove('plugin', 'dsh-zc-gateway'),
      (error: unknown) => error instanceof PackageError && error.status === 403
    );
    await assert.rejects(
      service.toggle('skill', 'zc-procurement', false),
      (error: unknown) => error instanceof PackageError && error.status === 403
    );
  } finally {
    restore();
  }
});

test('skill extraction rejects path traversal', async () => {
  const { home, restore: restoreHome } = await tempHome();
  const restore = catalogFetch(
    [SKILL_ENTRY],
    makeTgz({ '../evil.txt': 'pwned' })
  );
  try {
    const service = new PackagesService(contextWith());
    await service.refresh('token', 'http://127.0.0.1:8710');
    await assert.rejects(
      service.install(
        'skill',
        'zc-procurement',
        'token',
        'http://127.0.0.1:8710'
      ),
      (error: unknown) => error instanceof PackageError && error.status === 400
    );
  } finally {
    restore();
    restoreHome();
    await fs.rm(home, { recursive: true, force: true });
  }
});

test('plugin install without pluginManager service refuses with 409', async () => {
  const restore = catalogFetch(
    [PLUGIN_ENTRY],
    makeTgz({ 'package/package.json': '{}' })
  );
  try {
    const service = new PackagesService(contextWith());
    await service.refresh('token', 'http://127.0.0.1:8710');
    await assert.rejects(
      service.install(
        'plugin',
        'dsh-zc-gateway',
        'token',
        'http://127.0.0.1:8710'
      ),
      (error: unknown) => error instanceof PackageError && error.status === 409
    );
  } finally {
    restore();
  }
});

test('list surfaces local-only skills but not local-only plugins', async () => {
  const { home, restore: restoreHome } = await tempHome();
  await fs.mkdir(path.join(home, 'skills', 'local-skill'), {
    recursive: true,
  });
  await fs.writeFile(
    path.join(home, 'skills', 'local-skill', 'SKILL.md'),
    '---\nname: local-skill\ndescription: 本地\n---\nbody'
  );
  const manager = pluginManagerMock(
    [
      {
        name: 'dsh-base',
        enabled: true,
        installed: true,
        removable: false,
      },
    ],
    []
  );
  const restore = catalogFetch([], Buffer.alloc(0));
  try {
    const service = new PackagesService(contextWith(manager));
    await service.refresh('token', 'http://127.0.0.1:8710');
    const views = await service.list();
    assert.ok(
      views.some((v) => v.kind === 'skill' && v.name === 'local-skill')
    );
    assert.ok(!views.some((v) => v.name === 'dsh-base'));
  } finally {
    restore();
    restoreHome();
    await fs.rm(home, { recursive: true, force: true });
  }
});
