/**
 * Gerçek A4 sayfalama motoru (WYSIWYG).
 * - Sayfa sınırını aşan blokları ve uzun tek paragraf içi taşan satırları
 *   otomatik olarak bir sonraki A4 sayfasının üst kenarına taşır.
 * - Markdown çıktısını (.md / .docx) ve geri al/kaydet akışını kirletmez.
 * - Kararlı sayfa durumunda gereksiz DOM manipülasyonundan kaçınır.
 */

export const A4_HEIGHT_PX = (297 / 25.4) * 96; // 1122.52 px (gerçek ISO A4 @ 96dpi)
export const PAGE_GAP_PX = 26;
export const PAGE_STEP_PX = A4_HEIGHT_PX + PAGE_GAP_PX;
export const PAGE_TOP_MARGIN_PX = Math.round((24 / 25.4) * 96); // 91 px (~24mm)
export const PAGE_BOTTOM_MARGIN_PX = Math.round((22 / 25.4) * 96); // 83 px (~22mm)

const SPACER_CLASS = 'a4-page-spacer';
const SPACER_ATTR = 'data-a4-spacer';
const MAX_BREAKS_PER_BLOCK = 40;
const PUSH_TOLERANCE_PX = 1;
const VALID_TOLERANCE_PX = 3;
const WHOLE_BLOCK_TAGS = new Set(['H1', 'H2', 'H3', 'HR', 'PRE']);
const SPLITTABLE_BLOCK_TAGS = new Set(['P', 'DIV', 'BLOCKQUOTE', 'LI']);

function isPageSpacer(node) {
  return Boolean(
    node &&
      node.nodeType === Node.ELEMENT_NODE &&
      (node.classList?.contains(SPACER_CLASS) || node.hasAttribute?.(SPACER_ATTR))
  );
}

function getPageMetrics(pageIdx) {
  const safeIdx = Math.max(0, pageIdx);
  const pageStart = safeIdx * PAGE_STEP_PX;
  const pageContentTop = pageStart + PAGE_TOP_MARGIN_PX;
  const pageContentBottom = pageStart + A4_HEIGHT_PX - PAGE_BOTTOM_MARGIN_PX;
  const nextPageContentTop = (safeIdx + 1) * PAGE_STEP_PX + PAGE_TOP_MARGIN_PX;
  return {
    pageIdx: safeIdx,
    pageStart,
    pageContentTop,
    pageContentBottom,
    nextPageContentTop,
  };
}

function toPaperPx(clientY, paperTop, zoom) {
  return (clientY - paperTop) / zoom;
}

function getLineBoxMetricsFromRect(rect, lineHeightPx, paperTop, zoom) {
  const glyphH = rect.height / zoom;
  const halfLeading = lineHeightPx > glyphH ? (lineHeightPx - glyphH) / 2 : 0;
  return {
    top: toPaperPx(rect.top, paperTop, zoom) - halfLeading,
    bottom: toPaperPx(rect.bottom, paperTop, zoom) + halfLeading,
  };
}

function getRangeMaxBottomPx(range, paperTop, zoom, lineHeightPx = 0) {
  const rects = range.getClientRects();
  let maxBot = -Infinity;
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (r && r.height > 0) {
      const bot = lineHeightPx > 0
        ? getLineBoxMetricsFromRect(r, lineHeightPx, paperTop, zoom).bottom
        : toPaperPx(r.bottom, paperTop, zoom);
      if (bot > maxBot) maxBot = bot;
    }
  }
  if (maxBot === -Infinity) {
    const br = range.getBoundingClientRect();
    if (br && br.height > 0) {
      maxBot = lineHeightPx > 0
        ? getLineBoxMetricsFromRect(br, lineHeightPx, paperTop, zoom).bottom
        : toPaperPx(br.bottom, paperTop, zoom);
    }
  }
  return maxBot;
}

function getRangeFirstVisibleRect(range) {
  const rects = range.getClientRects();
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (r && r.height > 0) return r;
  }
  const br = range.getBoundingClientRect();
  return br && br.height > 0 ? br : null;
}

function getRangeOverflowCharRect(node, offset, pageContentBottom, paperTop, zoom, lineHeightPx = 0) {
  const len = node.nodeValue?.length || 0;
  if (offset >= len) return null;
  const r = document.createRange();
  r.setStart(node, offset);
  r.setEnd(node, Math.min(len, offset + 1));
  const rect = getRangeFirstVisibleRect(r);
  const rectBot = rect
    ? (lineHeightPx > 0
      ? getLineBoxMetricsFromRect(rect, lineHeightPx, paperTop, zoom).bottom
      : toPaperPx(rect.bottom, paperTop, zoom))
    : -Infinity;
  if (rect && rectBot > pageContentBottom + 0.5) {
    return rect;
  }
  // Boşluk veya görünmez karakter ise aynı düğümde taşan ilk görünür karaktere bak
  for (let i = offset + 1; i < len; i++) {
    r.setStart(node, i);
    r.setEnd(node, i + 1);
    const cr = getRangeFirstVisibleRect(r);
    if (cr && cr.width > 0) {
      const crBot = lineHeightPx > 0
        ? getLineBoxMetricsFromRect(cr, lineHeightPx, paperTop, zoom).bottom
        : toPaperPx(cr.bottom, paperTop, zoom);
      if (crBot > pageContentBottom + 0.5) {
        return cr;
      }
    }
  }
  return rect;
}

