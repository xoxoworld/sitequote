import { readFileSync } from 'node:fs';
import PDFDocument from 'pdfkit';
import type { SnapshotData } from './snapshot.js';

const MARGIN = 40;
const GREY = '#5f6b66';

/** Pretendard (SIL OFL 1.1), read once per process; PDFKit embeds only the glyphs used. */
let fonts: { regular: Buffer; bold: Buffer } | null = null;
function loadFonts(): { regular: Buffer; bold: Buffer } {
  // Relative to this file, so both src (tests) and dist (built API) find apps/api/assets.
  const at = (name: string) =>
    readFileSync(new URL(`../../assets/fonts/${name}`, import.meta.url));
  fonts ??= {
    regular: at('Pretendard-Regular.ttf'),
    bold: at('Pretendard-Bold.ttf'),
  };
  return fonts;
}

const won = (n: number) => `${n.toLocaleString('ko-KR')}원`;
const amount = (n: number) => n.toLocaleString('ko-KR');

/** "YYYY-MM-DD HH:mm" in Seoul. */
function seoulDateTime(iso: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

const formatPhone = (p: string) =>
  p.length === 11
    ? `${p.slice(0, 3)}-${p.slice(3, 7)}-${p.slice(7)}`
    : p.length === 10
      ? `${p.slice(0, 3)}-${p.slice(3, 6)}-${p.slice(6)}`
      : p;

/**
 * The accepted quote as an A4 PDF: header, the items table (its header row repeats on each
 * page), totals, the acceptance line and page numbers. Rendered in memory, no browser.
 */
export function renderQuotePdf(s: SnapshotData): Promise<Buffer> {
  const { regular, bold } = loadFonts();
  const doc = new PDFDocument({
    size: 'A4',
    margin: MARGIN,
    bufferPages: true,
    info: { Title: `견적서 ${s.quoteNumber} (${s.versionNo}판)` },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  doc.registerFont('regular', regular);
  doc.registerFont('bold', bold);
  const width = doc.page.width - MARGIN * 2;

  doc.font('bold').fontSize(22).text('견적서');
  doc.moveDown(0.2);
  doc
    .font('regular')
    .fontSize(11)
    .fillColor(GREY)
    .text(`${s.quoteNumber} · ${s.versionNo}판`);
  doc.moveDown(0.8);

  doc.fillColor('black').fontSize(10);
  const line = (label: string, value: string) =>
    doc
      .font('bold')
      .text(`${label}  `, { continued: true })
      .font('regular')
      .text(value);
  line('공급자', s.companyName);
  line('고객', `${s.customer.name} · ${formatPhone(s.customer.phone)}`);
  line('지역 · 공종', `${s.region} · ${s.category}`);
  line('유효기간', `${s.validUntil}까지`);
  doc.moveDown(0.8);

  const header = [
    'No',
    '공종명',
    '규격',
    '단위',
    '수량',
    '단가',
    '금액',
    '비고',
  ];
  const right = { x: 'right', y: 'top' } as const;
  doc.fontSize(9);
  doc.table({
    headerRows: 1,
    columnStyles: [
      24,
      '*',
      70,
      32,
      { width: 40, align: right },
      { width: 66, align: right },
      { width: 72, align: right },
      70,
    ],
    defaultStyle: {
      border: { top: 0, left: 0, right: 0, bottom: 0.5 },
      borderColor: '#c9d0cc',
      padding: 4,
    },
    rowStyles: (i: number) =>
      i === 0
        ? {
            backgroundColor: '#eef1ef',
            border: { bottom: 1 },
            borderColor: '#5f6b66',
          }
        : undefined,
    data: [
      header.map((text) => ({
        text,
        font: { src: 'bold' },
        type: 'TH' as const,
      })),
      ...s.items.map((item) => [
        String(item.position),
        item.name,
        item.spec ?? '',
        item.unit,
        item.quantity,
        amount(item.unitPrice),
        amount(item.amount),
        item.note ?? '',
      ]),
    ],
  } as PDFKit.Mixins.TableOptionsWithData);

  doc.moveDown(1);
  doc.x = MARGIN;
  doc.fontSize(10).font('regular');
  for (const [label, value, font] of [
    ['공급가액', won(s.subtotal), 'regular'],
    ['부가세', won(s.vat), 'regular'],
    ['합계', won(s.total), 'bold'],
  ] as const)
    doc.font(font).text(`${label}  ${value}`, { width, align: 'right' });

  doc.moveDown(1.2);
  doc
    .font('regular')
    .fontSize(9)
    .fillColor(GREY)
    .text(`고객 승인 ${seoulDateTime(s.acceptedAt)} (서울)`, { width });

  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0; // writing in the margin must not add a page
    doc
      .font('regular')
      .fontSize(8)
      .fillColor(GREY)
      .text(`${i + 1} / ${range.count}`, MARGIN, doc.page.height - 28, {
        width,
        align: 'center',
        lineBreak: false,
      });
    doc.page.margins.bottom = bottom;
  }
  doc.end();
  return done;
}
