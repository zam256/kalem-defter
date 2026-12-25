/**
 * Özelleştirilebilir klavye kısayolları motoru.
 * Türkçe klavye düzeniyle (KeyA..KeyZ / e.code fallback) uyumlu çalışır.
 */

export const SHORTCUT_DEFS = [
  // Genel
  { id: 'quickSearch', group: 'Genel', label: 'Hızlı Arama & Geçiş', defaultCombo: 'Ctrl+K' },
  { id: 'quickCapture', group: 'Genel', label: 'Hızlı Yakala (Gelen Kutusu)', defaultCombo: 'Ctrl+Shift+N' },
  { id: 'todayJournal', group: 'Genel', label: 'Bugünün Günlüğü', defaultCombo: 'Ctrl+Shift+J' },
  { id: 'newNote', group: 'Genel', label: 'Yeni Not Oluştur', defaultCombo: 'Ctrl+Alt+N' },
  { id: 'insertLinkedNote', group: 'Genel', label: 'İçinde Bağlı Yeni Not Oluştur', defaultCombo: 'Ctrl+Alt+B' },
  { id: 'zenMode', group: 'Genel', label: 'Odak (Zen) Modu', defaultCombo: 'Ctrl+Shift+F' },
  { id: 'toggleReadMode', group: 'Genel', label: 'Okuma Modu / A4 Yaz', defaultCombo: 'Ctrl+Shift+R' },
  { id: 'save', group: 'Genel', label: 'Kaydet', defaultCombo: 'Ctrl+S' },

  // Biçimlendirme
  { id: 'bold', group: 'Biçimlendirme', label: 'Kalın', defaultCombo: 'Ctrl+B' },
  { id: 'italic', group: 'Biçimlendirme', label: 'İtalik', defaultCombo: 'Ctrl+I' },
  { id: 'boldItalic', group: 'Biçimlendirme', label: 'Kalın İtalik', defaultCombo: 'Ctrl+Shift+B' },
  { id: 'light', group: 'Biçimlendirme', label: 'İnce (Light)', defaultCombo: 'Ctrl+Shift+L' },
  { id: 'underline', group: 'Biçimlendirme', label: 'Altı Çizili', defaultCombo: 'Ctrl+U' },
  { id: 'highlight', group: 'Biçimlendirme', label: 'Altın Kehribar Vurgu', defaultCombo: 'Ctrl+Shift+H' },
];

export const DEFAULT_SHORTCUTS = Object.fromEntries(
  SHORTCUT_DEFS.map((d) => [d.id, d.defaultCombo])
);

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph']);

function normalizeKeyToken(e) {
  const k = e.key || '';
  if (k === ' ') return 'Space';
  if (/^F([1-9]|1[0-2])$/i.test(k)) return k.toUpperCase();
  if (['Enter', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(k)) {
    return k;
  }
  // Türkçe klavye ve CapsLock uyumu için KeyA..KeyZ ve Digit0..Digit9 kodlarına öncelik ver
  if (e.code && /^Key[A-Z]$/.test(e.code)) {
    return e.code.slice(3).toUpperCase();
  }
  if (e.code && /^Digit[0-9]$/.test(e.code)) {
    return e.code.slice(5);
  }
  if (k.length === 1) {
    return k.toLocaleUpperCase('tr');
  }
  return k;
}

/**
 * KeyboardEvent nesnesini standart "Ctrl+Shift+K" dizisine çevirir.
 * Tek başına değiştirici tuşsa null döndürür.
 */
export function eventToCombo(e) {
  if (!e || MODIFIER_KEYS.has(e.key)) return null;
  const parts = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  const keyTok = normalizeKeyToken(e);
  if (!keyTok) return null;
  // Tek başına normal harf/sayı kısayol olamaz (yazmayı bozar); F tuşları serbest
  if (parts.length === 0 && !/^F([1-9]|1[0-2])$/.test(keyTok)) {
    return null;
  }
  parts.push(keyTok);
  return parts.join('+');
}

export function matchesShortcut(e, comboStr) {
  if (!comboStr || typeof comboStr !== 'string') return false;
  const tokens = comboStr.split('+').map((t) => t.trim()).filter(Boolean);
  if (!tokens.length) return false;

  const needCtrl = tokens.some((t) => t.toLowerCase() === 'ctrl' || t.toLowerCase() === 'cmd');
  const needAlt = tokens.some((t) => t.toLowerCase() === 'alt');
  const needShift = tokens.some((t) => t.toLowerCase() === 'shift');
  const mainKey = tokens.find((t) => !['ctrl', 'cmd', 'alt', 'shift'].includes(t.toLowerCase()));
  if (!mainKey) return false;

  const hasCtrl = Boolean(e.ctrlKey || e.metaKey);
  if (hasCtrl !== needCtrl) return false;
  if (Boolean(e.altKey) !== needAlt) return false;
  if (Boolean(e.shiftKey) !== needShift) return false;

  const pressed = normalizeKeyToken(e);
  return pressed.toLocaleUpperCase('tr') === mainKey.toLocaleUpperCase('tr');
}

export function resolveShortcuts(overrides = {}) {
  const result = { ...DEFAULT_SHORTCUTS };
  if (overrides && typeof overrides === 'object') {
    for (const def of SHORTCUT_DEFS) {
      const v = overrides[def.id];
      if (typeof v === 'string') {
        result[def.id] = v.trim();
      }
    }
  }
  return result;
}
