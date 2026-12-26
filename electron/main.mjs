import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BrowserWindow,
  Menu,
  app,
  dialog,
  ipcMain,
  protocol,
  session,
  shell,
} from 'electron';
import { createBackend } from '../lib/backend.mjs';
import { sanitizeSegment } from '../lib/vault.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(APP_ROOT, 'public');
const IS_SMOKE_TEST = process.env.KALEM_SMOKE_TEST === '1';

const APP_ORIGIN = 'app://kalem-defter';
const DEFAULT_WINDOW = { width: 1360, height: 860 };

app.setName('kalem-defter');
if (typeof app.setDesktopName === 'function') {
  app.setDesktopName('kalem-defter.desktop');
}

// Özel portsuz protokol (standart + güvenli + fetch API destekli)
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

let backend = null;

function resolveConfigFile() {
  if (process.env.EDITOR_CONFIG_FILE) {
    return process.env.EDITOR_CONFIG_FILE;
  }
  const localDevConfig = path.join(APP_ROOT, '.editor-config.json');
  if (!app.isPackaged && fsSync.existsSync(localDevConfig)) {
    return localDevConfig;
  }
  return path.join(app.getPath('userData'), 'editor-config.json');
}

function initBackend() {
  backend = createBackend({
    configFile: resolveConfigFile(),
    defaultVaultRoot: path.join(app.getPath('documents'), 'Kalem-Defter'),
    publicDir: PUBLIC_DIR,
    nodeModulesDir: path.join(APP_ROOT, 'node_modules'),
  });
}

let mainWindow = null;
let allowWindowClose = false;
let flushInFlight = false;
let flushTimer = null;

function windowStatePath() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

async function loadWindowState() {
  try {
    const raw = await fs.readFile(windowStatePath(), 'utf8');
    const parsed = JSON.parse(raw);
    const width = Math.max(920, Number(parsed.width) || DEFAULT_WINDOW.width);
    const height = Math.max(620, Number(parsed.height) || DEFAULT_WINDOW.height);
    const state = { width, height, isMaximized: Boolean(parsed.isMaximized) };
    if (Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
      state.x = parsed.x;
      state.y = parsed.y;
    }
    return state;
  } catch {
    return { ...DEFAULT_WINDOW, isMaximized: false };
  }
}

async function saveWindowState(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const isMaximized = win.isMaximized();
    const bounds = isMaximized ? win.getNormalBounds() : win.getBounds();
    await fs.mkdir(app.getPath('userData'), { recursive: true });
    await fs.writeFile(
      windowStatePath(),
      JSON.stringify({ ...bounds, isMaximized }, null, 2),
      'utf8'
    );
  } catch {
    // sessizce yok say
  }
}

function getExportFilters(filename) {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.md') return [{ name: 'Markdown Dosyası', extensions: ['md'] }];
  if (ext === '.docx') return [{ name: 'Word Belgesi (A4)', extensions: ['docx'] }];
  if (ext === '.zip') return [{ name: 'ZIP Arşivi', extensions: ['zip'] }];
  if (ext === '.pdf') return [{ name: 'PDF Belgesi (A4)', extensions: ['pdf'] }];
  return [{ name: 'Tüm Dosyalar', extensions: ['*'] }];
}

