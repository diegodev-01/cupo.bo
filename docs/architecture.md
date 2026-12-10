# cupo.bo Architecture

Technical architecture of cupo.bo. The roadmap and user stories are in [`planning.md`](../planning.md). The branch and commit conventions are in [`git-workflow.md`](./git-workflow.md).

> **Target schema.** The data model, RLS policies and buckets described here are the **target schema**. It must be reconciled with the remote Supabase project during Phase 1 (see [Existing migration and differences from the target schema](#existing-migration-and-differences-from-the-target-schema)).

## Contents

1. [Overview](#1-overview)
2. [Supabase client rules](#2-supabase-client-rules)
3. [proxy.ts](#3-proxyts)
4. [Data model](#4-data-model)
5. [RLS and helper functions](#5-rls-and-helper-functions)
6. [Storage](#6-storage)
7. [Crons](#7-crons)
8. [Diagrams](#8-diagrams)
9. [Security](#9-security)

## 1. Overview

cupo.bo lets a group of people in Bolivia split subscriptions (streaming, AI, etc.) without a payment gateway. The Leader of the group publishes a payment QR, Members pay from their bank app and upload the receipt, and the Leader approves it manually. Once the payment is approved, the Member can see the service credentials.

Stack: Next.js 16 (App Router, no `src/`), React, Tailwind CSS 3, shadcn/ui, Supabase (Auth, Postgres with RLS, Storage) and Vercel (hosting and Cron).

```mermaid
flowchart LR
    Browser["Browser<br/>(Member / Leader)"]

    subgraph Vercel["Next.js on Vercel"]
        Proxy["proxy.ts<br/>(updateSession)"]
        RSC["Server Components"]
        SA["Server Actions<br/>(app/actions/*)"]
        RH["Route Handlers<br/>/api/cron/*"]
    end

    subgraph Supabase["Supabase"]
        Auth["Auth"]
        PG[("Postgres + RLS")]
        ST[("Storage<br/>service-qrs<br/>payment-receipts")]
    end

    FX["FX API<br/>(FX_API_URL)"]
    Cron["Vercel Cron"]

    Browser --> Proxy
    Proxy --> RSC
    Proxy --> SA
    Proxy -. "getClaims()" .-> Auth
    RSC -->|"publishable key + session"| PG
    SA -->|"publishable key + session"| PG
    SA --> ST
    Browser -->|"OAuth / email"| Auth
    Cron -->|"GET + Bearer CRON_SECRET"| RH
    RH -->|"getAdminClient() (service role)"| PG
    RH --> FX
```

## 2. Supabase client rules

There are three clients. Each one has its own file, key and usage restrictions.

| File | Factory | Key | Where it is used | Prohibitions |
| --- | --- | --- | --- | --- |
| `lib/supabase/client.ts` | `createClient()` (module-level browser singleton, created lazily, `createBrowserClient`) | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Client Components (login, sign-up and logout forms). | Do not use it on the server. Do not query sensitive data from the browser if a Server Action can handle it. |
| `lib/supabase/server.ts` | `await createClient()` (async per-request factory, uses `await cookies()`) | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` + session cookies | Server Components, Server Actions and Route Handlers that act on behalf of the user. | Do not store it in a global variable or reuse it across requests. Create a new one on every call. |
| `lib/supabase/admin.ts` (**pending**, Phase 1) | `getAdminClient()` (server singleton) | `SUPABASE_SERVICE_ROLE_KEY` | Only `/api/cron/*` and system tasks (inserting `exchange_rates`, creating `payment_records`). | Never import it from client code. The file must start with `import 'server-only'`. Never use it in user-triggered Server Actions. Do not persist the session (`persistSession: false`). This key **bypasses RLS**. |

Notes:

- The browser and user actions always go through RLS. The admin client exists only for the system.
- `proxy.ts` creates its own client inside `updateSession()` (see section 3).
- The `SUPABASE_SERVICE_ROLE_KEY` key does not have the `NEXT_PUBLIC_` prefix, so Next.js does not expose it to the client bundle.

## 3. proxy.ts

Since Next.js 16 the `middleware` file convention is deprecated and has been renamed to `proxy`. The installed documentation (`node_modules/next/dist/docs/app/api-reference/file-conventions/proxy.md`) says:

> "The `proxy.js|ts` file is used to write Proxy and run code on the server before a request is completed."
> "Proxy executes before routes are rendered. It's particularly useful for implementing custom server-side logic like authentication, logging, or handling redirects."
> "Proxy defaults to using the Node.js runtime. The `runtime` config option is not available in Proxy files."

The file lives in the project root (at the same level as `app/`), exports a `proxy` function (or `default`) and an optional `config.matcher`. Without a `matcher`, it runs on every request, including static assets.

In this repository:

- `proxy.ts` exports `proxy(request)`, which delegates to `updateSession()` from `lib/supabase/proxy.ts`.
- `updateSession()` creates a Supabase client with the request cookies, calls `supabase.auth.getClaims()` to refresh the session and decides whether to redirect.
- The `matcher` excludes `_next/static`, `_next/image`, `favicon.ico` and the `.svg`, `.png`, `.jpg`, `.jpeg`, `.gif` and `.webp` images.
- No code may run between `createServerClient` and `getClaims()`. Removing `getClaims()` can log users out at random.
- The `supabaseResponse` object must be returned as is so that the cookies stay in sync.

Current access rules:

| Route | Without a session | With a session |
| --- | --- | --- |
| `/auth/*` (login, sign-up, forgot-password, etc.) | Public | Redirects to `/dashboard`, except `/auth/callback`, `/auth/confirm` and `/auth/update-password`. |
| `/join/[inviteCode]` | Public (group preview through the `get_group_by_invite` RPC) | Accessible. |
| Any other route (including `/`) | Redirects to `/auth/login?next=<original route>` | Accessible. |

> **Pending for Phase 4.** The current `matcher` also captures `/api/cron/*`. Because Vercel Cron does not send a session, the proxy would redirect those requests to `/auth/login`. Before the crons are published, `/api/cron` must be excluded from the proxy (through the `matcher` or as a public route). The handler itself authenticates those routes with `CRON_SECRET`.

## 4. Data model

Target schema. Enums:

- `member_role`: `LEADER`, `MEMBER`.
- `payment_status`: `PENDING`, `UNDER_REVIEW`, `APPROVED`, `REJECTED`.
- `subscription_status`: `ACTIVE`, `CANCELLED`.

```mermaid
%% Target schema (Phase 1). It must be reconciled with the remote Supabase project.
%% auth_users stands for auth.users (a table managed by Supabase Auth).
erDiagram
    auth_users ||--|| profiles : "has profile"
    profiles ||--o{ groups : "owns"
    groups ||--o{ group_members : "has members"
    profiles ||--o{ group_members : "joins"
    groups ||--o{ group_services : "offers"
    group_services ||--o| service_credentials : "has vault"
    group_services ||--o{ service_subscriptions : "has seats"
    profiles ||--o{ service_subscriptions : "subscribes"
    service_subscriptions ||--o{ payment_records : "bills"
    exchange_rates ||--o{ payment_records : "prices"
    profiles ||--o{ payment_records : "reviews (reviewed_by)"

    auth_users {
        uuid id PK "managed by Supabase Auth"
    }

    profiles {
        uuid id PK, FK "auth.users.id ON DELETE CASCADE"
        text full_name
        text avatar_url
        text whatsapp_phone "E.164, used for wa.me"
        timestamptz created_at
        timestamptz updated_at
    }

    groups {
        uuid id PK
        text name
        uuid owner_id FK "profiles.id"
        text invite_code UK
        timestamptz created_at
    }

    group_members {
        uuid group_id PK, FK "groups.id ON DELETE CASCADE"
        uuid user_id PK, FK "profiles.id"
        member_role role "LEADER or MEMBER"
        timestamptz joined_at
    }

    group_services {
        uuid id PK
        uuid group_id FK "groups.id"
        text name
        numeric price_per_seat_usd "CHECK > 0, numeric(10,2)"
        int max_seats "CHECK > 0"
        smallint billing_day "CHECK 1..28"
        text qr_image_path "bucket service-qrs"
        boolean is_active
        timestamptz created_at
    }

    service_credentials {
        uuid service_id PK, FK "group_services.id ON DELETE CASCADE"
        text account_email
        text account_password
        text invite_link
        text extra_instructions
        timestamptz updated_at
    }

    service_subscriptions {
        uuid id PK
        uuid service_id FK "group_services.id"
        uuid user_id FK "profiles.id"
        subscription_status status "ACTIVE or CANCELLED"
        timestamptz joined_at
        timestamptz cancelled_at
    }

    payment_records {
        uuid id PK
        uuid subscription_id FK "service_subscriptions.id"
        date period_start UK "UK with subscription_id"
        date due_date
        numeric amount_usd "numeric(10,2)"
        numeric amount_bob "numeric(12,2)"
        bigint exchange_rate_id FK "exchange_rates.id"
        payment_status status "default PENDING"
        text receipt_path "bucket payment-receipts"
        timestamptz submitted_at
        uuid reviewed_by FK "profiles.id"
        timestamptz reviewed_at
        text rejection_reason
        timestamptz created_at
    }

    exchange_rates {
        bigint id PK "identity"
        text base UK "default USD"
        text target UK "default BOB"
        numeric rate "numeric(12,4)"
        text source
        date rate_date UK "UK (base, target, rate_date)"
        timestamptz fetched_at
    }
```

Source: [`diagrams/er-diagram.mmd`](./diagrams/er-diagram.mmd).

### Tables

**`profiles`**. One row per `auth.users` user.
`id` (PK, FK to `auth.users.id`, `ON DELETE CASCADE`), `full_name`, `avatar_url`, `whatsapp_phone` (E.164 format, used for `wa.me` links), `created_at`, `updated_at`. The `handle_new_user` trigger on `auth.users` creates it.

**`groups`**. A group with an owner.
`id` (PK), `name`, `owner_id` (FK to `profiles.id`), `invite_code` (unique), `created_at`.

**`group_members`**. Membership of users in groups.
`group_id` (FK to `groups`, `ON DELETE CASCADE`), `user_id` (FK to `profiles`), `role` (`member_role`), `joined_at`. Composite PK `(group_id, user_id)`. A trigger on `groups` inserts the owner as `LEADER` after every `INSERT`.

**`group_services`**. A shared service within a group.
`id`, `group_id`, `name`, `price_per_seat_usd` (`numeric(10,2)`, `CHECK > 0`), `max_seats` (`int`, `CHECK > 0`), `billing_day` (`smallint`, `CHECK` between 1 and 28, to avoid problems with short months), `qr_image_path` (bucket `service-qrs`), `is_active`, `created_at`.

**`service_credentials`**. Service credentials, 1:1 relationship.
`service_id` (PK and FK to `group_services`, `ON DELETE CASCADE`), `account_email`, `account_password`, `invite_link`, `extra_instructions`, `updated_at`. They are currently stored in plain text (see [Security](#9-security)).

**`service_subscriptions`**. A seat that a Member takes in a service.
`id`, `service_id`, `user_id`, `status` (`subscription_status`), `joined_at`, `cancelled_at`. Partial unique index `(service_id, user_id) WHERE status = 'ACTIVE'`. The subscriber must be a Member of the service's group. The seat limit (number of `ACTIVE` subscriptions ≤ `max_seats`) is enforced in a `SECURITY DEFINER` function or a trigger that locks the service row (`SELECT ... FOR UPDATE`) to avoid race conditions.

**`payment_records`**. One charge per subscription and billing period.
`id`, `subscription_id`, `period_start` (start date of the billing period), `due_date`, `amount_usd` (`numeric(10,2)`), `amount_bob` (`numeric(12,2)`), `exchange_rate_id` (FK to `exchange_rates`), `status` (`payment_status`, default `PENDING`), `receipt_path` (bucket `payment-receipts`), `submitted_at`, `reviewed_by` (FK to `profiles`), `reviewed_at`, `rejection_reason`, `created_at`. Constraint `UNIQUE(subscription_id, period_start)`.

**`exchange_rates`**. Historical exchange rates.
`id` (`bigint` identity), `base` (default `'USD'`), `target` (default `'BOB'`), `rate` (`numeric(12,4)`), `source`, `rate_date`, `fetched_at`. Constraint `UNIQUE(base, target, rate_date)`.

### Current billing period

`period_start` is the date whose day equals `billing_day` in the current month if today is greater than or equal to `billing_day`. Otherwise, it is that date in the previous month. The reference time zone is `America/La_Paz`.

Example with `billing_day = 15`: on March 20 the current billing period starts on March 15. On March 10 it starts on February 15.

## 5. RLS and helper functions

All tables in the `public` schema have RLS enabled.

### Helper functions

All four are `SECURITY DEFINER` with `set search_path = ''` (every reference is schema-qualified). They avoid infinite RLS recursion when `group_members` is queried from its own policies. `EXECUTE` is revoked from `public` and `anon` and granted to `authenticated`. `is_group_member`, `is_group_leader` and `shares_group_with` exist in `20261124000000_phase2_rls_hardening.sql`; `has_approved_payment` is still pending (Phase 3).

| Function | Returns `true` when |
| --- | --- |
| `is_group_member(group_id)` | `auth.uid()` is a Member of the group. |
| `is_group_leader(group_id)` | `auth.uid()` is the `LEADER` of the group. |
| `shares_group_with(user_id)` | `auth.uid()` and `user_id` are Members of at least one common group. Used by the `profiles` read policy. |
| `has_approved_payment(service_id)` | `auth.uid()` has an `ACTIVE` subscription to the service and a `payment_records` row in `APPROVED` status for the current `period_start`. |

### Policies per table

| Table | Rule |
| --- | --- |
| `profiles` | Each user reads and updates their own row. They read the profiles of people who share a group with them. |
| `groups`, `group_members`, `group_services` | `SELECT` if `is_group_member`. `INSERT`, `UPDATE` and `DELETE` on services only if `is_group_leader`. Joining a group happens through the join RPC or Server Action, never through a direct `INSERT` with an arbitrary role. |
| `service_credentials` | The Leader has full CRUD. A Member has `SELECT` only if `has_approved_payment(service_id)`. |
| `service_subscriptions` | A Member creates and cancels their own. The group's Leader reads all subscriptions to their services. |
| `payment_records` | The Member reads their own and can only move `PENDING` or `REJECTED` to `UNDER_REVIEW` with `receipt_path` set. The group's Leader moves `UNDER_REVIEW` to `APPROVED` or `REJECTED`. Rows are inserted by the cron with the service role. |
| `exchange_rates` | `SELECT` for `authenticated`. Writes only with the service role. |

### Trigger `enforce_payment_transition`

RLS does not restrict columns, so an allowed `UPDATE` could change any field. The `BEFORE UPDATE` trigger on `payment_records`:

- Checks that the status transition is one of the allowed ones (see the state diagram).
- Checks the role of the actor: the Member who owns the subscription for `PENDING|REJECTED → UNDER_REVIEW`, the group's Leader for `UNDER_REVIEW → APPROVED|REJECTED`.
- Requires `receipt_path` when moving to `UNDER_REVIEW` and `rejection_reason` when moving to `REJECTED`.
- Prevents user sessions from modifying `amount_usd`, `amount_bob`, `exchange_rate_id`, `period_start` and `subscription_id`.
- Fills in `submitted_at`, `reviewed_by` and `reviewed_at` with server-side values.

### Existing migration and differences from the target schema

The repository does contain one migration, `supabase/migrations/20261123000000_phase2_groups_services.sql` (243 lines, commit `6719bdd` on `dev`). There is no `supabase/config.toml`. The migration was written with explicit assumptions about a remote Phase 1 schema, so it must be reconciled. Differences found:

| Topic | Current migration | Target schema |
| --- | --- | --- |
| Roles | `group_members.role text` with `CHECK` | `member_role` enum |
| Payments | `payments(service_id, user_id, period, status)` table with `PENDING/APPROVED/REJECTED` statuses | `service_subscriptions` + `payment_records` with `UNDER_REVIEW` |
| `profiles` | Only `id`, `full_name`. The backfill inserts an `email` column that the `CREATE TABLE` statement does not define (it only works if the remote table already has it) | Adds `avatar_url`, `whatsapp_phone`, `created_at`, `updated_at` |
| `profiles` read access | `using (true)` for every `authenticated` user | Only the user's own profile and those of shared groups |
| `owner_id` and `user_id` | FK to `auth.users` | FK to `profiles` |
| `billing_day` | 1 to 31 | 1 to 28 |
| `group_services` | No `is_active` | With `is_active` |
| `exchange_rates` | No `source`, `rate_date` or unique constraint | With all three |
| Helper `search_path` | `public` | `''` |
| Joining groups | The `members join self` policy allows a direct `INSERT` with `role = 'MEMBER'` | Only through an RPC or Server Action |
| `service-qrs` bucket | Read for any `authenticated` user. Write if the user is a Leader of any group (`is_any_leader`) and the folder is their `auth.uid()` | Read only for group Members (signed URL). Write only by the group's Leader |
| Credentials | Policy checks `payments.period` = first day of the month | `has_approved_payment` checks `period_start` |
| Destructive | A `DO` block drops **all** existing policies on 7 tables before recreating them | Incremental migrations, no bulk drops |

The Phase 2 differences (helper `search_path`, `profiles` read access, joining groups, the `service-qrs` bucket and `billing_day`) are addressed by the migration described in the next section. The table above still describes the original migration.

In addition, `supabase/.temp/` (which includes `linked-project.json` with the project `ref` and organization) is tracked in git. These are local CLI files and should be added to `.gitignore` in Phase 1.

### Phase 2 hardening migration

`supabase/migrations/20261124000000_phase2_rls_hardening.sql` is a new, idempotent migration that runs in one transaction. The original Phase 2 migration is not edited because it may already be applied remotely. At the time of writing it has not been applied to the remote project.

What it changes:

- **Helpers.** Recreates `is_group_member` and `is_group_leader` with `search_path = ''`, adds `shares_group_with`, and sets `EXECUTE` (revoked from `public` and `anon`, granted to `authenticated`). No policy uses `is_any_leader()` any more; the function is dropped unless something else depends on it.
- **`group_members.role`.** It stays `text`. The migration adds `CHECK (role in ('LEADER','MEMBER'))` when the column is `text` and no equivalent check exists. If the remote column is already the `member_role` enum, it is left alone. Moving to the enum is still open.
- **`profiles`.** The `using (true)` read policy is replaced by `id = auth.uid() or shares_group_with(id)`. Updating one's own row is allowed, with `WITH CHECK`.
- **`group_members`.** Clients cannot `INSERT` or `UPDATE`. `SELECT` for group Members. `DELETE` of one's own `MEMBER` row (a Leader cannot leave) and, for the Leader, of `MEMBER` rows of the group.
- **RPCs** (`SECURITY DEFINER`, `search_path = ''` unless noted):
  - `get_group_by_invite(p_invite_code text)` returns only `id`, `name`, `owner_name` and `member_count`. It checks the code format (`^[A-Za-z0-9_-]{4,64}$`, the same as `isValidInviteCode` in `lib/groups.ts`). `EXECUTE` for `anon` and `authenticated`.
  - `join_group_by_invite(p_invite_code text)` returns the `group_id`. It requires `auth.uid()`, inserts `(group_id, auth.uid(), 'MEMBER')` with `ON CONFLICT DO NOTHING` (an existing `LEADER` is never downgraded) and raises `invalid_invite_code` (`P0002`) or `not_authenticated` (`28000`). `EXECUTE` for `authenticated` only.
  - `create_group_service(...)` is `SECURITY INVOKER`, so RLS still applies. It inserts the `group_services` row and, when any credential field is non-empty, the `service_credentials` row, in one transaction. `EXECUTE` for `authenticated`.
- **`group_services` constraints.** `price_per_seat_usd > 0` and `max_seats > 0` are ensured. `billing_day` moves from 1..31 to 1..28 as `group_services_billing_day_range ... NOT VALID`: it is enforced on every new or updated row, but rows that already hold 29 to 31 do not break the migration. After fixing those rows, run `alter table public.group_services validate constraint group_services_billing_day_range;`.
- **Storage `service-qrs`.** Private bucket, 5 MB limit, `image/png`, `image/jpeg` and `image/webp` only. Path convention `{group_id}/{uuid}.{ext}` (see [Storage](#6-storage)). Only `service-qrs` policies on `storage.objects` are replaced.
- **Indexes** on `group_members(user_id)` and `group_services(group_id)` when no index leads with those columns.

Still pending for Phase 3 (not touched by this migration):

- Replace the provisional `payments` table with `service_subscriptions` and `payment_records`, and add `has_approved_payment` and the `enforce_payment_transition` trigger.
- Rewrite the `service_credentials` read policy to use `has_approved_payment` (today it checks `payments.period` and the calendar month).
- The `payment-receipts` bucket and its policies.
- Credentials encryption (Vault or `pgsodium`).

## 6. Storage

Both buckets are **private**. Public URLs are never used: the app generates short-lived signed URLs on the server.

| Bucket | Object path | Writes | Reads |
| --- | --- | --- | --- |
| `service-qrs` | `{group_id}/{uuid}.{ext}` (legacy objects under `{user_id}/{groupId}-{uuid}.{ext}` stay readable) | The Leader of the group in the first path segment | Group Members, with a signed URL (1 h) |
| `payment-receipts` | `{group_id}/{service_id}/{user_id}/{payment_record_id}.{ext}` | The payment owner (`user_id` in the path = `auth.uid()`) | The owner and the group's Leader, with a signed URL |

The `storage.objects` policies use the paths to decide access. In `service-qrs`, writes require `is_group_leader` on the first path segment (checked as a uuid before casting, so other paths are rejected instead of raising an error), and reads require a `group_services` row whose `qr_image_path` equals the object name and whose group the user belongs to, which also covers legacy paths. In `payment-receipts`, the first segment (`group_id`) lets `is_group_leader` read, and the third (`user_id`) lets the owner write and read.

Server-side file validation (`createServiceAction` already does it for the QR; `uploadReceiptAction` must repeat it):

- Allowed types: `image/png`, `image/jpeg`, `image/webp`.
- Maximum size: 5 MB.
- The real type is checked from the file's first bytes (PNG, JPEG or WebP signature), not only from the declared `file.type`.
- The extension is derived from the detected type, not from the original file name.
- If a step after the upload fails, the uploaded object is deleted so no orphans are left behind.

## 7. Crons

Vercel Cron calls app routes with `GET`. Schedules are in UTC. One run per day is compatible with the Hobby plan. Bolivia is UTC-4 (`America/La_Paz`) and does not observe daylight saving time.

The configuration will live in `vercel.json` (it does not exist today):

```json
{
  "crons": [
    { "path": "/api/cron/exchange-rate", "schedule": "0 12 * * *" },
    { "path": "/api/cron/billing-cycle", "schedule": "0 13 * * *" }
  ]
}
```

| Route | UTC schedule | Time in Bolivia | Purpose |
| --- | --- | --- | --- |
| `/api/cron/exchange-rate` | `0 12 * * *` | 08:00 | Fetches the exchange rate and stores it in `exchange_rates`. |
| `/api/cron/billing-cycle` | `0 13 * * *` | 09:00 | Creates the day's `PENDING` charges. |

Rules shared by the handlers:

- They validate `Authorization: Bearer ${CRON_SECRET}` and respond `401` if it does not match.
- They use `getAdminClient()` to write.
- They are idempotent: a second run on the same day does not duplicate rows.
- They log errors in the function log.

**`exchange-rate`**. Queries `FX_API_URL` (a Cucu-style provider; the exact endpoint is still to be verified), checks that the exchange rate is a finite number greater than 0 and does an `upsert` into `exchange_rates` by `(base, target, rate_date)`. If the provider fails, it keeps the last stored exchange rate, logs the error and responds `502`.

**`billing-cycle`**. For each active service whose `billing_day` matches today's date in La Paz, it creates a `PENDING` `payment_records` row for every `ACTIVE` subscription, with `amount_bob = amount_usd × the day's exchange rate`, using `INSERT ... ON CONFLICT (subscription_id, period_start) DO NOTHING`. The day is calculated in the `America/La_Paz` time zone, not from the server's UTC time.

**WhatsApp reminders.** There is no messaging API. The Leader's interface generates `https://wa.me/<whatsapp_phone>?text=<encoded message>` links (using `encodeURIComponent`) and the Leader opens them manually.

## 8. Diagrams

Each diagram has its `.mmd` source in [`docs/diagrams/`](./diagrams/).

### 8.1 Entity-relationship model

The diagram is embedded in [section 4](#4-data-model). Source: [`er-diagram.mmd`](./diagrams/er-diagram.mmd).

### 8.2 Payment, receipt and credentials vault

Source: [`payment-vault-sequence.mmd`](./diagrams/payment-vault-sequence.mmd).

```mermaid
sequenceDiagram
    autonumber
    actor M as Member
    participant A as App (Next.js)
    participant DB as Supabase DB (RLS)
    participant S as Storage (payment-receipts)
    participant B as Bank
    actor L as Leader

    M->>A: Opens the service
    A->>DB: SELECT payment_records (status PENDING) + exchange_rates (latest exchange rate)
    DB-->>A: Charge for the billing period, amount in USD and BOB
    A->>S: createSignedUrl for the QR (service-qrs)
    S-->>A: Signed URL (1 h)
    A-->>M: Shows the QR and the amount in BOB

    M->>B: Pays with their bank app (outside the system)
    B-->>M: Payment receipt

    M->>A: uploadReceiptAction(paymentRecordId, file)
    A->>A: Validates the file type and size
    A->>S: upload to {group_id}/{service_id}/{user_id}/{payment_record_id}.{ext}
    S-->>A: OK
    A->>DB: UPDATE payment_records SET status UNDER_REVIEW, receipt_path
    Note over DB: The enforce_payment_transition trigger validates PENDING or REJECTED to UNDER_REVIEW
    DB-->>A: OK
    A-->>M: Receipt under review

    L->>A: Opens the list of pending payments
    A->>DB: SELECT payment_records (status UNDER_REVIEW) of the group
    DB-->>A: Payments under review
    A->>S: createSignedUrl for the receipt
    S-->>A: Signed URL
    A-->>L: Shows the receipt and the amount

    alt The Leader approves
        L->>A: reviewPaymentAction(paymentRecordId, APPROVED)
        A->>DB: UPDATE status APPROVED, reviewed_by, reviewed_at
        Note over DB: enforce_payment_transition validates UNDER_REVIEW to APPROVED and that the actor is the Leader
        DB-->>A: OK
    else The Leader rejects
        L->>A: reviewPaymentAction(paymentRecordId, REJECTED, reason)
        A->>DB: UPDATE status REJECTED, rejection_reason
        DB-->>A: OK
        A-->>M: Payment rejected with a reason
        M->>A: uploadReceiptAction (new receipt)
        Note over M,DB: The status goes back to UNDER_REVIEW and the review is repeated
    end

    M->>A: Requests the service credentials
    A->>DB: SELECT service_credentials WHERE service_id
    alt has_approved_payment(service_id) is true
        DB-->>A: Row with the credentials
        A-->>M: Shows the account, password and link
    else Payment not approved yet
        DB-->>A: 0 rows (RLS)
        A-->>M: Credentials locked
    end
```

### 8.3 Exchange rate cron

Source: [`exchange-rate-cron-sequence.mmd`](./diagrams/exchange-rate-cron-sequence.mmd).

```mermaid
sequenceDiagram
    autonumber
    participant C as Vercel Cron
    participant R as Route Handler /api/cron/exchange-rate
    participant FX as FX API (FX_API_URL)
    participant DB as Supabase DB
    actor U as Client (browser)
    participant SC as Server Component

    C->>R: GET /api/cron/exchange-rate (Authorization Bearer CRON_SECRET)
    alt Invalid or missing secret
        R-->>C: 401 Unauthorized
    else Valid secret
        R->>FX: GET USD to BOB exchange rate
        alt The API responds successfully
            FX-->>R: JSON with the exchange rate
            R->>R: Validates the response (finite number greater than 0)
            R->>DB: getAdminClient().upsert exchange_rates (base, target, rate_date)
            DB-->>R: OK
            R-->>C: 200 OK
        else The API fails or the response is invalid
            FX--xR: Error, timeout or invalid data
            R->>R: Logs the error and keeps the latest exchange rate
            R-->>C: 502 Bad Gateway
        end
    end

    U->>SC: Opens a service or the dashboard
    SC->>DB: SELECT latest USD to BOB exchange rate (RLS: authenticated can read)
    DB-->>SC: rate
    SC-->>U: Amount in BOB calculated with the exchange rate
```

### 8.4 Payment states

Source: [`payment-status-state.mmd`](./diagrams/payment-status-state.mmd).

```mermaid
stateDiagram-v2
    [*] --> PENDING : billing-cycle cron creates the charge
    PENDING --> UNDER_REVIEW : the Member uploads the receipt
    UNDER_REVIEW --> APPROVED : the Leader approves
    UNDER_REVIEW --> REJECTED : the Leader rejects with a reason
    REJECTED --> UNDER_REVIEW : the Member uploads the receipt again
    APPROVED --> [*]

    note right of APPROVED
        APPROVED unlocks the credentials vault
        for the billing period
    end note

    note left of UNDER_REVIEW
        The enforce_payment_transition trigger validates
        the transitions and the role of whoever performs them
    end note
```

## 9. Security

- **Secrets.** `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` and `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_SECRET` are server-only. They never have the `NEXT_PUBLIC_` prefix, are never written to logs and are never committed. `.env*` is kept out of git, except `.env.example` with names and sample values.
- **Admin client.** `lib/supabase/admin.ts` includes `import 'server-only'` so the build fails if anyone imports it from a Client Component. It bypasses RLS, so only the crons use it.
- **`CRON_SECRET`.** A long random string, configured in Vercel. Vercel sends it as `Authorization: Bearer <value>` in cron calls. The handler compares the value and responds `401` if it does not match. A constant-time comparison (`crypto.timingSafeEqual`) is advisable.
- **File validation.** MIME type and size are validated on the server before uploading (see section 6). The server builds the object path from validated identifiers, never from the name the user sends.
- **Input validation.** Phase 2 Server Actions validate on the server with the handwritten helpers in `lib/validation.ts`, which the forms reuse for early feedback. No validation library (`zod`) has been added; decide whether to adopt one in Phase 3.
- **Open redirect.** `/auth/callback` validates the `next` parameter so that it only accepts internal relative paths. `proxy.ts` generates `next` from the app's own original route.
- **RLS as the primary control.** Authorization does not depend on the UI. Every table and bucket has policies, and a trigger validates payment transitions.
- **`SECURITY DEFINER` functions.** They use `search_path = ''` and have `EXECUTE` revoked from `public` when `anon` must not be able to call them. `get_group_by_invite` is the intentional exception: it returns the group name, the owner name and the Member count to anyone who has the invite code.
- **Plain-text credentials (open risk).** `service_credentials.account_password` is stored unencrypted. Anyone who gains access to the database or a backup would see them. In Phase 3, Supabase Vault or `pgsodium` (encryption at rest with decryption controlled by a function) must be evaluated, deciding whether the added complexity is worth it. Until then, RLS limits reads to the Leader and to Members with an approved payment.
- **Invite codes.** `invite_code` is an access secret for the group. It must have enough entropy and the Leader should be able to regenerate it.
