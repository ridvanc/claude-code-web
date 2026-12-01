import React, { useEffect, useMemo, useRef } from 'react';
import { renderMarkdown } from '../utils/markdown';

interface Props {
  content: string;
}

export const MarkdownContent: React.FC<Props> = ({ content }) => {
  const ref = useRef<HTMLDivElement>(null);
  const html = useMemo(() => renderMarkdown(content), [content]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const handleClick = async (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const btn = target.closest('.copy-code-btn') as HTMLButtonElement | null;
      if (!btn) return;
      const raw = btn.getAttribute('data-code');
      if (!raw) return;
      try {
        await navigator.clipboard.writeText(decodeURIComponent(raw));
        const prev = btn.textContent;
        btn.textContent = 'Kopyalandı';
        btn.classList.add('copied');
        setTimeout(() => {
          btn.textContent = prev || 'Kopyala';
          btn.classList.remove('copied');
        }, 1600);
      } catch {
        // ignore clipboard failure
      }
    };

    el.addEventListener('click', handleClick);
    return () => el.removeEventListener('click', handleClick);
  }, [html]);

  return (
    <div
      ref={ref}
      className="markdown-body"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};
