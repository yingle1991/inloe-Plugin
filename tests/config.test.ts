import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  DEFAULT_SETTINGS,
  parseSettingsUpdate,
  parseStoredSettings,
} from '../src/config';
import { SettingsStore } from '../src/store';

test('settings validation rejects unsafe gateway URLs and bad session hours', () => {
  const base = parseSettingsUpdate({
    login: { ...DEFAULT_SETTINGS.login, gatewayUrl: 'http://127.0.0.1:8710' },
    sidebar: DEFAULT_SETTINGS.sidebar,
    memory: DEFAULT_SETTINGS.memory,
  });
  assert.equal(base.login.gatewayUrl, 'http://127.0.0.1:8710');
  assert.throws(() =>
    parseSettingsUpdate({
      login: { ...DEFAULT_SETTINGS.login, gatewayUrl: 'javascript:alert(1)' },
      sidebar: DEFAULT_SETTINGS.sidebar,
      memory: DEFAULT_SETTINGS.memory,
    })
  );
  for (const login of [
    { ...DEFAULT_SETTINGS.login, authUrl: 'ftp://auth' },
    { ...DEFAULT_SETTINGS.login, authUrl: 'not a url' },
    { ...DEFAULT_SETTINGS.login, authUrl: '' },
    { ...DEFAULT_SETTINGS.login, authUrl: undefined },
  ]) {
    assert.throws(() =>
      parseSettingsUpdate({
        login: login as typeof DEFAULT_SETTINGS.login,
        sidebar: DEFAULT_SETTINGS.sidebar,
        memory: DEFAULT_SETTINGS.memory,
      })
    );
  }
  const auth = parseSettingsUpdate({
    login: { ...DEFAULT_SETTINGS.login, authUrl: 'http://10.0.0.5:8080/' },
    sidebar: DEFAULT_SETTINGS.sidebar,
    memory: DEFAULT_SETTINGS.memory,
  });
  assert.equal(auth.login.authUrl, 'http://10.0.0.5:8080');
  assert.throws(() =>
    parseSettingsUpdate({
      login: { ...DEFAULT_SETTINGS.login, gatewayUrl: 'ftp://gateway' },
      sidebar: DEFAULT_SETTINGS.sidebar,
      memory: DEFAULT_SETTINGS.memory,
    })
  );
  assert.throws(() =>
    parseSettingsUpdate({
      login: { ...DEFAULT_SETTINGS.login, sessionHours: 0 },
      sidebar: DEFAULT_SETTINGS.sidebar,
      memory: DEFAULT_SETTINGS.memory,
    })
  );
  assert.throws(() =>
    parseSettingsUpdate({
      login: DEFAULT_SETTINGS.login,
      sidebar: { ...DEFAULT_SETTINGS.sidebar, logoUrl: 'javascript:alert(1)' },
      memory: DEFAULT_SETTINGS.memory,
    })
  );
});

test('logo accepts same-origin paths but rejects protocol-relative ones', () => {
  const parse = (logoUrl: string) =>
    parseSettingsUpdate({
      login: DEFAULT_SETTINGS.login,
      sidebar: { ...DEFAULT_SETTINGS.sidebar, logoUrl },
      memory: DEFAULT_SETTINGS.memory,
    }).sidebar.logoUrl;
  assert.equal(parse('/inloe/brand/icon.png'), '/inloe/brand/icon.png');
  assert.equal(
    parse('https://cdn.example/logo.png'),
    'https://cdn.example/logo.png'
  );
  assert.throws(() => parse('//evil.example/logo.png'));
  assert.throws(() => parse('/..\\windows'));
});

test('legacy stored settings migrate to gateway auth without plaintext', () => {
  const legacy = {
    login: {
      enabled: true,
      username: 'old-admin',
      passwordHash: 'scrypt$secret',
      sessionHours: 24,
      title: 'Old Title',
      subtitle: 'Old subtitle',
    },
    sidebar: DEFAULT_SETTINGS.sidebar,
  };
  const parsed = parseStoredSettings(legacy);
  assert.equal(parsed.login.enabled, true);
  assert.equal(parsed.login.gatewayUrl, DEFAULT_SETTINGS.login.gatewayUrl);
  assert.equal(parsed.login.authUrl, DEFAULT_SETTINGS.login.authUrl);
  assert.equal('passwordHash' in parsed.login, false);
  assert.equal('username' in parsed.login, false);
  assert.equal(JSON.stringify(parsed).includes('scrypt$secret'), false);
});

