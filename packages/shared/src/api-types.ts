import type { QuoteStatus, Role } from "./vocabulary.js";

/**
 * Response shapes of the API. `D` is how a timestamp travels: `Date` inside the API,
 * `string` (ISO 8601) once it is JSON.
 */

export type Page<T> = { items: T[]; nextCursor: string | null };

export type MeView = {
  id: string;
  email: string;
  name: string;
  role: Role;
  company: { id: string; name: string };
};

export type QuoteRequestView<D = string> = {
  id: string;
  customerName: string;
  /** Digits only. */
  customerPhone: string;
  customerEmail: string | null;
  region: string;
  category: string;
  description: string;
  source: "staff" | "integration";
  createdAt: D;
  quoteId: string | null;
};

export type PublicDepositStatus =
  "unpaid" | "processing" | "paid" | "partially_refunded" | "refunded";

export type PublicDeposit<D = string> = {
  amount: number;
  status: PublicDepositStatus;
  paidAt: D | null;
  receiptUrl: string | null;
  refundedAmount: number;
};

/** What the browser needs to open the Toss payment window. */
export type PaymentOrder = {
  orderId: string;
  orderName: string;
  amount: number;
  clientKey: string;
  customerName: string;
};

export type RefundView<D = string> = {
  id: string;
  amount: number;
  reason: string;
  source: "staff" | "external";
  actorName: string | null;
  status: "requested" | "done" | "failed";
  error: string | null;
  createdAt: D;
};

export type DepositView<D = string> = PublicDeposit<D> & {
  refunds: RefundView<D>[];
};

/** What the caller may do with a version; the screen shows exactly these. */
export type VersionAction =
  | "edit"
  | "submit"
  | "approve"
  | "reject"
  | "send"
  | "withdraw"
  | "resend"
  | "refund";

export type VersionSummary<D = string> = {
  versionNo: number;
  status: QuoteStatus;
  authorId: string;
  author: { id: string; name: string };
  /** YYYY-MM-DD */
  validUntil: string;
  subtotal: number;
  vat: number;
  total: number;
  createdAt: D;
  /** The deposit; non-null only for accepted versions while payments are on. */
  deposit: DepositView<D> | null;
};

export type ItemView = {
  position: number;
  name: string;
  spec: string | null;
  unit: string;
  /** Decimal string, e.g. "12.5". */
  quantity: string;
  unitPrice: number;
  amount: number;
  note: string | null;
};

export type HistoryEntry<D = string> = {
  action: string;
  fromStatus: QuoteStatus;
  toStatus: QuoteStatus;
  /** Null when the customer acted. */
  actor: { id: string; name: string } | null;
  reason: string | null;
  selfApproved: boolean;
  createdAt: D;
};

/** The accepted version's PDF: none before acceptance, preparing until the queue has stored it. */
export type PdfState = "none" | "preparing" | "ready";

export type VersionView<D = string> = VersionSummary<D> & {
  items: ItemView[];
  history: HistoryEntry<D>[];
  allowedActions: VersionAction[];
  pdf: PdfState;
};

export type QuoteListItem<D = string> = {
  id: string;
  number: string;
  customerName: string;
  liveVersion: { versionNo: number; status: QuoteStatus; total: number } | null;
  /** The accepted (contracted) version and its construction progress; null before acceptance. */
  progress: {
    versionNo: number;
    total: number;
    /** Rounded mean of the steps' percents. */
    overall: number;
    /** Every step is done. */
    completed: boolean;
  } | null;
  createdAt: D;
};

export type QuoteDetail<D = string> = {
  id: string;
  number: string;
  createdAt: D;
  request: {
    id: string;
    customerName: string;
    customerPhone: string;
    customerEmail: string | null;
    region: string;
    category: string;
  };
  versions: VersionSummary<D>[];
  /** True when the live version is ready_to_send. */
  canStartNewVersion: boolean;
};

/** Body of PUT /quotes/:id/versions/:no/content. */
export type SaveContentBody = {
  validUntil: string;
  items: {
    name: string;
    spec?: string;
    unit: string;
    quantity: string;
    unitPrice: number;
    note?: string;
  }[];
};

/** Why the customer can no longer decide on this link, if they can't. */
export type PublicNotice = "newer_version" | "expired" | "declined";

