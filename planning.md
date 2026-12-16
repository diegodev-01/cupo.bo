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

**Stack.** Next.js 16.5 (App Router with Cache Components, no `src/`), React 19, Tailwind CSS 3, shadcn/ui, AWS Amplify Gen 3 (Hosting, a backend with PostgreSQL 17, Better Auth and a PostgREST-compatible data API), Cloudflare R2 (files) and GitHub Actions (crons). Package manager: pnpm with a hoisted `node_modules`. Phases 1 to 4 were built on Supabase and Vercel; phase 5 moves the platform (see section 4).

**Three backend clients and their rules.**

| Client | File | Credentials | Rule |
| --- | --- | --- | --- |
| Browser | `lib/backend/client.ts` | Publishable key | Singleton, only in Client Components. Keeps the session in a first-party cookie so the server can read it. |
| Server | `lib/backend/server.ts` | Publishable key + the user's JWT | `await createClient()` per request (memoized with React `cache`), `await getUser()` for the user. Never global. |
| Admin | `lib/backend/admin.ts` | None: AWS SigV4 (`amplifygen3:Connect`) | `getAdminClient()` singleton. `import 'server-only'`. Crons and the exchange rate module only. Acts as `service_role` and bypasses RLS. |

**`proxy.ts`.** In Next.js 16 `middleware` was renamed to `proxy`. The root `proxy.ts` delegates to `updateSession()` (`lib/backend/proxy.ts`), which validates and refreshes the cookie session and protects routes. `/auth/*` and `/join/[inviteCode]` are public, `/api/cron/*` skips the session logic (the routes check `CRON_SECRET`) and a request with `amplifygen3_code` (social sign-in) is never redirected.

**Auth.** Better Auth managed by Amplify: email and password with email verification and password reset (emails in Spanish), and Google. A migration cannot add a trigger on `auth."user"`, so `ensure_profile()` creates the `profiles` row after sign-in.

**Storage.** One private Cloudflare R2 bucket (S3-compatible API, no public `r2.dev` access) with the keys `qrs/{group}/{service}/{uuid}.{ext}` and `receipts/{group}/{record}/{user}/{uuid}.{ext}`. R2 has no per-user permissions, so access is decided in app code (`lib/storage/access.ts`): the server reads the owning row through the user's RLS client before it uploads with `PutObject` or signs a 10 minute GET URL. The browser never gets R2 credentials or an upload URL. Members never delete; only the server removes obsolete objects.

**Crons.** Two routes, `/api/cron/exchange-rate` and `/api/cron/billing-cycle`, protected with `Authorization: Bearer ${CRON_SECRET}`. One GitHub Actions workflow (`.github/workflows/daily-cron.yml`, 04:30 UTC = 00:30 in La Paz, plus `workflow_dispatch`) calls them in that order; billing runs even if the rate step failed. A late or missed run is recovered by the next one.

**Exchange rate.** `getTodayExchangeRate()` reads the database first, then claims the daily fetch in `fx_fetch_log` and calls the Cucu BCB API. It also runs lazily from page views. Each charge freezes its own rate.

**Environments.** `main` deploys to the Amplify `production` environment and every other Git branch deploys to `preview`. Each deployed Git branch gets its own backend branch (database, users, publishable key and URL).

## 3. Current status

Code audit on the `feat/amplify-gen3-migration` branch (built on `feat/phase-3-4-billing-fx-automation`). The Amplify migration is in progress: the code, the schema, storage (Cloudflare R2) and the cron workflow are in the repository. Nothing has been deployed yet and no real R2 bucket has been used: storage was tested against a local S3 server (MinIO) and the app end to end against the local Amplify backend (phase 5).

