export type PaymentStatus = "PENDING" | "UNDER_REVIEW" | "APPROVED" | "REJECTED";

export const PAYMENT_STATUSES: PaymentStatus[] = [
  "PENDING",
  "UNDER_REVIEW",
  "APPROVED",
  "REJECTED",
];

/** One payment record flattened for the history table (serializable to client components). */
export type HistoryRow = {
  id: string;
  periodStart: string;
  dueDate: string;
  serviceId: string;
  serviceName: string;
  memberId: string;
  memberName: string;
  amountUsd: number;
  amountBob: number;
  rate: number;
  status: PaymentStatus;
  submittedAt: string | null;
  reviewedAt: string | null;
};

/**
 * One payment record as the detail dialog shows it (serializable, so it travels as JSON from
 * GET /api/payments/[recordId]). It never carries service credentials.
 */
export type PaymentDetail = {
  id: string;
  groupId: string;
  groupName: string;
  groupArchived: boolean;
  serviceName: string;
  periodStart: string;
  dueDate: string;
  /** PENDING or REJECTED and past its due date. */
  overdue: boolean;
  amountBob: number;
  amountUsd: number;
  rate: number;
  status: PaymentStatus;
  submittedAt: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  memberName: string;
  /** The payment belongs to the caller's own subscription. */
  isMine: boolean;
  /** The caller leads the group of this payment. */
  isLeader: boolean;
  /** The caller can upload a receipt now (see getPaymentDetail). */
  canPay: boolean;
  /** Signed, short-lived URL of the receipt. */
  receiptUrl: string | null;
  /** Signed, short-lived URLs of the leader's payment QR. Only present when `canPay`. */
  qr: { viewUrl: string; downloadUrl: string } | null;
};

/** Where the phone used to remind a member comes from. */
export type MemberPhoneSource = "profile" | "group";

/** An item of the leader's review queue. */
export type QueueItem = {
  id: string;
  status: PaymentStatus;
  memberId: string;
  memberName: string;
  /** Effective reminder phone (E.164): the member's profile phone, else the group contact phone. */
  memberPhone: string | null;
  memberPhoneSource: MemberPhoneSource | null;
  /** The member's own number (read-only for the leader). */
  memberProfilePhone: string | null;
  /** The number the leader registered for this member in this group (editable). */
  memberGroupPhone: string | null;
  serviceName: string;
  periodStart: string;
  dueDate: string;
  amountUsd: number;
  amountBob: number;
  submittedAt: string | null;
  lastRemindedAt: string | null;
  needsReminder: boolean;
  receiptUrl: string | null;
  rejectionReason: string | null;
};

/** Current-period payment record of a roster member. */
export type RosterRecord = {
  id: string;
  status: PaymentStatus;
  periodStart: string;
  dueDate: string;
  /** PENDING or REJECTED and past its due date. */
  overdue: boolean;
  amountUsd: number;
  amountBob: number;
  lastRemindedAt: string | null;
  /** Signed URL of the receipt, only while the record is UNDER_REVIEW. */
  receiptUrl: string | null;
};

/** One ACTIVE subscription of a service, as the leader sees it in the member roster. */
export type RosterEntry = {
  subscriptionId: string;
  memberId: string;
  memberName: string;
  /** Effective reminder phone (E.164), see resolveMemberPhone. */
  memberPhone: string | null;
  memberPhoneSource: MemberPhoneSource | null;
  memberProfilePhone: string | null;
  memberGroupPhone: string | null;
  /** Bs the member pays per period, whole Bs. */
  seatAmountBob: number;
  /** True when there is no record yet and the amount is price x today's rate. */
  amountApproximate: boolean;
  /** Record of the current billing period, or null when it has not been created yet. */
  record: RosterRecord | null;
};

export type CredentialsData = {
  accountEmail: string | null;
  accountPassword: string | null;
  inviteLink: string | null;
  extraInstructions: string | null;
};

export type ManagedService = {
  id: string;
  name: string;
  priceUsd: number;
  maxSeats: number;
  seatsUsed: number;
  billingDay: number;
  isActive: boolean;
  qrUrl: string | null;
  hasQr: boolean;
  credentials: CredentialsData;
};

/** One group of the caller as returned by get_my_dashboard_summary(), with numeric fields. */
export type DashboardGroup = {
  groupId: string;
  groupName: string;
  role: "LEADER" | "MEMBER";
  servicesCount: number;
  pendingReviews: number;
  expectedBob: number;
  collectedBob: number;
  unpaidCount: number;
  myPendingCount: number;
  /** When the group was archived (soft deleted), or null. */
  archivedAt: string | null;
};