function registerIpcHandlers() {
  ipcMain.handle('api:request', (_event, payload) => {
    return backend.handleApiRequest(payload || {});
  });

  ipcMain.handle('api:export', async (event, payload = {}) => {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    const { kind, path: targetPath = '' } = payload;

    let result;
    if (kind === 'doc-md') result = await backend.exportMarkdown(targetPath);
    else if (kind === 'doc-docx') result = await backend.exportDocx(targetPath);
    else if (kind === 'folder-docx') result = await backend.exportFolderDocxBuffer(targetPath);
    else if (kind === 'folder-zip') result = await backend.exportFolderZipBuffer(targetPath);
    else throw new Error('Geçersiz dışa aktarma türü');

    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Dışa Aktar',
      defaultPath: path.join(app.getPath('documents'), result.filename),
      filters: getExportFilters(result.filename),
    });
    if (canceled || !filePath) return { canceled: true };

    await fs.writeFile(filePath, result.buffer);
    return { canceled: false, filePath, filename: path.basename(filePath) };
  });

  ipcMain.handle('app:export-pdf', async (event, payload = {}) => {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    const baseName = sanitizeSegment(payload?.suggestedName || 'yazi');
    const defaultFilename = `${baseName}.pdf`;
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'PDF Olarak Kaydet (A4)',
      defaultPath: path.join(app.getPath('documents'), defaultFilename),
      filters: getExportFilters(defaultFilename),
    });
    if (canceled || !filePath) return { canceled: true };

    const pdfBuf = await win.webContents.printToPDF({
      preferCSSPageSize: true,
      printBackground: true,
      pageSize: 'A4',
    });
    await fs.writeFile(filePath, pdfBuf);
    return { canceled: false, filePath, filename: path.basename(filePath) };
  });

  ipcMain.handle('dialog:pick-vault-folder', async (event, payload = {}) => {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: 'Yazı Arşivi Klasörü Seç',
      defaultPath: payload?.defaultPath || undefined,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (canceled || !filePaths?.length) return { canceled: true, path: '' };
    return { canceled: false, path: filePaths[0] };
  });

  ipcMain.on('app:flush-done', () => {
    if (!flushInFlight) return;
    flushInFlight = false;
    clearTimeout(flushTimer);
    flushTimer = null;
    finishClose();
  });
}

async function finishClose() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  await saveWindowState(mainWindow);
  allowWindowClose = true;
  mainWindow.close();
}

function attachContextMenu(win) {
  win.webContents.on('context-menu', (_event, params) => {
    const template = [];

    if (params.misspelledWord && params.dictionarySuggestions?.length) {
      for (const suggestion of params.dictionarySuggestions.slice(0, 5)) {
        template.push({
          label: suggestion,
          click: () => win.webContents.replaceMisspelling(suggestion),
        });
      }
      template.push({ type: 'separator' });
    }

    if (params.isEditable) {
      template.push(
        { label: 'Geri Al', role: 'undo', enabled: params.editFlags.canUndo },
        { label: 'Yinele', role: 'redo', enabled: params.editFlags.canRedo },
        { type: 'separator' },
        { label: 'Kes', role: 'cut', enabled: params.editFlags.canCut },
        { label: 'Kopyala', role: 'copy', enabled: params.editFlags.canCopy },
        { label: 'Yapıştır', role: 'paste', enabled: params.editFlags.canPaste },
        { label: 'Düz Metin Olarak Yapıştır', role: 'pasteAndMatchStyle', enabled: params.editFlags.canPaste },
        { type: 'separator' },
        { label: 'Tümünü Seç', role: 'selectAll', enabled: params.editFlags.canSelectAll }
      );
    } else if (params.selectionText?.trim()) {
      template.push(
        { label: 'Kopyala', role: 'copy' },
        { type: 'separator' },
        { label: 'Tümünü Seç', role: 'selectAll' }
      );
    }

    if (template.length > 0) {
      Menu.buildFromTemplate(template).popup({ window: win });
    }
  });
}

