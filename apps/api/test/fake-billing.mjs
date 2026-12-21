// A stand-in for the billing service (xoxoworld/sitequote-billing): its /internal/v1 routes, kept
// in memory, with the same HMAC check and money rules. Tests import startFakeBilling(); Playwright
// runs this file (FAKE_BILLING_PORT, FAKE_BILLING_SECRET).
import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const SKEW_S = 300;

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

const err = (status, code, message) => [status, { code, message }];

export async function startFakeBilling(secret) {
  /** @type {Map<string, {supply:number, vat:number, total:number}>} `${tenant}|${version}` */
  const contracts = new Map();
  /** @type {Map<string, any[]>} `${tenant}|${version}` → claims, round order */
  const rounds = new Map();
  /** @type {Map<string, {claim:any, hash:string}>} `${tenant}|${key}` */
  const byKey = new Map();
  const calls = [];
  const sockets = new Set();
  let delayMs = 0;
  let failure = null;
  let lose = false;

  const fake = {
    url: '',
    calls,
    setDelay(ms) {
      delayMs = ms;
    },
    contractOf(tenant, version) {
      return contracts.get(`${tenant}|${version}`) ?? null;
    },
    loseNext() {
      lose = true;
    },
    failNext(status, code = 'internal') {
      failure = { status, code };
    },
    reset() {
      contracts.clear();
      rounds.clear();
      byKey.clear();
      calls.length = 0;
      delayMs = 0;
      failure = null;
      lose = false;
    },
    async close() {
      for (const s of sockets) s.destroy();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };

  const signed = (req, path, raw) => {
    const ts = Number(req.headers['x-billing-timestamp']);
    const given = String(req.headers['x-billing-signature'] ?? '');
    if (!Number.isInteger(ts) || Math.abs(Date.now() / 1000 - ts) > SKEW_S)
      return false;
    const bodyHash = createHash('sha256').update(raw).digest('hex');
    const want = createHmac('sha256', secret)
      .update(`${ts}\n${req.method}\n${path}\n${bodyHash}`)
      .digest('hex');
    return (
      given.length === want.length &&
      timingSafeEqual(Buffer.from(given), Buffer.from(want))
    );
  };

  const valid = (c) => c.status !== 'canceled';

  function create(body, key, raw) {
    const hash = createHash('sha256').update(raw).digest('hex');
    const saved = byKey.get(`${body.tenantId}|${key}`);
    if (saved)
      return saved.hash === hash
        ? [200, saved.claim]
        : err(422, 'idempotency_conflict', '같은 키에 다른 요청입니다');
    const { contract, trades, depositHeld } = body;
    // Billing's Bean Validation on TradeDto: @NotBlank @Size(max = 100) name, 1..200 trades.
    if (
      !Array.isArray(trades) ||
      trades.length === 0 ||
      trades.length > 200 ||
      trades.some(
        (t) =>
          typeof t.name !== 'string' || !t.name.trim() || t.name.length > 100,
      )
    )
      return err(400, 'invalid_request', '요청 형식이 올바르지 않습니다');
    const traded = trades.reduce((s, t) => s + t.amount, 0);
    if (traded !== contract.supply)
      return err(400, 'trades_mismatch', '공종 금액 합이 계약과 다릅니다');
    const id = `${body.tenantId}|${body.versionId}`;
    const list = rounds.get(id) ?? [];
    const prior = list.filter(valid);
    const sum = (k) => prior.reduce((s, c) => s + c[k], 0);
    const lastLines = new Map(
      (prior.at(-1)?.lines ?? []).map((l) => [l.stepId, l.cumulativeSupply]),
    );
    // Contract revisions (billing 11a): a higher one amends, a lower one is late.
    const revision = contract.revision ?? 0;
    const amounts = {
      supply: contract.supply,
      vat: contract.vat,
      total: contract.total,
    };
    const known = contracts.get(id);
    if (known && revision < known.revision)
      return err(409, 'stale_contract', '계약 금액이 더 최근에 바뀌었습니다.');
    if (known && revision > known.revision) {
      const byStep = new Map(trades.map((t) => [t.stepId, t.amount]));
      const below =
        amounts.supply < sum('supply') ||
        amounts.total - sum('supply') - sum('vat') <
          depositHeld - sum('depositDeduction') ||
        [...lastLines].some(
          ([step, cum]) => cum > 0 && (byStep.get(step) ?? 0) < cum,
        );
      if (below)
        return err(
          409,
          'contract_below_claimed',
          '바뀐 계약 금액이 이미 청구한 금액보다 작습니다.',
        );
    } else if (
      known &&
      JSON.stringify({
        supply: known.supply,
        vat: known.vat,
        total: known.total,
      }) !== JSON.stringify(amounts)
    )
      return err(409, 'contract_mismatch', '계약 금액이 다릅니다');
    const lines = trades.map((t) => {
      const before = lastLines.get(t.stepId) ?? 0;
      const cumulativeSupply = Math.max(
        Math.floor((t.amount * t.percent) / 100),
        before,
      );
      return {
        stepId: t.stepId,
        tradeName: t.name,
        tradeAmount: t.amount,
        percent: t.percent,
        cumulativeSupply,
        thisSupply: cumulativeSupply - (lastLines.get(t.stepId) ?? 0),
      };
    });
    const cumulative = lines.reduce((s, l) => s + l.cumulativeSupply, 0);
    const final =
      trades.every((t) => t.percent === 100) || cumulative >= contract.supply;
    const supply = cumulative - sum('supply');
    if (supply <= 0)
      return err(400, 'nothing_to_claim', '청구할 금액이 없습니다');
    const vat = final
      ? contract.vat - sum('vat')
      : Math.floor((supply * 10) / 100);
    const gross = supply + vat;
    const remaining = Math.max(0, depositHeld - sum('depositDeduction'));
    const floor = Math.max(
      0,
      remaining - (contract.total - sum('supply') - sum('vat') - gross),
    );
    const depositDeduction = Math.min(
      gross,
      final
        ? remaining
        : Math.min(
            remaining,
            Math.max(floor, Math.floor((gross * depositHeld) / contract.total)),
          ),
    );
    const claim = {
      id: randomUUID(),
      round: list.length + 1,
      status: 'issued',
      supply,
      vat,
      gross,
      depositDeduction,
      amountDue: gross - depositDeduction,
      finalRound: final,
      createdAt: new Date().toISOString(),
      createdBy: body.actorId,
      paidAt: null,
      canceledAt: null,
      cancelReason: null,
      lines,
      depositHeld,
    };
    contracts.set(id, { ...amounts, revision });
    list.push(claim);
    rounds.set(id, list);
    byKey.set(`${body.tenantId}|${key}`, { claim, hash });
    return [201, claim];
  }

  const view = ({ depositHeld: _held, ...claim }) => claim;

  function list(tenant, version) {
    const id = `${tenant}|${version}`;
    const contract = contracts.get(id);
    if (!contract) return [200, { summary: null, claims: [] }];
    const all = rounds.get(id) ?? [];
    const ok = all.filter(valid);
    const gross = ok.reduce((s, c) => s + c.gross, 0);
    const deducted = ok.reduce((s, c) => s + c.depositDeduction, 0);
    const held = ok.at(-1)?.depositHeld ?? 0;
    return [
      200,
      {
        summary: {
          contractTotal: contract.total,
          claimedGross: gross,
          paidAmount: ok
            .filter((c) => c.status === 'paid')
            .reduce((s, c) => s + c.amountDue, 0),
          remainingContract: contract.total - gross,
          depositHeld: held,
          remainingDeposit: Math.max(0, held - deducted),
        },
        claims: all.map(view),
      },
    ];
  }

  function find(tenant, claimId) {
    for (const [id, list] of rounds)
      if (id.startsWith(`${tenant}|`)) {
        const claim = list.find((c) => c.id === claimId);
        if (claim) return { claim, list };
      }
    return null;
  }

  function route(method, path, body, key, raw) {
    if (method === 'POST' && path === '/internal/v1/claims')
      return create(body, key, raw);
    let m = path.match(
      /^\/internal\/v1\/tenants\/([^/]+)\/versions\/([^/]+)\/claims$/,
    );
    if (method === 'GET' && m) return list(m[1], m[2]);
    m = path.match(
      /^\/internal\/v1\/tenants\/([^/]+)\/claims\/([^/]+)\/(paid|cancel)$/,
    );
    if (method === 'POST' && m) {
      const found = find(m[1], m[2]);
      if (!found) return err(404, 'not_found', '청구를 찾을 수 없습니다');
      const { claim, list } = found;
      if (m[3] === 'paid') {
        if (claim.status === 'canceled')
          return err(409, 'invalid_state', '취소된 청구입니다');
        if (claim.status === 'issued') {
          claim.status = 'paid';
          claim.paidAt = new Date().toISOString();
        }
        return [200, view(claim)];
      }
      if (claim.status === 'canceled') return [200, view(claim)];
      if (claim.round !== list.filter(valid).at(-1)?.round)
        return err(409, 'not_latest', '가장 최근 회차만 취소할 수 있습니다');
      if (claim.status !== 'issued')
        return err(409, 'invalid_state', '입금된 청구는 취소할 수 없습니다');
      claim.status = 'canceled';
      claim.canceledAt = new Date().toISOString();
      claim.cancelReason = body.reason;
      return [200, view(claim)];
    }
    m = path.match(/^\/internal\/v1\/tenants\/([^/]+)\/reset$/);
    if (method === 'POST' && m) {
      for (const v of body.versionIds) {
        contracts.delete(`${m[1]}|${v}`);
        rounds.delete(`${m[1]}|${v}`);
      }
      return [204, null];
    }
    return null;
  }

  const server = createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const path = new URL(req.url ?? '/', 'http://fake').pathname;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    if (res.destroyed) return;
    if (path === '/actuator/health') return json(res, 200, { status: 'UP' });
    if (!signed(req, path, raw))
      return json(res, 401, {
        code: 'unauthorized',
        message: '서명이 맞지 않습니다',
      });
    const body = raw.length ? JSON.parse(raw.toString('utf8')) : undefined;
    calls.push({
      method,
      path,
      body,
      requestId: req.headers['x-request-id']?.toString() ?? null,
      idempotencyKey: req.headers['idempotency-key']?.toString() ?? null,
    });
    if (failure) {
      const { status, code } = failure;
      failure = null;
      return json(res, status, { code, message: 'fake failure' });
    }
    const key = req.headers['idempotency-key']?.toString() ?? '';
    const result = route(method, path, body, key, raw);
    if (!result)
      return json(res, 404, { code: 'not_found', message: 'no route' });
    const [status, payload] = result;
    // 'lost': billing did the work, but the answer never arrives (a timeout on sitequote's side).
    if (lose) {
      lose = false;
      return res.destroy();
    }
    if (status === 204) {
      res.writeHead(204);
      return res.end();
    }
    json(res, status, payload);
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  const port = Number(process.env.FAKE_BILLING_PORT ?? 0);
  await new Promise((resolve) =>
    server.listen(port, '127.0.0.1', () => resolve()),
  );
  fake.url = `http://127.0.0.1:${server.address().port}`;
  return fake;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const secret = process.env.FAKE_BILLING_SECRET;
  if (!secret) throw new Error('FAKE_BILLING_SECRET is required');
  const fake = await startFakeBilling(secret);
  console.log(`fake billing listening on ${fake.url}`);
  const stop = () => fake.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
