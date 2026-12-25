import { RichEditor } from './editor.js';
import { DEFAULT_FONT, escapeHtml, sanitizeFontName } from './markdown-codec.js';
import { createNotebooksController } from './notebooks.js';
import { enhanceAllSelects, syncCustomSelect } from './custom-select.js';
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_DEFS,
  eventToCombo,
  matchesShortcut,
  resolveShortcuts,
} from './shortcuts.js';

const MONTH_NAMES = [
  'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
  'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık',
];

const WIDTH_MAP = { narrow: '600px', medium: '740px', wide: '920px', full: '1080px' };
const A4_HEIGHT_PX = (297 / 25.4) * 96; // 1122.52 px (gerçek ISO A4 yüksekliği @ 96dpi)
const PAGE_GAP_PX = 26;
const PAGE_STEP_PX = A4_HEIGHT_PX + PAGE_GAP_PX;
const SYSTEM_FOLDERS = new Set(['Gelen Kutusu', 'Günlükler']);
const PAGE_ZOOM_MIN = 50;
const PAGE_ZOOM_MAX = 200;
const PAGE_ZOOM_STEP = 10;
const PAGE_ZOOM_KEY = 'kalem-defter:page-zoom';

const state = {
  config: null,
  fonts: [],
  systemFonts: [],
  templates: [],
  deletedSystemFolders: [],
  alignPageScope: false,
  today: '',
  tree: [],
  folders: [],
  tags: [],
  stats: { totalDocs: 0, totalWords: 0, todayWords: 0, streak: 0, trashCount: 0, inboxCount: 0 },
  expandedFolders: new Set(['Gelen Kutusu', 'Günlükler', 'Yazılar']),
  folderOrder: {},
  allDocs: [],
  backlinks: [],
  shortcuts: { ...DEFAULT_SHORTCUTS },
  draftShortcuts: {},
  recordingShortcutId: '',
  activeTagFilter: '',
  activeDoc: null,
  dirty: false,
  saveSeq: 0,
  savedSeq: 0,
  isSaving: false,
  saveTimer: null,
  searchTimer: null,
  newDocParentFolder: 'Yazılar',
  newNoteType: 'journal',
  newFolderType: 'notebook',
  folderParentPreset: 'Yazılar',
  returnToTemplateAfterFolder: false,
  returnToCustomTemplateAfterFolder: false,
  editingTemplateId: '',
  baseTodayWordsExclActive: 0,
  dragging: null,
  pageZoom: 100,
};

const $ = (id) => document.getElementById(id);

const els = {
  appShell: $('appShell'),
  themeIcon: $('themeIcon'),
  btnThemeToggle: $('btnThemeToggle'),
  btnSettings: $('btnSettings'),
  btnTodayJournal: $('btnTodayJournal'),
  btnQuickCapture: $('btnQuickCapture'),
  btnOpenInbox: $('btnOpenInbox'),
  inboxCountBadge: $('inboxCountBadge'),
  btnQuickSearch: $('btnQuickSearch'),
  sidebar: $('sidebar'),
  sidebarScroll: $('sidebarScroll'),
  sidebarResizer: $('sidebarResizer'),
  foldersSectionHeader: $('foldersSectionHeader'),
  folderTree: $('folderTree'),
  tagsHeader: $('tagsHeader'),
  tagCloud: $('tagCloud'),
  btnNewDoc: $('btnNewDoc'),
  btnNewFolder: $('btnNewFolder'),
  btnTrash: $('btnTrash'),
  trashCountBadge: $('trashCountBadge'),
  btnTemplates: $('btnTemplates'),
  btnToggleSidebar: $('btnToggleSidebar'),
  fontSelect: $('fontSelect'),
  btnFontDec: $('btnFontDec'),
  btnFontInc: $('btnFontInc'),
  fontSizeVal: $('fontSizeVal'),
  blockSelect: $('blockSelect'),
  btnModeWysiwyg: $('btnModeWysiwyg'),
  btnModeMarkdown: $('btnModeMarkdown'),
  btnModeRead: $('btnModeRead'),
  btnAlignPageScope: $('btnAlignPageScope'),
  readBar: $('readBar'),
  readWidthGroup: $('readWidthGroup'),
  btnReadSizeDec: $('btnReadSizeDec'),
  btnReadSizeInc: $('btnReadSizeInc'),
  readSizeVal: $('readSizeVal'),
  readLineSelect: $('readLineSelect'),
  readFontSelect: $('readFontSelect'),
  btnReadPrint: $('btnReadPrint'),
  btnExitReadMode: $('btnExitReadMode'),
  btnQuickPrint: $('btnQuickPrint'),
  btnToggleTitle: $('btnToggleTitle'),
  a4PageGuides: $('a4PageGuides'),
  paperZoomStage: $('paperZoomStage'),
  paperCard: $('paperCard'),
  statPages: $('statPages'),
  btnZoomOut: $('btnZoomOut'),
  btnZoomReset: $('btnZoomReset'),
  btnZoomIn: $('btnZoomIn'),
  btnTypewriter: $('btnTypewriter'),
  btnZen: $('btnZen'),
  btnZenExit: $('btnZenExit'),
  btnHistory: $('btnHistory'),
  btnExportMenu: $('btnExportMenu'),
  exportMenu: $('exportMenu'),
  emptyState: $('emptyState'),
  workspaceStage: $('workspaceStage'),
  docMetaDock: $('docMetaDock'),
  btnToggleDockLayout: $('btnToggleDockLayout'),
  dockLayoutIcon: $('dockLayoutIcon'),
  emptyTodayBtn: $('emptyTodayBtn'),
  emptyNewBtn: $('emptyNewBtn'),
  docWorkspace: $('docWorkspace'),
  docFolderSelect: $('docFolderSelect'),
  docFolderPill: $('docFolderPill'),
  inboxBadgeDock: $('inboxBadgeDock'),
  dockBacklinks: $('dockBacklinks'),
  btnBacklinksToggle: $('btnBacklinksToggle'),
  backlinksCountText: $('backlinksCountText'),
  backlinksList: $('backlinksList'),
  docMoodSelect: $('docMoodSelect'),
  docTagsWrap: $('docTagsWrap'),
  tagInput: $('tagInput'),
  docTitleInput: $('docTitleInput'),
  docTitleBlock: $('docTitleBlock'),
  btnDragTitleToBody: $('btnDragTitleToBody'),
  btnRemoveTitleBox: $('btnRemoveTitleBox'),
  blockHandle: $('blockHandle'),
  editorSurface: $('editorSurface'),
  markdownSource: $('markdownSource'),
  editorScroll: $('editorScroll'),
  floatingBar: $('floatingBar'),
  saveStatus: $('saveStatus'),
  saveStatusText: $('saveStatusText'),
  statWords: $('statWords'),
  statChars: $('statChars'),
  statReadTime: $('statReadTime'),
  goalFill: $('goalFill'),
  goalText: $('goalText'),
  streakBadge: $('streakBadge'),
  historyDrawer: $('historyDrawer'),
  historyList: $('historyList'),
  btnSaveSnapshot: $('btnSaveSnapshot'),
  btnCloseHistory: $('btnCloseHistory'),
  searchModal: $('searchModal'),
  searchInput: $('searchInput'),
  searchResults: $('searchResults'),
  templateModal: $('templateModal'),
  btnNewTypeJournal: $('btnNewTypeJournal'),
  btnNewTypeWriting: $('btnNewTypeWriting'),
  newJournalFields: $('newJournalFields'),
  newJournalDate: $('newJournalDate'),
  newJournalSuffix: $('newJournalSuffix'),
  newJournalPathBadge: $('newJournalPathBadge'),
  journalExistsBox: $('journalExistsBox'),
  btnOpenExistingJournal: $('btnOpenExistingJournal'),
  chkAllowMultipleJournal: $('chkAllowMultipleJournal'),
  newWritingFields: $('newWritingFields'),
  newDocTitle: $('newDocTitle'),
  newDocFolder: $('newDocFolder'),
  btnQuickNewFolderInModal: $('btnQuickNewFolderInModal'),
  btnOpenNewTemplate: $('btnOpenNewTemplate'),
  templateGrid: $('templateGrid'),
  customTemplateModal: $('customTemplateModal'),
  customTemplateModalTitle: $('customTemplateModalTitle'),
  tplName: $('tplName'),
  tplCategory: $('tplCategory'),
  tplDesc: $('tplDesc'),
  tplFolderField: $('tplFolderField'),
  tplFolder: $('tplFolder'),
  btnQuickNewFolderInTplModal: $('btnQuickNewFolderInTplModal'),
  tplTags: $('tplTags'),
  tplMood: $('tplMood'),
  tplHideTitle: $('tplHideTitle'),
  tplContent: $('tplContent'),
  btnSaveCustomTemplate: $('btnSaveCustomTemplate'),
  folderModal: $('folderModal'),
  btnFolderTypeNotebook: $('btnFolderTypeNotebook'),
  btnFolderTypeJournal: $('btnFolderTypeJournal'),
  folderNotebookFields: $('folderNotebookFields'),
  newFolderName: $('newFolderName'),
  newFolderParent: $('newFolderParent'),
  folderJournalInfo: $('folderJournalInfo'),
  folderJournalPathBadge: $('folderJournalPathBadge'),
  btnConfirmNewFolder: $('btnConfirmNewFolder'),
  trashModal: $('trashModal'),
  trashList: $('trashList'),
  btnPurgeAllTrash: $('btnPurgeAllTrash'),
  settingsModal: $('settingsModal'),
  tabSettingsGeneral: $('tabSettingsGeneral'),
  tabSettingsShortcuts: $('tabSettingsShortcuts'),
  tabSettingsFolders: $('tabSettingsFolders'),
  settingsGeneralPane: $('settingsGeneralPane'),
  settingsShortcutsPane: $('settingsShortcutsPane'),
  settingsFoldersPane: $('settingsFoldersPane'),
  settingsFoldersList: $('settingsFoldersList'),
  btnResetAllShortcuts: $('btnResetAllShortcuts'),
  shortcutsList: $('shortcutsList'),
  cfgVaultRoot: $('cfgVaultRoot'),
  btnBrowseVaultRoot: $('btnBrowseVaultRoot'),
  cfgDailyGoal: $('cfgDailyGoal'),
  cfgDefaultFont: $('cfgDefaultFont'),
  systemFontsStatus: $('systemFontsStatus'),
  btnRefreshSystemFonts: $('btnRefreshSystemFonts'),
  cfgReadingWidth: $('cfgReadingWidth'),
  btnSaveSettings: $('btnSaveSettings'),
  smoothCaret: $('smoothCaret'),
  linkedNoteModal: $('linkedNoteModal'),
  linkedNoteTitle: $('linkedNoteTitle'),
  linkedNoteFolder: $('linkedNoteFolder'),
  linkedNoteHideTitle: $('linkedNoteHideTitle'),
  btnCancelLinkedNote: $('btnCancelLinkedNote'),
  btnCreateLinkStay: $('btnCreateLinkStay'),
  btnCreateLinkOpen: $('btnCreateLinkOpen'),
  captureModal: $('captureModal'),
  captureText: $('captureText'),
  captureTags: $('captureTags'),
  btnSaveCapture: $('btnSaveCapture'),
  inputPromptModal: $('inputPromptModal'),
  inputPromptTitle: $('inputPromptTitle'),
  inputPromptLabel: $('inputPromptLabel'),
  inputPromptField: $('inputPromptField'),
  btnInputPromptClose: $('btnInputPromptClose'),
  btnInputPromptCancel: $('btnInputPromptCancel'),
  btnInputPromptOk: $('btnInputPromptOk'),
  moveItemModal: $('moveItemModal'),
  moveItemTitle: $('moveItemTitle'),
  moveItemSubtitle: $('moveItemSubtitle'),
  moveTargetList: $('moveTargetList'),
  btnConfirmMoveItem: $('btnConfirmMoveItem'),
  confirmModal: $('confirmModal'),
  confirmTitle: $('confirmTitle'),
  confirmMessage: $('confirmMessage'),
  btnConfirmClose: $('btnConfirmClose'),
  btnConfirmCancel: $('btnConfirmCancel'),
  btnConfirmOk: $('btnConfirmOk'),
  contextMenu: $('contextMenu'),
  toast: $('toast'),
};

let toastTimer = null;
function showToast(msg, ms = 2200) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, ms);
}

async function api(url, opts = {}) {
  if (window.desktopApi?.request) {
    const res = await window.desktopApi.request(url, opts);
    if (!res || !res.ok) {
      throw new Error(res?.data?.error || `İstek hatası (${res?.status || 500})`);
    }
    return res.data ?? {};
  }
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }
  if (!res.ok) throw new Error(data.error || `İstek hatası (${res.status})`);
  return data;
}

