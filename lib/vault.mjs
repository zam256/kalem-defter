import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import matter from 'gray-matter';
import { BUNDLED_FONTS, DEFAULT_FONT, sanitizeFontName } from './system-fonts.mjs';

export { BUNDLED_FONTS, DEFAULT_FONT, sanitizeFontName };

export const TURKISH_MONTH_NAMES = [
  'Ocak',
  'Şubat',
  'Mart',
  'Nisan',
  'Mayıs',
  'Haziran',
  'Temmuz',
  'Ağustos',
  'Eylül',
  'Ekim',
  'Kasım',
  'Aralık',
];

export const TURKISH_MONTHS = TURKISH_MONTH_NAMES;

export const TURKISH_WEEKDAYS = [
  'Pazar',
  'Pazartesi',
  'Salı',
  'Çarşamba',
  'Perşembe',
  'Cuma',
  'Cumartesi',
];

const RESERVED_NAMES = new Set(['.trash', '.history', '.editor-config.json', '.DS_Store']);
export const SYSTEM_FOLDERS = new Set(['Günlükler']);
const MAX_HISTORY_VERSIONS = 30;
const SNAPSHOT_INTERVAL_MS = 3 * 60 * 1000;

const vaultDocCache = new Map();
const initializedVaults = new Set();

export function isSystemFolder(relPath = '') {
  return SYSTEM_FOLDERS.has(normalizeRelPath(relPath));
}

function getVaultCache(vaultRoot) {
  const root = path.resolve(vaultRoot);
  let cache = vaultDocCache.get(root);
  if (!cache) {
    cache = new Map();
    vaultDocCache.set(root, cache);
  }
  return cache;
}

export function invalidateDocCache(vaultRoot, relPath = '') {
  const root = path.resolve(vaultRoot);
  const cache = vaultDocCache.get(root);
  if (!cache) return;
  if (!relPath) {
    cache.clear();
    return;
  }
  cache.delete(normalizeRelPath(relPath));
}

export const ALLOWED_FONTS = BUNDLED_FONTS;

export function normalizeRelPath(relPath = '') {
  const cleaned = String(relPath || '')
    .replaceAll('\\', '/')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
  if (!cleaned) return '';
  const parts = cleaned.split('/').filter(Boolean);
  for (const part of parts) {
    if (part === '.' || part === '..' || part.includes('\0')) {
      throw new Error('Geçersiz dosya yolu');
    }
    if (RESERVED_NAMES.has(part)) {
      throw new Error('Sistem klasörüne erişim yasak');
    }
  }
  return parts.join('/');
}

export function safeResolve(vaultRoot, relPath = '', { allowRoot = false } = {}) {
  const root = path.resolve(vaultRoot);
  const normalized = normalizeRelPath(relPath);
  if (!normalized) {
    if (allowRoot) return root;
    throw new Error('Dosya yolu boş olamaz');
  }
  const full = path.resolve(root, normalized);
  if (full !== root && !full.startsWith(root + path.sep)) {
    throw new Error('Klasör dışına erişim engellendi');
  }
  return full;
}

export function sanitizeSegment(name = '') {
  const trimmed = String(name || '')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/\.+$/g, '')
    .trim();
  if (!trimmed || trimmed === '.' || trimmed === '..' || RESERVED_NAMES.has(trimmed)) {
    throw new Error('Geçersiz ad');
  }
  return trimmed.slice(0, 120);
}

export function toPosix(p) {
  return p.split(path.sep).join('/');
}

