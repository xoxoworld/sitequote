import { computeTotals } from '@sitequote/shared';
import { parseSnapshot } from '../documents/snapshot.js';
import { deriveLinkToken, hashLinkToken } from '../links/link-token.js';
import { DEMO_TENANT_ID } from './demo.js';
import { demoSeed, withNumberOffset } from './demo-seed.js';

const SECRET = 's'.repeat(32);
/** 02:00 in Seoul on the 18th: the UTC date is still the 17th. */
const NOW = new Date('2026-12-17T17:00:00Z');

describe('demoSeed', () => {
  const seed = demoSeed(NOW, SECRET);
  const version = (n: number) => seed.versions[n - 1]!;

  it('has seven quotes, one for each stage of the flow', () => {
    expect(seed.quotes.map((q) => q.number)).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map((n) => `Q-2026-000${n}`),
    );
    expect(seed.versions.map((v) => v.status)).toEqual([
      'accepted',
      'accepted',
      'changes_requested',
      'sent',
      'ready_to_send',
      'in_review',
      'draft',
    ]);
    expect(seed.counter).toEqual({ year: 2026, last: 7 });
    expect(seed.pendingVersionId).toBe(version(4).id);
    expect(seed.progressVersionId).toBe(version(2).id);
  });

  it('adds up every version like the app does', () => {
    for (const v of seed.versions) {
      const items = seed.items.filter((i) => i.versionId === v.id);
      expect(items.length).toBeGreaterThan(0);
      const totals = computeTotals(
        items.map((i) => ({
          quantity: String(i.quantity),
          unitPrice: Number(i.unitPrice),
        })),
      );
      expect([v.subtotal, v.vat, v.total]).toEqual([
        totals.subtotal,
        totals.vat,
        totals.total,
      ]);
      expect(items.map((i) => i.amount)).toEqual(totals.lines);
    }
  });

  it('every quote is valid for 30 days from today in Seoul', () => {
    for (const v of seed.versions)
      expect((v.validUntil as Date).toISOString()).toBe(
        '2027-01-17T00:00:00.000Z',
      );
  });

  it('the history of each version runs forward and ends in its status', () => {
    for (const v of seed.versions) {
      const history = seed.transitions.filter((t) => t.versionId === v.id);
      let status = 'draft';
      let time = v.createdAt as Date;
      for (const t of history) {
        expect(t.fromStatus).toBe(status);
        expect((t.createdAt as Date).getTime()).toBeGreaterThan(time.getTime());
        status = t.toStatus;
        time = t.createdAt as Date;
      }
      expect(status).toBe(v.status);
    }
  });

  it('nothing is dated in the future and everything is the demo company', () => {
    const rows = [
      seed.requests,
      seed.quotes,
      seed.versions,
      seed.items,
      seed.transitions,
      seed.links,
      seed.snapshots,
      seed.steps,
      seed.notifications,
      seed.outbox,
    ].flat() as { tenantId: string; createdAt?: Date }[];
    for (const row of rows) {
      expect(row.tenantId).toBe(DEMO_TENANT_ID);
      if (row.createdAt)
        expect(row.createdAt.getTime()).toBeLessThanOrEqual(NOW.getTime());
    }
  });

  it('the four quotes that reached a customer have a link the app can open', () => {
    expect(seed.links.map((l) => l.versionId)).toEqual(
      [1, 2, 3, 4].map((n) => version(n).id),
    );
    for (const l of seed.links)
      expect(l.tokenHash).toBe(hashLinkToken(deriveLinkToken(SECRET, l.id!)));
  });

  it('both contracts have a readable snapshot and a PDF job', () => {
    expect(seed.snapshots.map((s) => s.versionId)).toEqual([
      version(1).id,
      version(2).id,
    ]);
    for (const s of seed.snapshots)
      expect(parseSnapshot(s.data).companyName).toBe('자연건축');
    expect(seed.outbox.map((o) => [o.kind, o.versionId])).toEqual([
      ['quote_pdf', version(1).id],
      ['quote_pdf', version(2).id],
    ]);
  });

  it('one job is finished, the other is in progress with four photos', () => {
    const steps = (n: number) =>
      seed.steps
        .filter((s) => s.versionId === version(n).id)
        .map((s) => [s.name, s.status, s.percent]);
    expect(steps(1)).toEqual([
      ['철거', 'done', 100],
      ['방수', 'done', 100],
      ['타일', 'done', 100],
    ]);
    expect(steps(2)).toEqual([
      ['철거', 'done', 100],
      ['방수', 'done', 100],
      ['타일', 'in_progress', 60],
      ['가구', 'pending', 0],
    ]);
    expect(version(1).progressCompletedAt).toBeInstanceOf(Date);
    expect(version(2).progressCompletedAt).toBeUndefined();
    const named = (id: string) => seed.steps.find((s) => s.id === id)!;
    expect(seed.photos.map((p) => [named(p.stepId).name, p.sample])).toEqual([
      ['철거', 'demolition'],
      ['방수', 'waterproof'],
      ['타일', 'tile-1'],
      ['타일', 'tile-2'],
    ]);
    for (const p of seed.photos)
      expect(named(p.stepId).versionId).toBe(version(2).id);
  });

  it('gives fresh ids every time', () => {
    const again = demoSeed(NOW, SECRET);
    expect(again.pendingVersionId).not.toBe(seed.pendingVersionId);
    expect(again.photos[0]!.id).not.toBe(seed.photos[0]!.id);
  });
});

describe('withNumberOffset', () => {
  const seed = demoSeed(NOW, SECRET);

  it('numbers the seed quotes after the kept ones, snapshots and counter too', () => {
    const moved = withNumberOffset(seed, 5);
    expect(moved.quotes.map((q) => q.number)).toEqual(
      [6, 7, 8, 9, 10, 11, 12].map(
        (n) => `Q-2026-${String(n).padStart(4, '0')}`,
      ),
    );
    for (const s of moved.snapshots) {
      const quote = moved.quotes.find(
        (q) =>
          q.id === moved.versions.find((v) => v.id === s.versionId)!.quoteId,
      )!;
      expect(s.data.quoteNumber).toBe(quote.number);
    }
    expect(moved.counter).toEqual({ year: 2026, last: 12 });
  });

  it('an offset of 0 changes nothing', () => {
    expect(withNumberOffset(seed, 0)).toEqual(seed);
  });
});
