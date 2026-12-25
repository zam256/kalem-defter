import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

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

const BUNDLED_FONT_LOWER = new Set(BUNDLED_FONTS.map((f) => f.toLowerCase()));
const FONT_NAME_RE = /^[\p{L}\p{N} ._\-+&]{1,100}$/u;
const RESERVED_CSS_KEYWORDS = /^(inherit|initial|unset|revert|revert-layer)$/i;

let cachedSystemFonts = null;

export function sanitizeFontName(raw = '') {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  const cleaned = String(raw).trim().replace(/\s+/g, ' ');
  if (!cleaned || cleaned.length > 100) return '';
  if (!FONT_NAME_RE.test(cleaned)) return '';
  if (RESERVED_CSS_KEYWORDS.test(cleaned)) return '';
  return cleaned;
}

export function isValidFontName(raw = '') {
  return Boolean(sanitizeFontName(raw));
}

function normalizeAndFilterFonts(rawNames) {
  const seen = new Set();
  const out = [];
  for (const raw of rawNames) {
    const clean = sanitizeFontName(raw);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (BUNDLED_FONT_LOWER.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  out.sort((a, b) => a.localeCompare(b, 'tr', { sensitivity: 'base' }));
  return out;
}

function collectMacFontNames(stdout) {
  const names = [];
  const data = JSON.parse(stdout || '{}');
  const items = Array.isArray(data?.SPFontsDataType) ? data.SPFontsDataType : [];
  for (const item of items) {
    if (Array.isArray(item?.typefaces)) {
      for (const tf of item.typefaces) {
        if (tf?.family) names.push(tf.family);
      }
    }
    if (item?._name) names.push(item._name);
  }
  return names;
}

export async function listSystemFonts({ forceRefresh = false } = {}) {
  if (!forceRefresh && Array.isArray(cachedSystemFonts)) {
    return cachedSystemFonts;
  }

  let rawNames = [];
  const execOpts = { timeout: 8000, maxBuffer: 16 * 1024 * 1024 };

  try {
    if (process.platform === 'win32') {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Add-Type -AssemblyName System.Drawing; (New-Object System.Drawing.Text.InstalledFontCollection).Families | ForEach-Object { $_.Name }',
        ],
        execOpts
      );
      rawNames = String(stdout || '').split(/\r?\n/);
    } else if (process.platform === 'darwin') {
      const { stdout } = await execFileAsync(
        'system_profiler',
        ['SPFontsDataType', '-json'],
        execOpts
      );
      rawNames = collectMacFontNames(stdout);
    } else {
      const { stdout } = await execFileAsync('fc-list', [':', 'family'], execOpts);
      for (const line of String(stdout || '').split(/\r?\n/)) {
        for (const part of line.split(',')) {
          rawNames.push(part);
        }
      }
    }
  } catch {
    rawNames = [];
  }

  cachedSystemFonts = normalizeAndFilterFonts(rawNames);
  return cachedSystemFonts;
}
