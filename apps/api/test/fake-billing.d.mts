export interface FakeBillingCall {
  method: string;
  path: string;
  body: any;
  requestId: string | null;
  idempotencyKey: string | null;
}

export interface FakeBilling {
  url: string;
  calls: FakeBillingCall[];
  /** Every request waits this long before it is answered (a sleeping Render instance). */
  setDelay(ms: number): void;
  /** The next signed request gets this status and code instead of its answer. */
  failNext(status: number, code?: string): void;
  /** The next signed request is done, but its connection drops before the answer. */
  loseNext(): void;
  /** The contract billing holds for a version (stage 11: with its revision), or null. */
  contractOf(
    tenant: string,
    version: string,
  ): { supply: number; vat: number; total: number; revision: number } | null;
  /** Forget every claim and call, and clear the delay and failure. */
  reset(): void;
  close(): Promise<void>;
}

export function startFakeBilling(secret: string): Promise<FakeBilling>;