function countWords(text = '') {
  const clean = String(text || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#>*_`~\-\[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean ? clean.split(' ').filter(Boolean).length : 0;
}

function countChars(text = '') {
  return String(text || '').replace(/<[^>]+>/g, '').replace(/\r/g, '').trim().length;
}

function applyTheme(theme) {
  const t = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', t);
  if (t === 'dark') {
    // Güneş ikonu (açığa geç)
    els.themeIcon.innerHTML = '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>';
  } else {
    // Ay ikonu (koyuya geç)
    els.themeIcon.innerHTML = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
  }
}

function applyEditorTypography(font, size, lineHeight = 1.75) {
  const f = sanitizeFontName(font) || DEFAULT_FONT;
  const sz = Math.max(13, Math.min(32, Number(size) || 18));
  document.documentElement.style.setProperty('--editor-font', `"${f}", "Lora", serif`);
  document.documentElement.style.setProperty('--editor-font-size', `${sz}px`);
  document.documentElement.style.setProperty('--editor-line-height', String(lineHeight || 1.75));
  els.fontSizeVal.textContent = String(sz);
  ensureSelectHasFontOption(els.fontSelect, f);
  els.fontSelect.value = f;
  syncCustomSelect(els.fontSelect);
}

function applyReadingSettings() {
  const wKey = state.config?.readingWidth || 'medium';
  const w = WIDTH_MAP[wKey] || WIDTH_MAP.medium;
  const rSize = Math.max(15, Math.min(28, Number(state.config?.readFontSize) || 20));
  const rLine = Math.max(1.3, Math.min(2.4, Number(state.config?.readLineHeight) || 1.85));
  const rFont = sanitizeFontName(state.config?.readFont || '');
  document.documentElement.style.setProperty('--read-width', w);
  document.documentElement.style.setProperty('--read-font-size', `${rSize}px`);
  document.documentElement.style.setProperty('--read-line-height', String(rLine));
  if (rFont) {
    document.documentElement.style.setProperty('--read-font', `"${rFont}", "Lora", serif`);
  } else {
    document.documentElement.style.removeProperty('--read-font');
  }
  if (els.readSizeVal) els.readSizeVal.textContent = String(rSize);
  if (els.readLineSelect) els.readLineSelect.value = String(rLine);
  if (els.readFontSelect) {
    if (rFont) ensureSelectHasFontOption(els.readFontSelect, rFont);
    els.readFontSelect.value = rFont;
    syncCustomSelect(els.readFontSelect);
  }
  if (els.readWidthGroup) {
    els.readWidthGroup.querySelectorAll('[data-read-width]').forEach((b) => {
      b.classList.toggle('active', b.dataset.readWidth === wKey);
    });
  }
  requestAnimationFrame(() => syncPaperZoomStage());
}

function applyReadingWidth(widthKey) {
  if (state.config) state.config.readingWidth = widthKey;
  applyReadingSettings();
}

function syncPaperZoomStage() {
  if (!els.paperZoomStage || !els.paperCard) return;
  const z = state.pageZoom / 100;
  const w = els.paperCard.offsetWidth;
  const h = els.paperCard.offsetHeight;
  if (w > 0) els.paperZoomStage.style.width = `${Math.ceil(w * z)}px`;
  if (h > 0) els.paperZoomStage.style.height = `${Math.ceil(h * z)}px`;
}

function setPageZoom(nextPct, { persist = true, preserveScroll = true } = {}) {
  const clamped = Math.max(PAGE_ZOOM_MIN, Math.min(PAGE_ZOOM_MAX, Math.round(Number(nextPct) || 100)));
  const prevZ = state.pageZoom / 100;
  const nextZ = clamped / 100;
  const sc = els.editorScroll;
  const shouldAnchor = Boolean(preserveScroll && sc && prevZ > 0 && prevZ !== nextZ);
  const anchorY = shouldAnchor ? sc.scrollTop + sc.clientHeight / 2 : 0;
  const anchorX = shouldAnchor ? sc.scrollLeft + sc.clientWidth / 2 : 0;

  state.pageZoom = clamped;
  document.documentElement.style.setProperty('--page-zoom', String(nextZ));
  if (els.btnZoomReset) els.btnZoomReset.textContent = `${clamped}%`;
  syncPaperZoomStage();

  if (shouldAnchor) {
    const ratio = nextZ / prevZ;
    sc.scrollTop = Math.max(0, Math.round(anchorY * ratio - sc.clientHeight / 2));
    if (sc.scrollWidth > sc.clientWidth) {
      sc.scrollLeft = Math.max(0, Math.round(anchorX * ratio - sc.clientWidth / 2));
    }
  }
  if (persist) {
    localStorage.setItem(PAGE_ZOOM_KEY, String(clamped));
  }
  requestAnimationFrame(() => {
    syncPaperZoomStage();
    updateA4Guides();
    editor.updateSmoothCaret();
  });
}

let _updatingGuides = false;
function updateA4Guides() {
  if (_updatingGuides || !els.a4PageGuides || !els.paperCard || !state.activeDoc) return;
  _updatingGuides = true;
  try {
    // Önceki sayfa itme boşluklarını sıfırla
    els.editorSurface?.querySelectorAll('[data-page-push]').forEach((el) => {
      el.style.marginTop = el.dataset.origMarginTop || '';
      delete el.dataset.pagePush;
      delete el.dataset.origMarginTop;
    });

    if (els.appShell.classList.contains('read-mode')) {
      els.a4PageGuides.innerHTML = '';
      return;
    }

    // Sayfa sınırını aşan doğrudan blokları boşluk bandının altına it
    const paperRect = els.paperCard.getBoundingClientRect();
    const zoom = els.paperCard.offsetWidth ? paperRect.width / els.paperCard.offsetWidth : 1;
    if (zoom > 0 && els.editorSurface && !els.editorSurface.hidden) {
      const blocks = [...els.editorSurface.children];
      for (const blk of blocks) {
        if (blk.nodeType !== Node.ELEMENT_NODE) continue;
        const r = blk.getBoundingClientRect();
        const topPx = (r.top - paperRect.top) / zoom;
        const botPx = (r.bottom - paperRect.top) / zoom;
        const hPx = botPx - topPx;
        if (hPx <= 0 || hPx > A4_HEIGHT_PX * 0.85) continue;
        const pageIdx = Math.floor(Math.max(0, topPx) / PAGE_STEP_PX);
        const pageContentEnd = pageIdx * PAGE_STEP_PX + A4_HEIGHT_PX - 52;
        if (topPx < pageContentEnd && botPx > pageContentEnd) {
          const nextPageStart = (pageIdx + 1) * PAGE_STEP_PX + 48;
          const push = Math.max(0, Math.round(nextPageStart - topPx));
          if (push > 0 && push < A4_HEIGHT_PX) {
            blk.dataset.origMarginTop = blk.style.marginTop || '';
            blk.dataset.pagePush = String(push);
            const curMargin = parseFloat(window.getComputedStyle(blk).marginTop) || 0;
            blk.style.marginTop = `${Math.round(curMargin + push)}px`;
          }
        }
      }
    }

    const h = els.paperCard.scrollHeight;
    const pageCount = Math.max(1, Math.ceil((h - 6) / PAGE_STEP_PX));
    if (els.statPages) {
      els.statPages.textContent = `${pageCount} A4 sayfa`;
    }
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
    els.a4PageGuides.innerHTML = '';
    els.a4PageGuides.appendChild(frag);
  } finally {
    _updatingGuides = false;
  }
}

function setAppMode(mode) {
  // mode: 'wysiwyg' | 'markdown' | 'read'
  const isRead = mode === 'read';
  els.appShell.classList.toggle('read-mode', isRead);
  els.readBar.hidden = !isRead;

  els.btnModeWysiwyg.classList.toggle('active', mode === 'wysiwyg');
  els.btnModeMarkdown.classList.toggle('active', mode === 'markdown');
  els.btnModeRead.classList.toggle('active', isRead);

  if (mode === 'markdown') {
    els.editorSurface.setAttribute('contenteditable', 'true');
    els.docTitleInput.readOnly = false;
    editor.setMode('markdown');
  } else if (isRead) {
    editor.setMode('wysiwyg');
    els.editorSurface.setAttribute('contenteditable', 'false');
    els.docTitleInput.readOnly = true;
    editor.hideFloatingBar();
    applyReadingSettings();
  } else {
    editor.setMode('wysiwyg');
    els.editorSurface.setAttribute('contenteditable', 'true');
    els.docTitleInput.readOnly = false;
  }
  requestAnimationFrame(() => {
    syncPaperZoomStage();
    updateA4Guides();
  });
}

function applyDockLayout(layout) {
  const mode = layout === 'vertical' ? 'vertical' : 'horizontal';
  if (els.workspaceStage) els.workspaceStage.setAttribute('data-dock', mode);
  if (els.btnToggleDockLayout) {
    els.btnToggleDockLayout.title = mode === 'vertical' ? 'Yatay çubuğa geç (üst)' : 'Dikey çubuğa geç (sağ yan)';
  }
  if (els.dockLayoutIcon) {
    els.dockLayoutIcon.innerHTML = mode === 'vertical'
      ? '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/>'
      : '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="15" y1="3" x2="15" y2="21"/>';
  }
}

function setSaveState(kind, text) {
  els.saveStatus.classList.remove('save-ok', 'save-dirty');
  els.saveStatus.classList.add(kind === 'dirty' ? 'save-dirty' : 'save-ok');
  els.saveStatusText.textContent = text;
}

const editor = new RichEditor({
  wysiwygEl: els.editorSurface,
  sourceEl: els.markdownSource,
  scrollContainerEl: els.editorScroll,
  floatingBarEl: els.floatingBar,
  caretEl: els.smoothCaret,
  blockHandleEl: els.blockHandle,
  paperCardEl: els.paperCard,
  onChange: () => {
    updateLiveStats();
    updateA4Guides();
    scheduleSave();
  },
  onWikiTrigger: (info) => {
    if (info?.active) openLinkedNoteModal({ fromWiki: true });
  },
  onWikiLinkClick: (target) => handleWikiLinkClick(target),
  onTitleDroppedToBody: () => {
    if (!state.activeDoc) return;
    state.activeDoc.meta.hideTitle = true;
    applyTitleVisibility(true);
    scheduleSave();
    requestAnimationFrame(updateA4Guides);
    showToast('Başlık yazı içine taşındı');
  },
  getShortcut: (id) => state.shortcuts[id] || '',
  onFormatChange: (fmt) => {
    document.querySelectorAll('[data-fmt]').forEach((btn) => {
      const k = btn.getAttribute('data-fmt');
      btn.classList.toggle('active', Boolean(fmt[k]));
    });
    if (!state.alignPageScope) {
      document.querySelectorAll('[data-align]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.align === (fmt.align || 'left'));
      });
    }
    if (fmt.block && ['p', 'h1', 'h2', 'h3', 'blockquote'].includes(fmt.block)) {
      els.blockSelect.value = fmt.block;
    }
    const activeFont = sanitizeFontName(fmt.font) || sanitizeFontName(state.activeDoc?.meta?.font) || '';
    if (activeFont) {
      ensureSelectHasFontOption(els.fontSelect, activeFont);
      els.fontSelect.value = activeFont;
      syncCustomSelect(els.fontSelect);
    }
  },
});

function ensureSelectHasFontOption(sel, fontName) {
  if (!sel) return;
  const safe = sanitizeFontName(fontName);
  if (!safe) return;
  const exists = Array.from(sel.options).some((o) => o.value === safe);
  if (exists) return;
  let extraGroup = sel.querySelector('optgroup[data-custom-font="true"]');
  if (!extraGroup) {
    extraGroup = document.createElement('optgroup');
    extraGroup.label = 'Diğer Kullanılan Fontlar';
    extraGroup.dataset.customFont = 'true';
    sel.appendChild(extraGroup);
  }
  const opt = document.createElement('option');
  opt.value = safe;
  opt.textContent = safe;
  opt.style.fontFamily = `"${safe}", "Lora", serif`;
  extraGroup.appendChild(opt);
}

function populateFontSelects() {
  const prevFont = els.fontSelect?.value || state.activeDoc?.meta?.font || state.config?.defaultFont || DEFAULT_FONT;
  const prevCfgFont = els.cfgDefaultFont?.value || state.config?.defaultFont || DEFAULT_FONT;
  const prevReadFont = els.readFontSelect?.value ?? state.config?.readFont ?? '';

  const fillGrouped = (sel, { includeDocDefault = false, preserveValue = '' } = {}) => {
    if (!sel) return;
    sel.innerHTML = '';
    if (includeDocDefault) {
      const defOpt = document.createElement('option');
      defOpt.value = '';
      defOpt.textContent = 'Belge Fontu';
      sel.appendChild(defOpt);
    }

    const bundledGroup = document.createElement('optgroup');
    bundledGroup.label = 'Yerleşik Fontlar';
    for (const f of state.fonts) {
      const opt = document.createElement('option');
      opt.value = f;
      opt.textContent = f;
      opt.style.fontFamily = `"${f}", "Lora", serif`;
      bundledGroup.appendChild(opt);
    }
    sel.appendChild(bundledGroup);

    if (state.systemFonts.length > 0) {
      const sysGroup = document.createElement('optgroup');
      sysGroup.label = `Sistem Fontları (${state.systemFonts.length})`;
      for (const f of state.systemFonts) {
        const opt = document.createElement('option');
        opt.value = f;
        opt.textContent = f;
        opt.style.fontFamily = `"${f}", "Lora", serif`;
        sysGroup.appendChild(opt);
      }
      sel.appendChild(sysGroup);
    }

    if (preserveValue) {
      ensureSelectHasFontOption(sel, preserveValue);
      sel.value = preserveValue;
    } else if (includeDocDefault) {
      sel.value = '';
    }
    syncCustomSelect(sel);
  };

  fillGrouped(els.fontSelect, { preserveValue: sanitizeFontName(prevFont) || DEFAULT_FONT });
  fillGrouped(els.cfgDefaultFont, { preserveValue: sanitizeFontName(prevCfgFont) || DEFAULT_FONT });
  fillGrouped(els.readFontSelect, { includeDocDefault: true, preserveValue: sanitizeFontName(prevReadFont) });
}

async function loadSystemFonts({ refresh = false } = {}) {
  if (els.systemFontsStatus) {
    els.systemFontsStatus.textContent = refresh ? 'Sistem fontları yenileniyor...' : 'Sistem fontları yükleniyor...';
  }
  let sysFonts = [];
  try {
    const res = await api(`/api/system-fonts${refresh ? '?refresh=1' : ''}`);
    if (Array.isArray(res?.systemFonts)) {
      sysFonts = res.systemFonts;
    }
  } catch {
    sysFonts = [];
  }

  if (sysFonts.length === 0 && typeof window.queryLocalFonts === 'function') {
    try {
      const localList = await window.queryLocalFonts();
      const bundledLower = new Set(state.fonts.map((f) => f.toLowerCase()));
      const seen = new Set();
      const fallback = [];
      for (const item of localList || []) {
        const clean = sanitizeFontName(item?.family || '');
        if (!clean) continue;
        const key = clean.toLowerCase();
        if (bundledLower.has(key) || seen.has(key)) continue;
        seen.add(key);
        fallback.push(clean);
      }
      fallback.sort((a, b) => a.localeCompare(b, 'tr', { sensitivity: 'base' }));
      sysFonts = fallback;
    } catch {
      // izin verilmediyse veya desteklenmiyorsa sessizce geç
    }
  }

  state.systemFonts = sysFonts;
  populateFontSelects();
  if (els.systemFontsStatus) {
    els.systemFontsStatus.textContent = sysFonts.length > 0
      ? `Sistemde ${sysFonts.length} yazı tipi kullanılabilir`
      : 'Sistem fontu bulunamadı';
  }
  return sysFonts;
}

function getDefaultWritingFolder() {
  if (state.folders.includes('Yazılar')) return 'Yazılar';
  const nonSys = state.folders.find((f) => !isSystemFolderPath(f) && !f.startsWith('Günlükler/'));
  return nonSys || '';
}

