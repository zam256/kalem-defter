/**
 * Kayıpsız (round-trip) Markdown ↔ Editör HTML dönüştürücüsü.
 * Destekler: H1..H3, paragraf, kalın, italik, kalın italik, ince (light),
 * satır içi font, altın kehribar vurgu (<mark>), altı çizili, üstü çizili,
 * satır içi kod, kod bloğu, alıntı, madde/numaralı liste, görev kutusu, yatay çizgi.
 */

export const DEFAULT_FONT = 'Lora';

export const BUNDLED_FONTS = [
  'Lora',
  'IBM Plex Sans',
  'Plus Jakarta Sans',
  'Lexend',
  'DM Sans',
  'Space Grotesk',
  'Montserrat',
  'Syne',
  'JetBrains Mono',
  'Geist Mono',
  'Space Mono',
];

export const ALLOWED_FONTS = BUNDLED_FONTS;

const FONT_NAME_RE = /^[\p{L}\p{N} ._\-+&]{1,100}$/u;
const RESERVED_CSS_KEYWORDS = /^(inherit|initial|unset|revert|revert-layer)$/i;

export function sanitizeFontName(raw = '') {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  const cleaned = String(raw).trim().replace(/\s+/g, ' ');
  if (!cleaned || cleaned.length > 100) return '';
  if (!FONT_NAME_RE.test(cleaned)) return '';
  if (RESERVED_CSS_KEYWORDS.test(cleaned)) return '';
  return cleaned;
}

