# cupo.bo Architecture

Technical architecture of cupo.bo. Phases 1 to 4 were built on Supabase and Vercel. The app is moving to AWS Amplify (Gen 3): hosting, PostgreSQL, auth and storage. This document describes the **target design on Amplify** and says where the code has not caught up yet. The roadmap and user stories are in [`planning.md`](../planning.md) (phase 5 covers the migration). The branch and commit conventions are in [`git-workflow.md`](./git-workflow.md).

> **Migration status.** Done in the repository: Amplify configuration and adapter (`amplify.jsonc`), the Gen 3 schema (`migrations/20261210000000_initial_schema.sql`), auth, session handling and the three backend clients (`lib/backend/*`). **Not done yet:** object storage (`lib/storage/` is a stub that reports "not configured", so QR and receipt uploads fail until the S3 integration exists), the GitHub Actions cron workflow, and the review of the dashboard queries against the Gen 3 limits. The schema was tested against a throwaway PostgreSQL 17 with Gen 3 stubs and against the real local Amplify backend (`aws amplifygen3 local run`). Nothing has been deployed to AWS yet. This is a fresh start: no Supabase data is migrated.

## Contents

1. [Overview](#1-overview)
2. [Backend client rules](#2-backend-client-rules)
3. [proxy.ts](#3-proxyts)
4. [Data model](#4-data-model)
5. [RLS, functions and triggers](#5-rls-functions-and-triggers)
6. [Storage](#6-storage)
7. [Exchange rate and crons](#7-exchange-rate-and-crons)
8. [Dashboards](#8-dashboards)
9. [Diagrams](#9-diagrams)
10. [Security](#10-security)
11. [Hosting, environments and deployment](#11-hosting-environments-and-deployment)

## 1. Overview

cupo.bo lets a group of people in Bolivia split subscriptions (streaming, AI, etc.) without a payment gateway. The Leader of the group publishes a payment QR, Members subscribe to services and pay from their bank app, upload the receipt, and the Leader approves it manually (or marks it paid in cash). Once the payment of the current billing period is approved, the Member can see the service credentials. Prices are in USD. Each charge freezes the BOB amount with the exchange rate of the day it is created.

Stack: Next.js 16.5 (App Router, Cache Components, no `src/`), React 19, Tailwind CSS 3, shadcn/ui (new-york), AWS Amplify Gen 3 (Hosting, backend with PostgreSQL 17 and Better Auth, S3 integration) and GitHub Actions (crons). Package manager: pnpm (hoisted `node_modules`).

How the Amplify backend works (docs: [How the Amplify backend works](https://docs.aws.amazon.com/amplify/latest/userguide/backend-how-it-works.html)):

- **Data API.** A PostgREST-compatible HTTPS API generated from the `public` schema. Every request runs as a database role: `anon` (publishable key only), `authenticated` (publishable key plus the user's JWT, `auth.uid()` returns the user id as `text`) or `service_role` (an AWS SigV4-signed request from an identity with `amplifygen3:Connect`, which bypasses RLS). There is no secret key.
- **Auth.** Managed Better Auth with email and password (email verification and password reset) and Google. Users live in `auth."user"`, which the app can reference but never change with SQL.
- **Backend branches.** Every environment keeps its data in backend branches. A branch has its own database, users, publishable key and URL, and no rows or users are copied between branches (see [section 11](#11-hosting-environments-and-deployment)).

```mermaid
flowchart LR
    Browser["Browser<br/>(Member / Leader)"]

    subgraph Amplify["AWS Amplify app (environments: preview, production)"]
        subgraph Host["Hosting: Next.js compute (Node 24)"]
            Proxy["proxy.ts<br/>(updateSession)"]
            RSC["Server Components<br/>(dashboards)"]
            SA["Server Actions<br/>(app/actions/*)"]
            RH["Route Handlers<br/>/api/cron/*"]
            FXL["lib/fx/exchange-rate.ts<br/>getTodayExchangeRate()"]
        end

        subgraph Backend["Backend branch (own database, users, key and URL)"]
            Auth["Auth (Better Auth)"]
            API["Data API<br/>(PostgREST-compatible)"]
            PG[("PostgreSQL 17<br/>RLS, triggers, RPCs")]
        end
    end

    S3[("S3 bucket<br/>service-qrs/<br/>payment-receipts/")]
    FX["Cucu BCB API<br/>apibcb.cucu.bo"]
    Cron["GitHub Actions<br/>daily-cron.yml"]

    Browser --> Proxy
    Proxy --> RSC
    Proxy --> SA
    Proxy -. "getUser() (only with a session cookie)" .-> Auth
    Proxy -. "/api/cron/* skips the session" .-> RH
    Browser -->|"sign-in, sign-up, reset (SDK)"| Auth
    RSC -->|"publishable key + user JWT"| API
    SA -->|"publishable key + user JWT"| API
    API --> PG
    RSC -->|"presigned GET after an RLS read"| S3
    SA -->|"PutObject / DeleteObject (server side)"| S3
    RSC --> FXL
    Cron -->|"GET + Bearer CRON_SECRET"| RH
    RH --> FXL
    RH -->|"generate_billing_records (service_role, SigV4)"| API
    FXL -->|"exchange_rates, fx_fetch_log (service_role, SigV4)"| API
    FXL --> FX
```

## 2. Backend client rules

The SDK is `@aws-amplifygen3/backend-client-js` (data API and auth) with `@aws-amplifygen3/auth-js` (server session helpers). The data API client re-exports `@supabase/postgrest-js`, so `from(...)`, `rpc(...)` and the query builder behave as before. There are three clients, each in its own file.

| File | Factory | Credentials | Where it is used | Prohibitions |
| --- | --- | --- | --- | --- |
| `lib/backend/client.ts` | `createClient()` (browser singleton, created lazily) with `sessionStore: "cookie"` and `locale: "es"` | `AMPLIFY_BACKEND_URL` and `AMPLIFY_BACKEND_PUBLISHABLE_KEY`, inlined by `env` in `next.config.ts` | Client Components: login, sign-up, forgot and update password, logout, `BackendAuthBootstrap`. | Do not use it on the server. Do not query sensitive data from the browser if a Server Action can do it. |
| `lib/backend/server.ts` | `await createClient()` (per request, memoized with React `cache`) and `await getUser()` | Publishable key plus the user's JWT (`webTokenProvider`), minted from the session cookie on first use | Server Components, Server Actions and Route Handlers that act for the user. All dashboard reads. | Never keep it in a global variable. It has no `.auth` on purpose (its type omits it): read the user with `getUser()`. |
| `lib/backend/admin.ts` | `getAdminClient()` (lazy server singleton) | No key. Every request is SigV4-signed with the runtime's AWS credentials (`defaultChainCredentialsProvider`) | `/api/cron/*` and `lib/fx/exchange-rate.ts` (tables `exchange_rates` and `fx_fetch_log`, and the `generate_billing_records` RPC). | `import 'server-only'`. Never use it to read data for a user. It **bypasses RLS**. |

Notes:

- **Session.** The deployed backend is on another host than the site, so the SDK runs in token mode. With `sessionStore: "cookie"` the browser keeps the session in a first-party cookie (`__Host-<storageKey>.session`) that the server can read. The cookie is written by script and is not HTTP-only, so any script on the site could read it. Against the local backend (same host name, other port) the SDK uses the backend's own HTTP-only cookie instead, and the same server code works.
- **Tokens.** The JWT lasts 15 minutes and the session 7 days. The app stores no token. `createClient()` on the server fetches the JWT once per request, lazily.
- **`getUser()`** calls `createServerAuth(...).getUser()`, the server-authoritative read. `requireUser()` (`lib/auth.ts`) wraps it, redirects to `/auth/login?next=...` when there is no user, and returns `{ supabase, user }`. The variable is still called `supabase` in call sites (a rename is pending). `user.id` is `text`.
- **`await connection()`** runs first inside the server session helper. Under Cache Components and Partial Prefetching the SDK calls `Date.now()`, and without `connection()` Next logs "unstable value `Date.now()` while prerendering" for every page that reads the user.
- **Admin credentials.** On Amplify the environment's execution role signs the requests. In the default scoped permission mode the deployment's session policy already allows `amplifygen3:Connect` on the environment's branches. A role of your own needs `amplifygen3:Connect` and `signin:CreateOAuth2Token` ([Permissions for your app](https://docs.aws.amazon.com/amplify/latest/userguide/add-IAM-roles.html)). On a computer you need AWS credentials with `amplifygen3:Connect` and `AWS_REGION` set, otherwise signing fails with `Cannot determine the SigV4 signing region`. `AWS_REGION` is a reserved name that Amplify sets itself.
- **Authentication flows.**
  - *Sign-up.* `signUp.email({ email, password, name, callbackURL })`. The form asks for the password twice. Email verification is required (`requireEmailVerification` in `amplify.jsonc`), so there is no session after sign-up. The emailed link verifies the address and opens `/auth/login?next=...&notice=verified` (it does not sign the user in). The emails are in Spanish (`locale: "es"`).
  - *Login.* `signIn.email`, then `rpc("ensure_profile")`, then `router.push(next)`. An unverified user gets `EMAIL_NOT_VERIFIED` and the backend sends a new link. Messages come from `authErrorMessage()` (`lib/backend/errors.ts`), never from the backend text.
  - *Google.* `signIn.social({ provider: "google", callbackURL: "/auth/callback?next=..." })`, then `location.assign(data.url)`. The backend returns the browser to the **root of the site** with `?amplifygen3_code=...`. The client created by `BackendAuthBootstrap` (in `app/layout.tsx`) exchanges the code, then opens the callback URL. `/auth/callback` checks the session on the server, calls `ensure_profile` and redirects to `next` (validated with `safeNext`), or to `/auth/error`.
  - *Password reset.* `requestPasswordReset({ email, redirectTo: "/auth/update-password" })`. The link arrives at `/auth/update-password?token=...` and `resetPassword({ token, newPassword })` ends every session, so the user signs in again (`/auth/login?notice=reset`).
  - *Profile.* A migration cannot add a trigger on `auth."user"`, so `ensure_profile()` creates the `profiles` row. It runs after password login, in `/auth/callback` and before subscribing (`service_subscriptions.user_id` references `profiles`).
  - The auth emails use the shared sender (about 100 emails per day per AWS account and Region, and it drops `example.com`-style test domains). Add a custom SMTP server (`platform.customEmail.smtp`) before real traffic.

## 3. proxy.ts

Since Next.js 16 the `middleware` file convention is deprecated and has been renamed to `proxy`. The installed documentation (`node_modules/next/dist/docs/app/api-reference/file-conventions/proxy.md`) says:

> "The `proxy.js|ts` file is used to write Proxy and run code on the server before a request is completed."
> "Proxy executes before routes are rendered. It's particularly useful for implementing custom server-side logic like authentication, logging, or handling redirects."
> "Proxy defaults to using the Node.js runtime. The `runtime` config option is not available in Proxy files."

The file lives in the project root (at the same level as `app/`), exports a `proxy` function (or `default`) and an optional `config.matcher`. On Amplify, `proxy.ts` needs Next.js 16.2 or later (the app uses 16.5), runs in its own compute function and has a 10 second limit.

In this repository:

- `proxy.ts` exports `proxy(request)`, which delegates to `updateSession()` from `lib/backend/proxy.ts`.
- `updateSession()` first checks whether the request has a session cookie (`getSessionCookie`). Without one there is nothing to validate and no backend call is made. With one it calls `createServerAuth(...).getUser()` with a 5 second timeout, then applies the route rules.
- **Cookie writes.** Reading the session can extend or end it. A Server Component cannot set cookies, so the proxy passes `setCookies` and copies the cookies onto the response, **only for page loads** (GET or HEAD without the `rsc`, `next-action` or prefetch headers). A background request that finishes after the user signed in or out would otherwise bring the old session back.
- **Backend down.** If the backend does not answer (no status or 5xx) the request goes through and the page decides, instead of sending everybody to the login page.
- The `matcher` excludes `_next/static`, `_next/image`, `favicon.ico` and the `.svg`, `.png`, `.jpg`, `.jpeg`, `.gif` and `.webp` images. It still matches `/api/cron/*`.
- **Cron exemption.** `updateSession()` returns `NextResponse.next()` for any path that starts with `/api/cron/`. The GitHub Actions workflow sends no session. The route handlers authenticate themselves with `CRON_SECRET` (`lib/cron.ts`).
- **Sign-in code exemption.** A request with `amplifygen3_code` in the query string is never redirected, so the client on the page can exchange the one-time code.
- The proxy is a convenience, not the authorization. Pages and actions call `requireUser()` and RLS is the real barrier.

Current access rules:

| Route | Without a session | With a session |
| --- | --- | --- |
| `/auth/*` (login, sign-up, forgot-password, etc.) | Public | Redirects to `/dashboard`, except `/auth/callback` and `/auth/update-password`. |
| `/join/[inviteCode]` | Public (group preview through the `get_group_by_invite` RPC) | Accessible. |
| `/api/cron/*` | Skips the proxy. The handler answers `401` without the bearer secret. | Same. |
| Any request with `amplifygen3_code` | Passes through. | Passes through. |
| Any other route (including `/`) | Redirects to `/auth/login?next=<original route>` | Accessible. |

## 4. Data model

The schema is created by one migration, `migrations/20261210000000_initial_schema.sql` (the final state of the four Supabase migrations of phases 2 to 4). User ids are `text` (Better Auth ids) and reference `auth."user"(id)`.

Enums:

- `payment_status`: `PENDING`, `UNDER_REVIEW`, `APPROVED`, `REJECTED`.
- `subscription_status`: `ACTIVE`, `CANCELLED`.

`group_members.role` is `text` with `CHECK (role in ('LEADER','MEMBER'))`. There is no `member_role` enum.

```mermaid
%% Schema as defined by migrations/20261210000000_initial_schema.sql (Amplify Gen 3, PostgreSQL 17).
%% auth_user stands for auth."user" (managed by Amplify auth). Its id is text, not uuid.
%% payment_records copies the exchange rate when the charge is created; there is no foreign key.
%% qr_image_path and receipt_path hold S3 keys of the single connected bucket.
erDiagram
    auth_user ||--|| profiles : "has profile (ensure_profile)"
    auth_user ||--o{ groups : "owns (owner_id)"
    auth_user ||--o{ group_members : "joins (user_id)"
    groups ||--o{ group_members : "has members"
    groups ||--o{ group_services : "offers"
    group_services ||--o| service_credentials : "has vault"
    group_services ||--o{ service_subscriptions : "has seats"
    profiles ||--o{ service_subscriptions : "subscribes"
    service_subscriptions ||--o{ payment_records : "bills"
    auth_user ||--o{ payment_records : "reviews (reviewed_by)"
    exchange_rates ||..o{ payment_records : "rate copied at creation (no FK)"
    exchange_rates ||..o| fx_fetch_log : "same rate_date (no FK)"

    auth_user {
        text id PK "Better Auth id, managed by Amplify"
    }

    profiles {
        text id PK, FK "auth.user.id ON DELETE CASCADE"
        text email "NOT NULL, default empty"
        text full_name
        text avatar_url
        text whatsapp_phone "E.164 CHECK, nullable, no UI yet"
    }

    groups {
        uuid id PK
        text name
        text owner_id FK "auth.user.id, default auth.uid()"
        text invite_code UK "12 hex chars"
        timestamptz created_at
    }

    group_members {
        uuid group_id PK, FK "groups.id ON DELETE CASCADE"
        text user_id PK, FK "auth.user.id ON DELETE CASCADE"
        text role "CHECK LEADER or MEMBER"
        timestamptz joined_at
    }

    group_services {
        uuid id PK
        uuid group_id FK "groups.id ON DELETE CASCADE"
        text name
        numeric price_per_seat_usd "CHECK > 0, numeric(10,2)"
        int max_seats "CHECK > 0"
        int billing_day "CHECK 1..28"
        text qr_image_path "S3 key service-qrs/..."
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
        text user_id FK "profiles.id ON DELETE CASCADE"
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
        text receipt_path "S3 key payment-receipts/..."
        timestamptz submitted_at
        text reviewed_by FK "auth.user.id ON DELETE SET NULL"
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
```

Source: [`diagrams/er-diagram.mmd`](./diagrams/er-diagram.mmd).

### Tables

**`profiles`**. One row per `auth."user"` user, created by `ensure_profile()`.
`id` (`text`, PK, FK to `auth."user".id`, `ON DELETE CASCADE`), `email` (not null), `full_name`, `avatar_url`, `whatsapp_phone` (nullable, `CHECK` `^\+[1-9][0-9]{7,14}$`, E.164, used for `wa.me` links). Name and email come from the JWT claims. There is no `created_at` or `updated_at`. No screen edits `whatsapp_phone` yet (US-03).

**`groups`**. A group with an owner.
`id` (PK), `name`, `owner_id` (`text`, FK to `auth."user".id`, default `auth.uid()`), `invite_code` (unique, default 12 random hex characters, no extension needed), `created_at`.

**`group_members`**. Membership of users in groups.
`group_id` (FK to `groups`, `ON DELETE CASCADE`), `user_id` (`text`, FK to `auth."user"`), `role`, `joined_at`. Composite PK `(group_id, user_id)`. A trigger on `groups` inserts the owner as `LEADER` after every `INSERT`. An `AFTER DELETE` trigger cancels the departing member's subscriptions (see section 5).

**`group_services`**. A shared service within a group.
`id`, `group_id`, `name`, `price_per_seat_usd` (`numeric(10,2)`, `CHECK > 0`), `max_seats` (`int`, `CHECK > 0`), `billing_day` (`int`, `CHECK` between 1 and 28, a normal validated constraint), `qr_image_path` (S3 key `service-qrs/{group_id}/{uuid}.{ext}`), `is_active` (`boolean`, default `true`), `created_at`. An inactive service accepts no new subscriptions and gets no new charges.

**`service_credentials`**. Service credentials, 1:1 relationship.
`service_id` (PK and FK to `group_services`, `ON DELETE CASCADE`), `account_email`, `account_password`, `invite_link`, `extra_instructions`. There is no `updated_at`. Passwords are stored in plain text (see [Security](#10-security)).

**`service_subscriptions`**. A seat that a Member takes in a service.
`id`, `service_id` (`ON DELETE CASCADE`), `user_id` (`text`, FK to **`profiles`**, `ON DELETE CASCADE`), `status` (`subscription_status`, default `ACTIVE`), `joined_at`, `cancelled_at`. The FK targets `profiles` (not `auth."user"`) because `lib/billing/queries.ts` embeds `profiles(...)` through this relationship and PostgREST embeds follow foreign keys. Partial unique index `(service_id, user_id) WHERE status = 'ACTIVE'`, plus indexes on `user_id` and `service_id`. A `CANCELLED` row is history: leaving and joining again creates a new row.

**`payment_records`**. One charge per subscription and billing period.
`id`, `subscription_id` (`ON DELETE CASCADE`), `period_start`, `due_date`, `amount_usd` (`numeric(10,2)`, `CHECK > 0`), `exchange_rate_applied` (`numeric(12,4)`, `CHECK > 0`), `amount_bob` (`numeric(12,2)`), `rate_date` (day of the rate used, `NULL` when the hard-coded fallback was used), `status` (`payment_status`, default `PENDING`), `receipt_path` (S3 key `payment-receipts/{group_id}/{service_id}/{user_id}/{record_id}-{uuid}.{ext}`), `submitted_at`, `reviewed_by` (`text`, FK to `auth."user"`, `ON DELETE SET NULL`), `reviewed_at`, `rejection_reason` (`CHECK` length ≤ 300), `needs_reminder` (default `false`), `last_reminded_at`, `created_at`. Constraint `UNIQUE(subscription_id, period_start)`. `amount_usd`, `exchange_rate_applied`, `amount_bob`, `rate_date`, `period_start` and `due_date` are immutable for end users: the BOB amount is **locked at creation**, even if the rate or the service price changes later.

**`exchange_rates`**. One row per base, target and La Paz day.
`id` (`bigint` identity), `base` (default `'USD'`), `target` (default `'BOB'`), `rate` (`numeric(12,4)`), `fetched_at`, `rate_date` (`NOT NULL`, default today in La Paz), `effective_date` (the date the provider says the rate applies from), `source` (`'bcb'` for rows written by the app), `is_fallback` (default `false`). Unique constraint `(base, target, rate_date)`.

**`fx_fetch_log`**. The claim of the daily provider call.
`rate_date` (PK), `attempted_at`, `success` (`NULL` while in progress), `error`. RLS enabled, no policies, granted only to `service_role`.

### Current billing period

`current_period_start(billing_day, ref)`: if the day of `ref` is greater than or equal to `billing_day`, the period started on `billing_day` of `ref`'s month. Otherwise it started on `billing_day` of the previous month. `ref` defaults to `la_paz_today()`. The TypeScript twin is `currentPeriodStart()` in `lib/billing/format.ts`.

Example with `billing_day = 15`: on March 20 the current billing period starts on March 15. On March 10 it starts on February 15.

Changing `billing_day` moves the start of the current period, so a record of the old period stops counting as "current" (see risk 15 in `planning.md`).

## 5. RLS, functions and triggers

All tables in the `public` schema have RLS enabled and nothing is granted by default on Amplify: the migration grants every table and function explicitly. `anon` has no table access at all.

### Privileges

- `authenticated` gets only the operations the policies cover: `profiles` select and `update (full_name, avatar_url, whatsapp_phone)` (not `email`), `groups` select, insert, delete and `update (name)` (not `owner_id` or `invite_code`), `group_members` select and delete, `group_services` and `service_credentials` full CRUD, `exchange_rates` select, `service_subscriptions` select and insert, `payment_records` select and update.
- `service_role` gets all privileges on every table. It bypasses RLS.
- `fx_fetch_log` is granted to `service_role` only. `aws amplifygen3 local db lint` reports it as `no_api_grant` (neither `anon` nor `authenticated` can reach it). That is intended.
- Functions: `EXECUTE` is revoked from `public`, `anon`, `authenticated` and `service_role`, then granted case by case (table below). Trigger functions have no `EXECUTE` grant for any API role.

### Functions

All are `SECURITY DEFINER` with `set search_path = ''` unless noted.

| Function | Kind | Who can call it | What it does |
| --- | --- | --- | --- |
| `ensure_profile()` | RPC | authenticated | Creates or completes the caller's `profiles` row from the JWT claims (`email`, `name`). Idempotent. A migration cannot add a trigger on `auth."user"`, so the app calls it after sign-in. |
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

The RLS helpers are in `public` and callable through the data API (`/rest/rpc/<name>`). They only answer about the caller's own memberships. Moving them to a private schema is a possible hardening.

`get_my_dashboard_summary()` returns `group_id`, `group_name`, `role`, `services_count` (active services only), `pending_reviews` (leader: `UNDER_REVIEW` records of any period), `expected_usd`, `expected_bob`, `collected_bob`, `unpaid_count` (leader: current-period records of `ACTIVE` subscriptions, plus `APPROVED` ones of cancelled subscriptions; unpaid means `PENDING` or `REJECTED`) and `my_pending_count` (the caller's current-period `PENDING` or `REJECTED` records). The leader-only fields are 0 for members.

### Triggers

| Trigger | Table and event | Function | Effect |
| --- | --- | --- | --- |
| `on_group_created` | `groups`, after insert | `handle_new_group` | Inserts the owner as `LEADER`. |
| `enforce_seat_limit` | `service_subscriptions`, before insert | `enforce_seat_limit` | Locks the service row (`FOR UPDATE`), counts `ACTIVE` subscriptions and raises `SEATS_FULL` when `max_seats` is reached. Serializes concurrent subscribers. |
| `on_subscription_created` | `service_subscriptions`, after insert | `handle_new_subscription` | Inserts the `PENDING` record of the current period with the service price and today's rate (or the latest stored one, or 6.96 when the cache is empty). `due_date` is the later of `period_start` and today. |
| `enforce_payment_transition` | `payment_records`, before update | `enforce_payment_transition` | Validates the change, see below. |
| `on_member_removed` | `group_members`, after delete | `handle_member_removed` | Cancels the member's `ACTIVE` subscriptions to the group's services (`CANCELLED`, `cancelled_at = now()`), which frees the seats, and deletes their receipt-less `PENDING` records. Runs when a member leaves, when the leader removes a member and in the cascades of deleting a group or a user. |

There is no trigger on `auth."user"` (the old `on_auth_user_created`): Amplify refuses it with `permission denied for table user`.

### Trigger `enforce_payment_transition`

RLS does not restrict columns, so an allowed `UPDATE` could change any field. For end users the trigger:

- Rejects any change to `amount_usd`, `exchange_rate_applied`, `amount_bob`, `rate_date`, `period_start`, `due_date`, `subscription_id` and `created_at` (`INVALID_TRANSITION`).
- **Leader** (also a leader who subscribed to their own service): may not touch `receipt_path` or `submitted_at`. Without a status change only `needs_reminder` and `last_reminded_at` may change. Allowed transitions: `UNDER_REVIEW → APPROVED|REJECTED` and `PENDING → APPROVED` (cash payment). `REJECTED` needs a trimmed `rejection_reason` of 1 to 300 characters, `APPROVED` clears it. It sets `reviewed_by` and `reviewed_at`.
- **Subscriber** (owner of an `ACTIVE` subscription): only `PENDING|REJECTED → UNDER_REVIEW`, with a `receipt_path` equal to `payment-receipts/{group_id}/{service_id}/{user_id}/{file}` (one file segment). It cannot change the review fields or the reminder fields. It sets `submitted_at` and clears `rejection_reason`.
- Anything else raises `INVALID_TRANSITION`.
- Everything is allowed without an end user: migrations (`auth.uid()` is null) and `service_role` requests. **A `service_role` request does not have a null `auth.uid()` on Amplify**: the data API sets a placeholder subject (`local-service-role` on the local backend). The trigger therefore also checks the `role` claim (`auth.jwt()->>'role'`, then `current_setting('role')`). Relying on a null uid made `generate_billing_records` fail with `INVALID_TRANSITION` during testing.

### Policies per table

| Table | Rule |
| --- | --- |
| `profiles` | Each user reads and updates their own row (only `full_name`, `avatar_url`, `whatsapp_phone`). They read the profiles of people who share a group (this includes `whatsapp_phone`). No `INSERT` policy: rows come from `ensure_profile()`. |
| `groups`, `group_members`, `group_services` | `SELECT` if `is_group_member` (`groups` also if the caller is the owner). `INSERT` on `groups` only with `owner_id = auth.uid()`. `INSERT`, `UPDATE` and `DELETE` on services only if `is_group_leader`. Joining happens through the join RPC. A Member deletes their own `MEMBER` row, the Leader deletes `MEMBER` rows of the group. Update policies have both `USING` and `WITH CHECK`. |
| `service_subscriptions` | `SELECT` own rows or, as the group's Leader, all rows of the group. `INSERT` own row with `status = 'ACTIVE'` on an active service of a group the caller belongs to. No `UPDATE` or `DELETE` grant: cancelling goes through the RPC and the member-removal trigger. |
| `payment_records` | `SELECT` and `UPDATE` for the subscription's owner and for the group's Leader. What an update may change is decided by `enforce_payment_transition`. No `INSERT` or `DELETE` grant: rows come from the subscription trigger and `generate_billing_records()`. |
| `service_credentials` | `SELECT` if `is_group_leader` or `has_approved_payment(service_id)`. `INSERT`, `UPDATE` and `DELETE` only for the Leader. The group service must be visible to the caller, so a user who left the group loses access. |
| `exchange_rates` | `SELECT` for `authenticated` (public reference data). No write grant: writes only with `service_role`. |
| `fx_fetch_log` | No policies, `service_role` only. |

### Migrations

`migrations/` is the only place where the schema changes. Amplify applies the files of a deployment in name order, each in its own transaction, before it builds the site ([Tables and migrations](https://docs.aws.amazon.com/amplify/latest/userguide/backend-data.html)).

- **Naming.** `<14-digit UTC timestamp>_<description>.sql`, created with `aws amplifygen3 local migration create --description "..."`. A `.sql` file without that name makes the deployment fail.
- **Never edit an applied file.** The backend records each file with its checksum, and an edit fails the next deployment with `checksum_mismatch`. Write a new migration. A new file must sort after every applied file, otherwise the deployment fails with `out of order` (rename an unapplied file to a later timestamp after a Git merge).
- **No `COMMIT`** inside a file. A failed file is rolled back, the files before it stay applied and the site keeps serving the previous deployment.
- **Destructive SQL runs without a prompt** (`drop table`, `drop column`, `truncate`, column type changes), also in `production`. Take `aws amplifygen3 db dump` first.
- **Reserved.** A migration cannot create or change objects in `auth`, and cannot create schemas named `amplify`, `auth`, `extensions`, `storage` or `realtime`. `pg_cron` is not available, and only 26 extensions are allowed (`pgcrypto` and `uuid-ossp` among them). The schema needs none: `gen_random_uuid()` is built in.
- **Limits.** Data API statement timeouts are 3 s for `anon`, 8 s for `authenticated` and 120 s for `service_role`. A read returns at most 1,000 rows.
- **Local check.** `aws amplifygen3 local run` applies the migrations to a local backend in Docker, `aws amplifygen3 local db lint` audits grants, RLS and `search_path`, and `aws amplifygen3 local reset` replays them. The schema had only the intended `no_api_grant` warning on `fx_fetch_log`.
- **Types.** `aws amplifygen3 backend gen-types --env preview --output-file lib/backend/database.types.ts` writes a `Database` type. It has not been generated yet, so queries still use hand-written types.

### Billing cycle

`generate_billing_records(p_today, p_rate, p_rate_date)` is called by `/api/cron/billing-cycle` as `service_role`. It has catch-up semantics:

- Every `ACTIVE` subscription of an active service gets a `PENDING` record for the period that contains `p_today`, if it has none. A missed day is recovered by the next run.
- `due_date` is the period start. `amount_bob = round(amount_usd × rate, 2)` with the rate rounded to 4 decimals.
- It then recomputes `needs_reminder` for current-period records of `ACTIVE` subscriptions: true when the status is `PENDING` or `REJECTED` and `due_date <= p_today + 3`.
- It returns `{created, flagged}`.

## 6. Storage

**Target design (not implemented yet).** One S3 bucket, connected to the Amplify app with the S3 integration (`aws amplifygen3 integration connect s3 --name storage --id <bucket> --env <env>`), which sets `BUCKET_NAME` and `BUCKET_REGION` and lets the server code call `GetObject`, `PutObject`, `DeleteObject` and `ListBucket` with the environment's role. Public access to the bucket is blocked and the browser never gets bucket credentials.

| Prefix | Key | Written by | Read by | Deleted by |
| --- | --- | --- | --- | --- |
| `service-qrs/` | `service-qrs/{group_id}/{uuid}.{ext}` | The server, after checking that the caller leads the group (RLS write on `group_services`) | Group Members, through a presigned GET | The server (replaced or failed uploads) |
| `payment-receipts/` | `payment-receipts/{group_id}/{service_id}/{user_id}/{record_id}-{uuid}.{ext}` | The server, after checking the record through RLS | The owner and the group's Leader, through a presigned GET | The server only, inside the owner's own prefix. Users cannot delete receipts. |

**Access is enforced in app code, not by the bucket.** The integration gives the server code access to every object, so every presign or upload is preceded by reading the owning row **through the caller's RLS client**:

- Download: read `group_services.qr_image_path` or `payment_records.receipt_path` as the user. If the row comes back, presign a 1 hour GET for that key. If it does not, return nothing. This follows the pattern in [Amazon S3](https://docs.aws.amazon.com/amplify/latest/userguide/integrations-amazon-s3.html).
- Upload: check the caller (owner of the record, leader of the group), validate the file (below), build the key from verified ids, `PutObject` from the server, then write the key into the row. The `enforce_payment_transition` trigger checks the receipt prefix. If the row update fails, delete the object.
- Cleanup of obsolete receipts uses the server's own storage credentials after checking that the key is inside `payment-receipts/{group}/{service}/{caller}/` of the verified record (`removeOwnReceipt` in `app/actions/payments.ts`).

**Today.** `lib/storage/index.ts` is the typed interface (`putObject`, `removeObjects`, `signUrls`, `qrObjectKey`, `receiptObjectKey`, `receiptFolder`) with a stub body: uploads and removals return `{ error: { message: "storage is not configured" } }` and `signUrls` logs and returns an empty map. The key builders are final, so the keys written to the database already match the trigger. Until the storage run, creating a service with a QR or uploading a receipt fails with the normal error message.

Server-side file validation (`checkImageFile` in `lib/validation.ts`, shared with the browser for early feedback) stays as it was:

- Allowed types: `image/png`, `image/jpeg`, `image/webp`.
- Maximum size: 5 MB.
- The real type is checked from the first bytes (PNG, JPEG or WebP signature), not only from the declared `file.type`.
- The extension is derived from the detected type, not from the original file name.
- If a step after the upload fails, the uploaded object is deleted so no orphans are left behind.
- Server Actions accept bodies up to 6 MB (`experimental.serverActions.bodySizeLimit`). Hosting compute has its own request limits (see Quotas).
- The bucket can no longer enforce size or MIME type, so these checks are the only ones.

## 7. Exchange rate and crons

### Exchange rate flow

`getTodayExchangeRate()` in `lib/fx/exchange-rate.ts` is the only way the app obtains the rate. It runs from the cron route and, lazily, from page views, and returns `{rate, rateDate, effectiveDate, fetchedAt, source, isFallback}`.

1. **Database first.** If `exchange_rates` has a row for today (La Paz), it is returned (`source: 'db'`). No API call.
2. **Claim.** Otherwise one caller inserts today's row in `fx_fetch_log` (`INSERT ... ON CONFLICT DO NOTHING RETURNING`), so only one request calls the provider. A claim that failed or never finished (`success` is `NULL` or `false`) can be retaken after 10 minutes with a single conditional `UPDATE`.
3. **Fetch.** The claim winner calls `GET https://apibcb.cucu.bo/api/v1/tc/oficial` (override with `FX_API_URL`; 5 second timeout; no cache). The payload is `{ "tc_oficial": { "valor": 11.97, "fecha": "2026-10-06" } }`. `valor` must be a finite number from 1 to 100 and `fecha` a real date. A valid answer is upserted (`rate_date` today, `effective_date` = `fecha`, `source` `'bcb'`, `is_fallback` `false`) and the claim is marked successful.
4. **Fallback order** when the fetch fails or the claim is lost:
   1. the latest stored rate (`source: 'db-latest'`, `isFallback: true`), or today's row if another request stored it meanwhile (`source: 'db'`);
   2. `FX_FALLBACK_RATE` (default 6.96), never stored (`source: 'fallback'`, `isFallback: true`). It is also used when the admin client cannot be created (no `AMPLIFY_BACKEND_URL`).

The official rate is informational. Payments use the rate frozen in each `payment_records` row. All database access of this module uses the SigV4 admin client, so it works only where AWS credentials exist (Amplify runtime, or a computer with credentials and `AWS_REGION`).

### Crons

Amplify has no scheduler for the app and `pg_cron` is not allowed. The documented options are a Lambda invoked by EventBridge Scheduler, or running the job outside the backend and calling the data API ([Run a function on a schedule](https://docs.aws.amazon.com/amplify/latest/userguide/backend-lambda-schedule.html)). cupo.bo keeps its two route handlers and calls them from **GitHub Actions**. The workflow `.github/workflows/daily-cron.yml` (to be added in the FX and billing run) has two jobs and a `workflow_dispatch` trigger:

```yaml
on:
  schedule:
    - cron: "30 4 * * *"   # exchange-rate
    - cron: "0 5 * * *"    # billing-cycle
  workflow_dispatch:
# each job: curl --fail -H "Authorization: Bearer ${{ secrets.CRON_SECRET }}" "$SITE_URL/api/cron/<name>"
```

| Route | UTC schedule | Time in Bolivia | Purpose |
| --- | --- | --- | --- |
| `/api/cron/exchange-rate` | `30 4 * * *` | 00:30 | Makes sure today's rate is stored. |
| `/api/cron/billing-cycle` | `0 5 * * *` | 01:00 | Creates the `PENDING` records of the current period and the reminder flags. |

Properties of GitHub scheduled workflows that matter here:

- A scheduled run can start late, especially at busy times such as the top of the hour, and a run can be skipped. The handlers are idempotent and billing catches up, so a late or missed run is recovered by the next one.
- GitHub **disables scheduled workflows after 60 days without repository activity** in public repositories. Re-enable them in the Actions tab, or keep some activity. `workflow_dispatch` allows a manual run.
- The workflow needs the secret `CRON_SECRET` (same value as in Amplify) and the site URL (a repository variable). A failed `curl --fail` marks the run as failed, which makes the `502` and `503` answers visible.

Rules shared by both handlers (`lib/cron.ts`):

- `Authorization: Bearer ${CRON_SECRET}` is compared in constant time (hash plus `timingSafeEqual`). A missing secret, header or mismatch answers `401` with `Cache-Control: no-store`.
- Reading the request headers keeps the handler dynamic under Cache Components.
- Errors are logged with a code and message only.

**`exchange-rate`**. Calls `getTodayExchangeRate()`. Responds with `{rate, rateDate, source}` and status `200`, or `502` whenever `isFallback` is true (a stale `db-latest` rate after a failed fetch, or the hard-coded fallback).

**`billing-cycle`**. Calls `getTodayExchangeRate()`. If `source` is `'fallback'` (no real rate at all) it answers `503 {error: "no_exchange_rate"}` and creates nothing. A stale `db-latest` rate is accepted. Then it calls `generate_billing_records(today, rate, rateDate)` as `service_role` and answers `{today, rate, source, created, flagged}`, or `500 {error: "billing_failed"}`.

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
│   ├── QR image + "Descargar QR" (presigned URL with a download file name)
│   ├── ReceiptUploadForm (client)        PENDING or REJECTED; client magic-byte check, preview
│   └── CredentialsVaultCard (client)     data only when RLS returns a row; CopyButton per field
└── PaymentHistoryTable (client)          own records, without the member column
```

Shared pieces: `PaymentStatusBadge` (text and icon, not only color), `PaymentHistoryTable` (status, service and member filters, collapsed after 8 rows, stacked cards below `md`), `CopyButton`, `ConfirmActionDialog`.

Data layer:

- `lib/billing/queries.ts` (`server-only`): `loadLeaderData` and `loadMemberData` run their queries in parallel with the user's session (RLS applies). Embedded selects bring member names, phone, service and credentials in one request. The history query is capped at 1000 rows, which is also the data API's hard limit per read.
- `lib/billing/format.ts`: date text built from numeric parts and fixed Spanish month names, pinned to La Paz, so server render and hydration match. `lib/billing/types.ts`: serializable types for the client islands.
- `lib/storage/`: signed URLs (stub until the storage run). `lib/site.ts`: `NEXT_PUBLIC_SITE_URL` or the request host, for the WhatsApp group link.
- Limits to review in the dashboards run: an `authenticated` query must finish in 8 seconds, a read returns at most 1,000 rows (including embedded lists), and the proxy and server functions have 10 and 60 second limits.

Freshness: the Server Actions call `revalidatePath` for `/dashboard` and the group page, so the list updates after each action. `FocusRefresh` calls `router.refresh()` when the window regains focus. There is no Realtime (the Amplify client has none).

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
    participant A as App (Next.js on Amplify)
    participant DB as Amplify backend (data API, RLS and triggers)
    participant S as S3 bucket (payment-receipts/ prefix)
    actor L as Leader
    participant C as Billing cron (GitHub Actions)

    M->>A: Joins a service (subscribeToServiceAction)
    A->>DB: rpc ensure_profile (idempotent)
    A->>DB: INSERT service_subscriptions (service_id, user_id)
    Note over DB: enforce_seat_limit locks the service row and raises SEATS_FULL when no seat is left
    Note over DB: handle_new_subscription inserts a PENDING payment_record with amount_usd, exchange_rate_applied and amount_bob frozen
    DB-->>A: OK
    A-->>M: Subscribed, current charge PENDING

    M->>A: Opens the group page
    A->>DB: SELECT payment_records and service_credentials (as the user, RLS)
    DB-->>A: PENDING record, credentials hidden (0 rows)
    A->>A: Presign GET for the leader QR (service-qrs/ key read through RLS, 1 h)
    A-->>M: QR, amount in Bs. and vault locked

    M->>M: Pays with the bank app (outside the system)
    M->>A: submitPaymentReceiptAction(recordId, file)
    A->>DB: SELECT the record as the user (RLS proves access)
    A->>A: Checks owner, status PENDING or REJECTED, not the leader, size and magic bytes
    A->>S: PutObject payment-receipts/{group_id}/{service_id}/{user_id}/{record_id}-{uuid}.ext (server side)
    A->>DB: UPDATE payment_records SET status UNDER_REVIEW, receipt_path
    Note over DB: enforce_payment_transition checks the key is inside the member prefix
    alt The update fails
        A->>S: DeleteObject the new key (own prefix only)
        A-->>M: Error message
    else The update succeeds and an older receipt exists
        A->>S: DeleteObject the previous key (own prefix only)
        A-->>M: Receipt under review
    end

    L->>A: Opens the group page
    A->>DB: SELECT payment_records of the group with member names
    A->>A: Presign GET for each receipt_path the leader can read (1 h)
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

    C->>A: GET /api/cron/billing-cycle once a day (Bearer CRON_SECRET)
    A->>DB: generate_billing_records(today, rate, rate_date) as service_role (SigV4)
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
    participant C as GitHub Actions (daily-cron.yml)
    participant R as Route /api/cron/exchange-rate
    actor U as User
    participant P as Server Component
    participant F as getTodayExchangeRate
    participant DB as Amplify backend (service_role, SigV4)
    participant API as Cucu BCB API

    C->>R: GET at 04:30 UTC, may start late (Authorization Bearer CRON_SECRET)
    alt Invalid or missing secret
        R-->>C: 401 Unauthorized
    else Valid secret
        R->>F: getTodayExchangeRate()
    end

    Note over U,P: Lazy path, same function as the cron
    U->>P: Opens /dashboard or a group page
    P->>F: getTodayExchangeRate()

    Note over F: Without AWS credentials or AMPLIFY_BACKEND_URL the result is source fallback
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

- **Secrets.** `CRON_SECRET` and `GOOGLE_CLIENT_SECRET` are server-side only. They never have the `NEXT_PUBLIC_` prefix, are never written to logs and are never committed. `.env*` is kept out of git, except `.env.example` with names and placeholders. `GOOGLE_CLIENT_SECRET` is read by the backend only (`${env:GOOGLE_CLIENT_SECRET}` in `amplify.jsonc`, stored with `--secret --scope BACKEND`). `AMPLIFY_BACKEND_URL` and `AMPLIFY_BACKEND_PUBLISHABLE_KEY` are public by design: grants and RLS are what protect the data.
- **No service key.** There is no `service_role` key to leak. The admin client signs with the runtime's AWS role, so the control is IAM: any principal with `amplifygen3:Connect` on a branch acts as `service_role` there. Give that permission only to the Amplify execution role of the same environment, and use a separate role for `preview` and `production`.
- **Admin client.** `lib/backend/admin.ts` includes `import 'server-only'`. It bypasses RLS. It is used by the crons and the exchange rate module. The receipt cleanup no longer needs it: it uses the server's storage credentials after verifying the key against the record and the caller's id.
- **Anyone can sign up.** By default any email can create an account, so `authenticated` means "has an account", not "is approved". Every policy checks membership or ownership, never only the role. Review `emailAndPassword.disableSignUp` if the app ever becomes invite-only.
- **`CRON_SECRET`.** A long random string stored as an Amplify secret and as a GitHub secret, sent as `Authorization: Bearer <value>`. The comparison is constant-time.
- **File validation.** Type, size and magic bytes are validated on the server before uploading (section 6). The server builds the object key from verified identifiers, never from the name the user sends.
- **Input validation.** Server Actions validate with the handwritten helpers in `lib/validation.ts`, which the forms reuse for early feedback. `zod` was not added.
- **Open redirect.** `/auth/callback` and the auth pages validate `next` with `safeNext` so that it only accepts internal relative paths.
- **RLS as the primary control.** Authorization does not depend on the UI. Every table has policies, and `enforce_payment_transition` validates payment changes. The actions also check roles early to give clear messages. The proxy is not an authorization layer.
- **`SECURITY DEFINER` functions.** They use `search_path = ''`, have `EXECUTE` revoked from `public` and every API role, and are granted case by case (trigger functions to nobody). `get_group_by_invite` is the intentional exception for `anon`.
- **Storage access in app code.** The S3 integration grants the whole bucket to the server, so a missing RLS read before presigning would expose any object. Every presign and upload must go through the helpers in `lib/storage/` after reading the owning row as the user. Presigned URLs are bearer links valid for 1 hour and are never logged.
- **Session cookie.** With the deployed backend on another host the session lives in a script-written cookie (`__Host-...session`), not an HTTP-only one. An XSS bug could read it. Keep dependencies and the CSP tight.
- **Phone numbers.** The `profiles` read policy exposes `whatsapp_phone` to everyone who shares a group with the user.
- **Receipts are evidence.** Neither members nor leaders can delete receipt objects through the app. Obsolete uploads are removed only by the server.
- **Plain-text credentials (open risk).** `service_credentials.account_password` is stored unencrypted. Anyone with database access or a backup would see it, and a `service_role` principal reads it freely. When RLS unlocks a row, the plain values travel in the server render of the member's page. Application-level encryption (for example AWS KMS envelope encryption) is still to be evaluated.
- **Invite codes.** `invite_code` is an access secret for the group. It has 48 bits of randomness and cannot be regenerated yet.

## 11. Hosting, environments and deployment

**App and build.** `amplify.jsonc` defines one Amplify app (`cupo-bo`) with a Next.js build: `pnpm install --frozen-lockfile`, then `npx @aws-amplifygen3/adapter-nextjs`, which runs `next build` with the native adapter and writes the deployment bundle to `.amplify/` (git-ignored). The adapter needs Next.js 15.5.15 or later (16.2 or later recommended, and `proxy.ts` needs 16.2). Server code runs on Node 24 in the Region of the app. Cache Components and Partial Prefetching deploy and work, but a Partial Prerender page is rendered on the server for each request instead of serving a prerendered shell.

**pnpm.** The build installs the latest pnpm. pnpm 11 and later read their settings from `pnpm-workspace.yaml`, not from `.npmrc`, so the file sets `nodeLinker: hoisted` (the adapter cannot package the proxy bundle from pnpm's symlinked store) and `allowBuilds: esbuild: true` (otherwise `ERR_PNPM_IGNORED_BUILDS`). `.npmrc` keeps `node-linker=hoisted` for pnpm 10. pnpm 12 also enforces a minimum release age of 24 hours on every lockfile entry, so a lockfile that contains packages published less than a day ago fails `pnpm install --frozen-lockfile` with `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`.

**Environments and backend branches.** Every app has `preview` and `production`. The backend of an app has one branch per Git branch that an environment deploys:

| Deployment | Environment | Backend branch |
| --- | --- | --- |
| Push to `main` | `production` | `production` |
| Push to any other Git branch (for example `develop` or `feat/...`) | `preview` | A branch named after the Git branch |
| Pull request | `preview` | The branch of the pull request's source Git branch |
| `aws amplifygen3 deploy` from a computer | the environment you name (default `preview`) | `source-upload` (shared by every CLI deployment to that environment), or `production` |

A new backend branch starts empty (migrations applied, no rows, no users, new publishable key and URL), and deleting a Git branch or closing a pull request leaves its backend branch in place until `aws amplifygen3 branch delete`. See [`git-workflow.md`](./git-workflow.md#7-amplify-environments-and-migrations) for the team rules.

**Deployment order.** A deployment applies the new migrations first and then builds and deploys the site, so the new site runs on the schema it was built for. Rolling the site back (`aws amplifygen3 rollback`) does **not** roll the database back. Keep each schema change compatible with the code that is live: add a column before the code reads it and drop it after no deployed code uses it.

**Variables and secrets.** Listed in [`planning.md` section 7](../planning.md#7-environment-variables). Amplify sets `AMPLIFY_BACKEND_URL` and `AMPLIFY_BACKEND_PUBLISHABLE_KEY` on every deployment (build and runtime). Names set with `aws amplifygen3 var set` become available on the next deployment.

**Runtime limits that shape the code.** Server-rendered function: 60 seconds. Proxy: 10 seconds. Data API: 3 s (`anon`), 8 s (`authenticated`), 120 s (`service_role`, and no answer after 60 s), 1,000 rows per read, 500 requests per second per branch. A free-plan backend that is not used for 7 days is paused, and a request does not wake it (`aws amplifygen3 backend resume`). A backend with no traffic for 5 minutes sleeps and wakes in seconds, so the first request after a quiet period is slower.
