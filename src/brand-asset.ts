import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

/** 包内置品牌图标：取自金隅 AI 应用门户的 BBMG 标记，去白底后置于方形画布，供侧栏、登录门与标签页使用。 */
const iconPath = fileURLToPath(
  new URL('../resources/brand/bbmg-icon.png', import.meta.url)
);

let pending: Promise<Buffer> | undefined;

/** 首次读取后常驻内存；读失败不缓存，避免配置修好后仍永久报错。 */
export function readBrandIcon(): Promise<Buffer> {
  pending ??= fs.readFile(iconPath).catch((error: unknown) => {
    pending = undefined;
    throw error;
  });
  return pending;
}
