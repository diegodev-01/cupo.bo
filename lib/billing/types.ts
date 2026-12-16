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
