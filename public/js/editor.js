import { htmlToMarkdown, markdownToHtml, sanitizeFontName } from './markdown-codec.js';
import { DEFAULT_SHORTCUTS, matchesShortcut } from './shortcuts.js';

/**
 * Editoryal WYSIWYG + Ham Markdown çift modlu editör bileşeni.
 * Kalın, İtalik, Kalın İtalik, İnce (Light), Altı Çizili, Üstü Çizili,
 * Altın Kehribar fosforlu vurgu ve seçili metin bazlı font uygulamasını
 * selection kaybı olmadan yönetir.
 */
export class RichEditor {
  constructor({
    wysiwygEl,
    sourceEl,
    scrollContainerEl,
    floatingBarEl,
    caretEl,
    paperCardEl,
    onChange,
    onFormatChange,
    onWikiTrigger,
    onWikiLinkClick,
    onTitleDroppedToBody,
    getShortcut,
  }) {
    this.wysiwygEl = wysiwygEl;
    this.sourceEl = sourceEl;
    this.scrollContainerEl = scrollContainerEl;
    this.floatingBarEl = floatingBarEl;
    this.caretEl = caretEl || null;
    this.paperCardEl = paperCardEl || null;
    this.onChange = onChange;
    this.onFormatChange = onFormatChange;
    this.onWikiTrigger = onWikiTrigger || null;
    this.onWikiLinkClick = onWikiLinkClick || null;
    this.onTitleDroppedToBody = onTitleDroppedToBody || null;
    this.getShortcut = getShortcut || ((id) => DEFAULT_SHORTCUTS[id] || '');

    this.mode = 'wysiwyg'; // 'wysiwyg' | 'markdown'
    this.typewriterMode = false;
    this.savedRange = null;
    this._suppressEvents = false;
    this._caretIdleTimer = null;
    this._wikiRange = null;
    this._typewriterRaf = null;

    this._dropBlockIndicator = null;

    this.bindEvents();
  }

