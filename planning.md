# cupo.bo: Planning

Product planning document: vision, current status, phased roadmap and user stories. The technical details are in [`docs/architecture.md`](./docs/architecture.md). The branch and commit conventions are in [`docs/git-workflow.md`](./docs/git-workflow.md).

## Contents

1. [Project vision](#1-project-vision)
2. [Architecture summary](#2-architecture-summary)
3. [Current status](#3-current-status)
4. [Phased roadmap](#4-phased-roadmap)
5. [User stories](#5-user-stories)
6. [Risks and open decisions](#6-risks-and-open-decisions)
7. [Environment variables](#7-environment-variables)

## 1. Project vision

**Problem.** In Bolivia, splitting a subscription (streaming, AI, storage) among friends or family is awkward. There is no accessible payment gateway for this case. Whoever manages the account keeps track in WhatsApp and spreadsheets, collects payments through a bank QR, asks for screenshots and shares the password over chat. On top of that, the service is priced in dollars while payment is made in bolivianos.

**Solution.** cupo.bo organizes that flow without handling the money:

1. The **Leader** creates a group, invites people with a link and publishes a service with its price per seat in USD, the number of seats, the billing day and their **bank QR**.
2. Each **Member** subscribes to the services they want. The app calculates the amount in BOB using the day's exchange rate.
3. The Member pays from their bank app (outside the system) and **uploads the receipt**.
4. The Leader reviews the receipt and **approves or rejects** it manually.
5. Once the payment is approved, the Member sees the service **credentials**. Before that, the database does not return them (RLS).
6. Each month the system generates the new charges, and the Leader sends reminders through **WhatsApp** with a `wa.me` link.

The app does not process or hold money. It only records, validates and unlocks.

## 2. Architecture summary

Full details in [`docs/architecture.md`](./docs/architecture.md).

**Stack.** Next.js 16.5 (App Router with Cache Components, no `src/`), React 19, Tailwind CSS 3, shadcn/ui, Supabase (Auth, Postgres with RLS, Storage) and Vercel (hosting and Cron). Package manager: pnpm.

**Three Supabase clients and their rules.**

| Client | File | Key | Rule |
| --- | --- | --- | --- |
| Browser | `lib/supabase/client.ts` | Publishable | Singleton, only in Client Components. |
| Server | `lib/supabase/server.ts` | Publishable + cookies | New async factory on every request (`await cookies()`). Never global. |
| Admin | `lib/supabase/admin.ts` | `SUPABASE_SERVICE_ROLE_KEY` | `getAdminClient()` singleton. `import 'server-only'`. Crons, the exchange rate module and the receipt cleanup only. Bypasses RLS. |

**`proxy.ts`.** In Next.js 16 `middleware` was renamed to `proxy`. The root `proxy.ts` delegates to `updateSession()` (`lib/supabase/proxy.ts`), which refreshes the session with `getClaims()` and protects routes. `/auth/*` and `/join/[inviteCode]` are public, and `/api/cron/*` skips the session logic (the routes check `CRON_SECRET`).

**Storage.** Two private buckets, `service-qrs` and `payment-receipts`, always accessed with signed URLs (1 hour). Nobody can delete receipts through the API.

**Vercel Cron.** Two routes, `/api/cron/exchange-rate` (04:30 UTC) and `/api/cron/billing-cycle` (05:00 UTC), protected with `Authorization: Bearer ${CRON_SECRET}` and run once a day (compatible with the Hobby plan).

**Exchange rate.** `getTodayExchangeRate()` reads the database first, then claims the daily fetch in `fx_fetch_log` and calls the Cucu BCB API. It also runs lazily from page views. Each charge freezes its own rate.

## 3. Current status

Code audit on the `feat/phase-3-4-billing-fx-automation` branch.

| Area | Status | Notes |
| --- | --- | --- |
| Sign-up with email and password | ✅ | With password confirmation. |
| Google OAuth | ✅ | Buttons on login and sign-up. |
| Authentication routes | ✅ | `/auth/callback` (protects against open redirect), `/auth/confirm`, forgot-password, update-password and logout. |
| `proxy.ts` and `updateSession()` | ✅ | Refreshes the session with `getClaims()`. Public: `/auth/*` and `/join/[inviteCode]`. `/api/cron/*` is exempt. |
| `client.ts`, `server.ts` and `admin.ts` clients | ✅ | Browser singleton, async per-request factory and the server-only service role client. |
| Groups (Phase 2) | ✅ | `createGroupAction`, `joinGroupAction` (`join_group_by_invite` RPC), `/join/[inviteCode]`, `CreateGroupForm`, `CopyInviteLink`, `lib/groups.ts`, `lib/validation.ts`. |
| Services with QR (Phase 2) | ✅ | `createServiceAction` (validated fields, QR magic bytes, `create_group_service` RPC, upload rollback). |
| Service management | ✅ | `updateServiceAction` (name, price, seats, billing day, `is_active`, QR replacement), `upsertCredentialsAction`, `ServiceManager`. A new price only affects future charges. |
| Subscriptions and seat limit | ✅ | `subscribeToServiceAction`, `unsubscribeFromServiceAction`, `enforce_seat_limit` trigger, `get_service_seat_counts`, `ServiceCatalog`. |
| Member removal | ✅ | The `on_member_removed` trigger cancels the member's subscriptions in the group and frees the seats. |
| Payment records and receipts | ✅ | `payment_records`, `enforce_payment_transition`, `submitPaymentReceiptAction`, `ReceiptUploadForm`, private `payment-receipts` bucket (insert and select policies only). |
| Leader review | ✅ | `validatePaymentAction` (approve, reject with reason, cash approval of `PENDING`), `ReceiptReviewQueue`. |
| Credentials vault | ✅ | `has_approved_payment`, `service_credentials` RLS, `CredentialsVaultCard`. Re-locks every billing period. |
| Exchange rate | ✅ | `lib/fx/exchange-rate.ts`: database, claim in `fx_fetch_log`, Cucu BCB API, fallbacks. `FxRateBanner`. |
| Crons | ✅ | `vercel.json`, `/api/cron/exchange-rate` (502 on fallback), `/api/cron/billing-cycle` (catch-up billing, reminder flags). |
| WhatsApp reminders | ⚠️ | `buildWhatsAppReminderUrl` and `markReminderSentAction` work. Members cannot save their number yet (US-03), so most links open the contact picker. |
| Dashboards | ✅ | Global `/dashboard` by role with the rate banner. Leader and member views per group with skeletons and refresh on focus. |
| `.env.example` | ✅ | All variables of section 7 are listed. |
| Versioned migrations | ⚠️ | Four migrations in `supabase/migrations/`. The Phase 2 hardening and Phase 3-4 migrations have not been applied to the remote project. The first migration breaks a fresh `db reset` (risk 17). There is no `supabase/config.toml`, and `supabase/.temp/` is still tracked. |
| Generated types (`lib/supabase/database.types.ts`) | ❌ | Do not exist. Queries use hand-written types. |
| Complete `profiles` | ⚠️ | Has `full_name`, `email`, `avatar_url` and `whatsapp_phone`. No `created_at` or `updated_at`, and no profile screen. |
| Credentials encryption | ❌ | `account_password` is stored in plain text (risk 3). |
| Input validation (zod) | ⚠️ | Actions and forms share handwritten validators in `lib/validation.ts`. `zod` was not added. |
| Tests | ⚠️ | No automated tests in the repository. The SQL (triggers, RLS, RPCs, storage policies, concurrent seats) was exercised with scripts against a throwaway PostgreSQL with Supabase stubs, which are not committed. `pnpm lint`, `tsc` and `pnpm build` pass. |
| Commit convention | ✅ | Conventional Commits on this branch. |

## 4. Phased roadmap

Statuses: ✅ done, ⚠️ partial, ⏳ pending.

### Phase 1: Auth, Profiles and RLS Foundation

- **Status:** ⚠️ Almost complete.
- **Goal:** anyone can sign up and have a profile with their WhatsApp number, and the database schema lives versioned in the repository with the RLS foundation in place.
- **Scope:** authentication (done), profile, migrations, RLS helper functions, admin client, types and environment variables.
- **Done:** RLS helpers with `search_path = ''` (including `has_approved_payment`), `lib/supabase/admin.ts`, `.env.example`, versioned migrations.
- **Pending deliverables:**
  - `supabase/config.toml`, and migrations reconciled with the remote schema (including the `db reset` problem of risk 17).
  - Profile screen with `whatsapp_phone` (US-03), `updated_at`.
  - Generated types in `lib/supabase/database.types.ts`.
  - `supabase/.temp/` removed from git.
- **Branch:** `feat/phase-1-schema-migrations`.
- **Stories:** US-01 ✅, US-02 ✅, US-03 ⏳.

### Phase 2: Groups, Invitations and Services with QR

- **Status:** ✅ Done in the repository. Open: apply `20261124000000_phase2_rls_hardening.sql` to the remote project and test RLS and Storage with two accounts (Leader and Member).
- **Goal:** a Leader creates a group, invites people and publishes services with their QR.
- **Delivered:**
  - Hardening migration: RLS helpers with `search_path = ''`, `shares_group_with`, stricter `profiles` and `group_members` policies, the `get_group_by_invite`, `join_group_by_invite` and `create_group_service` RPCs, `billing_day` 1..28 (`NOT VALID`), and leader-scoped `service-qrs` policies.
  - Joining a group only through the RPC (no direct `INSERT` into `group_members`).
  - Server-side validation in the Server Actions (handwritten, shared with the forms in `lib/validation.ts`).
- **Branches:** `feat/phase-2-groups-and-services`.
- **Stories:** US-04 ✅, US-05 ✅, US-06 ✅.

### Phase 3: Flexible Subscriptions, Receipts, Leader Review and Credentials Vault

- **Status:** ✅ Done in the repository. Open: apply `20261125000000_phase3_4_billing_fx.sql` to the remote project and test the flows with two accounts.
- **Goal:** each Member chooses which services to subscribe to, pays, uploads their receipt and, after the Leader approves it, gets access to the credentials.
- **Delivered:** `service_subscriptions`, `payment_records`, the `payment-receipts` bucket, the `enforce_seat_limit`, `enforce_payment_transition`, `handle_new_subscription` and `handle_member_removed` triggers, credentials RLS through `has_approved_payment`, the server actions in `app/actions/payments.ts` and the leader and member dashboards.
- **Branch:** `feat/phase-3-4-billing-fx-automation` (the work was done in one branch instead of the four planned ones).
- **Stories:** US-07 ✅, US-08 ✅, US-09 ✅, US-10 ✅, US-13 ✅, US-14 ✅, US-16 ✅, US-17 ✅, US-18 ✅.

### Phase 4: Exchange Rate Cron, Monthly Billing Cycle and Reminders

- **Status:** ✅ Done in the repository. Open: set `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` and the optional variables in Vercel, and watch the first production runs.
- **Goal:** automate the exchange rate and the monthly charges, and make reminders easier.
- **Delivered:** `vercel.json`, `lib/fx/*`, the two `/api/cron/*` routes, the `/api/cron/` exemption in `updateSession()`, `generate_billing_records`, `needs_reminder` and `last_reminded_at`, and the WhatsApp link builder.
- **Branch:** `feat/phase-3-4-billing-fx-automation`.
- **Stories:** US-11 ✅, US-12 ✅, US-15 ✅.

## 5. User stories

**Common Definition of Done.** Each story includes its own list. All of them share these minimums: lint and build pass, the migration is versioned if there are database changes, and the documentation is up to date.

**Terminology.** A *charge* is a `payment_records` row for one subscription and one billing period. Quoted button labels and messages in the stories (for example "Subscribe") are sample UI copy.

---

## Phase 1: Auth, Profiles and RLS Foundation

### US-01: Sign-up with email and password confirmation

**Title & Role.** User sign-up. Role: visitor.

**Description.** As a visitor, I want to sign up with my email and a password that I must confirm, so that I have an account on cupo.bo.

**Acceptance Criteria.**

1. **Given** I am on `/auth/sign-up`, **When** I submit a valid email and two matching passwords, **Then** the account is created and I see `/auth/sign-up-success` with a prompt to check my email.
2. **Given** the two passwords do not match, **When** I submit the form, **Then** I see an error and no account is created.
3. **Given** I open the confirmation link from the email, **When** it reaches `/auth/callback` (or `/auth/confirm` if the email template uses `token_hash`), **Then** my account is confirmed and I enter the app (or the internal route given in `next`).
4. **Given** I already have a session, **When** I visit `/auth/sign-up`, **Then** the proxy redirects me to `/dashboard`.
5. **Security case.** **Given** a confirmation link with an external `next` (for example `https://malicious-site.com`), **When** it is processed, **Then** the external destination is ignored and I am redirected to the app root `/`.

**Technical Notes.**

- Pages and components: `app/auth/sign-up/page.tsx`, `components/sign-up-form.tsx`, `app/auth/confirm/route.ts`.
- Client: `lib/supabase/client.ts` (`auth.signUp`).
- The `handle_new_user` trigger creates the `profiles` row (see US-03).

**Definition of Done.**

- [x] Sign-up with password confirmation working.
- [x] `/auth/confirm` route operational.
- [x] Lint and build pass.
- [ ] Manual test of the external `next` case documented.

**Target Branch.** `develop` (already merged into `dev`).

**Status.** Done.

### US-02: Login with Google OAuth

**Title & Role.** Google sign-in. Role: visitor.

**Description.** As a visitor, I want to sign in with my Google account, so that I can enter without creating another password.

**Acceptance Criteria.**

1. **Given** I am on `/auth/login`, **When** I click "Continue with Google" and accept, **Then** I return to `/auth/callback`, my session is created and I enter the app.
2. **Given** I tried to open `/join/[inviteCode]` without a session, **When** I sign in with Google, **Then** I return to the invite link.
3. **Given** I cancel on the Google screen, **When** I return to the app, **Then** I see `/auth/error` and no session is created.
4. **Security case.** **Given** a `next` parameter that points to another domain or starts with `//`, **When** `/auth/callback` processes it, **Then** the value is discarded and I am redirected to the app root `/`.

**Technical Notes.**

- `app/auth/callback/route.ts` (exchanges the code for a session and validates `next`), `components/login-form.tsx`, `components/sign-up-form.tsx`.
- The `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_SECRET` variable and the Google provider are configured in Supabase.
- The callback URL must be in Supabase's allowed redirect list.

**Definition of Done.**

- [x] Google login working on login and sign-up.
- [x] `/auth/callback` protected against open redirect.
- [x] Lint and build pass.
- [ ] Production redirect URLs verified in Supabase.

**Target Branch.** `develop` (already merged into `dev`).

**Status.** Done.

### US-03: Profile with name and WhatsApp, and RLS foundation

**Title & Role.** User profile. Role: authenticated user.

**Description.** As an authenticated user, I want a profile with my name and WhatsApp number, so that my Leader can contact me, and I want the database to protect my data from day one.

**Acceptance Criteria.**

1. **Given** I sign up by any method, **When** my user is created in `auth.users`, **Then** the `handle_new_user` trigger creates my `profiles` row with `full_name` taken from the metadata or from the email.
2. **Given** I am on my profile, **When** I save a number in E.164 format (for example `+59171234567`), **Then** it is stored in `whatsapp_phone`.
3. **Given** I enter an invalid number (for example `71234567` without a prefix), **When** I save, **Then** I see a validation error and nothing is modified.
4. **Given** users A and B have no group in common, **When** A queries `profiles`, **Then** A receives only their own row.
5. **Given** A and B share a group, **When** A queries `profiles`, **Then** A receives their own row and B's.
6. **Security case.** **Given** user A, **When** A tries to `UPDATE` B's profile, **Then** RLS rejects the operation (0 rows affected).

**Technical Notes.**

- `profiles` table: `id` (FK to `auth.users.id`, `ON DELETE CASCADE`), `full_name`, `avatar_url`, `whatsapp_phone`, `created_at`, `updated_at`.
- `handle_new_user` trigger on `auth.users` and a backfill of existing users.
- `SECURITY DEFINER` functions with `set search_path = ''`: `is_group_member`, `is_group_leader`, `has_approved_payment`.
- `profiles` RLS: read and update your own row, read the profiles of users who share a group.
- `updateProfileAction` Server Action with `zod` validation (E.164).
- `lib/supabase/admin.ts` (`getAdminClient()`, `import 'server-only'`, done), generated `lib/supabase/database.types.ts` (pending) and `.env.example` (done).
- Reconcile with the remote: the existing migration has `profiles` with open read access (`using (true)`) and no `whatsapp_phone`.

**Definition of Done.**

- [ ] Versioned migration for `profiles`, the trigger and the helpers.
- [ ] RLS tested with 2 users (own, shared and unrelated).
- [ ] `supabase/config.toml` added and `supabase/.temp/` removed from git.
- [ ] Types regenerated (`chore(types)` in a separate commit).
- [x] `.env.example` with `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, `FX_API_URL`, `FX_FALLBACK_RATE` and `NEXT_PUBLIC_SITE_URL`.
- [ ] Lint and build pass.
- [ ] Documentation updated.

**Target Branch.** `feat/phase-1-schema-migrations`.

**Status.** Pending. Done so far: `whatsapp_phone` (column and E.164 check, in the Phase 3-4 migration), `email` and `avatar_url` filled by `handle_new_user`, the RLS helpers, the admin client and `.env.example`. Pending: the profile screen and `updateProfileAction`, `created_at` and `updated_at`, `config.toml`, generated types (risk 16).

---

## Phase 2: Groups, Invitations and Services with QR

### US-04: The Leader creates a group

**Title & Role.** Group creation. Role: Leader.

**Description.** As an authenticated user, I want to create a group, so that I can manage the services I share with people I know and become its Leader.

**Acceptance Criteria.**

1. **Given** I am on `/dashboard`, **When** I submit a valid name in `CreateGroupForm`, **Then** the group is created with a unique `invite_code` and I land on `/dashboard/groups/[groupId]`.
2. **Given** the group was created, **When** I check `group_members`, **Then** there is a row with my `user_id` and `role = 'LEADER'`, created by the trigger and not by the application.
3. **Given** I submit an empty name or one longer than 60 characters, **When** I save, **Then** I see a validation error and nothing is created.
4. **Given** I have several groups, **When** I open `/dashboard`, **Then** I see only the groups I am a Member of.
5. **Security case.** **Given** user A, **When** A tries to insert a group with B's `owner_id`, **Then** RLS rejects the operation.

**Technical Notes.**

- Tables: `groups`, `group_members` (trigger that inserts the owner as `LEADER`).
- Server Action: `createGroupAction` (`app/actions/groups.ts`). The name is trimmed and checked (2 to 60 characters) with `validateGroupName` from `lib/validation.ts`.
- RLS: `INSERT` on `groups` with `owner_id = auth.uid()`. `SELECT` with `is_group_member`.
- Pages: `/dashboard`, `components/CreateGroupForm.tsx`, `lib/groups.ts`.
- Pending: versioned SQL that matches the target schema (`owner_id` points to `profiles`, role as the `member_role` enum).

**Definition of Done.**

- [x] Versioned migration for `groups`, `group_members` and the trigger.
- [ ] RLS tested with 2 users (manual test on the remote project is pending).
- [x] Server-side validation in `createGroupAction` (handwritten, `zod` was not added).
- [ ] Types regenerated.
- [x] Build and lint pass.
- [x] Documentation updated.

**Target Branch.** `feat/phase-2-groups-and-services`.

**Status.** Done. Open items: two-user RLS test on the remote, generated types, and `owner_id` and `role` still reference `auth.users` and `text` (see [architecture](./docs/architecture.md#existing-migration-and-differences-from-the-target-schema)).

### US-05: Invite link and joining a group

**Title & Role.** Invitation and joining. Role: Leader (shares) and Member (joins).

**Description.** As a Leader, I want to share an invite link, so that other people join my group. As an invitee, I want to see which group I am being invited to before joining.

**Acceptance Criteria.**

1. **Given** I am a Leader, **When** I open the group, **Then** I see the `/join/[inviteCode]` link and can copy it with `CopyInviteLink`.
2. **Given** I open a valid link without a session, **When** `/join/[inviteCode]` loads, **Then** I see the group name, the Leader's name and the number of Members, and a sign-in button that preserves the link.
3. **Given** I have a session, **When** I confirm joining, **Then** I become a `MEMBER` and reach the group.
4. **Given** I am already a Member, **When** I open the link again, **Then** my row is not duplicated and my role does not change.
5. **Given** a nonexistent code, **When** I open the link, **Then** I see an "invalid invitation" message.
6. **Security case.** **Given** an authenticated user, **When** they try to insert directly into `group_members` with `role = 'LEADER'` or without knowing the code, **Then** RLS rejects it. Joining only happens through the RPC or Server Action.

**Technical Notes.**

- The `get_group_by_invite(p_invite_code)` RPC returns `id`, `name`, `owner_name`, `member_count`. `SECURITY DEFINER`, `search_path = ''`, `EXECUTE` for `anon` and `authenticated`.
- Server Action: `joinGroupAction` calls the `SECURITY DEFINER` `join_group_by_invite(p_invite_code)` RPC, which always inserts with `role = 'MEMBER'` (`ON CONFLICT DO NOTHING`, so an existing `LEADER` is never downgraded). The direct `INSERT` policy on `group_members` is removed.
- `proxy.ts`: `/join/[inviteCode]` is public.
- Screens: `app/join/[inviteCode]/page.tsx`, `components/CopyInviteLink.tsx`.
- Risk: the `invite_code` is an access secret. Define a minimum length and regeneration.

**Definition of Done.**

- [x] Versioned migration for the RPC and for joining without a direct `INSERT`.
- [ ] RLS tested with 2 users (Member, non-Member and anonymous): manual test on the remote project is pending.
- [x] The redirect after login preserves `/join/[inviteCode]` (login, sign-up and Google carry `next`; `/auth/callback` and `/auth/confirm` validate it with `safeNext`).
- [ ] Types regenerated.
- [x] Build and lint pass.
- [x] Documentation updated.

**Target Branch.** `feat/phase-2-groups-and-services`.

**Status.** Done. Open items: two-user RLS test on the remote, generated types, invite code regeneration and entropy review (risk 10).

### US-06: The Leader creates a service with price, seats, billing day and QR

**Title & Role.** Service creation. Role: Leader.

**Description.** As a Leader, I want to create a service with its price per seat in USD, number of seats, billing day, my bank QR and the account credentials, so that Members can subscribe and pay me.

**Acceptance Criteria.**

1. **Given** I am the Leader of the group, **When** I fill in a name, a price greater than 0, seats greater than 0, a billing day between 1 and 28 and a valid QR, **Then** the service is created, the QR is uploaded and the credentials are stored.
2. **Given** I upload a file that is not png, jpeg or webp, or that is larger than 5 MB, **When** I submit the form, **Then** I see an error and the service is not created.
3. **Given** saving fails after the QR was uploaded, **When** the action ends with an error, **Then** the uploaded QR is deleted and no half-created service is left behind.
4. **Given** I enter billing day 31, **When** I save, **Then** it is rejected (the maximum is 28).
5. **Security case.** **Given** a Member who is not the Leader, **When** they try to create or modify a service of the group (through the UI or directly against the API), **Then** RLS rejects it.
6. **Security case.** **Given** a user outside the group, **When** they request a signed URL for the QR, **Then** Storage rejects it.

**Technical Notes.**

- Tables: `group_services` (`price_per_seat_usd numeric(10,2) CHECK > 0`, `max_seats int CHECK > 0`, `billing_day smallint CHECK 1..28`, `qr_image_path`, `is_active`) and `service_credentials` (1:1).
- Server Action: `createServiceAction` validates the fields and the QR (size and magic bytes), uploads it to `service-qrs` at `{group_id}/{uuid}.{ext}`, calls the `create_group_service` RPC and removes the upload if the RPC fails. The group page uses 1 h signed URLs.
- Private `service-qrs` bucket. Write access only for the Leader **of that group** (the current migration lets any Leader write). Read access only for group Members.
- RLS: `INSERT`, `UPDATE` and `DELETE` on `group_services` with `is_group_leader`. CRUD on `service_credentials` only for the Leader.
- UI: `components/CreateServiceForm.tsx`.
- Done: `billing_day` is 1..28 (`NOT VALID`, so existing rows with 29..31 do not break the migration) and `is_active` (Phase 3-4 migration). Editing a service is US-18.

**Definition of Done.**

- [x] Versioned migration for tables, bucket and Storage policies.
- [ ] RLS and Storage tested with 2 users (Leader and Member): manual test on the remote project is pending.
- [x] Server-side validation in `createServiceAction` (handwritten, `zod` was not added).
- [ ] Types regenerated.
- [x] Build and lint pass.
- [x] Documentation updated.

**Target Branch.** `feat/phase-2-groups-and-services`.

**Status.** Done. Open items: two-user RLS and Storage test on the remote, generated types, and validating `group_services_billing_day_range` once rows with 29..31 are fixed.

---

## Phase 3: Flexible Subscriptions, Receipts, Leader Review and Credentials Vault

### US-07: The Member subscribes to specific services

**Title & Role.** Service subscription. Role: Member.

**Description.** As a Member of a group, I want to subscribe only to the services I am interested in, within the number of seats available, so that I pay only for what I use.

**Acceptance Criteria.**

1. **Given** I am a Member and the service is active and has free seats, **When** I click "Unirme", **Then** a `service_subscriptions` row is created as `ACTIVE`, a `PENDING` charge for the current period is created for it, and the service shows "X de Y cupos" with one more seat taken.
2. **Given** the service already has `max_seats` `ACTIVE` subscriptions, **When** I look at the service, **Then** the button reads "Sin cupos" and is disabled. If I still try (stale page or direct call), I see "No quedan cupos disponibles en este servicio." and nothing is created.
3. **Given** two Members subscribe at the same time to the last seat, **When** both requests reach the database, **Then** only one is accepted.
4. **Given** I already have an `ACTIVE` subscription to the service, **When** I try to subscribe again, **Then** it is rejected by the partial unique index.
5. **Given** I am subscribed, **When** I click "Salir" and confirm the warning about losing access, **Then** my subscription moves to `CANCELLED` with `cancelled_at`, the seat is free, my receipt-less `PENDING` charge is deleted, my other charges stay as history, and I can subscribe again later.
6. **Given** a service is inactive (`is_active = false`), **When** I look at the catalog, **Then** it is not listed and the database rejects a subscription to it.
7. **Security case.** **Given** a user who does not belong to the service's group, **When** they try to subscribe, **Then** the database rejects it.
8. **Security case.** **Given** Member A, **When** A tries to cancel B's subscription, **Then** the RPC answers "subscription not found" and nothing changes.

**Technical Notes.**

- `service_subscriptions`: `status subscription_status`, partial unique index `(service_id, user_id) WHERE status = 'ACTIVE'`.
- `enforce_seat_limit` (before insert) locks the `group_services` row (`FOR UPDATE`), counts `ACTIVE` rows and raises `SEATS_FULL`.
- `handle_new_subscription` (after insert) creates the `PENDING` record, see US-08.
- RLS: a Member inserts only their own `ACTIVE` row. `UPDATE` and `DELETE` are not granted: cancelling goes through `cancel_service_subscription(subscription_id)`.
- `get_service_seat_counts(group_id)` gives the seats taken per service to members of the group.
- Server Actions: `subscribeToServiceAction(serviceId)`, `unsubscribeFromServiceAction(subscriptionId)`. UI: `ServiceCatalog` (`CatalogCard` with `ConfirmActionDialog`).

**Definition of Done.**

- [x] Versioned migration for the table, index, enum, seat control and RPCs.
- [x] SQL behavior tested with scripts against a throwaway PostgreSQL with Supabase stubs, including the race for the last seat (scripts not committed).
- [ ] Two-account test on the remote project.
- [ ] Types regenerated.
- [x] Lint and build pass.
- [x] Documentation updated.

**Target Branch.** `feat/phase-3-4-billing-fx-automation`.

**Status.** Done in the repository. The migration is not applied to the remote yet.

### US-08: The Member sees the QR and the amount in BOB, and uploads the receipt

**Title & Role.** Payment and receipt. Role: Member.

**Description.** As a subscribed Member, I want to see the Leader's QR and the amount to pay in bolivianos, and upload my receipt, so that the Leader confirms my payment.

**Acceptance Criteria.**

1. **Given** I have a `PENDING` or `REJECTED` charge, **When** I open the group, **Then** I see the period, the due date, the amount in Bs. and USD with the exchange rate that was applied, the Leader's QR (signed URL) with a "Descargar QR" button, and the receipt upload form. A charge past its due date also shows "Vencido".
2. **Given** I paid from my bank, **When** I upload a png, jpeg or webp receipt of up to 5 MB, **Then** the charge moves to `UNDER_REVIEW` and I see "Comprobante enviado, esperando revisión" with the thumbnail.
3. **Given** I choose a file of another type, with a fake extension, or larger than 5 MB, **When** the form checks it (and again on the server), **Then** I see an error and the status does not change.
4. **Given** my payment was `REJECTED`, **When** I open the group, **Then** I see the Leader's reason and can upload a new receipt, which moves it back to `UNDER_REVIEW` and clears the reason. The old receipt object is removed.
5. **Given** the exchange rate or the service price changes later, **When** I look at an existing charge, **Then** its amounts do not change.
6. **Security case.** **Given** a Member, **When** they try to move their payment directly to `APPROVED` (through the API), **Then** the `enforce_payment_transition` trigger rejects it.
7. **Security case.** **Given** a Member, **When** they try to change `amount_bob` or point `receipt_path` to another user's folder, **Then** the trigger and Storage reject it.
8. **Security case.** **Given** a Member, **When** they try to delete a receipt object, **Then** Storage deletes nothing (no `DELETE` policy).

**Technical Notes.**

- `payment_records` (`status`, `receipt_path`, `submitted_at`, frozen `amount_usd`, `exchange_rate_applied`, `amount_bob`, `rate_date`). The charge is created by `handle_new_subscription` with today's rate, the latest stored rate, or 6.96 when the cache is empty.
- Private `payment-receipts` bucket, path `{group_id}/{service_id}/{user_id}/{record_id}-{uuid}.{ext}`. Members insert in their own folder. The owner and the Leader read through signed URLs.
- `submitPaymentReceiptAction(paymentRecordId, prev, formData)`: checks the owner, an `ACTIVE` subscription, the status and that the caller is not the group's Leader, validates type, size and magic bytes (`checkImageFile`), uploads, then `UPDATE`s to `UNDER_REVIEW`. If the `UPDATE` fails it removes the new object. After success it removes the previous receipt. Both removals use the service role, only after checking that the path is in the caller's own folder.
- UI: `SubscriptionPaymentCard`, `ReceiptUploadForm`, `PaymentStatusBadge`.
- Diagram: [`payment-vault-sequence.mmd`](./docs/diagrams/payment-vault-sequence.mmd).

**Definition of Done.**

- [x] Versioned migration for `payment_records`, the trigger, the bucket and the policies.
- [x] Transitions, immutable columns and Storage policies tested against a throwaway PostgreSQL (scripts not committed).
- [ ] Two-account test on the remote project.
- [ ] Types regenerated.
- [x] Lint and build pass.
- [x] Documentation updated.

**Target Branch.** `feat/phase-3-4-billing-fx-automation`.

**Status.** Done in the repository.

### US-09: The Leader approves or rejects payments with a reason

**Title & Role.** Payment review. Role: Leader.

**Description.** As a Leader, I want to see the pending receipts and approve or reject them with a reason, so that I confirm who has paid before the credentials unlock.

**Acceptance Criteria.**

1. **Given** there are `UNDER_REVIEW` payments in my group, **When** I open the group, **Then** the review queue lists them first, with the member name, service, period, the frozen amount in Bs. and USD, the receipt thumbnail (click for the full image) and the submission time.
2. **Given** the receipt is correct, **When** I click "Aprobar", **Then** the payment moves to `APPROVED` and `reviewed_by` and `reviewed_at` are stored.
3. **Given** the receipt does not match, **When** I click "Rechazar" and enter a reason of 1 to 300 characters, **Then** the payment moves to `REJECTED` with `rejection_reason`.
4. **Given** I try to reject without a reason, **When** I submit, **Then** I see an error and the status does not change.
5. **Given** a payment that is already `APPROVED`, **When** I try to reject it, **Then** the transition is rejected.
6. **Given** the action fails, **When** the server answers, **Then** the item shows the error and the list stays as it was.
7. **Security case.** **Given** the Leader of another group or a regular Member, **When** they try to approve, reject or view the receipt, **Then** RLS and Storage reject it.
8. **Security case.** **Given** the Leader, **When** they try to change the receipt, the amounts or `submitted_at`, **Then** the trigger rejects it.

**Technical Notes.**

- `validatePaymentAction(paymentRecordId, decision, reason?)` loads the record through RLS, checks the caller leads the group and updates. `enforce_payment_transition` is the real barrier (US-13 covers `PENDING → APPROVED`).
- UI: `ReceiptReviewQueue` with `RejectDialog`. Items stay in the queue until their status changes: `UNDER_REVIEW` first (oldest first), then `PENDING` and `REJECTED` records of `ACTIVE` subscriptions (`needs_reminder` first, then due date).
- A Leader who also subscribed to their own service is treated as the Leader by the trigger: they cannot upload a receipt and approve their own payment instead. There is no UI to subscribe as Leader yet (risk 18).

**Definition of Done.**

- [x] Policies and trigger versioned.
- [x] Leader, member and other-group-leader cases tested against a throwaway PostgreSQL (scripts not committed).
- [ ] Two-account test on the remote project.
- [x] Lint and build pass.
- [x] Documentation updated.

**Target Branch.** `feat/phase-3-4-billing-fx-automation`.

**Status.** Done in the repository.

### US-10: Credentials vault unlocked by RLS

**Title & Role.** Credentials vault. Role: Leader (manages) and Member (views).

**Description.** As a Leader, I want to store the service credentials where only Members with an approved payment can see them, so that I do not share passwords over chat. As a Member, I want to see the credentials once my payment is approved.

**Acceptance Criteria.**

1. **Given** I am a Leader, **When** I save or edit the credentials from "Credenciales", **Then** `service_credentials` is updated (an empty field clears its value).
2. **Given** my payment for the current billing period is `APPROVED` and my subscription is `ACTIVE`, **When** I open the group, **Then** I see the email, password (masked, with a show toggle), invite link and instructions, each with a copy button.
3. **Given** my payment is `PENDING`, `UNDER_REVIEW` or `REJECTED`, **When** I open the group, **Then** the query returns 0 rows and I see "Se desbloquea cuando el líder apruebe tu pago de este periodo".
4. **Given** my payment is `APPROVED` but the Leader stored no credentials, **When** I open the group, **Then** I see that the Leader has not loaded them yet.
5. **Given** I cancel my subscription or leave the group, **When** I request the credentials, **Then** the query returns 0 rows.
6. **Security case.** **Given** a Member with an approved payment on service X, **When** they query the credentials of service Y, **Then** they receive 0 rows.
7. **Security case.** **Given** a Member, **When** they try to `INSERT`, `UPDATE` or `DELETE` on `service_credentials`, **Then** RLS rejects it.

**Technical Notes.**

- `has_approved_payment(service_id)`: the caller's `ACTIVE` subscription with an `APPROVED` record whose `period_start` equals `current_period_start(billing_day)`.
- RLS: `SELECT` for the Leader or `has_approved_payment`. Writes for the Leader only. The old policy that read `payments` is dropped.
- `upsertCredentialsAction(serviceId, prev, formData)` (Leader). Members read through the user client: protection depends on RLS, never on the admin client.
- UI: `CredentialsForm` (Leader), `CredentialsVaultCard` (Member).
- Open risk: plain-text passwords (risk 3).
- Diagram: [`payment-vault-sequence.mmd`](./docs/diagrams/payment-vault-sequence.mmd).

**Definition of Done.**

- [x] Versioned migration for `has_approved_payment` and the credentials policies.
- [x] Every payment status, cancelled subscriptions and other services tested against a throwaway PostgreSQL (scripts not committed).
- [ ] Two-account test on the remote project.
- [ ] Encryption decision (Vault or `pgsodium`) documented.
- [x] Lint and build pass.
- [x] Documentation updated.

**Target Branch.** `feat/phase-3-4-billing-fx-automation`.

**Status.** Done in the repository. Encryption is still open.

### US-13: The Leader marks a payment as paid in cash

**Title & Role.** Cash approval. Role: Leader.

**Description.** As a Leader, I want to approve a charge that has no receipt because the Member paid me in cash, so that they get access without uploading anything.

**Acceptance Criteria.**

1. **Given** a `PENDING` charge in my group, **When** I click "Marcar pagado (efectivo)", **Then** a dialog asks me to confirm the amount and the member.
2. **Given** I confirm, **When** the action succeeds, **Then** the charge moves from `PENDING` to `APPROVED` with `reviewed_by` and `reviewed_at`, and the Member's vault unlocks.
3. **Given** a charge in `REJECTED` status, **When** I look at it, **Then** there is no cash button (only `PENDING` can be approved directly).
4. **Security case.** **Given** a Member, **When** they try to move a `PENDING` charge to `APPROVED`, **Then** the trigger rejects it.

**Technical Notes.**

- Same `validatePaymentAction(id, 'APPROVED')`. The trigger allows `PENDING → APPROVED` only for the group's Leader.
- UI: `ConfirmActionDialog` inside `ReceiptReviewQueue`.

**Definition of Done.**

- [x] Trigger rule versioned and tested against a throwaway PostgreSQL.
- [x] Lint and build pass.
- [x] Documentation updated.

**Target Branch.** `feat/phase-3-4-billing-fx-automation`.

**Status.** Done in the repository.

### US-14: The vault locks again every billing period

**Title & Role.** Vault re-lock. Role: Member.

**Description.** As a Leader, I want the credentials to lock when a new period starts until the Member pays again, so that access follows payment.

**Acceptance Criteria.**

1. **Given** my payment for period P is `APPROVED`, **When** the new period P+1 starts and its `PENDING` charge exists, **Then** the credentials query returns 0 rows and I see the locked message.
2. **Given** the Leader approves the P+1 charge, **When** I reload, **Then** the credentials are visible again.
3. **Given** the Leader changes the service's `billing_day`, **When** the current period start moves, **Then** an approval of the old period no longer unlocks (risk 15).

**Technical Notes.**

- `has_approved_payment` compares `period_start` with `current_period_start(billing_day)` on every query. Nothing is deleted or toggled by a job: the lock follows from the new `PENDING` record created by the billing cycle (US-15) or by a new subscription.
- Diagram: [`payment-vault-sequence.mmd`](./docs/diagrams/payment-vault-sequence.mmd).

**Definition of Done.**

- [x] Period boundaries tested against a throwaway PostgreSQL with a controllable clock.
- [x] Documentation updated.

**Target Branch.** `feat/phase-3-4-billing-fx-automation`.

**Status.** Done in the repository.

### US-16: Leaving or being removed from a group cancels the subscriptions

**Title & Role.** Member removal. Role: Member and Leader.

**Description.** As a Leader, I want the seats of a Member who leaves (or whom I remove) to be freed and their access to end, so that the group does not keep phantom subscribers.

**Acceptance Criteria.**

1. **Given** a Member with `ACTIVE` subscriptions in my group, **When** they leave or I remove them, **Then** those subscriptions become `CANCELLED` with `cancelled_at`, and each freed seat can be taken by someone else.
2. **Given** they had receipt-less `PENDING` charges, **When** they are removed, **Then** those charges are deleted, and charges with a receipt or a decision stay as history.
3. **Given** the Member also has subscriptions in another group, **When** they are removed from this one, **Then** the other subscriptions are untouched.
4. **Given** a group or a user is deleted, **When** the cascades run, **Then** nothing fails.

**Technical Notes.**

- `on_member_removed` (after delete on `group_members`) calls `handle_member_removed()`, which mirrors `cancel_service_subscription`.
- There is no screen to remove members yet. The delete policies exist (`members leave self`, `members removed by leader`).

**Definition of Done.**

- [x] Trigger versioned and tested against a throwaway PostgreSQL, including the cascades.
- [x] Documentation updated.

**Target Branch.** `feat/phase-3-4-billing-fx-automation`.

**Status.** Done in the database. No UI to leave a group or remove a member.

---

## Phase 4: Exchange Rate Cron, Monthly Billing Cycle and Reminders

### US-11: The system fetches the daily exchange rate

**Title & Role.** Daily exchange rate. Role: System (cron) and any page view.

**Description.** As the System, I want to fetch the official USD to BOB exchange rate once a day and store it, so that I can calculate the charge amounts in bolivianos and show them.

**Acceptance Criteria.**

1. **Given** Vercel Cron calls `/api/cron/exchange-rate` with `Authorization: Bearer ${CRON_SECRET}` and today's rate is not stored, **When** the provider returns a valid rate, **Then** it is upserted into `exchange_rates` by `(base, target, rate_date)` with `effective_date` and `source = 'bcb'`, and the route answers `200 {rate, rateDate, source}`.
2. **Given** today's rate is already stored (by an earlier cron run or a page view), **When** the route runs, **Then** no provider call is made and there is a single row for the date.
3. **Given** two requests need the rate at the same moment, **When** they claim the fetch, **Then** only one calls the provider (`fx_fetch_log`), and a failed claim can be retaken after 10 minutes.
4. **Given** the provider fails, times out (5 s) or returns an invalid payload (`valor` outside 1 to 100, bad `fecha`), **When** the handler detects it, **Then** it logs the error, uses the latest stored rate (`db-latest`) or `FX_FALLBACK_RATE` (`fallback`, never stored), and the route answers `502`.
5. **Given** a page view needs the rate and none is stored, **When** it renders, **Then** it triggers the same lazy flow and shows a warning if the value is not today's.
6. **Security case.** **Given** a call without `Authorization` or with a wrong secret, **When** it reaches the route, **Then** it answers `401` and neither queries the provider nor writes to the database.
7. **Security case.** **Given** an authenticated user, **When** they try to `INSERT` or `UPDATE` on `exchange_rates` or read `fx_fetch_log`, **Then** the database rejects it.

**Technical Notes.**

- Route: `app/api/cron/exchange-rate/route.ts`. Schedule `30 4 * * *` UTC (00:30 in Bolivia).
- Provider: `GET https://apibcb.cucu.bo/api/v1/tc/oficial` (override with `FX_API_URL`), payload `{ "tc_oficial": { "valor": 11.97, "fecha": "2026-10-06" } }`, parsed by `parseCucuOfficialRate`.
- `getTodayExchangeRate()` in `lib/fx/exchange-rate.ts` is shared by the cron and the pages. Uses `getAdminClient()`.
- `proxy.ts` (`updateSession`) lets `/api/cron/*` through without a session.
- Diagram: [`exchange-rate-cron-sequence.mmd`](./docs/diagrams/exchange-rate-cron-sequence.mmd).

**Definition of Done.**

- [x] Route, `vercel.json` and the proxy exemption implemented.
- [x] Provider endpoint verified and documented.
- [x] `exchange_rates` and `fx_fetch_log` migration versioned.
- [ ] Manual `curl` test with and without `CRON_SECRET` on a deployment.
- [x] Lint and build pass.
- [x] Documentation updated.

**Target Branch.** `feat/phase-3-4-billing-fx-automation`.

**Status.** Done in the repository.

### US-12: The system generates the charges and the Leader sends WhatsApp reminders

**Title & Role.** Billing cycle and reminders. Role: System (cron) and Leader.

**Description.** As the System, I want to create the charge of the current period for every active subscription. As a Leader, I want to send WhatsApp reminders to those who have not paid, so that I collect on time without writing each message by hand.

**Acceptance Criteria.**

1. **Given** `/api/cron/billing-cycle` runs, **When** an `ACTIVE` subscription of an active service has no record for the period that contains today (La Paz), **Then** a `PENDING` record is created with `period_start`, `due_date = period_start`, `amount_usd`, the rate used, `rate_date` and `amount_bob = amount_usd × rate`.
2. **Given** the cron runs twice on the same day, **When** the second run finishes, **Then** no duplicate charges are created.
3. **Given** today's rate is missing, **When** the cron runs, **Then** it uses the latest stored rate. If there is no stored rate at all (only the hard-coded fallback), it answers `503 {error: "no_exchange_rate"}` and creates nothing.
4. **Given** a subscription is `CANCELLED` or its service is inactive, **When** the cron runs, **Then** no charge is generated for it.
5. **Given** a current-period charge of an `ACTIVE` subscription is `PENDING` or `REJECTED` and is due within 3 days or overdue, **When** the cron runs, **Then** `needs_reminder` is set. Every run recomputes it, so it clears after the charge is paid or approved.
6. **Given** I am a Leader and a Member has a `PENDING` or `REJECTED` charge, **When** I click "Recordar por WhatsApp", **Then** `https://wa.me/<phone>?text=<message>` opens in a new tab with the Member's name, service, amount in Bs. and USD, the period and the group link, and `last_reminded_at` is recorded.
7. **Given** the Member has no `whatsapp_phone`, **When** I click the button, **Then** the link opens WhatsApp without a number so I choose the contact.
8. **Security case.** **Given** a call without the correct `Bearer ${CRON_SECRET}`, **When** it reaches `/api/cron/billing-cycle`, **Then** it answers `401` and creates no charges.
9. **Security case.** **Given** a Member who is not the Leader, **When** they try to change `needs_reminder` or `last_reminded_at`, **Then** the trigger rejects it.

**Technical Notes.**

- Route: `app/api/cron/billing-cycle/route.ts`. Schedule `0 5 * * *` UTC (01:00 in Bolivia). Calls `generate_billing_records(today, rate, rate_date)` with the service role. Answers `{today, rate, source, created, flagged}`.
- Period: `current_period_start(billing_day, today)`. Time zone `America/La_Paz`.
- Users cannot insert or delete `payment_records`.
- Reminders: `buildWhatsAppReminderUrl()` (`lib/whatsapp.ts`) with `encodeURIComponent`, and `markReminderSentAction`. No messaging API.
- The group URL comes from `NEXT_PUBLIC_SITE_URL` or the request host (`lib/site.ts`).
- State diagram: [`payment-status-state.mmd`](./docs/diagrams/payment-status-state.mmd).

**Definition of Done.**

- [x] Route, `vercel.json` and the SQL function implemented.
- [x] Idempotency, catch-up and period boundaries tested against a throwaway PostgreSQL.
- [ ] Manual test of both crons on a deployment.
- [x] Lint and build pass.
- [x] Documentation updated.

**Target Branch.** `feat/phase-3-4-billing-fx-automation`.

**Status.** Done in the repository. Members cannot set their WhatsApp number until US-03 is built.

### US-15: Billing catches up after missed days and mid-period subscriptions

**Title & Role.** Catch-up billing. Role: System.

**Description.** As the System, I want a missed cron run to be recovered by the next one, and a Member who subscribes mid-period to get a charge at once, so that nobody is skipped.

**Acceptance Criteria.**

1. **Given** the cron did not run on a billing day, **When** it runs on a later day of the same period, **Then** the missing records are created for that period.
2. **Given** a Member subscribes in the middle of a period, **When** the subscription is created, **Then** their `PENDING` charge for that period exists immediately, due today.
3. **Given** the billing day of a service is the 29th to the 31st (legacy rows), **When** the period is computed, **Then** the day is capped to the length of the month.

**Technical Notes.**

- `generate_billing_records` inserts for every `ACTIVE` subscription without a record for the current period (`NOT EXISTS` plus `ON CONFLICT DO NOTHING`), not only on the billing day.
- `handle_new_subscription` covers the mid-period case.
- A record created late keeps the rate of its creation day.

**Definition of Done.**

- [x] Tested against a throwaway PostgreSQL with a controllable clock.
- [x] Documentation updated.

**Target Branch.** `feat/phase-3-4-billing-fx-automation`.

**Status.** Done in the repository.

---

## Dashboards and service management

### US-17: Role-based dashboards with the exchange rate banner

**Title & Role.** Dashboards. Role: Leader and Member.

**Description.** As a user, I want a home that separates the groups I run from the groups I belong to, and a group page that fits my role, so that I see what needs my attention.

**Acceptance Criteria.**

1. **Given** I open `/dashboard`, **When** it loads, **Then** I see the banner "Tipo de cambio oficial BCB: 1 USD = Bs. X" with its date and the source note, a muted warning when the value is not today's, and two sections: "Grupos que administro" (services, reviews badge, collected vs expected in Bs. with a progress bar, unpaid count) and "Grupos a los que pertenezco" (pending badge or "Al día"). Empty sections explain what to do.
2. **Given** I lead a group, **When** I open it, **Then** I see the invite link, the collection summary per service, the review queue, the full history with a member column and the service manager.
3. **Given** I am a Member, **When** I open the group, **Then** I see the service catalog, my subscriptions with their payment cards and my own history.
4. **Given** I am not a member of the group or the id is not a UUID, **When** I open the URL, **Then** I get a 404.
5. **Given** I switch back to the tab, **When** the window regains focus, **Then** the data refreshes.
6. **Given** the data is loading, **When** the page streams, **Then** skeletons keep the layout stable.

**Technical Notes.**

- Components in section 8 of [`docs/architecture.md`](./docs/architecture.md#8-dashboards). Everything dynamic sits inside `Suspense` (Cache Components). Mobile-first grids: 1 column, `sm:2`, `lg:3`. Theme tokens, so dark mode works.
- Data: `get_my_dashboard_summary()` for the home, `lib/billing/queries.ts` for the group pages.

**Definition of Done.**

- [x] Lint, type check and build pass.
- [ ] Manual check on a device with two accounts.
- [x] Documentation updated.

**Target Branch.** `feat/phase-3-4-billing-fx-automation`.

**Status.** Done in the repository. The pages were verified by build and type check only, not in a browser against a real project.

### US-18: The Leader manages services after creating them

**Title & Role.** Service management. Role: Leader.

**Description.** As a Leader, I want to edit a service, pause it, replace its QR and change its credentials, so that I can keep the group up to date.

**Acceptance Criteria.**

1. **Given** I open "Editar", **When** I change name, price, seats or billing day and save, **Then** the service updates. A new price applies only to future charges.
2. **Given** I lower the seats below the number of `ACTIVE` subscribers, **When** I save, **Then** I see an error and nothing changes.
3. **Given** I pick a new QR, **When** I save, **Then** the new file replaces the old one and the old object is removed.
4. **Given** I untick "Servicio activo", **When** the action succeeds, **Then** the service accepts no new subscribers and gets no new charges.
5. **Security case.** **Given** a Member, **When** they call the update or credentials actions, **Then** the action and RLS reject it.

**Technical Notes.**

- `updateServiceAction`, `upsertCredentialsAction` (`app/actions/groups.ts`), `ServiceManager`, `EditServiceForm`, `CredentialsForm`, `CreateServiceForm` inside a Dialog.

**Definition of Done.**

- [x] Lint, type check and build pass.
- [x] Documentation updated.

**Target Branch.** `feat/phase-3-4-billing-fx-automation`.

**Status.** Done in the repository.

## 6. Risks and open decisions

| # | Topic | Description | Proposed action |
| --- | --- | --- | --- |
| 1 | Drift between the remote schema and the repository | The repo migrations were written with assumptions about a remote schema (see [architecture](./docs/architecture.md#existing-migration-and-differences-from-the-target-schema)). The remote may also have changes made from the dashboard, and it has not received the Phase 2 hardening or the Phase 3-4 migration. | Compare with `supabase db diff` or `supabase db pull`, apply the pending migrations in order and test with two accounts. |
| 2 | Exchange rate provider | The Cucu BCB endpoint (`https://apibcb.cucu.bo/api/v1/tc/oficial`) is a third-party API with no agreed SLA or terms. The call has a 5 s timeout and the claim limits it to one call per day. | Keep the fallback order (stored rate, then `FX_FALLBACK_RATE`). Watch the `502` runs of the cron. Replace the provider inside `fetchOfficialRate()` if needed. |
| 3 | Plain-text credentials | `service_credentials.account_password` is not encrypted, and the plain values reach the member's page when RLS unlocks them. | Evaluate Supabase Vault or `pgsodium`. Meanwhile, strict RLS and no logging of credentials. |
| 4 | `billing_day` limited to 1..28 | Avoids short months, but a Leader who bills on the 30th or 31st cannot use it. | Accepted for the MVP. Review with real users. |
| 5 | Time zone | The server runs in UTC and the business operates in `America/La_Paz` (UTC-4, no daylight saving time). | Mitigated: `la_paz_today()` in SQL and `getLaPazDate()` in TypeScript, and the UI formats dates in La Paz. Keep testing day boundaries. |
| 6 | Vercel Cron limits on Hobby | Only one run per day per cron and no minute-level precision (it may run at any time within the scheduled hour). | Mitigated: the handlers are idempotent and billing catches up on missed days. Upgrade the plan if a higher frequency is needed. |
| 7 | `proxy.ts` and `/api/cron/*` | The matcher covers `/api/cron/*`, and Vercel Cron has no session. | Mitigated: `updateSession()` returns early for `/api/cron/` and the handlers check `CRON_SECRET`. Verify on the first deployment. |
| 8 | Integration branch `dev` vs `develop` | `dev` existed (local and remote) with the most recent work. The project convention is `develop`, which was created from `dev`. | Owner's decision: retire `dev` once the remote is confirmed. See [git-workflow](./docs/git-workflow.md). |
| 9 | CLI local files in git | `supabase/.temp/` is tracked (it includes `linked-project.json`). `.gitignore` lists the files but they were committed earlier. | `git rm --cached` them in Phase 1. |
| 10 | Invite link security | Anyone with the `invite_code` can join. The code has 48 bits of randomness and cannot be regenerated. | Option to regenerate the code. Evaluate Leader approval. |
| 11 | No automated tests in the repository | The SQL was tested with scripts against a throwaway PostgreSQL that are not committed, and the UI was verified by type check, lint and build only. | Commit the SQL tests (`pgTAP` or the scripts) and add end-to-end tests with two accounts. |
| 12 | Rate locked at creation | The BOB amount of a charge is fixed when the charge is created. If the rate moves during the period, the Member still pays the frozen amount, and a price change only affects future charges. | Intended. Show the applied rate next to every amount (done) and explain it to Leaders. |
| 13 | The 6.96 fallback is far from the real rate | `FX_FALLBACK_RATE` defaults to 6.96, the old fixed rate. The current official flexible rate is about 12 (the provider sample shows 11.97). Without a stored rate, `handle_new_subscription` also uses 6.96, so a charge could be created for about half of its real value. The billing cron refuses to run on the hard-coded fallback, but a subscription trigger does not. | Seed `exchange_rates` before launch, set `FX_FALLBACK_RATE` to a realistic value and consider refusing new subscriptions while no rate is stored. |
| 14 | Re-subscribing in the same period creates a new `PENDING` | Leaving cancels the subscription and joining again inserts a new row with its own charge for the same period, even if the earlier one was `APPROVED`. The approved money still counts as collected and the new charge as expected. | Decide whether to reuse the earlier approval, or block re-joining until the next period. |
| 15 | A `billing_day` change shifts the period | `has_approved_payment` and the dashboards compare against the current period start. If the Leader changes the day, an `APPROVED` record of the old start stops unlocking the vault and a new record is created at the next billing run. | Warn in the edit form (done). Consider blocking the change while payments are approved. |
| 16 | US-03 profile and WhatsApp phone UI pending | `profiles.whatsapp_phone` exists but nothing lets a user set it, so reminder links open the contact picker. | Build the profile screen and `updateProfileAction` (US-03). |
| 17 | The first migration breaks a fresh `db reset` | The backfill of `20261123000000_phase2_groups_services.sql` inserts `profiles.email`, but that migration creates `profiles` without the column (it is added later by `20261124000001`). On a database with no `profiles` table the statement fails. | Fix the backfill or add `email` to the `create table` before anyone resets a clean database. |
| 18 | A Leader cannot subscribe to their own service from the UI | The database lets a Leader subscribe and approve their own payment, but the group page of a Leader has no catalog. | Decide whether Leaders should be able to join their own services. |

## 7. Environment variables

Names only. Values go in `.env.local` (not committed) and in the Vercel configuration.

| Variable | Purpose | Exposure | In `.env.example` |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL. | Public | Yes |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Publishable key (subject to RLS). | Public | Yes |
| `NEXT_PUBLIC_SITE_URL` | Absolute URL of the deployed site, no trailing slash. Used in WhatsApp reminder links. Falls back to the request host. | Public | Yes |
| `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_SECRET` | Google OAuth client secret. | Server only | Yes |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role key for `getAdminClient()` (crons, exchange rate, receipt cleanup). Bypasses RLS. | Server only | Yes |
| `CRON_SECRET` | Secret that authenticates Vercel Cron calls to `/api/cron/*`. | Server only | Yes |
| `FX_API_URL` | URL of the USD to BOB provider. Optional, default `https://apibcb.cucu.bo/api/v1/tc/oficial`. | Server only | Yes |
| `FX_FALLBACK_RATE` | Last-resort rate when the provider fails and no rate is stored. Optional, default 6.96 (see risk 13). | Server only | Yes |
