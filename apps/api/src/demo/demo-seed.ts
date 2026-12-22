import { randomUUID } from 'node:crypto';
import { changeTotals, computeTotals } from '@sitequote/shared';
import { CHANGE_TRANSITIONS } from '../changes/change-state.js';
import type { SnapshotData } from '../documents/snapshot.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { QuoteStatus } from '../generated/prisma/enums.js';
import { deriveLinkToken, hashLinkToken } from '../links/link-token.js';
import { groupStepAmounts } from '../progress/group-steps.js';
import {
  addDays,
  formatQuoteNumber,
  quoteYear,
  seoulDate,
} from '../quotes/quote-number.js';
import { TRANSITIONS, type QuoteAction } from '../quotes/quote-state.js';
import { DEMO_COMPANY_NAME, DEMO_TENANT_ID, DEMO_USER_IDS } from './demo.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const VALID_DAYS = 30;

export const DEMO_SAMPLES = [
  'demolition',
  'waterproof',
  'tile-1',
  'tile-2',
] as const;
export type DemoSample = (typeof DEMO_SAMPLES)[number];
export type DemoPhoto = {
  id: string;
  stepId: string;
  sample: DemoSample;
  createdAt: Date;
};

type Item = [
  name: string,
  spec: string | null,
  unit: string,
  quantity: string,
  unitPrice: number,
];
type SeedQuote = {
  customer: string;
  region: string;
  category: string;
  description: string;
  daysAgo: number;
  items: Item[];
  /** What happened to the version, with the hours after it was created. */
  history: [action: QuoteAction, hours: number, reason?: string][];
};

const SENT: SeedQuote['history'] = [
  ['submit', 2],
  ['approve', 5],
  ['send', 6],
];

const QUOTES: SeedQuote[] = [
  {
    customer: '정하늘',
    region: '서울 마포구',
    category: '욕실',
    description: '욕실 전체 철거 후 방수와 타일을 새로 하고 싶습니다.',
    daysAgo: 40,
    items: [
      ['철거', null, '식', '1', 450_000],
      ['방수', '2회 도막', 'm²', '12', 55_000],
      ['타일', '300×600', 'm²', '24', 68_000],
    ],
    history: [...SENT, ['accept', 26]],
  },
  {
    customer: '오세린',
    region: '경기 고양시',
    category: '주방',
    description: '주방 바닥과 벽 타일, 싱크대 교체 견적을 부탁드립니다.',
    daysAgo: 14,
    items: [
      ['철거', null, '식', '1', 600_000],
      ['방수', '1회 도막', 'm²', '6.5', 55_000],
      ['타일', '600×600', 'm²', '18', 72_000],
      ['가구', '싱크대 3 m', '식', '1', 3_200_000],
    ],
    history: [...SENT, ['accept', 26]],
  },
  {
    customer: '한지우',
    region: '서울 은평구',
    category: '단열',
    description: '겨울에 방이 추워서 외벽 쪽 단열과 창호를 바꾸려 합니다.',
    daysAgo: 6,
    items: [
      ['단열', '압출법 50 mm', 'm²', '42', 38_000],
      ['창호', '이중창', '개소', '4', 520_000],
    ],
    history: [
      ...SENT,
      ['request_changes', 28, '창호 등급을 한 단계 올려 주세요.'],
    ],
  },
  {
    customer: '문도현',
    region: '인천 부평구',
    category: '도배 · 장판',
    description: '이사 전에 방 세 개와 거실의 도배, 장판을 하려고 합니다.',
    daysAgo: 4,
    items: [
      ['도배', '실크', 'm²', '96', 14_000],
      ['장판', '2.2 mm', 'm²', '32', 27_000],
    ],
    history: SENT,
  },
  {
    customer: '배수아',
    region: '서울 강서구',
    category: '외벽',
    description: '2층 주택 외벽 도장이 벗겨져 다시 칠하고 싶습니다.',
    daysAgo: 3,
    items: [
      ['비계', null, '식', '1', 1_200_000],
      ['도장', '수성 2회', 'm²', '130', 16_000],
    ],
    history: [
      ['submit', 2],
      ['approve', 5],
    ],
  },
  {
    customer: '류이안',
    region: '경기 파주시',
    category: '옥상 방수',
    description: '장마 때 물이 새서 옥상 전체 방수가 필요합니다.',
    daysAgo: 2,
    items: [
      ['바탕 정리', null, 'm²', '85', 9_000],
      ['방수', '우레탄 3회', 'm²', '85', 42_000],
    ],
    history: [['submit', 2]],
  },
  {
    customer: '신유나',
    region: '서울 성북구',
    category: '현관',
    description: '현관 바닥 타일이 깨져서 교체하고 싶습니다.',
    daysAgo: 1,
    items: [['타일', '600×600', 'm²', '5.5', 72_000]],
    history: [],
  },
];