function populateFolderSelects() {
  const options = ['<option value="">Ana Klasör</option>'];
  for (const f of state.folders) {
    options.push(`<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`);
  }
  const html = options.join('');
  els.docFolderSelect.innerHTML = html;
  els.newDocFolder.innerHTML = html;
  if (els.newFolderParent) els.newFolderParent.innerHTML = html;
  if (els.linkedNoteFolder) els.linkedNoteFolder.innerHTML = html;
  if (state.activeDoc) {
    els.docFolderSelect.value = state.activeDoc.folder || '';
  }
  els.newDocFolder.value = state.newDocParentFolder === '' || state.folders.includes(state.newDocParentFolder)
    ? state.newDocParentFolder
    : getDefaultWritingFolder();
  if (els.newFolderParent) {
    els.newFolderParent.value = state.folderParentPreset !== undefined && (state.folderParentPreset === '' || state.folders.includes(state.folderParentPreset))
      ? state.folderParentPreset
      : '';
  }
  if (els.tplFolder) {
    const prevVal = els.tplFolder.value;
    const tplOpts = [
      '<option value="">Bağlı klasör yok (o an seçili klasör)</option>',
      '<option value="/">Ana Klasör</option>',
    ];
    for (const f of state.folders) {
      tplOpts.push(`<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`);
    }
    els.tplFolder.innerHTML = tplOpts.join('');
    if (prevVal === '/' || state.folders.includes(prevVal)) {
      els.tplFolder.value = prevVal;
    } else {
      els.tplFolder.value = '';
    }
  }
  if (els.templateModal && !els.templateModal.hidden) {
    renderTemplateCards();
  }
}

function updateLiveStats() {
  const md = state.activeDoc ? editor.getMarkdown() : '';
  const words = countWords(md);
  const chars = countChars(md);
  const readMin = Math.max(words > 0 ? 1 : 0, Math.ceil(words / 220));
  els.statWords.textContent = `${words} kelime`;
  els.statChars.textContent = `${chars} karakter`;
  els.statReadTime.textContent = `${readMin} dk okuma`;

  const goal = state.config?.dailyWordGoal || 500;
  const activeIsToday = state.activeDoc && (
    state.activeDoc.meta.date === state.today ||
    (state.activeDoc.meta.updated || '').slice(0, 10) === state.today
  );
  const todayTotal = activeIsToday
    ? state.baseTodayWordsExclActive + words
    : state.stats.todayWords;
  const pct = Math.min(100, Math.round((todayTotal / goal) * 100));
  els.goalFill.style.width = `${pct}%`;
  els.goalText.textContent = `${todayTotal} / ${goal}`;
  els.streakBadge.textContent = `${state.stats.streak || 0} gün`;
}

function parentFolderOf(relPath = '') {
  return relPath.includes('/') ? relPath.split('/').slice(0, -1).join('/') : '';
}

function isSystemFolderPath(relPath = '') {
  return SYSTEM_FOLDERS.has(relPath);
}

async function exportTarget(kind, targetPath = '') {
  if (state.dirty) await flushSave();
  const p = encodeURIComponent(targetPath);
  if (window.desktopApi?.exportFile) {
    try {
      const res = await window.desktopApi.exportFile(kind, { path: targetPath });
      if (res && !res.canceled) showToast(`Dışa aktarıldı: ${res.filename}`);
    } catch (err) {
      showToast(`Dışa aktarılamadı: ${err.message}`);
    }
    return;
  }
  if (kind === 'doc-md') triggerDownload(`/api/export/md?path=${p}`);
  else if (kind === 'doc-docx') triggerDownload(`/api/export/docx?path=${p}`);
  else if (kind === 'folder-docx') triggerDownload(`/api/export/folder?path=${p}&format=docx`);
  else if (kind === 'folder-zip') triggerDownload(`/api/export/folder?path=${p}&format=zip`);
}

const notebooks = createNotebooksController({
  state,
  els,
  api,
  showToast,
  isSystemFolderPath,
  openDoc: (docPath) => openDoc(docPath),
  openTemplateModal: (opts) => openTemplateModal(opts),
  openFolderModal: (parent) => openFolderModal(parent),
  promptRenameFolder: (node) => promptRenameFolder(node),
  moveFolderToFolder: (from, to, opts) => moveFolderToFolder(from, to, opts),
  moveDocumentToFolder: (from, to) => moveDocumentToFolder(from, to),
  trashFolder: (p) => trashFolder(p),
  trashDoc: (p) => trashDoc(p),
  renameDoc: (doc) => renameDoc(doc),
  duplicateDoc: (doc) => duplicateDoc(doc),
  exportTarget,
  refreshTree: () => refreshTree(),
  openModal: (el) => openModal(el),
  closeModal: (el) => closeModal(el),
  syncPaperZoomStage: () => syncPaperZoomStage(),
});

async function syncActiveDocIfLinksUpdated(res) {
  if (!state.activeDoc || !Array.isArray(res?.updatedLinkDocs)) return;
  if (!res.updatedLinkDocs.includes(state.activeDoc.path)) return;
  try {
    const fresh = await api(`/api/doc?path=${encodeURIComponent(state.activeDoc.path)}`);
    state.activeDoc.body = fresh.body;
    editor.setMarkdown(fresh.body || '');
    await refreshBacklinks(state.activeDoc.path);
  } catch {
    // sessizce yok say
  }
}

function renderTree() {
  notebooks.renderFolderTree();
}

function renderTags() {
  notebooks.renderTags();
}

function renderDocTags() {
  // Önceki çipleri kaldır (input kalsın)
  els.docTagsWrap.querySelectorAll('.doc-tag').forEach((el) => el.remove());
  const tags = state.activeDoc?.meta?.tags || [];
  for (const t of tags) {
    const chip = document.createElement('span');
    chip.className = 'doc-tag';
    chip.innerHTML = `#${escapeHtml(t)} <button type="button" aria-label="Etiketi sil">×</button>`;
    chip.querySelector('button').addEventListener('click', () => {
      state.activeDoc.meta.tags = state.activeDoc.meta.tags.filter((x) => x !== t);
      renderDocTags();
      scheduleSave();
    });
    els.docTagsWrap.insertBefore(chip, els.tagInput);
  }
}

async function refreshTree() {
  const data = await api('/api/tree');
  state.tree = data.tree || [];
  state.folders = data.folders || [];
  state.tags = data.tags || [];
  state.stats = data.stats || state.stats;
  state.today = data.today || state.today;
  state.allDocs = data.docs || [];
  state.folderOrder = data.folderOrder || {};

  if (state.activeDoc && state.activeDoc.meta.date === state.today) {
    state.baseTodayWordsExclActive = Math.max(0, state.stats.todayWords - countWords(editor.getMarkdown()));
  }

  els.trashCountBadge.textContent = String(state.stats.trashCount || 0);
  els.trashCountBadge.hidden = !(state.stats.trashCount > 0);
  const inboxN = state.stats.inboxCount || 0;
  if (els.inboxCountBadge) {
    els.inboxCountBadge.textContent = String(inboxN);
    els.inboxCountBadge.hidden = !(inboxN > 0);
  }
  updateInboxDockBadge();

  populateFolderSelects();
  notebooks.renderAll();
  updateLiveStats();
}

function applyTitleVisibility(hideTitle) {
  const hidden = Boolean(hideTitle);
  els.docTitleInput.hidden = hidden;
  if (els.docTitleBlock) els.docTitleBlock.hidden = hidden;
  if (els.btnToggleTitle) {
    els.btnToggleTitle.classList.toggle('active', !hidden);
    els.btnToggleTitle.title = hidden ? 'Sayfada başlığı göster' : 'Sayfada başlığı gizle';
  }
}

function applyPageTextAlign(align) {
  const valid = ['left', 'center', 'right', 'justify'].includes(align) ? align : 'left';
  if (valid === 'left') {
    document.documentElement.style.removeProperty('--editor-text-align');
  } else {
    document.documentElement.style.setProperty('--editor-text-align', valid);
  }
  if (state.alignPageScope) {
    document.querySelectorAll('[data-align]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.align === valid);
    });
  }
}

function updateInboxDockBadge() {
  const folder = state.activeDoc?.folder || '';
  const inInbox = folder === 'Gelen Kutusu' || folder.startsWith('Gelen Kutusu/');
  if (els.inboxBadgeDock) els.inboxBadgeDock.hidden = !inInbox;
  if (els.docFolderPill) els.docFolderPill.classList.toggle('needs-triage', inInbox);
}

function showDoc(doc) {
  state.activeDoc = doc;
  state.dirty = false;
  els.emptyState.hidden = true;
  els.docWorkspace.hidden = false;
  if (els.docMetaDock) els.docMetaDock.hidden = false;

  // Yumuşak belge giriş animasyonu
  els.docWorkspace.classList.remove('doc-enter');
  void els.docWorkspace.offsetWidth;
  els.docWorkspace.classList.add('doc-enter');

  els.docTitleInput.value = doc.meta.title || '';
  els.docMoodSelect.value = doc.meta.mood || '';
  els.docFolderSelect.value = doc.folder || '';
  syncCustomSelect(els.docMoodSelect);
  syncCustomSelect(els.docFolderSelect);
  applyTitleVisibility(doc.meta.hideTitle);
  applyPageTextAlign(doc.meta.textAlign || 'left');
  updateInboxDockBadge();
  refreshBacklinks(doc.path);
  applyEditorTypography(doc.meta.font || state.config.defaultFont, doc.meta.fontSize || state.config.defaultFontSize, doc.meta.lineHeight || state.config.defaultLineHeight);
  editor.setMarkdown(doc.body || '');
  renderDocTags();

  const isTodayDoc = doc.meta.date === state.today || (doc.meta.updated || '').slice(0, 10) === state.today;
  state.baseTodayWordsExclActive = isTodayDoc
    ? Math.max(0, (state.stats.todayWords || 0) - countWords(doc.body || ''))
    : (state.stats.todayWords || 0);

  // Üst klasörleri aç ve Not Listesi kapsamını senkronize et
  notebooks.handleDocOpened(doc);

  localStorage.setItem('kalem-defter:last-doc', doc.path);
  notebooks.renderAll();
  updateLiveStats();
  requestAnimationFrame(() => {
    syncPaperZoomStage();
    updateA4Guides();
  });
  setSaveState('ok', 'Otomatik kayıt açık');
}

async function openDoc(docPath) {
  if (state.dirty) await flushSave();
  try {
    const doc = await api(`/api/doc?path=${encodeURIComponent(docPath)}`);
    showDoc(doc);
  } catch (err) {
    showToast(`Açılamadı: ${err.message}`);
  }
}

async function openJournalDate(dateStr) {
  if (state.dirty) await flushSave();
  try {
    const res = await api('/api/journal/date', {
      method: 'POST',
      body: JSON.stringify({ date: dateStr }),
    });
    await refreshTree();
    showDoc(res.doc);
    if (res.created) showToast('Yeni günlük sayfası oluşturuldu');
  } catch (err) {
    showToast(`Günlük açılamadı: ${err.message}`);
  }
}

function formatSaveTime(date = new Date()) {
  return date.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function journalFolderPreview(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  if (!m) return 'Günlükler/';
  const monthIdx = Math.max(0, Math.min(11, Number(m[2]) - 1));
  const monthFolder = MONTH_NAMES[monthIdx];
  return `Günlükler/${m[1]}/${monthFolder}/${dateStr}.md`;
}

function scheduleSave() {
  if (!state.activeDoc) return;
  state.saveSeq += 1;
  state.dirty = true;
  setSaveState('dirty', 'Kaydediliyor...');
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(() => flushSave(), 450);
}

function buildActiveSavePayload(opts = {}) {
  const doc = state.activeDoc;
  if (!doc.meta.hideTitle) {
    doc.meta.title = els.docTitleInput.value.trim() || (doc.meta.isJournal ? doc.meta.title : 'Adsız Yazı');
  } else if (!doc.meta.title) {
    doc.meta.title = 'Serbest Yazı';
  }
  doc.meta.mood = els.docMoodSelect.value;
  return {
    path: doc.path,
    meta: doc.meta,
    body: editor.getMarkdown(),
    forceSnapshot: Boolean(opts.forceSnapshot),
    snapshotReason: opts.snapshotReason || 'Anlık görüntü',
  };
}

function fireKeepaliveSave() {
  if (!state.activeDoc || !state.dirty) return;
  try {
    const payload = buildActiveSavePayload();
    if (window.desktopApi?.request) {
      window.desktopApi.request('/api/doc', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }).catch(() => {});
      return;
    }
    fetch('/api/doc', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    });
  } catch {
    // sessizce yok say
  }
}

async function flushSave(opts = {}) {
  clearTimeout(state.saveTimer);
  if (!state.activeDoc) return;
  if (!state.dirty && !opts.forceSnapshot) return;
  if (state.isSaving && !opts.forceSnapshot) {
    // Devam eden kayıt bitince güncel değişiklikler yeniden gönderilecek
    return;
  }

  const targetSeq = state.saveSeq;
  const targetPath = state.activeDoc.path;
  const payload = buildActiveSavePayload(opts);
  state.isSaving = true;

  try {
    const saved = await api('/api/doc', {
      method: 'PUT',
      body: JSON.stringify(payload),
      keepalive: Boolean(opts.keepalive),
    });
    if (state.activeDoc && state.activeDoc.path === targetPath) {
      state.activeDoc.meta = saved.meta;
      state.activeDoc.wordCount = saved.wordCount;
      state.savedSeq = Math.max(state.savedSeq, targetSeq);
      if (state.saveSeq === targetSeq) {
        state.dirty = false;
        const label = opts.forceSnapshot
          ? `Anlık görüntü · ${formatSaveTime()}`
          : `Otomatik kaydedildi · ${formatSaveTime()}`;
        setSaveState('ok', label);
      } else {
        // İstek sürerken yeni karakter yazıldı — hemen bir sonraki kaydı çalıştır
        state.dirty = true;
        setSaveState('dirty', 'Kaydediliyor...');
        clearTimeout(state.saveTimer);
        state.saveTimer = setTimeout(() => flushSave(), 250);
      }
    }
    refreshTree().catch(() => {});
    if (state.activeDoc?.path === targetPath) {
      refreshBacklinks(targetPath).catch(() => {});
    }
  } catch (err) {
    setSaveState('dirty', 'Kayıt hatası');
    showToast(`Kaydedilemedi: ${err.message}`);
  } finally {
    state.isSaving = false;
  }
}