| Area | Status | Notes |
| --- | --- | --- |
| Sign-up with email and password | ✅ | Name, password and password confirmation. Email verification is required: the emailed link opens the login page. |
| Google sign-in | ✅ | `signIn.social` on login and sign-up. Needs a Google OAuth client (the ID goes in `amplify.jsonc`, the secret in an Amplify secret). |
| Authentication routes | ✅ | `/auth/callback` (checks the session, calls `ensure_profile`, protects against open redirect), forgot-password, update-password (token from the email link) and logout. `/auth/confirm` was removed: Better Auth verifies the email itself. |
| `proxy.ts` and `updateSession()` | ✅ | Validates the cookie session with `getUser()`, writes cookies only on page loads. Public: `/auth/*` and `/join/[inviteCode]`. `/api/cron/*` and `amplifygen3_code` requests are exempt. |
| `client.ts`, `server.ts` and `admin.ts` clients | ✅ | Browser singleton, per-request server client plus `getUser()`, and the server-only SigV4 `service_role` client. |
| Groups (Phase 2) | ✅ | `createGroupAction`, `joinGroupAction` (`join_group_by_invite` RPC), `/join/[inviteCode]`, `CreateGroupForm`, `CopyInviteLink`, `lib/groups.ts`, `lib/validation.ts`. |
| Services with QR (Phase 2) | ✅ | `createServiceAction` validates fields and QR magic bytes, generates the service id, uploads the QR to `qrs/{group}/{service}/...` and calls `create_group_service` with that id. A failed RPC removes the upload. A service without a QR works. |
| Service management | ✅ | `updateServiceAction`, `upsertCredentialsAction`, `ServiceManager`. A new QR is uploaded first and the old one is deleted after the row update. A new price only affects future charges. |
| Subscriptions and seat limit | ✅ | `subscribeToServiceAction` (calls `ensure_profile` first), `unsubscribeFromServiceAction`, `enforce_seat_limit` trigger, `get_service_seat_counts`, `ServiceCatalog`. |
| Member removal | ✅ | The `on_member_removed` trigger cancels the member's subscriptions in the group and frees the seats. |
| Payment records and receipts | ✅ | `payment_records`, `enforce_payment_transition` (receipt prefix `receipts/{group}/{record}/{user}/`), `submitPaymentReceiptAction`, `ReceiptUploadForm`. Upload and signed reads go through `lib/storage/access.ts`. |
| Leader review | ✅ | `validatePaymentAction` (approve, reject with reason, cash approval of `PENDING`), `ReceiptReviewQueue` with receipt thumbnails from signed URLs. |
| Credentials vault | ✅ | `has_approved_payment`, `service_credentials` RLS, `CredentialsVaultCard`. Re-locks every billing period. |
| Exchange rate | ✅ | `lib/fx/exchange-rate.ts`: database, claim in `fx_fetch_log`, Cucu BCB API, fallbacks, through the SigV4 admin client. `FxRateBanner`. Not yet run against a deployed backend. |
| Crons | ⚠ | The routes exist (`/api/cron/exchange-rate` answers 502 on fallback, `/api/cron/billing-cycle` does catch-up billing) and `.github/workflows/daily-cron.yml` triggers them daily. Both routes were called over HTTP against the local backend (401 without the secret, billing idempotent). The workflow has not run on GitHub yet: it needs the `CRON_SECRET` secret and the `APP_URL` variable. |
| WhatsApp reminders | ⚠ | `buildWhatsAppReminderUrl` and `markReminderSentAction` work. Members cannot save their number yet (US-03), so most links open the contact picker. |
| Dashboards | ⚠ | Global `/dashboard` by role with the rate banner. Leader and member views per group with skeletons and refresh on focus. Not reviewed yet against the 1,000-row and 8 second data API limits. |
| `amplify.jsonc` and hosting build | ✅ | Next.js adapter build, `.amplify` output, auth settings. The build was verified locally on Node 24 (adapter output with a `proxy` compute). Not deployed. |
| `.env.example` | ✅ | All variables of section 7 are listed, with where each one is set. |
| Versioned migrations | ✅ | One consolidated Gen 3 migration in `migrations/`. Tested against a throwaway PostgreSQL 17 with Gen 3 stubs (219 checks, in two privilege modes) and against the real local Amplify backend. Fresh start: no Supabase data is migrated. |
| Generated types (`aws amplifygen3 backend gen-types`) | ❌ | Not generated. Queries use hand-written types. |
| Complete `profiles` | ⚠ | Has `full_name`, `email`, `avatar_url` and `whatsapp_phone`. No `created_at` or `updated_at`, and no profile screen. |
| Credentials encryption | ❌ | `account_password` is stored in plain text (risk 3). |
| Input validation (zod) | ⚠ | Actions and forms share handwritten validators in `lib/validation.ts`. `zod` was not added. |
| Tests | ⚠ | No automated tests in the repository. The SQL (triggers, RLS, RPCs, concurrent seats, privileges, key layout) is exercised by scripts against a throwaway PostgreSQL with Gen 3 stubs. Storage (66 checks against MinIO and the local backend) and the user flows (73 checks over HTTP with a leader, a member and an outsider) were run with scripts that are not committed. `pnpm lint`, `tsc` and `pnpm build` pass. |
| Commit convention | ✅ | Conventional Commits on this branch. |

## 4. Phased roadmap

Statuses: ✅ done, ⚠️ partial, ⏳ pending.

Phases 1 to 4 are kept as the record of what was built on Supabase and Vercel. Where they mention Supabase, Vercel, `supabase/migrations/` or `lib/supabase/*`, phase 5 replaces that implementation (the mapping is at the start of phase 5). The "open" items about the remote Supabase project no longer apply: the migration is a fresh start on Amplify.

### Phase 1: Auth, Profiles and RLS Foundation

- **Status:** ⚠️ Almost complete.
- **Goal:** anyone can sign up and have a profile with their WhatsApp number, and the database schema lives versioned in the repository with the RLS foundation in place.
- **Scope:** authentication (done), profile, migrations, RLS helper functions, admin client, types and environment variables.
- **Done:** RLS helpers with `search_path = ''` (including `has_approved_payment`), the admin client, `.env.example`, versioned migrations.
- **Pending deliverables:**
  - Profile screen with `whatsapp_phone` (US-03), `updated_at`.
  - Generated types (`aws amplifygen3 backend gen-types`, see phase 5).
  - Closed by phase 5: `supabase/config.toml`, reconciling with the remote schema, the `db reset` problem (risk 17) and `supabase/.temp/` (risk 9). The `supabase/` folder is gone.
- **Branch:** `feat/phase-1-schema-migrations`.
- **Stories:** US-01 ✅, US-02 ✅, US-03 ⏳.

### Phase 2: Groups, Invitations and Services with QR

- **Status:** ✅ Done in the repository. Open: test RLS and storage access with two accounts (Leader and Member) on a deployed Amplify backend.
- **Goal:** a Leader creates a group, invites people and publishes services with their QR.
- **Delivered:**
  - Hardening migration: RLS helpers with `search_path = ''`, `shares_group_with`, stricter `profiles` and `group_members` policies, the `get_group_by_invite`, `join_group_by_invite` and `create_group_service` RPCs, `billing_day` 1..28 (`NOT VALID`), and leader-scoped `service-qrs` policies.
  - Joining a group only through the RPC (no direct `INSERT` into `group_members`).
  - Server-side validation in the Server Actions (handwritten, shared with the forms in `lib/validation.ts`).
- **Branches:** `feat/phase-2-groups-and-services`.
- **Stories:** US-04 ✅, US-05 ✅, US-06 ✅.

### Phase 3: Flexible Subscriptions, Receipts, Leader Review and Credentials Vault