type SeedStep = {
  status: 'pending' | 'in_progress' | 'done';
  percent: number;
  /** Days from today. */
  from: number;
  to: number;
  memo?: string;
  samples?: DemoSample[];
};
const done = (from: number, to: number, samples?: DemoSample[]): SeedStep => ({
  status: 'done',
  percent: 100,
  from,
  to,
  samples,
});
/** Steps of the two contracts, in the order of their trades. */
const FINISHED: SeedStep[] = [done(-30, -28), done(-26, -22), done(-20, -5)];
const UNDER_WAY: SeedStep[] = [
  done(-10, -8, ['demolition']),
  done(-7, -4, ['waterproof']),
  {
    status: 'in_progress',
    percent: 60,
    from: -3,
    to: 3,
    memo: '줄눈 색상 확인 후 진행',
    samples: ['tile-1', 'tile-2'],
  },
  { status: 'pending', percent: 0, from: 5, to: 7 },
];
const STEPS: (SeedStep[] | undefined)[] = [FINISHED, UNDER_WAY];
const COMPLETED_DAYS_AGO = 5;
/** The contract under way changed once (stage 11); each line names a trade of that quote. */
const CHANGE = {
  title: '타일 고급형 변경 · 가구 일부 제외',
  daysAgo: 3,
  lines: [
    { name: '타일', description: '600×600 고급형으로 변경', amount: 648_000n },
    { name: '가구', description: '상부장 일부 제외', amount: -400_000n },
  ],
  /** Hours after it was written. */
  history: [
    ['submit', 1],
    ['approve', 3],
    ['send', 4],
    ['accept', 24],
  ] as const,
};

export type DemoSeed = {
  requests: Prisma.QuoteRequestCreateManyInput[];
  quotes: Prisma.QuoteCreateManyInput[];
  versions: (Prisma.QuoteVersionCreateManyInput & { id: string })[];
  items: Prisma.QuoteItemCreateManyInput[];
  transitions: Prisma.QuoteTransitionCreateManyInput[];
  links: Prisma.CustomerLinkCreateManyInput[];
  snapshots: (Omit<Prisma.QuoteSnapshotCreateManyInput, 'data'> & {
    data: SnapshotData;
  })[];
  steps: Prisma.ProgressStepCreateManyInput[];
  changes: Prisma.ContractChangeCreateManyInput[];
  changeLines: Prisma.ContractChangeLineCreateManyInput[];
  changeEvents: Prisma.ContractChangeEventCreateManyInput[];
  photos: DemoPhoto[];
  notifications: Prisma.NotificationCreateManyInput[];
  outbox: Prisma.OutboxMessageCreateManyInput[];
  counter: { year: number; last: number };
  pendingVersionId: string;
  progressVersionId: string;
};

/**
 * The demo company's starting data, dated around `now`: the estimator writes, the manager
 * approves and sends. Every id is new, so nothing from yesterday (a link, a job, a file) can
 * point at today's rows.
 */
