/**
 * Hazır günlük ve yazı şablonları.
 * Tarih yer tutucuları ({{tarih}}, {{saat}}, {{gun}}) sunucuda doldurulur.
 */

export const DEFAULT_TEMPLATES = [
  {
    id: 'serbest',
    name: 'Serbest Yazı',
    description: 'Başlıksız, tertemiz boş bir A4 kâğıdı. Doğrudan yazmaya başla.',
    category: 'Genel',
    mood: '',
    tags: [],
    hideTitle: true,
    isBuiltin: true,
    content: '',
  },
  {
    id: 'sabah',
    name: 'Sabah Sayfaları',
    description: 'Güne zihni boşaltarak ve 3 net odak seçerek başla.',
    category: 'Günlük',
    mood: 'Sakin',
    tags: ['günlük', 'sabah'],
    hideTitle: false,
    isBuiltin: true,
    content: `## Zihnimden Geçenler

Şu an aklımda ne var?

## Bugünün 3 Odağı

- [ ] Birinci öncelik
- [ ] İkinci öncelik
- [ ] Üçüncü öncelik

## Niyet ve Şükran

> Bugün kendime ve güne dair küçük bir not...
`,
  },
  {
    id: 'aksam',
    name: 'Akşam Değerlendirmesi',
    description: 'Günü kapatırken neler olduğunu ve öğrendiklerini toparla.',
    category: 'Günlük',
    mood: 'Düşünceli',
    tags: ['günlük', 'akşam'],
    hideTitle: false,
    isBuiltin: true,
    content: `## Bugün Neler Oldu?

Günün en belirgin anı:

## Öğrendiğim Bir Şey

Bugünden aklımda kalan fikir veya farkındalık:

## Yarın İçin Not

- [ ] Yarın ilk yapılacak iş
`,
  },
  {
    id: 'makale',
    name: 'Yazı / Makale Taslağı',
    description: 'Başlık, ana fikir, alt başlıklar ve alıntı yapısıyla taslak.',
    category: 'Yazı',
    mood: 'Odaklı',
    tags: ['taslak'],
    hideTitle: false,
    isBuiltin: true,
    content: `## Ana Fikir

Bu yazının tek cümlelik özü nedir?

## Giriş

Okuru konuya çeken ilk paragraf...

## Ana Bölüm

### Alt Başlık 1

> Dikkat çekici bir alıntı veya vurgu noktası.

### Alt Başlık 2

## Sonuç

Yazıyı kapatan temel düşünce:
`,
  },
];

export function renderTemplate(template, dateStr = '', title = '') {
  const now = new Date();
  const timeStr = now.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  const days = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
  const dayName = days[now.getDay()];

  const body = (template?.content || '')
    .replaceAll('{{tarih}}', dateStr || now.toISOString().slice(0, 10))
    .replaceAll('{{saat}}', timeStr)
    .replaceAll('{{gun}}', dayName)
    .replaceAll('{{baslik}}', title || '');

  return body;
}

export function getAllTemplates(customTemplates = [], templateFolders = {}) {
  const folderMap = templateFolders && typeof templateFolders === 'object' ? templateFolders : {};
  const builtins = DEFAULT_TEMPLATES.map((t) => ({
    ...t,
    folder: typeof folderMap[t.id] === 'string' ? folderMap[t.id] : '',
  }));
  const custom = (Array.isArray(customTemplates) ? customTemplates : []).map((t) => ({
    ...t,
    folder: typeof folderMap[t.id] === 'string' ? folderMap[t.id] : (typeof t.folder === 'string' ? t.folder : ''),
    hideTitle: Boolean(t.hideTitle),
    isCustom: true,
  }));
  return [...builtins, ...custom];
}