export function countWords(text = '') {
  const stripped = String(text || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`~\-\[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped) return 0;
  return stripped.split(' ').filter(Boolean).length;
}

export function countChars(text = '') {
  return String(text || '')
    .replace(/<[^>]+>/g, '')
    .replace(/\r/g, '')
    .trim().length;
}

export function formatTurkishDate(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  if (!m) return dateStr;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const dayName = TURKISH_WEEKDAYS[d.getDay()];
  const monthName = TURKISH_MONTH_NAMES[Number(m[2]) - 1];
  return `${Number(m[3])} ${monthName} ${m[1]}, ${dayName}`;
}

export function formatShortTurkishDate(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  if (!m) return dateStr;
  const monthName = TURKISH_MONTH_NAMES[Number(m[2]) - 1];
  return `${Number(m[3])} ${monthName} ${m[1]}`;
}

export function getTodayDateStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function journalPathForDate(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  if (!m) throw new Error('Geçersiz tarih biçimi (YYYY-AA-GG)');
  const monthIdx = Number(m[2]) - 1;
  if (monthIdx < 0 || monthIdx > 11) throw new Error('Geçersiz ay');
  return `Günlükler/${dateStr}.md`;
}

export async function ensureDir(dirPath) {
  await fs.mkdir(dirPath, { recursive: true });
}

export async function pathExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Eski yıl/ay alt klasörleri altındaki ("Günlükler/2026/Aralık/*.md" veya
 * "Günlükler/2026/01-Ocak/*.md") günlük notlarını sürüm geçmişini koruyarak
 * doğrudan "Günlükler/" altına taşır ve boş kalan yıl/ay klasörlerini siler.
 */
async function flattenJournalFolders(vaultRoot) {
  const journalRoot = path.join(vaultRoot, 'Günlükler');
  if (!(await pathExists(journalRoot))) return;

  let movedAny = false;
  async function moveFileToJournalRoot(src, oldRel, fileName) {
    let dstName = fileName;
    let dst = path.join(journalRoot, dstName);
    if (await pathExists(dst)) {
      const ext = path.extname(fileName);
      const base = ext ? fileName.slice(0, -ext.length) : fileName;
      let counter = 2;
      while (await pathExists(dst)) {
        dstName = `${base} (${counter})${ext}`;
        dst = path.join(journalRoot, dstName);
        counter += 1;
      }
    }
    await fs.rename(src, dst);
    movedAny = true;
    const newRel = `Günlükler/${dstName}`;
    const oldHist = historyDirFor(vaultRoot, oldRel);
    const newHist = historyDirFor(vaultRoot, newRel);
    if ((await pathExists(oldHist)) && !(await pathExists(newHist))) {
      await ensureDir(path.dirname(newHist));
      await fs.rename(oldHist, newHist);
    }
  }

  const yearEntries = await fs.readdir(journalRoot, { withFileTypes: true });
  for (const ye of yearEntries) {
    if (!ye.isDirectory() || !/^\d{4}$/.test(ye.name)) continue;
    const yearDir = path.join(journalRoot, ye.name);
    const entries = await fs.readdir(yearDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        await moveFileToJournalRoot(
          path.join(yearDir, entry.name),
          `Günlükler/${ye.name}/${entry.name}`,
          entry.name
        );
        continue;
      }
      if (!entry.isDirectory()) continue;
      const isMonthFolder =
        TURKISH_MONTH_NAMES.includes(entry.name) ||
        /^(0[1-9]|1[0-2])-([A-Za-zÇĞİÖŞÜçğıöşü]+)$/.test(entry.name);
      if (!isMonthFolder) continue;
      const monthDir = path.join(yearDir, entry.name);
      const inner = await fs.readdir(monthDir, { withFileTypes: true });
      for (const file of inner) {
        if (!file.isFile()) continue;
        await moveFileToJournalRoot(
          path.join(monthDir, file.name),
          `Günlükler/${ye.name}/${entry.name}/${file.name}`,
          file.name
        );
      }
      const remainingMonth = await fs.readdir(monthDir);
      if (remainingMonth.length === 0) {
        await fs.rmdir(monthDir);
      }
    }
    const remainingYear = await fs.readdir(yearDir);
    if (remainingYear.length === 0) {
      await fs.rmdir(yearDir);
    }
  }
  if (movedAny) {
    invalidateDocCache(vaultRoot);
  }
}

export async function ensureVaultStructure(vaultRoot, { force = false, skipFolders = [] } = {}) {
  const root = path.resolve(vaultRoot);
  const skipSet = new Set(Array.isArray(skipFolders) ? skipFolders : []);
  const needJournals = !skipSet.has('Günlükler');

  if (!force && initializedVaults.has(root)) {
    const journalOk = !needJournals || (await pathExists(path.join(root, 'Günlükler')));
    if (journalOk) {
      return;
    }
  }
  const isFreshVault =
    !(await pathExists(path.join(root, '.trash'))) &&
    !(await pathExists(path.join(root, 'Günlükler')));

  await ensureDir(root);
  if (needJournals) await ensureDir(path.join(root, 'Günlükler'));
  if (isFreshVault) {
    await ensureDir(path.join(root, 'Yazılar'));
  }
  await ensureDir(path.join(root, '.history'));
  await ensureDir(path.join(root, '.trash'));
  await flattenJournalFolders(root);
  initializedVaults.add(root);
}

export function serializeDoc(meta = {}, body = '') {
  const cleanMeta = {};
  if (meta.title !== undefined && meta.title !== '') cleanMeta.title = String(meta.title);
  if (meta.created) cleanMeta.created = String(meta.created);
  if (meta.updated) cleanMeta.updated = String(meta.updated);
  if (meta.date) cleanMeta.date = String(meta.date);
  if (meta.isJournal) cleanMeta.isJournal = true;
  if (meta.hideTitle) cleanMeta.hideTitle = true;
  if (meta.textAlign && ['left', 'center', 'right', 'justify'].includes(meta.textAlign)) {
    if (meta.textAlign !== 'left') cleanMeta.textAlign = meta.textAlign;
  }
  const safeFont = sanitizeFontName(meta.font);
  if (safeFont) cleanMeta.font = safeFont;
  if (meta.fontSize) cleanMeta.fontSize = Number(meta.fontSize);
  if (meta.lineHeight) cleanMeta.lineHeight = Number(meta.lineHeight);
  if (meta.mood) cleanMeta.mood = String(meta.mood);
  if (Array.isArray(meta.tags) && meta.tags.length > 0) {
    cleanMeta.tags = [...new Set(meta.tags.map((t) => String(t).trim().replace(/^#/, '')).filter(Boolean))];
  }
  const normalizedBody = String(body || '').replace(/\r\n/g, '\n');
  if (Object.keys(cleanMeta).length === 0) {
    return normalizedBody;
  }
  return matter.stringify(normalizedBody, cleanMeta);
}

export function parseDocContent(raw = '', relPath = '') {
  const parsed = matter(raw);
  const fileBase = path.basename(relPath, path.extname(relPath));
  const data = parsed.data || {};
  const isJournal = Boolean(data.isJournal || /^Günlükler\//.test(relPath) || /^\d{4}-\d{2}-\d{2}$/.test(fileBase));
  const dateMatch = /^(\d{4}-\d{2}-\d{2})$/.exec(String(data.date || fileBase));
  const date = dateMatch ? dateMatch[1] : '';

  const tags = Array.isArray(data.tags)
    ? data.tags.map((t) => String(t).trim().replace(/^#/, '')).filter(Boolean)
    : typeof data.tags === 'string' && data.tags.trim()
      ? data.tags.split(',').map((t) => t.trim().replace(/^#/, '')).filter(Boolean)
      : [];

  return {
    meta: {
      title: data.title ? String(data.title) : date ? formatTurkishDate(date) : fileBase,
      created: data.created ? String(data.created) : '',
      updated: data.updated ? String(data.updated) : '',
      date,
      isJournal,
      hideTitle: Boolean(data.hideTitle),
      textAlign: ['left', 'center', 'right', 'justify'].includes(data.textAlign) ? data.textAlign : '',
      font: sanitizeFontName(data.font) || DEFAULT_FONT,
      fontSize: Number(data.fontSize) || 18,
      lineHeight: Number(data.lineHeight) || 1.75,
      mood: data.mood ? String(data.mood) : '',
      tags,
    },
    body: String(parsed.content || '').replace(/\r\n/g, '\n'),
  };
}

export async function readDoc(vaultRoot, relPath) {
  const normalized = normalizeRelPath(relPath);
  const full = safeResolve(vaultRoot, normalized);
  const [raw, stat] = await Promise.all([fs.readFile(full, 'utf8'), fs.stat(full)]);
  const parsed = parseDocContent(raw, normalized);
  if (!parsed.meta.created) parsed.meta.created = stat.birthtime.toISOString();
  if (!parsed.meta.updated) parsed.meta.updated = stat.mtime.toISOString();
  return {
    path: normalized,
    folder: normalized.includes('/') ? path.posix.dirname(normalized) : '',
    fileName: path.posix.basename(normalized),
    raw,
    meta: parsed.meta,
    body: parsed.body,
    wordCount: countWords(parsed.body),
    charCount: countChars(parsed.body),
  };
}

function historyKey(relPath) {
  return crypto.createHash('sha1').update(normalizeRelPath(relPath)).digest('hex').slice(0, 16);
}

function historyDirFor(vaultRoot, relPath) {
  return path.join(vaultRoot, '.history', historyKey(relPath));
}

export async function listHistory(vaultRoot, relPath) {
  const dir = historyDirFor(vaultRoot, relPath);
  if (!(await pathExists(dir))) return [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const versions = [];
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith('.json')) continue;
    try {
      const data = JSON.parse(await fs.readFile(path.join(dir, e.name), 'utf8'));
      versions.push({
        id: e.name.replace(/\.json$/, ''),
        timestamp: data.timestamp,
        reason: data.reason || 'Otomatik kayıt',
        wordCount: data.wordCount || 0,
        title: data.meta?.title || '',
        preview: String(data.body || '').replace(/\s+/g, ' ').trim().slice(0, 120),
      });
    } catch {
      // bozuk snapshot dosyasını atla
    }
  }
  versions.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
  return versions;
}

export async function getHistoryVersion(vaultRoot, relPath, versionId) {
  const safeId = sanitizeSegment(versionId);
  const file = path.join(historyDirFor(vaultRoot, relPath), `${safeId}.json`);
  if (!(await pathExists(file))) throw new Error('Sürüm bulunamadı');
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

export async function maybeSaveSnapshot(vaultRoot, relPath, prevDoc, nextBody, { force = false, reason = 'Otomatik kayıt' } = {}) {
  if (!prevDoc) return null;
  const prevTrim = String(prevDoc.body || '').trim();
  const nextTrim = String(nextBody || '').trim();
  if (!force && prevTrim === nextTrim) return null;
  if (!force && prevTrim.length === 0) return null;

  const dir = historyDirFor(vaultRoot, relPath);
  await ensureDir(dir);

  if (!force) {
    const existing = await listHistory(vaultRoot, relPath);
    if (existing.length > 0) {
      const lastTs = Date.parse(existing[0].timestamp || '');
      if (Number.isFinite(lastTs) && Date.now() - lastTs < SNAPSHOT_INTERVAL_MS) {
        return null;
      }
      if (existing[0].wordCount === countWords(prevTrim) && existing[0].preview === prevTrim.replace(/\s+/g, ' ').slice(0, 120)) {
        return null;
      }
    }
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const id = `${stamp}-${crypto.randomBytes(2).toString('hex')}`;
  const snapshot = {
    id,
    path: normalizeRelPath(relPath),
    timestamp: new Date().toISOString(),
    reason,
    meta: prevDoc.meta,
    body: prevDoc.body,
    wordCount: countWords(prevDoc.body),
  };
  await fs.writeFile(path.join(dir, `${id}.json`), JSON.stringify(snapshot, null, 2), 'utf8');

  // En fazla MAX_HISTORY_VERSIONS tut
  const all = await listHistory(vaultRoot, relPath);
  if (all.length > MAX_HISTORY_VERSIONS) {
    const toRemove = all.slice(MAX_HISTORY_VERSIONS);
    await Promise.all(
      toRemove.map((v) => fs.rm(path.join(dir, `${v.id}.json`), { force: true }))
    );
  }
  return snapshot;
}

export async function writeDoc(vaultRoot, relPath, { meta = {}, body = '', forceSnapshot = false, snapshotReason = 'Anlık görüntü' } = {}) {
  const normalized = normalizeRelPath(relPath);
  const full = safeResolve(vaultRoot, normalized);
  await ensureDir(path.dirname(full));

  let prevDoc = null;
  if (await pathExists(full)) {
    prevDoc = await readDoc(vaultRoot, normalized);
    await maybeSaveSnapshot(vaultRoot, normalized, prevDoc, body, {
      force: forceSnapshot,
      reason: forceSnapshot ? snapshotReason : 'Otomatik kayıt',
    });
  }

  const nowIso = new Date().toISOString();
  const mergedMeta = {
    ...(prevDoc?.meta || {}),
    ...(meta || {}),
    created: meta?.created || prevDoc?.meta?.created || nowIso,
    updated: nowIso,
  };

  if (!mergedMeta.title) {
    mergedMeta.title = mergedMeta.isJournal && mergedMeta.date
      ? formatTurkishDate(mergedMeta.date)
      : (mergedMeta.hideTitle ? 'Serbest Yazı' : 'Adsız Yazı');
  }

  const content = serializeDoc(mergedMeta, body);
  await fs.writeFile(full, content, 'utf8');
  invalidateDocCache(vaultRoot, normalized);
  return readDoc(vaultRoot, normalized);
}

async function migrateDocHistory(vaultRoot, oldRel, newRel) {
  const oldHist = historyDirFor(vaultRoot, oldRel);
  const newHist = historyDirFor(vaultRoot, newRel);
  if (oldHist === newHist) return;
  if (await pathExists(oldHist)) {
    await ensureDir(path.dirname(newHist));
    await fs.rm(newHist, { recursive: true, force: true });
    await fs.rename(oldHist, newHist);
  }
}

async function listMdFilesRelative(absDir, relPrefix = '') {
  const results = [];
  if (!(await pathExists(absDir))) return results;
  const entries = await fs.readdir(absDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.') || RESERVED_NAMES.has(entry.name)) continue;
    const childRel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    const childAbs = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      const nested = await listMdFilesRelative(childAbs, childRel);
      results.push(...nested);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      results.push(childRel);
    }
  }
  return results;
}

function splitFrontmatterRaw(raw = '') {
  const m = /^(---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$))([\s\S]*)$/.exec(String(raw || ''));
  if (!m) return { head: '', body: String(raw || '') };
  return { head: m[1], body: m[2] };
}

function rewriteWikiLinksInBody(body = '', movedPairs = [], existingBasenames = new Set()) {
  if (!movedPairs.length || !body.includes('[[')) {
    return { body, count: 0 };
  }

  const byFullNorm = new Map();
  const baseCandidates = new Map();
  for (const pair of movedPairs) {
    byFullNorm.set(trNorm(pair.from), pair);
    const oldBase = trNorm(path.posix.basename(pair.from));
    const newBase = trNorm(path.posix.basename(pair.to));
    if (oldBase && oldBase !== newBase) {
      if (baseCandidates.has(oldBase)) {
        baseCandidates.set(oldBase, null);
      } else {
        baseCandidates.set(oldBase, pair);
      }
    }
  }

  const byBaseNorm = new Map();
  for (const [oldBase, pair] of baseCandidates.entries()) {
    if (pair && !existingBasenames.has(oldBase)) {
      byBaseNorm.set(oldBase, pair);
    }
  }

  let count = 0;
  let inFence = false;
  const lines = body.split('\n');
  const nextLines = lines.map((line) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      return line;
    }
    if (inFence || !line.includes('[[')) return line;

    return line.replace(/\[\[([^\]|]+)(\|([^\]]+))?\]\]/g, (full, rawTarget, pipePart, label) => {
      const trimmed = String(rawTarget || '').trim();
      if (!trimmed) return full;
      const hadExt = /\.md$/i.test(trimmed);
      const norm = trNorm(trimmed);

      let hit = byFullNorm.get(norm);
      let matchedByBase = false;
      if (!hit && !trimmed.includes('/')) {
        hit = byBaseNorm.get(norm);
        matchedByBase = Boolean(hit);
      }
      if (!hit) return full;

      let nextTarget;
      if (matchedByBase) {
        const newBase = path.posix.basename(hit.to);
        nextTarget = hadExt ? newBase : newBase.replace(/\.md$/i, '');
      } else {
        nextTarget = hadExt ? hit.to : hit.to.replace(/\.md$/i, '');
      }

      if (nextTarget === trimmed) return full;
      count += 1;
      return pipePart !== undefined ? `[[${nextTarget}|${label}]]` : `[[${nextTarget}]]`;
    });
  });

  return { body: nextLines.join('\n'), count };
}

async function updateWikiLinksAfterMove(vaultRoot, movedPairs = []) {
  if (!movedPairs.length) return { updatedLinksCount: 0, updatedLinkDocs: [] };

  const allMdRel = await listMdFilesRelative(vaultRoot);
  const existingBasenames = new Set(allMdRel.map((rel) => trNorm(path.posix.basename(rel))));
  const updatedLinkDocs = [];
  let updatedLinksCount = 0;

  for (const rel of allMdRel) {
    const abs = safeResolve(vaultRoot, rel);
    try {
      const raw = await fs.readFile(abs, 'utf8');
      if (!raw.includes('[[')) continue;
      const { head, body } = splitFrontmatterRaw(raw);
      const { body: nextBody, count } = rewriteWikiLinksInBody(body, movedPairs, existingBasenames);
      if (count > 0 && nextBody !== body) {
        await fs.writeFile(abs, head + nextBody, 'utf8');
        invalidateDocCache(vaultRoot, rel);
        updatedLinksCount += count;
        updatedLinkDocs.push(rel);
      }
    } catch {
      // okunamayan dosyayı atla
    }
  }

  return { updatedLinksCount, updatedLinkDocs };
}

export async function createFolder(vaultRoot, parentRel, name) {
  const safeName = sanitizeSegment(name);
  const parent = normalizeRelPath(parentRel);
  const targetRel = parent ? `${parent}/${safeName}` : safeName;
  const full = safeResolve(vaultRoot, targetRel);
  await ensureDir(full);
  return { path: targetRel, name: safeName };
}

export async function moveEntry(vaultRoot, fromRel, toFolderRel, newName) {
  const srcNorm = normalizeRelPath(fromRel);
  const srcFull = safeResolve(vaultRoot, srcNorm);
  if (!(await pathExists(srcFull))) throw new Error('Kaynak bulunamadı');

  const stat = await fs.stat(srcFull);
  const isDir = stat.isDirectory();
  if (isDir && isSystemFolder(srcNorm)) {
    throw new Error('Sistem klasörü taşınamaz veya yeniden adlandırılamaz');
  }

  const folderNorm = toFolderRel !== undefined ? normalizeRelPath(toFolderRel) : (srcNorm.includes('/') ? path.posix.dirname(srcNorm) : '');

  let targetName;
  if (newName !== undefined && String(newName).trim()) {
    const clean = sanitizeSegment(newName);
    targetName = isDir ? clean : clean.toLowerCase().endsWith('.md') ? clean : `${clean}.md`;
  } else {
    targetName = path.posix.basename(srcNorm);
  }

  const destNorm = folderNorm ? `${folderNorm}/${targetName}` : targetName;
  if (destNorm === srcNorm) {
    return { from: srcNorm, path: destNorm, moved: false, isDir, updatedLinksCount: 0, updatedLinkDocs: [] };
  }
  if (isDir && destNorm.startsWith(srcNorm + '/')) {
    throw new Error('Klasör kendi içine taşınamaz');
  }

  const destFull = safeResolve(vaultRoot, destNorm);
  if (await pathExists(destFull)) {
    throw new Error('Hedef konumda aynı adda bir dosya veya klasör zaten var');
  }
  await ensureDir(path.dirname(destFull));
  await fs.rename(srcFull, destFull);

  // Taşınan belge(ler)in sürüm geçmişini ve [[wiki-link]] referanslarını güncelle
  const movedDocPairs = [];
  if (!isDir) {
    if (destNorm.toLowerCase().endsWith('.md')) {
      movedDocPairs.push({ from: srcNorm, to: destNorm });
    }
    await migrateDocHistory(vaultRoot, srcNorm, destNorm);
    invalidateDocCache(vaultRoot, srcNorm);
    invalidateDocCache(vaultRoot, destNorm);
  } else {
    const innerMd = await listMdFilesRelative(destFull);
    for (const subRel of innerMd) {
      const oldRel = `${srcNorm}/${subRel}`;
      const newRel = `${destNorm}/${subRel}`;
      movedDocPairs.push({ from: oldRel, to: newRel });
      await migrateDocHistory(vaultRoot, oldRel, newRel);
    }
    invalidateDocCache(vaultRoot);
  }

  const { updatedLinksCount, updatedLinkDocs } = await updateWikiLinksAfterMove(vaultRoot, movedDocPairs);
  return { from: srcNorm, path: destNorm, moved: true, isDir, updatedLinksCount, updatedLinkDocs };
}

export async function moveToTrash(vaultRoot, relPath, { force = false } = {}) {
  const normalized = normalizeRelPath(relPath);
  const full = safeResolve(vaultRoot, normalized);
  if (!(await pathExists(full))) throw new Error('Silinecek öğe bulunamadı');

  const stat = await fs.stat(full);
  if (stat.isDirectory() && !force && isSystemFolder(normalized)) {
    throw new Error('Sistem klasörünü silmek yasak');
  }

  const trashDir = path.join(vaultRoot, '.trash');
  await ensureDir(trashDir);

  const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`;
  const itemName = path.basename(full);
  const storedPath = path.join(trashDir, `${id}__${itemName}`);
  await fs.rename(full, storedPath);

  if (stat.isDirectory()) {
    invalidateDocCache(vaultRoot);
  } else {
    invalidateDocCache(vaultRoot, normalized);
  }

  const meta = {
    id,
    originalPath: normalized,
    name: itemName,
    type: stat.isDirectory() ? 'folder' : 'doc',
    deletedAt: new Date().toISOString(),
    storedName: path.basename(storedPath),
  };
  await fs.writeFile(path.join(trashDir, `${id}.meta.json`), JSON.stringify(meta, null, 2), 'utf8');
  return meta;
}

export async function permanentlyDeleteEntry(vaultRoot, relPath, { force = false } = {}) {
  const normalized = normalizeRelPath(relPath);
  const full = safeResolve(vaultRoot, normalized);
  if (!(await pathExists(full))) throw new Error('Silinecek öğe bulunamadı');

  const stat = await fs.stat(full);
  if (stat.isDirectory() && !force && isSystemFolder(normalized)) {
    throw new Error('Sistem klasörünü silmek yasak');
  }

  await fs.rm(full, { recursive: true, force: true });
  if (stat.isDirectory()) {
    invalidateDocCache(vaultRoot);
  } else {
    invalidateDocCache(vaultRoot, normalized);
  }
  return {
    deleted: true,
    permanent: true,
    path: normalized,
    type: stat.isDirectory() ? 'folder' : 'doc',
  };
}

export async function listTrash(vaultRoot) {
  const trashDir = path.join(vaultRoot, '.trash');
  if (!(await pathExists(trashDir))) return [];
  const entries = await fs.readdir(trashDir, { withFileTypes: true });
  const items = [];
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith('.meta.json')) continue;
    try {
      const meta = JSON.parse(await fs.readFile(path.join(trashDir, e.name), 'utf8'));
      items.push(meta);
    } catch {
      // bozuk meta kaydını atla
    }
  }
  items.sort((a, b) => (b.deletedAt || '').localeCompare(a.deletedAt || ''));
  return items;
}