export function demoSeed(now: Date, linkSecret: string): DemoSeed {
  const tenantId = DEMO_TENANT_ID;
  const { owner, manager, estimator } = DEMO_USER_IDS;
  const today = seoulDate(now);
  const day = (offset: number) =>
    new Date(`${addDays(today, offset)}T00:00:00Z`);
  const year = quoteYear(now);
  const seed: Omit<DemoSeed, 'pendingVersionId' | 'progressVersionId'> = {
    requests: [],
    quotes: [],
    versions: [],
    items: [],
    transitions: [],
    links: [],
    snapshots: [],
    steps: [],
    changes: [],
    changeLines: [],
    changeEvents: [],
    photos: [],
    notifications: [],
    outbox: [],
    counter: { year, last: QUOTES.length },
  };

  for (const [index, q] of QUOTES.entries()) {
    const createdAt = new Date(now.getTime() - q.daysAgo * DAY);
    const after = (hours: number) =>
      new Date(createdAt.getTime() + hours * HOUR);
    const number = formatQuoteNumber(year, index + 1);
    const customer = {
      name: q.customer,
      phone: `0100000000${index + 1}`,
      email: `customer${index + 1}@sitequote.example`,
    };
    const requestId = randomUUID();
    const quoteId = randomUUID();
    const versionId = randomUUID();
    seed.requests.push({
      id: requestId,
      tenantId,
      customerName: customer.name,
      customerPhone: customer.phone,
      customerEmail: customer.email,
      region: q.region,
      category: q.category,
      description: q.description,
      createdById: estimator,
      createdAt: after(-3),
    });
    seed.quotes.push({
      id: quoteId,
      tenantId,
      requestId,
      number,
      createdById: estimator,
      createdAt,
    });

    const totals = computeTotals(
      q.items.map(([, , , quantity, unitPrice]) => ({ quantity, unitPrice })),
    );
    for (const [position, item] of q.items.entries()) {
      const [name, spec, unit, quantity, unitPrice] = item;
      seed.items.push({
        tenantId,
        versionId,
        position,
        name,
        spec,
        unit,
        quantity,
        unitPrice: BigInt(unitPrice),
        amount: totals.lines[position]!,
      });
    }

    let status: QuoteStatus = 'draft';
    for (const [action, hours, reason] of q.history) {
      const toStatus = TRANSITIONS[action].to;
      const byCustomer = action === 'accept' || action === 'request_changes';
      seed.transitions.push({
        tenantId,
        versionId,
        actorId: byCustomer ? null : action === 'submit' ? estimator : manager,
        action,
        fromStatus: status,
        toStatus,
        reason: reason ?? null,
        createdAt: after(hours),
      });
      status = toStatus;
    }
    const at = (action: QuoteAction) => {
      const entry = q.history.find(([a]) => a === action);
      return entry ? after(entry[1]) : null;
    };

    const steps = STEPS[index];
    const completedAt =
      steps === FINISHED
        ? new Date(now.getTime() - COMPLETED_DAYS_AGO * DAY)
        : undefined;
    seed.versions.push({
      id: versionId,
      tenantId,
      quoteId,
      versionNo: 1,
      status,
      authorId: estimator,
      validUntil: day(VALID_DAYS),
      subtotal: totals.subtotal,
      vat: totals.vat,
      total: totals.total,
      contractSupply: totals.subtotal,
      contractVat: totals.vat,
      contractTotal: totals.total,
      createdAt,
      ...(completedAt && {
        progressCompletedAt: completedAt,
        progressFirstCompletedAt: completedAt,
      }),
    });

    const sentAt = at('send');
    if (sentAt) {
      const id = randomUUID();
      seed.links.push({
        id,
        tenantId,
        versionId,
        tokenHash: hashLinkToken(deriveLinkToken(linkSecret, id)),
        createdById: manager,
        createdAt: sentAt,
      });
    }

    const acceptedAt = at('accept');
    if (acceptedAt && steps) {
      seed.snapshots.push({
        tenantId,
        versionId,
        createdAt: acceptedAt,
        data: {
          quoteNumber: number,
          versionNo: 1,
          companyName: DEMO_COMPANY_NAME,
          customer,
          region: q.region,
          category: q.category,
          validUntil: addDays(today, VALID_DAYS),
          items: q.items.map(
            ([name, spec, unit, quantity, unitPrice], position) => ({
              position,
              name,
              spec,
              unit,
              quantity,
              unitPrice,
              amount: Number(totals.lines[position]!),
              note: null,
            }),
          ),
          subtotal: Number(totals.subtotal),
          vat: Number(totals.vat),
          total: Number(totals.total),
          acceptedAt: acceptedAt.toISOString(),
        },
      });
      seed.outbox.push({
        tenantId,
        kind: 'quote_pdf',
        versionId,
        dedupeKey: 'once',
        payload: {},
        createdAt: acceptedAt,
      });
      for (const [position, { name, amount }] of groupStepAmounts(
        q.items.map(([n], i) => ({ name: n, amount: totals.lines[i]! })),
      ).entries()) {
        const step = steps[position]!;
        const stepId = randomUUID();
        seed.steps.push({
          id: stepId,
          tenantId,
          versionId,
          position,
          name,
          contractAmount: amount,
          startDate: day(step.from),
          endDate: day(step.to),
          status: step.status,
          percent: step.percent,
          memo: step.memo ?? null,
          updatedById: step.status === 'pending' ? null : estimator,
          createdAt: acceptedAt,
        });
        for (const [n, sample] of (step.samples ?? []).entries())
          seed.photos.push({
            id: randomUUID(),
            stepId,
            sample,
            createdAt: new Date(now.getTime() + step.from * DAY + n * HOUR),
          });
      }
    }
  }

  const version = (n: number) => seed.versions[n - 1]!.id;
  addChange(seed, seed.versions[1]!, now);
  const when = (n: number, action: QuoteAction) =>
    seed.transitions.find(
      (t) => t.versionId === version(n) && t.action === action,
    )!.createdAt as Date;
  const notice = (
    recipientId: string,
    kind: Prisma.NotificationCreateManyInput['kind'],
    n: number,
    action: QuoteAction,
    extra: Partial<Prisma.NotificationCreateManyInput> = {},
  ) =>
    seed.notifications.push({
      tenantId,
      recipientId,
      kind,
      versionId: version(n),
      createdAt: when(n, action),
      ...extra,
    });
  notice(owner, 'submitted', 6, 'submit', { actorId: estimator });
  notice(manager, 'submitted', 6, 'submit', { actorId: estimator });
  notice(estimator, 'approved', 5, 'approve', { actorId: manager });
  notice(estimator, 'customer_requested_changes', 3, 'request_changes');
  notice(estimator, 'customer_accepted', 2, 'accept', {
    readAt: new Date(when(2, 'accept').getTime() + HOUR),
  });

  return {
    ...seed,
    pendingVersionId: version(4),
    progressVersionId: version(2),
  };
}