- **Status:** ✅ Done in the repository. Open: test the flows with two accounts on a deployed Amplify backend.
- **Goal:** each Member chooses which services to subscribe to, pays, uploads their receipt and, after the Leader approves it, gets access to the credentials.
- **Delivered:** `service_subscriptions`, `payment_records`, the `payment-receipts` bucket, the `enforce_seat_limit`, `enforce_payment_transition`, `handle_new_subscription` and `handle_member_removed` triggers, credentials RLS through `has_approved_payment`, the server actions in `app/actions/payments.ts` and the leader and member dashboards.
- **Branch:** `feat/phase-3-4-billing-fx-automation` (the work was done in one branch instead of the four planned ones).
- **Stories:** US-07 ✅, US-08 ✅, US-09 ✅, US-10 ✅, US-13 ✅, US-14 ✅, US-16 ✅, US-17 ✅, US-18 ✅.

### Phase 4: Exchange Rate Cron, Monthly Billing Cycle and Reminders

- **Status:** ✅ Done in the repository. The GitHub Actions workflow now replaces `vercel.json`. Open: set `CRON_SECRET` in Amplify and in GitHub, set the `APP_URL` variable and watch the first production runs.
- **Goal:** automate the exchange rate and the monthly charges, and make reminders easier.
- **Delivered:** `vercel.json`, `lib/fx/*`, the two `/api/cron/*` routes, the `/api/cron/` exemption in `updateSession()`, `generate_billing_records`, `needs_reminder` and `last_reminded_at`, and the WhatsApp link builder.
- **Branch:** `feat/phase-3-4-billing-fx-automation`.
- **Stories:** US-11 ✅, US-12 ✅, US-15 ✅.

### Phase 5: Platform migration, Supabase to AWS Amplify Gen 3

- **Status:** ⚠ In progress. Run A (configuration, schema, auth and session, docs) and run B (Cloudflare R2 storage, the GitHub Actions cron workflow, the `supabase` rename) are done in the repository. Pending: the dashboard review against the Gen 3 limits, the Supabase starter pages, and everything that needs a deployment or a real R2 bucket. Nothing is deployed yet.
- **Goal:** run cupo.bo on AWS Amplify (hosting, PostgreSQL 17, Better Auth) with files in Cloudflare R2 and the same behavior as phases 1 to 4, keeping the security model (RLS, triggers, signed access to files).
- **Decisions:**
  - Fresh start: no data is migrated. Users are new (Better Auth, text ids) and the schema is one new consolidated migration in `migrations/`.
  - Hosting on Amplify Hosting with `@aws-amplifygen3/adapter-nextjs`. `vercel.json` is removed.
  - Crons are triggered from GitHub Actions because Amplify has no scheduler and `pg_cron` is not allowed.
  - Files go to one private Cloudflare R2 bucket (S3-compatible) instead of an Amplify-connected S3 bucket: R2 has free egress and a free tier. The keys are `qrs/...` and `receipts/...`. Access control stays in app code: read the owning row through RLS, then upload or presign a 10 minute URL.
- **Mapping from phases 1 to 4:**

| Phases 1 to 4 (Supabase, Vercel) | Phase 5 (Amplify) |
| --- | --- |
| `lib/supabase/{client,server,admin,proxy}.ts` | `lib/backend/{client,server,admin,proxy}.ts` |
| `supabase/migrations/*.sql` (4 files) | `migrations/20261210000000_initial_schema.sql` |
| `auth.users` (uuid), `handle_new_user` trigger | `auth."user"` (text), `ensure_profile()` RPC |
| `/auth/confirm` (OTP token hash), PKCE `/auth/callback` | Backend verification links, one-time code exchanged by the client, `/auth/callback` checks the session |
| Storage buckets `service-qrs`, `payment-receipts` with policies | One private Cloudflare R2 bucket, keys `qrs/...` and `receipts/...`, access in app code |
| `SUPABASE_SERVICE_ROLE_KEY` | SigV4 with the Amplify execution role (`amplifygen3:Connect`) |
| `vercel.json` crons | `.github/workflows/daily-cron.yml` |
| Vercel env vars | `aws amplifygen3 var set` (R2 credentials as secrets) and GitHub secrets |

- **Tasks:**

| # | Task | Status |
| --- | --- | --- |
| 1 | `amplify.jsonc`, Next.js adapter, hoisted pnpm (`.npmrc` and `nodeLinker`), `allowBuilds`, `engines.node`, remove `vercel.json` | ✅ |
| 2 | Gen 3 schema in `migrations/`, tested against PostgreSQL 17 with Gen 3 stubs and the real local backend | ✅ |
| 3 | Auth UI and flows (verification, reset, Google), `proxy.ts`, backend clients, `ensure_profile` call sites | ✅ |
| 4 | `lib/storage/` interface with key builders and a stub (replaced by task 6) | ✅ |
| 5 | Docs: planning, architecture, diagrams, git workflow | ✅ |
| 6 | Implement `lib/storage/` on Cloudflare R2: `r2.ts` (client, put, delete, sign) and `access.ts` (RLS check, then upload or presign), key layout checked by the database | ✅ Tested against MinIO |
| 6b | Create the R2 bucket and API token, set the `R2_*` secrets, test with two real accounts | ⏳ |
| 7 | GitHub Actions cron workflow (written), then a run of both crons against a deployed backend | ⚠ Workflow written, deployed run pending |
| 8 | Rename the leftover `supabase` variables (done). Dashboards and queries against the Gen 3 limits (1,000 rows, 8 s) and removal of the starter pages that mention Supabase are still open | ⚠ |
| 9 | Create the Google OAuth client, add the redirect URI and trusted origins, first deployment to `preview` and two-account test | ⏳ |
| 10 | Generate `Database` types with `aws amplifygen3 backend gen-types` | ⏳ |
| 11 | Custom SMTP for auth emails before real traffic (shared sender: about 100 emails a day) | ⏳ |
| 12 | Decide credentials encryption (risk 3) | ⏳ |

- **Branch:** `feat/amplify-gen3-migration`.
- **Stories:** US-19 ⏳, US-20 ✅, US-21 ⚠, US-22 ⚠, US-23 ⚠, US-24 ✅.

## 5. User stories

