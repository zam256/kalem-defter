import { escapeHtml } from './markdown-codec.js';

const EXPANDED_STORAGE_KEY = 'kalem-defter:expanded-folders';
const COLLAPSED_SECTIONS_KEY = 'kalem-defter:collapsed-sections';
const CUSTOM_MIME = 'application/x-kalem-item';
const AUTO_EXPAND_DELAY_MS = 600;

const SIDEBAR_MIN = 220;
const SIDEBAR_MAX = 440;
const SIDEBAR_DEFAULT = 296;

const ICONS = {
  chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>',
  folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>',
  folderOpen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v1"/><path d="M21 19H5l2.2-8h15.2L21 19z"/></svg>',
  inbox: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
  doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>',
  more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
  folderPlus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/><line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/></svg>',
  rename: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  move: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>',
  root: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  expand: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="7 13 12 18 17 13"/><polyline points="7 6 12 11 17 6"/></svg>',
  collapse: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 11 12 6 7 11"/><polyline points="17 18 12 13 7 18"/></svg>',
  export: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>',
};

function loadJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function saveJsonStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // sessizce yok say
  }
}

function parentFolderOf(relPath = '') {
  return relPath.includes('/') ? relPath.split('/').slice(0, -1).join('/') : '';
}

function baseNameOf(relPath = '') {
  const parts = String(relPath || '').split('/').filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}

function folderIconMarkup(node, isExpanded, hasChildren) {
  if (node.path === 'Gelen Kutusu') return ICONS.inbox;
  if (node.path === 'Günlükler') return ICONS.calendar;
  return isExpanded && hasChildren ? ICONS.folderOpen : ICONS.folder;
}