/** What a customer sees through their link, without signing in. */
export type PublicQuoteView<D = string> = {
  quoteNumber: string;
  versionNo: number;
  companyName: string;
  customerName: string;
  /** YYYY-MM-DD */
  validUntil: string;
  items: ItemView[];
  subtotal: number;
  vat: number;
  total: number;
  status: QuoteStatus;
  notice: PublicNotice | null;
  /** When the customer accepted, asked for changes or declined. */
  decidedAt: D | null;
  pdf: PdfState;
  /** The construction progress once accepted; null before. */
  progress: PublicProgressView<D> | null;
  /** The deposit; null while payments are off or the quote is not accepted. */
  payment: PublicDeposit<D> | null;
  /** Progress claims; null while billing is off or not answering, or before acceptance. */
  billing: PublicBilling<D> | null;
  /** Contract changes (stage 11); null before acceptance. */
  contract: PublicContractView<D> | null;
};

/** What a staff notification is about (spec §4.5). */
export type NotificationKind =
  | "submitted"
  | "approved"
  | "rejected"
  | "customer_accepted"
  | "customer_requested_changes"
  | "customer_declined"
  | "expiring_soon"
  | "request_received"
  | "payment_completed"
  | "payment_refunded"
  | "change_submitted"
  | "change_approved"
  | "change_rejected"
  | "change_accepted"
  | "change_declined";

export type NotificationView<D = string> = {
  id: string;
  kind: NotificationKind;
  /** The quote fields are null for request_received, which names a request instead. */
  quoteId: string | null;
  quoteNumber: string | null;
  versionNo: number | null;
  requestId: string | null;
  customerName: string;
  /** The staff member who acted; null for the customer or the server. */
  actorName: string | null;
  createdAt: D;
  readAt: D | null;
};

export type UnreadCount = { unread: number };

/** A construction step's state (stage 6). Done is always 100 %, pending always 0 %. */
export type StepStatus = "pending" | "in_progress" | "done";

/** A step photo: the original is stored at once, the sizes are rendered by the queue. */
export type PhotoState = "processing" | "ready" | "failed";

export type StepPhotoView<D = string> = {
  id: string;
  state: PhotoState;
  createdAt: D;
};

/** A step as staff see it (with the memo). */
export type StepView<D = string> = {
  id: string;
  name: string;
  /** YYYY-MM-DD */
  startDate: string | null;
  /** YYYY-MM-DD */
  endDate: string | null;
  status: StepStatus;
  percent: number;
  /** Won: the trade amount from acceptance, 0 for an added step. Above 0 it cannot be deleted. */
  contractAmount: number;
  /** Staff only; never in a customer response. */
  memo: string | null;
  /** An accepted change moved the amount of this step in progress; clears when its percent is saved. */
  amountChanged: boolean;
  /** Oldest first. */
  photos: StepPhotoView<D>[];
  updatedAt: D;
};

/** The accepted version's progress as staff see it. */
export type ProgressView<D = string> = {
  versionNo: number;
  /** Rounded mean of the steps' percents. */
  overall: number;
  /** Set while every step is done. */
  completedAt: D | null;
  /** When the customer link will close: completedAt + 90 days. */
  closesAt: D | null;
  /** When the customer link closed; it never reopens. */
  closedAt: D | null;
  steps: StepView<D>[];
};

/** A step as the customer sees it: no memo, only the photos that are ready. */
export type PublicStepView = {
  id: string;
  name: string;
  /** YYYY-MM-DD */
  startDate: string | null;
  /** YYYY-MM-DD */
  endDate: string | null;
  status: StepStatus;
  percent: number;
  photos: { id: string }[];
};

/** The accepted version's progress on the customer link. */
export type PublicProgressView<D = string> = {
  overall: number;
  completedAt: D | null;
  closesAt: D | null;
  steps: PublicStepView[];
};

/** PATCH /progress/steps/:stepId — only the fields being changed; null clears a date or the memo. */
export type PatchStepBody = {
  name?: string;
  /** YYYY-MM-DD */
  startDate?: string | null;
  /** YYYY-MM-DD */
  endDate?: string | null;
  status?: StepStatus;
  /** Only while the resulting status is in_progress. */
  percent?: number;
  memo?: string | null;
};

