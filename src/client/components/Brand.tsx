import React from 'react';

import { useInloeSettings } from '../settings';

export function InloeMark({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      role="img"
      aria-label="Inloe"
    >
      <rect width="32" height="32" rx="9" fill="currentColor" />
      <path
        d="M8 6h16v4H8zm6 6h4v10h-4zM8 24h16v2H8z"
        fill="var(--dsw-alias-bg-primary,#fff)"
      />
    </svg>
  );
}

export function BrandMark({ size = 24 }: { size?: number }) {
  const { settings } = useInloeSettings();
  const [fit, setFit] = React.useState<{ w: number; h: number } | null>(null);
  if (!settings) return null;
  if (!settings.sidebar.logoUrl) return <InloeMark size={size} />;
  const { w, h } = fit ?? { w: size, h: size };
  return (
    <img
      className="inloe-brand-mark"
      src={settings.sidebar.logoUrl}
      alt="Inloe"
      style={{ width: w, height: h }}
      onLoad={(event) => {
        const img = event.currentTarget;
        const ratio = img.naturalWidth / img.naturalHeight;
        if (!Number.isFinite(ratio) || ratio <= 0) return;
        // 收起态轨道按钮只有 36px，保持方形；展开态品牌位不限宽，按宽高比自适应
        if (img.closest('button') || (ratio >= 0.8 && ratio <= 1.25)) return;
        if (ratio > 1.25) {
          setFit({ w: Math.min(Math.round(size * ratio), 96), h: size });
        } else {
          setFit({ w: size, h: Math.min(Math.round(size / ratio), 48) });
        }
      }}
    />
  );
}

export function BrandName() {
  const { settings } = useInloeSettings();
  if (!settings?.sidebar.showBrandName) return null;
  return <span className="inloe-brand-name">{settings.sidebar.brandName}</span>;
}

/** 首页 Hero 品牌标识槽位：配置未就绪时先画内置 Inloe 标识，避免布局跳动。 */
export function HeroBrandMark({ size = 34 }: { size?: number }) {
  const { settings } = useInloeSettings();
  if (!settings) return <InloeMark size={size} />;
  return <BrandMark size={size} />;
}

export function EmptySlot() {
  return null;
}
