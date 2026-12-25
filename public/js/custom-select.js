/**
 * Kalem & Defter — Temalı Özel <select> Açılır Liste Bileşeni.
 * Doğal <select> öğelerini DOM'da gizli tutarak uygulama temasında açılır pencere sunar;
 * value atama ve 'change' olayları birebir doğal <select> gibi çalışır.
 */

const enhancedMap = new WeakMap();
let activeSelect = null;
let activeTrigger = null;
let activeIndex = -1;
let globalBound = false;

const CHEVRON_SVG =
  '<svg class="cs-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>';

function getPopup() {
  let popup = document.getElementById('customSelectPopup');
  if (!popup) {
    popup = document.createElement('div');
    popup.id = 'customSelectPopup';
    popup.className = 'cs-popup';
    popup.setAttribute('role', 'listbox');
    popup.hidden = true;
    document.body.appendChild(popup);
  }
  return popup;
}

export function closeCustomSelect() {
  const popup = document.getElementById('customSelectPopup');
  if (popup) {
    popup.hidden = true;
    popup.classList.remove('has-search');
    popup.innerHTML = '';
  }
  if (activeTrigger) {
    activeTrigger.classList.remove('is-open');
    activeTrigger.setAttribute('aria-expanded', 'false');
  }
  activeSelect = null;
  activeTrigger = null;
  activeIndex = -1;
}

function positionPopup(popup, trigger) {
  const rect = trigger.getBoundingClientRect();
  const minW = Math.max(rect.width, popup.classList.contains('has-search') ? 220 : 132);
  popup.style.minWidth = `${Math.round(minW)}px`;
  popup.style.maxWidth = `${Math.min(340, window.innerWidth - 16)}px`;
  popup.style.left = '0px';
  popup.style.top = '0px';
  popup.hidden = false;

  const popRect = popup.getBoundingClientRect();
  const pad = 8;
  const spaceBelow = window.innerHeight - rect.bottom - pad;
  const spaceAbove = rect.top - pad;
  const openUp = spaceBelow < Math.min(popRect.height, 260) && spaceAbove > spaceBelow;

  const left = Math.max(pad, Math.min(rect.left, window.innerWidth - popRect.width - pad));
  const top = openUp
    ? Math.max(pad, rect.top - popRect.height - 4)
    : Math.min(window.innerHeight - popRect.height - pad, rect.bottom + 4);

  popup.style.left = `${Math.round(left)}px`;
  popup.style.top = `${Math.round(top)}px`;
}

function getVisibleEnabledOptions(popup) {
  return [...popup.querySelectorAll('.cs-option:not(.is-disabled)')].filter((o) => !o.hidden);
}

function setActiveOption(popup, idx) {
  const opts = getVisibleEnabledOptions(popup);
  if (!opts.length) {
    popup.querySelectorAll('.cs-option.is-active').forEach((o) => o.classList.remove('is-active'));
    activeIndex = -1;
    return;
  }
  activeIndex = ((idx % opts.length) + opts.length) % opts.length;
  popup.querySelectorAll('.cs-option.is-active').forEach((o) => o.classList.remove('is-active'));
  const target = opts[activeIndex];
  if (target) {
    target.classList.add('is-active');
    target.scrollIntoView({ block: 'nearest' });
  }
}

function openForSelect(selectEl, trigger) {
  if (selectEl.disabled) return;
  if (activeSelect === selectEl) {
    closeCustomSelect();
    return;
  }
  closeCustomSelect();

  const popup = getPopup();
  popup.innerHTML = '';
  const searchable = selectEl.dataset.searchable === 'true' || selectEl.options.length > 20;
  popup.classList.toggle('has-search', searchable);

  let searchInput = null;
  if (searchable) {
    const searchWrap = document.createElement('div');
    searchWrap.className = 'cs-search-wrap';
    searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'cs-search-input';
    searchInput.placeholder = selectEl.dataset.searchPlaceholder || 'Ara...';
    searchInput.setAttribute('aria-label', searchInput.placeholder);
    searchInput.autocomplete = 'off';
    searchInput.spellcheck = false;
    searchWrap.appendChild(searchInput);
    popup.appendChild(searchWrap);
  }

  const listEl = searchable ? document.createElement('div') : popup;
  if (searchable) {
    listEl.className = 'cs-list';
    popup.appendChild(listEl);
  }

  const currentVal = selectEl.value;
  let initialActive = 0;
  let flatIdx = 0;
  const groups = [];

  const appendOption = (opt, container, groupEntry) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('role', 'option');
    const selected = opt.value === currentVal;
    if (selected) initialActive = flatIdx;
    flatIdx += 1;
    btn.setAttribute('aria-selected', String(selected));
    btn.className = `cs-option${selected ? ' is-selected' : ''}${opt.disabled ? ' is-disabled' : ''}`;
    btn.disabled = opt.disabled;
    const labelText = opt.textContent || opt.label || '';
    btn.textContent = labelText;
    btn.dataset.searchText = labelText.toLocaleLowerCase('tr');
    if (opt.style?.fontFamily) {
      btn.style.fontFamily = opt.style.fontFamily;
    }
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (opt.disabled) return;
      const changed = selectEl.value !== opt.value;
      selectEl.value = opt.value;
      syncCustomSelect(selectEl);
      closeCustomSelect();
      if (changed) {
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    container.appendChild(btn);
    if (groupEntry) groupEntry.items.push(btn);
  };

  for (const child of selectEl.children) {
    if (child.tagName === 'OPTGROUP') {
      const labelEl = document.createElement('div');
      labelEl.className = 'cs-group-label';
      labelEl.textContent = child.label || '';
      listEl.appendChild(labelEl);
      const groupEntry = { labelEl, items: [] };
      groups.push(groupEntry);
      for (const opt of child.children) {
        if (opt.tagName === 'OPTION') appendOption(opt, listEl, groupEntry);
      }
    } else if (child.tagName === 'OPTION') {
      appendOption(child, listEl, null);
    }
  }

  let emptyEl = null;
  if (searchable) {
    emptyEl = document.createElement('div');
    emptyEl.className = 'cs-empty';
    emptyEl.textContent = 'Eşleşen seçenek bulunamadı';
    emptyEl.hidden = true;
    listEl.appendChild(emptyEl);

    const applyFilter = () => {
      const q = searchInput.value.trim().toLocaleLowerCase('tr');
      let visibleCount = 0;
      const allOpts = listEl.querySelectorAll('.cs-option');
      allOpts.forEach((btn) => {
        const match = !q || (btn.dataset.searchText || '').includes(q);
        btn.hidden = !match;
        if (match) visibleCount += 1;
      });
      for (const g of groups) {
        g.labelEl.hidden = !g.items.some((btn) => !btn.hidden);
      }
      emptyEl.hidden = visibleCount > 0;
      listEl.scrollTop = 0;
      setActiveOption(popup, 0);
    };
    searchInput.addEventListener('input', applyFilter);
  }

  activeSelect = selectEl;
  activeTrigger = trigger;
  trigger.classList.add('is-open');
  trigger.setAttribute('aria-expanded', 'true');
  positionPopup(popup, trigger);
  setActiveOption(popup, initialActive);
  if (searchInput) {
    requestAnimationFrame(() => searchInput.focus());
  }
}

