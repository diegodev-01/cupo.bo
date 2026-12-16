import "server-only";
import { cache } from "react";
import { getLaPazDate, getTodayExchangeRate } from "@/lib/fx/exchange-rate";
import { ceilBob } from "@/lib/fx/format";
import type { createClient } from "@/lib/backend/server";
import { signQrUrls, signReceiptUrls } from "@/lib/storage/access";
import { currentPeriodStart } from "@/lib/billing/format";
import type {
  CredentialsData,
  DashboardGroup,
  HistoryRow,
  ManagedService,
  MemberPhoneSource,
  PaymentStatus,
  QueueItem,
  RosterEntry,
} from "@/lib/billing/types";

type Db = Awaited<ReturnType<typeof createClient>>;

// Safety cap for the history query; the table collapses long lists anyway.
const HISTORY_LIMIT = 1000;

type Embed<T> = T | T[] | null | undefined;
function one<T>(value: Embed<T>): T | null {
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

type DbError = { code?: string; message?: string };
export class DataLoadError extends Error {}

function check(scope: string, error: DbError | null) {
  if (!error) return;
  console.error(`group page: ${scope} failed`, {
    code: error.code,
    message: error.message,
  });
  throw new DataLoadError(scope);
}

type CredentialsRow = {
  account_email: string | null;
  account_password: string | null;
  invite_link: string | null;
  extra_instructions: string | null;
};

function toCredentials(row: CredentialsRow | null): CredentialsData | null {
  if (!row) return null;
  return {
    accountEmail: row.account_email,
    accountPassword: row.account_password,
    inviteLink: row.invite_link,
    extraInstructions: row.extra_instructions,
  };
}

const CREDENTIAL_COLUMNS =
  "service_credentials(account_email, account_password, invite_link, extra_instructions)";

type SeatRow = { service_id: string; active_seats: number };

async function loadSeatCounts(db: Db, groupId: string) {
  const { data, error } = await db.rpc("get_service_seat_counts", {
    p_group_id: groupId,
  });
  check("seat counts", error);
  return new Map(
    ((data ?? []) as SeatRow[]).map((r) => [r.service_id, Number(r.active_seats)]),
  );
}

type RecordRow = {
  id: string;
  period_start: string;
  created_at: string;
  due_date: string;
  amount_usd: number | string;
  exchange_rate_applied: number | string;
  amount_bob: number | string;
  status: PaymentStatus;
  receipt_path: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  rejection_reason: string | null;
  needs_reminder: boolean;
  last_reminded_at: string | null;
  service_subscriptions: Embed<{
    user_id: string;
    status: "ACTIVE" | "CANCELLED";
    service_id: string;
    profiles: Embed<{ full_name: string | null; whatsapp_phone: string | null }>;
    group_services: Embed<{
      id: string;
      name: string;
      billing_day: number;
      group_id: string;
    }>;
  }>;
};

const RECORD_COLUMNS =
  "id, period_start, created_at, due_date, amount_usd, exchange_rate_applied, amount_bob, status, receipt_path, submitted_at, reviewed_at, rejection_reason, needs_reminder, last_reminded_at, " +
  "service_subscriptions!inner(user_id, status, service_id, profiles(full_name, whatsapp_phone), group_services!inner(id, name, billing_day, group_id))";

type FlatRecord = {
  row: RecordRow;
  userId: string;
  subStatus: "ACTIVE" | "CANCELLED";
  serviceId: string;
  serviceName: string;
  billingDay: number;
  memberName: string;
  /** The member's own profile phone (E.164). */
  profilePhone: string | null;
};

function flatten(rows: RecordRow[]): FlatRecord[] {
  const out: FlatRecord[] = [];
  for (const row of rows) {
    const sub = one(row.service_subscriptions);
    const service = one(sub?.group_services);
    if (!sub || !service) continue;
    const profile = one(sub.profiles);
    out.push({
      row,
      userId: sub.user_id,
      subStatus: sub.status,
      serviceId: service.id,
      serviceName: service.name,
      billingDay: service.billing_day,
      memberName: profile?.full_name?.trim() || "Miembro sin nombre",
      profilePhone: profile?.whatsapp_phone ?? null,
    });
  }
  return out;
}

async function loadGroupRecords(
  db: Db,
  groupId: string,
  userId?: string,
  limit = HISTORY_LIMIT,
) {
  let query = db
    .from("payment_records")
    .select(RECORD_COLUMNS)
    .eq("service_subscriptions.group_services.group_id", groupId);
  if (userId) query = query.eq("service_subscriptions.user_id", userId);
  const { data, error } = await query
    .order("period_start", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(limit)
    .returns<RecordRow[]>();
  check("payment records", error);
  return flatten(data ?? []);
}

function toHistoryRow(r: FlatRecord): HistoryRow {
  return {
    id: r.row.id,
    periodStart: r.row.period_start,
    dueDate: r.row.due_date,
    serviceId: r.serviceId,
    serviceName: r.serviceName,
    memberId: r.userId,
    memberName: r.memberName,
    amountUsd: Number(r.row.amount_usd),
    amountBob: Number(r.row.amount_bob),
    rate: Number(r.row.exchange_rate_applied),
    status: r.row.status,
    submittedAt: r.row.submitted_at,
    reviewedAt: r.row.reviewed_at,
  };
}

// ---------------------------------------------------------------------------
// Payment history (all of the caller's groups)
// ---------------------------------------------------------------------------

export type GroupRole = "LEADER" | "MEMBER";

export type MyGroup = {
  id: string;
  name: string;
  role: GroupRole;
  /** When the group was archived (soft deleted), or null. */
  archivedAt: string | null;
};

export type PaymentHistorySection = {
  group: { id: string; name: string };
  role: GroupRole;
  /** The group is archived: its history is kept, but it takes no new billing. */
  archived: boolean;
  rows: HistoryRow[];
};

type MembershipRow = {
  role: string;
  groups: Embed<{ id: string; name: string; archived_at: string | null }>;
};

/**
 * Groups the caller belongs to with their role in each, leaders first, then by name. Archived
 * groups are included (with `archivedAt`): the payment history keeps them. Lists of live groups
 * must filter on `archivedAt`.
 */
export async function loadMyGroups(
  db: Db,
  userId: string,
  opts?: { groupId?: string },
): Promise<MyGroup[]> {
  // The explicit user_id filter is needed: RLS also lets members read the other members' rows.
  let query = db
    .from("group_members")
    .select("role, groups!inner(id, name, archived_at)")
    .eq("user_id", userId);
  if (opts?.groupId) query = query.eq("group_id", opts.groupId);
  const { data, error } = await query.returns<MembershipRow[]>();
  check("memberships", error);

  const groups = (data ?? []).flatMap((m): MyGroup[] => {
    const group = one(m.groups);
    if (!group) return [];
    return [
      {
        id: group.id,
        name: group.name,
        role: m.role === "LEADER" ? "LEADER" : "MEMBER",
        archivedAt: group.archived_at ?? null,
      },
    ];
  });
  return groups.sort(
    (a, b) =>
      Number(b.role === "LEADER") - Number(a.role === "LEADER") ||
      a.name.localeCompare(b.name, "es"),
  );
}

/**
 * Payment history per group the caller belongs to, archived groups included (flagged with
 * `archived`). LEADER sections hold every member's records
 * of the group; MEMBER sections hold only the caller's own (the query is also scoped to
 * `userId`, on top of RLS). `opts.groupId` restricts the result to that group, and yields no
 * sections when the caller is not a member of it.
 */
export async function loadPaymentHistory(
  db: Db,
  userId: string,
  opts?: { groupId?: string },
): Promise<PaymentHistorySection[]> {
  const groups = await loadMyGroups(db, userId, opts);
  return Promise.all(
    groups.map(async (g): Promise<PaymentHistorySection> => {
      const records = await loadGroupRecords(
        db,
        g.id,
        g.role === "LEADER" ? undefined : userId,
      );
      return {
        group: { id: g.id, name: g.name },
        role: g.role,
        archived: g.archivedAt !== null,
        rows: records.map(toHistoryRow),
      };
    }),
  );
}

export type RecentPayment = HistoryRow & {
  groupId: string;
  groupName: string;
  /** The caller's role in the group of this record. */
  role: GroupRole;
  /** The group of this record is archived. */
  archived: boolean;
};

/**
 * The most recent payment records across the caller's groups (archived ones included, flagged
 * with `archived`), newest period first. Same role
 * rules as loadPaymentHistory: in groups the caller leads, records of every member; in groups
 * the caller only belongs to, just their own (explicit `userId` filter, on top of RLS). Each
 * group is queried with `limit`, so no more than `limit` rows per group are read.
 */
export async function loadRecentPayments(
  db: Db,
  userId: string,
  limit: number,
): Promise<RecentPayment[]> {
  const groups = await loadMyGroups(db, userId);
  const perGroup = await Promise.all(
    groups.map(async (g) => {
      const records = await loadGroupRecords(
        db,
        g.id,
        g.role === "LEADER" ? undefined : userId,
        limit,
      );
      return records.map((r) => ({
        record: r,
        payment: {
          ...toHistoryRow(r),
          groupId: g.id,
          groupName: g.name,
          role: g.role,
          archived: g.archivedAt !== null,
        } satisfies RecentPayment,
      }));
    }),
  );
  return perGroup
    .flat()
    .sort(
      (a, b) =>
        b.record.row.period_start.localeCompare(a.record.row.period_start) ||
        b.record.row.created_at.localeCompare(a.record.row.created_at),
    )
    .slice(0, limit)
    .map((item) => item.payment);
}

// ---------------------------------------------------------------------------
// Pending payments of the caller
// ---------------------------------------------------------------------------

export type MyPendingPayment = {
  id: string;
  groupId: string;
  groupName: string;
  serviceName: string;
  amountBob: number;
  dueDate: string;
  status: "PENDING" | "REJECTED";
  /** The due date is before today. */
  overdue: boolean;
};

type PendingRow = {
  id: string;
  period_start: string;
  due_date: string;
  amount_bob: number | string;
  status: PaymentStatus;
  service_subscriptions: Embed<{
    group_services: Embed<{
      name: string;
      billing_day: number;
      group_id: string;
      groups: Embed<{ id: string; name: string }>;
    }>;
  }>;
};

/**
 * The caller's own payments that still need action: PENDING or REJECTED records of the current
 * billing period, of ACTIVE subscriptions in groups that are not archived. Same counting rule
 * as `my_pending_count` of get_my_dashboard_summary(). Uses the user client, so RLS applies, and
 * filters on `userId` explicitly because RLS also lets members read other members' records.
 * Overdue ones first, then by due date.
 */
export async function loadMyPendingPayments(
  db: Db,
  userId: string,
  today: string = getLaPazDate(),
): Promise<MyPendingPayment[]> {
  const { data, error } = await db
    .from("payment_records")
    .select(
      "id, period_start, due_date, amount_bob, status, " +
        "service_subscriptions!inner(group_services!inner(name, billing_day, group_id, groups!inner(id, name)))",
    )
    .eq("service_subscriptions.user_id", userId)
    .eq("service_subscriptions.status", "ACTIVE")
    .is("service_subscriptions.group_services.groups.archived_at", null)
    .in("status", ["PENDING", "REJECTED"])
    .order("due_date", { ascending: true })
    .returns<PendingRow[]>();
  check("pending payments", error);

  const out: MyPendingPayment[] = [];
  for (const row of data ?? []) {
    const service = one(one(row.service_subscriptions)?.group_services);
    const group = one(service?.groups);
    if (!service || !group) continue;
    // The current period depends on each service's billing day, so it is filtered here.
    if (row.period_start !== currentPeriodStart(service.billing_day, today)) {
      continue;
    }
    out.push({
      id: row.id,
      groupId: group.id,
      groupName: group.name,
      serviceName: service.name,
      amountBob: Number(row.amount_bob),
      dueDate: row.due_date,
      status: row.status === "REJECTED" ? "REJECTED" : "PENDING",
      overdue: row.due_date < today,
    });
  }
  // Already ordered by due date, so overdue records (earlier dates) come first.
  return out;
}

// ---------------------------------------------------------------------------
// Dashboard summary
// ---------------------------------------------------------------------------

type SummaryRow = {
  group_id: string;
  group_name: string;
  role: string;
  services_count: number | string;
  pending_reviews: number | string;
  expected_usd: number | string;
  expected_bob: number | string;
  collected_bob: number | string;
  unpaid_count: number | string;
  my_pending_count: number | string;
  archived_at: string | null;
};

function toDashboardGroup(row: SummaryRow): DashboardGroup {
  return {
    groupId: row.group_id,
    groupName: row.group_name,
    role: row.role === "LEADER" ? "LEADER" : "MEMBER",
    servicesCount: Number(row.services_count),
    pendingReviews: Number(row.pending_reviews),
    expectedBob: Number(row.expected_bob),
    collectedBob: Number(row.collected_bob),
    unpaidCount: Number(row.unpaid_count),
    myPendingCount: Number(row.my_pending_count),
    archivedAt: row.archived_at ?? null,
  };
}

/**
 * The caller's groups with their billing summary, from a single get_my_dashboard_summary()
 * call. Memoized per request (`db` is the per-request client), so several sections of one page
 * can read it without repeating the call. Throws DataLoadError when the call fails. Archived
 * groups are included (see `archivedAt`): lists should use loadDashboardGroups() instead.
 */
export const loadDashboardSummary = cache(
  async (db: Db): Promise<DashboardGroup[]> => {
    const { data, error } = await db.rpc("get_my_dashboard_summary");
    check("dashboard summary", error);
    return ((data ?? []) as SummaryRow[]).map(toDashboardGroup);
  },
);

export type DashboardGroups = {
  /** Groups that are not archived, as leader or member. The default lists show these. */
  active: DashboardGroup[];
  /** Archived groups the caller leads (they can restore them). Members never see archived groups here. */
  archived: DashboardGroup[];
};

/** The summary split for the default lists. Throws DataLoadError when the call fails. */
export async function loadDashboardGroups(db: Db): Promise<DashboardGroups> {
  const groups = await loadDashboardSummary(db);
  return {
    active: groups.filter((g) => g.archivedAt === null),
    archived: groups.filter((g) => g.archivedAt !== null && g.role === "LEADER"),
  };
}

// ---------------------------------------------------------------------------
// Leader
// ---------------------------------------------------------------------------

/** Bs fields are sums of per-record amounts rounded up to whole Bs (see ceilBob). */
export type ServiceCollection = {
  serviceId: string;
  serviceName: string;
  isActive: boolean;
  periodStart: string;
  expectedUsd: number;
  expectedBob: number;
  collectedUsd: number;
  collectedBob: number;
  collectedCount: number;
  reviewUsd: number;
  reviewBob: number;
  reviewCount: number;
  unpaidUsd: number;
  unpaidBob: number;
  unpaidCount: number;
  expectedCount: number;
};

type ServiceRow = {
  id: string;
  name: string;
  price_per_seat_usd: number | string;
  max_seats: number;
  billing_day: number;
  is_active: boolean;
  qr_image_path: string | null;
  service_credentials: Embed<CredentialsRow>;
};

/**
 * Collection of the current period per service, with the same counting rules as
 * get_my_dashboard_summary(): current-period records of ACTIVE subscriptions, plus APPROVED
 * ones of cancelled subscriptions (that money was collected).
 */
function summarize(
  services: ServiceRow[],
  records: FlatRecord[],
  today: string,
): ServiceCollection[] {
  const out: ServiceCollection[] = [];
  for (const s of services) {
    const periodStart = currentPeriodStart(s.billing_day, today);
    const c: ServiceCollection = {
      serviceId: s.id,
      serviceName: s.name,
      isActive: s.is_active,
      periodStart,
      expectedUsd: 0,
      expectedBob: 0,
      expectedCount: 0,
      collectedUsd: 0,
      collectedBob: 0,
      collectedCount: 0,
      reviewUsd: 0,
      reviewBob: 0,
      reviewCount: 0,
      unpaidUsd: 0,
      unpaidBob: 0,
      unpaidCount: 0,
    };
    for (const r of records) {
      if (r.serviceId !== s.id || r.row.period_start !== periodStart) continue;
      if (r.subStatus !== "ACTIVE" && r.row.status !== "APPROVED") continue;
      const usd = Number(r.row.amount_usd);
      // Each record is rounded up to whole Bs before summing, so a displayed total equals
      // the sum of the displayed amounts of its records.
      const bob = ceilBob(Number(r.row.amount_bob));
      c.expectedUsd += usd;
      c.expectedBob += bob;
      c.expectedCount += 1;
      if (r.row.status === "APPROVED") {
        c.collectedUsd += usd;
        c.collectedBob += bob;
        c.collectedCount += 1;
      } else if (r.row.status === "UNDER_REVIEW") {
        c.reviewUsd += usd;
        c.reviewBob += bob;
        c.reviewCount += 1;
      } else {
        c.unpaidUsd += usd;
        c.unpaidBob += bob;
        c.unpaidCount += 1;
      }
    }
    // A deactivated service with nothing to show for this period adds only noise.
    if (s.is_active || c.expectedCount > 0) out.push(c);
  }
  return out;
}

/**
 * The phone used to remind a member: their own profile number wins; the number the leader
 * registered for the group is only a fallback.
 */
export function resolveMemberPhone(
  profilePhone: string | null,
  groupPhone: string | null,
): { phone: string | null; source: MemberPhoneSource | null } {
  if (profilePhone) return { phone: profilePhone, source: "profile" };
  if (groupPhone) return { phone: groupPhone, source: "group" };
  return { phone: null, source: null };
}

type ContactPhoneRow = { user_id: string; contact_phone: string | null };

/** Contact phones the leader registered, by user id. RLS lets members read their group's rows. */
async function loadGroupContactPhones(db: Db, groupId: string) {
  const { data, error } = await db
    .from("group_members")
    .select("user_id, contact_phone")
    .eq("group_id", groupId)
    .returns<ContactPhoneRow[]>();
  check("contact phones", error);
  return new Map(
    (data ?? []).map((m) => [m.user_id, m.contact_phone] as const),
  );
}

function buildQueue(
  records: FlatRecord[],
  receiptUrls: Map<string, string>,
  groupPhones: Map<string, string | null>,
) {
  const toItem = (r: FlatRecord): QueueItem => {
    const groupPhone = groupPhones.get(r.userId) ?? null;
    const effective = resolveMemberPhone(r.profilePhone, groupPhone);
    return {
      id: r.row.id,
      status: r.row.status,
      memberId: r.userId,
      memberName: r.memberName,
      memberPhone: effective.phone,
      memberPhoneSource: effective.source,
      memberProfilePhone: r.profilePhone,
      memberGroupPhone: groupPhone,
      serviceName: r.serviceName,
      periodStart: r.row.period_start,
      dueDate: r.row.due_date,
      amountUsd: Number(r.row.amount_usd),
      amountBob: Number(r.row.amount_bob),
      submittedAt: r.row.submitted_at,
      lastRemindedAt: r.row.last_reminded_at,
      needsReminder: r.row.needs_reminder,
      receiptUrl: r.row.receipt_path
        ? (receiptUrls.get(r.row.receipt_path) ?? null)
        : null,
      rejectionReason: r.row.rejection_reason,
    };
  };

  const review = records
    .filter((r) => r.row.status === "UNDER_REVIEW")
    .sort((a, b) =>
      (a.row.submitted_at ?? "").localeCompare(b.row.submitted_at ?? ""),
    );
  const unpaid = records
    .filter(
      (r) =>
        r.subStatus === "ACTIVE" &&
        (r.row.status === "PENDING" || r.row.status === "REJECTED"),
    )
    .sort(
      (a, b) =>
        Number(b.row.needs_reminder) - Number(a.row.needs_reminder) ||
        a.row.due_date.localeCompare(b.row.due_date),
    );
  return [...review, ...unpaid].map(toItem);
}

type RosterSubscriptionRow = {
  id: string;
  user_id: string;
  service_id: string;
  profiles: Embed<{ full_name: string | null; whatsapp_phone: string | null }>;
};

/** ACTIVE subscriptions of every service of the group, with the member's profile. RLS lets leaders read them. */
async function loadRosterSubscriptions(db: Db, groupId: string) {
  const { data, error } = await db
    .from("service_subscriptions")
    .select(
      "id, user_id, service_id, profiles(full_name, whatsapp_phone), group_services!inner(group_id)",
    )
    .eq("status", "ACTIVE")
    .eq("group_services.group_id", groupId)
    .order("joined_at", { ascending: true })
    .returns<RosterSubscriptionRow[]>();
  check("roster subscriptions", error);
  return data ?? [];
}

/** Lower ranks need the leader's attention first. */
function rosterRank(entry: RosterEntry): number {
  const r = entry.record;
  if (!r) return 4;
  if ((r.status === "PENDING" || r.status === "REJECTED") && r.overdue) return 0;
  if (r.status === "PENDING" || r.status === "REJECTED") return 1;
  if (r.status === "UNDER_REVIEW") return 2;
  return 3;
}

/**
 * Members of each service. Built from the records already loaded (current period, ACTIVE
 * subscriptions only), the group's subscriptions and the contact phones: no per-member queries.
 */
function buildRosters(
  serviceRows: ServiceRow[],
  subscriptions: RosterSubscriptionRow[],
  records: FlatRecord[],
  receiptUrls: Map<string, string>,
  groupPhones: Map<string, string | null>,
  rate: number,
  today: string,
): Record<string, RosterEntry[]> {
  const currentRecord = new Map<string, FlatRecord>();
  for (const r of records) {
    if (r.subStatus !== "ACTIVE") continue;
    if (r.row.period_start !== currentPeriodStart(r.billingDay, today)) continue;
    currentRecord.set(`${r.serviceId}:${r.userId}`, r);
  }

  const rosters: Record<string, RosterEntry[]> = {};
  for (const s of serviceRows) {
    const approxBob = ceilBob(Number(s.price_per_seat_usd) * rate);
    const entries: RosterEntry[] = [];
    for (const sub of subscriptions) {
      if (sub.service_id !== s.id) continue;
      const profile = one(sub.profiles);
      const groupPhone = groupPhones.get(sub.user_id) ?? null;
      const profilePhone = profile?.whatsapp_phone ?? null;
      const effective = resolveMemberPhone(profilePhone, groupPhone);
      const r = currentRecord.get(`${s.id}:${sub.user_id}`) ?? null;
      const unpaid = r?.row.status === "PENDING" || r?.row.status === "REJECTED";
      entries.push({
        subscriptionId: sub.id,
        memberId: sub.user_id,
        memberName: profile?.full_name?.trim() || "Miembro sin nombre",
        memberPhone: effective.phone,
        memberPhoneSource: effective.source,
        memberProfilePhone: profilePhone,
        memberGroupPhone: groupPhone,
        seatAmountBob: r ? ceilBob(Number(r.row.amount_bob)) : approxBob,
        amountApproximate: !r,
        record: r
          ? {
              id: r.row.id,
              status: r.row.status,
              periodStart: r.row.period_start,
              dueDate: r.row.due_date,
              overdue: unpaid && r.row.due_date < today,
              amountUsd: Number(r.row.amount_usd),
              amountBob: Number(r.row.amount_bob),
              lastRemindedAt: r.row.last_reminded_at,
              receiptUrl:
                r.row.status === "UNDER_REVIEW" && r.row.receipt_path
                  ? (receiptUrls.get(r.row.receipt_path) ?? null)
                  : null,
            }
          : null,
      });
    }
    entries.sort(
      (a, b) =>
        rosterRank(a) - rosterRank(b) ||
        a.memberName.localeCompare(b.memberName, "es"),
    );
    rosters[s.id] = entries;
  }
  return rosters;
}

export async function loadLeaderData(
  db: Db,
  groupId: string,
  today: string,
) {
  const [servicesRes, seats, records, groupPhones, rosterSubs, fx] = await Promise.all([
    db
      .from("group_services")
      .select(
        `id, name, price_per_seat_usd, max_seats, billing_day, is_active, qr_image_path, ${CREDENTIAL_COLUMNS}`,
      )
      .eq("group_id", groupId)
      .order("created_at", { ascending: true })
      .returns<ServiceRow[]>(),
    loadSeatCounts(db, groupId),
    loadGroupRecords(db, groupId),
    loadGroupContactPhones(db, groupId),
    loadRosterSubscriptions(db, groupId),
    getTodayExchangeRate(),
  ]);
  check("services", servicesRes.error);
  const serviceRows = servicesRes.data ?? [];

  const queueRecords = records.filter(
    (r) =>
      r.row.status === "UNDER_REVIEW" ||
      (r.subStatus === "ACTIVE" &&
        (r.row.status === "PENDING" || r.row.status === "REJECTED")),
  );
  // Each key is checked against its row through RLS before it is signed (10 minutes).
  const [qrUrls, receiptUrls] = await Promise.all([
    signQrUrls(db, serviceRows.map((s) => s.qr_image_path)),
    signReceiptUrls(
      db,
      queueRecords.map((r) => r.row.receipt_path),
    ),
  ]);

  const services: ManagedService[] = serviceRows.map((s) => {
    const creds = toCredentials(one(s.service_credentials));
    return {
      id: s.id,
      name: s.name,
      priceUsd: Number(s.price_per_seat_usd),
      maxSeats: s.max_seats,
      seatsUsed: seats.get(s.id) ?? 0,
      billingDay: s.billing_day,
      isActive: s.is_active,
      hasQr: !!s.qr_image_path,
      qrUrl: s.qr_image_path
        ? (qrUrls.get(s.qr_image_path)?.viewUrl ?? null)
        : null,
      credentials: creds ?? {
        accountEmail: null,
        accountPassword: null,
        inviteLink: null,
        extraInstructions: null,
      },
    };
  });

  return {
    services,
    collections: summarize(serviceRows, records, today),
    queue: buildQueue(queueRecords, receiptUrls, groupPhones),
    rosters: buildRosters(
      serviceRows,
      rosterSubs,
      records,
      receiptUrls,
      groupPhones,
      fx.rate,
      today,
    ),
  };
}

// ---------------------------------------------------------------------------
// Member
// ---------------------------------------------------------------------------

export type CatalogService = {
  id: string;
  name: string;
  priceUsd: number;
  approxBob: number;
  billingDay: number;
  seatsUsed: number;
  maxSeats: number;
  subscriptionId: string | null;
  /** False when the group is archived: nobody can subscribe to its services. */
  subscribable: boolean;
};

export type MemberRecord = {
  id: string;
  status: PaymentStatus;
  periodStart: string;
  dueDate: string;
  amountUsd: number;
  amountBob: number;
  rate: number;
  rejectionReason: string | null;
  receiptUrl: string | null;
  overdue: boolean;
  /** True when the record belongs to the current billing period of its service. */
  isCurrentPeriod: boolean;
};

export type MemberSubscription = {
  subscriptionId: string;
  serviceId: string;
  serviceName: string;
  billingDay: number;
  qrUrl: string | null;
  qrDownloadUrl: string | null;
  record: MemberRecord | null;
  credentials: CredentialsData | null;
};

type CatalogRow = {
  id: string;
  name: string;
  price_per_seat_usd: number | string;
  max_seats: number;
  billing_day: number;
};

type SubscriptionRow = {
  id: string;
  service_id: string;
  group_services: Embed<{
    id: string;
    name: string;
    billing_day: number;
    qr_image_path: string | null;
    service_credentials: Embed<CredentialsRow>;
  }>;
};

export async function loadMemberData(
  db: Db,
  userId: string,
  groupId: string,
  today: string,
) {
  const [catalogRes, groupRes, seats, subsRes, records, fx] = await Promise.all([
    db
      .from("group_services")
      .select("id, name, price_per_seat_usd, max_seats, billing_day")
      .eq("group_id", groupId)
      .eq("is_active", true)
      .order("created_at", { ascending: true })
      .returns<CatalogRow[]>(),
    db
      .from("groups")
      .select("archived_at")
      .eq("id", groupId)
      .maybeSingle<{ archived_at: string | null }>(),
    loadSeatCounts(db, groupId),
    db
      .from("service_subscriptions")
      .select(
        `id, service_id, group_services!inner(id, name, billing_day, qr_image_path, ${CREDENTIAL_COLUMNS})`,
      )
      .eq("user_id", userId)
      .eq("status", "ACTIVE")
      .eq("group_services.group_id", groupId)
      .order("joined_at", { ascending: true })
      .returns<SubscriptionRow[]>(),
    loadGroupRecords(db, groupId, userId),
    getTodayExchangeRate(),
  ]);
  check("catalog", catalogRes.error);
  check("group", groupRes.error);
  check("subscriptions", subsRes.error);
  const archived = (groupRes.data?.archived_at ?? null) !== null;

  const subs = (subsRes.data ?? []).flatMap((s) => {
    const service = one(s.group_services);
    return service ? [{ id: s.id, service }] : [];
  });

  // Current-period record of each subscription, else the most recent one.
  const recordFor = (subscriptionServiceId: string, billingDay: number) => {
    const periodStart = currentPeriodStart(billingDay, today);
    const own = records.filter(
      (r) => r.serviceId === subscriptionServiceId && r.subStatus === "ACTIVE",
    );
    return own.find((r) => r.row.period_start === periodStart) ?? own[0] ?? null;
  };
  const chosen = new Map(
    subs.map((s) => [s.id, recordFor(s.service.id, s.service.billing_day)]),
  );

  const qrPaths = subs.map((s) => s.service.qr_image_path);
  const receiptPaths = [...chosen.values()]
    .filter((r) => r?.row.receipt_path && r.row.status !== "APPROVED")
    .map((r) => r!.row.receipt_path);
  const [qrUrls, receiptUrls] = await Promise.all([
    signQrUrls(db, qrPaths),
    signReceiptUrls(db, receiptPaths),
  ]);

  const subscriptionByService = new Map(subs.map((s) => [s.service.id, s.id]));
  const catalog: CatalogService[] = (catalogRes.data ?? []).map((s) => {
    const priceUsd = Number(s.price_per_seat_usd);
    return {
      id: s.id,
      name: s.name,
      priceUsd,
      approxBob: ceilBob(priceUsd * fx.rate),
      billingDay: s.billing_day,
      seatsUsed: seats.get(s.id) ?? 0,
      maxSeats: s.max_seats,
      subscriptionId: subscriptionByService.get(s.id) ?? null,
      subscribable: !archived,
    };
  });

  const subscriptions: MemberSubscription[] = subs.map((s) => {
    const r = chosen.get(s.id) ?? null;
    const path = s.service.qr_image_path;
    const periodStart = currentPeriodStart(s.service.billing_day, today);
    return {
      subscriptionId: s.id,
      serviceId: s.service.id,
      serviceName: s.service.name,
      billingDay: s.service.billing_day,
      qrUrl: path ? (qrUrls.get(path)?.viewUrl ?? null) : null,
      qrDownloadUrl: path ? (qrUrls.get(path)?.downloadUrl ?? null) : null,
      credentials: toCredentials(one(s.service.service_credentials)),
      record: r
        ? {
            id: r.row.id,
            status: r.row.status,
            periodStart: r.row.period_start,
            dueDate: r.row.due_date,
            amountUsd: Number(r.row.amount_usd),
            amountBob: Number(r.row.amount_bob),
            rate: Number(r.row.exchange_rate_applied),
            rejectionReason: r.row.rejection_reason,
            receiptUrl: r.row.receipt_path
              ? (receiptUrls.get(r.row.receipt_path) ?? null)
              : null,
            overdue:
              (r.row.status === "PENDING" || r.row.status === "REJECTED") &&
              r.row.due_date < today,
            isCurrentPeriod: r.row.period_start === periodStart,
          }
        : null,
    };
  });

  // Receipts of the caller that wait for the leader: they stay with the leader if the caller
  // leaves the group.
  const underReviewCount = records.filter(
    (r) => r.row.status === "UNDER_REVIEW",
  ).length;

  return {
    archived,
    catalog,
    subscriptions,
    underReviewCount,
    rate: fx,
  };
}
