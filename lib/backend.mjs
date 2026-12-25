import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import archiver from 'archiver';
import {
  BUNDLED_FONTS,
  DEFAULT_FONT,
  listSystemFonts,
  sanitizeFontName,
} from './system-fonts.mjs';
import {
  ALLOWED_FONTS,
  collectDocsInFolder,
  createFolder,
  ensureDir,
  ensureVaultStructure,
  findBacklinks,
  formatTurkishDate,
  getHistoryVersion,
  getTodayDateStr,
  journalPathForDate,
  listHistory,
  listTrash,
  moveEntry,
  moveToTrash,
  normalizeRelPath,
  pathExists,
  permanentlyDeleteEntry,
  purgeTrashItem,
  readDoc,
  restoreFromTrash,
  safeResolve,
  sanitizeSegment,
  scanVault,
  searchVault,
  serializeDoc,
  SYSTEM_FOLDERS,
  writeDoc,
} from './vault.mjs';
import { exportFolderDocx, exportSingleDocx } from './docx-exporter.mjs';
import { getAllTemplates, renderTemplate } from './templates.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');

export const APP_VERSION = '2.0.0';

export function getDefaultVaultRoot() {
  return path.join(os.homedir(), 'Documents', 'Kalem-Defter');
}

export const DEFAULT_CONFIG = {
  vaultRoot: getDefaultVaultRoot(),
  theme: 'light',
  dailyWordGoal: 500,
  defaultFont: DEFAULT_FONT,
  defaultFontSize: 18,
  defaultLineHeight: 1.75,
  readingWidth: 'medium',
  readFontSize: 20,
  readLineHeight: 1.85,
  readFont: '',
  metaDockLayout: 'horizontal',
  typewriterMode: false,
  shortcuts: {},
  customTemplates: [],
  templateFolders: {},
  folderOrder: {},
  noteSortBy: 'updated',
  noteSortDir: 'desc',
  sidebarWidth: 296,
  noteListWidth: 276,
  showNoteList: true,
  includeSubfolderNotes: false,
  deletedSystemFolders: [],
};

export const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

export const FONTSOURCE_PACKAGES = [
  'lora',
  'ibm-plex-sans',
  'plus-jakarta-sans',
  'lexend',
  'dm-sans',
  'space-grotesk',
  'montserrat',
  'syne',
  'jetbrains-mono',
  'geist-mono',
  'space-mono',
];

const CLIENT_ERROR_RE = /geçersiz|bulunamadı|engellendi|yasak|zaten var|boş|taşınamaz|silinemez|değil/i;

function normalizeTemplateFolder(val) {
  const raw = String(val ?? '').trim();
  if (!raw) return '';
  if (raw === '/') return '/';
  return normalizeRelPath(raw);
}

function parentRelOf(relPath = '') {
  const norm = normalizeRelPath(relPath);
  return norm.includes('/') ? path.posix.dirname(norm) : '';
}

function sanitizeFolderOrder(rawOrder) {
  const clean = {};
  if (!rawOrder || typeof rawOrder !== 'object' || Array.isArray(rawOrder)) return clean;
  for (const [rawKey, rawList] of Object.entries(rawOrder)) {
    let key = '';
    try {
      key = rawKey ? normalizeRelPath(rawKey) : '';
    } catch {
      continue;
    }
    if (!Array.isArray(rawList)) continue;
    const seen = new Set();
    const list = [];
    for (const item of rawList) {
      const name = String(item || '').trim();
      if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\') || seen.has(name)) continue;
      seen.add(name);
      list.push(name);
    }
    if (list.length > 0) clean[key] = list;
  }
  return clean;
}

function remapFolderOrderOnMove(currentOrder = {}, fromRel = '', toRel = '', { siblingNamesInDest = null, insertBefore = '', insertAfter = '' } = {}) {
  const next = sanitizeFolderOrder(currentOrder);
  const oldParent = parentRelOf(fromRel);
  const oldName = path.posix.basename(fromRel);
  const newParent = parentRelOf(toRel);
  const newName = path.posix.basename(toRel);

  // Eski üst klasörden çıkar (alt anahtarları yeniden eşle)
  const remapped = {};
  for (const [k, list] of Object.entries(next)) {
    let nextKey = k;
    if (fromRel && toRel && fromRel !== toRel) {
      if (k === fromRel) nextKey = toRel;
      else if (k.startsWith(fromRel + '/')) nextKey = toRel + k.slice(fromRel.length);
    }
    let nextList = list;
    if (fromRel !== toRel && k === oldParent) {
      nextList = list.filter((n) => n !== oldName);
    }
    if (nextList.length > 0) remapped[nextKey] = nextList;
  }

  const hasAnchor = Boolean(insertBefore || insertAfter);
  if (hasAnchor && Array.isArray(siblingNamesInDest)) {
    const base = siblingNamesInDest.filter((n) => n !== newName && (oldParent !== newParent || n !== oldName));
    const anchor = insertBefore || insertAfter;
    const idx = base.indexOf(anchor);
    if (idx !== -1) {
      base.splice(insertBefore ? idx : idx + 1, 0, newName);
    } else {
      base.push(newName);
    }
    remapped[newParent] = base;
  } else if (fromRel !== toRel && Array.isArray(remapped[newParent])) {
    const filtered = remapped[newParent].filter((n) => n !== newName);
    filtered.push(newName);
    remapped[newParent] = filtered;
  }

  return sanitizeFolderOrder(remapped);
}