export async function restoreFromTrash(vaultRoot, id) {
  const safeId = sanitizeSegment(id);
  const trashDir = path.join(vaultRoot, '.trash');
  const metaFile = path.join(trashDir, `${safeId}.meta.json`);
  if (!(await pathExists(metaFile))) throw new Error('Çöp kutusu öğesi bulunamadı');
  const meta = JSON.parse(await fs.readFile(metaFile, 'utf8'));
  const storedPath = path.join(trashDir, meta.storedName);
  if (!(await pathExists(storedPath))) throw new Error('Dosya çöp kutusunda bulunamadı');

  let targetRel = normalizeRelPath(meta.originalPath);
  let targetFull = safeResolve(vaultRoot, targetRel);
  if (await pathExists(targetFull)) {
    const ext = meta.type === 'doc' ? path.extname(targetRel) : '';
    const base = ext ? targetRel.slice(0, -ext.length) : targetRel;
    targetRel = `${base} (kurtarılan)${ext}`;
    targetFull = safeResolve(vaultRoot, targetRel);
  }
  await ensureDir(path.dirname(targetFull));
  await fs.rename(storedPath, targetFull);
  await fs.rm(metaFile, { force: true });
  invalidateDocCache(vaultRoot);
  return { path: targetRel, type: meta.type };
}

