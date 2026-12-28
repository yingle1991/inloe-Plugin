const NAV = "nav[aria-label='全局面板']";
const BTN_CLASS = 'inloe-cap-btn';
const STORAGE_KEY = 'inloe.cap.open';
const TITLE = '能力中心';

function createButton(): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = BTN_CLASS;
  button.innerHTML =
    '<span class="inloe-cap-inner">' +
    '<span class="inloe-cap-glyph" aria-hidden="true">' +
    '<svg width="15" height="15" viewBox="0 0 24 24">' +
    '<rect x="3.5" y="3.5" width="7" height="7" rx="1.8" fill="none" stroke="currentColor" stroke-width="1.7"/>' +
    '<rect x="13.5" y="3.5" width="7" height="7" rx="1.8" fill="none" stroke="currentColor" stroke-width="1.7"/>' +
    '<rect x="3.5" y="13.5" width="7" height="7" rx="1.8" fill="none" stroke="currentColor" stroke-width="1.7"/>' +
    '<rect x="13.5" y="13.5" width="7" height="7" rx="1.8" fill="none" stroke="currentColor" stroke-width="1.7"/>' +
    '</svg></span>' +
    `<span class="inloe-cap-label">${TITLE}</span>` +
    '<span class="inloe-cap-chevron" aria-hidden="true">' +
    '<svg width="14" height="14" viewBox="0 0 24 24">' +
    '<path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg></span>' +
    '</span>';
  return button;
}

/** 在侧边栏「全局面板」槽首注入可折叠的「能力中心」标题行（样式见 styles.ts）。 */
export function installCapShell(): void {
  const root = document.documentElement;
  if (root.dataset.inloeCap === '1') return;
  root.dataset.inloeCap = '1';
  let open = true;
  try {
    open = window.localStorage.getItem(STORAGE_KEY) !== '0';
  } catch {
    // 隐私模式禁用 localStorage 时按默认展开处理
  }
  let raf = 0;
  let observedShell: Element | null = null;
  const resizeObserver = new ResizeObserver(() => schedule());
  const apply = () => {
    raf = 0;
    root.classList.toggle('inloe-cap-closed', !open);
    const nav = document.querySelector(NAV);
    if (!nav) return;
    const shell = nav.parentElement;
    if (shell && shell !== observedShell) {
      if (observedShell) resizeObserver.unobserve(observedShell);
      resizeObserver.observe(shell);
      observedShell = shell;
    }
    // 展开/折叠 rail 由外壳宽度区分：展开态才启用重排与「能力中心」分组头（样式见 styles.ts）。
    root.classList.toggle('inloe-cap-wide', (shell?.clientWidth ?? 0) > 120);
    let button = nav.querySelector<HTMLButtonElement>(`:scope > .${BTN_CLASS}`);
    if (!button) {
      button = createButton();
      button.addEventListener('click', () => {
        open = !open;
        try {
          window.localStorage.setItem(STORAGE_KEY, open ? '1' : '0');
        } catch {
          // 忽略写入失败
        }
        schedule();
      });
      nav.insertBefore(button, nav.firstChild);
    }
    const expanded = open ? 'true' : 'false';
    if (button.getAttribute('aria-expanded') !== expanded) {
      button.setAttribute('aria-expanded', expanded);
    }
    const title = open ? `收起${TITLE}` : `展开${TITLE}`;
    if (button.title !== title) button.title = title;
  };
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(apply);
  };
  apply();
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, { childList: true, subtree: true });
}