async function moveFolderToFolder(folderPath, toFolder, opts = {}) {
  if (isSystemFolderPath(folderPath)) return;
  if (toFolder === folderPath || toFolder.startsWith(folderPath + '/')) return;
  const hasAnchor = Boolean(opts.insertBefore || opts.insertAfter);
  if (parentFolderOf(folderPath) === toFolder && !hasAnchor) return;
  if (state.dirty) await flushSave();
  try {
    const payload = { path: folderPath, toFolder };
    if (opts.insertBefore) payload.insertBefore = opts.insertBefore;
    if (opts.insertAfter) payload.insertAfter = opts.insertAfter;
    const res = await api('/api/folders', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    if (res.templates) state.templates = res.templates;
    if (res.folderOrder) state.folderOrder = res.folderOrder;
    if (!res.moved && !hasAnchor) return;
    if (res.moved) {
      if (state.activeDoc && state.activeDoc.path.startsWith(folderPath + '/')) {
        state.activeDoc.path = res.path + state.activeDoc.path.slice(folderPath.length);
        state.activeDoc.folder = res.path + state.activeDoc.folder.slice(folderPath.length);
        localStorage.setItem('kalem-defter:last-doc', state.activeDoc.path);
        updateInboxDockBadge();
      }
      notebooks.remapExpanded(folderPath, res.path, toFolder);
      await syncActiveDocIfLinksUpdated(res);
    }
    await refreshTree();
    if (res.moved) {
      const linkNote = res.updatedLinksCount > 0 ? ` · ${res.updatedLinksCount} bağlantı güncellendi` : '';
      showToast(`"${toFolder || 'Ana Klasör'}" içine taşındı${linkNote}`);
    }
  } catch (err) {
    showToast(`Taşınamadı: ${err.message}`);
  }
}

async function moveDocumentToFolder(docPath, toFolder) {
  if (state.dirty) await flushSave();
  try {
    const res = await api('/api/doc/move', {
      method: 'PATCH',
      body: JSON.stringify({ path: docPath, toFolder }),
    });
    if (state.activeDoc?.path === docPath) {
      state.activeDoc.path = res.path;
      state.activeDoc.folder = toFolder;
      localStorage.setItem('kalem-defter:last-doc', res.path);
      updateInboxDockBadge();
    }
    await syncActiveDocIfLinksUpdated(res);
    await refreshTree();
    const linkNote = res.updatedLinksCount > 0 ? ` · ${res.updatedLinksCount} bağlantı güncellendi` : '';
    showToast(`"${toFolder || 'Ana Klasör'}" içine taşındı${linkNote}`);
  } catch (err) {
    showToast(`Taşınamadı: ${err.message}`);
  }
}

async function renameDoc(doc) {
  if (!doc) return;
  const currentTitle = doc.title || doc.name?.replace(/\.md$/i, '') || '';
  const next = await openInputPrompt({
    title: 'Notu Yeniden Adlandır',
    label: 'Notun yeni başlığı:',
    initialValue: currentTitle,
    confirmText: 'Kaydet',
  });
  if (!next || !next.trim() || next.trim() === currentTitle) return;
  const cleanTitle = next.trim();
  if (state.dirty && state.activeDoc?.path === doc.path) await flushSave();
  try {
    if (doc.isJournal) {
      const fresh = await api(`/api/doc?path=${encodeURIComponent(doc.path)}`);
      const saved = await api('/api/doc', {
        method: 'PUT',
        body: JSON.stringify({
          path: doc.path,
          meta: { ...fresh.meta, title: cleanTitle },
          body: fresh.body,
        }),
      });
      if (state.activeDoc?.path === doc.path) {
        state.activeDoc.meta = saved.meta;
        els.docTitleInput.value = cleanTitle;
      }
      await refreshTree();
      showToast('Günlük başlığı güncellendi');
      return;
    }

    const folder = parentFolderOf(doc.path);
    const moved = await api('/api/doc/move', {
      method: 'PATCH',
      body: JSON.stringify({ path: doc.path, toFolder: folder, newName: cleanTitle }),
    });
    const fresh = await api(`/api/doc?path=${encodeURIComponent(moved.path)}`);
    const saved = await api('/api/doc', {
      method: 'PUT',
      body: JSON.stringify({
        path: moved.path,
        meta: { ...fresh.meta, title: cleanTitle },
        body: fresh.body,
      }),
    });
    if (state.activeDoc?.path === doc.path) {
      state.activeDoc.path = moved.path;
      state.activeDoc.meta = saved.meta;
      els.docTitleInput.value = cleanTitle;
      localStorage.setItem('kalem-defter:last-doc', moved.path);
    }
    await syncActiveDocIfLinksUpdated(moved);
    await refreshTree();
    const linkNote = moved.updatedLinksCount > 0 ? ` · ${moved.updatedLinksCount} bağlantı güncellendi` : '';
    showToast(`Not yeniden adlandırıldı${linkNote}`);
  } catch (err) {
    showToast(`Yeniden adlandırılamadı: ${err.message}`);
  }
}

async function duplicateDoc(doc) {
  if (!doc) return;
  if (state.dirty && state.activeDoc?.path === doc.path) await flushSave();
  try {
    const fresh = await api(`/api/doc?path=${encodeURIComponent(doc.path)}`);
    const copyTitle = `${fresh.meta?.title || 'Not'} (Kopya)`;
    const created = await api('/api/doc', {
      method: 'POST',
      body: JSON.stringify({
        folder: parentFolderOf(doc.path),
        title: copyTitle,
        body: fresh.body || '',
        font: fresh.meta?.font,
        fontSize: fresh.meta?.fontSize,
        lineHeight: fresh.meta?.lineHeight,
        mood: fresh.meta?.mood || '',
        tags: fresh.meta?.tags || [],
        hideTitle: Boolean(fresh.meta?.hideTitle),
      }),
    });
    await refreshTree();
    showDoc(created);
    showToast(`"${copyTitle}" oluşturuldu`);
  } catch (err) {
    showToast(`Kopyalanamadı: ${err.message}`);
  }
}

async function promptCreateFolder(parent = '') {
  const name = await openInputPrompt({
    title: 'Yeni Klasör',
    label: parent ? `"${parent}" altında yeni klasör adı:` : 'Yeni klasör adı:',
    placeholder: 'Örn. Denemeler',
    confirmText: 'Oluştur',
  });
  if (!name || !name.trim()) return;
  try {
    const created = await api('/api/folders', {
      method: 'POST',
      body: JSON.stringify({ parent, name: name.trim() }),
    });
    if (parent) state.expandedFolders.add(parent);
    state.expandedFolders.add(created.path);
    notebooks.persistExpanded();
    await refreshTree();
    showToast(`"${created.name}" klasörü oluşturuldu`);
  } catch (err) {
    showToast(`Klasör açılamadı: ${err.message}`);
  }
}

async function promptRenameFolder(node) {
  if (node.isSystem || isSystemFolderPath(node.path)) return;
  const next = await openInputPrompt({
    title: 'Klasörü Yeniden Adlandır',
    label: 'Klasörün yeni adı:',
    initialValue: node.name,
    confirmText: 'Kaydet',
  });
  if (!next || !next.trim() || next.trim() === node.name) return;
  if (state.dirty) await flushSave();
  try {
    const parent = parentFolderOf(node.path);
    const res = await api('/api/folders', {
      method: 'PATCH',
      body: JSON.stringify({ path: node.path, toFolder: parent, newName: next.trim() }),
    });
    if (res.templates) state.templates = res.templates;
    if (res.folderOrder) state.folderOrder = res.folderOrder;
    if (state.activeDoc && state.activeDoc.path.startsWith(node.path + '/')) {
      state.activeDoc.path = res.path + state.activeDoc.path.slice(node.path.length);
      state.activeDoc.folder = res.path + state.activeDoc.folder.slice(node.path.length);
      localStorage.setItem('kalem-defter:last-doc', state.activeDoc.path);
    }
    notebooks.remapExpanded(node.path, res.path);
    await syncActiveDocIfLinksUpdated(res);
    await refreshTree();
    const linkNote = res.updatedLinksCount > 0 ? ` · ${res.updatedLinksCount} bağlantı güncellendi` : '';
    showToast(`Klasör yeniden adlandırıldı${linkNote}`);
  } catch (err) {
    showToast(`Yeniden adlandırılamadı: ${err.message}`);
  }
}

async function trashFolder(folderPath, { force = false, permanent = false } = {}) {
  if (!force && isSystemFolderPath(folderPath)) return showToast('Sistem klasörü silinemez');
  const title = permanent ? 'Klasörü Kalıcı Sil' : 'Klasörü Çöpe Taşı';
  const msg = permanent
    ? `"${folderPath}" klasörü ve içindeki tüm yazılar KALICI olarak silinecek. Bu işlem geri alınamaz.`
    : `"${folderPath}" klasörü ve içindeki yazılar Çöp Kutusu'na taşınsın mı?`;
  const ok = await openConfirmDialog({
    title,
    message: msg,
    confirmText: permanent ? 'Kalıcı Sil' : 'Çöpe Taşı',
    danger: true,
  });
  if (!ok) return;
  try {
    const qs = `path=${encodeURIComponent(folderPath)}${force ? '&force=1' : ''}${permanent ? '&permanent=1' : ''}`;
    const res = await api(`/api/folders?${qs}`, { method: 'DELETE' });
    if (Array.isArray(res?.deletedSystemFolders)) {
      state.deletedSystemFolders = res.deletedSystemFolders;
    }
    if (state.activeDoc && state.activeDoc.path.startsWith(folderPath + '/')) {
      state.activeDoc = null;
      els.docWorkspace.hidden = true;
      if (els.docMetaDock) els.docMetaDock.hidden = true;
      els.emptyState.hidden = false;
    }
    await refreshTree();
    showToast(permanent ? 'Klasör kalıcı olarak silindi' : 'Klasör Çöp Kutusu\'na taşındı');
  } catch (err) {
    showToast(`Silinemedi: ${err.message}`);
  }
}

async function trashDoc(docPath) {
  try {
    await api(`/api/doc?path=${encodeURIComponent(docPath)}`, { method: 'DELETE' });
    if (state.activeDoc?.path === docPath) {
      state.activeDoc = null;
      state.dirty = false;
      els.docWorkspace.hidden = true;
      if (els.docMetaDock) els.docMetaDock.hidden = true;
      els.emptyState.hidden = false;
    }
    await refreshTree();
    showToast('Yazı Çöp Kutusu\'na taşındı');
  } catch (err) {
    showToast(`Silinemedi: ${err.message}`);
  }
}

/* --- Modallar: Arama, Şablon, Çöp Kutusu, Ayarlar, Geçmiş --- */

function openModal(el) {
  el.hidden = false;
}
function closeModal(el) {
  el.hidden = true;
}

let activeConfirmResolve = null;

function settleConfirmDialog(value) {
  if (els.confirmModal) els.confirmModal.hidden = true;
  if (activeConfirmResolve) {
    const resolve = activeConfirmResolve;
    activeConfirmResolve = null;
    resolve(Boolean(value));
  }
}

function openConfirmDialog({ title = 'Onay', message = '', confirmText = 'Onayla', danger = false } = {}) {
  if (!els.confirmModal) {
    return Promise.resolve(window.confirm(message));
  }
  if (activeConfirmResolve) settleConfirmDialog(false);
  els.confirmTitle.textContent = title;
  els.confirmMessage.textContent = message;
  els.btnConfirmOk.textContent = confirmText;
  els.btnConfirmOk.classList.toggle('btn-danger', Boolean(danger));
  els.btnConfirmOk.classList.toggle('btn-accent', !danger);
  openModal(els.confirmModal);
  requestAnimationFrame(() => els.btnConfirmOk.focus());
  return new Promise((resolve) => {
    activeConfirmResolve = resolve;
  });
}

let activePromptResolve = null;

function settleInputPrompt(value) {
  if (els.inputPromptModal) els.inputPromptModal.hidden = true;
  if (activePromptResolve) {
    const resolve = activePromptResolve;
    activePromptResolve = null;
    resolve(value);
  }
}

function openInputPrompt({ title = 'Giriş', label = '', initialValue = '', placeholder = '', confirmText = 'Tamam' } = {}) {
  if (!els.inputPromptModal) {
    return Promise.resolve(window.prompt(label, initialValue));
  }
  if (activePromptResolve) settleInputPrompt(null);
  els.inputPromptTitle.textContent = title;
  els.inputPromptLabel.textContent = label;
  els.inputPromptField.value = initialValue;
  els.inputPromptField.placeholder = placeholder;
  els.btnInputPromptOk.textContent = confirmText;
  openModal(els.inputPromptModal);
  requestAnimationFrame(() => {
    els.inputPromptField.focus();
    if (initialValue) els.inputPromptField.select();
  });
  return new Promise((resolve) => {
    activePromptResolve = resolve;
  });
}

function openSearchModal() {
  openModal(els.searchModal);
  els.searchInput.value = '';
  els.searchInput.focus();
  runSearch('');
}

async function runSearch(q) {
  const data = await api(`/api/search?q=${encodeURIComponent(q)}`);
  const results = data.results || [];
  els.searchResults.innerHTML = '';
  if (!results.length) {
    els.searchResults.innerHTML = '<div style="padding:20px; text-align:center; color:var(--text-muted);">Eşleşen yazı bulunamadı.</div>';
    return;
  }
  for (const r of results) {
    const btn = document.createElement('button');
    btn.className = 'cmd-item';
    btn.innerHTML = `
      <div class="cmd-item-title">
        <span>${escapeHtml(r.title)}</span>
        <span class="cmd-item-path">${escapeHtml(r.folder || 'Ana Klasör')} · ${r.wordCount} k</span>
      </div>
      ${r.snippet ? `<div class="cmd-item-snippet">${escapeHtml(r.snippet)}</div>` : ''}
    `;
    btn.addEventListener('click', () => {
      closeModal(els.searchModal);
      openDoc(r.path);
    });
    els.searchResults.appendChild(btn);
  }
}

function findJournalPathForDate(dateStr) {
  function walk(nodes) {
    for (const n of nodes) {
      if (n.type === 'doc' && n.isJournal && n.date === dateStr) return n.path;
      if (n.type === 'folder' && n.children?.length) {
        const hit = walk(n.children);
        if (hit) return hit;
      }
    }
    return '';
  }
  return walk(state.tree);
}

function updateJournalModalPreview() {
  const dateStr = els.newJournalDate.value || state.today;
  const suffix = els.newJournalSuffix.value.trim();
  const basePath = journalFolderPreview(dateStr);
  const existingPath = findJournalPathForDate(dateStr);
  els.journalExistsBox.hidden = !existingPath;

  if (existingPath && els.chkAllowMultipleJournal.checked) {
    const folder = basePath.slice(0, basePath.lastIndexOf('/'));
    const extraName = suffix ? `${dateStr} - ${suffix}.md` : `${dateStr} - 2.md`;
    els.newJournalPathBadge.textContent = `${folder}/${extraName}`;
  } else {
    els.newJournalPathBadge.textContent = basePath;
  }
}

function setNewNoteType(type) {
  state.newNoteType = type === 'writing' ? 'writing' : 'journal';
  const isJournal = state.newNoteType === 'journal';
  els.btnNewTypeJournal.classList.toggle('active', isJournal);
  els.btnNewTypeJournal.setAttribute('aria-selected', String(isJournal));
  els.btnNewTypeWriting.classList.toggle('active', !isJournal);
  els.btnNewTypeWriting.setAttribute('aria-selected', String(!isJournal));
  els.newJournalFields.hidden = !isJournal;
  els.newWritingFields.hidden = isJournal;
  if (isJournal) updateJournalModalPreview();
  renderTemplateCards();
  if (isJournal) els.newJournalSuffix.focus();
  else els.newDocTitle.focus();
}

function buildTemplateFolderOptionsHtml(selectedVal = '') {
  const opts = [
    '<option value="">Klasör bağla…</option>',
    `<option value="/"${selectedVal === '/' ? ' selected' : ''}>Ana Klasör</option>`,
  ];
  const hasSelected = !selectedVal || selectedVal === '/' || state.folders.includes(selectedVal);
  for (const f of state.folders) {
    opts.push(`<option value="${escapeHtml(f)}"${selectedVal === f ? ' selected' : ''}>${escapeHtml(f)}</option>`);
  }
  if (!hasSelected) {
    opts.push(`<option value="${escapeHtml(selectedVal)}" selected>${escapeHtml(selectedVal)} (bulunamadı)</option>`);
  }
  return opts.join('');
}

function renderTemplateCards() {
  const isJournal = state.newNoteType === 'journal';
  els.templateGrid.innerHTML = '';

  const filtered = state.templates.filter((tpl) => {
    if (isJournal) return tpl.id === 'serbest' || tpl.category === 'Günlük';
    return tpl.id === 'serbest' || tpl.category !== 'Günlük';
  });
  const list = filtered.length ? filtered : state.templates;

  for (const tpl of list) {
    const displayName = isJournal && tpl.id === 'serbest' ? 'Serbest Günlük' : tpl.name;
    const boundVal = !isJournal ? (tpl.folder || '') : '';
    const card = document.createElement('div');
    card.className = 'template-card';
    card.setAttribute('role', 'button');
    card.tabIndex = 0;
    card.innerHTML = `
      ${tpl.isCustom ? `
        <span class="template-card-actions">
          <span role="button" tabindex="0" class="mini-action-btn" data-tpl-act="edit" title="Şablonu düzenle">✎</span>
          <span role="button" tabindex="0" class="mini-action-btn" data-tpl-act="del" title="Şablonu sil">×</span>
        </span>
      ` : ''}
      <strong style="${tpl.isCustom ? 'padding-right:48px;' : ''}">${escapeHtml(displayName)}</strong>
      <span>${escapeHtml(tpl.description)}</span>
      ${!isJournal ? `
        <div class="template-card-folder-row${boundVal ? ' has-bound-folder' : ''}" title="Bu şablonla oluşturulan notların gideceği klasör">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
          <select class="tpl-folder-select" aria-label="${escapeHtml(displayName)} bağlı klasörü">
            ${buildTemplateFolderOptionsHtml(boundVal)}
          </select>
        </div>
      ` : ''}
    `;

    const folderSel = card.querySelector('.tpl-folder-select');
    if (folderSel) {
      ['click', 'mousedown', 'keydown'].forEach((evt) => {
        folderSel.addEventListener(evt, (e) => e.stopPropagation());
      });
      folderSel.addEventListener('change', async (e) => {
        e.stopPropagation();
        const nextFolder = folderSel.value;
        try {
          const res = await api('/api/templates/folder', {
            method: 'PATCH',
            body: JSON.stringify({ id: tpl.id, folder: nextFolder }),
          });
          state.templates = res.templates || state.templates;
          renderTemplateCards();
          if (nextFolder) {
            const label = nextFolder === '/' ? 'Ana Klasör' : nextFolder;
            showToast(`"${displayName}" → ${label} klasörüne bağlandı`);
          } else {
            showToast(`"${displayName}" klasör bağlantısı kaldırıldı`);
          }
        } catch (err) {
          showToast(`Bağlanamadı: ${err.message}`);
          folderSel.value = boundVal;
        }
      });
    }

    const activateCard = async () => {
      if (state.dirty) await flushSave();
      try {
        if (isJournal) {
          const dateStr = els.newJournalDate.value || state.today;
          const existingPath = findJournalPathForDate(dateStr);
          const allowMultiple = Boolean(existingPath && els.chkAllowMultipleJournal.checked);
          let titleSuffix = els.newJournalSuffix.value.trim();
          if (allowMultiple && !titleSuffix && tpl.id !== 'serbest') {
            titleSuffix = tpl.name;
          }
          const res = await api('/api/journal/date', {
            method: 'POST',
            body: JSON.stringify({
              date: dateStr,
              templateId: tpl.id === 'serbest' ? '' : tpl.id,
              allowMultiple,
              titleSuffix,
            }),
          });
          closeModal(els.templateModal);
          await refreshTree();
          showDoc(res.doc);
          showToast(res.created ? 'Günlük tarih klasörüne oluşturuldu' : 'Mevcut günlük sayfası açıldı');
        } else {
          const userTitle = els.newDocTitle.value.trim();
          const hideTitle = Boolean(tpl.hideTitle);
          const title = userTitle || (tpl.id === 'serbest' ? 'Serbest Yazı' : tpl.name);
          const boundFolder = tpl.folder ? (tpl.folder === '/' ? '' : tpl.folder) : '';
          const folder = tpl.folder ? boundFolder : els.newDocFolder.value;
          const doc = await api('/api/doc', {
            method: 'POST',
            body: JSON.stringify({ folder, title, templateId: tpl.id, hideTitle }),
          });
          closeModal(els.templateModal);
          await refreshTree();
          showDoc(doc);
          if (tpl.folder) {
            showToast(`"${doc.meta.title}" → ${folder || 'Ana Klasör'} klasöründe oluşturuldu`);
          }
          if (hideTitle) {
            editor.focus();
          } else {
            els.docTitleInput.select();
          }
        }
      } catch (err) {
        showToast(`Oluşturulamadı: ${err.message}`);
      }
    };

    card.addEventListener('keydown', (e) => {
      if (e.target === card && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        activateCard();
      }
    });

    card.addEventListener('click', async (e) => {
      if (e.target.closest('.template-card-folder-row')) return;
      const actEl = e.target.closest('[data-tpl-act]');
      if (actEl) {
        e.stopPropagation();
        const act = actEl.dataset.tplAct;
        if (act === 'edit') {
          openCustomTemplateModal(tpl);
        } else if (act === 'del') {
          const ok = await openConfirmDialog({
            title: 'Şablonu Sil',
            message: `"${tpl.name}" şablonu silinsin mi?`,
            confirmText: 'Sil',
            danger: true,
          });
          if (!ok) return;
          const res = await api(`/api/templates?id=${encodeURIComponent(tpl.id)}`, { method: 'DELETE' });
          state.templates = res.templates || [];
          renderTemplateCards();
          showToast('Şablon silindi');
        }
        return;
      }
      await activateCard();
    });
    els.templateGrid.appendChild(card);
  }
  enhanceAllSelects(els.templateGrid);
}

function syncTplFolderFieldVisibility() {
  if (!els.tplFolderField) return;
  els.tplFolderField.hidden = els.tplCategory.value === 'Günlük';
}

function openCustomTemplateModal(tpl = null) {
  populateFolderSelects();
  state.editingTemplateId = tpl && tpl.isCustom ? tpl.id : '';
  els.customTemplateModalTitle.textContent = state.editingTemplateId ? 'Şablonu Düzenle' : 'Yeni Şablon Ekle';
  els.tplName.value = tpl?.name || '';
  els.tplCategory.value = tpl?.category === 'Günlük' ? 'Günlük' : (tpl?.category === 'Yazı' ? 'Yazı' : (state.newNoteType === 'journal' ? 'Günlük' : 'Yazı'));
  els.tplDesc.value = tpl?.description || '';
  const tplFolderVal = tpl?.folder || '';
  if (els.tplFolder) {
    if (tplFolderVal && tplFolderVal !== '/' && !state.folders.includes(tplFolderVal)) {
      const opt = document.createElement('option');
      opt.value = tplFolderVal;
      opt.textContent = `${tplFolderVal} (bulunamadı)`;
      els.tplFolder.appendChild(opt);
    }
    els.tplFolder.value = tplFolderVal;
  }
  syncTplFolderFieldVisibility();
  els.tplTags.value = Array.isArray(tpl?.tags) ? tpl.tags.join(', ') : '';
  els.tplMood.value = tpl?.mood || '';
  els.tplHideTitle.checked = Boolean(tpl?.hideTitle);
  els.tplContent.value = tpl?.content || '';
  openModal(els.customTemplateModal);
  els.tplName.focus();
}

function openTemplateModal(opts = {}) {
  const activeIsJournal = Boolean(state.activeDoc?.meta?.isJournal);
  const defaultType = opts.type || (activeIsJournal ? 'journal' : 'writing');
  if (opts.folder !== undefined) {
    state.newDocParentFolder = opts.folder;
  } else if (!activeIsJournal && state.activeDoc?.folder && state.folders.includes(state.activeDoc.folder)) {
    state.newDocParentFolder = state.activeDoc.folder;
  } else if (state.newDocParentFolder !== '' && !state.folders.includes(state.newDocParentFolder)) {
    state.newDocParentFolder = getDefaultWritingFolder();
  }
  els.newDocTitle.value = '';
  els.newJournalDate.value = state.today;
  els.newJournalSuffix.value = '';
  els.chkAllowMultipleJournal.checked = true;
  populateFolderSelects();
  openModal(els.templateModal);
  setNewNoteType(defaultType);
}

function setFolderModalType(type) {
  state.newFolderType = type === 'journal' ? 'journal' : 'notebook';
  const isJournal = state.newFolderType === 'journal';
  els.btnFolderTypeNotebook.classList.toggle('active', !isJournal);
  els.btnFolderTypeJournal.classList.toggle('active', isJournal);
  els.folderNotebookFields.hidden = isJournal;
  els.folderJournalInfo.hidden = !isJournal;
  els.btnConfirmNewFolder.textContent = isJournal ? 'Bugünün Günlüğünü Aç' : 'Klasör Oluştur';
  if (isJournal) {
    els.folderJournalPathBadge.textContent = journalFolderPreview(state.today);
  } else {
    els.newFolderName.focus();
  }
}

function openFolderModal(parent = '', { returnToTemplate = false, returnToCustomTemplate = false } = {}) {
  state.folderParentPreset = parent;
  state.returnToTemplateAfterFolder = returnToTemplate;
  state.returnToCustomTemplateAfterFolder = returnToCustomTemplate;
  els.newFolderName.value = '';
  populateFolderSelects();
  openModal(els.folderModal);
  setFolderModalType('notebook');
}

async function openHistoryDrawer() {
  if (!state.activeDoc) {
    showToast('Önce bir yazı aç');
    return;
  }
  els.historyDrawer.hidden = false;
  await renderHistoryList();
}

async function renderHistoryList() {
  if (!state.activeDoc) return;
  const data = await api(`/api/history?path=${encodeURIComponent(state.activeDoc.path)}`);
  const versions = data.versions || [];
  els.historyList.innerHTML = '';
  if (!versions.length) {
    els.historyList.innerHTML = '<div style="padding:18px; color:var(--text-muted); font-size:13px; text-align:center;">Henüz kayıtlı sürüm yok. Yazdıkça otomatik yedek alınır veya üstten "Şimdi Kaydet" diyebilirsin.</div>';
    return;
  }
  for (const v of versions) {
    const card = document.createElement('div');
    card.className = 'history-card';
    const dt = new Date(v.timestamp).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' });
    card.innerHTML = `
      <div class="history-card-top">
        <span>${escapeHtml(v.reason)}</span>
        <span class="history-card-meta">${v.wordCount} kelime</span>
      </div>
      <div class="history-card-meta">${escapeHtml(dt)}</div>
      <div class="history-card-preview">${escapeHtml(v.preview || '(Boş)')}</div>
      <div class="history-card-actions">
        <button class="btn btn-secondary" style="padding:4px 9px; font-size:11.5px;">Bu Sürüme Dön</button>
      </div>
    `;
    card.querySelector('button').addEventListener('click', async () => {
      const ok = await openConfirmDialog({
        title: 'Sürümü Geri Yükle',
        message: 'Bu sürüme dönülsün mü? Mevcut hâlin de otomatik yedeklenecek.',
        confirmText: 'Geri Yükle',
      });
      if (!ok) return;
      const res = await api('/api/history/restore', {
        method: 'POST',
        body: JSON.stringify({ path: state.activeDoc.path, id: v.id }),
      });
      showDoc(res.doc);
      await renderHistoryList();
      showToast('Sürüm geri yüklendi');
    });
    els.historyList.appendChild(card);
  }
}

async function openTrashModal() {
  const data = await api('/api/trash');
  const items = data.items || [];
  els.trashList.innerHTML = '';
  if (!items.length) {
    els.trashList.innerHTML = '<div style="padding:22px; text-align:center; color:var(--text-muted);">Çöp kutusu boş.</div>';
  } else {
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'history-card';
      const dt = new Date(item.deletedAt).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' });
      row.innerHTML = `
        <div class="history-card-top">
          <span>${escapeHtml(item.originalPath)}</span>
          <span class="history-card-meta">${item.type === 'folder' ? 'Klasör' : 'Yazı'}</span>
        </div>
        <div class="history-card-meta">Silinme: ${escapeHtml(dt)}</div>
        <div class="history-card-actions">
          <button class="btn btn-secondary" data-act="restore" style="padding:4px 9px; font-size:11.5px;">Geri Yükle</button>
          <button class="btn btn-danger" data-act="purge" style="padding:4px 9px; font-size:11.5px;">Kalıcı Sil</button>
        </div>
      `;
      row.querySelector('[data-act="restore"]').addEventListener('click', async () => {
        await api('/api/trash/restore', { method: 'POST', body: JSON.stringify({ id: item.id }) });
        await refreshTree();
        await openTrashModal();
        showToast('Öğe geri yüklendi');
      });
      row.querySelector('[data-act="purge"]').addEventListener('click', async () => {
        const ok = await openConfirmDialog({
          title: 'Kalıcı Sil',
          message: 'Bu öğe kalıcı olarak silinecek. Emin misin?',
          confirmText: 'Kalıcı Sil',
          danger: true,
        });
        if (!ok) return;
        await api(`/api/trash/purge?id=${encodeURIComponent(item.id)}`, { method: 'DELETE' });
        await refreshTree();
        await openTrashModal();
      });
      els.trashList.appendChild(row);
    }
  }
  openModal(els.trashModal);
}