export function escapeHtml(str = '') {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function sanitizeInlineHtml(raw = '') {
  // Güvenli etiketleri geçici belirteçlere çevir, kalanını escape et
  const tokens = [];
  const protect = (htmlTag) => {
    const id = `\u0001T${tokens.length}\u0001`;
    tokens.push(htmlTag);
    return id;
  };

  let s = String(raw);
  // İzin verilen açılış/kapanış etiketleri
  s = s.replace(/<(\/?)(strong|b|em|i|u|s|del|mark|code|span|a)(\s+[^>]*)?>/gi, (full, slash, tagName, attrs = '') => {
    const tag = tagName.toLowerCase();
    const normTag = tag === 'b' ? 'strong' : tag === 'i' ? 'em' : tag === 'del' ? 's' : tag;
    if (slash) {
      return protect(`</${normTag}>`);
    }
    if (normTag === 'a') {
      const wm = /data-wiki-target=["']([^"']+)["']/i.exec(attrs);
      if (wm) {
        return protect(`<a class="wiki-link" data-wiki-target="${escapeHtml(wm[1])}" contenteditable="false">`);
      }
      return '';
    }
    if (normTag === 'span') {
      const kept = [];
      const wMatch = /data-weight=["'](light)["']/i.exec(attrs);
      if (wMatch) kept.push(`data-weight="light"`);
      const fMatch = /data-font=["']([^"']+)["']/i.exec(attrs);
      const safeFont = fMatch ? sanitizeFontName(fMatch[1]) : '';
      if (safeFont) {
        kept.push(`data-font="${escapeHtml(safeFont)}"`);
        kept.push(`style="font-family: '${escapeHtml(safeFont)}', 'Lora', serif"`);
      }
      if (kept.length === 0) return protect('<span>');
      return protect(`<span ${kept.join(' ')}>`);
    }
    return protect(`<${normTag}>`);
  });

  // Backtick kod
  s = s.replace(/`([^`\n]+)`/g, (_, code) => protect(`<code>${escapeHtml(code)}</code>`));

  // Wiki bağlantıları: [[hedef|etiket]] veya [[hedef]]
  s = s.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, (_, target, label) => {
    const t = target.trim();
    const l = label.trim();
    return protect(`<a class="wiki-link" data-wiki-target="${escapeHtml(t)}" contenteditable="false">${escapeHtml(l)}</a>`);
  });
  s = s.replace(/\[\[([^\]]+)\]\]/g, (_, target) => {
    const t = target.trim();
    const noExt = t.replace(/\.md$/i, '');
    const display = noExt.includes('/') ? noExt.split('/').pop() : noExt;
    return protect(`<a class="wiki-link" data-wiki-target="${escapeHtml(t)}" contenteditable="false">${escapeHtml(display)}</a>`);
  });

  // Kalan HTML karakterlerini escape et (korunanlar zaten \u0001T..\u0001)
  s = s.replace(/&(?!amp;|lt;|gt;|quot;|#39;|nbsp;)/g, '&amp;');
  s = s.replace(/</g, '&lt;').replace(/>/g, '&gt;');

  // Markdown inline kuralları
  s = s.replace(/\*\*\*([^\n*]+?)\*\*\*/g, '<strong><em>$1</em></strong>');
  s = s.replace(/___([^\n_]+?)___/g, '<strong><em>$1</em></strong>');
  s = s.replace(/\*\*([^\n*]+?)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__([^\n_]+?)__/g, '<strong>$1</strong>');
  s = s.replace(/~~([^\n~]+?)~~/g, '<s>$1</s>');
  s = s.replace(/(?<!\*)\*([^\n*]+?)\*(?!\*)/g, '<em>$1</em>');
  s = s.replace(/(?<![\w_])_([^\n_]+?)_(?![\w_])/g, '<em>$1</em>');

  // Belirteçleri geri aç
  s = s.replace(/\u0001T(\d+)\u0001/g, (_, idx) => tokens[Number(idx)] || '');
  return s;
}

export function markdownToHtml(markdown = '') {
  const text = String(markdown || '').replace(/\r\n/g, '\n');
  if (!text.trim()) {
    return '<p><br></p>';
  }

  const lines = text.split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Kod bloğu
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(escapeHtml(lines[i]));
        i += 1;
      }
      i += 1;
      out.push(`<pre data-lang="${escapeHtml(lang)}"><code>${codeLines.join('\n') || '<br>'}</code></pre>`);
      continue;
    }

    // Yatay ayırıcı
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push('<hr>');
      i += 1;
      continue;
    }

    // Başlıklar (boş '# ', '## ', '### ' dahil)
    const hMatch = /^(#{1,3})(?:\s+(.*))?$/.exec(trimmed);
    if (hMatch) {
      const level = hMatch[1].length;
      out.push(`<h${level}>${sanitizeInlineHtml(hMatch[2] || '') || '<br>'}</h${level}>`);
      i += 1;
      continue;
    }

    // Hizalanmış blok (<p|h1|h2|h3|blockquote data-align="...">...</...>)
    const alignMatch = /^<(p|h1|h2|h3|blockquote)\s+data-align=["'](left|center|right|justify)["']\s*>([\s\S]*)<\/\1>$/i.exec(trimmed);
    if (alignMatch) {
      const tag = alignMatch[1].toLowerCase();
      const align = alignMatch[2].toLowerCase();
      const inner = sanitizeInlineHtml(alignMatch[3]) || '<br>';
      const alignAttr = align !== 'left' ? ` data-align="${align}" style="text-align:${align}"` : '';
      out.push(`<${tag}${alignAttr}>${inner}</${tag}>`);
      i += 1;
      continue;
    }

    // Alıntı
    if (trimmed.startsWith('>')) {
      const qLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const inner = qLines.map((ql) => sanitizeInlineHtml(ql)).join('<br>');
      out.push(`<blockquote>${inner || '<br>'}</blockquote>`);
      continue;
    }

    // Görev listesi (- [ ] / - [x], boş içerik dahil)
    if (/^[-*+]\s+\[([ xX])\](?:\s+(.*))?$/.test(trimmed)) {
      const items = [];
      while (i < lines.length) {
        const tm = /^[-*+]\s+\[([ xX])\](?:\s+(.*))?$/.exec(lines[i].trim());
        if (!tm) break;
        const checked = tm[1].toLowerCase() === 'x';
        items.push(
          `<li data-task="true" data-checked="${checked}"><input type="checkbox" class="task-check"${checked ? ' checked' : ''} contenteditable="false"><span class="task-text">${sanitizeInlineHtml(tm[2] || '') || '<br>'}</span></li>`
        );
        i += 1;
      }
      out.push(`<ul class="task-list">${items.join('')}</ul>`);
      continue;
    }

    // Madde listesi (boş '- ' dahil; hr kontrolü daha önce yapılmıştır)
    if (/^[-*+](?:\s+(.*))?$/.test(trimmed)) {
      const items = [];
      while (i < lines.length) {
        const ulm = /^[-*+](?:\s+(.*))?$/.exec(lines[i].trim());
        if (!ulm || /^\[([ xX])\](?:\s|$)/.test(ulm[1] || '')) break;
        items.push(`<li>${sanitizeInlineHtml(ulm[1] || '') || '<br>'}</li>`);
        i += 1;
      }
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    // Numaralı liste (boş '1. ' dahil)
    if (/^\d+[.)](?:\s+(.*))?$/.test(trimmed)) {
      const items = [];
      while (i < lines.length) {
        const olm = /^\d+[.)](?:\s+(.*))?$/.exec(lines[i].trim());
        if (!olm) break;
        items.push(`<li>${sanitizeInlineHtml(olm[1] || '') || '<br>'}</li>`);
        i += 1;
      }
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Normal paragraf
    out.push(`<p>${sanitizeInlineHtml(line)}</p>`);
    i += 1;
  }

  return out.length > 0 ? out.join('') : '<p><br></p>';
}

function inlineNodeToMarkdown(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.nodeValue || '').replace(/\u200B/g, '').replace(/\u00a0/g, ' ');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return '';

  const tag = node.tagName.toLowerCase();
  if (tag === 'br') return '\n';
  if (tag === 'input') return '';
  if (node.classList?.contains('a4-page-spacer') || node.hasAttribute?.('data-a4-spacer')) return '';

  let inner = '';
  for (const child of node.childNodes) {
    inner += inlineNodeToMarkdown(child);
  }
  if (!inner) return '';

  // Kalın + İtalik birleşimini ***...*** olarak temiz serileştir
  if ((tag === 'strong' || tag === 'b') && node.childNodes.length === 1) {
    const only = node.firstChild;
    if (only.nodeType === Node.ELEMENT_NODE && (only.tagName.toLowerCase() === 'em' || only.tagName.toLowerCase() === 'i')) {
      return `***${inlineNodeToMarkdown(only.firstChild ? only : { childNodes: [] }).replace(/^\*|\*$/g, '')}***`;
    }
  }
  if (tag === 'strong' || tag === 'b') {
    const onlyChild = node.children.length === 1 && node.childNodes.length === 1 ? node.children[0] : null;
    if (onlyChild && (onlyChild.tagName.toLowerCase() === 'em' || onlyChild.tagName.toLowerCase() === 'i')) {
      let nested = '';
      for (const c of onlyChild.childNodes) nested += inlineNodeToMarkdown(c);
      return nested ? `***${nested}***` : '';
    }
    return `**${inner}**`;
  }
  if (tag === 'em' || tag === 'i') {
    const onlyChild = node.children.length === 1 && node.childNodes.length === 1 ? node.children[0] : null;
    if (onlyChild && (onlyChild.tagName.toLowerCase() === 'strong' || onlyChild.tagName.toLowerCase() === 'b')) {
      let nested = '';
      for (const c of onlyChild.childNodes) nested += inlineNodeToMarkdown(c);
      return nested ? `***${nested}***` : '';
    }
    return `*${inner}*`;
  }
  if (tag === 's' || tag === 'del' || tag === 'strike') {
    return `~~${inner}~~`;
  }
  if (tag === 'u') {
    return `<u>${inner}</u>`;
  }
  if (tag === 'mark') {
    return `<mark>${inner}</mark>`;
  }
  if (tag === 'code') {
    return `\`${inner.replaceAll('`', '')}\``;
  }
  if (tag === 'span') {
    const weight = node.getAttribute('data-weight');
    const font = node.getAttribute('data-font');
    const safeFont = sanitizeFontName(font);
    const attrs = [];
    if (weight === 'light') attrs.push('data-weight="light"');
    if (safeFont) attrs.push(`data-font="${safeFont}"`);
    if (attrs.length > 0) {
      return `<span ${attrs.join(' ')}>${inner}</span>`;
    }
    return inner;
  }
  if (tag === 'a') {
    const wikiTarget = node.getAttribute('data-wiki-target');
    if (wikiTarget) {
      const noExt = wikiTarget.replace(/\.md$/i, '');
      const base = noExt.includes('/') ? noExt.split('/').pop() : noExt;
      return inner === base || inner === wikiTarget ? `[[${wikiTarget}]]` : `[[${wikiTarget}|${inner}]]`;
    }
    return inner;
  }
  return inner;
}