async function runSmokeTest(win) {
  const pageErrors = [];
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 3) pageErrors.push(message);
  });
  win.webContents.on('render-process-gone', (_e, details) => {
    pageErrors.push(`render-process-gone: ${details.reason}`);
  });

  try {
    const waitReady = await win.webContents.executeJavaScript(`
      new Promise((resolve) => {
        const start = Date.now();
        const tick = () => {
          if (window.__kalemReady) return resolve(true);
          if (Date.now() - start > 12000) return resolve(false);
          setTimeout(tick, 50);
        };
        tick();
      })
    `);

    const report = await win.webContents.executeJavaScript(`
      (async () => {
        if (document.fonts && document.fonts.ready) {
          await document.fonts.ready;
        }
        const fontSelect = document.getElementById('fontSelect');
        const options = fontSelect ? Array.from(fontSelect.options).map((o) => o.value) : [];
        const loadedFonts = document.fonts
          ? Array.from(document.fonts).filter((f) => f.status === 'loaded').map((f) => f.family.replace(/["']/g, ''))
          : [];
        const bgApp = getComputedStyle(document.documentElement).getPropertyValue('--bg-app').trim();
        const configRes = await window.desktopApi.request('/api/config');
        const bundledFonts = Array.isArray(configRes?.data?.fonts) ? configRes.data.fonts : [];
        const sysFontsRes = await window.desktopApi.request('/api/system-fonts');
        const treeRes = await window.desktopApi.request('/api/tree');
        const joplinIds = [
          'folderTree',
          'contextMenu',
          'foldersSectionHeader',
          'moveItemModal',
          'sidebarResizer',
          'confirmModal',
          'customSelectPopup',
          'tabSettingsFolders',
          'btnAlignPageScope',
        ];
        const missingJoplinIds = joplinIds.filter((id) => !document.getElementById(id));
        const noteListRemoved = !document.getElementById('noteListPane');
        const calendarRemoved = !document.getElementById('miniCalendar');
        const blocksFeatureRemoved = !document.getElementById('slashMenu') && !document.getElementById('tabSettingsBlocks') && !document.getElementById('blockHandle');
        const templatesRemoved =
          !document.getElementById('btnTemplates') &&
          !document.getElementById('customTemplateModal') &&
          !document.getElementById('templateGrid') &&
          !document.querySelector('[data-export="save-as-template"]') &&
          Boolean(document.getElementById('newNoteModal')) &&
          Boolean(document.getElementById('btnCreateNewNote'));
        const printRemoved =
          !document.getElementById('btnQuickPrint') &&
          !document.getElementById('btnReadPrint') &&
          !document.querySelector('[data-export="doc-print"]') &&
          typeof window.desktopApi?.print === 'undefined';
        const captureAndInboxRemoved =
          !document.getElementById('btnQuickCapture') &&
          !document.getElementById('btnOpenInbox') &&
          !document.getElementById('inboxCountBadge') &&
          !document.getElementById('captureModal') &&
          !document.getElementById('inboxBadgeDock');
        let settingsFoldersHierarchyOk = false;
        const settingsBtn = document.getElementById('btnSettings');
        const settingsModal = document.getElementById('settingsModal');
        const tabFolders = document.getElementById('tabSettingsFolders');
        const foldersList = document.getElementById('settingsFoldersList');
        if (settingsBtn && settingsModal && tabFolders && foldersList) {
          tabFolders.click();
          settingsFoldersHierarchyOk = Boolean(foldersList.querySelector('.settings-folder-tree'));
          settingsModal.hidden = true;
        }

        // A4 Sayfalama Gerçek DOM Testi (kullanıcı dosyasına dokunmadan)
        let a4PaginationOk = false;
        let a4PaginationInfo = null;
        const paperCard = document.getElementById('paperCard');
        const emptyState = document.getElementById('emptyState');
        const docWorkspace = document.getElementById('docWorkspace');
        const editorSurface = document.getElementById('editorSurface');
        const a4PageGuides = document.getElementById('a4PageGuides');
        if (paperCard && emptyState && docWorkspace && editorSurface && a4PageGuides) {
          const prevEmptyHidden = emptyState.hidden;
          const prevWsHidden = docWorkspace.hidden;
          const prevHtml = editorSurface.innerHTML;
          const prevMinH = paperCard.style.minHeight;
          const prevGuides = a4PageGuides.innerHTML;
          const prevTitleHidden = document.getElementById('docTitleBlock')?.hidden;
          const waitRafs = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));

          emptyState.hidden = true;
          docWorkspace.hidden = false;
          const tb = document.getElementById('docTitleBlock');
          if (tb) tb.hidden = true;

          // 1) Çok uzun tek paragraf + ardından boş paragraf
          const longSentence = 'Güven çok aldatıcı bir kelimedir, insanı güvende hissettirir ama asla ne olduğunu tam olarak bilemezsin. ';
          const longP = document.createElement('p');
          longP.textContent = longSentence.repeat(48);
          const trailingP = document.createElement('p');
          trailingP.innerHTML = '<br>';
          editorSurface.innerHTML = '';
          editorSurface.append(longP, trailingP);
          window.dispatchEvent(new Event('resize'));
          await waitRafs();

          const pRect = paperCard.getBoundingClientRect();
          const zoom = paperCard.offsetWidth ? pRect.width / paperCard.offsetWidth : 1;
          const spacersAfterLong = editorSurface.querySelectorAll('.a4-page-spacer').length;
          const breaksAfterLong = a4PageGuides.querySelectorAll('.a4-page-break').length;
          const paperHAfterLong = paperCard.offsetHeight;

          // Hiçbir metin satırı sayfa arası bandına (break band) çakışmamalı
          let overlapCount = 0;
          const breakBands = [...a4PageGuides.querySelectorAll('.a4-page-break')].map((b) => {
            const top = parseFloat(b.style.top) || 0;
            const h = parseFloat(b.style.height) || 26;
            return { top, bottom: top + h };
          });
          const walker = document.createTreeWalker(editorSurface, NodeFilter.SHOW_TEXT);
          const rng = document.createRange();
          let tn;
          while ((tn = walker.nextNode())) {
            if (!tn.nodeValue || !tn.nodeValue.trim()) continue;
            rng.selectNodeContents(tn);
            for (const cr of rng.getClientRects()) {
              if (cr.height <= 0) continue;
              const rTop = (cr.top - pRect.top) / zoom;
              const rBot = (cr.bottom - pRect.top) / zoom;
              for (const bb of breakBands) {
                if (rBot > bb.top + 1 && rTop < bb.bottom - 1) overlapCount += 1;
              }
            }
          }
          const trailRect = trailingP.getBoundingClientRect();
          const trailTop = (trailRect.top - pRect.top) / zoom;
          const trailBot = (trailRect.bottom - pRect.top) / zoom;
          const trailOverlaps = breakBands.some((bb) => trailBot > bb.top + 1 && trailTop < bb.bottom - 1);

          // 2) Kısa metne geri küçültme → spacer ve sayfa kırılımı temizlenmeli
          editorSurface.innerHTML = '<p>Kısa tek sayfa metni.</p>';
          window.dispatchEvent(new Event('resize'));
          await waitRafs();
          const spacersAfterShort = editorSurface.querySelectorAll('.a4-page-spacer').length;
          const breaksAfterShort = a4PageGuides.querySelectorAll('.a4-page-break').length;

          // 3) Punto (font size) ve zoom değişimlerinde gerçek DOM & hizalama testi
          const fontSizeChecks = [];
          let fontSizePaginationOk = true;
          const prevFontSizeVar = document.documentElement.style.getPropertyValue('--editor-font-size');
          const prevPageZoomVar = document.documentElement.style.getPropertyValue('--page-zoom');
          const zoomStage = document.getElementById('paperZoomStage');
          const prevStageW = zoomStage?.style.width || '';
          const prevStageH = zoomStage?.style.height || '';
          const a4Mod = await import('/js/a4-pagination.js');
          const A4_H = a4Mod.A4_HEIGHT_PX;
          const GAP = a4Mod.PAGE_GAP_PX;
          const STEP = a4Mod.PAGE_STEP_PX;
          const TOP_M = a4Mod.PAGE_TOP_MARGIN_PX;

          const multiP1 = document.createElement('p');
          multiP1.textContent = longSentence.repeat(26);
          const multiP2 = document.createElement('p');
          multiP2.textContent = 'İkinci paragraf kontrol metni. ' + longSentence.repeat(4);
          const multiBq = document.createElement('blockquote');
          multiBq.textContent = 'Alıntı bloğu kontrolü: ' + longSentence.repeat(3);
          const multiTrail = document.createElement('p');
          multiTrail.innerHTML = '<br>';
          editorSurface.innerHTML = '';
          editorSurface.append(multiP1, multiP2, multiBq, multiTrail);

          const measureLayout = (label, fontSize, zoomPct) => {
            const pr = paperCard.getBoundingClientRect();
            const z = paperCard.offsetWidth ? pr.width / paperCard.offsetWidth : 1;
            const bands = [...a4PageGuides.querySelectorAll('.a4-page-break')].map((b) => {
              const top = parseFloat(b.style.top) || 0;
              const h = parseFloat(b.style.height) || GAP;
              return { top, bottom: top + h };
            });

            let overlaps = 0;
            const tw = document.createTreeWalker(editorSurface, NodeFilter.SHOW_TEXT);
            const rr = document.createRange();
            let node;
            while ((node = tw.nextNode())) {
              if (!node.nodeValue || !node.nodeValue.trim()) continue;
              rr.selectNodeContents(node);
              for (const cr of rr.getClientRects()) {
                if (cr.height <= 0) continue;
                const rTop = (cr.top - pr.top) / z;
                const rBot = (cr.bottom - pr.top) / z;
                for (const bb of bands) {
                  if (rBot > bb.top + 1 && rTop < bb.bottom - 1) overlaps += 1;
                }
              }
            }

            let maxSpacerDrift = 0;
            for (const sp of editorSurface.querySelectorAll('.a4-page-spacer')) {
              const sr = sp.getBoundingClientRect();
              const spTop = (sr.top - pr.top) / z;
              const spBot = (sr.bottom - pr.top) / z;
              const prevIdx = Math.floor(Math.max(0, spTop) / STEP);
              const expectedBot = (prevIdx + 1) * STEP + TOP_M;
              maxSpacerDrift = Math.max(maxSpacerDrift, Math.abs(spBot - expectedBot));
            }

            let maxPushDrift = 0;
            for (const el of editorSurface.querySelectorAll('[data-page-push]')) {
              const er = el.getBoundingClientRect();
              const elTop = (er.top - pr.top) / z;
              const pIdx = Math.floor(Math.max(0, elTop) / STEP);
              const expectedTop = pIdx * STEP + TOP_M;
              maxPushDrift = Math.max(maxPushDrift, Math.abs(elTop - expectedTop));
            }

            const expectedStageH = Math.ceil(paperCard.offsetHeight * (zoomPct / 100));
            const actualStageH = parseFloat(zoomStage?.style.height || '0') || 0;
            const stageHDrift = zoomStage ? Math.abs(actualStageH - expectedStageH) : 0;

            return {
              label,
              fontSize,
              zoomPct,
              breaks: bands.length,
              spacers: editorSurface.querySelectorAll('.a4-page-spacer').length,
              pushes: editorSurface.querySelectorAll('[data-page-push]').length,
              overlaps,
              maxSpacerDrift: Number(maxSpacerDrift.toFixed(2)),
              maxPushDrift: Number(maxPushDrift.toFixed(2)),
              stageHDrift,
            };
          };

          const sizeSeq = [18, 13, 22, 28, 32, 18, 14];
          const breaksBySize = {};
          const zoomSeq = [
            { zoomPct: 100, sizes: sizeSeq },
            { zoomPct: 80, sizes: [22, 32, 14] },
            { zoomPct: 120, sizes: [22, 32, 14] },
          ];
          const btnZoomReset = document.getElementById('btnZoomReset');
          const btnZoomIn = document.getElementById('btnZoomIn');
          const btnZoomOut = document.getElementById('btnZoomOut');
          const prevZoomText = btnZoomReset?.textContent || '100%';
          const prevSavedZoom = localStorage.getItem('kalem-defter:page-zoom');
          const prevFontValText = document.getElementById('fontSizeVal')?.textContent || '18';

          const setTestZoom = (targetPct) => {
            btnZoomReset?.click();
            const steps = Math.round((targetPct - 100) / 10);
            if (steps > 0) {
              for (let s = 0; s < steps; s++) btnZoomIn?.click();
            } else if (steps < 0) {
              for (let s = 0; s < -steps; s++) btnZoomOut?.click();
            }
          };

          for (const zp of zoomSeq) {
            setTestZoom(zp.zoomPct);
            await waitRafs();
            for (const sz of zp.sizes) {
              document.documentElement.style.setProperty('--editor-font-size', sz + 'px');
              const fv = document.getElementById('fontSizeVal');
              if (fv) fv.textContent = String(sz);
              const firstRes = a4Mod.paginateEditorSurface({
                editorSurface,
                paperCard,
                a4PageGuides,
                statPages: document.getElementById('statPages'),
                markdownSource: document.getElementById('markdownSource'),
                isReadMode: false,
                force: true,
              });
              if (zoomStage) {
                const zz = zp.zoomPct / 100;
                zoomStage.style.width = Math.ceil(paperCard.offsetWidth * zz) + 'px';
                zoomStage.style.height = Math.ceil(paperCard.offsetHeight * zz) + 'px';
              }
              await waitRafs();
              const info = measureLayout(zp.zoomPct + '%@' + sz + 'px', sz, zp.zoomPct);
              const secondRes = a4Mod.paginateEditorSurface({
                editorSurface,
                paperCard,
                a4PageGuides,
                statPages: document.getElementById('statPages'),
                markdownSource: document.getElementById('markdownSource'),
                isReadMode: false,
                force: false,
              });
              info.thrashMutated = Boolean(secondRes.mutated);
              info.pageCount = firstRes.pageCount;
              fontSizeChecks.push(info);
              if (zp.zoomPct === 100) breaksBySize[sz] = info.breaks;

              if (
                info.overlaps !== 0 ||
                info.maxSpacerDrift > 2.5 ||
                info.maxPushDrift > 2.5 ||
                info.stageHDrift > 2 ||
                info.thrashMutated
              ) {
                fontSizePaginationOk = false;
              }
            }
          }

          if (breaksBySize[32] <= breaksBySize[13] || breaksBySize[14] >= breaksBySize[32]) {
            fontSizePaginationOk = false;
          }

          // Stilleri geri al
          setTestZoom(parseInt(prevZoomText, 10) || 100);
          if (prevSavedZoom === null) localStorage.removeItem('kalem-defter:page-zoom');
          else localStorage.setItem('kalem-defter:page-zoom', prevSavedZoom);
          if (prevFontSizeVar) document.documentElement.style.setProperty('--editor-font-size', prevFontSizeVar);
          else document.documentElement.style.removeProperty('--editor-font-size');
          if (prevPageZoomVar) document.documentElement.style.setProperty('--page-zoom', prevPageZoomVar);
          else document.documentElement.style.removeProperty('--page-zoom');
          if (zoomStage) {
            zoomStage.style.width = prevStageW;
            zoomStage.style.height = prevStageH;
          }
          if (btnZoomReset) btnZoomReset.textContent = prevZoomText;
          const fontSizeValEl = document.getElementById('fontSizeVal');
          if (fontSizeValEl) fontSizeValEl.textContent = prevFontValText;

          // Geri al
          emptyState.hidden = prevEmptyHidden;
          docWorkspace.hidden = prevWsHidden;
          if (tb && prevTitleHidden !== undefined) tb.hidden = prevTitleHidden;
          editorSurface.innerHTML = prevHtml;
          paperCard.style.minHeight = prevMinH;
          a4PageGuides.innerHTML = prevGuides;

          a4PaginationInfo = {
            spacersAfterLong,
            breaksAfterLong,
            paperHAfterLong,
            overlapCount,
            trailOverlaps,
            spacersAfterShort,
            breaksAfterShort,
            fontSizePaginationOk,
            fontSizeChecks,
          };
          a4PaginationOk =
            spacersAfterLong >= 1 &&
            breaksAfterLong >= 1 &&
            paperHAfterLong >= 2260 &&
            overlapCount === 0 &&
            !trailOverlaps &&
            spacersAfterShort === 0 &&
            breaksAfterShort === 0 &&
            fontSizePaginationOk;
        }
        const hasNoteCountField = Array.isArray(treeRes?.data?.tree) && treeRes.data.tree.every((n) => n.type !== 'folder' || typeof n.noteCount === 'number');
        const customSelectCount = document.querySelectorAll('.cs-wrap .cs-trigger').length;
        const fontTrigger = document.getElementById('fontSelect')?.closest('.cs-wrap')?.querySelector('.cs-trigger');
        let fontOptionHeight = 0;
        let fontOptionScrollHeight = 0;
        let fontFilterCount = 0;
        let fontPickerOk = false;
        if (fontTrigger) {
          fontTrigger.click();
          await new Promise((resolve) => requestAnimationFrame(resolve));
          const popupEl = document.getElementById('customSelectPopup');
          const allPopupOpts = popupEl ? Array.from(popupEl.querySelectorAll('.cs-option')) : [];
          const firstVisibleOpt = allPopupOpts.find((o) => !o.hidden) || null;
          if (firstVisibleOpt) {
            fontOptionHeight = firstVisibleOpt.getBoundingClientRect().height;
            fontOptionScrollHeight = firstVisibleOpt.scrollHeight;
          }
          const searchInputEl = popupEl?.querySelector('.cs-search-input');
          let loraVisible = false;
          if (searchInputEl) {
            searchInputEl.value = 'lora';
            searchInputEl.dispatchEvent(new Event('input', { bubbles: true }));
            const visibleAfterFilter = Array.from(popupEl.querySelectorAll('.cs-option')).filter((o) => !o.hidden);
            fontFilterCount = visibleAfterFilter.length;
            loraVisible = visibleAfterFilter.some((o) => (o.textContent || '').trim() === 'Lora');
          }
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          fontPickerOk =
            Boolean(firstVisibleOpt) &&
            fontOptionHeight >= 26 &&
            fontOptionScrollHeight <= Math.ceil(fontOptionHeight) + 2 &&
            fontFilterCount > 0 &&
            fontFilterCount < allPopupOpts.length &&
            loraVisible;
        }
        const alignBtnExists = Boolean(document.querySelector('[data-align="center"]'));
        const dock = document.getElementById('docMetaDock');
        const stage = document.getElementById('workspaceStage');
        const prevDockAttr = stage?.getAttribute('data-dock');
        const prevDockHidden = dock?.hidden;
        if (stage && dock) {
          stage.setAttribute('data-dock', 'vertical');
          dock.hidden = false;
        }
        const dockOverflowX = dock ? dock.scrollWidth - dock.clientWidth : 0;
        if (stage && dock) {
          if (prevDockAttr) stage.setAttribute('data-dock', prevDockAttr);
          dock.hidden = Boolean(prevDockHidden);
        }
        const backlinksRes = await window.desktopApi.request('/api/backlinks?path=x.md');
        const linkedNotesRemoved =
          !document.getElementById('linkedNoteModal') &&
          !document.getElementById('dockBacklinks') &&
          !document.getElementById('btnBacklinksToggle') &&
          !document.getElementById('backlinksList') &&
          backlinksRes?.status === 404;
        return {
          isDesktop: Boolean(window.desktopApi?.isDesktop),
          kalemReady: Boolean(window.__kalemReady),
          fontCount: options.length,
          bundledCount: bundledFonts.length,
          hasLora: options.includes('Lora'),
          hasInter: bundledFonts.includes('Inter'),
          loraLoaded: loadedFonts.some((f) => f.toLowerCase().includes('lora')),
          ibmPlexLoaded: loadedFonts.some((f) => f.toLowerCase().includes('ibm plex')),
          systemFontsOk: Boolean(sysFontsRes?.ok && Array.isArray(sysFontsRes.data?.systemFonts)),
          systemFontsCount: Array.isArray(sysFontsRes?.data?.systemFonts) ? sysFontsRes.data.systemFonts.length : 0,
          loadedFontsCount: new Set(loadedFonts).size,
          bgApp,
          treeOk: Boolean(treeRes?.ok),
          foldersCount: Array.isArray(treeRes?.data?.folders) ? treeRes.data.folders.length : 0,
          missingJoplinIds,
          noteListRemoved,
          calendarRemoved,
          blocksFeatureRemoved,
          templatesRemoved,
          printRemoved,
          captureAndInboxRemoved,
          settingsFoldersHierarchyOk,
          a4PaginationOk,
          a4PaginationInfo,
          linkedNotesRemoved,
          customSelectCount,
          fontPickerOk,
          fontOptionHeight,
          fontOptionScrollHeight,
          fontFilterCount,
          alignBtnExists,
          dockOverflowX,
          hasNoteCountField,
        };
      })()
    `);

    const finalReport = { ...report, waitReady, pageErrors };
    const passed =
      waitReady &&
      report.isDesktop &&
      report.kalemReady &&
      report.fontCount >= 11 &&
      report.bundledCount >= 11 &&
      report.hasLora &&
      !report.hasInter &&
      report.loraLoaded &&
      report.systemFontsOk &&
      report.treeOk &&
      Array.isArray(report.missingJoplinIds) &&
      report.missingJoplinIds.length === 0 &&
      report.noteListRemoved &&
      report.calendarRemoved &&
      report.blocksFeatureRemoved &&
      report.templatesRemoved &&
      report.printRemoved &&
      report.captureAndInboxRemoved &&
      report.settingsFoldersHierarchyOk &&
      report.a4PaginationOk &&
      report.linkedNotesRemoved &&
      report.customSelectCount >= 3 &&
      report.fontPickerOk &&
      report.alignBtnExists &&
      report.dockOverflowX <= 1 &&
      report.hasNoteCountField &&
      pageErrors.length === 0;

    if (passed) {
      console.log('ELECTRON_SMOKE_OK', JSON.stringify(finalReport));
      app.exit(0);
    } else {
      console.error('ELECTRON_SMOKE_FAIL', JSON.stringify(finalReport));
      app.exit(1);
    }
  } catch (err) {
    console.error('ELECTRON_SMOKE_FAIL', err);
    app.exit(1);
  }
}