export function syncCustomSelect(selectEl) {
  const rec = enhancedMap.get(selectEl);
  if (!rec) return;
  const { trigger, labelEl } = rec;
  const selOpt = selectEl.selectedOptions?.[0] || selectEl.options?.[0] || null;
  labelEl.textContent = selOpt ? (selOpt.textContent || selOpt.label || '') : '';
  if (selOpt?.style?.fontFamily) {
    labelEl.style.fontFamily = selOpt.style.fontFamily;
  } else {
    labelEl.style.fontFamily = '';
  }
  trigger.disabled = Boolean(selectEl.disabled);
  trigger.title = selectEl.title || '';
}

function bindGlobalListeners() {
  if (globalBound) return;
  globalBound = true;

  document.addEventListener('click', (e) => {
    if (!activeSelect) return;
    if (e.target.closest?.('#customSelectPopup')) return;
    if (e.target.closest?.('.cs-trigger') === activeTrigger) return;
    closeCustomSelect();
  });

  document.addEventListener('keydown', (e) => {
    if (!activeSelect) return;
    const popup = getPopup();
    const inSearch = document.activeElement?.classList?.contains('cs-search-input');
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeCustomSelect();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveOption(popup, activeIndex + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveOption(popup, activeIndex - 1);
    } else if (e.key === 'Enter' || (e.key === ' ' && !inSearch)) {
      e.preventDefault();
      const opts = getVisibleEnabledOptions(popup);
      opts[activeIndex]?.click();
    } else if (e.key === 'Tab') {
      closeCustomSelect();
    }
  }, true);

  window.addEventListener('resize', closeCustomSelect);
  window.addEventListener('blur', closeCustomSelect);
}

export function enhanceSelect(selectEl) {
  if (!selectEl || selectEl.tagName !== 'SELECT') return;
  if (enhancedMap.has(selectEl)) {
    syncCustomSelect(selectEl);
    return;
  }
  bindGlobalListeners();

  const wrap = document.createElement('div');
  wrap.className = 'cs-wrap';
  if (selectEl.classList.contains('tb-select')) wrap.classList.add('cs-topbar');
  if (selectEl.classList.contains('tpl-folder-select')) wrap.classList.add('cs-tpl-folder');
  if (selectEl.style?.maxWidth) {
    wrap.style.maxWidth = selectEl.style.maxWidth;
    wrap.style.width = selectEl.style.maxWidth;
  }

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'cs-trigger';
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  const labelEl = document.createElement('span');
  labelEl.className = 'cs-label';
  trigger.appendChild(labelEl);
  trigger.insertAdjacentHTML('beforeend', CHEVRON_SVG);

  selectEl.parentNode?.insertBefore(wrap, selectEl);
  wrap.appendChild(selectEl);
  wrap.appendChild(trigger);
  selectEl.classList.add('cs-native-select');
  selectEl.tabIndex = -1;

  trigger.addEventListener('mousedown', (e) => {
    // Seçili editör metninin kaybedilmemesi için doğal mousedown olayını select'e bildir
    if (selectEl.id === 'fontSelect' || selectEl.id === 'blockSelect') {
      e.preventDefault();
      selectEl.dispatchEvent(new MouseEvent('mousedown', { bubbles: false }));
    }
  });
  trigger.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    openForSelect(selectEl, trigger);
  });
  selectEl.addEventListener('change', () => syncCustomSelect(selectEl));

  const observer = new MutationObserver(() => syncCustomSelect(selectEl));
  observer.observe(selectEl, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['disabled', 'title'] });

  enhancedMap.set(selectEl, { wrap, trigger, labelEl, observer });
  syncCustomSelect(selectEl);
}

export function enhanceAllSelects(root = document) {
  root.querySelectorAll('select').forEach((sel) => enhanceSelect(sel));
}