/** The accepted change on the contract under way: its rows, and the steps and contract it moved. */
function addChange(
  seed: Pick<DemoSeed, 'steps' | 'changes' | 'changeLines' | 'changeEvents'>,
  version: DemoSeed['versions'][number],
  now: Date,
): void {
  const tenantId = DEMO_TENANT_ID;
  const changeId = randomUUID();
  const createdAt = new Date(now.getTime() - CHANGE.daysAgo * DAY);
  const after = (hours: number) => new Date(createdAt.getTime() + hours * HOUR);
  const decidedAt = after(CHANGE.history.at(-1)![1]);
  const t = changeTotals(
    {
      supply: BigInt(version.contractSupply!),
      vat: BigInt(version.contractVat!),
      total: BigInt(version.contractTotal!),
    },
    CHANGE.lines,
  );
  seed.changes.push({
    id: changeId,
    tenantId,
    versionId: version.id,
    changeNo: 1,
    status: 'accepted',
    title: CHANGE.title,
    authorId: DEMO_USER_IDS.estimator,
    baseRevision: 0,
    supplyDelta: t.supplyDelta,
    vatDelta: t.vatDelta,
    totalDelta: t.totalDelta,
    decidedAt,
    createdAt,
  });
  for (const [position, line] of CHANGE.lines.entries()) {
    seed.changeLines.push({ tenantId, changeId, position, ...line });
    const step = seed.steps.find(
      (s) => s.versionId === version.id && s.name === line.name,
    )!;
    step.contractAmount = BigInt(step.contractAmount!) + line.amount;
    step.amountChangedAt = decidedAt;
  }
  for (const [action, hours] of CHANGE.history)
    seed.changeEvents.push({
      tenantId,
      changeId,
      actorId:
        action === 'accept'
          ? null
          : action === 'submit'
            ? DEMO_USER_IDS.estimator
            : DEMO_USER_IDS.manager,
      action,
      fromStatus: CHANGE_TRANSITIONS[action].from[0]!,
      toStatus: CHANGE_TRANSITIONS[action].to,
      createdAt: after(hours),
    });
  version.contractSupply = t.supplyAfter;
  version.contractVat = t.vatAfter;
  version.contractTotal = t.totalAfter;
  version.contractRevision = 1;
}

/**
 * The seed with its quotes numbered after `offset`: partner requests kept through a reset
 * (stage 7) keep their quote numbers, so the seed's start after the highest one that is left.
 */
export function withNumberOffset(seed: DemoSeed, offset: number): DemoSeed {
  if (offset === 0) return seed;
  const { year } = seed.counter;
  const renumbered = new Map<string, string>();
  const quotes = seed.quotes.map((q, index) => {
    const number = formatQuoteNumber(year, offset + index + 1);
    renumbered.set(q.number, number);
    return { ...q, number };
  });
  const snapshots = seed.snapshots.map((s) => ({
    ...s,
    data: {
      ...s.data,
      quoteNumber: renumbered.get(s.data.quoteNumber) ?? s.data.quoteNumber,
    },
  }));
  return {
    ...seed,
    quotes,
    snapshots,
    counter: { year, last: offset + seed.quotes.length },
  };
}