export function createNotebooksController(ctx) {
  const { state, els, api, showToast, isSystemFolderPath } = ctx;

  // Kalıcı arayüz durumları
  const savedExpanded = loadJsonStorage(EXPANDED_STORAGE_KEY, null);
  if (Array.isArray(savedExpanded)) {
    state.expandedFolders = new Set(savedExpanded.filter((p) => typeof p === 'string' && p));
  }

  const savedCollapsed = loadJsonStorage(COLLAPSED_SECTIONS_KEY, {});
  const collapsedSections = {
    folders: Boolean(savedCollapsed?.folders),
    tags: Boolean(savedCollapsed?.tags),
  };

  let activeDrop = null; // { el, path, position }
  let autoExpandTimer = null;
  let autoExpandTarget = '';
  let contextMenuOpen = false;
  let moveModalState = null; // { type, path, name, selectedTarget }
  let eventsBound = false;

  function persistExpanded() {
    saveJsonStorage(EXPANDED_STORAGE_KEY, [...state.expandedFolders]);
  }

  function persistCollapsed() {
    saveJsonStorage(COLLAPSED_SECTIONS_KEY, collapsedSections);
  }

  function docMatchesTagFilter(node) {
    if (!state.activeTagFilter) return true;
    if (node.type === 'doc') {
      return (node.tags || []).includes(state.activeTagFilter);
    }
    return (node.children || []).some(docMatchesTagFilter);
  }

  function findFolderNode(targetPath, nodes = state.tree) {
    for (const n of nodes || []) {
      if (n.type !== 'folder') continue;
      if (n.path === targetPath) return n;
      if (n.children?.length) {
        const hit = findFolderNode(targetPath, n.children);
        if (hit) return hit;
      }
    }
    return null;
  }

  function getSiblingFolderNodes(parentPath = '') {
    if (!parentPath) return (state.tree || []).filter((n) => n.type === 'folder');
    const parentNode = findFolderNode(parentPath);
    return (parentNode?.children || []).filter((n) => n.type === 'folder');
  }

  function collectDescendantFolderPaths(node, out = []) {
    if (!node || node.type !== 'folder') return out;
    out.push(node.path);
    for (const ch of node.children || []) {
      if (ch.type === 'folder') collectDescendantFolderPaths(ch, out);
    }
    return out;
  }

  function collectAllFolderPaths(nodes = state.tree, out = []) {
    for (const n of nodes || []) {
      if (n.type === 'folder') {
        out.push(n.path);
        if (n.children?.length) collectAllFolderPaths(n.children, out);
      }
    }
    return out;
  }

  function remapExpanded(oldPath, newPath, extraExpand = '') {
    const nextExp = new Set();
    for (const p of state.expandedFolders) {
      if (p === oldPath) nextExp.add(newPath);
      else if (p.startsWith(oldPath + '/')) nextExp.add(newPath + p.slice(oldPath.length));
      else nextExp.add(p);
    }
    if (extraExpand) nextExp.add(extraExpand);
    state.expandedFolders = nextExp;
    persistExpanded();
  }

  function expandParentsOf(folderPath) {
    if (!folderPath) return;
    const parts = folderPath.split('/').filter(Boolean);
    let acc = '';
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      state.expandedFolders.add(acc);
    }
    persistExpanded();
  }

  function handleDocOpened(doc) {
    if (!doc) return;
    if (doc.folder) expandParentsOf(doc.folder);
  }

  /* --- Sürükle-Bırak Yardımcıları --- */
  function cancelAutoExpand() {
    if (autoExpandTimer) {
      clearTimeout(autoExpandTimer);
      autoExpandTimer = null;
    }
    autoExpandTarget = '';
  }

  function scheduleAutoExpand(folderPath) {
    if (autoExpandTarget === folderPath) return;
    cancelAutoExpand();
    if (!folderPath || state.expandedFolders.has(folderPath)) return;
    const node = findFolderNode(folderPath);
    if (!node?.children?.length) return;
    autoExpandTarget = folderPath;
    autoExpandTimer = setTimeout(() => {
      autoExpandTimer = null;
      autoExpandTarget = '';
      if (!state.dragging) return;
      state.expandedFolders.add(folderPath);
      persistExpanded();
      renderFolderTree();
    }, AUTO_EXPAND_DELAY_MS);
  }

  function clearDropIndicator() {
    if (activeDrop?.el) {
      activeDrop.el.classList.remove('drop-before', 'drop-inside', 'drop-after', 'drop-target');
    }
    activeDrop = null;
    document.querySelectorAll('.drop-before, .drop-inside, .drop-after, .drop-target').forEach((el) => {
      el.classList.remove('drop-before', 'drop-inside', 'drop-after', 'drop-target');
    });
  }

  function setDropIndicator(el, path, position) {
    if (activeDrop && activeDrop.el === el && activeDrop.path === path && activeDrop.position === position) {
      return;
    }
    if (activeDrop?.el) {
      activeDrop.el.classList.remove('drop-before', 'drop-inside', 'drop-after', 'drop-target');
    }
    activeDrop = { el, path, position };
    if (position === 'root') {
      el.classList.add('drop-target');
    } else {
      el.classList.add(`drop-${position}`);
    }
  }

  function updateRootDropzoneVisibility() {
    const dz = document.getElementById('treeRootDropzone');
    if (!dz) return;
    const d = state.dragging;
    const canDropRoot = Boolean(
      d && (
        (d.type === 'doc' && parentFolderOf(d.path) !== '') ||
        (d.type === 'folder' && !isSystemFolderPath(d.path))
      )
    );
    dz.hidden = !canDropRoot;
  }

  function clearDragVisuals() {
    cancelAutoExpand();
    clearDropIndicator();
    document.querySelectorAll('.is-dragging').forEach((el) => el.classList.remove('is-dragging'));
    state.dragging = null;
    updateRootDropzoneVisibility();
  }

  function writeDragPayload(e, payload) {
    if (!e.dataTransfer) return;
    try {
      e.dataTransfer.setData(CUSTOM_MIME, JSON.stringify(payload));
    } catch {
      // desteklenmiyorsa text/plain kullanılır
    }
    if (payload.type === 'folder') {
      e.dataTransfer.setData('text/folder-path', payload.path);
    } else if (payload.type === 'doc') {
      e.dataTransfer.setData('text/doc-path', payload.path);
    }
    // Linux Electron/Chromium Drag & Drop uyumluluğu için zorunlu
    e.dataTransfer.setData('text/plain', payload.path);
    e.dataTransfer.effectAllowed = 'move';
  }

  function readDragPayload(e) {
    if (state.dragging) return state.dragging;
    const dt = e.dataTransfer;
    if (!dt) return null;
    try {
      const raw = dt.getData(CUSTOM_MIME);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.type && parsed?.path) return parsed;
      }
    } catch {
      // fallback
    }
    const folderPath = dt.getData('text/folder-path');
    if (folderPath) return { type: 'folder', path: folderPath };
    const docPath = dt.getData('text/doc-path');
    if (docPath) return { type: 'doc', path: docPath };
    return null;
  }

  function computeDropPosition(e, row, targetNode, dragging) {
    if (!dragging) return null;
    const targetPath = targetNode.path;
    const targetParent = parentFolderOf(targetPath);

    if (dragging.type === 'doc') {
      if (parentFolderOf(dragging.path) === targetPath) return null;
      return 'inside';
    }

    if (dragging.type !== 'folder') return null;
    if (targetPath === dragging.path || targetPath.startsWith(dragging.path + '/')) {
      return null;
    }

    const draggedIsSys = isSystemFolderPath(dragging.path);
    const rect = row.getBoundingClientRect();
    const relY = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;

    // Sistem klasörleri (Gelen Kutusu, Günlükler) yalnızca kök dizinde yeniden sıralanabilir
    if (draggedIsSys) {
      if (targetParent !== '') return null;
      return relY < 0.5 ? 'before' : 'after';
    }

    // Normal klasör: üstüne / içine / altına
    if (relY < 0.25) return 'before';
    if (relY > 0.75) return 'after';
    if (parentFolderOf(dragging.path) === targetPath) {
      return relY < 0.5 ? 'before' : 'after';
    }
    return 'inside';
  }

  async function reorderSiblings(parentPath, draggedName, targetName, position) {
    const siblings = getSiblingFolderNodes(parentPath).map((n) => n.name);
    const without = siblings.filter((n) => n !== draggedName);
    const targetIdx = without.indexOf(targetName);
    if (targetIdx === -1) return;
    const insertIdx = position === 'before' ? targetIdx : targetIdx + 1;
    without.splice(insertIdx, 0, draggedName);

    if (siblings.length === without.length && siblings.every((n, i) => n === without[i])) {
      return;
    }
    try {
      const res = await api('/api/folders/order', {
        method: 'PUT',
        body: JSON.stringify({ parent: parentPath, order: without }),
      });
      state.folderOrder = res.folderOrder || state.folderOrder;
      await ctx.refreshTree();
    } catch (err) {
      showToast(`Sıralanamadı: ${err.message}`);
    }
  }

  async function handleFolderDrop(dragging, targetPath, position) {
    if (!dragging) return;
    if (dragging.type === 'doc') {
      await ctx.moveDocumentToFolder(dragging.path, targetPath);
      return;
    }
    if (dragging.type !== 'folder') return;

    const dragPath = dragging.path;
    const dragParent = parentFolderOf(dragPath);
    const dragName = baseNameOf(dragPath);
    const targetParent = parentFolderOf(targetPath);
    const targetName = baseNameOf(targetPath);

    if (position === 'inside') {
      if (isSystemFolderPath(dragPath)) return;
      await ctx.moveFolderToFolder(dragPath, targetPath);
      return;
    }

    if (position === 'before' || position === 'after') {
      if (dragParent === targetParent) {
        await reorderSiblings(dragParent, dragName, targetName, position);
        return;
      }
      if (isSystemFolderPath(dragPath)) return;
      const anchorOpts = position === 'before'
        ? { insertBefore: targetName }
        : { insertAfter: targetName };
      await ctx.moveFolderToFolder(dragPath, targetParent, anchorOpts);
    }
  }

  /* --- Bölüm Katlama (Klasörler, Etiketler) --- */
  function applyCollapsedSections() {
    if (els.foldersSectionHeader && els.folderTree) {
      els.folderTree.hidden = collapsedSections.folders;
      els.foldersSectionHeader.setAttribute('aria-expanded', String(!collapsedSections.folders));
      els.foldersSectionHeader.classList.toggle('is-collapsed', collapsedSections.folders);
    }
    if (els.tagsHeader && els.tagCloud) {
      els.tagCloud.hidden = collapsedSections.tags;
      els.tagsHeader.setAttribute('aria-expanded', String(!collapsedSections.tags));
      els.tagsHeader.classList.toggle('is-collapsed', collapsedSections.tags);
    }
  }

  /* --- Tek Sütun Modüler Klasör + Not Ağacı --- */
  function renderTreeRows(nodes, depth, frag) {
    for (const node of nodes || []) {
      if (!docMatchesTagFilter(node)) continue;

      if (node.type === 'folder') {
        const hasChildren = Boolean(node.children?.some(docMatchesTagFilter));
        const isExpanded = state.expandedFolders.has(node.path) || Boolean(state.activeTagFilter);
        const isSys = Boolean(node.isSystem) || isSystemFolderPath(node.path);
        const isDraggingSelf = state.dragging?.type === 'folder' && state.dragging.path === node.path;

        const row = document.createElement('div');
        row.className = `nb-row${isExpanded && hasChildren ? ' expanded' : ''}${isSys ? ' is-system' : ''}${isDraggingSelf ? ' is-dragging' : ''}`;
        row.style.setProperty('--depth', String(depth));
        row.dataset.folderPath = node.path;
        row.setAttribute('role', 'treeitem');
        row.setAttribute('aria-level', String(depth + 1));
        if (hasChildren) {
          row.setAttribute('aria-expanded', String(isExpanded));
        }
        row.draggable = true;

        const chevronHtml = hasChildren
          ? `<button type="button" class="nb-chevron" data-nb-act="toggle" tabindex="-1" aria-label="${isExpanded ? 'Daralt' : 'Genişlet'}">${ICONS.chevron}</button>`
          : '<span class="nb-chevron is-empty" aria-hidden="true"></span>';

        const countHtml = node.noteCount > 0 ? `<span class="nb-count">${node.noteCount}</span>` : '';

        row.innerHTML = `
          ${chevronHtml}
          <span class="nb-icon${node.path === 'Günlükler' ? ' is-journal' : node.path === 'Gelen Kutusu' ? ' is-inbox' : ''}">${folderIconMarkup(node, isExpanded, hasChildren)}</span>
          <span class="nb-label" title="${escapeHtml(node.path)}">${escapeHtml(node.name)}</span>
          ${countHtml}
          <button type="button" class="nb-more-btn" data-nb-act="menu" tabindex="-1" title="Klasör işlemleri" aria-label="Klasör işlemleri">${ICONS.more}</button>
        `;

        row.addEventListener('click', (e) => {
          const menuBtn = e.target.closest('[data-nb-act="menu"]');
          if (menuBtn) {
            e.stopPropagation();
            const rect = menuBtn.getBoundingClientRect();
            openFolderContextMenu(node, rect.right, rect.bottom + 4);
            return;
          }
          if (state.expandedFolders.has(node.path)) state.expandedFolders.delete(node.path);
          else state.expandedFolders.add(node.path);
          persistExpanded();
          renderFolderTree();
        });

        row.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          openFolderContextMenu(node, e.clientX, e.clientY);
        });

        row.addEventListener('dragstart', (e) => {
          e.stopPropagation();
          const payload = { type: 'folder', path: node.path };
          state.dragging = payload;
          writeDragPayload(e, payload);
          row.classList.add('is-dragging');
          updateRootDropzoneVisibility();
        });

        row.addEventListener('dragend', () => {
          clearDragVisuals();
        });

        row.addEventListener('dragover', (e) => {
          const dragging = state.dragging;
          if (!dragging) return;
          const pos = computeDropPosition(e, row, node, dragging);
          if (!pos) {
            cancelAutoExpand();
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
          setDropIndicator(row, node.path, pos);
          if (pos === 'inside') {
            scheduleAutoExpand(node.path);
          } else {
            cancelAutoExpand();
          }
        });

        row.addEventListener('dragleave', (e) => {
          if (row.contains(e.relatedTarget)) return;
          if (activeDrop?.el === row) {
            row.classList.remove('drop-before', 'drop-inside', 'drop-after');
            activeDrop = null;
          }
          if (autoExpandTarget === node.path) {
            cancelAutoExpand();
          }
        });

        row.addEventListener('drop', async (e) => {
          const dragging = readDragPayload(e);
          if (!dragging) return;
          const pos = computeDropPosition(e, row, node, dragging);
          if (!pos) return;
          e.preventDefault();
          e.stopPropagation();
          clearDragVisuals();
          await handleFolderDrop(dragging, node.path, pos);
        });

        frag.appendChild(row);

        if (isExpanded && node.children?.length) {
          renderTreeRows(node.children, depth + 1, frag);
        }
        continue;
      }

      // Belge satırı
      const isActive = state.activeDoc?.path === node.path;
      const isDraggingSelf = state.dragging?.type === 'doc' && state.dragging.path === node.path;
      const docRow = document.createElement('div');
      docRow.className = `nb-doc-row${isActive ? ' active' : ''}${node.isJournal ? ' is-journal' : ''}${isDraggingSelf ? ' is-dragging' : ''}`;
      docRow.style.setProperty('--depth', String(depth));
      docRow.dataset.docPath = node.path;
      docRow.setAttribute('role', 'treeitem');
      docRow.setAttribute('aria-level', String(depth + 1));
      docRow.setAttribute('aria-selected', String(isActive));
      docRow.draggable = true;

      docRow.innerHTML = `
        <span class="nb-chevron is-empty" aria-hidden="true"></span>
        <span class="nb-icon${node.isJournal ? ' is-journal' : ' is-doc'}">${node.isJournal ? ICONS.calendar : ICONS.doc}</span>
        <span class="nb-label" title="${escapeHtml(node.title || node.name)}">${escapeHtml(node.title || node.name)}</span>
        <button type="button" class="nb-more-btn" data-nb-act="menu" tabindex="-1" title="Not işlemleri" aria-label="Not işlemleri">${ICONS.more}</button>
      `;

      docRow.addEventListener('click', (e) => {
        const menuBtn = e.target.closest('[data-nb-act="menu"]');
        if (menuBtn) {
          e.stopPropagation();
          const rect = menuBtn.getBoundingClientRect();
          openDocContextMenu(node, rect.right, rect.bottom + 4);
          return;
        }
        ctx.openDoc(node.path);
      });

      docRow.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openDocContextMenu(node, e.clientX, e.clientY);
      });

      docRow.addEventListener('dragstart', (e) => {
        e.stopPropagation();
        const payload = { type: 'doc', path: node.path };
        state.dragging = payload;
        writeDragPayload(e, payload);
        docRow.classList.add('is-dragging');
        updateRootDropzoneVisibility();
      });

      docRow.addEventListener('dragend', () => {
        clearDragVisuals();
      });

      frag.appendChild(docRow);
    }
  }

  function renderFolderTree() {
    if (!els.folderTree) return;
    const frag = document.createDocumentFragment();
    renderTreeRows(state.tree, 0, frag);

    const rootDrop = document.createElement('div');
    rootDrop.className = 'tree-root-dropzone';
    rootDrop.id = 'treeRootDropzone';
    rootDrop.hidden = true;
    rootDrop.textContent = 'Ana klasöre (köke) taşımak için buraya bırak';
    rootDrop.addEventListener('dragover', (e) => {
      const d = state.dragging;
      if (!d) return;
      if (d.type === 'folder' && isSystemFolderPath(d.path)) return;
      if (parentFolderOf(d.path) === '' && d.type === 'doc') return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      setDropIndicator(rootDrop, '', 'root');
    });
    rootDrop.addEventListener('dragleave', (e) => {
      if (rootDrop.contains(e.relatedTarget)) return;
      rootDrop.classList.remove('drop-target');
      if (activeDrop?.el === rootDrop) activeDrop = null;
    });
    rootDrop.addEventListener('drop', async (e) => {
      const dragging = readDragPayload(e);
      if (!dragging) return;
      if (dragging.type === 'folder' && isSystemFolderPath(dragging.path)) return;
      e.preventDefault();
      e.stopPropagation();
      clearDragVisuals();
      if (dragging.type === 'folder') {
        await ctx.moveFolderToFolder(dragging.path, '');
      } else if (dragging.type === 'doc') {
        await ctx.moveDocumentToFolder(dragging.path, '');
      }
    });
    frag.appendChild(rootDrop);

    els.folderTree.innerHTML = '';
    els.folderTree.appendChild(frag);
    updateRootDropzoneVisibility();
    applyCollapsedSections();
  }

  /* --- Etiketler --- */
  function renderTags() {
    if (!els.tagsHeader || !els.tagCloud) return;
    if (!state.tags.length) {
      els.tagsHeader.hidden = true;
      els.tagCloud.innerHTML = '';
      return;
    }
    els.tagsHeader.hidden = false;
    els.tagCloud.innerHTML = '';
    for (const t of state.tags.slice(0, 30)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isActive = state.activeTagFilter === t.name;
      btn.className = `tag-chip${isActive ? ' active' : ''}`;
      btn.innerHTML = `#${escapeHtml(t.name)} <span class="count">${t.count}</span>`;
      btn.addEventListener('click', () => {
        state.activeTagFilter = isActive ? '' : t.name;
        renderTags();
        renderFolderTree();
      });
      els.tagCloud.appendChild(btn);
    }
    applyCollapsedSections();
  }

  function renderAll() {
    renderFolderTree();
    renderTags();
  }

  /* --- Özel Sağ Tık Bağlam Menüsü --- */
  function closeContextMenu() {
    if (!els.contextMenu || !contextMenuOpen) return;
    els.contextMenu.hidden = true;
    els.contextMenu.innerHTML = '';
    contextMenuOpen = false;
  }

  function openContextMenu(items, x, y) {
    const menu = els.contextMenu;
    if (!menu) return;
    menu.innerHTML = '';
    for (const item of items) {
      if (item.type === 'sep') {
        const sep = document.createElement('div');
        sep.className = 'ctx-sep';
        menu.appendChild(sep);
        continue;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('role', 'menuitem');
      btn.className = `ctx-item${item.danger ? ' danger' : ''}${item.disabled ? ' disabled' : ''}`;
      btn.disabled = Boolean(item.disabled);
      btn.innerHTML = `
        <span class="ctx-icon">${item.icon || ''}</span>
        <span class="ctx-label">${escapeHtml(item.label)}</span>
      `;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeContextMenu();
        if (!item.disabled && typeof item.action === 'function') {
          item.action();
        }
      });
      menu.appendChild(btn);
    }

    menu.style.left = '0px';
    menu.style.top = '0px';
    menu.hidden = false;
    contextMenuOpen = true;

    const rect = menu.getBoundingClientRect();
    const pad = 8;
    const clampedX = Math.max(pad, Math.min(x, window.innerWidth - rect.width - pad));
    const clampedY = Math.max(pad, Math.min(y, window.innerHeight - rect.height - pad));
    menu.style.left = `${clampedX}px`;
    menu.style.top = `${clampedY}px`;
  }

  function openFolderContextMenu(node, x, y) {
    const isSys = Boolean(node.isSystem) || isSystemFolderPath(node.path);
    const parent = parentFolderOf(node.path);
    const isJournalFolder = node.path === 'Günlükler' || node.path.startsWith('Günlükler/');

    const items = [
      {
        label: 'Yeni Not',
        icon: ICONS.plus,
        action: () => ctx.openTemplateModal({ type: isJournalFolder ? 'journal' : 'writing', folder: node.path }),
      },
      {
        label: 'Yeni Alt Klasör',
        icon: ICONS.folderPlus,
        action: () => ctx.openFolderModal(node.path),
      },
      { type: 'sep' },
    ];

    if (!isSys) {
      items.push(
        {
          label: 'Yeniden Adlandır',
          icon: ICONS.rename,
          action: () => ctx.promptRenameFolder(node),
        },
        {
          label: 'Klasöre Taşı…',
          icon: ICONS.move,
          action: () => openMoveItemModal({ type: 'folder', path: node.path, name: node.name }),
        }
      );
      if (parent !== '') {
        items.push({
          label: 'Üst Seviyeye (Köke) Taşı',
          icon: ICONS.root,
          action: () => ctx.moveFolderToFolder(node.path, ''),
        });
      }
      items.push({ type: 'sep' });
    }

    if (node.hasSubfolders) {
      items.push(
        {
          label: 'Tüm Alt Klasörleri Aç',
          icon: ICONS.expand,
          action: () => {
            for (const p of collectDescendantFolderPaths(node)) state.expandedFolders.add(p);
            persistExpanded();
            renderFolderTree();
          },
        },
        {
          label: 'Tüm Alt Klasörleri Kapat',
          icon: ICONS.collapse,
          action: () => {
            for (const p of collectDescendantFolderPaths(node)) state.expandedFolders.delete(p);
            persistExpanded();
            renderFolderTree();
          },
        },
        { type: 'sep' }
      );
    }

    items.push(
      {
        label: 'Word (.docx) Olarak Dışa Aktar',
        icon: ICONS.export,
        action: () => ctx.exportTarget('folder-docx', node.path),
      },
      {
        label: 'ZIP (.md) Olarak Dışa Aktar',
        icon: ICONS.export,
        action: () => ctx.exportTarget('folder-zip', node.path),
      }
    );

    if (!isSys) {
      items.push(
        { type: 'sep' },
        {
          label: 'Çöpe Taşı',
          icon: ICONS.trash,
          danger: true,
          action: () => ctx.trashFolder(node.path),
        }
      );
    }

    openContextMenu(items, x, y);
  }

  function openRootAreaContextMenu(x, y) {
    openContextMenu([
      {
        label: 'Yeni Klasör (Kök)',
        icon: ICONS.folderPlus,
        action: () => ctx.openFolderModal(''),
      },
      { type: 'sep' },
      {
        label: 'Tüm Klasörleri Aç',
        icon: ICONS.expand,
        action: () => {
          for (const p of collectAllFolderPaths()) state.expandedFolders.add(p);
          persistExpanded();
          renderFolderTree();
        },
      },
      {
        label: 'Tüm Klasörleri Kapat',
        icon: ICONS.collapse,
        action: () => {
          state.expandedFolders.clear();
          persistExpanded();
          renderFolderTree();
        },
      },
    ], x, y);
  }

  function openDocContextMenu(doc, x, y) {
    openContextMenu([
      {
        label: 'Yeniden Adlandır',
        icon: ICONS.rename,
        action: () => ctx.renameDoc(doc),
      },
      {
        label: 'Klasöre Taşı…',
        icon: ICONS.move,
        action: () => openMoveItemModal({ type: 'doc', path: doc.path, name: doc.title || doc.name }),
      },
      {
        label: 'Kopyasını Oluştur',
        icon: ICONS.copy,
        action: () => ctx.duplicateDoc(doc),
      },
      { type: 'sep' },
      {
        label: 'Markdown (.md) Dışa Aktar',
        icon: ICONS.export,
        action: () => ctx.exportTarget('doc-md', doc.path),
      },
      {
        label: 'Word (.docx) Dışa Aktar',
        icon: ICONS.export,
        action: () => ctx.exportTarget('doc-docx', doc.path),
      },
      { type: 'sep' },
      {
        label: 'Çöpe Taşı',
        icon: ICONS.trash,
        danger: true,
        action: () => ctx.trashDoc(doc.path),
      },
    ], x, y);
  }

  /* --- Klasöre Taşı Modalı --- */
  function renderMoveTargets() {
    if (!els.moveTargetList || !moveModalState) return;
    const { type, path: itemPath, selectedTarget } = moveModalState;
    const currentParent = parentFolderOf(itemPath);

    const rows = [
      { path: '', name: 'Ana Klasör (Kök)', depth: 0, disabled: currentParent === '' },
    ];

    function walk(nodes, depth) {
      for (const n of nodes || []) {
        if (n.type !== 'folder') continue;
        const disabled =
          n.path === currentParent ||
          (type === 'folder' && (n.path === itemPath || n.path.startsWith(itemPath + '/')));
        rows.push({ path: n.path, name: n.name, depth, disabled });
        if (n.children?.length) walk(n.children, depth + 1);
      }
    }
    walk(state.tree, 1);

    els.moveTargetList.innerHTML = '';
    for (const r of rows) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('role', 'option');
      const isSelected = selectedTarget === r.path && !r.disabled;
      btn.setAttribute('aria-selected', String(isSelected));
      btn.className = `move-target-row${isSelected ? ' selected' : ''}${r.disabled ? ' disabled' : ''}`;
      btn.style.paddingLeft = `${12 + r.depth * 18}px`;
      btn.disabled = r.disabled;
      btn.innerHTML = `
        <span class="nb-icon">${r.path === 'Gelen Kutusu' ? ICONS.inbox : r.path === 'Günlükler' ? ICONS.calendar : ICONS.folder}</span>
        <span class="nb-label">${escapeHtml(r.name)}</span>
        ${r.path === currentParent ? '<span class="move-current-tag">Mevcut</span>' : ''}
      `;
      btn.addEventListener('click', () => {
        if (r.disabled) return;
        moveModalState.selectedTarget = r.path;
        renderMoveTargets();
      });
      btn.addEventListener('dblclick', () => {
        if (r.disabled) return;
        moveModalState.selectedTarget = r.path;
        confirmMoveItem();
      });
      els.moveTargetList.appendChild(btn);
    }

    if (els.btnConfirmMoveItem) {
      const canConfirm = moveModalState.selectedTarget !== null && moveModalState.selectedTarget !== currentParent;
      els.btnConfirmMoveItem.disabled = !canConfirm;
    }
  }

  function openMoveItemModal({ type, path: itemPath, name }) {
    if (!els.moveItemModal) return;
    if (type === 'folder' && isSystemFolderPath(itemPath)) {
      showToast('Sistem klasörü taşınamaz');
      return;
    }
    moveModalState = { type, path: itemPath, name, selectedTarget: null };
    if (els.moveItemTitle) {
      els.moveItemTitle.textContent = type === 'folder' ? 'Klasörü Taşı' : 'Notu Taşı';
    }
    if (els.moveItemSubtitle) {
      els.moveItemSubtitle.textContent = `"${name}" öğesi için hedef klasör seç:`;
    }
    renderMoveTargets();
    ctx.openModal(els.moveItemModal);
  }

  async function confirmMoveItem() {
    if (!moveModalState || moveModalState.selectedTarget === null) return;
    const { type, path: itemPath, selectedTarget } = moveModalState;
    ctx.closeModal(els.moveItemModal);
    moveModalState = null;
    if (type === 'folder') {
      await ctx.moveFolderToFolder(itemPath, selectedTarget);
    } else {
      await ctx.moveDocumentToFolder(itemPath, selectedTarget);
    }
  }

  /* --- Kenar Çubuğu Boyutlandırma --- */
  function applyPaneWidths() {
    const sb = Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, Number(state.config?.sidebarWidth) || SIDEBAR_DEFAULT));
    document.documentElement.style.setProperty('--sidebar-width', `${sb}px`);
  }

  function attachSidebarResizer() {
    const resizerEl = els.sidebarResizer;
    if (!resizerEl) return;
    resizerEl.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = els.sidebar?.getBoundingClientRect().width || SIDEBAR_DEFAULT;
      resizerEl.classList.add('is-resizing');
      document.body.classList.add('is-resizing-panes');

      let latest = startW;
      const onMove = (ev) => {
        latest = Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, Math.round(startW + (ev.clientX - startX))));
        document.documentElement.style.setProperty('--sidebar-width', `${latest}px`);
        ctx.syncPaperZoomStage?.();
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        resizerEl.classList.remove('is-resizing');
        document.body.classList.remove('is-resizing-panes');
        if (state.config) state.config.sidebarWidth = latest;
        api('/api/config', { method: 'PUT', body: JSON.stringify({ sidebarWidth: latest }) }).catch(() => {});
        ctx.syncPaperZoomStage?.();
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
    resizerEl.addEventListener('dblclick', () => {
      document.documentElement.style.setProperty('--sidebar-width', `${SIDEBAR_DEFAULT}px`);
      if (state.config) state.config.sidebarWidth = SIDEBAR_DEFAULT;
      api('/api/config', { method: 'PUT', body: JSON.stringify({ sidebarWidth: SIDEBAR_DEFAULT }) }).catch(() => {});
      ctx.syncPaperZoomStage?.();
    });
  }

  function initEvents() {
    if (eventsBound) return;
    eventsBound = true;

    // "Klasörler" başlığı: katlama + kök bırakma hedefi + sağ tık menüsü
    els.foldersSectionHeader?.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      collapsedSections.folders = !collapsedSections.folders;
      persistCollapsed();
      applyCollapsedSections();
    });
    els.foldersSectionHeader?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        collapsedSections.folders = !collapsedSections.folders;
        persistCollapsed();
        applyCollapsedSections();
      }
    });
    els.foldersSectionHeader?.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      openRootAreaContextMenu(e.clientX, e.clientY);
    });
    els.foldersSectionHeader?.addEventListener('dragover', (e) => {
      const d = state.dragging;
      if (!d) return;
      if (d.type === 'folder' && (isSystemFolderPath(d.path) || parentFolderOf(d.path) === '')) return;
      if (d.type === 'doc' && parentFolderOf(d.path) === '') return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      setDropIndicator(els.foldersSectionHeader, '', 'root');
    });
    els.foldersSectionHeader?.addEventListener('dragleave', (e) => {
      if (els.foldersSectionHeader.contains(e.relatedTarget)) return;
      els.foldersSectionHeader.classList.remove('drop-target');
      if (activeDrop?.el === els.foldersSectionHeader) activeDrop = null;
    });
    els.foldersSectionHeader?.addEventListener('drop', async (e) => {
      const dragging = readDragPayload(e);
      if (!dragging) return;
      if (dragging.type === 'folder' && isSystemFolderPath(dragging.path)) return;
      e.preventDefault();
      e.stopPropagation();
      clearDragVisuals();
      if (dragging.type === 'folder') {
        await ctx.moveFolderToFolder(dragging.path, '');
      } else if (dragging.type === 'doc') {
        await ctx.moveDocumentToFolder(dragging.path, '');
      }
    });

    // Klasör ağacı boş alan sağ tık
    els.folderTree?.addEventListener('contextmenu', (e) => {
      if (e.target.closest('.nb-row') || e.target.closest('.nb-doc-row')) return;
      e.preventDefault();
      openRootAreaContextMenu(e.clientX, e.clientY);
    });

    // Etiketler başlığı katlama
    els.tagsHeader?.addEventListener('click', () => {
      collapsedSections.tags = !collapsedSections.tags;
      persistCollapsed();
      applyCollapsedSections();
    });
    els.tagsHeader?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        collapsedSections.tags = !collapsedSections.tags;
        persistCollapsed();
        applyCollapsedSections();
      }
    });

    // Taşıma modalı onayı
    els.btnConfirmMoveItem?.addEventListener('click', confirmMoveItem);

    // Bağlam menüsü kapatma
    document.addEventListener('click', (e) => {
      if (contextMenuOpen && !e.target.closest('#contextMenu')) {
        closeContextMenu();
      }
    });
    document.addEventListener('contextmenu', (e) => {
      if (
        contextMenuOpen &&
        !e.target.closest('#contextMenu') &&
        !e.target.closest('.nb-row') &&
        !e.target.closest('.nb-doc-row') &&
        !e.target.closest('#foldersSectionHeader') &&
        !e.target.closest('#folderTree')
      ) {
        closeContextMenu();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (!contextMenuOpen) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const items = [...els.contextMenu.querySelectorAll('.ctx-item:not(.disabled)')];
        if (!items.length) return;
        e.preventDefault();
        const curIdx = items.indexOf(document.activeElement);
        const nextIdx = e.key === 'ArrowDown'
          ? (curIdx + 1) % items.length
          : (curIdx <= 0 ? items.length - 1 : curIdx - 1);
        items[nextIdx].focus();
      }
    });
    window.addEventListener('blur', closeContextMenu);
    window.addEventListener('resize', closeContextMenu);
    els.sidebarScroll?.addEventListener('scroll', closeContextMenu);

    attachSidebarResizer();
    applyCollapsedSections();
  }

  return {
    initEvents,
    applyPaneWidths,
    renderAll,
    renderFolderTree,
    renderTags,
    remapExpanded,
    expandParentsOf,
    persistExpanded,
    handleDocOpened,
    closeContextMenu,
    isContextMenuOpen: () => contextMenuOpen,
    openMoveItemModal,
    clearDragVisuals,
  };
}