/**
 * Verilen blok içindeki tüm sayfa itme ve spacer düğümlerini temizler.
 */
export function clearPagination(editorSurface) {
  if (!editorSurface) return;

  editorSurface.querySelectorAll('[data-page-push]').forEach((el) => {
    el.style.marginTop = el.dataset.origMarginTop || '';
    delete el.dataset.pagePush;
    delete el.dataset.origMarginTop;
    delete el.dataset.naturalMarginTop;
  });

  const spacers = [...editorSurface.querySelectorAll(`.${SPACER_CLASS}, [${SPACER_ATTR}]`)];
  if (spacers.length > 0) {
    const parents = new Set();
    for (const sp of spacers) {
      if (sp.parentNode) parents.add(sp.parentNode);
      sp.remove();
    }
    for (const p of parents) {
      if (p.isConnected) p.normalize();
    }
  }
}

/**
 * Bir düğümün blok içindeki mantıksal konumunu (spacer düğümlerini atlayarak) hesaplar.
 */
function measureLogicalPoint(block, container, offset) {
  let count = 0;
  let afterSpacer = false;
  let found = false;

  function walk(node) {
    if (found) return;
    if (isPageSpacer(node)) return;

    if (node.nodeType === Node.TEXT_NODE) {
      const len = (node.nodeValue || '').length;
      if (node === container) {
        count += Math.max(0, Math.min(len, offset));
        // Bu metin düğümünün hemen solunda spacer varsa ve offset 0 ise
        if (offset === 0) {
          let prev = node.previousSibling;
          while (prev && prev.nodeType === Node.TEXT_NODE && (prev.nodeValue || '').length === 0) {
            prev = prev.previousSibling;
          }
          if (isPageSpacer(prev)) afterSpacer = true;
        }
        found = true;
        return;
      }
      count += len;
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return;

    if (node.tagName === 'BR') {
      if (node === container) {
        found = true;
        return;
      }
      count += 1;
      return;
    }

    if (node === container) {
      const children = node.childNodes;
      const limit = Math.max(0, Math.min(children.length, offset));
      for (let i = 0; i < limit; i++) {
        walk(children[i]);
        if (found) return;
      }
      if (limit > 0 && isPageSpacer(children[limit - 1])) {
        afterSpacer = true;
      }
      found = true;
      return;
    }

    for (const child of node.childNodes) {
      walk(child);
      if (found) return;
    }
  }

  walk(block);
  return { offset: count, afterSpacer };
}

function resolveLogicalPoint(block, targetOffset, preferAfterSpacer = false) {
  let remaining = Math.max(0, targetOffset);
  let lastText = null;
  let result = null;
  let passedSpacerAtExactZero = false;

  function findFirstNodeAfter(startNode) {
    let cur = startNode;
    while (cur && cur !== block) {
      let next = cur.nextSibling;
      while (next) {
        if (!isPageSpacer(next)) {
          const hit = findFirstContentLeaf(next);
          if (hit) return hit;
        }
        next = next.nextSibling;
      }
      cur = cur.parentNode;
    }
    return null;
  }

  function findFirstContentLeaf(node) {
    if (!node || isPageSpacer(node)) return null;
    if (node.nodeType === Node.TEXT_NODE) return { node, offset: 0 };
    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    if (node.tagName === 'BR') {
      const parent = node.parentNode;
      const idx = [...parent.childNodes].indexOf(node);
      return { node: parent, offset: Math.max(0, idx) };
    }
    for (const ch of node.childNodes) {
      const hit = findFirstContentLeaf(ch);
      if (hit) return hit;
    }
    return null;
  }

  function walk(node) {
    if (result) return;
    if (isPageSpacer(node)) {
      if (remaining === 0) passedSpacerAtExactZero = true;
      return;
    }

    if (node.nodeType === Node.TEXT_NODE) {
      const len = (node.nodeValue || '').length;
      lastText = node;
      if (remaining <= len) {
        if (remaining === len && preferAfterSpacer) {
          // Eğer hemen sonra spacer geliyorsa spacer sonrasındaki metin düğümünün başına atla
          let next = node.nextSibling;
          while (next && next.nodeType === Node.TEXT_NODE && (next.nodeValue || '').length === 0) {
            next = next.nextSibling;
          }
          if (isPageSpacer(next)) {
            const after = findFirstNodeAfter(next);
            if (after) {
              result = after;
              return;
            }
          }
        }
        result = { node, offset: remaining };
        return;
      }
      remaining -= len;
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return;

    if (node.tagName === 'BR') {
      if (remaining === 0 || passedSpacerAtExactZero) {
        const parent = node.parentNode;
        const idx = [...parent.childNodes].indexOf(node);
        result = { node: parent, offset: Math.max(0, idx) };
        return;
      }
      remaining -= 1;
      return;
    }

    for (const child of node.childNodes) {
      walk(child);
      if (result) return;
    }
  }

  walk(block);
  if (result) return result;
  if (lastText) return { node: lastText, offset: (lastText.nodeValue || '').length };
  return { node: block, offset: 0 };
}

function getBlockIndexPath(rootEl, targetNode) {
  const cur = targetNode.nodeType === Node.ELEMENT_NODE ? targetNode : targetNode.parentElement;
  if (!cur || !rootEl.contains(cur)) return null;
  let top = cur;
  while (top && top !== rootEl && top.parentElement !== rootEl) {
    top = top.parentElement;
  }
  if (!top || top === rootEl) return null;
  const blockIdx = [...rootEl.children].indexOf(top);
  if (blockIdx === -1) return null;
  const textContent = (top.textContent || '').replace(/[\u200B\s]/g, '');
  const isEmptyBlock = textContent.length === 0 && !top.querySelector('input');
  return { block: top, blockIdx, isEmptyBlock };
}

/**
 * Aktif imleç/seçimi sayfa kırıcı spacer'lardan bağımsız (mantıksal) olarak kaydeder.
 */
export function saveLogicalSelection(rootEl) {
  if (!rootEl || document.activeElement !== rootEl) return null;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!rootEl.contains(range.commonAncestorContainer)) return null;

  const startInfo = getBlockIndexPath(rootEl, range.startContainer);
  const endInfo = getBlockIndexPath(rootEl, range.endContainer);
  if (!startInfo || !endInfo) return null;

  const startPt = measureLogicalPoint(startInfo.block, range.startContainer, range.startOffset);
  const endPt = range.collapsed
    ? startPt
    : measureLogicalPoint(endInfo.block, range.endContainer, range.endOffset);

  return {
    collapsed: range.collapsed,
    start: {
      blockIdx: startInfo.blockIdx,
      isEmptyBlock: startInfo.isEmptyBlock,
      offset: startPt.offset,
      afterSpacer: startPt.afterSpacer,
    },
    end: {
      blockIdx: endInfo.blockIdx,
      isEmptyBlock: endInfo.isEmptyBlock,
      offset: endPt.offset,
      afterSpacer: endPt.afterSpacer,
    },
  };
}

/**
 * Daha önce kaydedilmiş mantıksal seçimi geri yükler.
 */
export function restoreLogicalSelection(rootEl, saved) {
  if (!rootEl || !saved) return false;
  const children = rootEl.children;
  const startBlock = children[saved.start.blockIdx];
  const endBlock = children[saved.end.blockIdx];
  if (!startBlock || !endBlock) return false;

  const resolveEndpoint = (block, ep) => {
    if (ep.isEmptyBlock) {
      const taskText = block.querySelector?.('.task-text');
      return { node: taskText || block, offset: 0 };
    }
    return resolveLogicalPoint(block, ep.offset, ep.afterSpacer);
  };

  try {
    const startPt = resolveEndpoint(startBlock, saved.start);
    const range = document.createRange();
    range.setStart(startPt.node, startPt.offset);
    if (saved.collapsed) {
      range.collapse(true);
    } else {
      const endPt = resolveEndpoint(endBlock, saved.end);
      range.setEnd(endPt.node, endPt.offset);
    }
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    return true;
  } catch {
    return false;
  }
}

function getLastVisibleRectBefore(block, targetSpacer, paperTop, zoom) {
  const blockLh = getLineHeightPx(block);
  let lastBot = -Infinity;
  let stopped = false;
  const r = document.createRange();

  function walk(node) {
    if (stopped || !node) return;
    if (node === targetSpacer) {
      stopped = true;
      return;
    }
    if (isPageSpacer(node)) return;

    if (node.nodeType === Node.TEXT_NODE) {
      if ((node.nodeValue || '').length === 0) return;
      const effLh = Math.max(blockLh, getLineHeightPx(node.parentElement || block));
      r.selectNodeContents(node);
      const b = getRangeMaxBottomPx(r, paperTop, zoom, effLh);
      if (b > lastBot) lastBot = b;
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.tagName === 'INPUT') return;

    if (node.tagName === 'BR') {
      const rect = node.getBoundingClientRect();
      if (rect && rect.height > 0) {
        const b = getLineBoxMetricsFromRect(rect, blockLh, paperTop, zoom).bottom;
        if (b > lastBot) lastBot = b;
      }
      return;
    }

    for (const ch of node.childNodes) {
      walk(ch);
      if (stopped) return;
    }
  }

  walk(block);
  return lastBot === -Infinity ? null : lastBot;
}

function getFirstVisibleTopAfter(block, spacerEl, paperTop, zoom) {
  let foundSpacer = false;
  let resultTop = null;
  const r = document.createRange();

  function walk(node) {
    if (resultTop !== null) return;
    if (node === spacerEl) {
      foundSpacer = true;
      return;
    }
    if (isPageSpacer(node)) return;

    if (!foundSpacer) {
      if (node.nodeType === Node.ELEMENT_NODE && node.contains(spacerEl)) {
        for (const ch of node.childNodes) {
          walk(ch);
          if (resultTop !== null) return;
        }
      }
      return;
    }

    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.nodeValue || '';
      if (!text.length) return;
      // Görünür ilk karakteri ölç
      for (let i = 0; i < text.length; i++) {
        r.setStart(node, i);
        r.setEnd(node, i + 1);
        const rect = getRangeFirstVisibleRect(r);
        if (rect && (rect.width > 0 || text[i] !== ' ')) {
          resultTop = toPaperPx(rect.top, paperTop, zoom);
          return;
        }
      }
      r.selectNodeContents(node);
      const fallback = getRangeFirstVisibleRect(r);
      if (fallback) {
        resultTop = toPaperPx(fallback.top, paperTop, zoom);
      }
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.tagName === 'INPUT') return;

    if (node.tagName === 'BR') {
      const rect = node.getBoundingClientRect();
      if (rect && rect.height > 0) resultTop = toPaperPx(rect.top, paperTop, zoom);
      return;
    }

    for (const ch of node.childNodes) {
      walk(ch);
      if (resultTop !== null) return;
    }
  }

  walk(block);
  return resultTop;
}