function syncShortcutHints() {
  const s = state.shortcuts;
  const kbd = els.btnQuickSearch?.querySelector('kbd');
  if (kbd) kbd.textContent = s.quickSearch || '—';
  if (els.btnQuickCapture) els.btnQuickCapture.title = `Aklına geleni hemen yakala (${s.quickCapture || '—'})`;
  if (els.btnTodayJournal) els.btnTodayJournal.title = `Bugünün günlüğü (${s.todayJournal || '—'})`;
  if (els.btnZen) els.btnZen.title = `Odak (Zen) Modu (${s.zenMode || '—'})`;
  if (els.btnModeRead) els.btnModeRead.title = `Ayarlanabilir okuma modu (${s.toggleReadMode || '—'})`;
  const fmtLabels = {
    bold: 'Kalın',
    italic: 'İtalik',
    boldItalic: 'Kalın İtalik',
    light: 'İnce',
    underline: 'Altı çizili',
    highlight: 'Altın Kehribar vurgu',
  };
  document.querySelectorAll('[data-fmt]').forEach((btn) => {
    const k = btn.dataset.fmt;
    if (fmtLabels[k]) {
      btn.title = s[k] ? `${fmtLabels[k]} (${s[k]})` : fmtLabels[k];
    }
  });
}

function setSettingsTab(tab) {
  const valid = ['general', 'shortcuts', 'folders'].includes(tab) ? tab : 'general';
  state.recordingShortcutId = '';
  const map = [
    ['general', els.tabSettingsGeneral, els.settingsGeneralPane],
    ['shortcuts', els.tabSettingsShortcuts, els.settingsShortcutsPane],
    ['folders', els.tabSettingsFolders, els.settingsFoldersPane],
  ];
  for (const [key, tabBtn, pane] of map) {
    const active = valid === key;
    if (tabBtn) {
      tabBtn.classList.toggle('active', active);
      tabBtn.setAttribute('aria-selected', String(active));
    }
    if (pane) pane.hidden = !active;
  }
  if (valid === 'shortcuts') renderShortcutsSettings();
  else if (valid === 'folders') renderFoldersSettings();
}

