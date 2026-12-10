# cupo.bo Architecture

Technical architecture of cupo.bo as implemented through Phase 4. The roadmap and user stories are in [`planning.md`](../planning.md). The branch and commit conventions are in [`git-workflow.md`](./git-workflow.md).

> **Schema status.** The schema described here is what the four migrations in `supabase/migrations/` create. None of the Phase 3 and Phase 4 SQL has been applied to the remote Supabase project yet, and the remote may still differ from the repository (see [Existing migration and differences from the target schema](#existing-migration-and-differences-from-the-target-schema)). The SQL was tested against a throwaway PostgreSQL with Supabase stubs, not against the remote project.

## Contents

1. [Overview](#1-overview)
2. [Supabase client rules](#2-supabase-client-rules)
3. [proxy.ts](#3-proxyts)
4. [Data model](#4-data-model)
5. [RLS, functions and triggers](#5-rls-functions-and-triggers)
6. [Storage](#6-storage)
7. [Exchange rate and crons](#7-exchange-rate-and-crons)
8. [Dashboards](#8-dashboards)
9. [Diagrams](#9-diagrams)
10. [Security](#10-security)

## 1. Overview

cupo.bo lets a group of people in Bolivia split subscriptions (streaming, AI, etc.) without a payment gateway. The Leader of the group publishes a payment QR, Members subscribe to services and pay from their bank app, upload the receipt, and the Leader approves it manually (or marks it paid in cash). Once the payment of the current billing period is approved, the Member can see the service credentials. Prices are in USD. Each charge freezes the BOB amount with the exchange rate of the day it is created.

Stack: Next.js 16.5 (App Router, Cache Components, no `src/`), React 19, Tailwind CSS 3, shadcn/ui (new-york), Supabase (Auth, Postgres with RLS, Storage) and Vercel (hosting and Cron). Package manager: pnpm.

```mermaid
flowchart LR
    Browser["Browser<br/>(Member / Leader)"]

    subgraph Vercel["Next.js on Vercel"]
        Proxy["proxy.ts<br/>(updateSession)"]
        RSC["Server Components<br/>(dashboards)"]
        SA["Server Actions<br/>(app/actions/*)"]
        RH["Route Handlers<br/>/api/cron/*"]
        FXL["lib/fx/exchange-rate.ts<br/>getTodayExchangeRate()"]
    end

    subgraph Supabase["Supabase"]
        Auth["Auth"]
        PG[("Postgres + RLS<br/>triggers + RPCs")]
        ST[("Storage<br/>service-qrs<br/>payment-receipts")]
    end

    FX["Cucu BCB API<br/>apibcb.cucu.bo"]
    Cron["Vercel Cron"]

    Browser --> Proxy
    Proxy --> RSC
    Proxy --> SA
    Proxy -. "getClaims()" .-> Auth
    Proxy -. "/api/cron/* skips the session" .-> RH
    RSC -->|"publishable key + session"| PG
    RSC -->|"signed URLs"| ST
    SA -->|"publishable key + session"| PG
    SA -->|"uploads"| ST
    SA -. "receipt cleanup (service role)" .-> ST
    RSC --> FXL
    Browser -->|"OAuth / email"| Auth
    Cron -->|"GET + Bearer CRON_SECRET"| RH
    RH --> FXL
    RH -->|"generate_billing_records (service role)"| PG
    FXL -->|"exchange_rates, fx_fetch_log (service role)"| PG
    FXL --> FX
```

## 2. Supabase client rules

There are three clients. Each one has its own file, key and usage restrictions.

| File | Factory | Key | Where it is used | Prohibitions |
| --- | --- | --- | --- | --- |
| `lib/supabase/client.ts` | `createClient()` (module-level browser singleton, created lazily, `createBrowserClient`) | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Client Components (login, sign-up and logout forms). | Do not use it on the server. Do not query sensitive data from the browser if a Server Action can handle it. |
| `lib/supabase/server.ts` | `await createClient()` (async per-request factory, uses `await cookies()`) | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` + session cookies | Server Components, Server Actions and Route Handlers that act on behalf of the user. All dashboard reads. | Do not store it in a global variable or reuse it across requests. Create a new one on every call. |
| `lib/supabase/admin.ts` | `getAdminClient()` (lazy server singleton) | `SUPABASE_SERVICE_ROLE_KEY` | `/api/cron/*`, the exchange rate module `lib/fx/exchange-rate.ts` (the only table access it makes is `exchange_rates` and `fx_fetch_log`) and the receipt cleanup in `app/actions/payments.ts`. | Never import it from client code (`import 'server-only'`). Never use it to read data on behalf of a user. The one user-triggered use is deleting obsolete receipt objects, and only after the code verified that the path is inside the caller's own folder. It does not persist the session. This key **bypasses RLS**. |

Notes:

- The browser and user actions always go through RLS. The admin client exists for the system.
- `proxy.ts` creates its own client inside `updateSession()` (see section 3).
- The `SUPABASE_SERVICE_ROLE_KEY` key does not have the `NEXT_PUBLIC_` prefix, so Next.js does not expose it to the client bundle.

## 3. proxy.ts

Since Next.js 16 the `middleware` file convention is deprecated and has been renamed to `proxy`. The installed documentation (`node_modules/next/dist/docs/app/api-reference/file-conventions/proxy.md`) says:

> "The `proxy.js|ts` file is used to write Proxy and run code on the server before a request is completed."
> "Proxy executes before routes are rendered. It's particularly useful for implementing custom server-side logic like authentication, logging, or handling redirects."
> "Proxy defaults to using the Node.js runtime. The `runtime` config option is not available in Proxy files."

The file lives in the project root (at the same level as `app/`), exports a `proxy` function (or `default`) and an optional `config.matcher`.

In this repository:

- `proxy.ts` exports `proxy(request)`, which delegates to `updateSession()` from `lib/supabase/proxy.ts`.
- `updateSession()` creates a Supabase client with the request cookies, calls `supabase.auth.getClaims()` to refresh the session and decides whether to redirect.
- The `matcher` excludes `_next/static`, `_next/image`, `favicon.ico` and the `.svg`, `.png`, `.jpg`, `.jpeg`, `.gif` and `.webp` images. It still matches `/api/cron/*`.
- **Cron exemption.** The first statement of `updateSession()` returns `NextResponse.next()` for any path that starts with `/api/cron/`. Vercel Cron sends no session, so without this the proxy would redirect the calls to `/auth/login`. The route handlers authenticate themselves with `CRON_SECRET` (`lib/cron.ts`).
- No code may run between `createServerClient` and `getClaims()`. Removing `getClaims()` can log users out at random.
- The `supabaseResponse` object must be returned as is so that the cookies stay in sync.

Current access rules:

| Route | Without a session | With a session |
| --- | --- | --- |
| `/auth/*` (login, sign-up, forgot-password, etc.) | Public | Redirects to `/dashboard`, except `/auth/callback`, `/auth/confirm` and `/auth/update-password`. |
| `/join/[inviteCode]` | Public (group preview through the `get_group_by_invite` RPC) | Accessible. |
| `/api/cron/*` | Skips the proxy. The handler answers `401` without the bearer secret. | Same. |
| Any other route (including `/`) | Redirects to `/auth/login?next=<original route>` | Accessible. |

## 4. Data model

Enums (created by `20261125000000_phase3_4_billing_fx.sql`):

- `payment_status`: `PENDING`, `UNDER_REVIEW`, `APPROVED`, `REJECTED`.
- `subscription_status`: `ACTIVE`, `CANCELLED`.

`group_members.role` is `text` with `CHECK (role in ('LEADER','MEMBER'))`. There is no `member_role` enum.

```mermaid
%% Schema as defined by the migrations in supabase/migrations (Phases 2 to 4).
%% auth_users stands for auth.users (managed by Supabase Auth).
%% payment_records copies the exchange rate when the charge is created; there is no foreign key.
%% payments is the Phase 2 provisional table, kept only for history (DEPRECATED).
erDiagram
    auth_users ||--|| profiles : "has profile"
    auth_users ||--o{ groups : "owns (owner_id)"
    auth_users ||--o{ group_members : "joins (user_id)"
    groups ||--o{ group_members : "has members"
    groups ||--o{ group_services : "offers"
    group_services ||--o| service_credentials : "has vault"
    group_services ||--o{ service_subscriptions : "has seats"
    profiles ||--o{ service_subscriptions : "subscribes"
    service_subscriptions ||--o{ payment_records : "bills"
    profiles ||--o{ payment_records : "reviews (reviewed_by)"
    exchange_rates ||..o{ payment_records : "rate copied at creation (no FK)"
    exchange_rates ||..o| fx_fetch_log : "same rate_date (no FK)"
    group_services ||--o{ payments : "DEPRECATED"
    auth_users ||--o{ payments : "DEPRECATED"

    auth_users {
        uuid id PK "managed by Supabase Auth"
    }

    profiles {
        uuid id PK, FK "auth.users.id ON DELETE CASCADE"
        text full_name
        text email "added by 20261124000001"
        text avatar_url "added by 20261124000001"
        text whatsapp_phone "E.164 CHECK, nullable, no UI yet"
    }

    groups {
        uuid id PK
        text name
        uuid owner_id FK "auth.users.id"
        text invite_code UK
        timestamptz created_at
    }

    group_members {
        uuid group_id PK, FK "groups.id ON DELETE CASCADE"
        uuid user_id PK, FK "auth.users.id"
        text role "CHECK LEADER or MEMBER"
        timestamptz joined_at
    }

    group_services {
        uuid id PK
        uuid group_id FK "groups.id ON DELETE CASCADE"
        text name
        numeric price_per_seat_usd "CHECK > 0, numeric(10,2)"
        int max_seats "CHECK > 0"
        int billing_day "CHECK 1..28 (NOT VALID)"
        text qr_image_path "bucket service-qrs"
        boolean is_active "default true"
        timestamptz created_at
    }

    service_credentials {
        uuid service_id PK, FK "group_services.id ON DELETE CASCADE"
        text account_email
        text account_password "plain text"
        text invite_link
        text extra_instructions
    }

    service_subscriptions {
        uuid id PK
        uuid service_id FK "group_services.id ON DELETE CASCADE"
        uuid user_id FK "profiles.id ON DELETE CASCADE"
        subscription_status status "ACTIVE or CANCELLED"
        timestamptz joined_at
        timestamptz cancelled_at
    }

    payment_records {
        uuid id PK
        uuid subscription_id FK "service_subscriptions.id ON DELETE CASCADE"
        date period_start UK "UK with subscription_id"
        date due_date
        numeric amount_usd "numeric(10,2), frozen"
        numeric exchange_rate_applied "numeric(12,4), frozen"
        numeric amount_bob "numeric(12,2), frozen"
        date rate_date "day of the rate, NULL if hard-coded"
        payment_status status "default PENDING"
        text receipt_path "bucket payment-receipts"
        timestamptz submitted_at
        uuid reviewed_by FK "profiles.id ON DELETE SET NULL"
        timestamptz reviewed_at
        text rejection_reason "max 300 chars"
        boolean needs_reminder "set by the billing cron"
        timestamptz last_reminded_at "set when the leader sends a reminder"
        timestamptz created_at
    }

    exchange_rates {
        bigint id PK "identity"
        text base UK "default USD"
        text target UK "default BOB"
        numeric rate "numeric(12,4)"
        date rate_date UK "UK (base, target, rate_date), La Paz day"
        date effective_date "date given by the provider"
        text source "bcb"
        boolean is_fallback "default false"
        timestamptz fetched_at
    }

    fx_fetch_log {
        date rate_date PK "one claim per La Paz day"
        timestamptz attempted_at
        boolean success "NULL while in progress"
        text error
    }

    payments {
        uuid id PK
        uuid service_id FK "group_services.id"
        uuid user_id FK "auth.users.id"
        date period
        text status "PENDING, APPROVED or REJECTED"
        timestamptz created_at
    }
```

Source: [`diagrams/er-diagram.mmd`](./diagrams/er-diagram.mmd).

### Tables

**`profiles`**. One row per `auth.users` user.
`id` (PK, FK to `auth.users.id`, `ON DELETE CASCADE`), `full_name`, `email`, `avatar_url`, `whatsapp_phone` (nullable, `CHECK` `^\+[1-9][0-9]{7,14}$`, E.164, used for `wa.me` links). `email` and `avatar_url` are added by `20261124000001`. The `handle_new_user` trigger on `auth.users` creates the row. There is no `created_at` or `updated_at`. No screen edits `whatsapp_phone` yet (US-03).

**`groups`**. A group with an owner.
`id` (PK), `name`, `owner_id` (FK to `auth.users.id`), `invite_code` (unique, default 12 hex characters), `created_at`.

**`group_members`**. Membership of users in groups.
`group_id` (FK to `groups`, `ON DELETE CASCADE`), `user_id` (FK to `auth.users`), `role`, `joined_at`. Composite PK `(group_id, user_id)`. A trigger on `groups` inserts the owner as `LEADER` after every `INSERT`. An `AFTER DELETE` trigger cancels the departing member's subscriptions (see section 5).

**`group_services`**. A shared service within a group.
`id`, `group_id`, `name`, `price_per_seat_usd` (`numeric(10,2)`, `CHECK > 0`), `max_seats` (`int`, `CHECK > 0`), `billing_day` (`int`, `CHECK` between 1 and 28, `NOT VALID`), `qr_image_path` (bucket `service-qrs`), `is_active` (`boolean`, default `true`, added in Phase 3), `created_at`. An inactive service accepts no new subscriptions and gets no new charges.

**`service_credentials`**. Service credentials, 1:1 relationship.
`service_id` (PK and FK to `group_services`, `ON DELETE CASCADE`), `account_email`, `account_password`, `invite_link`, `extra_instructions`. There is no `updated_at`. Passwords are stored in plain text (see [Security](#10-security)).

**`service_subscriptions`**. A seat that a Member takes in a service.
`id`, `service_id` (`ON DELETE CASCADE`), `user_id` (FK to `profiles`, `ON DELETE CASCADE`), `status` (`subscription_status`, default `ACTIVE`), `joined_at`, `cancelled_at`. Partial unique index `(service_id, user_id) WHERE status = 'ACTIVE'`, plus indexes on `user_id` and `service_id`. A `CANCELLED` row is history: leaving and joining again creates a new row.

**`payment_records`**. One charge per subscription and billing period.
`id`, `subscription_id` (`ON DELETE CASCADE`), `period_start`, `due_date`, `amount_usd` (`numeric(10,2)`, `CHECK > 0`), `exchange_rate_applied` (`numeric(12,4)`, `CHECK > 0`), `amount_bob` (`numeric(12,2)`), `rate_date` (day of the rate used, `NULL` when the hard-coded fallback was used), `status` (`payment_status`, default `PENDING`), `receipt_path`, `submitted_at`, `reviewed_by` (FK to `profiles`, `ON DELETE SET NULL`), `reviewed_at`, `rejection_reason` (`CHECK` length ≤ 300), `needs_reminder` (default `false`), `last_reminded_at`, `created_at`. Constraint `UNIQUE(subscription_id, period_start)`. `amount_usd`, `exchange_rate_applied`, `amount_bob`, `rate_date`, `period_start` and `due_date` are immutable for end users: the BOB amount is **locked at creation**, even if the rate or the service price changes later.

**`exchange_rates`**. One row per base, target and La Paz day.
`id` (`bigint` identity), `base` (default `'USD'`), `target` (default `'BOB'`), `rate` (`numeric(12,4)`), `fetched_at`, `rate_date` (`NOT NULL`, default today in La Paz), `effective_date` (the date the provider says the rate applies from), `source` (`'bcb'` for rows written by the app), `is_fallback` (default `false`). Unique index `(base, target, rate_date)`. When the migration added `rate_date` to an existing cache it kept only the latest row per day.

**`fx_fetch_log`**. The claim of the daily provider call.
`rate_date` (PK), `attempted_at`, `success` (`NULL` while in progress), `error`. RLS enabled, no policies, all privileges revoked except for `service_role`.

**`payments`**. The Phase 2 provisional table. **Deprecated** (`COMMENT ON TABLE`), no code reads it, and the policy that depended on it was dropped. It stays so no data is lost.

### Current billing period

`current_period_start(billing_day, ref)`: if the day of `ref` is greater than or equal to `billing_day`, the period started on `billing_day` of `ref`'s month. Otherwise it started on `billing_day` of the previous month. `ref` defaults to `la_paz_today()`. The TypeScript twin is `currentPeriodStart()` in `lib/billing/format.ts`.

Example with `billing_day = 15`: on March 20 the current billing period starts on March 15. On March 10 it starts on February 15.

Changing `billing_day` moves the start of the current period, so a record of the old period stops counting as "current" (see risk 15 in `planning.md`).

## 5. RLS, functions and triggers

All tables in the `public` schema have RLS enabled. `anon` has no access to the Phase 3 and 4 tables.

### Functions

All are `SECURITY DEFINER` with `set search_path = ''` unless noted. `EXECUTE` is revoked from `public` and `anon` and granted only where the table says so.

| Function | Kind | Who can call it | What it does |
| --- | --- | --- | --- |
| `is_group_member(group_id)` | helper | authenticated | `auth.uid()` is a Member of the group. |
| `is_group_leader(group_id)` | helper | authenticated | `auth.uid()` is the `LEADER` of the group. |
| `shares_group_with(user_id)` | helper | authenticated | `auth.uid()` and `user_id` share a group. Used by the `profiles` read policy. |
| `la_paz_today()` | helper (`STABLE`, not definer) | authenticated, service_role | Today's date in `America/La_Paz`. |
| `current_period_start(billing_day, ref)` | helper (`IMMUTABLE`, not definer) | authenticated, service_role | Start of the billing period that contains `ref`. |
| `latest_usd_bob_rate()` | helper | authenticated, service_role | Latest stored USD to BOB rate, `NULL` when the cache is empty. |
| `has_approved_payment(service_id)` | helper | authenticated | The caller has an `ACTIVE` subscription to the service and an `APPROVED` record for the current period. |
| `get_group_by_invite(code)` | RPC | anon, authenticated | Returns only `id`, `name`, `owner_name`, `member_count`. |
| `join_group_by_invite(code)` | RPC | authenticated | Inserts the caller as `MEMBER`, never downgrades a `LEADER`. |
| `create_group_service(...)` | RPC (`SECURITY INVOKER`) | authenticated | Inserts the service and its credentials in one transaction. |
| `cancel_service_subscription(subscription_id)` | RPC | authenticated | Cancels the caller's own subscription, frees the seat, keeps history and deletes receipt-less `PENDING` records. Errors `28000` and `SUBSCRIPTION_NOT_FOUND` (`P0002`, also for someone else's). |
| `get_service_seat_counts(group_id)` | RPC | authenticated | `(service_id, active_seats)` for every service of the group, empty for non-members. |
| `generate_billing_records(today, rate, rate_date)` | RPC | service_role only | See [billing cycle](#billing-cycle). |
| `get_my_dashboard_summary()` | RPC (`SECURITY INVOKER`) | authenticated | One row per group of the caller, see below. |

`get_my_dashboard_summary()` returns `group_id`, `group_name`, `role`, `services_count` (active services only), `pending_reviews` (leader: `UNDER_REVIEW` records of any period), `expected_usd`, `expected_bob`, `collected_bob`, `unpaid_count` (leader: current-period records of `ACTIVE` subscriptions, plus `APPROVED` ones of cancelled subscriptions; unpaid means `PENDING` or `REJECTED`) and `my_pending_count` (the caller's current-period `PENDING` or `REJECTED` records). The leader-only fields are 0 for members.

### Triggers

| Trigger | Table and event | Function | Effect |
| --- | --- | --- | --- |
| `on_auth_user_created` | `auth.users`, after insert | `handle_new_user` | Creates the `profiles` row. |
| `on_group_created` | `groups`, after insert | `handle_new_group` | Inserts the owner as `LEADER`. |
| `enforce_seat_limit` | `service_subscriptions`, before insert | `enforce_seat_limit` | Locks the service row (`FOR UPDATE`), counts `ACTIVE` subscriptions and raises `SEATS_FULL` when `max_seats` is reached. Serializes concurrent subscribers. |
| `on_subscription_created` | `service_subscriptions`, after insert | `handle_new_subscription` | Inserts the `PENDING` record of the current period with the service price and today's rate (or the latest stored one, or 6.96 when the cache is empty). `due_date` is the later of `period_start` and today. |
| `enforce_payment_transition` | `payment_records`, before update | `enforce_payment_transition` | Validates the change, see below. |
| `on_member_removed` | `group_members`, after delete | `handle_member_removed` | Cancels the member's `ACTIVE` subscriptions to the group's services (`CANCELLED`, `cancelled_at = now()`), which frees the seats, and deletes their receipt-less `PENDING` records. Runs when a member leaves, when the leader removes a member and in the cascades of deleting a group or a user. |

### Trigger `enforce_payment_transition`

RLS does not restrict columns, so an allowed `UPDATE` could change any field. For end users (`auth.uid()` not null) the trigger:

- Rejects any change to `amount_usd`, `exchange_rate_applied`, `amount_bob`, `rate_date`, `period_start`, `due_date`, `subscription_id` and `created_at` (`INVALID_TRANSITION`).
- **Leader** (also a leader who subscribed to their own service): may not touch `receipt_path` or `submitted_at`. Without a status change only `needs_reminder` and `last_reminded_at` may change. Allowed transitions: `UNDER_REVIEW → APPROVED|REJECTED` and `PENDING → APPROVED` (cash payment). `REJECTED` needs a trimmed `rejection_reason` of 1 to 300 characters, `APPROVED` clears it. It sets `reviewed_by` and `reviewed_at`.
- **Subscriber** (owner of an `ACTIVE` subscription): only `PENDING|REJECTED → UNDER_REVIEW`, with a `receipt_path` equal to `{group_id}/{service_id}/{user_id}/{file}` (one file segment). It cannot change the review fields or the reminder fields. It sets `submitted_at` and clears `rejection_reason`.
- Anything else raises `INVALID_TRANSITION`.
- With `auth.uid()` null (service role, crons, SQL editor) every change is allowed.

### Policies per table

| Table | Rule |
| --- | --- |
| `profiles` | Each user reads and updates their own row. They read the profiles of people who share a group (this includes `whatsapp_phone`). |
| `groups`, `group_members`, `group_services` | `SELECT` if `is_group_member`. `INSERT`, `UPDATE` and `DELETE` on services only if `is_group_leader`. Joining happens through the join RPC. A Member deletes their own `MEMBER` row, the Leader deletes `MEMBER` rows of the group. |
| `service_subscriptions` | `SELECT` own rows or, as the group's Leader, all rows of the group. `INSERT` own row with `status = 'ACTIVE'` on an active service of a group the caller belongs to. No `UPDATE` or `DELETE` grant: cancelling goes through the RPC and the member-removal trigger. |
| `payment_records` | `SELECT` and `UPDATE` for the subscription's owner and for the group's Leader. What an update may change is decided by `enforce_payment_transition`. No `INSERT` or `DELETE` grant: rows come from the subscription trigger and `generate_billing_records()`. |
| `service_credentials` | `SELECT` if `is_group_leader` or `has_approved_payment(service_id)`. `INSERT`, `UPDATE` and `DELETE` only for the Leader. The group service must be visible to the caller, so a user who left the group loses access. |
| `exchange_rates` | `SELECT` for `authenticated`. No write policy: writes only with the service role. |
| `fx_fetch_log` | No policies, service role only. |
| `payments` (deprecated) | The old read policy is untouched; the table is unused. |

### Existing migration and differences from the target schema

`supabase/migrations/` contains four files, applied in this order:

| Migration | Purpose |
| --- | --- |
| `20261123000000_phase2_groups_services.sql` | Phase 2 draft: tables, helpers, policies, `service-qrs`. Written with assumptions about the remote schema. |
| `20261124000000_phase2_rls_hardening.sql` | Phase 2 hardening (below). |
| `20261124000001_fix_handle_new_user_trigger.sql` | Adds `profiles.email` and `avatar_url` and rewrites `handle_new_user`, which broke every sign-up. |
| `20261125000000_phase3_4_billing_fx.sql` | Phases 3 and 4 (below). Self-contained, idempotent and pasteable into the Supabase SQL Editor after the three earlier ones. |

Known problems that remain:

- **Fresh `supabase db reset`.** The backfill at the end of the first migration inserts `profiles.email`, but that migration creates `profiles` without it (`create table if not exists profiles (id, full_name)`). On a database that has no `profiles` table yet, the statement fails. The remote has the column, which is why it was never noticed. The fix is a new migration or an edit before the first deploy of a clean database.
- `owner_id` and `group_members.user_id` reference `auth.users`, not `profiles`.
- `group_members.role` is `text`, not an enum.
- The first migration still contains a `DO` block that drops all policies of 7 tables before recreating them. It is only safe because it runs before the others.
- No `supabase/config.toml`. The files in `supabase/.temp/` (including `linked-project.json` with the project ref and organization) are still tracked in git: `.gitignore` lists them, but they were committed earlier and ignoring does not untrack them.

### Phase 2 hardening migration

`supabase/migrations/20261124000000_phase2_rls_hardening.sql` is idempotent and runs in one transaction. It has not been applied to the remote project.

- **Helpers.** Recreates `is_group_member` and `is_group_leader` with `search_path = ''`, adds `shares_group_with`, and sets `EXECUTE`.
- **`group_members.role`.** Adds `CHECK (role in ('LEADER','MEMBER'))` when the column is `text`.
- **`profiles`.** Replaces the `using (true)` read policy with `id = auth.uid() or shares_group_with(id)`. Updating one's own row is allowed.
- **`group_members`.** Clients cannot `INSERT` or `UPDATE`. `SELECT` for group Members. `DELETE` of one's own `MEMBER` row and, for the Leader, of `MEMBER` rows of the group.
- **RPCs.** `get_group_by_invite` (format `^[A-Za-z0-9_-]{4,64}$`, same as `isValidInviteCode`), `join_group_by_invite` (`invalid_invite_code` `P0002`, `not_authenticated` `28000`) and `create_group_service`.
- **`group_services` constraints.** `billing_day` 1..28 as `NOT VALID`. After fixing rows with 29 to 31, run `alter table public.group_services validate constraint group_services_billing_day_range;`.
- **Storage `service-qrs`.** Private, 5 MB, png/jpeg/webp. Only `service-qrs` policies are replaced.
- **Indexes** on `group_members(user_id)` and `group_services(group_id)`.

### Phase 3-4 billing and FX migration

`supabase/migrations/20261125000000_phase3_4_billing_fx.sql` (see its header for the numbered sections). It creates the enums, `profiles.whatsapp_phone`, `group_services.is_active`, the new `exchange_rates` columns and unique index, `fx_fetch_log`, the helpers, `service_subscriptions`, `payment_records`, every function and trigger of section 5, the `service_credentials` policies, the `payment-receipts` bucket and its policies. It deletes duplicate `exchange_rates` rows per `(base, target, rate_date)` (cache rows only) and drops any policy on `service_credentials` that still reads the old `payments` table.

### Billing cycle

`generate_billing_records(p_today, p_rate, p_rate_date)` is called by `/api/cron/billing-cycle` with the service role. It has catch-up semantics:

- Every `ACTIVE` subscription of an active service gets a `PENDING` record for the period that contains `p_today`, if it has none. A missed day is recovered by the next run.
- `due_date` is the period start. `amount_bob = round(amount_usd × rate, 2)` with the rate rounded to 4 decimals.
- It then recomputes `needs_reminder` for current-period records of `ACTIVE` subscriptions: true when the status is `PENDING` or `REJECTED` and `due_date <= p_today + 3`.
- It returns `{created, flagged}`.

## 6. Storage

Both buckets are **private**. Public URLs are never used: the server generates signed URLs (1 hour) with a single batched `createSignedUrls` call per bucket and view (`lib/storage.ts`).

| Bucket | Object path | Writes | Reads | Deletes |
| --- | --- | --- | --- | --- |
| `service-qrs` | `{group_id}/{uuid}.{ext}` (legacy objects under `{user_id}/{groupId}-{uuid}.{ext}` stay readable) | The Leader of the group in the first path segment (insert, update) | Group Members, when a service of their group points to the object | The Leader of the group |
| `payment-receipts` | `{group_id}/{service_id}/{user_id}/{record_id}-{uuid}.{ext}` | A group Member, only in their own `user_id` folder (insert) | The owner (`user_id` in the path) and the group's Leader | Nobody through the API. The server removes replaced or failed uploads with the service role (`removeOwnReceipt` in `app/actions/payments.ts`), after checking that the path is `{group_id}/{service_id}/{caller}/{file}` of the verified record. |

`payment-receipts` is private, 5 MB, `image/png`, `image/jpeg` and `image/webp`. It has only an `INSERT` and a `SELECT` policy: no `UPDATE` and no `DELETE`, so a member cannot erase the evidence of a payment and the leader cannot delete a member's receipt. The policies check the folder segments with a `CASE` that avoids a uuid cast error on malformed paths.

Server-side file validation (`checkImageFile` in `lib/validation.ts`, shared with the browser for early feedback):

- Allowed types: `image/png`, `image/jpeg`, `image/webp`.
- Maximum size: 5 MB.
- The real type is checked from the first bytes (PNG, JPEG or WebP signature), not only from the declared `file.type`.
- The extension is derived from the detected type, not from the original file name.
- If a step after the upload fails, the uploaded object is deleted so no orphans are left behind.
- Server Actions accept bodies up to 6 MB (`experimental.serverActions.bodySizeLimit`).

## 7. Exchange rate and crons

### Exchange rate flow

`getTodayExchangeRate()` in `lib/fx/exchange-rate.ts` is the only way the app obtains the rate. It runs from the cron route and, lazily, from page views, and returns `{rate, rateDate, effectiveDate, fetchedAt, source, isFallback}`.

1. **Database first.** If `exchange_rates` has a row for today (La Paz), it is returned (`source: 'db'`). No API call.
2. **Claim.** Otherwise one caller inserts today's row in `fx_fetch_log` (`INSERT ... ON CONFLICT DO NOTHING RETURNING`), so only one request calls the provider. A claim that failed or never finished (`success` is `NULL` or `false`) can be retaken after 10 minutes with a single conditional `UPDATE`.
3. **Fetch.** The claim winner calls `GET https://apibcb.cucu.bo/api/v1/tc/oficial` (override with `FX_API_URL`; 5 second timeout; no cache). The payload is `{ "tc_oficial": { "valor": 11.97, "fecha": "2026-10-06" } }`. `valor` must be a finite number from 1 to 100 and `fecha` a real date. A valid answer is upserted (`rate_date` today, `effective_date` = `fecha`, `source` `'bcb'`, `is_fallback` `false`) and the claim is marked successful.
4. **Fallback order** when the fetch fails or the claim is lost:
   1. the latest stored rate (`source: 'db-latest'`, `isFallback: true`), or today's row if another request stored it meanwhile (`source: 'db'`);
   2. `FX_FALLBACK_RATE` (default 6.96), never stored (`source: 'fallback'`, `isFallback: true`). It is also used when `SUPABASE_SERVICE_ROLE_KEY` is missing.

The official rate is informational. Payments use the rate frozen in each `payment_records` row.

### Crons

Vercel Cron calls app routes with `GET`. The schedules are in `vercel.json`, in UTC. Bolivia is UTC-4 (`America/La_Paz`) with no daylight saving time. One run per day is compatible with the Hobby plan (the run may happen at any time inside the scheduled hour).

```json
{
  "crons": [
    { "path": "/api/cron/exchange-rate", "schedule": "30 4 * * *" },
    { "path": "/api/cron/billing-cycle", "schedule": "0 5 * * *" }
  ]
}
```

| Route | UTC schedule | Time in Bolivia | Purpose |
| --- | --- | --- | --- |
| `/api/cron/exchange-rate` | `30 4 * * *` | 00:30 | Makes sure today's rate is stored. |
| `/api/cron/billing-cycle` | `0 5 * * *` | 01:00 | Creates the `PENDING` records of the current period and the reminder flags. |

Rules shared by both handlers (`lib/cron.ts`):

- `Authorization: Bearer ${CRON_SECRET}` is compared in constant time (hash plus `timingSafeEqual`). A missing secret, header or mismatch answers `401` with `Cache-Control: no-store`.
- Reading the request headers keeps the handler dynamic under Cache Components.
- Errors are logged with a code and message only.

**`exchange-rate`**. Calls `getTodayExchangeRate()`. Responds with `{rate, rateDate, source}` and status `200`, or `502` whenever `isFallback` is true (a stale `db-latest` rate after a failed fetch, or the hard-coded fallback).

**`billing-cycle`**. Calls `getTodayExchangeRate()`. If `source` is `'fallback'` (no real rate at all) it answers `503 {error: "no_exchange_rate"}` and creates nothing. A stale `db-latest` rate is accepted. Then it calls `generate_billing_records(today, rate, rateDate)` and answers `{today, rate, source, created, flagged}`, or `500 {error: "billing_failed"}`.

**WhatsApp reminders.** There is no messaging API. The review queue builds `https://wa.me/<phone>?text=<encoded message>` with `buildWhatsAppReminderUrl()` (`lib/whatsapp.ts`). Without a valid E.164 `whatsapp_phone` the link is `https://wa.me/?text=...` and WhatsApp asks for the contact. The leader opens it in a new tab and presses send. Clicking calls `markReminderSentAction`, which sets `last_reminded_at`.

## 8. Dashboards

Under Cache Components nothing in the dashboards uses `use cache`. Every request-time read sits behind a `Suspense` boundary with a skeleton (`components/skeletons.tsx`, `components/GroupSkeletons.tsx`), and the static shell is prerendered.

### `/dashboard`

```
app/dashboard/page.tsx
├── FxRateBanner (server, Suspense)          getTodayExchangeRate(), warning when isFallback
├── DashboardSummary (server, Suspense)      rpc get_my_dashboard_summary()
│   ├── "Grupos que administro"   → LeaderGroupCard   (reviews badge, collected vs expected, unpaid count)
│   └── "Grupos a los que pertenezco" → MemberGroupCard (pending badge or "Al día")
└── CreateGroupForm (client)
```

### `/dashboard/groups/[groupId]`

`page.tsx` is a synchronous component that wraps `GroupView` in `Suspense`. `GroupView` awaits `params`, validates the UUID (`notFound()` otherwise), calls `requireUser()`, loads the group and the caller's role in parallel (`notFound()` when not a member) and renders one of two server components, each in its own `Suspense`.

```
LeaderGroupDashboard (server)             loadLeaderData(): services + credentials, seat counts, records
├── FocusRefresh (client)                 router.refresh() on window focus, 5 s throttle
├── CopyInviteLink (client)
├── CollectionSummary (server)            expected / collected / in review / unpaid per service, current period
├── ReceiptReviewQueue (client)           UNDER_REVIEW first, then PENDING or REJECTED with needs_reminder first
│   ├── receipt thumbnail + Dialog        full image
│   ├── ConfirmActionDialog               "Marcar pagado (efectivo)" for PENDING
│   ├── RejectDialog                      reason, required, 300 characters
│   └── WhatsApp link                     buildWhatsAppReminderUrl + markReminderSentAction
├── PaymentHistoryTable (client)          all records of the group, with the member column
└── ServiceManager (client)               one collapsible card per service
    ├── EditServiceForm (Dialog)          updateServiceAction, QR replacement with preview
    ├── CredentialsForm (Dialog)          upsertCredentialsAction, password with show toggle
    ├── active checkbox                   updateServiceAction with is_active
    └── CreateServiceForm (Dialog)

MemberGroupDashboard (server)             loadMemberData(): catalog, own subscriptions, own records, rate
├── FocusRefresh (client)
├── ServiceCatalog (client)               "Unirme" / "Sin cupos" / "Suscrito" + "Salir" (ConfirmActionDialog)
├── SubscriptionPaymentCard (server)      one per ACTIVE subscription
│   ├── PaymentStatusBadge, "Vencido" tag, rejection reason
│   ├── QR image + "Descargar QR" (signed URL created with the download option)
│   ├── ReceiptUploadForm (client)        PENDING or REJECTED; client magic-byte check, preview
│   └── CredentialsVaultCard (client)     data only when RLS returns a row; CopyButton per field
└── PaymentHistoryTable (client)          own records, without the member column
```

Shared pieces: `PaymentStatusBadge` (text and icon, not only color), `PaymentHistoryTable` (status, service and member filters, collapsed after 8 rows, stacked cards below `md`), `CopyButton`, `ConfirmActionDialog`.

Data layer:

- `lib/billing/queries.ts` (`server-only`): `loadLeaderData` and `loadMemberData` run their queries in parallel with the user's session (RLS applies). Embedded selects bring member names, phone, service and credentials in one request. The history query is capped at 1000 rows.
- `lib/billing/format.ts`: date text built from numeric parts and fixed Spanish month names, pinned to La Paz, so server render and hydration match. `lib/billing/types.ts`: serializable types for the client islands.
- `lib/storage.ts`: batched signed URLs. `lib/site.ts`: `NEXT_PUBLIC_SITE_URL` or the request host, for the WhatsApp group link.

Freshness: the Server Actions call `revalidatePath` for `/dashboard` and the group page, so the list updates after each action. `FocusRefresh` calls `router.refresh()` when the window regains focus. There is no Realtime.

## 9. Diagrams

Each diagram has its `.mmd` source in [`docs/diagrams/`](./diagrams/). The copies below are identical to the sources.

### 9.1 Entity-relationship model

The diagram is embedded in [section 4](#4-data-model). Source: [`er-diagram.mmd`](./diagrams/er-diagram.mmd).

### 9.2 Subscription, payment, receipt and credentials vault

Source: [`payment-vault-sequence.mmd`](./diagrams/payment-vault-sequence.mmd).

```mermaid
sequenceDiagram
    autonumber
    actor M as Member
    participant A as App (Next.js)
    participant DB as Supabase DB (RLS and triggers)
    participant S as Storage payment-receipts
    actor L as Leader
    participant C as Billing cron

    M->>A: Joins a service (subscribeToServiceAction)
    A->>DB: INSERT service_subscriptions (service_id, user_id)
    Note over DB: enforce_seat_limit locks the service row and raises SEATS_FULL when no seat is left
    Note over DB: handle_new_subscription inserts a PENDING payment_record with amount_usd, exchange_rate_applied and amount_bob frozen
    DB-->>A: OK
    A-->>M: Subscribed, current charge PENDING

    M->>A: Opens the group page
    A->>DB: SELECT payment_records and service_credentials (embedded)
    DB-->>A: PENDING record, credentials hidden (0 rows)
    A->>A: createSignedUrls for the leader QR (service-qrs, 1 h)
    A-->>M: QR, amount in Bs. and vault locked

    M->>M: Pays with the bank app (outside the system)
    M->>A: submitPaymentReceiptAction(recordId, file)
    A->>A: Checks owner, status PENDING or REJECTED, not the leader, size and magic bytes
    A->>S: upload {group_id}/{service_id}/{user_id}/{record_id}-{uuid}.ext
    A->>DB: UPDATE payment_records SET status UNDER_REVIEW, receipt_path
    Note over DB: enforce_payment_transition checks the path is inside the member folder
    alt The update fails
        A->>S: remove the new object (service role, own folder only)
        A-->>M: Error message
    else The update succeeds and an older receipt exists
        A->>S: remove the previous receipt (service role, own folder only)
        A-->>M: Receipt under review
    end

    L->>A: Opens the group page
    A->>DB: SELECT payment_records of the group with member names
    A->>A: createSignedUrls for the receipts (payment-receipts, 1 h)
    A-->>L: Review queue, UNDER_REVIEW first

    alt Approve a receipt
        L->>A: validatePaymentAction(recordId, APPROVED)
        A->>DB: UPDATE status APPROVED
        Note over DB: UNDER_REVIEW to APPROVED, reviewed_by and reviewed_at are set by the trigger
    else Mark paid in cash, no receipt
        L->>A: validatePaymentAction(recordId, APPROVED) after confirming
        A->>DB: UPDATE status APPROVED
        Note over DB: PENDING to APPROVED is allowed for the leader only
    else Reject
        L->>A: validatePaymentAction(recordId, REJECTED, reason)
        A->>DB: UPDATE status REJECTED, rejection_reason (1 to 300 chars)
        A-->>M: Shows the rejection reason
        M->>A: submitPaymentReceiptAction (new receipt)
        Note over M,DB: REJECTED to UNDER_REVIEW again and the reason is cleared
    end

    M->>A: Opens the group page after approval
    A->>DB: SELECT service_credentials
    alt has_approved_payment(service_id) is true
        Note over DB: ACTIVE subscription and an APPROVED record for the current period_start
        DB-->>A: Row with the credentials
        A-->>M: Email, password, invite link and instructions
    else No APPROVED record for the current period
        DB-->>A: 0 rows (RLS)
        A-->>M: Vault locked
    end

    C->>DB: generate_billing_records(today, rate, rate_date) once a day
    Note over DB: Inserts a PENDING record for each ACTIVE subscription whose current period has none
    M->>A: Opens the group page in the new period
    A->>DB: SELECT service_credentials
    DB-->>A: 0 rows, because has_approved_payment looks at the new period_start
    A-->>M: Vault locked again until the new payment is approved
```

### 9.3 Exchange rate flow

Source: [`exchange-rate-cron-sequence.mmd`](./diagrams/exchange-rate-cron-sequence.mmd).

```mermaid
sequenceDiagram
    autonumber
    participant C as Vercel Cron
    participant R as Route /api/cron/exchange-rate
    actor U as User
    participant P as Server Component
    participant F as getTodayExchangeRate
    participant DB as Supabase DB (service role)
    participant API as Cucu BCB API

    C->>R: GET at 04:30 UTC (Authorization Bearer CRON_SECRET)
    alt Invalid or missing secret
        R-->>C: 401 Unauthorized
    else Valid secret
        R->>F: getTodayExchangeRate()
    end

    Note over U,P: Lazy path, same function as the cron
    U->>P: Opens /dashboard or a group page
    P->>F: getTodayExchangeRate()

    Note over F: Without SUPABASE_SERVICE_ROLE_KEY the result is source fallback
    F->>DB: SELECT exchange_rates WHERE USD to BOB and rate_date is today (La Paz)
    alt Today's row exists
        DB-->>F: row, source db, isFallback false
    else No row for today
        F->>DB: INSERT fx_fetch_log (rate_date) ON CONFLICT DO NOTHING
        alt Claim won, or a failed or unfinished claim older than 10 minutes retaken
            F->>API: GET https://apibcb.cucu.bo/api/v1/tc/oficial (timeout 5 s)
            alt Valid payload (valor between 1 and 100, real fecha)
                API-->>F: tc_oficial with valor and fecha
                F->>DB: UPSERT exchange_rates (rate_date today, effective_date fecha, source bcb, is_fallback false)
                F->>DB: UPDATE fx_fetch_log SET success true
                Note over F: source bcb, isFallback false
            else Timeout, HTTP error or unexpected payload
                API--xF: error
                F->>DB: UPDATE fx_fetch_log SET success false, error
                F->>DB: SELECT latest exchange_rates ORDER BY rate_date DESC
                alt A stored rate exists
                    Note over F: source db-latest, isFallback true
                else The table is empty
                    Note over F: source fallback, FX_FALLBACK_RATE (default 6.96), not stored, isFallback true
                end
            end
        else Claim lost (another request is fetching, or it failed less than 10 minutes ago)
            F->>DB: SELECT latest exchange_rates ORDER BY rate_date DESC
            Note over F: source db if today's row appeared meanwhile, else db-latest, else fallback
        end
    end

    F-->>R: FxRate
    alt isFallback is false
        R-->>C: 200 with rate, rateDate and source
    else isFallback is true
        R-->>C: 502 with rate, rateDate and source
    end
    F-->>P: FxRate
    P-->>U: Amounts in Bs., with a warning when isFallback is true
```

### 9.4 Payment states

Source: [`payment-status-state.mmd`](./diagrams/payment-status-state.mmd).

```mermaid
stateDiagram-v2
    [*] --> PENDING : subscription created, or billing cycle for a new period
    PENDING --> UNDER_REVIEW : the Member uploads the receipt
    PENDING --> APPROVED : the Leader marks it paid in cash
    UNDER_REVIEW --> APPROVED : the Leader approves
    UNDER_REVIEW --> REJECTED : the Leader rejects with a reason
    REJECTED --> UNDER_REVIEW : the Member uploads a new receipt
    APPROVED --> [*]

    note right of APPROVED
        APPROVED unlocks the credentials vault
        for that billing period only
    end note

    note left of UNDER_REVIEW
        The enforce_payment_transition trigger validates
        the transitions and the role of whoever performs them
    end note
```

## 10. Security

- **Secrets.** `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` and `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_SECRET` are server-only. They never have the `NEXT_PUBLIC_` prefix, are never written to logs and are never committed. `.env*` is kept out of git, except `.env.example` with names and sample values.
- **Admin client.** `lib/supabase/admin.ts` includes `import 'server-only'`. It bypasses RLS. It is used by the crons, the exchange rate module and the receipt cleanup, which first verifies the object path against the verified record and the caller's id.
- **`CRON_SECRET`.** A long random string configured in Vercel, sent as `Authorization: Bearer <value>`. The comparison is constant-time.
- **File validation.** Type, size and magic bytes are validated on the server before uploading (section 6). The server builds the object path from verified identifiers, never from the name the user sends.
- **Input validation.** Server Actions validate with the handwritten helpers in `lib/validation.ts`, which the forms reuse for early feedback. `zod` was not added.
- **Open redirect.** `/auth/callback` validates `next` so that it only accepts internal relative paths.
- **RLS as the primary control.** Authorization does not depend on the UI. Every table and bucket has policies, and `enforce_payment_transition` validates payment changes. The actions also check roles early to give clear messages.
- **`SECURITY DEFINER` functions.** They use `search_path = ''` and have `EXECUTE` revoked from `public` and `anon` (trigger functions from everyone). `get_group_by_invite` is the intentional exception for `anon`.
- **Signed URLs.** QR and receipt URLs are bearer links valid for 1 hour. They are never logged.
- **Phone numbers.** The `profiles` read policy exposes `whatsapp_phone` to everyone who shares a group with the user.
- **Receipts are evidence.** Neither members nor leaders can delete receipt objects. Obsolete uploads are removed only by the server.
- **Plain-text credentials (open risk).** `service_credentials.account_password` is stored unencrypted. Anyone with access to the database or a backup would see it. When RLS unlocks a row, the plain values travel in the server render of the member's page. Supabase Vault or `pgsodium` is still to be evaluated.
- **Invite codes.** `invite_code` is an access secret for the group. It has 48 bits of randomness and cannot be regenerated yet.