/**
 * Bir blok içinde `pageContentBottom` sınırını ilk aşan satır kırılım noktasını bulur.
 * `skipAfterSpacer` verilirse yalnızca o spacer'dan sonraki içeriği tarar.
 */
export function findOverflowLineBreak(block, pageContentBottom, paperTop, zoom, { skipAfterSpacer = null, segmentTopPx = null } = {}) {
  const blkRect = block.getBoundingClientRect();
  const cs = window.getComputedStyle(block);
  const blockLh = getLineHeightPx(block);
  const padTop = parseFloat(cs.paddingTop) || 0;
  const borderTop = parseFloat(cs.borderTopWidth) || 0;
  const padBottom = parseFloat(cs.paddingBottom) || 0;
  const borderBottom = parseFloat(cs.borderBottomWidth) || 0;
  const baseTopPx = segmentTopPx !== null
    ? segmentTopPx
    : toPaperPx(blkRect.top, paperTop, zoom) + (skipAfterSpacer ? 0 : padTop + borderTop);
  const effectiveBottom = pageContentBottom - padBottom - borderBottom;
  const firstLineThreshold = Math.max(4, blockLh * 0.65);
  const range = document.createRange();

  let active = !skipAfterSpacer;

  function scan(node) {
    if (!node) return null;
    if (node === skipAfterSpacer) {
      active = true;
      return null;
    }
    if (isPageSpacer(node)) return null;

    if (!active) {
      if (node.nodeType === Node.ELEMENT_NODE && node.contains(skipAfterSpacer)) {
        for (const ch of node.childNodes) {
          const hit = scan(ch);
          if (hit) return hit;
        }
      }
      return null;
    }

    if (node.nodeType === Node.TEXT_NODE) {
      const val = node.nodeValue || '';
      const len = val.length;
      if (len === 0) return null;

      const effLh = Math.max(blockLh, getLineHeightPx(node.parentElement || block));
      range.setStart(node, 0);
      range.setEnd(node, len);
      const maxBot = getRangeMaxBottomPx(range, paperTop, zoom, effLh);
      if (maxBot <= effectiveBottom + 0.5) return null;

      // Monotonik önek ikili araması: sınırı aşan en küçük karakter indeksi
      let lo = 0;
      let hi = len - 1;
      let ans = len - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        range.setStart(node, 0);
        range.setEnd(node, mid + 1);
        const mb = getRangeMaxBottomPx(range, paperTop, zoom, effLh);
        if (mb > effectiveBottom + 0.5) {
          ans = mid;
          hi = mid - 1;
        } else {
          lo = mid + 1;
        }
      }

      const charRect = getRangeOverflowCharRect(node, ans, effectiveBottom, paperTop, zoom, effLh);
      const lineTopPx = charRect
        ? getLineBoxMetricsFromRect(charRect, effLh, paperTop, zoom).top
        : baseTopPx;

      if (lineTopPx <= baseTopPx + firstLineThreshold && !skipAfterSpacer) {
        return { pushWholeBlock: true, lineTopPx };
      }
      if (lineTopPx <= baseTopPx + firstLineThreshold && skipAfterSpacer) {
        // Zaten sayfa başında ama hâlâ tek satır sığmıyorsa (aşırı büyük font vb.) döngüyü engelle
        return null;
      }
      return { node, offset: ans, lineTopPx };
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    if (node.tagName === 'INPUT') return null;

    if (node.tagName === 'BR') {
      const r = node.getBoundingClientRect();
      if (r && r.height > 0) {
        const m = getLineBoxMetricsFromRect(r, blockLh, paperTop, zoom);
        if (m.bottom > effectiveBottom + 0.5) {
          if (m.top <= baseTopPx + firstLineThreshold && !skipAfterSpacer) return { pushWholeBlock: true, lineTopPx: m.top };
          if (m.top <= baseTopPx + firstLineThreshold && skipAfterSpacer) return null;
          return { beforeNode: node, lineTopPx: m.top };
        }
      }
      return null;
    }

    for (const ch of node.childNodes) {
      const hit = scan(ch);
      if (hit) return hit;
    }
    return null;
  }

  return scan(block);
}