function collectFolderMetaList() {
  const out = [];
  function walk(nodes, depth) {
    for (const n of nodes || []) {
      if (n.type !== 'folder') continue;
      out.push({
        path: n.path,
        name: n.name,
        depth,
        isSystem: Boolean(n.isSystem),
        noteCount: n.noteCount || 0,
      });
      if (n.children?.length) walk(n.children, depth + 1);
    }
  }
  walk(state.tree, 0);
  return out;
}

function renderFoldersSettings() {
  if (!els.settingsFoldersList) return;
  els.settingsFoldersList.innerHTML = '';
  const list = collectFolderMetaList();
  for (const f of list) {
    const row = document.createElement('div');
    row.className = 'settings-manage-row';
    row.innerHTML = `
      <div class="settings-manage-info">
        <div class="settings-manage-title">
          <strong>${escapeHtml(f.path)}</strong>
          ${f.isSystem ? '<span class="folder-sys-badge">Sistem</span>' : ''}
        </div>
        <small>${f.noteCount} not içeriyor</small>
      </div>
      <div class="settings-manage-actions">
        <button type="button" class="btn btn-secondary" data-fld-act="trash" style="padding:4px 9px; font-size:11.5px;">Çöpe Taşı</button>
        <button type="button" class="btn btn-danger" data-fld-act="purge" style="padding:4px 9px; font-size:11.5px;">Kalıcı Sil</button>
      </div>
    `;
    row.querySelector('[data-fld-act="trash"]')?.addEventListener('click', async () => {
      await trashFolder(f.path, { force: true, permanent: false });
      renderFoldersSettings();
    });
    row.querySelector('[data-fld-act="purge"]')?.addEventListener('click', async () => {
      await trashFolder(f.path, { force: true, permanent: true });
      renderFoldersSettings();
    });
    els.settingsFoldersList.appendChild(row);
  }

  for (const sysName of state.deletedSystemFolders || []) {
    const row = document.createElement('div');
    row.className = 'settings-manage-row is-deleted';
    row.innerHTML = `
      <div class="settings-manage-info">
        <div class="settings-manage-title">
          <strong>${escapeHtml(sysName)}</strong>
          <span class="folder-sys-badge">Silinmiş Sistem</span>
        </div>
        <small>İstersen yeniden oluşturabilirsin.</small>
      </div>
      <div class="settings-manage-actions">
        <button type="button" class="btn btn-accent" data-fld-act="restore-sys" style="padding:4px 10px; font-size:11.5px;">Geri Oluştur</button>
      </div>
    `;
    row.querySelector('[data-fld-act="restore-sys"]')?.addEventListener('click', async () => {
      try {
        const res = await api('/api/folders', {
          method: 'POST',
          body: JSON.stringify({ parent: '', name: sysName }),
        });
        if (Array.isArray(res?.deletedSystemFolders)) {
          state.deletedSystemFolders = res.deletedSystemFolders;
        } else {
          state.deletedSystemFolders = (state.deletedSystemFolders || []).filter((x) => x !== sysName);
        }
        await refreshTree();
        renderFoldersSettings();
        showToast(`"${sysName}" yeniden oluşturuldu`);
      } catch (err) {
        showToast(`Oluşturulamadı: ${err.message}`);
      }
    });
    els.settingsFoldersList.appendChild(row);
  }

  if (!list.length && !(state.deletedSystemFolders || []).length) {
    els.settingsFoldersList.innerHTML = '<div style="padding:18px; text-align:center; color:var(--text-muted);">Hiç klasör yok.</div>';
  }
}

function renderShortcutsSettings() {
  if (!els.shortcutsList) return;
  const resolved = resolveShortcuts(state.draftShortcuts);
  els.shortcutsList.innerHTML = '';

  let lastGroup = '';
  for (const def of SHORTCUT_DEFS) {
    if (def.group !== lastGroup) {
      lastGroup = def.group;
      const gTitle = document.createElement('div');
      gTitle.className = 'shortcut-group-title';
      gTitle.textContent = def.group;
      els.shortcutsList.appendChild(gTitle);
    }

    const curVal = resolved[def.id] || '';
    const isModified = curVal !== def.defaultCombo;
    const isRecording = state.recordingShortcutId === def.id;

    const row = document.createElement('div');
    row.className = 'shortcut-row';
    row.innerHTML = `
      <span class="shortcut-label">${escapeHtml(def.label)}</span>
      <span class="shortcut-controls">
        <button type="button" class="shortcut-key-btn${isRecording ? ' recording' : ''}" data-shortcut-id="${escapeHtml(def.id)}">
          ${isRecording ? 'Tuşlara bas...' : escapeHtml(curVal || 'Atanmadı')}
        </button>
        <button type="button" class="shortcut-reset-btn" data-reset-id="${escapeHtml(def.id)}" title="Varsayılana döndür (${escapeHtml(def.defaultCombo)})" ${isModified ? '' : 'disabled'}>↺</button>
      </span>
    `;

    row.querySelector('.shortcut-key-btn').addEventListener('click', () => {
      state.recordingShortcutId = state.recordingShortcutId === def.id ? '' : def.id;
      renderShortcutsSettings();
    });
    row.querySelector('.shortcut-reset-btn').addEventListener('click', () => {
      delete state.draftShortcuts[def.id];
      if (state.recordingShortcutId === def.id) state.recordingShortcutId = '';
      renderShortcutsSettings();
    });

    els.shortcutsList.appendChild(row);
  }
}

function openSettingsModal() {
  els.cfgVaultRoot.value = state.config.vaultRoot;
  els.cfgDailyGoal.value = String(state.config.dailyWordGoal);
  els.cfgDefaultFont.value = state.config.defaultFont;
  els.cfgReadingWidth.value = state.config.readingWidth || 'medium';
  state.draftShortcuts = { ...(state.config.shortcuts || {}) };
  state.recordingShortcutId = '';
  setSettingsTab('general');
  openModal(els.settingsModal);
}

function openLinkedNoteModal({ fromWiki = false, initialTitle = '' } = {}) {
  if (!state.activeDoc) {
    return showToast('İçinde yeni not açmak için önce bir yazı aç');
  }
  if (!fromWiki) {
    editor.saveSelection();
  }
  populateFolderSelects();
  const curFolder = state.activeDoc.folder || '';
  const defaultFolder = curFolder && !curFolder.startsWith('Günlükler')
    ? curFolder
    : getDefaultWritingFolder();
  if (els.linkedNoteFolder) els.linkedNoteFolder.value = defaultFolder;
  els.linkedNoteTitle.value = initialTitle || '';
  els.linkedNoteHideTitle.checked = false;
  openModal(els.linkedNoteModal);
  els.linkedNoteTitle.focus();
  if (initialTitle) els.linkedNoteTitle.select();
}

function closeLinkedNoteModal() {
  editor.clearWikiTrigger();
  closeModal(els.linkedNoteModal);
  if (state.activeDoc && !els.appShell.classList.contains('read-mode')) {
    editor.focus();
  }
}

async function submitLinkedNote({ openAfter = false } = {}) {
  if (!state.activeDoc) return;
  const title = els.linkedNoteTitle.value.trim();
  if (!title) {
    els.linkedNoteTitle.focus();
    return showToast('Lütfen yeni not için bir başlık yaz');
  }
  const folder = els.linkedNoteFolder.value || 'Yazılar';
  const hideTitle = els.linkedNoteHideTitle.checked;
  try {
    const created = await api('/api/doc', {
      method: 'POST',
      body: JSON.stringify({ folder, title, hideTitle }),
    });
    closeModal(els.linkedNoteModal);
    editor.insertWikiLink(created.path, created.meta.title);
    await flushSave();
    await refreshTree();
    if (openAfter) {
      showDoc(created);
      showToast(`"${created.meta.title}" oluşturuldu ve bağlandı`);
      if (hideTitle) editor.focus();
    } else {
      showToast(`"${created.meta.title}" bağlandı`);
    }
  } catch (err) {
    showToast(`Oluşturulamadı: ${err.message}`);
  }
}

async function handleWikiLinkClick(target) {
  const norm = String(target || '').trim().replace(/\.md$/i, '').toLocaleLowerCase('tr');
  if (!norm) return;
  const hit = (state.allDocs || []).find((d) => {
    const p = d.path.toLocaleLowerCase('tr');
    const pNoExt = p.replace(/\.md$/i, '');
    const base = pNoExt.split('/').pop();
    return p === norm || pNoExt === norm || base === norm || d.title.toLocaleLowerCase('tr') === norm;
  });
  if (hit) {
    await openDoc(hit.path);
    return;
  }
  const ok = await openConfirmDialog({
    title: 'Yeni Not Oluştur',
    message: `"${target}" adlı bir not henüz yok. Gelen Kutusu'nda yeni bir not oluşturulsun mu?`,
    confirmText: 'Oluştur',
  });
  if (ok) {
    const created = await api('/api/doc', {
      method: 'POST',
      body: JSON.stringify({ folder: 'Gelen Kutusu', title: target, hideTitle: false }),
    });
    await refreshTree();
    showDoc(created);
  }
}

async function refreshBacklinks(docPath) {
  if (!els.dockBacklinks || !docPath) return;
  try {
    const data = await api(`/api/backlinks?path=${encodeURIComponent(docPath)}`);
    const list = data.backlinks || [];
    state.backlinks = list;
    if (!list.length) {
      els.dockBacklinks.hidden = true;
      els.backlinksList.hidden = true;
      return;
    }
    els.dockBacklinks.hidden = false;
    els.backlinksCountText.textContent = `Bağlantılar (${list.length})`;
    els.backlinksList.innerHTML = '';
    for (const item of list) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'backlink-item';
      btn.innerHTML = `<strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.snippet || item.folder)}</small>`;
      btn.addEventListener('click', () => {
        els.backlinksList.hidden = true;
        openDoc(item.path);
      });
      els.backlinksList.appendChild(btn);
    }
  } catch {
    els.dockBacklinks.hidden = true;
  }
}

function openCaptureModal() {
  els.captureText.value = '';
  els.captureTags.value = '';
  openModal(els.captureModal);
  els.captureText.focus();
}

