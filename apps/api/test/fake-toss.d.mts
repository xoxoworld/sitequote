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
  /** The next POST or GET request fails this way. */
  failNext(kind: 'reject' | 'timeout' | 'server'): void;
  /** A cancel made at Toss itself, with no API call. */
  cancelExternally(paymentKey: string, amount: number, reason: string): void;
}

export function startFakeToss(): Promise<FakeToss>;
