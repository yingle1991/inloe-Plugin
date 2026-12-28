import { cachedSettings, loadSettings } from './settings';

const TITLE_GROUP = '[class*="_titleGroup"]';
const PREVIEW_BADGE = '[class*="_previewBadge"]';
const FALLBACK_TITLE = 'Inloe';

/** 把首页 Hero 标题替换为 Inloe 品牌名；原生「预览版」徽标由 styles.ts 隐藏。 */
export function installHeroBrand(): void {
  const root = document.documentElement;
  if (root.dataset.inloeHero === '1') return;
  root.dataset.inloeHero = '1';
  const brand = (): string => cachedSettings()?.sidebar.brandName?.trim() || FALLBACK_TITLE;
  let raf = 0;
  const apply = () => {
    raf = 0;
    const text = brand();
    for (const group of document.querySelectorAll(TITLE_GROUP)) {
      // 只处理带「预览版」徽标的 Hero 标题组，避免误伤其它同名结构的标题。
      if (!group.querySelector(PREVIEW_BADGE)) continue;
      const first = group.firstElementChild;
      if (!(first instanceof HTMLElement)) continue;
      if (first.textContent !== text) first.textContent = text;
    }
  };
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(apply);
  };
  apply();
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, { childList: true, subtree: true });
  void loadSettings()
    .then(() => schedule())
    .catch(() => undefined);
}