async function submitCapture() {
  const text = els.captureText.value.trim();
  if (!text) {
    els.captureText.focus();
    return showToast('Yakalamak için kısa bir not yaz');
  }
  const tags = els.captureTags.value
    .split(',')
    .map((t) => t.trim().replace(/^#/, ''))
    .filter(Boolean);
  try {
    await api('/api/doc', {
      method: 'POST',
      body: JSON.stringify({
        folder: 'Gelen Kutusu',
        templateId: 'serbest',
        hideTitle: true,
        title: 'Hızlı Not',
        tags,
        body: text + '\n',
      }),
    });
    closeModal(els.captureModal);
    state.expandedFolders.add('Gelen Kutusu');
    await refreshTree();
    showToast('Gelen Kutusu\'na kaydedildi');
  } catch (err) {
    showToast(`Kaydedilemedi: ${err.message}`);
  }
}

async function openInbox() {
  state.expandedFolders.add('Gelen Kutusu');
  notebooks.persistExpanded();
  notebooks.renderAll();
  const inboxDocs = (state.allDocs || []).filter((d) => d.folder === 'Gelen Kutusu' || d.folder.startsWith('Gelen Kutusu/'));
  if (inboxDocs.length > 0) {
    await openDoc(inboxDocs[0].path);
    showToast(`Gelen Kutusu'nda ${inboxDocs.length} not var`);
  } else {
    showToast('Gelen Kutusu boş — Ctrl+Shift+N ile hızlıca not yakalayabilirsin');
  }
}

function triggerDownload(url) {
  const a = document.createElement('a');
  a.href = url;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function printActiveDoc() {
  if (!state.activeDoc) return showToast('Yazdırmak için önce bir yazı aç');
  if (window.desktopApi?.print) {
    window.desktopApi.print().catch((err) => showToast(`Yazdırma hatası: ${err.message}`));
    return;
  }
  window.print();
}

/* --- Olay Dinleyicileri --- */
function bindUI() {
  els.btnThemeToggle.addEventListener('click', async () => {
    const next = state.config.theme === 'dark' ? 'light' : 'dark';
    state.config.theme = next;
    applyTheme(next);
    await api('/api/config', { method: 'PUT', body: JSON.stringify({ theme: next }) });
  });

  els.btnSettings.addEventListener('click', openSettingsModal);
  if (window.desktopApi?.pickVaultFolder && els.btnBrowseVaultRoot) {
    els.btnBrowseVaultRoot.hidden = false;
    els.btnBrowseVaultRoot.addEventListener('click', async () => {
      try {
        const res = await window.desktopApi.pickVaultFolder(els.cfgVaultRoot.value.trim());
        if (res && !res.canceled && res.path) {
          els.cfgVaultRoot.value = res.path;
        }
      } catch (err) {
        showToast(`Klasör seçilemedi: ${err.message}`);
      }
    });
  }
  if (els.inputPromptModal) {
    els.btnInputPromptCancel.addEventListener('click', () => settleInputPrompt(null));
    els.btnInputPromptClose.addEventListener('click', () => settleInputPrompt(null));
    els.btnInputPromptOk.addEventListener('click', () => settleInputPrompt(els.inputPromptField.value));
    els.inputPromptField.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        settleInputPrompt(els.inputPromptField.value);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        settleInputPrompt(null);
      }
    });
    els.inputPromptModal.addEventListener('click', (e) => {
      if (e.target === els.inputPromptModal) settleInputPrompt(null);
    });
  }
  if (els.confirmModal) {
    els.btnConfirmClose.addEventListener('click', () => settleConfirmDialog(false));
    els.btnConfirmCancel.addEventListener('click', () => settleConfirmDialog(false));
    els.btnConfirmOk.addEventListener('click', () => settleConfirmDialog(true));
    els.confirmModal.addEventListener('click', (e) => {
      if (e.target === els.confirmModal) settleConfirmDialog(false);
    });
  }
  els.tabSettingsGeneral.addEventListener('click', () => setSettingsTab('general'));
  els.tabSettingsShortcuts.addEventListener('click', () => setSettingsTab('shortcuts'));
  els.tabSettingsFolders?.addEventListener('click', () => setSettingsTab('folders'));
  els.btnResetAllShortcuts.addEventListener('click', () => {
    state.draftShortcuts = {};
    state.recordingShortcutId = '';
    renderShortcutsSettings();
    showToast('Kısayollar varsayılana döndürüldü (kaydetmeyi unutma)');
  });
  els.btnSaveSettings.addEventListener('click', async () => {
    try {
      const updated = await api('/api/config', {
        method: 'PUT',
        body: JSON.stringify({
          vaultRoot: els.cfgVaultRoot.value.trim(),
          dailyWordGoal: Number(els.cfgDailyGoal.value) || 500,
          defaultFont: els.cfgDefaultFont.value,
          readingWidth: els.cfgReadingWidth.value,
          shortcuts: state.draftShortcuts,
        }),
      });
      state.config = updated.config;
      state.shortcuts = resolveShortcuts(state.config.shortcuts);
      state.recordingShortcutId = '';
      syncShortcutHints();
      applyReadingWidth(state.config.readingWidth);
      closeModal(els.settingsModal);
      await refreshTree();
      showToast('Ayarlar ve kısayollar kaydedildi');
    } catch (err) {
      showToast(`Hata: ${err.message}`);
    }
  });

  els.btnTodayJournal.addEventListener('click', () => openJournalDate(state.today));
  els.btnQuickCapture.addEventListener('click', openCaptureModal);
  els.btnOpenInbox.addEventListener('click', openInbox);
  els.btnSaveCapture.addEventListener('click', submitCapture);
  els.btnCancelLinkedNote.addEventListener('click', closeLinkedNoteModal);
  els.btnCreateLinkStay.addEventListener('click', () => submitLinkedNote({ openAfter: false }));
  els.btnCreateLinkOpen.addEventListener('click', () => submitLinkedNote({ openAfter: true }));
  els.linkedNoteTitle.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      submitLinkedNote({ openAfter: true });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      submitLinkedNote({ openAfter: false });
    }
  });
  els.linkedNoteModal.querySelector('[data-close-modal="linkedNoteModal"]')?.addEventListener('click', () => {
    editor.clearWikiTrigger();
  });
  els.linkedNoteModal.addEventListener('click', (e) => {
    if (e.target === els.linkedNoteModal) editor.clearWikiTrigger();
  });
  els.captureText.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      submitCapture();
    }
  });
  els.btnBacklinksToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    els.backlinksList.hidden = !els.backlinksList.hidden;
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.backlinks-wrap') && els.backlinksList) {
      if ((state.config?.metaDockLayout || 'horizontal') === 'horizontal') {
        els.backlinksList.hidden = true;
      }
    }
  });
  els.emptyTodayBtn.addEventListener('click', () => openJournalDate(state.today));
  els.emptyNewBtn.addEventListener('click', () => openTemplateModal({ type: 'writing', folder: getDefaultWritingFolder() }));
  els.btnNewDoc.addEventListener('click', () => openTemplateModal());
  els.btnTemplates.addEventListener('click', () => openTemplateModal());
  els.btnNewFolder.addEventListener('click', () => openFolderModal(''));
  els.btnQuickSearch.addEventListener('click', openSearchModal);
  els.btnTrash.addEventListener('click', openTrashModal);

  // Birleşik Yeni Not modal olayları
  els.btnNewTypeJournal.addEventListener('click', () => setNewNoteType('journal'));
  els.btnNewTypeWriting.addEventListener('click', () => setNewNoteType('writing'));
  els.newJournalDate.addEventListener('change', updateJournalModalPreview);
  els.newJournalSuffix.addEventListener('input', updateJournalModalPreview);
  els.chkAllowMultipleJournal.addEventListener('change', updateJournalModalPreview);
  els.btnOpenExistingJournal.addEventListener('click', () => {
    const dateStr = els.newJournalDate.value || state.today;
    closeModal(els.templateModal);
    openJournalDate(dateStr);
  });
  els.btnQuickNewFolderInModal.addEventListener('click', () => {
    openFolderModal(els.newDocFolder.value || '', { returnToTemplate: true });
  });
  els.btnQuickNewFolderInTplModal?.addEventListener('click', () => {
    const preset = els.tplFolder?.value && els.tplFolder.value !== '/' ? els.tplFolder.value : '';
    openFolderModal(preset, { returnToCustomTemplate: true });
  });
  els.tplCategory?.addEventListener('change', syncTplFolderFieldVisibility);
  els.btnOpenNewTemplate.addEventListener('click', () => openCustomTemplateModal(null));
  els.btnSaveCustomTemplate.addEventListener('click', async () => {
    const name = els.tplName.value.trim();
    if (!name) {
      els.tplName.focus();
      return showToast('Lütfen bir şablon adı yaz');
    }
    const payload = {
      name,
      category: els.tplCategory.value,
      description: els.tplDesc.value.trim(),
      folder: els.tplCategory.value === 'Günlük' ? '' : (els.tplFolder?.value || ''),
      tags: els.tplTags.value.trim(),
      mood: els.tplMood.value,
      hideTitle: els.tplHideTitle.checked,
      content: els.tplContent.value,
    };
    try {
      const res = state.editingTemplateId
        ? await api('/api/templates', { method: 'PUT', body: JSON.stringify({ id: state.editingTemplateId, ...payload }) })
        : await api('/api/templates', { method: 'POST', body: JSON.stringify(payload) });
      state.templates = res.templates || state.templates;
      closeModal(els.customTemplateModal);
      if (!els.templateModal.hidden) {
        setNewNoteType(payload.category === 'Günlük' ? 'journal' : 'writing');
      }
      showToast(state.editingTemplateId ? 'Şablon güncellendi' : `"${name}" şablonu eklendi`);
      state.editingTemplateId = '';
    } catch (err) {
      showToast(`Şablon kaydedilemedi: ${err.message}`);
    }
  });

  // Yeni Klasör / Not Defteri modal olayları
  els.btnFolderTypeNotebook.addEventListener('click', () => setFolderModalType('notebook'));
  els.btnFolderTypeJournal.addEventListener('click', () => setFolderModalType('journal'));
  els.newFolderName.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      els.btnConfirmNewFolder.click();
    }
  });
  els.btnConfirmNewFolder.addEventListener('click', async () => {
    if (state.newFolderType === 'journal') {
      closeModal(els.folderModal);
      closeModal(els.templateModal);
      await openJournalDate(state.today);
      return;
    }
    const name = els.newFolderName.value.trim();
    if (!name) {
      els.newFolderName.focus();
      return showToast('Lütfen bir klasör adı yaz');
    }
    const parent = els.newFolderParent.value || '';
    try {
      const created = await api('/api/folders', {
        method: 'POST',
        body: JSON.stringify({ parent, name }),
      });
      if (parent) state.expandedFolders.add(parent);
      state.expandedFolders.add(created.path);
      notebooks.persistExpanded();
      closeModal(els.folderModal);
      await refreshTree();
      if (state.returnToTemplateAfterFolder) {
        state.returnToTemplateAfterFolder = false;
        state.newDocParentFolder = created.path;
        populateFolderSelects();
        els.newDocFolder.value = created.path;
      }
      if (state.returnToCustomTemplateAfterFolder) {
        state.returnToCustomTemplateAfterFolder = false;
        populateFolderSelects();
        if (els.tplFolder) els.tplFolder.value = created.path;
      }
      showToast(`"${created.name}" klasörü oluşturuldu`);
    } catch (err) {
      showToast(`Klasör açılamadı: ${err.message}`);
    }
  });

  els.btnPurgeAllTrash.addEventListener('click', async () => {
    const ok = await openConfirmDialog({
      title: 'Çöp Kutusunu Boşalt',
      message: 'Çöp kutusundaki tüm öğeler kalıcı olarak silinecek.',
      confirmText: 'Tümünü Sil',
      danger: true,
    });
    if (!ok) return;
    await api('/api/trash/purge', { method: 'DELETE' });
    await refreshTree();
    await openTrashModal();
    showToast('Çöp kutusu boşaltıldı');
  });

  els.btnToggleSidebar.addEventListener('click', () => {
    els.appShell.classList.toggle('sidebar-collapsed');
    requestAnimationFrame(() => syncPaperZoomStage());
  });

  // Biçimlendirme butonları (mousedown preventDefault: seçimi kaybetme!)
  document.querySelectorAll('[data-fmt]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => {
      if (!state.activeDoc) return;
      const fmt = btn.dataset.fmt;
      if (fmt === 'bold') editor.toggleBold();
      else if (fmt === 'italic') editor.toggleItalic();
      else if (fmt === 'boldItalic') editor.toggleBoldItalic();
      else if (fmt === 'light') editor.toggleLight();
      else if (fmt === 'underline') editor.toggleUnderline();
      else if (fmt === 'strike') editor.toggleStrike();
      else if (fmt === 'highlight') editor.toggleHighlight();
    });
  });

  // Hizalama (paragraf / tüm sayfa)
  els.btnAlignPageScope?.addEventListener('click', () => {
    state.alignPageScope = !state.alignPageScope;
    els.btnAlignPageScope.classList.toggle('active', state.alignPageScope);
    if (state.alignPageScope) {
      applyPageTextAlign(state.activeDoc?.meta?.textAlign || 'left');
      showToast('Hizalama: tüm sayfaya uygulanacak');
    } else {
      showToast('Hizalama: aktif paragrafa uygulanacak');
    }
  });
  document.querySelectorAll('[data-align]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => {
      if (!state.activeDoc) return;
      const align = btn.dataset.align || 'left';
      if (state.alignPageScope) {
        state.activeDoc.meta.textAlign = align === 'left' ? '' : align;
        applyPageTextAlign(align);
        scheduleSave();
        return;
      }
      if (document.activeElement === els.docTitleInput) {
        els.docTitleInput.style.textAlign = align === 'left' ? '' : align;
        return;
      }
      editor.setAlignment(align);
    });
  });

  // Başlık kutusunu kaldırma & belge içine sürükleyip H1 olarak taşıma
  els.btnRemoveTitleBox?.addEventListener('click', () => {
    if (!state.activeDoc) return;
    state.activeDoc.meta.hideTitle = true;
    applyTitleVisibility(true);
    scheduleSave();
    editor.focus();
    showToast('Başlık kutusu kaldırıldı (H düğmesiyle geri getirebilirsin)');
  });
  els.docTitleInput.addEventListener('keydown', (e) => {
    if (e.key === 'Backspace' && els.docTitleInput.value === '' && state.activeDoc) {
      e.preventDefault();
      state.activeDoc.meta.hideTitle = true;
      applyTitleVisibility(true);
      scheduleSave();
      editor.focus();
      showToast('Başlık kutusu kaldırıldı');
    }
  });
  els.btnDragTitleToBody?.addEventListener('dragstart', (e) => {
    const text = (els.docTitleInput.value || '').trim();
    if (!text) {
      e.preventDefault();
      return;
    }
    if (e.dataTransfer) {
      e.dataTransfer.setData('application/x-kalem-title-block', text);
      e.dataTransfer.setData('text/plain', text);
      e.dataTransfer.effectAllowed = 'move';
    }
  });

  // Blok ve liste ekleme
  els.blockSelect.addEventListener('change', () => {
    if (!state.activeDoc) return;
    editor.setBlockTag(els.blockSelect.value);
  });
  document.querySelectorAll('[data-insert]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => {
      if (!state.activeDoc) return;
      const kind = btn.dataset.insert;
      if (kind === 'ul') editor.insertList('ul');
      else if (kind === 'task') editor.insertList('task');
      else if (kind === 'hr') editor.insertDivider();
    });
  });

  els.btnRefreshSystemFonts?.addEventListener('click', async () => {
    const fonts = await loadSystemFonts({ refresh: true });
    showToast(`${fonts.length} sistem fontu yenilendi`);
  });

  // Font seçimi (hibrit: seçim varsa seçili metne, yoksa tüm belgeye)
  els.fontSelect.addEventListener('mousedown', () => editor.saveSelection());
  els.fontSelect.addEventListener('change', () => {
    if (!state.activeDoc) return;
    const chosen = els.fontSelect.value;
    const appliedToSelection = editor.applyFontToSelection(chosen);
    if (!appliedToSelection) {
      state.activeDoc.meta.font = chosen;
      applyEditorTypography(chosen, state.activeDoc.meta.fontSize, state.activeDoc.meta.lineHeight);
      scheduleSave();
      showToast(`Belge fontu: ${chosen}`);
    } else {
      showToast(`Seçili metne "${chosen}" uygulandı`);
    }
  });

  const changeFontSize = (delta) => {
    if (!state.activeDoc) return;
    const next = Math.max(13, Math.min(32, (Number(state.activeDoc.meta.fontSize) || 18) + delta));
    state.activeDoc.meta.fontSize = next;
    applyEditorTypography(state.activeDoc.meta.font, next, state.activeDoc.meta.lineHeight);
    scheduleSave();
  };
  els.btnFontDec.addEventListener('click', () => changeFontSize(-1));
  els.btnFontInc.addEventListener('click', () => changeFontSize(1));

  // A4 Yaz ↔ Ham Markdown ↔ Okuma Modu
  els.btnModeWysiwyg.addEventListener('click', () => setAppMode('wysiwyg'));
  els.btnModeMarkdown.addEventListener('click', () => setAppMode('markdown'));
  els.btnModeRead.addEventListener('click', () => {
    if (!state.activeDoc) return showToast('Okumak için önce bir yazı aç');
    setAppMode('read');
  });
  els.btnExitReadMode.addEventListener('click', () => setAppMode('wysiwyg'));

  // Okuma Modu ayarları (kalıcı saklanır, yazım A4'ünü bozmaz)
  const saveReadCfg = (patch) => {
    Object.assign(state.config, patch);
    applyReadingSettings();
    api('/api/config', { method: 'PUT', body: JSON.stringify(patch) }).catch(() => {});
  };
  els.readWidthGroup.querySelectorAll('[data-read-width]').forEach((btn) => {
    btn.addEventListener('click', () => saveReadCfg({ readingWidth: btn.dataset.readWidth }));
  });
  els.btnReadSizeDec.addEventListener('click', () => {
    const next = Math.max(15, (Number(state.config.readFontSize) || 20) - 1);
    saveReadCfg({ readFontSize: next });
  });
  els.btnReadSizeInc.addEventListener('click', () => {
    const next = Math.min(28, (Number(state.config.readFontSize) || 20) + 1);
    saveReadCfg({ readFontSize: next });
  });
  els.readLineSelect.addEventListener('change', () => {
    saveReadCfg({ readLineHeight: Number(els.readLineSelect.value) || 1.85 });
  });
  els.readFontSelect.addEventListener('change', () => {
    saveReadCfg({ readFont: els.readFontSelect.value });
  });
  els.btnReadPrint.addEventListener('click', printActiveDoc);
  els.btnQuickPrint.addEventListener('click', printActiveDoc);
  els.btnToggleTitle.addEventListener('click', () => {
    if (!state.activeDoc) return;
    const nextHide = !Boolean(state.activeDoc.meta.hideTitle);
    state.activeDoc.meta.hideTitle = nextHide;
    applyTitleVisibility(nextHide);
    scheduleSave();
    requestAnimationFrame(updateA4Guides);
    showToast(nextHide ? 'Sayfa başlığı gizlendi' : 'Sayfa başlığı gösteriliyor');
  });
  window.addEventListener('resize', () => requestAnimationFrame(() => {
    syncPaperZoomStage();
    updateA4Guides();
  }));

  if (typeof ResizeObserver !== 'undefined' && els.paperCard) {
    const paperRo = new ResizeObserver(() => {
      syncPaperZoomStage();
      updateA4Guides();
    });
    paperRo.observe(els.paperCard);
  }

  // Office tarzı sayfa yakınlaştırma: Ctrl + Fare Tekerleği (yalnızca .paper ölçeklenir)
  let wheelZoomAccum = 0;
  window.addEventListener('wheel', (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    if (Math.abs(e.deltaY) >= 40) {
      wheelZoomAccum = 0;
      const step = e.deltaY < 0 ? PAGE_ZOOM_STEP : -PAGE_ZOOM_STEP;
      setPageZoom(state.pageZoom + step);
    } else {
      wheelZoomAccum += -e.deltaY;
      if (Math.abs(wheelZoomAccum) >= 18) {
        const step = wheelZoomAccum > 0 ? 5 : -5;
        wheelZoomAccum = 0;
        setPageZoom(state.pageZoom + step);
      }
    }
  }, { passive: false });

  els.btnZoomOut?.addEventListener('click', () => setPageZoom(state.pageZoom - PAGE_ZOOM_STEP));
  els.btnZoomIn?.addEventListener('click', () => setPageZoom(state.pageZoom + PAGE_ZOOM_STEP));
  els.btnZoomReset?.addEventListener('click', () => setPageZoom(100));

  // Daktilo & Odak Modu
  els.btnTypewriter.addEventListener('click', () => {
    const next = !editor.typewriterMode;
    editor.setTypewriterMode(next);
    els.btnTypewriter.classList.toggle('active', next);
    showToast(next ? 'Daktilo kaydırma açıldı' : 'Daktilo kaydırma kapatıldı');
  });
  const toggleZen = () => {
    const on = els.appShell.classList.toggle('zen-mode');
    els.btnZen.classList.toggle('active', on);
  };
  els.btnZen.addEventListener('click', toggleZen);
  els.btnZenExit.addEventListener('click', toggleZen);

  // Sürüm Geçmişi çekmecesi
  els.btnHistory.addEventListener('click', openHistoryDrawer);
  els.btnCloseHistory.addEventListener('click', () => {
    els.historyDrawer.hidden = true;
  });
  els.btnSaveSnapshot.addEventListener('click', async () => {
    await flushSave({ forceSnapshot: true, snapshotReason: 'Elle anlık görüntü' });
    await renderHistoryList();
  });

  // Dışa aktarım menüsü
  els.btnExportMenu.addEventListener('click', (e) => {
    e.stopPropagation();
    els.exportMenu.hidden = !els.exportMenu.hidden;
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.dropdown-wrap')) els.exportMenu.hidden = true;
  });
  els.exportMenu.querySelectorAll('[data-export]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      els.exportMenu.hidden = true;
      if (!state.activeDoc) return showToast('Dışa aktarmak için önce bir yazı aç');
      if (state.dirty) await flushSave();
      const kind = btn.dataset.export;
      const p = encodeURIComponent(state.activeDoc.path);
      const fp = encodeURIComponent(state.activeDoc.folder || '');
      if (kind === 'save-as-template') {
        openCustomTemplateModal({
          name: state.activeDoc.meta.title || 'Yeni Şablon',
          category: state.activeDoc.meta.isJournal ? 'Günlük' : 'Yazı',
          description: 'Mevcut yazıdan oluşturulan şablon.',
          folder: state.activeDoc.meta.isJournal ? '' : (state.activeDoc.folder || '/'),
          tags: state.activeDoc.meta.tags || [],
          mood: state.activeDoc.meta.mood || '',
          hideTitle: Boolean(state.activeDoc.meta.hideTitle),
          content: editor.getMarkdown(),
        });
        return;
      }
      if (window.desktopApi?.exportFile) {
        try {
          if (kind === 'doc-pdf') {
            const res = await window.desktopApi.exportPdf(state.activeDoc.meta.title || 'yazi');
            if (res && !res.canceled) showToast(`PDF kaydedildi: ${res.filename}`);
            return;
          }
          if (kind === 'doc-print') {
            printActiveDoc();
            return;
          }
          const targetPath = kind.startsWith('folder-') ? (state.activeDoc.folder || '') : state.activeDoc.path;
          const res = await window.desktopApi.exportFile(kind, { path: targetPath });
          if (res && !res.canceled) showToast(`Dışa aktarıldı: ${res.filename}`);
        } catch (err) {
          showToast(`Dışa aktarılamadı: ${err.message}`);
        }
        return;
      }
      if (kind === 'doc-md') triggerDownload(`/api/export/md?path=${p}`);
      else if (kind === 'doc-docx') triggerDownload(`/api/export/docx?path=${p}`);
      else if (kind === 'doc-pdf' || kind === 'doc-print') window.print();
      else if (kind === 'folder-docx') triggerDownload(`/api/export/folder?path=${fp}&format=docx`);
      else if (kind === 'folder-zip') triggerDownload(`/api/export/folder?path=${fp}&format=zip`);
    });
  });

  // Belge meta kontrolleri
  els.docTitleInput.addEventListener('input', scheduleSave);
  els.docMoodSelect.addEventListener('change', scheduleSave);
  els.docFolderSelect.addEventListener('change', () => {
    if (!state.activeDoc) return;
    moveDocumentToFolder(state.activeDoc.path, els.docFolderSelect.value);
  });
  els.tagInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      if (!state.activeDoc) return;
      const val = els.tagInput.value.trim().replace(/^#/, '').replace(/,$/, '');
      if (val && !state.activeDoc.meta.tags.includes(val)) {
        state.activeDoc.meta.tags.push(val);
        renderDocTags();
        scheduleSave();
      }
      els.tagInput.value = '';
    }
  });
  els.btnToggleDockLayout.addEventListener('click', () => {
    const next = (state.config.metaDockLayout || 'horizontal') === 'vertical' ? 'horizontal' : 'vertical';
    state.config.metaDockLayout = next;
    applyDockLayout(next);
    api('/api/config', { method: 'PUT', body: JSON.stringify({ metaDockLayout: next }) }).catch(() => {});
    showToast(next === 'vertical' ? 'Belge çubuğu dikey moda alındı' : 'Belge çubuğu yatay moda alındı');
  });

  // Arama inputu
  els.searchInput.addEventListener('input', () => {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(() => runSearch(els.searchInput.value), 120);
  });

  // Modal kapatma
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal($(btn.dataset.closeModal)));
  });
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    if (backdrop === els.inputPromptModal) return;
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal(backdrop);
    });
  });

  // Genel klavye kısayolları (özelleştirilebilir + kayıt modu)
  document.addEventListener('keydown', (e) => {
    // Ayarlar → Kısayollar sekmesinde yeni tuş kaydı
    if (state.recordingShortcutId && !els.settingsModal.hidden) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        state.recordingShortcutId = '';
        renderShortcutsSettings();
        return;
      }
      if (e.key === 'Backspace' || e.key === 'Delete') {
        state.draftShortcuts[state.recordingShortcutId] = '';
        state.recordingShortcutId = '';
        renderShortcutsSettings();
        return;
      }
      const combo = eventToCombo(e);
      if (!combo) return;

      const resolved = resolveShortcuts(state.draftShortcuts);
      const conflictDef = SHORTCUT_DEFS.find(
        (d) => d.id !== state.recordingShortcutId && resolved[d.id] && resolved[d.id].toLowerCase() === combo.toLowerCase()
      );
      if (conflictDef) {
        showToast(`"${combo}" şu an "${conflictDef.label}" ile çakışıyor`);
      }
      state.draftShortcuts[state.recordingShortcutId] = combo;
      state.recordingShortcutId = '';
      renderShortcutsSettings();
      return;
    }

    // Office tarzı sayfa yakınlaştırma kısayolları (Ctrl + + / - / 0) ve yazdırma (Ctrl+P)
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      if (!e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        printActiveDoc();
        return;
      }
      if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
        e.preventDefault();
        setPageZoom(state.pageZoom + PAGE_ZOOM_STEP);
        return;
      }
      if (e.key === '-' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        setPageZoom(state.pageZoom - PAGE_ZOOM_STEP);
        return;
      }
      if (!e.shiftKey && (e.key === '0' || e.code === 'Numpad0')) {
        e.preventDefault();
        setPageZoom(100);
        return;
      }
    }

    // Genel klavye kısayolları (özelleştirilebilir)
    const s = state.shortcuts;
    if (matchesShortcut(e, s.insertLinkedNote)) {
      e.preventDefault();
      if (!state.activeDoc) return showToast('İçinde yeni not açmak için önce bir yazı aç');
      if (els.appShell.classList.contains('read-mode')) setAppMode('wysiwyg');
      if (editor.mode !== 'wysiwyg') setAppMode('wysiwyg');
      const selText = editor.getSelectedText();
      openLinkedNoteModal({ fromWiki: false, initialTitle: selText });
    } else if (matchesShortcut(e, s.quickCapture)) {
      e.preventDefault();
      openCaptureModal();
    } else if (matchesShortcut(e, s.quickSearch)) {
      e.preventDefault();
      openSearchModal();
    } else if (matchesShortcut(e, s.todayJournal)) {
      e.preventDefault();
      openJournalDate(state.today);
    } else if (matchesShortcut(e, s.newNote)) {
      e.preventDefault();
      openTemplateModal();
    } else if (matchesShortcut(e, s.toggleReadMode)) {
      e.preventDefault();
      if (state.activeDoc) {
        setAppMode(els.appShell.classList.contains('read-mode') ? 'wysiwyg' : 'read');
      }
    } else if (matchesShortcut(e, s.save)) {
      e.preventDefault();
      flushSave({ forceSnapshot: false });
      showToast('Kaydedildi');
    } else if (matchesShortcut(e, s.zenMode)) {
      e.preventDefault();
      toggleZen();
    } else if (e.key === 'Escape') {
      if (els.confirmModal && !els.confirmModal.hidden) settleConfirmDialog(false);
      else if (notebooks.isContextMenuOpen()) notebooks.closeContextMenu();
      else if (els.moveItemModal && !els.moveItemModal.hidden) closeModal(els.moveItemModal);
      else if (els.inputPromptModal && !els.inputPromptModal.hidden) settleInputPrompt(null);
      else if (!els.linkedNoteModal.hidden) closeLinkedNoteModal();
      else if (!els.captureModal.hidden) closeModal(els.captureModal);
      else if (!els.customTemplateModal.hidden) closeModal(els.customTemplateModal);
      else if (!els.folderModal.hidden) closeModal(els.folderModal);
      else if (!els.searchModal.hidden) closeModal(els.searchModal);
      else if (!els.templateModal.hidden) closeModal(els.templateModal);
      else if (!els.trashModal.hidden) closeModal(els.trashModal);
      else if (!els.settingsModal.hidden) closeModal(els.settingsModal);
      else if (!els.historyDrawer.hidden) els.historyDrawer.hidden = true;
      else if (els.appShell.classList.contains('read-mode')) setAppMode('wysiwyg');
      else if (els.appShell.classList.contains('zen-mode')) toggleZen();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && state.dirty && state.activeDoc) {
      fireKeepaliveSave();
    }
  });

  window.addEventListener('beforeunload', () => {
    if (state.dirty && state.activeDoc) {
      fireKeepaliveSave();
    }
  });
}