test('stored menus from older multi-menu versions collapse to current menu', () => {
  const stored = {
    login: { ...DEFAULT_SETTINGS.login },
    sidebar: {
      ...DEFAULT_SETTINGS.sidebar,
      menus: [
        {
          id: 'inloe-overview',
          label: 'BBMG 控制',
          description: '查看登录控制与左侧栏个性化配置。',
          visible: true,
          order: 10,
        },
        {
          id: 'inloe-security',
          label: 'BBMG 安全',
          description: '查看当前登录策略与会话状态。',
          visible: true,
          order: 20,
        },
        {
          id: 'inloe-gateway',
          label: '网关与工具',
          description: '查看网关连通性与招采技能状态。',
          visible: true,
          order: 30,
        },
      ],
    },
  };
  const parsed = parseStoredSettings(stored);
  assert.equal(
    parsed.sidebar.menus.length,
    DEFAULT_SETTINGS.sidebar.menus.length
  );
  assert.equal(parsed.sidebar.menus.length, 4);
  assert.equal(parsed.sidebar.menus[0].id, 'inloe-overview');
  assert.equal(parsed.sidebar.menus[0].label, 'BBMG 控制');
  assert.equal(parsed.sidebar.menus[1].id, 'inloe-agents');
  assert.equal(parsed.sidebar.menus[1].label, 'AI 员工');
  assert.equal(parsed.sidebar.menus[2].id, 'inloe-app-workshop');
  assert.equal(parsed.sidebar.menus[2].label, '应用工坊');
  assert.equal(parsed.sidebar.menus[3].id, 'inloe-apps');
  assert.equal(parsed.sidebar.menus[3].label, '我的应用');
  assert.equal(
    parsed.sidebar.menus.some((m) => m.id === 'inloe-gateway'),
    false
  );
});

test('opening a legacy config file rewrites it without password fields', async () => {
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'inloe-test-'));
  const filePath = path.join(directory, 'config.json');
  try {
    const legacy = {
      login: {
        enabled: true,
        username: 'old-admin',
        passwordHash: 'scrypt$secret',
        sessionHours: 24,
        title: 'Old Title',
        subtitle: 'Old subtitle',
      },
      sidebar: DEFAULT_SETTINGS.sidebar,
    };
    await fs.writeFile(filePath, JSON.stringify(legacy), 'utf8');
    const store = await SettingsStore.open(filePath);
    assert.equal(
      store.current.login.gatewayUrl,
      DEFAULT_SETTINGS.login.gatewayUrl
    );
    const content = await fs.readFile(filePath, 'utf8');
    assert.equal(content.includes('scrypt$secret'), false);
    assert.equal(content.includes('passwordHash'), false);
    assert.match(content, /gatewayUrl/);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('settings store persists gateway configuration without credentials', async () => {
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'inloe-test-'));
  const filePath = path.join(directory, 'config.json');
  try {
    const store = await SettingsStore.open(filePath);
    const result = await store.update({
      login: {
        ...DEFAULT_SETTINGS.login,
        enabled: true,
        gatewayUrl: 'http://127.0.0.1:8710/',
      },
      sidebar: {
        ...DEFAULT_SETTINGS.sidebar,
        brandName: 'Inloe Test',
      },
      memory: DEFAULT_SETTINGS.memory,
    });
    assert.equal(result.login.enabled, true);
    assert.equal(result.login.gatewayUrl, 'http://127.0.0.1:8710');
    const content = await fs.readFile(filePath, 'utf8');
    assert.equal(content.includes('password'), false);

    const reopened = await SettingsStore.open(filePath);
    assert.equal(reopened.current.sidebar.brandName, 'Inloe Test');
    assert.equal(reopened.current.login.gatewayUrl, 'http://127.0.0.1:8710');
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
