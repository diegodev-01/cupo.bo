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

**Stack.** Next.js 16 (App Router, no `src/`), React, Tailwind CSS 3, shadcn/ui, Supabase (Auth, Postgres with RLS, Storage) and Vercel (hosting and Cron).

**Three Supabase clients and their rules.**

| Client | File | Key | Rule |
| --- | --- | --- | --- |
| Browser | `lib/supabase/client.ts` | Publishable | Singleton, only in Client Components. |
| Server | `lib/supabase/server.ts` | Publishable + cookies | New async factory on every request (`await cookies()`). Never global. |
| Admin | `lib/supabase/admin.ts` (pending) | `SUPABASE_SERVICE_ROLE_KEY` | `getAdminClient()` singleton. `import 'server-only'`. Crons only. Bypasses RLS. |

**`proxy.ts`.** In Next.js 16 `middleware` was renamed to `proxy`. The root `proxy.ts` delegates to `updateSession()` (`lib/supabase/proxy.ts`), which refreshes the session with `getClaims()` and protects routes. `/auth/*` and `/join/[inviteCode]` are public.

**Storage.** Two private buckets, `service-qrs` and `payment-receipts`, always accessed with signed URLs.

**Vercel Cron.** Two routes, `/api/cron/exchange-rate` and `/api/cron/billing-cycle`, protected with `Authorization: Bearer ${CRON_SECRET}` and run once a day (compatible with the Hobby plan).

## 3. Current status

Code audit on the `dev` branch.