async function init() {
  bindUI();
  enhanceAllSelects(document);
  notebooks.initEvents();
  if (window.desktopApi?.onFlushBeforeClose) {
    window.desktopApi.onFlushBeforeClose(async () => {
      try {
        if (state.dirty && state.activeDoc) {
          await flushSave();
        }
      } catch {
        // kapanışı engelleme
      } finally {
        window.desktopApi.notifyFlushed();
      }
    });
  }
  try {
    const boot = await api('/api/config');
    state.config = boot.config;
    state.fonts = boot.fonts || [];
    state.templates = boot.templates || [];
    state.deletedSystemFolders = boot.deletedSystemFolders || [];
    state.today = boot.today;

    applyTheme(state.config.theme);
    notebooks.applyPaneWidths();
    applyReadingWidth(state.config.readingWidth);
    const savedZoom = Number(localStorage.getItem(PAGE_ZOOM_KEY));
    setPageZoom(Number.isFinite(savedZoom) && savedZoom > 0 ? savedZoom : 100, { persist: false, preserveScroll: false });
    applyDockLayout(state.config.metaDockLayout || 'horizontal');
    state.shortcuts = resolveShortcuts(state.config.shortcuts);
    syncShortcutHints();
    populateFontSelects();
    loadSystemFonts();
    await refreshTree();

    const rawLastDoc = localStorage.getItem('kalem-defter:last-doc');
    if (rawLastDoc) {
      const normalizedLastDoc = rawLastDoc.replace(
        /^(Günlükler\/\d{4}\/)(?:0[1-9]|1[0-2])-([^/]+\/)/,
        '$1$2'
      );
      if (normalizedLastDoc !== rawLastDoc) {
        localStorage.setItem('kalem-defter:last-doc', normalizedLastDoc);
      }
      try {
        const doc = await api(`/api/doc?path=${encodeURIComponent(normalizedLastDoc)}`);
        showDoc(doc);
      } catch {
        // önceki dosya silinmiş olabilir
      }
    }
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }
    window.__kalemReady = true;
  } catch (err) {
    window.__kalemReady = false;
    showToast(`Başlatma hatası: ${err.message}`, 4000);
  }
}

init();