/** A partner site's key as the owner sees it; the key itself only on creation (stage 7). */
export type IntegrationKeyView<D = string> = {
  id: string;
  name: string;
  /** The key's first 8 characters. */
  prefix: string;
  createdAt: D;
  lastUsedAt: D | null;
  revokedAt: D | null;
};

/** Returned once, when the key is made. */
export type CreatedIntegrationKey<D = string> = IntegrationKeyView<D> & {
  key: string;
};

/** Stage 10 progress billing: what owners and managers may do with claims now. */
export type BillingAction = 'create_claim' | 'mark_paid' | 'cancel_claim';

/** One trade's part of a claim round. Won. */
export type BillingLineView = {
  stepId: string;
  tradeName: string;
  tradeAmount: number;
  percent: number;
  cumulativeSupply: number;
  thisSupply: number;
};

export type BillingSummaryView = {
  contractTotal: number;
  claimedGross: number;
  paidAmount: number;
  remainingContract: number;
  depositHeld: number;
  remainingDeposit: number;
};

/** A claim round as staff see it. Won. */
export type BillingClaimView<D = string> = {
  id: string;
  round: number;
  status: 'issued' | 'paid' | 'canceled';
  supply: number;
  vat: number;
  gross: number;
  depositDeduction: number;
  amountDue: number;
  finalRound: boolean;
  createdAt: D;
  paidAt: D | null;
  canceledAt: D | null;
  cancelReason: string | null;
  lines: BillingLineView[];
  allowedActions: BillingAction[];
};

/** An accepted version's claims, newest first; `available: false` while billing does not answer. */
export type BillingView<D = string> =
  | {
      available: true;
      summary: BillingSummaryView;
      claims: BillingClaimView<D>[];
      allowedActions: BillingAction[];
    }
  | { available: false };

/** A claim round as the customer sees it: no canceled rounds, nothing staff-only. Won. */
export type PublicBillingClaim<D = string> = {
  round: number;
  status: 'issued' | 'paid';
  gross: number;
  depositDeduction: number;
  amountDue: number;
  createdAt: D;
  paidAt: D | null;
  lines: BillingLineView[];
};

export type PublicBilling<D = string> = {
  summary: { contractTotal: number; claimedGross: number; paidAmount: number };
  /** Newest first. */
  claims: PublicBillingClaim<D>[];
};

/** Contract changes (stage 11). */
export type ChangeStatus =
  | "draft"
  | "in_review"
  | "ready_to_send"
  | "sent"
  | "accepted"
  | "declined"
  | "withdrawn";

export type ChangeAction =
  | "save"
  | "submit"
  | "approve"
  | "reject"
  | "send"
  | "withdraw";

export type ChangeLineView = {
  name: string;
  description: string | null;
  /** Signed supply amount, never 0. */
  amount: number;
};

export type ChangeAmounts = {
  supplyDelta: number;
  vatDelta: number;
  totalDelta: number;
  supplyAfter: number;
  vatAfter: number;
  totalAfter: number;
};

export type ChangeEventView<D = string> = {
  action: string;
  fromStatus: ChangeStatus;
  toStatus: ChangeStatus;
  actorName: string | null;
  reason: string | null;
  createdAt: D;
};

export type ContractChangeView<D = string> = ChangeAmounts & {
  changeNo: number;
  status: ChangeStatus;
  title: string;
  authorName: string;
  lines: ChangeLineView[];
  /** Why the customer declined, when they said. */
  declineReason: string | null;
  decidedAt: D | null;
  allowedActions: ChangeAction[];
  events: ChangeEventView<D>[];
};

/** The current contract of an accepted version. */
export type ContractView = {
  revision: number;
  supply: number;
  vat: number;
  total: number;
  /** The quote's own total, before any change. */
  originalTotal: number;
};

export type ContractChangesView<D = string> = {
  contract: ContractView;
  /** The step names a line may name (the accepted version's steps). */
  stepNames: string[];
  /** Whether the caller may start a change now. */
  canCreate: boolean;
  changes: ContractChangeView<D>[];
};

/** The customer's view: no author, no internal review, no staff notes. */
export type PublicContractView<D = string> = {
  originalTotal: number;
  currentTotal: number;
  accepted: { changeNo: number; title: string; decidedAt: D; totalDelta: number }[];
  pending:
    | (ChangeAmounts & {
        changeNo: number;
        title: string;
        lines: ChangeLineView[];
      })
    | null;
};
