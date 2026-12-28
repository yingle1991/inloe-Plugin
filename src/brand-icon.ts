/** 品牌图标的单一来源：侧栏左上角、登录门页头与浏览器标签页 favicon 都用它。 @module */

/** 未配置 logo 时的兜底标记，与侧栏 InloeMark 同形；标签页没有 currentColor，颜色写死。 */
const FALLBACK_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">' +
  '<rect width="32" height="32" rx="9" fill="#0f1115"/>' +
  '<path d="M8 6h16v4H8zm6 6h4v10h-4zM8 24h16v2H8z" fill="#ffffff"/></svg>';

export function fallbackIconUrl(): string {
  return `data:image/svg+xml,${encodeURIComponent(FALLBACK_SVG)}`;
}

/** 生效的图标地址：配置了 logo 就用它，否则用内联兜底标记。 */
export function iconUrl(logoUrl: string | undefined): string {
  const trimmed = (logoUrl ?? '').trim();
  return trimmed || fallbackIconUrl();
}

/** 登录门是服务端直出的 HTML，图标标签在这里拼；logoUrl 来自配置，必须转义。 */
export function iconLinkHtml(logoUrl: string | undefined): string {
  const href = iconUrl(logoUrl).replace(/[&<>"]/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
    };
    return entities[character] ?? character;
  });
  return `<link rel="icon" href="${href}" />`;
}
