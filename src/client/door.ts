/** 桌面端 Inloe 登录门：纯 DOM 全屏遮罩，避免依赖宿主 React 运行时。 */
import { fetchLoginMeta, login, type LoginMeta } from './api';

let visible = false;
let overlay: HTMLDivElement | null = null;
let metaPromise: Promise<LoginMeta> | null = null;

function loadMeta(): Promise<LoginMeta> {
  metaPromise ??= fetchLoginMeta().catch(() => {
    metaPromise = null;
    throw new Error('登录信息加载失败');
  });
  return metaPromise;
}

function buildOverlay(meta: LoginMeta): HTMLDivElement {
  const root = document.createElement('div');
  root.className = 'inloe-door';
  root.innerHTML = `
    <main class="inloe-door-card" role="dialog" aria-modal="true">
      <h1 class="inloe-door-title"></h1>
      <p class="inloe-door-subtitle"></p>
      <form class="inloe-door-form">
        <label class="inloe-door-field">
          <span>用户名</span>
          <input name="username" autocomplete="username" required />
        </label>
        <label class="inloe-door-field">
          <span>密码</span>
          <input name="password" type="password" autocomplete="current-password" required />
        </label>
        <div class="inloe-door-error" role="alert"></div>
        <button class="inloe-door-submit" type="submit">登录并继续</button>
      </form>
      <p class="inloe-door-foot">由 Inloe 提供访问保护</p>
    </main>
  `;
  const title = root.querySelector<HTMLElement>('.inloe-door-title');
  if (title) title.textContent = meta.login.title;
  const subtitle = root.querySelector<HTMLElement>('.inloe-door-subtitle');
  if (subtitle) subtitle.textContent = meta.login.subtitle;
  const form = root.querySelector<HTMLFormElement>('.inloe-door-form');
  const error = root.querySelector<HTMLElement>('.inloe-door-error');
  const submit = root.querySelector<HTMLButtonElement>('.inloe-door-submit');
  const username = root.querySelector<HTMLInputElement>(
    'input[name="username"]'
  );
  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!submit || !error || !username) return;
    const password = root.querySelector<HTMLInputElement>(
      'input[name="password"]'
    );
    if (!username.value || !password?.value) return;
    error.textContent = '';
    submit.disabled = true;
    submit.textContent = '正在验证…';
    login(username.value, password.value)
      .then(() => {
        window.location.reload();
      })
      .catch((reason: unknown) => {
        error.textContent =
          reason instanceof Error ? reason.message : '登录失败';
        submit.disabled = false;
        submit.textContent = '登录并继续';
      });
  });
  username?.focus();
  return root;
}

export function showDoor(): void {
  if (visible) return;
  visible = true;
  loadMeta()
    .then((meta) => {
      if (!visible) return;
      overlay = buildOverlay(meta);
      document.body.appendChild(overlay);
    })
    .catch(() => {
      visible = false;
    });
}

export function hideDoor(): void {
  visible = false;
  overlay?.remove();
  overlay = null;
}