function cleanupFolderOrderOnDelete(currentOrder = {}, deletedRel = '') {
  const norm = normalizeRelPath(deletedRel);
  if (!norm) return sanitizeFolderOrder(currentOrder);
  const parent = parentRelOf(norm);
  const name = path.posix.basename(norm);
  const next = {};
  for (const [k, list] of Object.entries(sanitizeFolderOrder(currentOrder))) {
    if (k === norm || k.startsWith(norm + '/')) continue;
    const filtered = k === parent ? list.filter((n) => n !== name) : list;
    if (filtered.length > 0) next[k] = filtered;
  }
  return next;
}

function getFolderNamesUnder(treeNodes = [], parentRel = '') {
  const normParent = parentRel ? normalizeRelPath(parentRel) : '';
  let level = treeNodes;
  if (normParent) {
    const parts = normParent.split('/');
    for (const part of parts) {
      const hit = (level || []).find((n) => n.type === 'folder' && n.name === part);
      if (!hit) return [];
      level = hit.children || [];
    }
  }
  return (level || []).filter((n) => n.type === 'folder').map((n) => n.name);
}

function parseBody(body) {
  if (body === undefined || body === null) return {};
  if (typeof body === 'string') {
    const trimmed = body.trim();
    if (!trimmed) return {};
    return JSON.parse(trimmed);
  }
  if (typeof body === 'object') return body;
  return {};
}

function ok(status, data) {
  return { ok: true, status, data };
}

function fail(status, message) {
  return { ok: false, status, data: { error: message || 'Beklenmeyen hata' } };
}

