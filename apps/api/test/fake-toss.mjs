// A stand-in for the Toss Payments API: only the routes sitequote uses, kept in memory.
// Tests import startFakeToss(); Playwright runs this file (FAKE_TOSS_PORT sets the port).
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const TIMEOUT_MS = 60_000;

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function notFound(res) {
  json(res, 404, {
    code: 'NOT_FOUND_PAYMENT',
    message: '존재하지 않는 결제 정보 입니다.',
  });
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

export async function startFakeToss() {
  const payments = new Map();
  const calls = [];
  const idempotent = new Map(); // `${path}|${key}` -> { status, body }
  const sockets = new Set();
  const timers = new Set();
  let failure = null;

  const fake = {
    url: '',
    payments,
    calls,
    approve(orderId, amount) {
      const paymentKey = `pk_${randomBytes(12).toString('base64url')}`;
      payments.set(paymentKey, {
        paymentKey,
        orderId,
        status: 'READY',
        totalAmount: amount,
        balanceAmount: amount,
        approvedAt: null,
        receipt: { url: `https://fake-toss.test/receipt/${paymentKey}` },
        cancels: [],
      });
      return paymentKey;
    },
    failNext(kind, pathIncludes) {
      failure = { kind, pathIncludes };
    },
    cancelExternally(paymentKey, amount, reason) {
      const payment = payments.get(paymentKey);
      if (!payment) throw new Error(`unknown paymentKey ${paymentKey}`);
      applyCancel(payment, amount, reason);
    },
    async close() {
      for (const t of timers) clearTimeout(t);
      for (const s of sockets) s.destroy();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };

  function applyCancel(payment, amount, reason) {
    payment.cancels.push({
      transactionKey: `tx_${randomBytes(9).toString('base64url')}`,
      cancelAmount: amount,
      cancelReason: reason,
      canceledAt: new Date().toISOString(),
    });
    payment.balanceAmount -= amount;
    payment.status =
      payment.balanceAmount <= 0 ? 'CANCELED' : 'PARTIAL_CANCELED';
  }

  function route(method, path, body) {
    if (method === 'POST' && path === '/v1/payments/confirm') {
      const payment = payments.get(body.paymentKey);
      if (!payment)
        return [404, { code: 'NOT_FOUND_PAYMENT', message: 'not found' }];
      if (
        payment.orderId !== body.orderId ||
        payment.totalAmount !== body.amount
      )
        return [
          400,
          {
            code: 'INVALID_REQUEST',
            message: '결제 정보가 승인 내용과 다릅니다.',
          },
        ];
      if (payment.status === 'READY') {
        payment.status = 'DONE';
        payment.approvedAt = new Date().toISOString();
      }
      return [200, payment];
    }
    let m = path.match(/^\/v1\/payments\/orders\/([^/]+)$/);
    if (method === 'GET' && m) {
      const found = [...payments.values()].find(
        (p) => p.orderId === decodeURIComponent(m[1]),
      );
      return found
        ? [200, found]
        : [404, { code: 'NOT_FOUND_PAYMENT', message: 'not found' }];
    }
    m = path.match(/^\/v1\/payments\/([^/]+)\/cancel$/);
    if (method === 'POST' && m) {
      const payment = payments.get(decodeURIComponent(m[1]));
      if (!payment)
        return [404, { code: 'NOT_FOUND_PAYMENT', message: 'not found' }];
      const amount = body.cancelAmount ?? payment.balanceAmount;
      if (payment.status !== 'DONE' && payment.status !== 'PARTIAL_CANCELED')
        return [
          400,
          { code: 'NOT_CANCELABLE_PAYMENT', message: 'not cancelable' },
        ];
      if (!(amount > 0) || amount > payment.balanceAmount)
        return [
          400,
          {
            code: 'EXCEED_CANCEL_AMOUNT',
            message:
              '취소 할 수 있는 금액 보다 더 많은 금액은 취소할 수 없습니다.',
          },
        ];
      applyCancel(payment, amount, body.cancelReason ?? '');
      return [200, payment];
    }
    m = path.match(/^\/v1\/payments\/([^/]+)$/);
    if (method === 'GET' && m) {
      const payment = payments.get(decodeURIComponent(m[1]));
      return payment
        ? [200, payment]
        : [404, { code: 'NOT_FOUND_PAYMENT', message: 'not found' }];
    }
    return null;
  }

  const server = createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const path = new URL(req.url ?? '/', 'http://fake').pathname;
    let body;
    try {
      body = method === 'POST' ? await readJson(req) : undefined;
    } catch {
      return json(res, 400, { code: 'INVALID_REQUEST', message: 'bad json' });
    }

    // Standalone helper for e2e: authorise a payment without the browser SDK.
    if (method === 'POST' && path === '/__approve')
      return json(res, 200, {
        paymentKey: fake.approve(body.orderId, body.amount),
      });

    const idempotencyKey = req.headers['idempotency-key']?.toString() ?? null;
    calls.push({ method, path, idempotencyKey, body });

    let lost = false;
    if (
      failure &&
      (!failure.pathIncludes || path.includes(failure.pathIncludes))
    ) {
      const { kind } = failure;
      failure = null;
      if (kind === 'lost') lost = true;
      else if (kind === 'uncancelled') {
        // 200 with the payment as it is: a cancel answer that names no cancel.
        const payment = payments.get(decodeURIComponent(path.split('/')[3]));
        return payment ? json(res, 200, payment) : notFound(res);
      } else if (kind === 'timeout') {
        timers.add(setTimeout(() => res.destroy(), TIMEOUT_MS));
        return;
      } else if (kind === 'server')
        return json(res, 500, {
          code: 'FAILED_INTERNAL_SYSTEM_PROCESSING',
          message: 'internal error',
        });
      else
        return json(res, 400, {
          code: 'REJECT_CARD_COMPANY',
          message: '카드사에서 거절했습니다.',
        });
    }

    const replayKey =
      method === 'POST' && idempotencyKey ? `${path}|${idempotencyKey}` : null;
    if (replayKey && idempotent.has(replayKey)) {
      const saved = idempotent.get(replayKey);
      return json(res, saved.status, saved.body);
    }

    const result = route(method, path, body);
    if (!result) return notFound(res);
    const [status, payload] = result;
    const snapshot = JSON.parse(JSON.stringify(payload));
    if (replayKey) idempotent.set(replayKey, { status, body: snapshot });
    // 'lost': Toss did the work and keeps its answer for the key, but the answer never arrives.
    if (lost) return res.destroy();
    json(res, status, snapshot);
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  const port = Number(process.env.FAKE_TOSS_PORT ?? 0);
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
  const fake = await startFakeToss();
  console.log(`fake Toss listening on ${fake.url}`);
  const stop = () => fake.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