async function createWindow() {
  const cfg = await backend.ensureInitialized();
  const winState = IS_SMOKE_TEST ? { ...DEFAULT_WINDOW, isMaximized: false } : await loadWindowState();
  const bg = cfg.theme === 'dark' ? '#1F1710' : '#FAF5E6';

  const win = new BrowserWindow({
    width: winState.width,
    height: winState.height,
    x: winState.x,
    y: winState.y,
    minWidth: 920,
    minHeight: 620,
    title: 'Kalem & Defter',
    icon: path.join(PUBLIC_DIR, 'icon.png'),
    backgroundColor: bg,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  mainWindow = win;
  attachContextMenu(win);

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(APP_ORIGIN)) {
      event.preventDefault();
      if (/^https?:/i.test(url)) {
        shell.openExternal(url).catch(() => {});
      }
    }
  });

  win.on('close', (event) => {
    if (allowWindowClose || IS_SMOKE_TEST) return;
    event.preventDefault();
    if (flushInFlight) return;
    flushInFlight = true;
    try {
      win.webContents.send('app:flush-before-close');
      flushTimer = setTimeout(() => {
        if (!flushInFlight) return;
        flushInFlight = false;
        finishClose();
      }, 2500);
    } catch {
      flushInFlight = false;
      finishClose();
    }
  });

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  if (!IS_SMOKE_TEST) {
    win.once('ready-to-show', () => {
      if (winState.isMaximized) win.maximize();
      win.show();
    });
  } else {
    win.webContents.once('did-finish-load', () => {
      runSmokeTest(win);
    });
  }

  await win.loadURL(`${APP_ORIGIN}/`);
}

