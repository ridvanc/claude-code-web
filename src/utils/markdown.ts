import DOMPurify from 'dompurify';
import hljs from 'highlight.js';
import { Marked } from 'marked';

const markedInstance = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    code({ text, lang }) {
      const validLang = lang && hljs.getLanguage(lang) ? lang : null;
      const highlighted = validLang
        ? hljs.highlight(text, { language: validLang }).value
        : hljs.highlightAuto(text).value;
      const label = validLang || lang || 'text';
      const encoded = encodeURIComponent(text);
      return `
        <div class="code-block-wrapper">
          <div class="code-block-header">
            <span class="code-lang">${escapeHtml(label)}</span>
            <button type="button" class="copy-code-btn" data-code="${encoded}">Kopyala</button>
          </div>
          <pre><code class="hljs language-${escapeHtml(label)}">${highlighted}</code></pre>
        </div>
      `;
    },
  },
});

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderMarkdown(markdown: string): string {
  const rawHtml = markedInstance.parse(markdown, { async: false }) as string;
  return DOMPurify.sanitize(rawHtml, {
    ADD_ATTR: ['data-code', 'type', 'class'],
  });
}
