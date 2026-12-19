export interface TossCancel {
  transactionKey: string;
  cancelAmount: number;
  cancelReason: string;
  canceledAt: string;
}

export interface TossPayment {
  paymentKey: string;
  orderId: string;
  status: 'READY' | 'DONE' | 'PARTIAL_CANCELED' | 'CANCELED';
  totalAmount: number;
  balanceAmount: number;
  approvedAt: string | null;
  receipt: { url: string };
  cancels: TossCancel[];
}

export interface FakeTossCall {
  method: string;
  path: string;
  idempotencyKey: string | null;
  body: unknown;
}

export interface FakeToss {
  url: string;
  close(): Promise<void>;
  payments: Map<string, TossPayment>;
  calls: FakeTossCall[];
  /** Authorises a payment (as the browser SDK would); returns its paymentKey. Not yet confirmed. */
  approve(orderId: string, amount: number): string;
  /**
   * The next request (whose path contains `pathIncludes`, when given) fails this way. `lost`: Toss
   * does the work and keeps its answer for the key, but the connection drops before the answer.
   * `uncancelled` (a cancel path): 200 with the payment unchanged, an answer without a new cancel.
   */
  failNext(
    kind: 'reject' | 'timeout' | 'server' | 'lost' | 'uncancelled',
    pathIncludes?: string,
  ): void;
  /** A cancel made at Toss itself, with no API call. */
  cancelExternally(paymentKey: string, amount: number, reason: string): void;
}

export function startFakeToss(): Promise<FakeToss>;