export function createBackend(options = {}) {
  const configFile = options.configFile || process.env.EDITOR_CONFIG_FILE || path.join(APP_ROOT, '.editor-config.json');
  const defaultVaultRoot = options.defaultVaultRoot ? path.resolve(options.defaultVaultRoot) : getDefaultVaultRoot();
  const forcedVaultRoot = options.vaultRoot || process.env.VAULT_ROOT || '';
  const publicDir = path.resolve(options.publicDir || path.join(APP_ROOT, 'public'));
  const nodeModulesDir = path.resolve(options.nodeModulesDir || path.join(APP_ROOT, 'node_modules'));
  const startedAt = new Date().toISOString();

  async function loadConfig() {
    try {
      const raw = await fs.readFile(configFile, 'utf8');
      const parsed = JSON.parse(raw);
      const merged = { ...DEFAULT_CONFIG, vaultRoot: defaultVaultRoot, ...parsed };
      if (forcedVaultRoot) merged.vaultRoot = path.resolve(forcedVaultRoot);
      merged.defaultFont = sanitizeFontName(merged.defaultFont) || DEFAULT_FONT;
      if (merged.readFont) merged.readFont = sanitizeFontName(merged.readFont);
      return merged;
    } catch {
      const cfg = {
        ...DEFAULT_CONFIG,
        vaultRoot: forcedVaultRoot ? path.resolve(forcedVaultRoot) : defaultVaultRoot,
      };
      if (!forcedVaultRoot) {
        await fs.mkdir(path.dirname(configFile), { recursive: true });
        await fs.writeFile(configFile, JSON.stringify(cfg, null, 2), 'utf8');
      }
      return cfg;
    }
  }

  async function saveConfig(next = {}) {
    const current = await loadConfig();
    const merged = { ...current, ...next };
    if (merged.vaultRoot) {
      merged.vaultRoot = path.resolve(String(merged.vaultRoot));
      const cleanSkip = Array.isArray(next.deletedSystemFolders !== undefined ? next.deletedSystemFolders : merged.deletedSystemFolders)
        ? [...new Set((next.deletedSystemFolders !== undefined ? next.deletedSystemFolders : merged.deletedSystemFolders).filter((n) => SYSTEM_FOLDERS.has(n)))]
        : [];
      merged.deletedSystemFolders = cleanSkip;
      await ensureVaultStructure(merged.vaultRoot, { force: true, skipFolders: cleanSkip });
    }
    if (!['light', 'dark'].includes(merged.theme)) merged.theme = 'light';
    if (!['narrow', 'medium', 'wide', 'full'].includes(merged.readingWidth)) merged.readingWidth = 'medium';
    if (!['horizontal', 'vertical'].includes(merged.metaDockLayout)) merged.metaDockLayout = 'horizontal';
    merged.defaultFont = sanitizeFontName(merged.defaultFont) || DEFAULT_FONT;
    if (merged.readFont) merged.readFont = sanitizeFontName(merged.readFont);
    merged.readFontSize = Math.max(15, Math.min(28, Number(merged.readFontSize) || 20));
    merged.readLineHeight = Math.max(1.3, Math.min(2.4, Number(merged.readLineHeight) || 1.85));
    merged.dailyWordGoal = Math.max(50, Math.min(50000, Number(merged.dailyWordGoal) || 500));
    merged.defaultFontSize = Math.max(13, Math.min(32, Number(merged.defaultFontSize) || 18));
    merged.defaultLineHeight = Math.max(1.2, Math.min(2.4, Number(merged.defaultLineHeight) || 1.75));
    merged.typewriterMode = Boolean(merged.typewriterMode);
    if (next.shortcuts && typeof next.shortcuts === 'object' && !Array.isArray(next.shortcuts)) {
      const cleanShortcuts = {};
      for (const [k, v] of Object.entries(next.shortcuts)) {
        if (typeof k === 'string' && /^[a-zA-Z]{2,32}$/.test(k) && typeof v === 'string' && v.length <= 40) {
          cleanShortcuts[k] = v.trim();
        }
      }
      merged.shortcuts = cleanShortcuts;
    } else if (!merged.shortcuts || typeof merged.shortcuts !== 'object') {
      merged.shortcuts = {};
    }
    const rawTplFolders = next.templateFolders !== undefined ? next.templateFolders : merged.templateFolders;
    const cleanTplFolders = {};
    if (rawTplFolders && typeof rawTplFolders === 'object' && !Array.isArray(rawTplFolders)) {
      for (const [k, v] of Object.entries(rawTplFolders)) {
        const key = String(k || '').trim();
        if (!key || key.length > 80) continue;
        const nf = normalizeTemplateFolder(v);
        if (nf) cleanTplFolders[key] = nf;
      }
    }
    merged.templateFolders = cleanTplFolders;
    const rawFolderOrder = next.folderOrder !== undefined ? next.folderOrder : merged.folderOrder;
    merged.folderOrder = sanitizeFolderOrder(rawFolderOrder);
    if (!['updated', 'created', 'title', 'date'].includes(merged.noteSortBy)) merged.noteSortBy = 'updated';
    if (!['asc', 'desc'].includes(merged.noteSortDir)) merged.noteSortDir = 'desc';
    merged.sidebarWidth = Math.max(220, Math.min(440, Math.round(Number(merged.sidebarWidth) || 296)));
    merged.noteListWidth = Math.max(200, Math.min(480, Math.round(Number(merged.noteListWidth) || 276)));
    merged.showNoteList = merged.showNoteList !== undefined ? Boolean(merged.showNoteList) : true;
    merged.includeSubfolderNotes = Boolean(merged.includeSubfolderNotes);
    const rawDeletedSys = next.deletedSystemFolders !== undefined ? next.deletedSystemFolders : merged.deletedSystemFolders;
    merged.deletedSystemFolders = Array.isArray(rawDeletedSys)
      ? [...new Set(rawDeletedSys.filter((n) => SYSTEM_FOLDERS.has(n)))]
      : [];
    await fs.mkdir(path.dirname(configFile), { recursive: true });
    await fs.writeFile(configFile, JSON.stringify(merged, null, 2), 'utf8');
    return merged;
  }

  async function ensureInitialized() {
    const cfg = await loadConfig();
    await ensureDir(cfg.vaultRoot);
    await ensureVaultStructure(cfg.vaultRoot, { skipFolders: cfg.deletedSystemFolders || [] });
    return cfg;
  }

  async function resolveStaticAsset(rawPathname = '/') {
    let pathname;
    try {
      pathname = decodeURIComponent(rawPathname || '/');
    } catch {
      return { status: 400, error: 'Geçersiz yol' };
    }

    // @fontsource paketlerini /vendor/fonts/<pkg>/... altından sun
    if (pathname.startsWith('/vendor/fonts/')) {
      const rest = pathname.slice('/vendor/fonts/'.length);
      const parts = rest.split('/').filter(Boolean);
      const pkg = parts[0];
      if (!FONTSOURCE_PACKAGES.includes(pkg)) {
        return { status: 404, error: 'Font paketi bulunamadı' };
      }
      const fileRel = parts.slice(1).join('/');
      const pkgRoot = path.resolve(nodeModulesDir, '@fontsource', pkg);
      const target = path.resolve(pkgRoot, fileRel);
      if (!target.startsWith(pkgRoot + path.sep)) {
        return { status: 403, error: 'Erişim engellendi' };
      }
      if (!(await pathExists(target))) {
        return { status: 404, error: 'Dosya bulunamadı' };
      }
      const stat = await fs.stat(target);
      if (!stat.isFile()) {
        return { status: 404, error: 'Dosya bulunamadı' };
      }
      const ext = path.extname(target).toLowerCase();
      return {
        status: 200,
        filePath: target,
        mimeType: MIME_TYPES[ext] || 'application/octet-stream',
        cacheControl: 'public, max-age=31536000, immutable',
      };
    }

    const relPublic = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const target = path.resolve(publicDir, relPublic);
    if (target !== publicDir && !target.startsWith(publicDir + path.sep)) {
      return { status: 403, error: 'Erişim engellendi' };
    }
    if (await pathExists(target)) {
      const stat = await fs.stat(target);
      if (stat.isFile()) {
        const ext = path.extname(target).toLowerCase();
        return {
          status: 200,
          filePath: target,
          mimeType: MIME_TYPES[ext] || 'application/octet-stream',
          cacheControl: ext === '.html' || ext === '.js' || ext === '.css' ? 'no-cache' : 'public, max-age=3600',
        };
      }
    }

    const fallback = path.join(publicDir, 'index.html');
    return {
      status: 200,
      filePath: fallback,
      mimeType: 'text/html; charset=utf-8',
      cacheControl: 'no-cache',
    };
  }

  async function handleApiRequest({ method = 'GET', url: rawUrl = '/', body: rawBody } = {}) {
    try {
      const upperMethod = String(method || 'GET').toUpperCase();
      const url = new URL(rawUrl, 'app://kalem-defter');
      const pathname = url.pathname;
      const cfg = await loadConfig();
      const vaultRoot = cfg.vaultRoot;
      await ensureVaultStructure(vaultRoot, { skipFolders: cfg.deletedSystemFolders || [] });

      // Sağlık kontrolü
      if (pathname === '/api/health' && upperMethod === 'GET') {
        return ok(200, {
          ok: true,
          version: APP_VERSION,
          pid: process.pid,
          startedAt,
          transport: 'ipc',
        });
      }

      // Yapılandırma & şablonlar
      if (pathname === '/api/config' && upperMethod === 'GET') {
        return ok(200, {
          version: APP_VERSION,
          pid: process.pid,
          startedAt,
          config: cfg,
          fonts: ALLOWED_FONTS,
          templates: getAllTemplates(cfg.customTemplates, cfg.templateFolders),
          deletedSystemFolders: cfg.deletedSystemFolders || [],
          today: getTodayDateStr(),
        });
      }
      if (pathname === '/api/system-fonts' && upperMethod === 'GET') {
        const forceRefresh = url.searchParams.get('refresh') === '1';
        const systemFonts = await listSystemFonts({ forceRefresh });
        return ok(200, {
          bundledFonts: BUNDLED_FONTS,
          systemFonts,
        });
      }
      if (pathname === '/api/config' && upperMethod === 'PUT') {
        const body = parseBody(rawBody);
        const updated = await saveConfig(body);
        return ok(200, {
          config: updated,
          templates: getAllTemplates(updated.customTemplates, updated.templateFolders),
        });
      }

      // Özel şablon CRUD
      if (pathname === '/api/templates' && upperMethod === 'GET') {
        return ok(200, { templates: getAllTemplates(cfg.customTemplates, cfg.templateFolders) });
      }
      if (pathname === '/api/templates' && upperMethod === 'POST') {
        const body = parseBody(rawBody);
        const name = String(body.name || '').trim().slice(0, 80);
        if (!name) throw new Error('Şablon adı boş olamaz');
        const category = body.category === 'Günlük' ? 'Günlük' : 'Yazı';
        const folder = category === 'Günlük' ? '' : normalizeTemplateFolder(body.folder || '');
        const tags = Array.isArray(body.tags)
          ? body.tags.map((t) => String(t).trim().replace(/^#/, '')).filter(Boolean)
          : String(body.tags || '').split(',').map((t) => t.trim().replace(/^#/, '')).filter(Boolean);
        const tpl = {
          id: `custom-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
          name,
          description: String(body.description || '').trim().slice(0, 180) || 'Özel kullanıcı şablonu.',
          category,
          folder,
          mood: String(body.mood || '').trim().slice(0, 40),
          tags: [...new Set(tags)],
          hideTitle: Boolean(body.hideTitle),
          content: String(body.content || '').replace(/\r\n/g, '\n'),
        };
        const nextList = [...(Array.isArray(cfg.customTemplates) ? cfg.customTemplates : []), tpl];
        const nextFolders = { ...(cfg.templateFolders || {}) };
        if (folder) nextFolders[tpl.id] = folder;
        else delete nextFolders[tpl.id];
        const updated = await saveConfig({ customTemplates: nextList, templateFolders: nextFolders });
        return ok(201, {
          template: { ...tpl, isCustom: true },
          templates: getAllTemplates(updated.customTemplates, updated.templateFolders),
        });
      }
      if (pathname === '/api/templates' && upperMethod === 'PUT') {
        const body = parseBody(rawBody);
        const id = String(body.id || '').trim();
        if (!id) throw new Error('Şablon ID gerekli');
        const name = String(body.name || '').trim().slice(0, 80);
        if (!name) throw new Error('Şablon adı boş olamaz');
        const list = Array.isArray(cfg.customTemplates) ? [...cfg.customTemplates] : [];
        const idx = list.findIndex((t) => t.id === id);
        if (idx === -1) throw new Error('Düzenlenecek şablon bulunamadı');
        const category = body.category === 'Günlük' ? 'Günlük' : 'Yazı';
        const folder = category === 'Günlük' ? '' : normalizeTemplateFolder(body.folder || '');
        const tags = Array.isArray(body.tags)
          ? body.tags.map((t) => String(t).trim().replace(/^#/, '')).filter(Boolean)
          : String(body.tags || '').split(',').map((t) => t.trim().replace(/^#/, '')).filter(Boolean);
        list[idx] = {
          ...list[idx],
          name,
          description: String(body.description || '').trim().slice(0, 180) || 'Özel kullanıcı şablonu.',
          category,
          folder,
          mood: String(body.mood || '').trim().slice(0, 40),
          tags: [...new Set(tags)],
          hideTitle: Boolean(body.hideTitle),
          content: String(body.content || '').replace(/\r\n/g, '\n'),
        };
        const nextFolders = { ...(cfg.templateFolders || {}) };
        if (folder) nextFolders[id] = folder;
        else delete nextFolders[id];
        const updated = await saveConfig({ customTemplates: list, templateFolders: nextFolders });
        return ok(200, {
          template: { ...list[idx], isCustom: true },
          templates: getAllTemplates(updated.customTemplates, updated.templateFolders),
        });
      }
      if (pathname === '/api/templates' && upperMethod === 'DELETE') {
        const id = url.searchParams.get('id') || '';
        const list = (Array.isArray(cfg.customTemplates) ? cfg.customTemplates : []).filter((t) => t.id !== id);
        const nextFolders = { ...(cfg.templateFolders || {}) };
        delete nextFolders[id];
        const updated = await saveConfig({ customTemplates: list, templateFolders: nextFolders });
        return ok(200, { templates: getAllTemplates(updated.customTemplates, updated.templateFolders) });
      }
      if (pathname === '/api/templates/folder' && upperMethod === 'PATCH') {
        const body = parseBody(rawBody);
        const id = String(body.id || '').trim();
        const allTemplates = getAllTemplates(cfg.customTemplates, cfg.templateFolders);
        const exists = allTemplates.some((t) => t.id === id);
        if (!exists) throw new Error('Şablon bulunamadı');
        const nextFolder = normalizeTemplateFolder(body.folder || '');
        const nextFolders = { ...(cfg.templateFolders || {}) };
        if (nextFolder) nextFolders[id] = nextFolder;
        else delete nextFolders[id];
        const nextCustom = (Array.isArray(cfg.customTemplates) ? cfg.customTemplates : []).map((t) =>
          t.id === id ? { ...t, folder: nextFolder } : t
        );
        const updated = await saveConfig({ templateFolders: nextFolders, customTemplates: nextCustom });
        return ok(200, {
          id,
          folder: nextFolder,
          templates: getAllTemplates(updated.customTemplates, updated.templateFolders),
        });
      }

      // Ağaç & istatistikler
      if (pathname === '/api/tree' && upperMethod === 'GET') {
        const folderOrder = sanitizeFolderOrder(cfg.folderOrder);
        const data = await scanVault(vaultRoot, { folderOrder, skipFolders: cfg.deletedSystemFolders || [] });
        const docs = (data.allDocs || []).map((d) => ({
          path: d.path,
          name: d.name,
          title: d.title,
          folder: d.folder,
          isJournal: d.isJournal,
          date: d.date,
          mood: d.mood,
          tags: d.tags,
          created: d.created,
          updated: d.updated,
          wordCount: d.wordCount,
          preview: d.preview,
        }));
        return ok(200, {
          vaultRoot,
          tree: data.tree,
          folders: data.folders,
          tags: data.tags,
          journalDates: data.journalDates,
          docs,
          stats: data.stats,
          folderOrder,
          today: getTodayDateStr(),
        });
      }

      // Klasör sıralama (Joplin tarzı özel sıra)
      if (pathname === '/api/folders/order' && upperMethod === 'PUT') {
        const body = parseBody(rawBody);
        const parentKey = body.parent ? normalizeRelPath(body.parent) : '';
        const orderList = Array.isArray(body.order) ? body.order : [];
        const nextOrder = sanitizeFolderOrder(cfg.folderOrder);
        const seen = new Set();
        const cleanedList = [];
        for (const item of orderList) {
          const name = String(item || '').trim();
          if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\') || seen.has(name)) continue;
          seen.add(name);
          cleanedList.push(name);
        }
        if (cleanedList.length > 0) nextOrder[parentKey] = cleanedList;
        else delete nextOrder[parentKey];
        const updated = await saveConfig({ folderOrder: nextOrder });
        return ok(200, { folderOrder: updated.folderOrder });
      }

      // Geri bağlantılar
      if (pathname === '/api/backlinks' && upperMethod === 'GET') {
        const target = url.searchParams.get('path') || '';
        const backlinks = await findBacklinks(vaultRoot, target);
        return ok(200, { backlinks });
      }

      // Klasör CRUD
      if (pathname === '/api/folders' && upperMethod === 'POST') {
        const body = parseBody(rawBody);
        const created = await createFolder(vaultRoot, body.parent || '', body.name);
        if ((cfg.deletedSystemFolders || []).includes(created.path)) {
          const nextDeleted = (cfg.deletedSystemFolders || []).filter((n) => n !== created.path);
          const updated = await saveConfig({ deletedSystemFolders: nextDeleted });
          created.deletedSystemFolders = updated.deletedSystemFolders;
        }
        return ok(201, created);
      }
      if (pathname === '/api/folders' && upperMethod === 'PATCH') {
        const body = parseBody(rawBody);
        const insertBefore = body.insertBefore ? String(body.insertBefore).trim() : '';
        const insertAfter = body.insertAfter ? String(body.insertAfter).trim() : '';
        const hasAnchor = Boolean(insertBefore || insertAfter);

        const srcNorm = normalizeRelPath(body.path);
        const destParent = body.toFolder !== undefined ? normalizeRelPath(body.toFolder) : parentRelOf(srcNorm);
        let siblingNamesInDest = null;
        if (hasAnchor) {
          const preScan = await scanVault(vaultRoot, { folderOrder: sanitizeFolderOrder(cfg.folderOrder) });
          siblingNamesInDest = getFolderNamesUnder(preScan.tree, destParent);
        }

        const moved = await moveEntry(vaultRoot, body.path, body.toFolder, body.newName);
        const configPatch = {};
        let configChanged = false;

        if (moved.moved && moved.isDir) {
          const remapFolder = (f) => {
            if (!f || f === '/') return f;
            if (f === moved.from) return moved.path;
            if (f.startsWith(moved.from + '/')) return moved.path + f.slice(moved.from.length);
            return f;
          };
          let tplChanged = false;
          const nextFolders = { ...(cfg.templateFolders || {}) };
          for (const [k, v] of Object.entries(nextFolders)) {
            const mapped = remapFolder(v);
            if (mapped !== v) {
              nextFolders[k] = mapped;
              tplChanged = true;
            }
          }
          const nextCustom = (Array.isArray(cfg.customTemplates) ? cfg.customTemplates : []).map((t) => {
            const mapped = remapFolder(t.folder);
            if (mapped !== t.folder) {
              tplChanged = true;
              return { ...t, folder: mapped };
            }
            return t;
          });
          if (tplChanged) {
            configPatch.templateFolders = nextFolders;
            configPatch.customTemplates = nextCustom;
            configChanged = true;
          }
        }

        if ((moved.moved && moved.isDir) || hasAnchor) {
          const nextOrder = remapFolderOrderOnMove(cfg.folderOrder, moved.from, moved.path, {
            siblingNamesInDest,
            insertBefore,
            insertAfter,
          });
          configPatch.folderOrder = nextOrder;
          moved.folderOrder = nextOrder;
          configChanged = true;
        }

        if (configChanged) {
          const updated = await saveConfig(configPatch);
          if (configPatch.templateFolders) {
            moved.templates = getAllTemplates(updated.customTemplates, updated.templateFolders);
          }
          moved.folderOrder = updated.folderOrder;
        }
        return ok(200, moved);
      }
      if (pathname === '/api/folders' && upperMethod === 'DELETE') {
        const target = url.searchParams.get('path') || '';
        const force = url.searchParams.get('force') === '1';
        const permanent = url.searchParams.get('permanent') === '1';
        const normTarget = normalizeRelPath(target);
        const result = permanent
          ? await permanentlyDeleteEntry(vaultRoot, normTarget, { force })
          : await moveToTrash(vaultRoot, normTarget, { force });
        const nextOrder = cleanupFolderOrderOnDelete(cfg.folderOrder, normTarget);
        const patch = { folderOrder: nextOrder };
        if (force && SYSTEM_FOLDERS.has(normTarget)) {
          patch.deletedSystemFolders = [...new Set([...(cfg.deletedSystemFolders || []), normTarget])];
        }
        const updated = await saveConfig(patch);
        result.folderOrder = updated.folderOrder;
        result.deletedSystemFolders = updated.deletedSystemFolders;
        return ok(200, result);
      }

      // Belge CRUD
      if (pathname === '/api/doc' && upperMethod === 'GET') {
        const target = url.searchParams.get('path') || '';
        const doc = await readDoc(vaultRoot, target);
        return ok(200, doc);
      }
      if (pathname === '/api/doc' && upperMethod === 'POST') {
        const body = parseBody(rawBody);
        const templates = getAllTemplates(cfg.customTemplates, cfg.templateFolders);
        const tpl = body.templateId ? templates.find((t) => t.id === body.templateId) : null;
        let rawFolder;
        if (body.folder !== undefined && body.folder !== null) {
          rawFolder = body.folder === '/' ? '' : body.folder;
        } else if (tpl?.folder) {
          rawFolder = tpl.folder === '/' ? '' : tpl.folder;
        } else {
          rawFolder = (await pathExists(path.join(vaultRoot, 'Yazılar'))) ? 'Yazılar' : '';
        }
        const folder = normalizeRelPath(rawFolder);
        const hideTitle = body.hideTitle !== undefined ? Boolean(body.hideTitle) : Boolean(tpl?.hideTitle);
        const title = String(body.title || (tpl?.id === 'serbest' ? 'Serbest Yazı' : 'Adsız Yazı')).trim() || 'Serbest Yazı';
        const baseName = sanitizeSegment(body.fileName || title);
        let relPath = folder ? `${folder}/${baseName}.md` : `${baseName}.md`;
        let full = safeResolve(vaultRoot, relPath);
        let counter = 2;
        while (await pathExists(full)) {
          relPath = folder ? `${folder}/${baseName} (${counter}).md` : `${baseName} (${counter}).md`;
          full = safeResolve(vaultRoot, relPath);
          counter += 1;
        }

        const initialBody = body.body !== undefined ? String(body.body) : tpl ? renderTemplate(tpl, getTodayDateStr(), title) : '';
        const meta = {
          title,
          hideTitle,
          font: body.font || cfg.defaultFont,
          fontSize: Number(body.fontSize) || cfg.defaultFontSize,
          lineHeight: Number(body.lineHeight) || cfg.defaultLineHeight,
          mood: body.mood || tpl?.mood || '',
          tags: Array.isArray(body.tags) ? body.tags : tpl?.tags || [],
        };
        const doc = await writeDoc(vaultRoot, relPath, { meta, body: initialBody });
        return ok(201, doc);
      }
      if (pathname === '/api/doc' && upperMethod === 'PUT') {
        const body = parseBody(rawBody);
        const target = body.path || '';
        const saved = await writeDoc(vaultRoot, target, {
          meta: body.meta || {},
          body: body.body ?? '',
          forceSnapshot: Boolean(body.forceSnapshot),
          snapshotReason: body.snapshotReason || 'Anlık görüntü',
        });
        return ok(200, saved);
      }
      if (pathname === '/api/doc/move' && upperMethod === 'PATCH') {
        const body = parseBody(rawBody);
        const moved = await moveEntry(vaultRoot, body.path, body.toFolder, body.newName);
        return ok(200, moved);
      }
      if (pathname === '/api/doc' && upperMethod === 'DELETE') {
        const target = url.searchParams.get('path') || '';
        const trashed = await moveToTrash(vaultRoot, target);
        return ok(200, trashed);
      }

      // Günlük kısayolları
      if ((pathname === '/api/journal/today' || pathname === '/api/journal/date') && upperMethod === 'POST') {
        const body = parseBody(rawBody);
        const dateStr = pathname === '/api/journal/today' ? getTodayDateStr() : (body.date || getTodayDateStr());
        const allowMultiple = Boolean(body.allowMultiple);
        const titleSuffix = String(body.titleSuffix || '').trim();
        const baseRelPath = journalPathForDate(dateStr);
        const baseFull = safeResolve(vaultRoot, baseRelPath);

        let relPath = baseRelPath;
        if (await pathExists(baseFull)) {
          if (!allowMultiple) {
            const existing = await readDoc(vaultRoot, baseRelPath);
            return ok(200, { doc: existing, created: false });
          }
          const folderPart = path.posix.dirname(baseRelPath);
          const safeSuffix = titleSuffix ? sanitizeSegment(titleSuffix) : '';
          let candidate = safeSuffix
            ? `${folderPart}/${dateStr} - ${safeSuffix}.md`
            : `${folderPart}/${dateStr} - 2.md`;
          let counter = 2;
          while (await pathExists(safeResolve(vaultRoot, candidate))) {
            candidate = safeSuffix
              ? `${folderPart}/${dateStr} - ${safeSuffix} (${counter}).md`
              : `${folderPart}/${dateStr} - ${counter}.md`;
            counter += 1;
          }
          relPath = candidate;
        }

        const templates = getAllTemplates(cfg.customTemplates, cfg.templateFolders);
        const tpl = body.templateId ? templates.find((t) => t.id === body.templateId) : null;
        const baseTitle = formatTurkishDate(dateStr);
        const title = titleSuffix ? `${baseTitle} — ${titleSuffix}` : baseTitle;
        const initialBody = tpl ? renderTemplate(tpl, dateStr, title) : '';
        const doc = await writeDoc(vaultRoot, relPath, {
          meta: {
            title,
            date: dateStr,
            isJournal: true,
            font: cfg.defaultFont,
            fontSize: cfg.defaultFontSize,
            lineHeight: cfg.defaultLineHeight,
            mood: tpl?.mood || '',
            tags: tpl?.tags?.length ? [...new Set(['günlük', ...tpl.tags])] : ['günlük'],
          },
          body: initialBody,
        });
        return ok(201, { doc, created: true });
      }

      // Tam metin & etiket arama
      if (pathname === '/api/search' && upperMethod === 'GET') {
        const q = url.searchParams.get('q') || '';
        const tag = url.searchParams.get('tag') || '';
        const results = await searchVault(vaultRoot, { q, tag });
        return ok(200, { results });
      }

      // Sürüm geçmişi
      if (pathname === '/api/history' && upperMethod === 'GET') {
        const target = url.searchParams.get('path') || '';
        const versions = await listHistory(vaultRoot, target);
        return ok(200, { versions });
      }
      if (pathname === '/api/history/version' && upperMethod === 'GET') {
        const target = url.searchParams.get('path') || '';
        const id = url.searchParams.get('id') || '';
        const version = await getHistoryVersion(vaultRoot, target, id);
        return ok(200, { version });
      }
      if (pathname === '/api/history/restore' && upperMethod === 'POST') {
        const body = parseBody(rawBody);
        const version = await getHistoryVersion(vaultRoot, body.path, body.id);
        const restored = await writeDoc(vaultRoot, body.path, {
          meta: version.meta || {},
          body: version.body || '',
          forceSnapshot: true,
          snapshotReason: 'Geri yükleme öncesi',
        });
        return ok(200, { doc: restored });
      }

      // Çöp kutusu
      if (pathname === '/api/trash' && upperMethod === 'GET') {
        const items = await listTrash(vaultRoot);
        return ok(200, { items });
      }
      if (pathname === '/api/trash/restore' && upperMethod === 'POST') {
        const body = parseBody(rawBody);
        const result = await restoreFromTrash(vaultRoot, body.id);
        return ok(200, result);
      }
      if (pathname === '/api/trash/purge' && upperMethod === 'DELETE') {
        const id = url.searchParams.get('id') || '';
        const result = await purgeTrashItem(vaultRoot, id);
        return ok(200, result);
      }

      return fail(404, 'API uç noktası bulunamadı');
    } catch (err) {
      const msg = err?.message || 'Arka uç hatası';
      const isClientError = CLIENT_ERROR_RE.test(msg);
      if (!isClientError) console.error('[Metin-Editoru]', err);
      return fail(isClientError ? 400 : 500, msg);
    }
  }

  async function exportMarkdown(targetPath) {
    const cfg = await loadConfig();
    const doc = await readDoc(cfg.vaultRoot, targetPath);
    const content = serializeDoc(doc.meta, doc.body);
    const filename = `${sanitizeSegment(doc.meta.title || path.basename(targetPath, '.md'))}.md`;
    return {
      filename,
      buffer: Buffer.from(content, 'utf8'),
      mimeType: 'text/markdown; charset=utf-8',
    };
  }

  async function exportDocx(targetPath) {
    const cfg = await loadConfig();
    const doc = await readDoc(cfg.vaultRoot, targetPath);
    const buffer = await exportSingleDocx(doc);
    const filename = `${sanitizeSegment(doc.meta.title || path.basename(targetPath, '.md'))}.docx`;
    return {
      filename,
      buffer,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
  }

  async function exportFolderDocxBuffer(folderPath = '') {
    const cfg = await loadConfig();
    const docs = await collectDocsInFolder(cfg.vaultRoot, folderPath);
    const folderName = folderPath ? path.posix.basename(normalizeRelPath(folderPath)) : 'Tum-Yazilarim';
    const buffer = await exportFolderDocx(folderName, docs);
    return {
      filename: `${sanitizeSegment(folderName)}.docx`,
      buffer,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
  }

  async function exportFolderZipBuffer(folderPath = '') {
    const cfg = await loadConfig();
    const docs = await collectDocsInFolder(cfg.vaultRoot, folderPath);
    const normFolder = normalizeRelPath(folderPath);
    const folderName = normFolder ? path.posix.basename(normFolder) : 'Tum-Yazilarim';
    const filename = `${sanitizeSegment(folderName)}.zip`;

    const buffer = await new Promise((resolve, reject) => {
      const archive = archiver('zip', { zlib: { level: 6 } });
      const stream = new PassThrough();
      const chunks = [];

      stream.on('data', (chunk) => chunks.push(chunk));
      stream.on('end', () => resolve(Buffer.concat(chunks)));
      stream.on('error', reject);
      archive.on('error', reject);

      archive.pipe(stream);
      for (const doc of docs) {
        const entryName = normFolder ? doc.path.replace(new RegExp(`^${normFolder}/`), '') : doc.path;
        archive.append(serializeDoc(doc.meta, doc.body), { name: entryName });
      }
      archive.finalize().catch(reject);
    });

    return {
      filename,
      buffer,
      mimeType: 'application/zip',
    };
  }

  return {
    loadConfig,
    saveConfig,
    ensureInitialized,
    resolveStaticAsset,
    handleApiRequest,
    exportMarkdown,
    exportDocx,
    exportFolderDocxBuffer,
    exportFolderZipBuffer,
  };
}