**Common Definition of Done.** Each story includes its own list. All of them share these minimums: lint and build pass, the migration is versioned if there are database changes, and the documentation is up to date.

**Platform note.** The technical notes of US-01 to US-18 describe the Supabase and Vercel implementation they were built with (for example `lib/supabase/client.ts`, `/auth/confirm`, `handle_new_user`, Supabase Storage policies, the `{group_id}/{service_id}/...` receipt paths and Vercel Cron). The behavior in the acceptance criteria still holds. The Amplify implementation of each piece is in phase 5 (US-19 to US-24) and in [`docs/architecture.md`](./docs/architecture.md).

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

**Status.** Done. Open items: two-user RLS test on the remote, generated types, and `owner_id` and `role` still reference `auth.users` and `text` (see [architecture](./docs/architecture.md#migrations)).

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

- The `get_group_by_invite(p_invite_code)` RPC returns `id`, `name`, `owner_name`, `member_count`, `archived`. `SECURITY DEFINER`, `search_path = ''`, `EXECUTE` for `anon` and `authenticated`.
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

---

## Phase 5: Platform migration, Supabase to AWS Amplify Gen 3

### US-19: The app is deployed on Amplify Hosting

**Title & Role.** Hosting. Role: owner (developer).

**Description.** As the owner, I want the app built and deployed by Amplify from Git, with a preview environment for every branch and a production environment for `main`, so that I no longer depend on Vercel.

**Acceptance Criteria.**

1. **Given** the repository is connected to the Amplify app, **When** I push to `main`, **Then** the `production` environment builds with `pnpm install --frozen-lockfile` and the adapter, applies the new migrations and serves the site.
2. **Given** I push another branch or open a pull request, **When** the build ends, **Then** `preview` serves it against the backend branch of that Git branch.
3. **Given** the build runs on a new pnpm, **When** it installs, **Then** it does not fail on ignored build scripts or on the lockfile (see risk 25).
4. **Given** a deployment, **When** the site starts, **Then** `AMPLIFY_BACKEND_URL` and `AMPLIFY_BACKEND_PUBLISHABLE_KEY` are present at build and run time.

**Technical Notes.**

- `amplify.jsonc` (`deploy.install`, `deploy.build`, `output_directory: ".amplify"`), `pnpm-workspace.yaml`, `.npmrc`, `next.config.ts` (`env`).
- Commands: `aws amplifygen3 app edit --git <url> --git-branch main`, then `aws amplifygen3 env edit --deploy-on-push disable --env preview` to avoid building every commit twice.
- Verified locally: `pnpm build` on Node 24 and the adapter output (`.amplify/deployment-manifest.json` with `default` and `middleware` compute on `NodeJs-24.x`).

**Definition of Done.**

- [x] Build configuration committed and verified locally.
- [ ] Repository connected, first deployment to `preview` and to `production`.
- [ ] Variables and secrets set per environment (section 7).
- [x] Documentation updated.

**Target Branch.** `feat/amplify-gen3-migration`.

**Status.** Configuration done, not deployed.

### US-20: The schema lives in Gen 3 migrations

**Title & Role.** Database. Role: owner (developer).

**Description.** As the owner, I want the whole schema, RLS and functions in one fresh migration for the Amplify backend, so that a new backend branch is complete after its first deployment.

**Acceptance Criteria.**

1. **Given** an empty backend branch, **When** the first deployment applies `migrations/`, **Then** all tables, enums, helpers, triggers, policies and RPCs of phases 2 to 4 exist.
2. **Given** a table or function, **When** I check the grants, **Then** only the intended roles have access (`anon` only `get_group_by_invite`, `generate_billing_records` only `service_role`).
3. **Given** the behavior tests of phases 2 to 4 (seat race, transitions, vault re-lock, catch-up billing, cancel, member removal, dashboard summary), **When** they run against the new schema, **Then** they pass.
4. **Given** a `service_role` request, **When** it updates `payment_records` (for example inside `generate_billing_records`), **Then** `enforce_payment_transition` lets it through.

**Technical Notes.**

- `migrations/20261210000000_initial_schema.sql`. User ids are `text` and reference `auth."user"(id)`, except `service_subscriptions.user_id`, which references `profiles` so PostgREST can embed the member profile. The deprecated `payments` table, `is_any_leader`, the backfills and all storage policies are gone. Object keys are checked in the database: `group_services_qr_path_layout` (`qrs/{group_id}/{id}/{file}`), `enforce_payment_transition` (`receipts/{group_id}/{record_id}/{user_id}/{file}`) and `create_group_service(p_service_id, ...)`, which takes the id so the QR can be uploaded to its final key first. The migration was edited in place for this because no backend had applied it yet.
- Tested with 219 checks against `postgres:17` with Gen 3 stubs, in two privilege modes (PUBLIC `EXECUTE` kept or revoked by default), and against the real local backend (`aws amplifygen3 local run`, `local db lint`). The scripts are not committed.
- Findings from the real backend: `auth.uid()` is not null for `service_role`, and the lint tool reports `fx_fetch_log` as `no_api_grant` (intended).

**Definition of Done.**

- [x] Migration versioned and tested.
- [x] Rule "never edit an applied migration" documented in `docs/git-workflow.md`.
- [ ] Applied to a deployed `preview` backend and checked with `aws amplifygen3 db lint --env preview`.
- [x] Documentation updated.

**Target Branch.** `feat/amplify-gen3-migration`.

**Status.** Done in the repository.

### US-21: Sign-in with Amplify auth

**Title & Role.** Authentication. Role: visitor.

**Description.** As a visitor, I want to sign up with email and password (verifying my email), reset a forgotten password, or sign in with Google, so that I can use the app without any Supabase account.

**Acceptance Criteria.**

1. **Given** I submit the sign-up form with a name, an email and two matching passwords of at least 8 characters, **When** the account is created, **Then** I see `/auth/sign-up-success` and receive a verification email in Spanish.
2. **Given** I open the verification link, **When** it finishes, **Then** I land on `/auth/login` with a "correo verificado" notice and can sign in.
3. **Given** I sign in before verifying, **When** the backend refuses, **Then** I see that I must verify my email and a new link is sent.
4. **Given** I request a reset, **When** I open the link and save a new password, **Then** my sessions end and I sign in again with the new one.
5. **Given** I sign in with Google, **When** the flow ends, **Then** I land on the `next` path (for example `/join/<code>`), and a `profiles` row exists.
6. **Given** an invalid or expired sign-in code, **When** `/auth/callback` runs, **Then** I see `/auth/error` and no session.
7. **Security case.** **Given** a `next` that points to another domain or starts with `//`, **When** the callback processes it, **Then** it is replaced by `/dashboard`.

**Technical Notes.**

- Components: `login-form`, `sign-up-form`, `forgot-password-form`, `update-password-form`, `logout-button`, `auth-button`, `BackendAuthBootstrap`, routes under `app/auth/*`. Error text comes from `authErrorMessage()`.
- `amplify.jsonc` `backend.auth`: `requireEmailVerification`, Google provider, `trustedOrigins` (localhost only outside production).
- Verified against the local backend: sign-up, verification redirect, sign-in, JWT claims, password reset, `ensure_profile`, and the proxy and server pages with a real session.
- Not verified in a browser: the forms, the Google redirect and the root-page code exchange.

**Definition of Done.**

- [x] Flows implemented and exercised over HTTP against the local backend.
- [ ] Manual test in a browser on `preview`, including Google and `/join/<code>`.
- [ ] Google OAuth client created, redirect URI `<backend URL>/auth/callback/google` registered.
- [ ] Custom SMTP configured.
- [x] Documentation updated.

**Target Branch.** `feat/amplify-gen3-migration`.

**Status.** Implemented, pending a browser test on a deployment.

### US-22: QR codes and receipts live in Cloudflare R2

**Title & Role.** Storage. Role: Leader and Member.

**Description.** As a Leader or Member, I want to upload and see QR codes and receipts as before, stored in one private Cloudflare R2 bucket, so that files stay private and are only visible to the right people.

**Acceptance Criteria.**

1. **Given** I am the Leader of a group, **When** I create or edit a service with a QR, **Then** the file is stored at `qrs/{group_id}/{service_id}/{uuid}.{ext}` and the key is saved in `group_services.qr_image_path`.
2. **Given** I am a subscribed Member (not the Leader), **When** I upload a receipt for a `PENDING` or `REJECTED` payment, **Then** the file is stored at `receipts/{group_id}/{record_id}/{user_id}/{uuid}.{ext}` and the record moves to `UNDER_REVIEW`.
3. **Given** a user who cannot read the owning row through RLS, **When** they ask for a file, **Then** no URL is created.
4. **Given** the database update fails after an upload, **When** the action ends, **Then** the new object is deleted.
5. **Security case.** **Given** a Member, **When** they try to delete a receipt, **Then** nothing is deleted. Only the server removes (a) the object it just uploaded when the update failed and (b) the previous receipt after a successful resubmit. A receipt that a record in `UNDER_REVIEW` or `APPROVED` references is never deleted.
6. **Given** a signed URL, **When** 10 minutes pass, **Then** R2 refuses it.
7. **Given** storage is not configured or R2 is down, **When** a page loads, **Then** it renders without QR and receipt images and uploads show an error.

**Technical Notes.**

- `lib/storage/r2.ts` (`server-only`): lazy S3 client, endpoint `https://{R2_ACCOUNT_ID}.r2.cloudflarestorage.com`, region `auto`, `requestChecksumCalculation` and `responseChecksumValidation` set to `WHEN_REQUIRED`, `R2_ENDPOINT` (with path-style) only for local MinIO. `lib/storage/access.ts`: `authorizeQrUpload`, `authorizeReceiptUpload` (read the row as the user, return a grant), `uploadQr`, `uploadReceipt`, `discardQr`, `discardFailedReceipt`, `discardSupersededReceipt`, and the batched `signQrUrls` and `signReceiptUrls` (a key is signed only when a row the caller can read holds exactly that key).
- Uploads are server-side `PutObject` after `checkImageFile` (5 MB, magic bytes). `ContentType` comes from the detected type. The download link uses `ResponseContentDisposition: attachment; filename="qr-<service>.<ext>"`.
- Tested against MinIO with real users on the local Amplify backend: leader upload, member QR read, outsider denied, member upload and leader read, another member denied, upload denied when `UNDER_REVIEW` or `APPROVED`, resubmit after `REJECTED` deletes the old object only after success, URL expiry, `ContentType` from the bytes, and pages without storage configuration.
- Known gap: when a QR exists but cannot be signed, the member card says "El líder aún no cargó un QR de pago" (the leader card says "QR no disponible por el momento").

**Definition of Done.**

- [x] `lib/storage/` implemented, stub removed, `BUCKET_*` removed.
- [x] Access tested with two accounts plus an outsider against MinIO.
- [ ] Real R2 bucket and API token created, `R2_*` secrets set, one upload and one signed read checked on `preview`.
- [x] Documentation updated.

**Target Branch.** `feat/amplify-gen3-migration`.

**Status.** Implemented. Pending a test with a real R2 bucket.

### US-23: Crons run from GitHub Actions

**Title & Role.** Automation. Role: System.

**Description.** As the System, I want the daily exchange rate and billing routes called on schedule without Vercel Cron, so that charges keep being generated.

**Acceptance Criteria.**

1. **Given** the workflow `daily-cron.yml`, **When** 04:30 UTC (00:30 in La Paz) arrives, **Then** it calls `/api/cron/exchange-rate` and then `/api/cron/billing-cycle` with `Authorization: Bearer ${{ secrets.CRON_SECRET }}`.
2. **Given** I need a run now, **When** I start the workflow with `workflow_dispatch`, **Then** both routes run.
3. **Given** a route answers `502` or `503`, **When** `curl --fail-with-body` sees it, **Then** the step fails and the run is marked failed.
4. **Given** the exchange-rate step failed, **When** the workflow continues, **Then** the billing step still runs (billing fetches or reuses a rate itself and refuses only on the hard fallback).
5. **Given** GitHub starts a run late or skips it, **When** the next run happens, **Then** billing catches up (US-15).
6. **Given** the repository had no activity for 60 days, **When** GitHub disables the schedule, **Then** I re-enable it (risk 22).

**Technical Notes.**

- `.github/workflows/daily-cron.yml`: one job with `concurrency: daily-cron`, `timeout-minutes: 10` and `permissions: {}`; each `curl` uses `--retry 3 --retry-delay 30 --max-time 60`. It needs the repository secret `CRON_SECRET` and the repository variable `APP_URL`. The workflow file was validated with `@action-validator/cli`; it has not run on GitHub.
- The routes, `lib/cron.ts`, the SigV4 admin client and the proxy exemption are done. Against the local backend both routes answered 401 without the secret, `exchange-rate` returned the provider rate and `billing-cycle` ran twice with the second run creating nothing; a run for a future date created records once.
- The admin client needs AWS credentials: the local backend accepts any credentials, a deployed one needs `amplifygen3:Connect` on the execution role (the default scoped mode grants it).

**Definition of Done.**

- [x] Routes and admin client implemented.
- [x] Workflow added and validated.
- [ ] Secret and variable set, workflow started with `workflow_dispatch`.
- [ ] Both crons run once on a deployment.

**Target Branch.** `feat/amplify-gen3-migration`.

**Status.** Workflow written. Pending a run on GitHub against a deployment.

### US-24: Git branches map to Amplify environments

**Title & Role.** Workflow. Role: developer.

**Description.** As a developer, I want clear rules for branches, migrations and deployments on Amplify, so that nobody breaks `production` with a schema change.

**Acceptance Criteria.**

1. **Given** the branch table in `docs/git-workflow.md`, **When** I push a branch, **Then** I know which environment and backend branch it uses.
2. **Given** an applied migration, **When** I need a change, **Then** the rules say to add a new file and never edit the old one (`checksum_mismatch`).
3. **Given** a database change, **When** I commit it, **Then** it is a `db:` commit that touches `migrations/` only.

**Definition of Done.**

- [x] `docs/git-workflow.md` updated.

**Target Branch.** `feat/amplify-gen3-migration`.

**Status.** Done.

## 6. Risks and open decisions

| # | Topic | Description | Proposed action |
| --- | --- | --- | --- |
| 1 | Drift between the remote schema and the repository | **Closed by phase 5.** The Supabase project is abandoned and the Amplify backend starts from one fresh migration, so there is no remote drift to reconcile. | Keep every schema change in `migrations/` and never edit an applied file (checksum). |
| 2 | Exchange rate provider | The Cucu BCB endpoint (`https://apibcb.cucu.bo/api/v1/tc/oficial`) is a third-party API with no agreed SLA or terms. The call has a 5 s timeout and the claim limits it to one call per day. | Keep the fallback order (stored rate, then `FX_FALLBACK_RATE`). Watch the `502` runs of the cron. Replace the provider inside `fetchOfficialRate()` if needed. |
| 3 | Plain-text credentials | `service_credentials.account_password` is not encrypted, and the plain values reach the member's page when RLS unlocks them. A principal with `amplifygen3:Connect` (the Amplify role) reads them too. | Evaluate application-level encryption (for example AWS KMS envelope encryption, decrypting only after RLS returned the row). Meanwhile, strict RLS and no logging of credentials. |
| 4 | `billing_day` limited to 1..28 | Avoids short months, but a Leader who bills on the 30th or 31st cannot use it. | Accepted for the MVP. Review with real users. |
| 5 | Time zone | The server runs in UTC and the business operates in `America/La_Paz` (UTC-4, no daylight saving time). | Mitigated: `la_paz_today()` in SQL and `getLaPazDate()` in TypeScript, and the UI formats dates in La Paz. Keep testing day boundaries. |
| 6 | Cron precision | **Replaced by risk 22.** Vercel Cron on Hobby is gone. The handlers are still idempotent and billing catches up on missed days. | See risk 22. |
| 7 | `proxy.ts` and `/api/cron/*` | The matcher covers `/api/cron/*`, and the GitHub Actions call has no session. | Mitigated: `updateSession()` returns early for `/api/cron/` and the handlers check `CRON_SECRET`. Verify on the first deployment. |
| 8 | Integration branch `dev` vs `develop` | `dev` existed (local and remote) with the most recent work. The project convention is `develop`, which was created from `dev`. | Owner's decision: retire `dev` once the remote is confirmed. See [git-workflow](./docs/git-workflow.md). |
| 9 | CLI local files in git | **Closed by phase 5.** `supabase/` (including `.temp/`) was removed. `amplify.local.json` and `.secrets/` are git-ignored. | Do not commit `.secrets/` or `amplify.local.json`. |
| 10 | Invite link security | Anyone with the `invite_code` can join. The code has 48 bits of randomness and cannot be regenerated. | Option to regenerate the code. Evaluate Leader approval. |
| 11 | No automated tests in the repository | The SQL was tested with scripts against a throwaway PostgreSQL that are not committed, and the UI was verified by type check, lint and build only. | Commit the SQL tests (`pgTAP` or the scripts) and add end-to-end tests with two accounts. |
| 12 | Rate locked at creation | The BOB amount of a charge is fixed when the charge is created. If the rate moves during the period, the Member still pays the frozen amount, and a price change only affects future charges. | Intended. Show the applied rate next to every amount (done) and explain it to Leaders. |
| 13 | The 6.96 fallback is far from the real rate | `FX_FALLBACK_RATE` defaults to 6.96, the old fixed rate. The current official flexible rate is about 12 (the provider sample shows 11.97). Without a stored rate, `handle_new_subscription` also uses 6.96, so a charge could be created for about half of its real value. The billing cron refuses to run on the hard-coded fallback, but a subscription trigger does not. | Seed `exchange_rates` before launch, set `FX_FALLBACK_RATE` to a realistic value and consider refusing new subscriptions while no rate is stored. |
| 14 | Re-subscribing in the same period creates a new `PENDING` | Leaving cancels the subscription and joining again inserts a new row with its own charge for the same period, even if the earlier one was `APPROVED`. The approved money still counts as collected and the new charge as expected. | Decide whether to reuse the earlier approval, or block re-joining until the next period. |
| 15 | A `billing_day` change shifts the period | `has_approved_payment` and the dashboards compare against the current period start. If the Leader changes the day, an `APPROVED` record of the old start stops unlocking the vault and a new record is created at the next billing run. | Warn in the edit form (done). Consider blocking the change while payments are approved. |
| 16 | US-03 profile and WhatsApp phone UI pending | `profiles.whatsapp_phone` exists but nothing lets a user set it, so reminder links open the contact picker. | Build the profile screen and `updateProfileAction` (US-03). |
| 17 | The first migration breaks a fresh `db reset` | **Closed by phase 5.** The Supabase migrations are gone. The new single migration was applied to an empty database (PostgreSQL 17 and the local Amplify backend). | None. |
| 18 | A Leader cannot subscribe to their own service from the UI | The database lets a Leader subscribe and approve their own payment, but the group page of a Leader has no catalog. | Decide whether Leaders should be able to join their own services. |
| 19 | Amplify Gen 3 is new | Gen 3 was released on 2026-11-30. The CLI, the SDKs (`@aws-amplifygen3/*` 1.0.0) and the docs are young, and behavior can change. We already hit two undocumented details: `auth.uid()` is not null for `service_role`, and pnpm 11+ ignores `.npmrc`. | Pin exact SDK versions (done), test every upgrade on `preview` first, read the document history before upgrading. |
| 20 | Short tokens and cookie sessions | The JWT lasts 15 minutes (the session 7 days), and with a deployed backend the session cookie is written by script and is not HTTP-only. A long server action that runs after the JWT expires gets `401`. | Keep requests short. The server fetches the JWT per request. Keep XSS surface small. |
| 21 | Data API limits | A read returns at most 1,000 rows, `authenticated` statements time out at 8 s (`anon` 3 s), server functions have 60 s and the proxy 10 s. The history query and the dashboards can hit them as groups grow. | Page with `.range()`, index the policy columns, move heavy reads to RPCs. Review in Run B. |
| 22 | Cron reliability | Amplify has no scheduler. GitHub scheduled workflows can start late or be skipped, and GitHub disables them after 60 days without repository activity. In the worst case the retries of both steps add up to more than the 10 minute job timeout. | Handlers are idempotent and billing catches up. Failed `curl --fail-with-body` runs are visible in Actions. Keep activity or re-enable the schedule. Evaluate EventBridge Scheduler plus Lambda if reliability matters more. |
| 23 | No per-user access control in R2 | R2 has no per-user ACL or row-level policy, and the server's API token can read and write every object. A missing RLS read before an upload or a signature would expose or overwrite files, and the bucket cannot enforce size or type. | Access lives in app code: only `lib/storage/access.ts` reaches `lib/storage/r2.ts`, every operation reads the owning row as the user first, keys are built from verified ids, and the database checks the key layout. Test with two accounts plus an outsider, keep the magic-byte check. |
| 24 | Users and data per backend branch | Every backend branch has its own users and database. A user created in `preview` does not exist in `production`, and a new feature branch starts empty. | Document it for testers. Use `aws amplifygen3 backend seed` or test users for previews. Delete stale branches with `aws amplifygen3 branch delete`. |
| 25 | Build and install policies | The Amplify build installs the latest pnpm. pnpm 12 rejects lockfile entries published less than 24 hours ago (`ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`). The lockfile committed on 2026-12-10 has `@aws-sdk/*` entries published at about 19:40 UTC on 2026-12-09, so a frozen install fails until about 2026-12-10 20:00 UTC. For the same reason `pnpm add` of the S3 packages was refused until those 14 entries were excluded by exact version on the command line (the committed config was not changed). `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` are 3.1187.0, the newest releases older than 24 hours. pnpm 11+ also needs `nodeLinker` and `allowBuilds` in `pnpm-workspace.yaml` (done). | Do not deploy before that time, or re-lock after the packages are older. Do not relax `minimumReleaseAge` permanently. Pin the pnpm version with `packageManager` if builds become flaky. |
| 26 | Destructive SQL deploys without a prompt | A migration with `drop table`, `drop column`, `truncate` or a type change runs in `production` without confirmation. | Test on `preview`, `aws amplifygen3 db dump` first, review every `db:` commit. |
| 27 | Rollback does not roll back the database | `aws amplifygen3 rollback` (or a failed build) leaves the migrations applied. | Keep each migration compatible with the previous code (add before use, drop after). Restore from backups only as a last resort (new backend branch). |
| 28 | Free-plan pause and cold starts | A backend unused for 7 days is paused on the free plan and a request does not wake it. After 5 idle minutes the backend sleeps and the first request is slower. | `aws amplifygen3 backend resume`. Consider a paid plan before launch. |
| 29 | Auth email sender | The shared sender sends about 100 auth emails per day per AWS account and Region, and drops reserved test domains. Verification and reset emails depend on it. | Configure custom SMTP (`platform.customEmail.smtp`) before real users. |
| 30 | Anyone can sign up | Email sign-up is open, so `authenticated` only means "has an account". | Policies check membership and ownership, never only the role (done). Use `disableSignUp` if the app becomes invite-only. |
| 31 | Over-broad `amplifygen3:Connect` | Any principal with this permission on a branch is `service_role` there and bypasses RLS. | Give it only to the environment's execution role, one role per environment, review IAM. |
| 32 | Supabase starter pages | **Variables renamed** (`db`). The starter home page, `/protected`, the hero, the tutorial components and the page metadata still mention Supabase. | Remove or replace them. |
| 33 | R2 is a second provider and a second credential set | Files now depend on Cloudflare in addition to AWS. The R2 API token (access key id and secret) is a long-lived credential with read and write access to the whole bucket, set as Amplify secrets and not tied to the Amplify role. | Scope the token to the one bucket with Object Read & Write only. Keep it in `aws amplifygen3 var set --secret` and rotate it. Use separate buckets and tokens for `preview` and `production`. Include both providers in incident and billing reviews. |
| 34 | Signed URLs are bearer links | A presigned GET URL works for anyone who holds it until it expires (10 minutes here). It can leak through page source, screenshots, browser history or a shared link. A member who saved a URL keeps access for those minutes even after being removed. | Short expiry (R2 allows 1 second to 7 days), URLs created per request and never logged, `Cache-Control: private` on objects. Do not lengthen the expiry. A page left open longer than 10 minutes needs a refresh (the group page refreshes on focus). |
| 35 | R2 free tier limits | The free tier is 10 GB-month of storage, 1 million Class A operations (writes such as `PutObject`) and 10 million Class B operations (reads such as image `GET`s) a month, with free egress. Receipts accumulate: only superseded or failed uploads are deleted. | Images are limited to 5 MB. Watch the Cloudflare dashboard. A cleanup policy for old groups is still to be designed. Past the free tier, usage is billed at the prices on the R2 pricing page. |
| 36 | The bucket must stay private | Enabling public access (the `r2.dev` URL or a custom public domain) would make every QR and receipt readable by anyone who has a key, and `r2.dev` is rate-limited and meant for testing. | Keep public access off, check the bucket settings before each launch, and give the API token no admin rights. No CORS rules are needed because the browser only loads images and downloads through signed URLs. |

## 7. Environment variables

Names only. Values go in `.env.local` (not committed), in Amplify (`aws amplifygen3 var set`) and in GitHub. Every variable has a comment in `.env.example`. A variable set with `var set` applies from the next deployment of that environment.

| Variable | Purpose | Exposure | Where it is set | In `.env.example` |
| --- | --- | --- | --- | --- |
| `AMPLIFY_BACKEND_URL` | URL of the backend branch (no path). Inlined into the browser bundle by `next.config.ts`. | Public | Set by Amplify on every deployment. Locally: `aws amplifygen3 backend info` or `local run`. Do not set it with `var set`. | Yes |
| `AMPLIFY_BACKEND_PUBLISHABLE_KEY` | Publishable key of the branch (role `anon`, or `authenticated` with a user token). Subject to RLS. | Public | Set by Amplify on every deployment. Same notes as the URL. | Yes |
| `NEXT_PUBLIC_SITE_URL` | Absolute URL of the deployed site, no trailing slash. Used in WhatsApp reminder links and as `metadataBase`. Falls back to the request host. | Public (build time) | `aws amplifygen3 var set NEXT_PUBLIC_SITE_URL <url> --env <env>` | Yes |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret, read by the backend through `${env:GOOGLE_CLIENT_SECRET}` in `amplify.jsonc`. | Backend only | `printf %s "$VALUE" \| aws amplifygen3 var set GOOGLE_CLIENT_SECRET --secret --scope BACKEND --env <env>`. Locally: `.secrets/client_secrets.env`. | Yes |
| `R2_ACCOUNT_ID` | Cloudflare account id. Builds the endpoint `https://<id>.r2.cloudflarestorage.com`. | Server only | `aws amplifygen3 var set R2_ACCOUNT_ID <id> --env <env>` | Yes |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | R2 API token (Object Read & Write, limited to the bucket). | Server only, secret | `printf %s "$VALUE" \| aws amplifygen3 var set R2_SECRET_ACCESS_KEY --secret --env <env>` (same for the key id). Default scope, so the app's runtime receives them. | Yes |
| `R2_BUCKET_NAME` | Name of the private bucket. | Server only | `aws amplifygen3 var set R2_BUCKET_NAME <bucket> --env <env>` | Yes |
| `R2_ENDPOINT` | Optional full endpoint that replaces the R2 one, with path-style addressing. Only for a local S3-compatible server such as MinIO. | Server only | `.env.local` only. Do not set it in `preview` or `production`. | Yes (commented) |
| `CRON_SECRET` | Secret that authenticates the GitHub Actions calls to `/api/cron/*`. | Server only | Amplify secret (`var set CRON_SECRET --secret`) and the GitHub repository secret `CRON_SECRET`, same value. | Yes |
| `FX_API_URL` | URL of the USD to BOB provider. Optional, default `https://apibcb.cucu.bo/api/v1/tc/oficial`. | Server only | `aws amplifygen3 var set FX_API_URL <url> --env <env>` | Yes |
| `FX_FALLBACK_RATE` | Last-resort rate when the provider fails and no rate is stored. Optional, default 6.96 (see risk 13). | Server only | `aws amplifygen3 var set FX_FALLBACK_RATE <rate> --env <env>` | Yes |
| `AWS_REGION` | Region used to sign the admin client's requests. | Server only | Set by the Amplify runtime (a reserved name). Only set it yourself in `.env.local` for local runs with AWS credentials. | Yes |

The Google client ID is not a variable: it is a plain value in `amplify.jsonc` (`REPLACE_WITH_GOOGLE_CLIENT_ID...` until the OAuth client exists). The GitHub Actions workflow also needs the site URL as the repository variable `APP_URL` and `CRON_SECRET` as a repository secret.