function pushBlockToY(block, currentTopPx, targetTopPx, paperTop, zoom) {
  const push = Math.max(0, Math.round(targetTopPx - currentTopPx));
  if (push <= 0 || push >= A4_HEIGHT_PX * 1.5) return false;
  const curMargin = parseFloat(window.getComputedStyle(block).marginTop) || 0;
  if (!('origMarginTop' in block.dataset)) {
    block.dataset.origMarginTop = block.style.marginTop || '';
    block.dataset.naturalMarginTop = String(curMargin);
  }
  const prevPush = Number(block.dataset.pagePush || 0);
  let nextMargin = Math.round(curMargin + push);
  block.style.marginTop = `${nextMargin}px`;

  // CSS margin-collapsing nedeniyle eksik kayma olduysa gerçek konuma göre telafi et
  if (paperTop !== undefined && zoom > 0) {
    const actualTopPx = toPaperPx(block.getBoundingClientRect().top, paperTop, zoom);
    const delta = Math.round(targetTopPx - actualTopPx);
    if (Math.abs(delta) >= 1 && nextMargin + delta >= 0) {
      nextMargin += delta;
      block.style.marginTop = `${nextMargin}px`;
    }
  }

  block.dataset.pagePush = String(prevPush + push);
  return true;
}

function insertSpacerAtBreak(brk, initialHeightPx, block) {
  const spacer = document.createElement('span');
  spacer.className = SPACER_CLASS;
  spacer.setAttribute(SPACER_ATTR, '1');
  spacer.setAttribute('contenteditable', 'false');
  spacer.style.height = `${Math.max(1, Math.round(initialHeightPx))}px`;

  if (brk.beforeNode && brk.beforeNode.parentNode) {
    let target = brk.beforeNode;
    while (block && target.parentNode && target.parentNode !== block && target === target.parentNode.firstChild) {
      target = target.parentNode;
    }
    target.parentNode.insertBefore(spacer, target);
    return spacer;
  }

  const textNode = brk.node;
  if (!textNode || !textNode.parentNode) return null;
  const len = (textNode.nodeValue || '').length;
  const off = Math.max(0, Math.min(len, brk.offset));

  if (off === 0) {
    // Inline etiket (<mark>, <code>, <strong>...) başında bölünmeyi engelle: üste tırman
    let target = textNode;
    while (block && target.parentNode && target.parentNode !== block && target === target.parentNode.firstChild) {
      target = target.parentNode;
    }
    target.parentNode.insertBefore(spacer, target);
  } else if (off >= len) {
    textNode.parentNode.insertBefore(spacer, textNode.nextSibling);
  } else {
    const tail = textNode.splitText(off);
    tail.parentNode.insertBefore(spacer, tail);
  }
  return spacer;
}