export async function purgeTrashItem(vaultRoot, id = '') {
  const trashDir = path.join(vaultRoot, '.trash');
  if (!(await pathExists(trashDir))) return { purged: 0 };

  if (!id) {
    const items = await listTrash(vaultRoot);
    await fs.rm(trashDir, { recursive: true, force: true });
    await ensureDir(trashDir);
    return { purged: items.length };
  }

  const safeId = sanitizeSegment(id);
  const metaFile = path.join(trashDir, `${safeId}.meta.json`);
  if (!(await pathExists(metaFile))) throw new Error('Çöp kutusu öğesi bulunamadı');
  const meta = JSON.parse(await fs.readFile(metaFile, 'utf8'));
  await fs.rm(path.join(trashDir, meta.storedName), { recursive: true, force: true });
  await fs.rm(metaFile, { force: true });
  return { purged: 1 };
}

function makeDocPreview(body = '') {
  return String(body || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/[#>*_`~\[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

export async function scanVault(vaultRoot, { folderOrder = {}, skipFolders = [] } = {}) {
  await ensureVaultStructure(vaultRoot, { skipFolders });
  const docCache = getVaultCache(vaultRoot);
  const seenDocs = new Set();
  const cacheStats = { hits: 0, misses: 0 };
  const tagCounts = new Map();
  const journalDates = new Set();
  const allDocs = [];
  const allFolders = [];

  async function walk(absDir, relDir) {
    const entries = await fs.readdir(absDir, { withFileTypes: true });
    const customOrder = Array.isArray(folderOrder?.[relDir]) ? folderOrder[relDir] : null;
    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      if (a.isDirectory() && b.isDirectory()) {
        if (customOrder && customOrder.length > 0) {
          const ia = customOrder.indexOf(a.name);
          const ib = customOrder.indexOf(b.name);
          if (ia !== -1 && ib !== -1) return ia - ib;
          if (ia !== -1) return -1;
          if (ib !== -1) return 1;
        }
        if (!relDir) {
          const rootOrder = { 'Günlükler': 0, 'Yazılar': 1 };
          const oa = rootOrder[a.name] ?? 99;
          const ob = rootOrder[b.name] ?? 99;
          if (oa !== ob) return oa - ob;
        }
        // Yılları yeniden eskiye sırala (2026 -> 2025)
        if (/^\d{4}$/.test(a.name) && /^\d{4}$/.test(b.name)) {
          return Number(b.name) - Number(a.name);
        }
        // Türkçe ay klasörlerini kronolojik sırala (Ocak -> Aralık)
        const ma = TURKISH_MONTH_NAMES.indexOf(a.name);
        const mb = TURKISH_MONTH_NAMES.indexOf(b.name);
        if (ma !== -1 && mb !== -1) {
          return ma - mb;
        }
      }
      if (relDir === 'Günlükler' && !a.isDirectory() && !b.isDirectory()) {
        return b.name.localeCompare(a.name, 'tr');
      }
      return a.name.localeCompare(b.name, 'tr');
    });

    const children = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.') || RESERVED_NAMES.has(entry.name)) continue;
      const childRel = relDir ? `${relDir}/${entry.name}` : entry.name;
      const childAbs = path.join(absDir, entry.name);
      if (entry.isDirectory()) {
        allFolders.push(childRel);
        const subChildren = await walk(childAbs, childRel);
        const directNoteCount = subChildren.reduce((acc, c) => acc + (c.type === 'doc' ? 1 : 0), 0);
        const nestedNoteCount = subChildren.reduce((acc, c) => acc + (c.type === 'folder' ? (c.noteCount || 0) : 0), 0);
        const hasSubfolders = subChildren.some((c) => c.type === 'folder');
        children.push({
          type: 'folder',
          name: entry.name,
          path: childRel,
          isSystem: isSystemFolder(childRel),
          directNoteCount,
          noteCount: directNoteCount + nestedNoteCount,
          hasSubfolders,
          children: subChildren,
        });
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        try {
          seenDocs.add(childRel);
          const stat = await fs.stat(childAbs);
          const cached = docCache.get(childRel);
          let summary;
          let body;
          if (
            cached &&
            cached.mtimeMs === stat.mtimeMs &&
            cached.ctimeMs === stat.ctimeMs &&
            cached.size === stat.size &&
            cached.ino === stat.ino &&
            cached.summary?.created !== undefined &&
            cached.summary?.preview !== undefined
          ) {
            cacheStats.hits += 1;
            summary = cached.summary;
            body = cached.body;
          } else {
            cacheStats.misses += 1;
            const raw = await fs.readFile(childAbs, 'utf8');
            const parsed = parseDocContent(raw, childRel);
            const wc = countWords(parsed.body);
            const updated = parsed.meta.updated || stat.mtime.toISOString();
            const created = parsed.meta.created || stat.birthtime.toISOString();
            const preview = makeDocPreview(parsed.body);
            summary = {
              type: 'doc',
              name: entry.name,
              path: childRel,
              folder: relDir,
              title: parsed.meta.title,
              date: parsed.meta.date,
              isJournal: parsed.meta.isJournal,
              mood: parsed.meta.mood,
              tags: parsed.meta.tags,
              font: parsed.meta.font,
              created,
              updated,
              wordCount: wc,
              preview,
            };
            body = parsed.body;
            docCache.set(childRel, {
              mtimeMs: stat.mtimeMs,
              ctimeMs: stat.ctimeMs,
              size: stat.size,
              ino: stat.ino,
              summary,
              body,
            });
          }

          children.push(summary);
          allDocs.push({ ...summary, body });

          for (const t of summary.tags) {
            tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
          }
          if (summary.isJournal && summary.date && summary.wordCount > 0) {
            journalDates.add(summary.date);
          }
        } catch {
          // okunamayan dosyayı atla
        }
      }
    }
    return children;
  }

  const tree = await walk(vaultRoot, '');
  for (const cachedKey of docCache.keys()) {
    if (!seenDocs.has(cachedKey)) docCache.delete(cachedKey);
  }
  const today = getTodayDateStr();

  // Günlük yazma serisi (streak): bugün veya dünden geriye ardışık günler
  const allWrittenDates = new Set(journalDates);
  let todayWords = 0;
  for (const doc of allDocs) {
    const docDate = doc.date || (doc.updated ? doc.updated.slice(0, 10) : '');
    if (docDate === today) todayWords += doc.wordCount;
    if (doc.date && doc.wordCount > 0) allWrittenDates.add(doc.date);
  }

  function shiftDate(dateStr, deltaDays) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() + deltaDays);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }

  let streak = 0;
  let cursor = allWrittenDates.has(today) ? today : shiftDate(today, -1);
  while (allWrittenDates.has(cursor)) {
    streak += 1;
    cursor = shiftDate(cursor, -1);
  }

  const tags = [...tagCounts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'tr'));

  const trashItems = await listTrash(vaultRoot);

  return {
    tree,
    folders: allFolders,
    tags,
    journalDates: [...journalDates].sort(),
    stats: {
      totalDocs: allDocs.length,
      totalWords: allDocs.reduce((acc, d) => acc + d.wordCount, 0),
      todayWords,
      streak,
      trashCount: trashItems.length,
    },
    allDocs,
    cacheStats,
  };
}

