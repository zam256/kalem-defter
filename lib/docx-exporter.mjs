import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  PageBreak,
  Paragraph,
  ShadingType,
  TextRun,
} from 'docx';
import { DEFAULT_FONT, sanitizeFontName } from './system-fonts.mjs';

const COLOR_TEXT = '4D2A00';
const COLOR_TEXT_MUTED = '7A5630';
const COLOR_TEXT_LIGHT = '6E4C24';
const COLOR_ACCENT = 'CC6F00';
const COLOR_HIGHLIGHT_BG = 'F9E6A8';
const COLOR_QUOTE_BG = 'FAF5E6';
const COLOR_CODE_BG = 'F3EBD6';
const COLOR_RULE = 'D9C398';


function decodeEntities(str = '') {
  return String(str)
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&nbsp;', ' ');
}

function normalizeInlineMarkdown(text = '') {
  // Önce backtick code bloklarını koru
  const codes = [];
  let s = String(text).replace(/`([^`\n]+)`/g, (_, code) => {
    const token = `\u0000CODE${codes.length}\u0000`;
    codes.push(`<code>${code.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</code>`);
    return token;
  });

  // Kalın italik, kalın, italik, üstü çizili
  s = s.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2');
  s = s.replace(/\[\[([^\]]+)\]\]/g, (_, target) => {
    const clean = target.replace(/\.md$/i, '');
    return clean.includes('/') ? clean.split('/').pop() : clean;
  });
  s = s.replace(/\*\*\*([^\n*]+?)\*\*\*/g, '<strong><em>$1</em></strong>');
  s = s.replace(/___([^\n_]+?)___/g, '<strong><em>$1</em></strong>');
  s = s.replace(/\*\*([^\n*]+?)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__([^\n_]+?)__/g, '<strong>$1</strong>');
  s = s.replace(/~~([^\n~]+?)~~/g, '<s>$1</s>');
  s = s.replace(/(?<!\*)\*([^\n*]+?)\*(?!\*)/g, '<em>$1</em>');
  s = s.replace(/(?<![\w_])_([^\n_]+?)_(?![\w_])/g, '<em>$1</em>');

  s = s.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codes[Number(i)] || '');
  return s;
}

function parseInlineRuns(text, baseStyle = {}) {
  const html = normalizeInlineMarkdown(text);
  const tokenRegex = /(<\/?(?:strong|b|em|i|u|s|del|mark|code|span)(?:\s+[^>]*)?>)/gi;
  const parts = html.split(tokenRegex).filter((p) => p !== '');

  const stack = [{
    bold: Boolean(baseStyle.bold),
    italics: Boolean(baseStyle.italics),
    underline: Boolean(baseStyle.underline),
    strike: Boolean(baseStyle.strike),
    highlight: Boolean(baseStyle.highlight),
    code: Boolean(baseStyle.code),
    light: Boolean(baseStyle.light),
    font: sanitizeFontName(baseStyle.font) || DEFAULT_FONT,
    size: baseStyle.size || 24, // half-points (24 = 12pt)
    color: baseStyle.color || COLOR_TEXT,
  }];

  const runs = [];

  for (const part of parts) {
    if (part.startsWith('<') && part.endsWith('>')) {
      const isClose = /^<\//.test(part);
      const tagMatch = /^<\/?([a-zA-Z]+)/.exec(part);
      const tag = tagMatch ? tagMatch[1].toLowerCase() : '';

      if (isClose) {
        if (stack.length > 1) stack.pop();
        continue;
      }

      const top = { ...stack[stack.length - 1] };
      if (tag === 'strong' || tag === 'b') {
        top.bold = true;
        top.light = false;
      } else if (tag === 'em' || tag === 'i') {
        top.italics = true;
      } else if (tag === 'u') {
        top.underline = true;
      } else if (tag === 's' || tag === 'del') {
        top.strike = true;
      } else if (tag === 'mark') {
        top.highlight = true;
      } else if (tag === 'code') {
        top.code = true;
        top.font = 'JetBrains Mono';
      } else if (tag === 'span') {
        const wMatch = /data-weight=["']([^"']+)["']/i.exec(part);
        if (wMatch && wMatch[1] === 'light') {
          top.light = true;
          top.bold = false;
          top.color = COLOR_TEXT_LIGHT;
        }
        const fMatch = /data-font=["']([^"']+)["']/i.exec(part);
        const safeFont = fMatch ? sanitizeFontName(fMatch[1]) : '';
        if (safeFont) {
          top.font = safeFont;
        }
      }
      stack.push(top);
    } else {
      const cur = stack[stack.length - 1];
      const txt = decodeEntities(part);
      if (!txt) continue;

      const runOpts = {
        text: txt,
        font: cur.font,
        size: cur.code ? Math.max(18, cur.size - 2) : cur.size,
        color: cur.color,
        bold: cur.bold || false,
        italics: cur.italics || false,
      };
      if (cur.underline) runOpts.underline = {};
      if (cur.strike) runOpts.strike = true;
      if (cur.highlight) {
        runOpts.shading = { type: ShadingType.CLEAR, fill: COLOR_HIGHLIGHT_BG, color: 'auto' };
      } else if (cur.code) {
        runOpts.shading = { type: ShadingType.CLEAR, fill: COLOR_CODE_BG, color: 'auto' };
      }
      if (cur.light && !cur.bold) {
        runOpts.color = COLOR_TEXT_LIGHT;
        runOpts.characterSpacing = 6; // hafif ferah harf aralığı
      }
      runs.push(new TextRun(runOpts));
    }
  }

  return runs;
}

function buildDocParagraphs(doc, { includeHeader = true, includePageBreakBefore = false } = {}) {
  const defaultFont = sanitizeFontName(doc.meta?.font) || DEFAULT_FONT;
  const basePt = Math.min(18, Math.max(10, Math.round((Number(doc.meta?.fontSize) || 18) * 0.67)));
  const baseSize = basePt * 2; // half-points
  const lineSpacing = Math.round((Number(doc.meta?.lineHeight) || 1.75) * 240);

  const paragraphs = [];

  if (includePageBreakBefore) {
    paragraphs.push(new Paragraph({ children: [new PageBreak()] }));
  }

  if (includeHeader && !doc.meta?.hideTitle) {
    const title = doc.meta?.title || 'Adsız Yazı';
    paragraphs.push(
      new Paragraph({
        heading: HeadingLevel.TITLE,
        spacing: { after: 120 },
        children: [
          new TextRun({
            text: title,
            font: defaultFont,
            size: Math.max(36, baseSize + 16),
            bold: true,
            color: COLOR_TEXT,
          }),
        ],
      })
    );

    const metaBits = [];
    if (doc.meta?.date) metaBits.push(doc.meta.date);
    if (doc.meta?.mood) metaBits.push(`Ruh hali: ${doc.meta.mood}`);
    if (Array.isArray(doc.meta?.tags) && doc.meta.tags.length > 0) {
      metaBits.push(doc.meta.tags.map((t) => `#${t}`).join(' '));
    }
    if (metaBits.length > 0) {
      paragraphs.push(
        new Paragraph({
          spacing: { after: 260 },
          border: {
            bottom: { style: BorderStyle.SINGLE, size: 6, color: COLOR_RULE, space: 8 },
          },
          children: [
            new TextRun({
              text: metaBits.join('  ·  '),
              font: defaultFont,
              size: 19,
              italics: true,
              color: COLOR_TEXT_MUTED,
            }),
          ],
        })
      );
    }
  }

  const lines = String(doc.body || '').replace(/\r\n/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Yatay çizgi
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      paragraphs.push(
        new Paragraph({
          spacing: { before: 180, after: 180 },
          border: {
            bottom: { style: BorderStyle.SINGLE, size: 6, color: COLOR_RULE },
          },
          children: [new TextRun({ text: '' })],
        })
      );
      i += 1;
      continue;
    }

    // Kod bloğu
    if (trimmed.startsWith('```')) {
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      paragraphs.push(
        new Paragraph({
          spacing: { before: 120, after: 160, line: 276 },
          shading: { type: ShadingType.CLEAR, fill: COLOR_CODE_BG, color: 'auto' },
          indent: { left: 240, right: 240 },
          children: codeLines.flatMap((cl, idx) => {
            const arr = [];
            if (idx > 0) arr.push(new TextRun({ break: 1 }));
            arr.push(new TextRun({ text: cl || ' ', font: 'JetBrains Mono', size: 19, color: COLOR_TEXT }));
            return arr;
          }),
        })
      );
      continue;
    }

    // Başlıklar
    const hMatch = /^(#{1,3})\s+(.*)$/.exec(trimmed);
    if (hMatch) {
      const level = hMatch[1].length;
      const hMap = { 1: HeadingLevel.HEADING_1, 2: HeadingLevel.HEADING_2, 3: HeadingLevel.HEADING_3 };
      const sizeDelta = level === 1 ? 10 : level === 2 ? 6 : 3;
      paragraphs.push(
        new Paragraph({
          heading: hMap[level],
          spacing: { before: level === 1 ? 300 : 220, after: 100 },
          children: parseInlineRuns(hMatch[2], {
            font: defaultFont,
            size: baseSize + sizeDelta,
            bold: true,
            color: level === 2 ? COLOR_ACCENT : COLOR_TEXT,
          }),
        })
      );
      i += 1;
      continue;
    }

    // Alıntı (ardışık > satırları tek kutuda birleştir)
    if (trimmed.startsWith('>')) {
      const qLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      paragraphs.push(
        new Paragraph({
          spacing: { before: 140, after: 160, line: lineSpacing },
          indent: { left: 420, right: 240 },
          border: {
            left: { style: BorderStyle.SINGLE, size: 18, color: COLOR_ACCENT, space: 12 },
          },
          shading: { type: ShadingType.CLEAR, fill: COLOR_QUOTE_BG, color: 'auto' },
          children: parseInlineRuns(qLines.join(' '), {
            font: defaultFont,
            size: baseSize,
            italics: true,
            color: COLOR_TEXT_MUTED,
          }),
        })
      );
      continue;
    }

    // Görev kutucuğu (- [ ] / - [x])
    const taskMatch = /^[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(trimmed);
    if (taskMatch) {
      const checked = taskMatch[1].toLowerCase() === 'x';
      paragraphs.push(
        new Paragraph({
          spacing: { after: 80, line: lineSpacing },
          indent: { left: 320, hanging: 240 },
          children: [
            new TextRun({
              text: checked ? '☑  ' : '☐  ',
              font: defaultFont,
              size: baseSize,
              color: checked ? COLOR_ACCENT : COLOR_TEXT_MUTED,
            }),
            ...parseInlineRuns(taskMatch[2], {
              font: defaultFont,
              size: baseSize,
              strike: checked,
              color: checked ? COLOR_TEXT_MUTED : COLOR_TEXT,
            }),
          ],
        })
      );
      i += 1;
      continue;
    }

    // Madde işareti
    const ulMatch = /^[-*+]\s+(.*)$/.exec(trimmed);
    if (ulMatch) {
      paragraphs.push(
        new Paragraph({
          spacing: { after: 80, line: lineSpacing },
          indent: { left: 360, hanging: 200 },
          children: [
            new TextRun({
              text: '•  ',
              font: defaultFont,
              size: baseSize,
              color: COLOR_ACCENT,
              bold: true,
            }),
            ...parseInlineRuns(ulMatch[1], { font: defaultFont, size: baseSize }),
          ],
        })
      );
      i += 1;
      continue;
    }

    // Numaralı liste
    const olMatch = /^(\d+)[.)]\s+(.*)$/.exec(trimmed);
    if (olMatch) {
      paragraphs.push(
        new Paragraph({
          spacing: { after: 80, line: lineSpacing },
          indent: { left: 360, hanging: 240 },
          children: [
            new TextRun({
              text: `${olMatch[1]}. `,
              font: defaultFont,
              size: baseSize,
              color: COLOR_ACCENT,
              bold: true,
            }),
            ...parseInlineRuns(olMatch[2], { font: defaultFont, size: baseSize }),
          ],
        })
      );
      i += 1;
      continue;
    }

    // Normal paragraf
    paragraphs.push(
      new Paragraph({
        alignment: AlignmentType.LEFT,
        spacing: { after: 140, line: lineSpacing },
        children: parseInlineRuns(line, { font: defaultFont, size: baseSize }),
      })
    );
    i += 1;
  }

  return paragraphs;
}