function getLineHeightPx(el) {
  const cs = window.getComputedStyle(el);
  const lh = parseFloat(cs.lineHeight);
  if (Number.isFinite(lh) && lh > 0) return lh;
  const fs = parseFloat(cs.fontSize) || 18;
  return fs * 1.65;
}

function getPrevContentBottomPx(el, paperTop, zoom) {
  let prev = el.previousElementSibling;
  while (prev && isPageSpacer(prev)) prev = prev.previousElementSibling;
  if (!prev) return null;
  const r = prev.getBoundingClientRect();
  return r && r.height >= 0 ? toPaperPx(r.bottom, paperTop, zoom) : null;
}

function paginateSingleBlock(blk, paperTop, zoom) {
  if (!blk || blk.nodeType !== Node.ELEMENT_NODE || isPageSpacer(blk)) return;
  const tag = blk.tagName;

  if (tag === 'UL' || tag === 'OL') {
    for (const li of [...blk.children]) {
      if (li.tagName === 'LI') {
        paginateSingleBlock(li, paperTop, zoom);
      }
    }
    return;
  }

  let r = blk.getBoundingClientRect();
  if (r.height === 0 && tag !== 'HR') return;

  let topPx = toPaperPx(r.top, paperTop, zoom);
  let botPx = toPaperPx(r.bottom, paperTop, zoom);
  let m = getPageMetrics(Math.floor(Math.max(0, topPx) / PAGE_STEP_PX));

  // Bölge 1: Sayfa üst boşluğunun içinde (2. sayfa ve sonrası)
  if (m.pageIdx > 0 && topPx < m.pageContentTop - PUSH_TOLERANCE_PX) {
    if (pushBlockToY(blk, topPx, m.pageContentTop, paperTop, zoom)) {
      r = blk.getBoundingClientRect();
      topPx = toPaperPx(r.top, paperTop, zoom);
      botPx = toPaperPx(r.bottom, paperTop, zoom);
      m = getPageMetrics(Math.floor(Math.max(0, topPx) / PAGE_STEP_PX));
    }
  } else if (topPx >= m.pageContentBottom - PUSH_TOLERANCE_PX) {
    // Bölge 2: Alt boşluk veya sayfa arası kırılım bandında (boş <p><br></p> dahil)
    if (pushBlockToY(blk, topPx, m.nextPageContentTop, paperTop, zoom)) {
      r = blk.getBoundingClientRect();
      topPx = toPaperPx(r.top, paperTop, zoom);
      botPx = toPaperPx(r.bottom, paperTop, zoom);
      m = getPageMetrics(Math.floor(Math.max(0, topPx) / PAGE_STEP_PX));
    }
  }

  // Bölge 3: Blok sayfa alt sınırını aşıyor
  if (botPx <= m.pageContentBottom + 0.5) return;

  if (WHOLE_BLOCK_TAGS.has(tag)) {
    const hPx = botPx - topPx;
    if (hPx < A4_HEIGHT_PX * 0.85) {
      pushBlockToY(blk, topPx, m.nextPageContentTop, paperTop, zoom);
    }
    return;
  }

  if (!SPLITTABLE_BLOCK_TAGS.has(tag)) return;

  let lastSpacer = null;
  let curPageIdx = m.pageIdx;
  let segTopPx = topPx;

  for (let i = 0; i < MAX_BREAKS_PER_BLOCK; i++) {
    const curM = getPageMetrics(curPageIdx);
    r = blk.getBoundingClientRect();
    botPx = toPaperPx(r.bottom, paperTop, zoom);
    if (botPx <= curM.pageContentBottom + 0.5) break;

    const brk = findOverflowLineBreak(blk, curM.pageContentBottom, paperTop, zoom, {
      skipAfterSpacer: lastSpacer,
      segmentTopPx: segTopPx,
    });
    if (!brk) break;

    if (brk.pushWholeBlock) {
      if (pushBlockToY(blk, topPx, curM.nextPageContentTop, paperTop, zoom)) {
        r = blk.getBoundingClientRect();
        topPx = toPaperPx(r.top, paperTop, zoom);
        segTopPx = topPx;
        curPageIdx = Math.floor(Math.max(0, topPx) / PAGE_STEP_PX);
        continue;
      }
      break;
    }

    const initialH = Math.max(1, Math.ceil(curM.nextPageContentTop - brk.lineTopPx));
    const spacer = insertSpacerAtBreak(brk, initialH, blk);
    if (!spacer) break;

    // Öz-kalibrasyon: spacer alt kenarını (sonraki satır kutusunun üstünü) tam nextPageContentTop'a oturt
    const actualSpBotPx = toPaperPx(spacer.getBoundingClientRect().bottom, paperTop, zoom);
    const delta = Math.round(curM.nextPageContentTop - actualSpBotPx);
    const nextH = initialH + delta;
    if (Math.abs(delta) >= 1 && nextH > 0) {
      spacer.style.height = `${nextH}px`;
    }

    lastSpacer = spacer;
    segTopPx = toPaperPx(spacer.getBoundingClientRect().bottom, paperTop, zoom);
    curPageIdx += 1;
  }
}

