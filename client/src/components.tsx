import type { CSSProperties } from 'react';

/** Pictures cut from a question paper are shown at a steady reading size (and never wider than the screen). */
export function QImage({ src, alt, style }: { src: string; alt: string; style?: CSSProperties }) {
  const exact = /(^blob:|\/pdf_[^/]*$)/.test(src);
  return (
    <img
      src={src}
      alt={alt}
      draggable={false}
      onLoad={(e) => {
        if (exact) e.currentTarget.style.width = `${e.currentTarget.naturalWidth / 2}px`;
      }}
      style={{ display: 'block', maxWidth: '100%', height: 'auto', background: '#fff', ...style }}
    />
  );
}