function childrenInlineMd(el) {
  let out = '';
  for (const c of el.childNodes) {
    out += inlineNodeToMarkdown(c);
  }
  return out;
}

export function htmlToMarkdown(rootEl) {
  const blocks = [];

  function walkBlock(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = (node.nodeValue || '').replace(/\u200B/g, '').replace(/\u00a0/g, ' ').trim();
      if (t) blocks.push(t);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.classList?.contains('a4-page-spacer') || node.hasAttribute?.('data-a4-spacer')) return;

    const getAlign = (el) => {
      const raw = el.getAttribute?.('data-align') || el.style?.textAlign || '';
      return ['center', 'right', 'justify'].includes(raw) ? raw : '';
    };
    const wrapAligned = (el, t, innerMd) => {
      const align = getAlign(el);
      if (align) return `<${t} data-align="${align}">${innerMd}</${t}>`;
      return null;
    };

    const tag = node.tagName.toLowerCase();
    if (tag === 'h1') {
      const md = childrenInlineMd(node).trim();
      blocks.push(wrapAligned(node, 'h1', md) || `# ${md}`);
      return;
    }
    if (tag === 'h2') {
      const md = childrenInlineMd(node).trim();
      blocks.push(wrapAligned(node, 'h2', md) || `## ${md}`);
      return;
    }
    if (tag === 'h3') {
      const md = childrenInlineMd(node).trim();
      blocks.push(wrapAligned(node, 'h3', md) || `### ${md}`);
      return;
    }
    if (tag === 'hr') {
      blocks.push('---');
      return;
    }
    if (tag === 'pre') {
      const lang = node.getAttribute('data-lang') || '';
      const code = (node.textContent || '').replace(/\r\n/g, '\n');
      blocks.push(`\`\`\`${lang}\n${code}\n\`\`\``);
      return;
    }
    if (tag === 'blockquote') {
      const raw = childrenInlineMd(node).replace(/\r\n/g, '\n');
      const aligned = wrapAligned(node, 'blockquote', raw.replace(/\n/g, ' '));
      if (aligned) {
        blocks.push(aligned);
        return;
      }
      const qLines = raw.split('\n').map((l) => `> ${l.trim()}`);
      blocks.push(qLines.join('\n'));
      return;
    }
    if (tag === 'ul') {
      const lines = [];
      for (const li of node.children) {
        if (li.tagName.toLowerCase() !== 'li') continue;
        const isTask = li.getAttribute('data-task') === 'true' || li.querySelector('input.task-check');
        if (isTask) {
          const cb = li.querySelector('input.task-check');
          const checked = cb ? cb.checked : li.getAttribute('data-checked') === 'true';
          const textWrap = li.querySelector('.task-text') || li;
          lines.push(`- [${checked ? 'x' : ' '}] ${childrenInlineMd(textWrap).trim()}`);
        } else {
          lines.push(`- ${childrenInlineMd(li).trim()}`);
        }
      }
      if (lines.length > 0) blocks.push(lines.join('\n'));
      return;
    }
    if (tag === 'ol') {
      const lines = [];
      let idx = 1;
      for (const li of node.children) {
        if (li.tagName.toLowerCase() !== 'li') continue;
        lines.push(`${idx}. ${childrenInlineMd(li).trim()}`);
        idx += 1;
      }
      if (lines.length > 0) blocks.push(lines.join('\n'));
      return;
    }
    if (tag === 'p' || tag === 'div') {
      const md = childrenInlineMd(node).replace(/\n+$/, '');
      if (md.trim()) {
        blocks.push(wrapAligned(node, 'p', md) || md);
      }
      return;
    }

    const fallback = inlineNodeToMarkdown(node).trim();
    if (fallback) blocks.push(fallback);
  }

  for (const child of rootEl.childNodes) {
    walkBlock(child);
  }

  return blocks.join('\n\n').replace(/\n{3,}/g, '\n\n').trim() + (blocks.length ? '\n' : '');
}

export function extractOutline(markdown = '') {
  const headings = [];
  const lines = String(markdown || '').split('\n');
  for (const line of lines) {
    const m = /^(#{1,3})\s+(.+)$/.exec(line.trim());
    if (m) {
      headings.push({ level: m[1].length, text: m[2].replace(/[*_`~<>]/g, '').trim() });
    }
  }
  return headings;
}