/**
 * Mevcut DOM sayfalamasının hâlâ geçerli olup olmadığını hızlıca kontrol eder.
 * Geçerliyse DOM'a dokunmadan çıkılmasını sağlar (titreme ve seçim kaybını önler).
 */
export function isPaginationStillValid(editorSurface, paperCard, zoom) {
  if (!editorSurface || !paperCard || zoom <= 0) return false;
  const paperRect = paperCard.getBoundingClientRect();
  const paperTop = paperRect.top;

  // 1) Mevcut spacer'lar hâlâ gerekli ve doğru hizalı mı?
  const spacers = editorSurface.querySelectorAll(`.${SPACER_CLASS}`);
  for (const sp of spacers) {
    const blk = sp.closest('p, div, blockquote, li');
    if (!blk) return false;
    const spRect = sp.getBoundingClientRect();
    const spTopPx = toPaperPx(spRect.top, paperTop, zoom);
    const spBotPx = toPaperPx(spRect.bottom, paperTop, zoom);
    const prevPageIdx = Math.floor(Math.max(0, spTopPx) / PAGE_STEP_PX);
    const m = getPageMetrics(prevPageIdx);

    // Spacer alt kenarı sonraki sayfa üstüne hizalı mı?
    if (Math.abs(spBotPx - m.nextPageContentTop) > VALID_TOLERANCE_PX) return false;

    // Üstte metin silindiyse önceki içerik artık daha yüksekte olabilir
    const prevBot = getLastVisibleRectBefore(blk, sp, paperTop, zoom);
    const lh = getLineHeightPx(blk);
    const blkCs = window.getComputedStyle(blk);
    const blkPadBot = (parseFloat(blkCs.paddingBottom) || 0) + (parseFloat(blkCs.borderBottomWidth) || 0);
    const effectivePageBottom = m.pageContentBottom - blkPadBot;
    if (prevBot !== null && prevBot + lh <= effectivePageBottom - 2) {
      return false;
    }

    // Spacer sonrası ilk görünür glif satırı nextPageContentTop civarında mı (yarım-leading toleranslı)?
    const afterTop = getFirstVisibleTopAfter(blk, sp, paperTop, zoom);
    if (
      afterTop !== null &&
      (afterTop < m.nextPageContentTop - VALID_TOLERANCE_PX || afterTop > m.nextPageContentTop + lh * 0.75)
    ) {
      return false;
    }
  }

  // 2) İtilmiş bloklar hâlâ gerekli ve doğru hizalı mı?
  const pushed = editorSurface.querySelectorAll('[data-page-push]');
  for (const el of pushed) {
    const r = el.getBoundingClientRect();
    const topPx = toPaperPx(r.top, paperTop, zoom);
    const pageIdx = Math.floor(Math.max(0, topPx) / PAGE_STEP_PX);
    const m = getPageMetrics(pageIdx);
    if (Math.abs(topPx - m.pageContentTop) > VALID_TOLERANCE_PX) return false;

    if (pageIdx > 0) {
      const prevBot = getPrevContentBottomPx(el, paperTop, zoom);
      const prevM = getPageMetrics(pageIdx - 1);
      const neededH = WHOLE_BLOCK_TAGS.has(el.tagName)
        ? Math.max(12, toPaperPx(r.bottom, paperTop, zoom) - topPx)
        : getLineHeightPx(el);
      const naturalMarginTop = Number(el.dataset.naturalMarginTop || 0);
      let prevSib = el.previousElementSibling;
      while (prevSib && isPageSpacer(prevSib)) prevSib = prevSib.previousElementSibling;
      const prevMarginBottom = prevSib ? parseFloat(window.getComputedStyle(prevSib).marginBottom) || 0 : 0;
      const effGap = Math.max(naturalMarginTop, prevMarginBottom);
      if (prevBot !== null && prevBot + effGap + neededH <= prevM.pageContentBottom - 2) {
        return false;
      }
    }
  }

  // 3) Hiçbir blok (veya liste maddesi) yasaklı bölgede mi veya sınırı aşıyor mu?
  function checkBlock(blk) {
    if (!blk || blk.nodeType !== Node.ELEMENT_NODE || isPageSpacer(blk)) return true;
    if (blk.tagName === 'UL' || blk.tagName === 'OL') {
      for (const li of blk.children) {
        if (li.tagName === 'LI' && !checkBlock(li)) return false;
      }
      return true;
    }

    const r = blk.getBoundingClientRect();
    if (r.height === 0 && blk.tagName !== 'HR') return true;
    const topPx = toPaperPx(r.top, paperTop, zoom);
    const botPx = toPaperPx(r.bottom, paperTop, zoom);
    const pageIdx = Math.floor(Math.max(0, topPx) / PAGE_STEP_PX);
    const m = getPageMetrics(pageIdx);

    if (pageIdx > 0 && topPx < m.pageContentTop - 2) return false;
    if (topPx >= m.pageContentBottom - 1) return false;

    const localSpacers = blk.querySelectorAll(`.${SPACER_CLASS}`);
    if (localSpacers.length === 0) {
      if (botPx > m.pageContentBottom + 1) return false;
    } else {
      const lastSp = localSpacers[localSpacers.length - 1];
      const spBotPx = toPaperPx(lastSp.getBoundingClientRect().bottom, paperTop, zoom);
      const lastPageIdx = Math.floor(Math.max(0, spBotPx) / PAGE_STEP_PX);
      const lastM = getPageMetrics(lastPageIdx);
      if (botPx > lastM.pageContentBottom + 1) return false;
    }
    return true;
  }

  for (const blk of editorSurface.children) {
    if (!checkBlock(blk)) return false;
  }

  return true;
}