function trNorm(s = '') {
  return String(s || '').trim().replace(/\.md$/i, '').toLocaleLowerCase('tr');
}

export async function findBacklinks(vaultRoot, targetRelPath) {
  const normalized = normalizeRelPath(targetRelPath);
  const targetDoc = await readDoc(vaultRoot, normalized);
  const targetPathNoExt = normalized.replace(/\.md$/i, '');
  const targetKeys = new Set([
    trNorm(normalized),
    trNorm(targetPathNoExt),
    trNorm(path.posix.basename(targetPathNoExt)),
    trNorm(targetDoc.meta?.title || ''),
  ].filter(Boolean));

  const { allDocs } = await scanVault(vaultRoot);
  const backlinks = [];
  const wikiRe = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;

  for (const doc of allDocs) {
    if (doc.path === normalized) continue;
    let matched = false;
    let matchIdx = -1;
    wikiRe.lastIndex = 0;
    let m;
    while ((m = wikiRe.exec(doc.body)) !== null) {
      const rawTarget = String(m[1] || '').trim();
      const rawNoExt = rawTarget.replace(/\.md$/i, '');
      const keySet = [
        trNorm(rawTarget),
        trNorm(rawNoExt),
        trNorm(path.posix.basename(rawNoExt)),
      ];
      if (keySet.some((k) => k && targetKeys.has(k))) {
        matched = true;
        matchIdx = m.index;
        break;
      }
    }
    if (matched) {
      const start = Math.max(0, matchIdx - 42);
      const end = Math.min(doc.body.length, matchIdx + 72);
      const snippet = (start > 0 ? '…' : '') +
        doc.body.slice(start, end).replace(/\s+/g, ' ').replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2').replace(/\[\[([^\]]+)\]\]/g, '$1').trim() +
        (end < doc.body.length ? '…' : '');
      backlinks.push({
        path: doc.path,
        title: doc.title,
        folder: doc.folder,
        date: doc.date,
        isJournal: doc.isJournal,
        snippet,
      });
    }
  }
  backlinks.sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.title.localeCompare(b.title, 'tr'));
  return backlinks;
}