export async function exportSingleDocx(doc) {
  const defaultFont = sanitizeFontName(doc.meta?.font) || DEFAULT_FONT;
  const document = new Document({
    title: doc.meta?.title || 'Yazı',
    creator: 'Kalem & Defter',
    styles: {
      default: {
        document: {
          run: {
            font: defaultFont,
            size: 24,
            color: COLOR_TEXT,
          },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 },
            margin: { top: 1360, right: 1417, bottom: 1360, left: 1417 },
          },
        },
        children: buildDocParagraphs(doc, { includeHeader: true, includePageBreakBefore: false }),
      },
    ],
  });
  return Packer.toBuffer(document);
}

export async function exportFolderDocx(folderTitle, docs) {
  const children = [
    new Paragraph({
      spacing: { before: 2400, after: 200 },
      alignment: AlignmentType.CENTER,
      children: [
        new TextRun({
          text: folderTitle || 'Yazılarım',
          font: DEFAULT_FONT,
          size: 56,
          bold: true,
          color: COLOR_TEXT,
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 200 },
      children: [
        new TextRun({
          text: `${docs.length} yazı  ·  ${new Date().toLocaleDateString('tr-TR')}`,
          font: DEFAULT_FONT,
          size: 22,
          italics: true,
          color: COLOR_TEXT_MUTED,
        }),
      ],
    }),
  ];

  docs.forEach((doc) => {
    const docParas = buildDocParagraphs(doc, { includeHeader: true, includePageBreakBefore: true });
    children.push(...docParas);
  });

  const document = new Document({
    title: folderTitle || 'Yazılarım',
    creator: 'Kalem & Defter',
    styles: {
      default: {
        document: {
          run: {
            font: DEFAULT_FONT,
            size: 24,
            color: COLOR_TEXT,
          },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 },
            margin: { top: 1360, right: 1417, bottom: 1360, left: 1417 },
          },
        },
        children,
      },
    ],
  });
  return Packer.toBuffer(document);
}