  bindEvents() {
    // WYSIWYG değişiklikleri
    this.wysiwygEl.addEventListener('input', () => {
      if (this._suppressEvents) return;
      this.handleMarkdownShortcuts();
      this.ensureNotEmpty();
      this.emitChange();
      this.markCaretTyping();
      this.updateSmoothCaret();
      this.checkWikiTrigger();
      if (this.typewriterMode) this.scheduleTypewriterScroll();
    });

    this.wysiwygEl.addEventListener('keyup', (e) => {
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) {
        this.markCaretTyping();
        this.updateSmoothCaret();
        this.checkWikiTrigger();
      }
      if (this.typewriterMode && ['Enter', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(e.key)) {
        this.scheduleTypewriterScroll();
      }
    });

    this.wysiwygEl.addEventListener('focus', () => {
      requestAnimationFrame(() => this.updateSmoothCaret());
    });

    this.wysiwygEl.addEventListener('blur', () => {
      this.hideSmoothCaret();
    });

    // Wiki-link tıklaması ve linkin hemen sağında aynı satıra imleç yerleştirme
    this.wysiwygEl.addEventListener('click', (e) => {
      const link = e.target.closest?.('a.wiki-link');
      if (link) {
        e.preventDefault();
        const target = link.getAttribute('data-wiki-target') || link.textContent.trim();
        this.onWikiLinkClick?.(target);
        return;
      }
      requestAnimationFrame(() => {
        this.snapCaretAfterClickedWikiLink(e);
        this.updateSmoothCaret();
        this.checkWikiTrigger();
        if (this.typewriterMode) this.scheduleTypewriterScroll();
      });
    });

    // Ham Markdown değişiklikleri
    this.sourceEl.addEventListener('input', () => {
      if (this._suppressEvents) return;
      this.emitChange();
    });

    // Görev listesi checkbox tıklama
    this.wysiwygEl.addEventListener('change', (e) => {
      const target = e.target;
      if (target && target.classList && target.classList.contains('task-check')) {
        const li = target.closest('li');
        if (li) li.setAttribute('data-checked', target.checked ? 'true' : 'false');
        this.emitChange();
      }
    });

    // Klavye kısayolları (özelleştirilebilir)
    this.wysiwygEl.addEventListener('keydown', (e) => {
      if (matchesShortcut(e, this.getShortcut('boldItalic'))) {
        e.preventDefault();
        this.toggleBoldItalic();
        return;
      }
      if (matchesShortcut(e, this.getShortcut('light'))) {
        e.preventDefault();
        this.toggleLight();
        return;
      }
      if (matchesShortcut(e, this.getShortcut('highlight'))) {
        e.preventDefault();
        this.toggleHighlight();
        return;
      }
      if (matchesShortcut(e, this.getShortcut('bold'))) {
        e.preventDefault();
        this.toggleBold();
        return;
      }
      if (matchesShortcut(e, this.getShortcut('italic'))) {
        e.preventDefault();
        this.toggleItalic();
        return;
      }
      if (matchesShortcut(e, this.getShortcut('underline'))) {
        e.preventDefault();
        this.toggleUnderline();
        return;
      }

      // Sayfa kırıcı spacer etrafında doğal ok tuşu geçişi ve karakter silme
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && ['ArrowLeft', 'ArrowRight', 'Backspace', 'Delete'].includes(e.key)) {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0 && sel.isCollapsed) {
          const range = sel.getRangeAt(0);
          if (e.key === 'ArrowLeft' || e.key === 'Backspace') {
            const spacer = this.findAdjacentPageSpacer(range, 'prev');
            if (spacer) {
              const target = this.findContentEdgeRelativeToSpacer(spacer, 'before');
              if (target) {
                e.preventDefault();
                if (e.key === 'ArrowLeft') {
                  this.placeCaretAtTextPoint(target.node, target.offset);
                } else {
                  this.deleteCharBeforePoint(target);
                }
                return;
              }
            }
          } else if (e.key === 'ArrowRight' || e.key === 'Delete') {
            const spacer = this.findAdjacentPageSpacer(range, 'next');
            if (spacer) {
              const target = this.findContentEdgeRelativeToSpacer(spacer, 'after');
              if (target) {
                e.preventDefault();
                if (e.key === 'ArrowRight') {
                  this.placeCaretAtTextPoint(target.node, target.offset);
                } else {
                  this.deleteCharAfterPoint(target);
                }
                return;
              }
            }
          }
        }
      }

      // İç içe not (wiki-link) üzerinden sağ okla aynı satırda geçiş ve Backspace ile temiz silme
      if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'ArrowRight' || e.key === 'Backspace')) {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0 && sel.isCollapsed) {
          const range = sel.getRangeAt(0);
          const node = range.startContainer;
          if (e.key === 'ArrowRight' && node.nodeType === Node.TEXT_NODE && range.startOffset === (node.nodeValue || '').length) {
            const next = node.nextSibling;
            if (next?.nodeType === Node.ELEMENT_NODE && next.matches('a.wiki-link')) {
              e.preventDefault();
              this.ensureEditableAroundWikiLinks();
              this.placeCaretAfterWikiLink(next);
              return;
            }
          }
          if (e.key === 'Backspace' && node.nodeType === Node.TEXT_NODE) {
            const val = node.nodeValue || '';
            const prev = node.previousSibling;
            if (prev?.nodeType === Node.ELEMENT_NODE && prev.matches('a.wiki-link') && val.replace(/\u200B/g, '') === '' && range.startOffset <= val.length) {
              e.preventDefault();
              const prevSibling = prev.previousSibling;
              prev.remove();
              node.remove();
              if (prevSibling && prevSibling.nodeType === Node.TEXT_NODE) {
                const r = document.createRange();
                r.setStart(prevSibling, (prevSibling.nodeValue || '').length);
                r.collapse(true);
                sel.removeAllRanges();
                sel.addRange(r);
                this.savedRange = r.cloneRange();
              } else {
                this.ensureNotEmpty();
              }
              this.emitChange();
              requestAnimationFrame(() => this.updateSmoothCaret());
              return;
            }
          }
        }
      }

      // Ctrl+Enter / Cmd+Enter: herhangi bir bloktan anında çıkıp normal paragrafa geç
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.shiftKey) {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0) {
          const topBlock = this._topLevelBlockOf(sel.anchorNode);
          if (topBlock && (this.isSpecialBlock(topBlock) || ['H1', 'H2', 'H3'].includes(topBlock.tagName))) {
            e.preventDefault();
            this.exitBlockToParagraph(topBlock);
            return;
          }
        }
      }

      // ArrowDown: özel bloğun son satırındaysa sonraki normal paragrafa çık
      if (e.key === 'ArrowDown' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0 && sel.isCollapsed) {
          const range = sel.getRangeAt(0);
          const topBlock = this._topLevelBlockOf(range.startContainer);
          if (topBlock && ['BLOCKQUOTE', 'PRE'].includes(topBlock.tagName)) {
            let atBottom = false;
            const cRect = this.getCaretRect(range);
            const bRect = topBlock.getBoundingClientRect();
            const cs = window.getComputedStyle(topBlock);
            const lh = (parseFloat(cs.fontSize) || 18) * 1.45;
            if (cRect && bRect && cRect.bottom >= bRect.bottom - lh * 1.1) {
              atBottom = true;
            }
            if (atBottom) {
              e.preventDefault();
              this.exitBlockToParagraph(topBlock, { preferExistingNext: true });
              return;
            }
          }
        }
      }

      // Enter ile görev listesinde ve özel bloklarda temiz çıkış / yeni satır
      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0) {
          const anchorEl = sel.anchorNode?.nodeType === 1
            ? sel.anchorNode
            : sel.anchorNode?.parentElement;

          // Blockquote içinde boş satırda / çift Enter → alıntıdan çık
          const bq = anchorEl?.closest?.('blockquote');
          if (bq && this.wysiwygEl.contains(bq)) {
            const range = sel.getRangeAt(0);
            const afterRange = document.createRange();
            afterRange.selectNodeContents(bq);
            afterRange.setStart(range.endContainer, range.endOffset);
            const beforeRange = document.createRange();
            beforeRange.selectNodeContents(bq);
            beforeRange.setEnd(range.startContainer, range.startOffset);
            const textAfter = afterRange.toString().replace(/[\u200B]/g, '');
            const textBefore = beforeRange.toString().replace(/[\u200B]/g, '');
            const lastChild = bq.lastChild;
            const endsWithEmptyBr =
              bq.innerHTML.endsWith('<br><br>') ||
              (textBefore.endsWith('\n') && textAfter.trim() === '') ||
              (lastChild?.nodeName === 'BR' && lastChild.previousSibling?.nodeName === 'BR') ||
              (textBefore.trim() === '' && textAfter.trim() === '');
            if (endsWithEmptyBr) {
              e.preventDefault();
              while (bq.lastChild?.nodeName === 'BR' && bq.lastChild.previousSibling?.nodeName === 'BR') {
                bq.lastChild.remove();
              }
              this.exitBlockToParagraph(bq);
              return;
            }
          }

          // Kod bloğu (<pre>) sonunda boş satırda Enter → kod bloğundan çık
          const pre = anchorEl?.closest?.('pre');
          if (pre && this.wysiwygEl.contains(pre)) {
            const codeEl = pre.querySelector('code') || pre;
            const range = sel.getRangeAt(0);
            const beforeRange = document.createRange();
            beforeRange.selectNodeContents(codeEl);
            beforeRange.setEnd(range.startContainer, range.startOffset);
            const afterRange = document.createRange();
            afterRange.selectNodeContents(codeEl);
            afterRange.setStart(range.endContainer, range.endOffset);
            const beforeText = beforeRange.toString().replace(/[\u200B]/g, '');
            const afterText = afterRange.toString().replace(/[\u200B]/g, '');
            if (beforeText.endsWith('\n') && afterText.trim() === '') {
              e.preventDefault();
              codeEl.textContent = beforeText.slice(0, -1);
              this.exitBlockToParagraph(pre);
              return;
            }
          }

          // Başlık (H1..H3) en sonundayken Enter → normal paragrafa geç
          const heading = anchorEl?.closest?.('h1, h2, h3');
          if (heading && heading.parentElement === this.wysiwygEl) {
            const range = sel.getRangeAt(0);
            const afterRange = document.createRange();
            afterRange.selectNodeContents(heading);
            afterRange.setStart(range.endContainer, range.endOffset);
            if (!afterRange.toString().replace(/[\u200B\s]/g, '')) {
              e.preventDefault();
              this.exitBlockToParagraph(heading);
              return;
            }
          }

          const li = anchorEl?.closest?.('li[data-task="true"]');
          if (li) {
            e.preventDefault();
            const textSpan = li.querySelector('.task-text');
            const textVal = (textSpan?.textContent || '').trim();
            if (!textVal) {
              // Boş görev satırında Enter: listeden çık
              const ul = li.closest('ul');
              const p = document.createElement('p');
              p.innerHTML = '<br>';
              ul.after(p);
              li.remove();
              if (ul.children.length === 0) ul.remove();
              this.placeCaretAtStart(p);
            } else {
              const newLi = document.createElement('li');
              newLi.setAttribute('data-task', 'true');
              newLi.setAttribute('data-checked', 'false');
              newLi.innerHTML = '<input type="checkbox" class="task-check" contenteditable="false"><span class="task-text"><br></span>';
              li.after(newLi);
              this.placeCaretAtStart(newLi.querySelector('.task-text'));
            }
            this.emitChange();
            if (this.typewriterMode) this.scheduleTypewriterScroll();
            return;
          }
        }
      }

      if (this.typewriterMode && ['Enter', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', 'Backspace', 'Delete'].includes(e.key)) {
        this.scheduleTypewriterScroll();
      }
      requestAnimationFrame(() => this.updateSmoothCaret());
    });

    // Yapıştırma: her zaman temiz düz metin
    this.wysiwygEl.addEventListener('paste', (e) => {
      e.preventDefault();
      const text = e.clipboardData?.getData('text/plain') || '';
      if (!text) return;
      document.execCommand('insertText', false, text);
    });

    // Seçim değişimi → yüzen mini menü & toolbar aktif durumu
    document.addEventListener('selectionchange', () => {
      if (this.mode !== 'wysiwyg') {
        this.hideFloatingBar();
        return;
      }
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) {
        this.hideFloatingBar();
        return;
      }
      const range = sel.getRangeAt(0);
      if (!this.wysiwygEl.contains(range.commonAncestorContainer)) {
        this.hideFloatingBar();
        return;
      }
      this.savedRange = range.cloneRange();
      this.updateFloatingBar(range);
      this.updateSmoothCaret();
      this.onFormatChange?.(this.getActiveFormatState());
    });

    this.scrollContainerEl.addEventListener('scroll', () => {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && !sel.isCollapsed && this.wysiwygEl.contains(sel.getRangeAt(0).commonAncestorContainer)) {
        this.updateFloatingBar(sel.getRangeAt(0));
      } else {
        this.hideFloatingBar();
      }
      this.updateSmoothCaret();
    });

    window.addEventListener('resize', () => {
      this.hideFloatingBar();
      this.updateSmoothCaret();
    });

    // Kağıt alt boşluğu odaklama ve başlığı belge içine sürükleyip bırakma
    this.bindPaperInteractionEvents();
  }

  setTypewriterMode(enabled) {
    this.typewriterMode = Boolean(enabled);
    this.wysiwygEl.classList.toggle('typewriter-active', this.typewriterMode);
    this.scrollContainerEl.classList.toggle('typewriter-active', this.typewriterMode);
    if (this.typewriterMode) this.scheduleTypewriterScroll();
  }

  scheduleTypewriterScroll() {
    if (!this.typewriterMode) return;
    if (this._typewriterRaf) cancelAnimationFrame(this._typewriterRaf);
    this._typewriterRaf = requestAnimationFrame(() => {
      this._typewriterRaf = null;
      this.scrollToCaret();
    });
  }

  getCaretRect(range) {
    if (!range) return null;
    const rects = range.getClientRects();
    if (rects && rects.length > 0) {
      for (let i = rects.length - 1; i >= 0; i--) {
        const r = rects[i];
        if (r && (r.height > 0 || r.top > 0)) return r;
      }
    }

    const startNode = range.startContainer;
    if (startNode.nodeType === Node.TEXT_NODE) {
      const prev = startNode.previousSibling;
      if (prev?.nodeType === Node.ELEMENT_NODE && prev.matches('a.wiki-link')) {
        const linkRect = prev.getBoundingClientRect();
        if (linkRect && (linkRect.height > 0 || linkRect.top > 0)) {
          return {
            left: linkRect.right,
            right: linkRect.right,
            top: linkRect.top,
            bottom: linkRect.bottom,
            width: 0,
            height: linkRect.height,
          };
        }
      }
    }

    if (startNode.nodeType === Node.ELEMENT_NODE) {
      const isSpacer = (n) => Boolean(n && n.nodeType === Node.ELEMENT_NODE && (n.classList?.contains('a4-page-spacer') || n.hasAttribute?.('data-a4-spacer')));
      let candidate = startNode.childNodes[range.startOffset] || null;
      if (isSpacer(candidate)) {
        candidate = candidate.nextSibling;
        while (candidate && isSpacer(candidate)) candidate = candidate.nextSibling;
      }
      if (!candidate) {
        candidate = startNode.childNodes[range.startOffset - 1] || null;
        while (candidate && isSpacer(candidate)) candidate = candidate.previousSibling;
      }
      if (candidate?.nodeType === Node.ELEMENT_NODE) {
        const cRect = candidate.getBoundingClientRect();
        if (cRect && (cRect.height > 0 || cRect.top > 0)) {
          if (candidate.matches?.('a.wiki-link')) {
            return {
              left: cRect.right,
              right: cRect.right,
              top: cRect.top,
              bottom: cRect.bottom,
              width: 0,
              height: cRect.height,
            };
          }
          return cRect;
        }
      }
    }

    const node = startNode.nodeType === Node.ELEMENT_NODE ? startNode : startNode.parentElement;
    if (!node || node === this.wysiwygEl) return null;
    const nodeRect = node.getBoundingClientRect();
    if (!nodeRect || nodeRect.height === 0) return null;
    const cs = window.getComputedStyle(node);
    const fs = parseFloat(cs.fontSize) || 18;
    const scale = node.offsetWidth ? nodeRect.width / node.offsetWidth : 1;
    const scaledLineH = fs * 1.25 * scale;
    const atEnd =
      startNode.nodeType === Node.ELEMENT_NODE &&
      range.startOffset >= startNode.childNodes.length;
    const top = atEnd
      ? Math.max(nodeRect.top, nodeRect.bottom - scaledLineH)
      : nodeRect.top + Math.max(0, (nodeRect.height - scaledLineH) / 2);
    return {
      left: nodeRect.left,
      right: nodeRect.left,
      top,
      bottom: top + scaledLineH,
      width: 0,
      height: scaledLineH,
    };
  }

  scrollCaretIntoViewIfNeeded() {
    if (this.typewriterMode) return;
    if (this.mode !== 'wysiwyg' || document.activeElement !== this.wysiwygEl) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (!this.wysiwygEl.contains(range.commonAncestorContainer)) return;

    const rect = this.getCaretRect(range);
    if (!rect || !this.scrollContainerEl) return;
    const containerRect = this.scrollContainerEl.getBoundingClientRect();
    const bottomPad = 40;
    const topPad = 24;
    if (rect.bottom > containerRect.bottom - bottomPad) {
      const delta = rect.bottom - (containerRect.bottom - bottomPad);
      this.scrollContainerEl.scrollTop += Math.ceil(delta);
    } else if (rect.top < containerRect.top + topPad) {
      const delta = (containerRect.top + topPad) - rect.top;
      this.scrollContainerEl.scrollTop = Math.max(0, this.scrollContainerEl.scrollTop - Math.ceil(delta));
    }
  }

  _isPageSpacer(node) {
    return Boolean(
      node &&
        node.nodeType === Node.ELEMENT_NODE &&
        (node.classList?.contains('a4-page-spacer') || node.hasAttribute?.('data-a4-spacer'))
    );
  }

  findAdjacentPageSpacer(range, dir) {
    if (!range) return null;
    const block = this._topLevelBlockOf(range.startContainer);
    if (!block) return null;

    let node = range.startContainer;
    const offset = range.startOffset;

    if (node.nodeType === Node.TEXT_NODE) {
      const len = (node.nodeValue || '').length;
      if (dir === 'prev' && offset > 0) return null;
      if (dir === 'next' && offset < len) return null;
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const direct = dir === 'prev' ? node.childNodes[offset - 1] : node.childNodes[offset];
      if (this._isPageSpacer(direct)) return direct;
      if (dir === 'prev' && offset > 0) return null;
      if (dir === 'next' && offset < node.childNodes.length) return null;
    }

    // Satır içi sarmalayıcıları (strong, em, span, mark...) tırmanarak blok içinde bitişik spacer ara
    let cur = node;
    while (cur && cur !== block) {
      let sib = dir === 'prev' ? cur.previousSibling : cur.nextSibling;
      while (sib && sib.nodeType === Node.TEXT_NODE && (sib.nodeValue || '').length === 0) {
        sib = dir === 'prev' ? sib.previousSibling : sib.nextSibling;
      }
      if (sib) {
        return this._isPageSpacer(sib) ? sib : null;
      }
      cur = cur.parentNode;
    }
    return null;
  }

  findContentEdgeRelativeToSpacer(spacer, side) {
    const block = this._topLevelBlockOf(spacer);
    if (!block) return null;
    const isBefore = side === 'before';

    const deepestEdge = (node) => {
      if (!node || this._isPageSpacer(node)) return null;
      if (node.nodeType === Node.TEXT_NODE) {
        const len = (node.nodeValue || '').length;
        if (len === 0) return null;
        return { kind: 'text', node, offset: isBefore ? len : 0 };
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return null;
      if (node.tagName === 'A' && node.classList.contains('wiki-link')) {
        return { kind: 'link', node, offset: isBefore ? 1 : 0 };
      }
      const children = node.childNodes;
      if (isBefore) {
        for (let i = children.length - 1; i >= 0; i--) {
          const hit = deepestEdge(children[i]);
          if (hit) return hit;
        }
      } else {
        for (let i = 0; i < children.length; i++) {
          const hit = deepestEdge(children[i]);
          if (hit) return hit;
        }
      }
      return null;
    };

    let cur = spacer;
    while (cur && cur !== block) {
      let sib = isBefore ? cur.previousSibling : cur.nextSibling;
      while (sib) {
        const hit = deepestEdge(sib);
        if (hit) return hit;
        sib = isBefore ? sib.previousSibling : sib.nextSibling;
      }
      cur = cur.parentNode;
    }
    return null;
  }

  placeCaretAtTextPoint(node, offset) {
    const sel = window.getSelection();
    if (!sel) return;
    const r = document.createRange();
    if (node.nodeType === Node.ELEMENT_NODE && node.matches?.('a.wiki-link')) {
      const parent = node.parentNode;
      const idx = [...parent.childNodes].indexOf(node);
      r.setStart(parent, Math.max(0, offset > 0 ? idx + 1 : idx));
    } else {
      const maxLen = node.nodeType === Node.TEXT_NODE ? (node.nodeValue || '').length : node.childNodes.length;
      r.setStart(node, Math.max(0, Math.min(maxLen, offset)));
    }
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    this.savedRange = r.cloneRange();
    requestAnimationFrame(() => {
      this.updateSmoothCaret();
      this.scrollCaretIntoViewIfNeeded();
    });
  }

  deleteCharBeforePoint(target) {
    if (target.kind === 'link') {
      const parent = target.node.parentNode;
      const idx = [...parent.childNodes].indexOf(target.node);
      target.node.remove();
      this.placeCaretAtTextPoint(parent, Math.max(0, idx));
      this.emitChange();
      return;
    }
    const val = target.node.nodeValue || '';
    if (target.offset > 0 && val.length > 0) {
      target.node.deleteData(target.offset - 1, 1);
      this.placeCaretAtTextPoint(target.node, target.offset - 1);
      this.emitChange();
    }
  }

  deleteCharAfterPoint(target) {
    if (target.kind === 'link') {
      const parent = target.node.parentNode;
      const idx = [...parent.childNodes].indexOf(target.node);
      target.node.remove();
      this.placeCaretAtTextPoint(parent, Math.max(0, idx));
      this.emitChange();
      return;
    }
    const val = target.node.nodeValue || '';
    if (target.offset < val.length) {
      target.node.deleteData(target.offset, 1);
      this.placeCaretAtTextPoint(target.node, target.offset);
      this.emitChange();
    }
  }

  scrollToCaret() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (!this.wysiwygEl.contains(range.commonAncestorContainer)) return;

    const rect = this.getCaretRect(range);
    if (!rect) return;
    const containerRect = this.scrollContainerEl.getBoundingClientRect();
    const targetY = containerRect.top + containerRect.height * 0.44;
    const delta = rect.top - targetY;
    if (Math.abs(delta) > 2) {
      const nextTop = Math.max(0, this.scrollContainerEl.scrollTop + delta);
      this.scrollContainerEl.scrollTo({ top: nextTop, behavior: 'smooth' });
    }
  }

  isSpecialBlock(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    return ['BLOCKQUOTE', 'PRE', 'HR', 'UL', 'OL'].includes(el.tagName);
  }

  ensureTrailingParagraph() {
    const last = this.wysiwygEl.lastElementChild;
    if (last && this.isSpecialBlock(last)) {
      const p = document.createElement('p');
      p.innerHTML = '<br>';
      this.wysiwygEl.appendChild(p);
      return p;
    }
    return null;
  }

  exitBlockToParagraph(blockEl, { preferExistingNext = true } = {}) {
    if (!blockEl || !this.wysiwygEl.contains(blockEl)) return;
    const topBlock = this._topLevelBlockOf(blockEl) || blockEl;
    const next = topBlock.nextElementSibling;
    let target = null;
    if (preferExistingNext && next && next.tagName === 'P') {
      const nextIsEmpty = !(next.textContent || '').replace(/[\u200B\s]/g, '');
      if (nextIsEmpty || !this.isSpecialBlock(next)) {
        target = next;
      }
    }
    if (!target) {
      target = document.createElement('p');
      target.innerHTML = '<br>';
      topBlock.after(target);
    }
    this.placeCaretAtStart(target);
    this.emitChange();
    requestAnimationFrame(() => this.updateSmoothCaret());
    if (this.typewriterMode) this.scheduleTypewriterScroll();
  }

  ensureNotEmpty() {
    if (!this.wysiwygEl.innerHTML.trim()) {
      this.wysiwygEl.innerHTML = '<p><br></p>';
      this.placeCaretAtStart(this.wysiwygEl.firstChild);
    } else {
      this.ensureTrailingParagraph();
    }
  }

  placeCaretAtStart(el) {
    if (!el) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  saveSelection() {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      if (this.wysiwygEl.contains(range.commonAncestorContainer)) {
        this.savedRange = range.cloneRange();
      }
    }
  }

  restoreSelection() {
    if (!this.savedRange) {
      this.wysiwygEl.focus();
      return false;
    }
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(this.savedRange);
    this.wysiwygEl.focus();
    return true;
  }

  setMarkdown(md = '') {
    this._suppressEvents = true;
    try {
      this.sourceEl.value = String(md || '');
      this.wysiwygEl.innerHTML = markdownToHtml(md || '');
      this.ensureEditableAroundWikiLinks();
      this.ensureTrailingParagraph();
      this.savedRange = null;
      this.hideFloatingBar();
    } finally {
      this._suppressEvents = false;
    }
  }

  getMarkdown() {
    if (this.mode === 'markdown') {
      return this.sourceEl.value.replace(/\r\n/g, '\n');
    }
    return htmlToMarkdown(this.wysiwygEl);
  }

  setMode(nextMode) {
    if (nextMode === this.mode) return;
    const currentMd = this.getMarkdown();
    this.mode = nextMode;
    this._suppressEvents = true;
    try {
      if (nextMode === 'markdown') {
        this.sourceEl.value = currentMd;
        this.wysiwygEl.hidden = true;
        this.sourceEl.hidden = false;
        this.hideFloatingBar();
        this.sourceEl.focus();
      } else {
        this.wysiwygEl.innerHTML = markdownToHtml(currentMd);
        this.ensureEditableAroundWikiLinks();
        this.ensureTrailingParagraph();
        this.sourceEl.hidden = true;
        this.wysiwygEl.hidden = false;
        this.wysiwygEl.focus();
      }
    } finally {
      this._suppressEvents = false;
    }
    this.onFormatChange?.(this.getActiveFormatState());
  }

  emitChange() {
    this.onChange?.(this.getMarkdown());
  }

  handleMarkdownShortcuts() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return;
    const node = sel.anchorNode;
    if (!node || node.nodeType !== Node.TEXT_NODE) return;
    const block = node.parentElement?.closest('p, div');
    if (!block || !this.wysiwygEl.contains(block)) return;
    if (block.closest('blockquote, li, pre')) return;

    const text = block.textContent || '';
    const replaceWithBlock = (el) => {
      block.replaceWith(el);
      this.placeCaretAtStart(el.querySelector('.task-text') || el);
    };

    if (/^###\s$/.test(text)) {
      const h = document.createElement('h3');
      h.innerHTML = '<br>';
      replaceWithBlock(h);
    } else if (/^##\s$/.test(text)) {
      const h = document.createElement('h2');
      h.innerHTML = '<br>';
      replaceWithBlock(h);
    } else if (/^#\s$/.test(text)) {
      const h = document.createElement('h1');
      h.innerHTML = '<br>';
      replaceWithBlock(h);
    } else if (/^>\s$/.test(text)) {
      const bq = document.createElement('blockquote');
      bq.innerHTML = '<br>';
      replaceWithBlock(bq);
    } else if (/^(\[\]|\-\s\[\])\s$/.test(text)) {
      const ul = document.createElement('ul');
      ul.className = 'task-list';
      ul.innerHTML = '<li data-task="true" data-checked="false"><input type="checkbox" class="task-check" contenteditable="false"><span class="task-text"><br></span></li>';
      replaceWithBlock(ul);
    } else if (/^[-*]\s$/.test(text)) {
      const ul = document.createElement('ul');
      ul.innerHTML = '<li><br></li>';
      replaceWithBlock(ul);
    } else if (/^1\.\s$/.test(text)) {
      const ol = document.createElement('ol');
      ol.innerHTML = '<li><br></li>';
      replaceWithBlock(ol);
    } else if (/^---$/.test(text)) {
      const hr = document.createElement('hr');
      const p = document.createElement('p');
      p.innerHTML = '<br>';
      block.replaceWith(hr);
      hr.after(p);
      this.placeCaretAtStart(p);
      if (this.typewriterMode) this.scheduleTypewriterScroll();
    }
  }

  getActiveAncestor(predicate) {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    let node = sel.anchorNode;
    while (node && node !== this.wysiwygEl) {
      if (node.nodeType === Node.ELEMENT_NODE && predicate(node)) return node;
      node = node.parentNode;
    }
    return null;
  }

  unwrapElement(el) {
    const parent = el.parentNode;
    if (!parent) return;
    while (el.firstChild) parent.insertBefore(el.firstChild, el);
    parent.removeChild(el);
  }

  stripLightInRange(range) {
    const spans = this.wysiwygEl.querySelectorAll('span[data-weight="light"]');
    for (const sp of spans) {
      if (range.intersectsNode(sp)) {
        if (sp.getAttribute('data-font')) {
          sp.removeAttribute('data-weight');
        } else {
          this.unwrapElement(sp);
        }
      }
    }
  }

  wrapSelectionWith(createEl) {
    this.restoreSelection();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    if (!this.wysiwygEl.contains(range.commonAncestorContainer)) return null;

    const fragment = range.extractContents();
    const wrapper = createEl();
    wrapper.appendChild(fragment);
    range.insertNode(wrapper);

    const newRange = document.createRange();
    newRange.selectNodeContents(wrapper);
    sel.removeAllRanges();
    sel.addRange(newRange);
    this.savedRange = newRange.cloneRange();
    return wrapper;
  }

  getActiveFormatState() {
    if (this.mode !== 'wysiwyg') return {};
    const bold = document.queryCommandState('bold') || Boolean(this.getActiveAncestor((el) => el.tagName === 'STRONG' || el.tagName === 'B'));
    const italic = document.queryCommandState('italic') || Boolean(this.getActiveAncestor((el) => el.tagName === 'EM' || el.tagName === 'I'));
    const underline = document.queryCommandState('underline');
    const strike = document.queryCommandState('strikeThrough');
    const light = Boolean(this.getActiveAncestor((el) => el.tagName === 'SPAN' && el.getAttribute('data-weight') === 'light'));
    const highlight = Boolean(this.getActiveAncestor((el) => el.tagName === 'MARK'));
    const fontEl = this.getActiveAncestor((el) => el.tagName === 'SPAN' && el.getAttribute('data-font'));
    const blockEl = this.getActiveAncestor((el) => ['H1', 'H2', 'H3', 'BLOCKQUOTE', 'P'].includes(el.tagName));
    const alignVal = blockEl ? (blockEl.getAttribute('data-align') || blockEl.style?.textAlign || 'left') : 'left';
    return {
      bold,
      italic,
      boldItalic: bold && italic,
      underline,
      strike,
      light,
      highlight,
      font: fontEl ? fontEl.getAttribute('data-font') : '',
      block: blockEl ? blockEl.tagName.toLowerCase() : 'p',
      align: ['left', 'center', 'right', 'justify'].includes(alignVal) ? alignVal : 'left',
    };
  }

  setAlignment(align) {
    const valid = ['left', 'center', 'right', 'justify'].includes(align) ? align : 'left';
    if (this.mode !== 'wysiwyg') return;
    this.restoreSelection();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (!this.wysiwygEl.contains(range.commonAncestorContainer)) return;

    const candidates = [...this.wysiwygEl.querySelectorAll('p, h1, h2, h3, blockquote')];
    const touched = candidates.filter((el) => range.intersectsNode(el));
    if (!touched.length) {
      const single = this.getActiveAncestor((el) => ['P', 'H1', 'H2', 'H3', 'BLOCKQUOTE'].includes(el.tagName));
      if (single) touched.push(single);
    }
    for (const el of touched) {
      if (valid === 'left') {
        el.removeAttribute('data-align');
        el.style.textAlign = '';
      } else {
        el.setAttribute('data-align', valid);
        el.style.textAlign = valid;
      }
    }
    this.emitChange();
    this.onFormatChange?.(this.getActiveFormatState());
  }

  toggleBold() {
    if (this.mode === 'markdown') return this.wrapMarkdownSyntax('**', '**');
    this.restoreSelection();
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) this.stripLightInRange(sel.getRangeAt(0));
    document.execCommand('bold', false, null);
    this.emitChange();
    this.onFormatChange?.(this.getActiveFormatState());
  }

  toggleItalic() {
    if (this.mode === 'markdown') return this.wrapMarkdownSyntax('*', '*');
    this.restoreSelection();
    document.execCommand('italic', false, null);
    this.emitChange();
    this.onFormatChange?.(this.getActiveFormatState());
  }

  toggleBoldItalic() {
    if (this.mode === 'markdown') return this.wrapMarkdownSyntax('***', '***');
    this.restoreSelection();
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) this.stripLightInRange(sel.getRangeAt(0));
    const state = this.getActiveFormatState();
    if (state.bold && state.italic) {
      document.execCommand('bold', false, null);
      document.execCommand('italic', false, null);
    } else {
      if (!state.bold) document.execCommand('bold', false, null);
      if (!state.italic) document.execCommand('italic', false, null);
    }
    this.emitChange();
    this.onFormatChange?.(this.getActiveFormatState());
  }

  toggleLight() {
    if (this.mode === 'markdown') {
      return this.wrapMarkdownSyntax('<span data-weight="light">', '</span>');
    }
    this.restoreSelection();
    const existing = this.getActiveAncestor((el) => el.tagName === 'SPAN' && el.getAttribute('data-weight') === 'light');
    if (existing) {
      if (existing.getAttribute('data-font')) {
        existing.removeAttribute('data-weight');
      } else {
        this.unwrapElement(existing);
      }
      this.emitChange();
      this.onFormatChange?.(this.getActiveFormatState());
      return;
    }

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    // Kalınlık açıksa kaldır
    if (document.queryCommandState('bold')) {
      document.execCommand('bold', false, null);
    }
    this.wrapSelectionWith(() => {
      const span = document.createElement('span');
      span.setAttribute('data-weight', 'light');
      return span;
    });
    this.emitChange();
    this.onFormatChange?.(this.getActiveFormatState());
  }

  toggleUnderline() {
    if (this.mode === 'markdown') return this.wrapMarkdownSyntax('<u>', '</u>');
    this.restoreSelection();
    document.execCommand('underline', false, null);
    this.emitChange();
    this.onFormatChange?.(this.getActiveFormatState());
  }

  toggleStrike() {
    if (this.mode === 'markdown') return this.wrapMarkdownSyntax('~~', '~~');
    this.restoreSelection();
    document.execCommand('strikeThrough', false, null);
    this.emitChange();
    this.onFormatChange?.(this.getActiveFormatState());
  }

  toggleHighlight() {
    if (this.mode === 'markdown') return this.wrapMarkdownSyntax('<mark>', '</mark>');
    this.restoreSelection();
    const existing = this.getActiveAncestor((el) => el.tagName === 'MARK');
    if (existing) {
      this.unwrapElement(existing);
    } else {
      this.wrapSelectionWith(() => document.createElement('mark'));
    }
    this.emitChange();
    this.onFormatChange?.(this.getActiveFormatState());
  }

  toggleInlineCode() {
    if (this.mode === 'markdown') return this.wrapMarkdownSyntax('`', '`');
    this.restoreSelection();
    const existing = this.getActiveAncestor((el) => el.tagName === 'CODE');
    if (existing) {
      this.unwrapElement(existing);
    } else {
      this.wrapSelectionWith(() => document.createElement('code'));
    }
    this.emitChange();
  }

  /**
   * Seçili metin varsa sadece o metne font uygular ve true döndürür;
   * seçim yoksa false döndürür (çağıran belge geneli fontu günceller).
   */
  applyFontToSelection(fontName) {
    const safeFont = sanitizeFontName(fontName);
    if (!safeFont) return false;
    if (this.mode === 'markdown') {
      const start = this.sourceEl.selectionStart;
      const end = this.sourceEl.selectionEnd;
      if (end > start) {
        this.wrapMarkdownSyntax(`<span data-font="${safeFont}">`, '</span>');
        return true;
      }
      return false;
    }

    if (!this.savedRange || this.savedRange.collapsed) return false;
    this.restoreSelection();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return false;

    const existing = this.getActiveAncestor((el) => el.tagName === 'SPAN' && el.hasAttribute('data-font'));
    if (existing && sel.toString() === existing.textContent) {
      existing.setAttribute('data-font', safeFont);
      existing.style.fontFamily = `'${safeFont}', 'Lora', serif`;
    } else {
      this.wrapSelectionWith(() => {
        const sp = document.createElement('span');
        sp.setAttribute('data-font', safeFont);
        sp.style.fontFamily = `'${safeFont}', 'Lora', serif`;
        return sp;
      });
    }
    this.emitChange();
    this.onFormatChange?.(this.getActiveFormatState());
    return true;
  }

  setBlockTag(tagName) {
    if (this.mode === 'markdown') {
      const prefixMap = { h1: '# ', h2: '## ', h3: '### ', blockquote: '> ', p: '' };
      const prefix = prefixMap[tagName] ?? '';
      const start = this.sourceEl.selectionStart;
      const val = this.sourceEl.value;
      const lineStart = val.lastIndexOf('\n', start - 1) + 1;
      const lineEndIdx = val.indexOf('\n', start);
      const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
      const cleanLine = val.slice(lineStart, lineEnd).replace(/^(#{1,3}|>)\s+/, '');
      this.sourceEl.value = val.slice(0, lineStart) + prefix + cleanLine + val.slice(lineEnd);
      this.emitChange();
      return;
    }

    this.restoreSelection();
    const allowed = ['p', 'h1', 'h2', 'h3', 'blockquote'];
    const target = allowed.includes(tagName) ? tagName : 'p';
    document.execCommand('formatBlock', false, target.toUpperCase());
    this.emitChange();
    this.onFormatChange?.(this.getActiveFormatState());
  }

  insertList(type) {
    if (this.mode === 'markdown') {
      const prefix = type === 'ol' ? '1. ' : type === 'task' ? '- [ ] ' : '- ';
      this.wrapMarkdownSyntax(prefix, '');
      return;
    }
    this.restoreSelection();
    if (type === 'task') {
      const ul = document.createElement('ul');
      ul.className = 'task-list';
      ul.innerHTML = '<li data-task="true" data-checked="false"><input type="checkbox" class="task-check" contenteditable="false"><span class="task-text"><br></span></li>';
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const block = sel.anchorNode?.nodeType === 1
          ? sel.anchorNode.closest('p, div, h1, h2, h3, blockquote')
          : sel.anchorNode?.parentElement?.closest('p, div, h1, h2, h3, blockquote');
        if (block && this.wysiwygEl.contains(block)) {
          const existingText = block.textContent.trim();
          if (existingText) {
            ul.querySelector('.task-text').textContent = existingText;
          }
          block.replaceWith(ul);
        } else {
          this.wysiwygEl.appendChild(ul);
        }
      } else {
        this.wysiwygEl.appendChild(ul);
      }
      this.placeCaretAtStart(ul.querySelector('.task-text'));
      this.emitChange();
      return;
    }
    document.execCommand(type === 'ol' ? 'insertOrderedList' : 'insertUnorderedList', false, null);
    this.emitChange();
  }

  insertDivider() {
    if (this.mode === 'markdown') {
      this.wrapMarkdownSyntax('\n---\n', '');
      return;
    }
    this.restoreSelection();
    const hr = document.createElement('hr');
    const p = document.createElement('p');
    p.innerHTML = '<br>';
    const sel = window.getSelection();
    const block = sel?.anchorNode?.nodeType === 1
      ? sel.anchorNode.closest('p, div, h1, h2, h3, blockquote, ul, ol')
      : sel?.anchorNode?.parentElement?.closest('p, div, h1, h2, h3, blockquote, ul, ol');
    if (block && this.wysiwygEl.contains(block)) {
      block.after(hr);
      hr.after(p);
    } else {
      this.wysiwygEl.append(hr, p);
    }
    this.placeCaretAtStart(p);
    this.emitChange();
    if (this.typewriterMode) this.scheduleTypewriterScroll();
  }

  wrapMarkdownSyntax(before, after) {
    const el = this.sourceEl;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = el.value.slice(start, end);
    const replacement = `${before}${selected}${after}`;
    el.setRangeText(replacement, start, end, 'select');
    el.focus();
    this.emitChange();
  }

  updateFloatingBar(range) {
    if (!this.floatingBarEl || range.collapsed) {
      this.hideFloatingBar();
      return;
    }
    const text = range.toString().trim();
    if (!text) {
      this.hideFloatingBar();
      return;
    }
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      this.hideFloatingBar();
      return;
    }
    this.floatingBarEl.hidden = false;
    const barW = this.floatingBarEl.offsetWidth || 260;
    const barH = this.floatingBarEl.offsetHeight || 40;
    const left = Math.max(12, Math.min(window.innerWidth - barW - 12, rect.left + rect.width / 2 - barW / 2));
    const top = Math.max(58, rect.top - barH - 10);
    this.floatingBarEl.style.left = `${left}px`;
    this.floatingBarEl.style.top = `${top}px`;
  }

  hideFloatingBar() {
    if (this.floatingBarEl) this.floatingBarEl.hidden = true;
  }

  markCaretTyping() {
    if (!this.caretEl) return;
    this.caretEl.classList.add('is-typing');
    clearTimeout(this._caretIdleTimer);
    this._caretIdleTimer = setTimeout(() => {
      this.caretEl?.classList.remove('is-typing');
    }, 480);
  }

  hideSmoothCaret() {
    if (this.caretEl) this.caretEl.hidden = true;
    this.wysiwygEl.classList.remove('custom-caret-active');
  }

  updateSmoothCaret() {
    if (!this.caretEl) return;
    if (this.mode !== 'wysiwyg' || this.wysiwygEl.getAttribute('contenteditable') !== 'true') {
      return this.hideSmoothCaret();
    }
    if (document.activeElement !== this.wysiwygEl) {
      return this.hideSmoothCaret();
    }
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) {
      return this.hideSmoothCaret();
    }
    const range = sel.getRangeAt(0);
    if (!this.wysiwygEl.contains(range.commonAncestorContainer)) {
      return this.hideSmoothCaret();
    }

    const rect = this.getCaretRect(range);
    if (!rect) {
      return this.hideSmoothCaret();
    }

    const h = Math.max(10, Math.min(96, rect.height || 22));
    this.caretEl.style.height = `${Math.round(h)}px`;
    this.caretEl.style.transform = `translate3d(${Math.round(rect.left)}px, ${Math.round(rect.top)}px, 0)`;
    this.caretEl.hidden = false;
    this.wysiwygEl.classList.add('custom-caret-active');
  }

  getSelectedText() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return '';
    const range = sel.getRangeAt(0);
    if (!this.wysiwygEl.contains(range.commonAncestorContainer)) return '';
    return sel.toString().trim();
  }

  clearWikiTrigger() {
    this._wikiRange = null;
  }

  checkWikiTrigger() {
    if (!this.onWikiTrigger) return;
    if (this.mode !== 'wysiwyg' || this.wysiwygEl.getAttribute('contenteditable') !== 'true') {
      return;
    }
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) {
      return;
    }
    const node = sel.anchorNode;
    if (!node || node.nodeType !== Node.TEXT_NODE || !this.wysiwygEl.contains(node)) {
      return;
    }
    const before = (node.nodeValue || '').slice(0, sel.anchorOffset);
    if (!/\[\[$/.test(before)) {
      return;
    }
    const range = document.createRange();
    range.setStart(node, sel.anchorOffset - 2);
    range.setEnd(node, sel.anchorOffset);
    this._wikiRange = range;
    this.onWikiTrigger({ active: true });
  }

  ensureEditableAroundWikiLinks() {
    const links = this.wysiwygEl.querySelectorAll('a.wiki-link');
    for (const a of links) {
      if (!a.previousSibling) {
        a.before(document.createTextNode('\u200B'));
      }
      const next = a.nextSibling;
      if (!next || next.nodeType !== Node.TEXT_NODE) {
        a.after(document.createTextNode('\u200B'));
      } else if (!(next.nodeValue || '').length) {
        next.nodeValue = '\u200B';
      }
    }
  }

  placeCaretAfterWikiLink(linkEl) {
    if (!linkEl) return;
    let next = linkEl.nextSibling;
    if (!next || next.nodeType !== Node.TEXT_NODE) {
      next = document.createTextNode('\u200B');
      linkEl.after(next);
    } else if (!(next.nodeValue || '').length) {
      next.nodeValue = '\u200B';
    }
    const offset = next.nodeValue.startsWith('\u200B') ? 1 : 0;
    const afterRange = document.createRange();
    afterRange.setStart(next, Math.min(offset, next.nodeValue.length));
    afterRange.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(afterRange);
    this.savedRange = afterRange.cloneRange();
  }

  snapCaretAfterClickedWikiLink(e) {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return;
    const range = sel.getRangeAt(0);
    const block = (range.startContainer.nodeType === Node.ELEMENT_NODE
      ? range.startContainer
      : range.startContainer.parentElement)?.closest?.('p, li, h1, h2, h3, blockquote');
    if (!block || !this.wysiwygEl.contains(block)) return;
    const links = block.querySelectorAll('a.wiki-link');
    if (!links.length) return;
    for (const a of links) {
      const r = a.getBoundingClientRect();
      if (!r || r.height === 0) continue;
      if (e.clientY >= r.top - 4 && e.clientY <= r.bottom + 4 && e.clientX >= r.right - 2) {
        const nextText = a.nextSibling;
        if (nextText?.nodeType === Node.TEXT_NODE && (nextText.nodeValue || '').replace(/\u200B/g, '').trim() !== '') {
          continue;
        }
        const caretRect = this.getCaretRect(range);
        if (caretRect && caretRect.left < r.right - 2) {
          this.ensureEditableAroundWikiLinks();
          this.placeCaretAfterWikiLink(a);
          break;
        }
      }
    }
  }

  insertWikiLink(targetPath, label) {
    let range = null;
    if (this._wikiRange) {
      range = this._wikiRange;
      this._wikiRange = null;
    } else {
      this.restoreSelection();
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && this.wysiwygEl.contains(sel.getRangeAt(0).commonAncestorContainer)) {
        range = sel.getRangeAt(0);
      }
    }
    if (!range) {
      const p = document.createElement('p');
      this.wysiwygEl.appendChild(p);
      range = document.createRange();
      range.setStart(p, 0);
      range.collapse(true);
    }
    range.deleteContents();

    const a = document.createElement('a');
    a.className = 'wiki-link';
    a.setAttribute('data-wiki-target', targetPath);
    a.setAttribute('contenteditable', 'false');
    a.textContent = label;

    const afterNode = document.createTextNode('\u200B');
    range.insertNode(a);
    if (!a.previousSibling) {
      a.before(document.createTextNode('\u200B'));
    }
    a.after(afterNode);

    this.wysiwygEl.focus();
    const afterRange = document.createRange();
    afterRange.setStart(afterNode, afterNode.nodeValue.length);
    afterRange.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(afterRange);
    this.savedRange = afterRange.cloneRange();
    this.emitChange();
    requestAnimationFrame(() => this.updateSmoothCaret());
  }

  focus() {
    if (this.mode === 'markdown') this.sourceEl.focus();
    else this.wysiwygEl.focus();
    requestAnimationFrame(() => this.updateSmoothCaret());
  }

  /* --- Kağıt Alt Boşluğu Odaklama ve Başlığı Belge İçine Taşıma --- */
  _topLevelBlockOf(el) {
    if (!el || !this.wysiwygEl.contains(el)) return null;
    let cur = el.nodeType === Node.ELEMENT_NODE ? el : el.parentElement;
    while (cur && cur !== this.wysiwygEl && cur.parentElement !== this.wysiwygEl) {
      cur = cur.parentElement;
    }
    if (!cur || cur === this.wysiwygEl) return null;
    return cur;
  }

  _clearBlockDropIndicators() {
    this.wysiwygEl.querySelectorAll('.block-drop-before, .block-drop-after').forEach((el) => {
      el.classList.remove('block-drop-before', 'block-drop-after');
    });
    this._dropBlockIndicator = null;
  }

  bindPaperInteractionEvents() {
    if (!this.paperCardEl) return;

    // Kağıdın alt boş alanına tıklanınca özel bloklardan çıkıp en sondaki normal paragrafa odaklan
    this.paperCardEl.addEventListener('click', (e) => {
      if (this.mode !== 'wysiwyg' || this.wysiwygEl.getAttribute('contenteditable') !== 'true') return;
      if (e.target !== this.paperCardEl && e.target !== this.wysiwygEl) return;
      const last = this.wysiwygEl.lastElementChild;
      if (!last) return;
      const lastRect = last.getBoundingClientRect();
      if (e.clientY >= lastRect.bottom - 2) {
        const added = this.ensureTrailingParagraph();
        const target = added || (last.tagName === 'P' ? last : null);
        if (target) {
          this.wysiwygEl.focus();
          this.placeCaretAtStart(target);
          requestAnimationFrame(() => this.updateSmoothCaret());
        }
      }
    });

    this.wysiwygEl.addEventListener('dragover', (e) => {
      const hasTitle = e.dataTransfer?.types?.includes('application/x-kalem-title-block');
      if (!hasTitle) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';

      const target = this._topLevelBlockOf(e.target);
      this._clearBlockDropIndicators();
      if (!target) return;
      const rect = target.getBoundingClientRect();
      const before = e.clientY < rect.top + rect.height / 2;
      target.classList.add(before ? 'block-drop-before' : 'block-drop-after');
      this._dropBlockIndicator = { target, before };
    });

    this.wysiwygEl.addEventListener('dragleave', (e) => {
      if (!this.wysiwygEl.contains(e.relatedTarget)) {
        this._clearBlockDropIndicators();
      }
    });

    this.wysiwygEl.addEventListener('drop', (e) => {
      const titleText = e.dataTransfer?.getData('application/x-kalem-title-block');
      const indicator = this._dropBlockIndicator;
      this._clearBlockDropIndicators();

      if (!titleText) return;
      e.preventDefault();
      const h1 = document.createElement('h1');
      h1.textContent = titleText;
      if (indicator?.target && this.wysiwygEl.contains(indicator.target)) {
        if (indicator.before) indicator.target.before(h1);
        else indicator.target.after(h1);
      } else {
        this.wysiwygEl.prepend(h1);
      }
      this.placeCaretAtStart(h1);
      this.emitChange();
      this.onTitleDroppedToBody?.(titleText);
    });
  }
}