export async function searchVault(vaultRoot, { q = '', tag = '' } = {}) {
  const { allDocs } = await scanVault(vaultRoot);
  const query = String(q || '').trim().toLocaleLowerCase('tr');
  const tagFilter = String(tag || '').trim().replace(/^#/, '').toLocaleLowerCase('tr');

  const results = [];
  for (const doc of allDocs) {
    if (tagFilter && !doc.tags.some((t) => t.toLocaleLowerCase('tr') === tagFilter)) {
      continue;
    }
    const titleLower = doc.title.toLocaleLowerCase('tr');
    const bodyLower = doc.body.toLocaleLowerCase('tr');
    const pathLower = doc.path.toLocaleLowerCase('tr');
    const tagsLower = doc.tags.join(' ').toLocaleLowerCase('tr');

    if (query) {
      const inTitle = titleLower.includes(query);
      const inBody = bodyLower.includes(query);
      const inPath = pathLower.includes(query);
      const inTags = tagsLower.includes(query);
      if (!inTitle && !inBody && !inPath && !inTags) continue;

      let snippet = '';
      if (inBody) {
        const idx = bodyLower.indexOf(query);
        const start = Math.max(0, idx - 48);
        const end = Math.min(doc.body.length, idx + query.length + 72);
        snippet = (start > 0 ? '…' : '') +
          doc.body.slice(start, end).replace(/\s+/g, ' ').trim() +
          (end < doc.body.length ? '…' : '');
      } else {
        snippet = doc.body.replace(/\s+/g, ' ').trim().slice(0, 110);
      }

      results.push({
        path: doc.path,
        folder: doc.folder,
        title: doc.title,
        date: doc.date,
        isJournal: doc.isJournal,
        mood: doc.mood,
        tags: doc.tags,
        updated: doc.updated,
        wordCount: doc.wordCount,
        snippet,
        score: (inTitle ? 10 : 0) + (inTags ? 6 : 0) + (inPath ? 4 : 0) + (inBody ? 2 : 0),
      });
    } else {
      results.push({
        path: doc.path,
        folder: doc.folder,
        title: doc.title,
        date: doc.date,
        isJournal: doc.isJournal,
        mood: doc.mood,
        tags: doc.tags,
        updated: doc.updated,
        wordCount: doc.wordCount,
        snippet: doc.body.replace(/\s+/g, ' ').trim().slice(0, 110),
        score: 0,
      });
    }
  }

  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (b.updated || '').localeCompare(a.updated || '');
  });
  return results.slice(0, 60);
}

export async function collectDocsInFolder(vaultRoot, folderRel = '') {
  const normalized = normalizeRelPath(folderRel);
  const absDir = safeResolve(vaultRoot, normalized, { allowRoot: true });
  const stat = await fs.stat(absDir);
  if (!stat.isDirectory()) throw new Error('Belirtilen yol bir klasör değil');

  const docs = [];
  async function walk(curAbs, curRel) {
    const entries = await fs.readdir(curAbs, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    for (const e of entries) {
      if (e.name.startsWith('.') || RESERVED_NAMES.has(e.name)) continue;
      const nextRel = curRel ? `${curRel}/${e.name}` : e.name;
      const nextAbs = path.join(curAbs, e.name);
      if (e.isDirectory()) {
        await walk(nextAbs, nextRel);
      } else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) {
        docs.push(await readDoc(vaultRoot, nextRel));
      }
    }
  }
  await walk(absDir, normalized);
  docs.sort((a, b) => {
    if (a.meta.date && b.meta.date) return a.meta.date.localeCompare(b.meta.date);
    return a.path.localeCompare(b.path, 'tr');
  });
  return docs;
}