function measureContentBottomPx({ editorSurface, markdownSource, paperCard, paperTop, zoom }) {
  if (markdownSource && !markdownSource.hidden) {
    const mr = markdownSource.getBoundingClientRect();
    return toPaperPx(mr.bottom, paperTop, zoom);
  }

  let maxBot = 0;
  if (editorSurface && !editorSurface.hidden) {
    for (let i = editorSurface.children.length - 1; i >= 0; i--) {
      const ch = editorSurface.children[i];
      if (isPageSpacer(ch)) continue;
      const r = ch.getBoundingClientRect();
      if (r.height > 0 || ch.tagName === 'HR') {
        maxBot = Math.max(maxBot, toPaperPx(r.bottom, paperTop, zoom));
        break;
      }
    }
  }

  if (maxBot === 0) {
    const titleBlock = paperCard.querySelector('#docTitleBlock');
    if (titleBlock && !titleBlock.hidden) {
      const tr = titleBlock.getBoundingClientRect();
      if (tr.height > 0) maxBot = toPaperPx(tr.bottom, paperTop, zoom);
    }
  }

  return maxBot;
}

/**
 * Ana A4 sayfalama ve sayfa kılavuzu güncelleme giriş noktası.
 */
export function paginateEditorSurface({
  editorSurface,
  paperCard,
  a4PageGuides,
  statPages,
  markdownSource,
  isReadMode = false,
  force = false,
  onPageCountChange,
}) {
  if (!paperCard || !a4PageGuides) {
    return { mutated: false, pageCount: 1 };
  }

  if (isReadMode) {
    clearPagination(editorSurface);
    if (paperCard.style.minHeight) paperCard.style.minHeight = '';
    if (a4PageGuides.innerHTML) a4PageGuides.innerHTML = '';
    return { mutated: false, pageCount: 1 };
  }

  let paperRect = paperCard.getBoundingClientRect();
  const zoom = paperCard.offsetWidth ? paperRect.width / paperCard.offsetWidth : 1;
  if (zoom <= 0) return { mutated: false, pageCount: 1 };

  let mutated = false;
  if (editorSurface && !editorSurface.hidden) {
    if (force || !isPaginationStillValid(editorSurface, paperCard, zoom)) {
      const savedSel = saveLogicalSelection(editorSurface);
      clearPagination(editorSurface);
      paperRect = paperCard.getBoundingClientRect();

      for (const blk of [...editorSurface.children]) {
        paginateSingleBlock(blk, paperRect.top, zoom);
      }

      if (savedSel) {
        restoreLogicalSelection(editorSurface, savedSel);
      }
      mutated = true;
    }
  }

  paperRect = paperCard.getBoundingClientRect();
  const contentBottomPx = measureContentBottomPx({
    editorSurface,
    markdownSource,
    paperCard,
    paperTop: paperRect.top,
    zoom,
  });

  const pageCount = Math.max(1, Math.floor(Math.max(0, contentBottomPx - 1) / PAGE_STEP_PX) + 1);
  const targetMinHeight = `${Math.round(pageCount * A4_HEIGHT_PX + (pageCount - 1) * PAGE_GAP_PX)}px`;
  if (paperCard.style.minHeight !== targetMinHeight) {
    paperCard.style.minHeight = targetMinHeight;
  }

  if (statPages) {
    const label = `${pageCount} A4 sayfa`;
    if (statPages.textContent !== label) statPages.textContent = label;
  }

  const desiredBreaks = Math.max(0, pageCount - 1);
  const existingBreaks = a4PageGuides.querySelectorAll('.a4-page-break');
  if (existingBreaks.length !== desiredBreaks) {
    const frag = document.createDocumentFragment();
    for (let p = 2; p <= pageCount; p++) {
      const band = document.createElement('div');
      band.className = 'a4-page-break';
      band.style.top = `${Math.round((p - 1) * PAGE_STEP_PX - PAGE_GAP_PX)}px`;
      band.style.height = `${PAGE_GAP_PX}px`;
      const lbl = document.createElement('span');
      lbl.textContent = `Sayfa ${p}`;
      band.appendChild(lbl);
      frag.appendChild(band);
    }
    a4PageGuides.innerHTML = '';
    a4PageGuides.appendChild(frag);
  }

  onPageCountChange?.(pageCount);
  return { mutated, pageCount };
}