| Area | Status | Notes |
| --- | --- | --- |
| Sign-up with email and password | ✅ | With password confirmation. |
| Google OAuth | ✅ | Buttons on login and sign-up. |
| Authentication routes | ✅ | `/auth/callback` (protects against open redirect), `/auth/confirm`, forgot-password, update-password and logout. |
| `proxy.ts` and `updateSession()` | ✅ | Refreshes the session with `getClaims()`. Public: `/auth/*` and `/join/[inviteCode]`. |
| `client.ts` and `server.ts` clients | ✅ | Browser singleton and async per-request factory. |
| Groups (Phase 2) | ✅ | `createGroupAction` (validated name, trigger adds the `LEADER`), `joinGroupAction` (calls the `join_group_by_invite` RPC), `/dashboard` (groups sorted by name with role badges), `/dashboard/groups/[groupId]`, `/join/[inviteCode]` (invite preview, sign-in/sign-up links that keep `next`), `CreateGroupForm`, `CopyInviteLink`, `lib/groups.ts`, `lib/validation.ts`. |
| `get_group_by_invite` and `join_group_by_invite` RPCs | ✅ | `get_group_by_invite` returns only `id`, `name`, `owner_name`, `member_count` (anon and authenticated). `join_group_by_invite` always inserts `MEMBER` and never downgrades an existing role (authenticated). Both are in `20261124000000_phase2_rls_hardening.sql`, which is not yet applied to the remote project. |
| Services with QR (Phase 2) | ✅ | `createServiceAction` validates the fields, checks the QR size and magic bytes (png, jpeg, webp, 5 MB maximum), uploads it to `service-qrs` at `{group_id}/{uuid}.{ext}`, then calls the `create_group_service` RPC (service and credentials in one transaction) and deletes the upload if the RPC fails. The group page shows the services with 1 h signed QR URLs. `CreateServiceForm`. |
| Exchange rate (read) | ⚠️ | `lib/exchange-rate.ts` reads the latest USD→BOB rate and its `fetched_at` from the database; the group page shows both. Nothing writes it yet. |
| Versioned migrations | ⚠️ | `supabase/migrations/20261123000000_phase2_groups_services.sql` exists (commit `6719bdd`), but it is a draft built on assumptions and differs from the target schema (see [architecture](./docs/architecture.md#existing-migration-and-differences-from-the-target-schema)). `20261124000000_phase2_rls_hardening.sql` fixes the group, invite, service and `service-qrs` parts (see [architecture](./docs/architecture.md#phase-2-hardening-migration)); it still has to be applied to the remote project. There is no `supabase/config.toml`. `supabase/.temp/` is tracked in git. |
| `lib/supabase/admin.ts` | ❌ | Does not exist. |
| Generated types (`lib/supabase/database.types.ts`) | ❌ | Do not exist. |
| Complete `profiles` and trigger | ⚠️ | The migration creates `profiles(id, full_name)` and `handle_new_user`. `avatar_url`, `whatsapp_phone` and timestamps are missing. |
| `service_subscriptions` and `payment_records` | ❌ | Do not exist. The current migration uses a provisional `payments` table. |
| `payment-receipts` bucket | ❌ | Does not exist. |
| Credentials RLS by payment status | ⚠️ | The migration uses `payments` and the calendar month, not `has_approved_payment`. |
| `vercel.json` and `/api/cron/*` routes | ❌ | Do not exist. |
| `.env.example` | ⚠️ | Only has `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_SECRET`. `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` and `FX_API_URL` are missing. |
| Input validation (zod) | ⚠️ | Phase 2 actions and forms share handwritten validators in `lib/validation.ts`. `zod` was not added. |
| Tests | ❌ | None. |
| Commit convention | ❌ | Current commits do not follow Conventional Commits. |

## 4. Phased roadmap

Statuses: ✅ done, ⚠️ partial, ⏳ pending.

### Phase 1: Auth, Profiles and RLS Foundation

- **Status:** ⚠️ Almost complete.
- **Goal:** anyone can sign up and have a profile with their WhatsApp number, and the database schema lives versioned in the repository with the RLS foundation in place.
- **Scope:** authentication (done), profile, migrations, RLS helper functions, admin client, types and environment variables.
- **Pending deliverables:**
  - Versioned migrations and `supabase/config.toml`, reconciled with the remote schema.
  - Complete `profiles` table (`avatar_url`, `whatsapp_phone`, `updated_at`) and `handle_new_user` trigger.
  - `is_group_member`, `is_group_leader` and `has_approved_payment` functions with `search_path = ''`.
  - `lib/supabase/admin.ts` with `getAdminClient()`.
  - Generated types in `lib/supabase/database.types.ts`.
  - Updated `.env.example` and `supabase/.temp/` removed from git.
- **Branch:** `feat/phase-1-schema-migrations`.
- **Stories:** US-01 ✅, US-02 ✅, US-03 ⏳.

### Phase 2: Groups, Invitations and Services with QR

- **Status:** ✅ Done in the repository. Open: apply `20261124000000_phase2_rls_hardening.sql` to the remote project and test RLS and Storage with two accounts (Leader and Member).
- **Goal:** a Leader creates a group, invites people and publishes services with their QR.
- **Scope:** existing actions and pages, plus versioned SQL, RLS and validation.
- **Delivered:**
  - Hardening migration: RLS helpers with `search_path = ''`, `shares_group_with`, stricter `profiles` and `group_members` policies, the `get_group_by_invite`, `join_group_by_invite` and `create_group_service` RPCs, `billing_day` 1..28 (`NOT VALID`), and leader-scoped `service-qrs` policies.
  - Joining a group only through the RPC (no direct `INSERT` into `group_members`).
  - Server-side validation in the Server Actions (handwritten, shared with the forms in `lib/validation.ts`).
- **Left for later phases:** `payments` → `payment_records` and the `service_credentials` read policy (Phase 3), `is_active` on `group_services`, `zod`, generated types and automated RLS tests.
- **Branches:** `feat/phase-2-groups-and-services`, or per-story sub-branches if the work is split.
- **Stories:** US-04 ✅, US-05 ✅, US-06 ✅.

### Phase 3: Flexible Subscriptions, Receipts, Leader Review and Credentials Vault

- **Status:** ⏳ Pending.
- **Goal:** each Member chooses which services to subscribe to, pays, uploads their receipt and, after the Leader approves it, gets access to the credentials.
- **Scope:** `service_subscriptions`, `payment_records`, the `payment-receipts` bucket, the `enforce_payment_transition` trigger, credentials RLS and the related screens.
- **Branches:**
  - `feat/phase-3-subscriptions`
  - `feat/phase-3-receipt-upload`
  - `feat/phase-3-leader-review`
  - `feat/phase-3-credentials-vault`
- **Stories:** US-07, US-08, US-09, US-10.

### Phase 4: Exchange Rate Cron, Monthly Billing Cycle and Reminders

- **Status:** ⏳ Pending.
- **Goal:** automate the exchange rate and the monthly charges, and make reminders easier.
- **Scope:** `vercel.json`, two `/api/cron/*` routes, excluding `/api/cron` in `proxy.ts` and WhatsApp links.
- **Branches:**
  - `feat/phase-4-exchange-rate-cron`
  - `feat/phase-4-billing-cycle`
  - `feat/phase-4-whatsapp-reminders`
- **Stories:** US-11, US-12.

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
- `lib/supabase/admin.ts` (`getAdminClient()`, `import 'server-only'`), generated `lib/supabase/database.types.ts` and an updated `.env.example`.
- Reconcile with the remote: the existing migration has `profiles` with open read access (`using (true)`) and no `whatsapp_phone`.

**Definition of Done.**

- [ ] Versioned migration for `profiles`, the trigger and the helpers.
- [ ] RLS tested with 2 users (own, shared and unrelated).
- [ ] `supabase/config.toml` added and `supabase/.temp/` removed from git.
- [ ] Types regenerated (`chore(types)` in a separate commit).
- [ ] `.env.example` with `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` and `FX_API_URL`.
- [ ] Lint and build pass.
- [ ] Documentation updated.

**Target Branch.** `feat/phase-1-schema-migrations`.

**Status.** Pending.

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
- [x] Build passes and lint reports no new issues (`npm run lint` itself crashes on the existing ESLint config, a pre-existing problem).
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
- [x] Build passes and lint reports no new issues (`npm run lint` itself crashes on the existing ESLint config, a pre-existing problem).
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
- Done: `billing_day` is 1..28 (`NOT VALID`, so existing rows with 29..31 do not break the migration). Pending: add `is_active`.

**Definition of Done.**

- [x] Versioned migration for tables, bucket and Storage policies.
- [ ] RLS and Storage tested with 2 users (Leader and Member): manual test on the remote project is pending.
- [x] Server-side validation in `createServiceAction` (handwritten, `zod` was not added).
- [ ] Types regenerated.
- [x] Build passes and lint reports no new issues (`npm run lint` itself crashes on the existing ESLint config, a pre-existing problem).
- [x] Documentation updated.

**Target Branch.** `feat/phase-2-groups-and-services`.

**Status.** Done. Open items: two-user RLS and Storage test on the remote, generated types, `is_active`, and validating `group_services_billing_day_range` once rows with 29..31 are fixed.

---

## Phase 3: Flexible Subscriptions, Receipts, Leader Review and Credentials Vault

### US-07: The Member subscribes to specific services

**Title & Role.** Service subscription. Role: Member.

**Description.** As a Member of a group, I want to subscribe only to the services I am interested in, within the number of seats available, so that I pay only for what I use.

**Acceptance Criteria.**

1. **Given** I am a Member and the service has free seats, **When** I click "Subscribe", **Then** a `service_subscriptions` row is created as `ACTIVE` and the service shows one seat fewer.
2. **Given** the service already has `max_seats` `ACTIVE` subscriptions, **When** I try to subscribe, **Then** I see "No seats available" and the subscription is not created.
3. **Given** two Members subscribe at the same time to the last seat, **When** both requests reach the database, **Then** only one is accepted.
4. **Given** I already have an `ACTIVE` subscription to the service, **When** I try to subscribe again, **Then** it is rejected by the partial unique index.
5. **Given** I cancel my subscription, **When** I confirm, **Then** it moves to `CANCELLED` with `cancelled_at`, frees the seat, and I can subscribe again later.
6. **Security case.** **Given** a user who does not belong to the service's group, **When** they try to subscribe, **Then** the database rejects it.
7. **Security case.** **Given** Member A, **When** A tries to cancel B's subscription, **Then** RLS rejects it.

**Technical Notes.**

- `service_subscriptions` table: `status subscription_status`, partial unique index `(service_id, user_id) WHERE status = 'ACTIVE'`.
- Seat limit: a `SECURITY DEFINER` function or trigger that locks the `group_services` row (`FOR UPDATE`) and counts the `ACTIVE` subscriptions before inserting. It also checks that the user is a Member of the group.
- RLS: the Member inserts and cancels their own. The Leader reads all of the group's subscriptions.
- Server Actions: `subscribeToServiceAction`, `cancelSubscriptionAction`.
- UI: list of the group's services with available seats.

**Definition of Done.**

- [ ] Versioned migration for the table, index, enum and seat control.
- [ ] RLS tested with 2 users, including the race for the last seat.
- [ ] `zod` validation of the actions.
- [ ] Types regenerated.
- [ ] Lint and build pass.
- [ ] Documentation updated.

**Target Branch.** `feat/phase-3-subscriptions`.

**Status.** Pending.

### US-08: The Member sees the QR and the amount in BOB, and uploads the receipt

**Title & Role.** Payment and receipt. Role: Member.

**Description.** As a subscribed Member, I want to see the Leader's QR and the amount to pay in bolivianos, and upload my receipt, so that the Leader confirms my payment.

**Acceptance Criteria.**

1. **Given** I have a `PENDING` charge, **When** I open the service, **Then** I see the Leader's QR (signed URL), the amount in USD, the amount in BOB and the due date.
2. **Given** I paid from my bank, **When** I upload a png, jpeg or webp receipt of up to 5 MB, **Then** the charge moves to `UNDER_REVIEW` and I see "Under review".
3. **Given** I upload a file of another type or larger than 5 MB, **When** I submit, **Then** I see an error and the status does not change.
4. **Given** my payment was `REJECTED`, **When** I open the service, **Then** I see the reason and can upload a new receipt, which moves it back to `UNDER_REVIEW`.
5. **Security case.** **Given** a Member, **When** they try to move their payment directly to `APPROVED` (through the API), **Then** the `enforce_payment_transition` trigger rejects it.
6. **Security case.** **Given** a Member, **When** they try to change `amount_bob` or upload a receipt to another user's folder, **Then** the database and Storage reject it.

**Technical Notes.**

- Tables: `payment_records` (`status`, `receipt_path`, `submitted_at`), `exchange_rates`.
- Private `payment-receipts` bucket, path `{group_id}/{service_id}/{user_id}/{payment_record_id}.{ext}`. The owner writes. The owner and the Leader read, with a signed URL.
- Server Action: `uploadReceiptAction` (validates type and size, uploads to Storage, then `UPDATE`s to `UNDER_REVIEW`). If the `UPDATE` fails, it deletes the uploaded object.
- `BEFORE UPDATE` trigger `enforce_payment_transition` (allowed transitions, role and immutable columns).
- RLS: the Member reads their own `payment_records` and can only move `PENDING|REJECTED` to `UNDER_REVIEW`.
- Exchange rate lookup: `lib/exchange-rate.ts` (`getLatestUsdBobRate`). The cron sets the BOB amount of a charge when it creates it.
- Diagram: [`payment-vault-sequence.mmd`](./docs/diagrams/payment-vault-sequence.mmd).

**Definition of Done.**

- [ ] Versioned migration for `payment_records`, the trigger, the bucket and the policies.
- [ ] RLS and Storage tested with 2 users (owner and unrelated user).
- [ ] Invalid transitions tested against the trigger.
- [ ] Types regenerated.
- [ ] Lint and build pass.
- [ ] Documentation updated.

**Target Branch.** `feat/phase-3-receipt-upload`.

**Status.** Pending.

### US-09: The Leader approves or rejects payments with a reason

**Title & Role.** Payment review. Role: Leader.

**Description.** As a Leader, I want to see the pending receipts and approve or reject them with a reason, so that I confirm who has paid before handing over the credentials.

**Acceptance Criteria.**

1. **Given** there are `UNDER_REVIEW` payments in my group, **When** I open the pending list, **Then** I see the Member, the service, the amount in BOB and the receipt with a signed URL.
2. **Given** the receipt is correct, **When** I click "Approve", **Then** the payment moves to `APPROVED` and `reviewed_by` and `reviewed_at` are stored.
3. **Given** the receipt does not match, **When** I click "Reject" and enter a reason, **Then** the payment moves to `REJECTED` with `rejection_reason`.
4. **Given** I try to reject without a reason, **When** I submit, **Then** I see an error and the status does not change.
5. **Given** a payment that is already `APPROVED`, **When** I try to reject it, **Then** the transition is rejected.
6. **Security case.** **Given** the Leader of another group or a regular Member, **When** they try to approve or view the receipt, **Then** RLS and Storage reject it.
7. **Security case.** **Given** the Leader, **When** they try to approve a payment that is not `UNDER_REVIEW` (for example `PENDING`), **Then** the trigger rejects it.

**Technical Notes.**

- Server Action: `reviewPaymentAction(paymentRecordId, decision, reason?)`.
- `enforce_payment_transition` trigger: `UNDER_REVIEW` to `APPROVED|REJECTED` only if `is_group_leader` of the service's group. Requires `rejection_reason` when rejecting. Fills in `reviewed_by` and `reviewed_at` on the server.
- RLS: the Leader reads the `payment_records` of the subscriptions to their services.
- Storage: the Leader reads `payment-receipts` through the first path segment (`group_id`).
- UI: pending list with the receipt and decision buttons.
- A Leader who is also a subscriber of their own service: decide whether they can approve themselves (proposal: yes, the Leader owns the service).

**Definition of Done.**

- [ ] Policies and trigger versioned.
- [ ] RLS and Storage tested with 2 users (Leader and Member) and with a Leader of another group.
- [ ] Invalid transitions tested.
- [ ] Types regenerated if the schema changes.
- [ ] Lint and build pass.
- [ ] Documentation updated.

**Target Branch.** `feat/phase-3-leader-review`.

**Status.** Pending.

### US-10: Credentials vault unlocked by RLS

**Title & Role.** Credentials vault. Role: Leader (manages) and Member (views).

**Description.** As a Leader, I want to store the service credentials where only Members with an approved payment can see them, so that I do not share passwords over chat. As a Member, I want to see the credentials once my payment is approved.

**Acceptance Criteria.**

1. **Given** I am a Leader, **When** I save or edit the credentials, **Then** `service_credentials` and `updated_at` are updated.
2. **Given** my payment for the current billing period is `APPROVED` and my subscription is `ACTIVE`, **When** I open the service, **Then** I see the account, password, link and instructions.
3. **Given** my payment is `PENDING`, `UNDER_REVIEW` or `REJECTED`, **When** I request the credentials, **Then** the query returns 0 rows and I see "Credentials locked".
4. **Given** a new billing period starts and my new charge is `PENDING`, **When** I open the service, **Then** I see the credentials locked again until the payment is approved.
5. **Given** I cancel my subscription, **When** I request the credentials, **Then** the query returns 0 rows.
6. **Security case.** **Given** a Member with an approved payment on service X, **When** they query the credentials of service Y, **Then** they receive 0 rows.
7. **Security case.** **Given** a Member, **When** they try to `UPDATE` or `INSERT` on `service_credentials`, **Then** RLS rejects it.

**Technical Notes.**

- `service_credentials` table (1:1 with `group_services`).
- `has_approved_payment(service_id)` function, `SECURITY DEFINER`, `search_path = ''`: the user's `ACTIVE` subscription and `payment_records` in `APPROVED` for the current `period_start` (time zone `America/La_Paz`).
- RLS: full CRUD for the Leader. `SELECT` for the Member only if `has_approved_payment`.
- Server Actions: `upsertCredentialsAction` (Leader). Reads happen from a Server Component with `lib/supabase/server.ts`.
- Reads never use the admin client: protection depends on RLS.
- Open risk: plain-text passwords. Evaluate Supabase Vault or `pgsodium` in this phase.
- Diagram: [`payment-vault-sequence.mmd`](./docs/diagrams/payment-vault-sequence.mmd).

**Definition of Done.**

- [ ] Versioned migration for `has_approved_payment` and the credentials policies.
- [ ] RLS tested with 2 users (Leader, approved Member, non-approved Member) in every payment status.
- [ ] Encryption decision documented in `docs/architecture.md`.
- [ ] Types regenerated.
- [ ] Lint and build pass.
- [ ] Documentation updated.

**Target Branch.** `feat/phase-3-credentials-vault`.

**Status.** Pending.

---

## Phase 4: Exchange Rate Cron, Monthly Billing Cycle and Reminders

### US-11: The system fetches the daily exchange rate

**Title & Role.** Daily exchange rate. Role: System (cron).

**Description.** As the System, I want to fetch the USD to BOB exchange rate every day and store it, so that I can calculate the charge amounts in bolivianos.

**Acceptance Criteria.**

1. **Given** Vercel Cron calls `/api/cron/exchange-rate` with `Authorization: Bearer ${CRON_SECRET}`, **When** the provider returns a valid exchange rate, **Then** an `upsert` is made into `exchange_rates` by `(base, target, rate_date)` and the route responds `200`.
2. **Given** the cron runs twice on the same day, **When** the second run finishes, **Then** there is a single row for that date.
3. **Given** the provider fails or returns a non-numeric value or a value less than or equal to 0, **When** the handler detects it, **Then** it keeps the latest exchange rate, logs the error and responds `502`.
4. **Security case.** **Given** a call without `Authorization` or with a wrong secret, **When** it reaches the route, **Then** it responds `401` and neither queries the provider nor writes to the database.
5. **Security case.** **Given** an authenticated user without the service role, **When** they try to `INSERT` or `UPDATE` on `exchange_rates`, **Then** RLS rejects it.

**Technical Notes.**

- Route: `app/api/cron/exchange-rate/route.ts` (`GET`). Schedule `0 12 * * *` UTC (08:00 in Bolivia).
- Uses `getAdminClient()` (`lib/supabase/admin.ts`) and the `CRON_SECRET` and `FX_API_URL` variables.
- Cucu-style provider. The exact endpoint and its response format are still to be verified. It is isolated in a `fetchUsdBobRate()` function so it can be swapped.
- `exchange_rates` has `UNIQUE(base, target, rate_date)` and `source`.
- `vercel.json` with the `crons` entries.
- `proxy.ts` must exclude `/api/cron` so that Vercel Cron is not redirected to `/auth/login`.
- Diagram: [`exchange-rate-cron-sequence.mmd`](./docs/diagrams/exchange-rate-cron-sequence.mmd).

**Definition of Done.**

- [ ] Route, `vercel.json` and exclusion in `proxy.ts` implemented.
- [ ] Manual `curl` test with and without `CRON_SECRET`.
- [ ] Provider endpoint verified and documented.
- [ ] `exchange_rates` migration versioned (if it changes).
- [ ] Lint and build pass.
- [ ] Documentation updated.

**Target Branch.** `feat/phase-4-exchange-rate-cron`.

**Status.** Pending.

### US-12: The system generates the monthly charges and the Leader sends WhatsApp reminders

**Title & Role.** Billing cycle and reminders. Role: System (cron) and Leader.

**Description.** As the System, I want to create the charges for every active subscription each month on its billing day. As a Leader, I want to send WhatsApp reminders to those who have not paid, so that I collect on time without writing each message by hand.

**Acceptance Criteria.**

1. **Given** today (time zone `America/La_Paz`) matches the `billing_day` of a service, **When** `/api/cron/billing-cycle` runs, **Then** a `PENDING` `payment_records` row is created for every `ACTIVE` subscription, with `period_start`, `due_date`, `amount_usd` and `amount_bob = amount_usd × the day's exchange rate`.
2. **Given** the cron runs twice on the same day, **When** the second run finishes, **Then** there are no duplicate charges (`ON CONFLICT (subscription_id, period_start) DO NOTHING`).
3. **Given** there is no exchange rate for today, **When** the cron runs, **Then** it uses the latest available exchange rate and records its `exchange_rate_id`.
4. **Given** a subscription is `CANCELLED`, **When** the cron runs, **Then** no charge is generated for it.
5. **Given** I am a Leader and a Member has a `PENDING` or `REJECTED` charge, **When** I click "Remind via WhatsApp", **Then** `https://wa.me/<whatsapp_phone>?text=<encoded message>` opens with the service, the amount in BOB and the deadline.
6. **Given** the Member has no `whatsapp_phone`, **When** I look at the list, **Then** the button appears disabled with a hint.
7. **Security case.** **Given** a call without the correct `Bearer ${CRON_SECRET}`, **When** it reaches `/api/cron/billing-cycle`, **Then** it responds `401` and creates no charges.
8. **Security case.** **Given** a Member who is not the Leader, **When** they try to see other Members' phone numbers, **Then** they can only access those allowed by the `profiles` RLS and the reminders UI is not shown to them.

**Technical Notes.**

- Route: `app/api/cron/billing-cycle/route.ts` (`GET`). Schedule `0 13 * * *` UTC (09:00 in Bolivia). Uses `getAdminClient()`.
- Billing period calculation: `period_start` is the `billing_day` of the current month if today is on or after it, otherwise of the previous month. Time zone `America/La_Paz`.
- Charges are inserted only with the service role. Users cannot insert `payment_records`.
- Reminders: `buildWhatsappReminderUrl()` function with `encodeURIComponent`. No messaging API.
- UI: the Leader's list of charges with a button per Member.
- State diagram: [`payment-status-state.mmd`](./docs/diagrams/payment-status-state.mmd).

**Definition of Done.**

- [ ] Route and `vercel.json` implemented.
- [ ] Idempotency tested (two runs on the same day).
- [ ] `period_start` calculation tested at month boundaries and across time zones.
- [ ] RLS tested with 2 users on `payment_records`.
- [ ] Types regenerated if the schema changes.
- [ ] Lint and build pass.
- [ ] Documentation updated.

**Target Branch.** `feat/phase-4-billing-cycle` and `feat/phase-4-whatsapp-reminders`.

**Status.** Pending.

## 6. Risks and open decisions

| # | Topic | Description | Proposed action |
| --- | --- | --- | --- |
| 1 | Drift between the remote schema and the repository | The repo migration was written with assumptions about a remote schema and differs from the target (see [architecture](./docs/architecture.md#existing-migration-and-differences-from-the-target-schema)). The remote may also have changes made from the dashboard. | In Phase 1, compare with `supabase db diff` or `supabase db pull`, and reconcile with incremental migrations. |
| 2 | Exchange rate provider | The provider (Cucu-style) is not confirmed, nor are its endpoint, format, limits or terms of use. | Verify before Phase 4. Isolate the call in a replaceable function. |
| 3 | Plain-text credentials | `service_credentials.account_password` is not encrypted. | Evaluate Supabase Vault or `pgsodium` in Phase 3. Meanwhile, strict RLS. |
| 4 | `billing_day` limited to 1..28 | Avoids short months, but a Leader who bills on the 30th or 31st cannot use it. | Accepted for the MVP. Review with real users. |
| 5 | Time zone | The server runs in UTC and the business operates in `America/La_Paz` (UTC-4, no daylight saving time). A calculation in UTC can land a day earlier or later. | Calculate dates in the `America/La_Paz` time zone and test the day boundaries. |
| 6 | Vercel Cron limits on Hobby | Only one run per day per cron and no minute-level precision (it may run at any time within the scheduled hour). | Design the handlers to be idempotent and tolerant of delays. Upgrade the plan if a higher frequency is needed. |
| 7 | `proxy.ts` and `/api/cron/*` | The current `matcher` covers `/api/cron/*`, and the proxy redirects anyone without a session to `/auth/login`. | Exclude `/api/cron` from the proxy in Phase 4. |
| 8 | Integration branch `dev` vs `develop` | `dev` existed (local and remote) with the most recent work. The project convention is `develop`, which was created from `dev`. | Owner's decision: retire `dev` once the remote is confirmed. See [git-workflow](./docs/git-workflow.md). |
| 9 | CLI local files in git | `supabase/.temp/` is tracked (it includes `linked-project.json`). | Add it to `.gitignore` in Phase 1. |
| 10 | Invite link security | Anyone with the `invite_code` can join. | Sufficient entropy and an option to regenerate the code. Evaluate Leader approval. |
| 11 | No automated tests | RLS tests are manual. | Evaluate SQL tests (`pgTAP`) or two-user scripts in Phase 2 or 3. |

## 7. Environment variables

Names only. Values go in `.env.local` (not committed) and in the Vercel configuration.

| Variable | Purpose | Exposure | In `.env.example` |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL. | Public | Yes |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Publishable key (subject to RLS). | Public | Yes |
| `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_SECRET` | Google OAuth client secret. | Server only | Yes |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role key for `getAdminClient()`. Bypasses RLS. | Server only | No (missing) |
| `CRON_SECRET` | Secret that authenticates Vercel Cron calls to `/api/cron/*`. | Server only | No (missing) |
| `FX_API_URL` | URL of the USD to BOB exchange rate provider. | Server only | No (missing) |