function registerAppProtocol() {
  protocol.handle('app', async (request) => {
    try {
      const reqUrl = new URL(request.url);
      const resolved = await backend.resolveStaticAsset(reqUrl.pathname);
      if (resolved.status !== 200) {
        return new Response(resolved.error || 'Bulunamadı', {
          status: resolved.status,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
      const data = await fs.readFile(resolved.filePath);
      return new Response(data, {
        status: 200,
        headers: {
          'Content-Type': resolved.mimeType,
          'Cache-Control': resolved.cacheControl || 'no-cache',
        },
      });
    } catch (err) {
      console.error('[app://]', err);
      return new Response('Sunucu hatası', {
        status: 500,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
  });
}

const gotLock = IS_SMOKE_TEST ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    try {
      session.defaultSession.setSpellCheckerLanguages(['tr', 'en-US']);
    } catch {
      // desteklenmiyorsa sessizce devam et
    }
    session.defaultSession.setPermissionCheckHandler((_wc, permission, requestingOrigin) => {
      if (permission === 'local-fonts') {
        return typeof requestingOrigin === 'string' && requestingOrigin.startsWith(APP_ORIGIN);
      }
      return false;
    });
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
      const url = wc?.getURL?.() || '';
      if (permission === 'local-fonts' && url.startsWith(APP_ORIGIN)) {
        return callback(true);
      }
      return callback(false);
    });
    initBackend();
    registerAppProtocol();
    registerIpcHandlers();
    await createWindow();
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
