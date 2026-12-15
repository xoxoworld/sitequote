import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { renderQuotePdf } from './quote-pdf.js';
import { parseSnapshot, type SnapshotData } from './snapshot.js';

type PageText = {
  width: number;
  items: { str: string; x: number; w: number }[];
};

/** Every page's text, as a PDF reader extracts it (so a missing font shows up as missing text). */
async function readPdf(pdf: Buffer): Promise<PageText[]> {
  const task = getDocument({ data: new Uint8Array(pdf) });
  const doc = await task.promise;
  const pages: PageText[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    pages.push({
      width: page.getViewport({ scale: 1 }).width,
      items: content.items
        .filter((i) => 'str' in i)
        .map((i) => ({ str: i.str, x: i.transform[4] as number, w: i.width })),
    });
  }
  await task.destroy();
  return pages;
}
const textOf = (page: PageText) => page.items.map((i) => i.str).join('');

function snapshot(
  itemCount: number,
  overrides: Partial<SnapshotData> = {},
): SnapshotData {
  const items = Array.from({ length: itemCount }, (_, i) => ({
    position: i + 1,
    name: i === 0 ? '철거 및 폐기물 처리' : `공종 ${i + 1}`,
    spec: i === 0 ? '욕실 전체' : null,
    unit: '식',
    quantity: '1',
    unitPrice: 1_000_000,
    amount: 1_000_000,
    note: i === 0 ? '주말 작업 불가' : null,
  }));
  return {
    quoteNumber: 'Q-2027-0001',
    versionNo: 2,
    companyName: '자연건설',
    customer: { name: '김고객', phone: '01012345678', email: null },
    region: '서울 마포구',
    category: '욕실 리모델링',
    validUntil: '2027-01-31',
    items,
    subtotal: 1_000_000 * itemCount,
    vat: 100_000 * itemCount,
    total: 1_100_000 * itemCount,
    acceptedAt: '2027-01-10T05:30:00.000Z',
    ...overrides,
  };
}

describe('renderQuotePdf', () => {
  it('renders the snapshot as Korean text', async () => {
    const pages = await readPdf(await renderQuotePdf(snapshot(1)));
    const text = pages.map(textOf).join('\n');
    for (const s of [
      '견적서',
      'Q-2027-0001',
      '자연건설',
      '김고객',
      '철거 및 폐기물 처리',
      '1,100,000원',
      '고객 승인 2027-01-10 14:30',
    ])
      expect(text).toContain(s);
  });

  it('120 items take several pages and repeat the header', async () => {
    const pages = await readPdf(await renderQuotePdf(snapshot(120)));
    expect(pages.length).toBeGreaterThanOrEqual(3);
    for (const page of pages.slice(0, -1))
      expect(page.items.filter((i) => i.str === '공종명')).toHaveLength(1);
    expect(textOf(pages[2])).toContain(`3 / ${pages.length}`);
    expect(pages.map(textOf).join('')).toContain('공종 120');
  });

  it('long item names wrap instead of overflowing', async () => {
    const s = snapshot(1);
    s.items[0].name = '아주 긴 공종명 '.repeat(25);
    const pages = await readPdf(await renderQuotePdf(s));
    for (const page of pages)
      for (const item of page.items)
        expect(item.x + item.w).toBeLessThanOrEqual(page.width - 40 + 0.5);
  });

  it('output stays small', async () => {
    expect((await renderQuotePdf(snapshot(10))).length).toBeLessThan(400_000);
  });
});

describe('parseSnapshot', () => {
  it('accepts the stored shape', () => {
    expect(parseSnapshot(JSON.parse(JSON.stringify(snapshot(2))))).toEqual(
      snapshot(2),
    );
  });

  it('rejects a malformed snapshot', () => {
    expect(() => parseSnapshot({ quoteNumber: 'Q-1' })).toThrow();
  });
});
