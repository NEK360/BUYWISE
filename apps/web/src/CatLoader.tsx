import type { CSSProperties } from 'react';

export function CatLoader({ size = 112 }: { size?: number }) {
  const style = { width: size, height: size * (2 / 3) } satisfies CSSProperties;
  return (
    <span className="loading-cat" style={style} role="status" aria-label="Загрузка">
      <picture>
        <source media="(prefers-reduced-motion: reduce)" srcSet="/icons/buywise-dark.png" />
        <img src="/loading/buywise-cat.gif" alt="" aria-hidden="true" decoding="async" />
      </picture>
    </span>
  );
}
