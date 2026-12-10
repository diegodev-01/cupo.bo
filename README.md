# cupo.bo

Split shared subscriptions (streaming, AI, storage) in Bolivia. A group **leader** publishes a service with its price per seat in USD and a bank QR. **Members** subscribe, pay from their bank app and upload the receipt. The leader approves or rejects it, and an approved member sees the account credentials. The app records, validates and unlocks; it never holds money. The UI is in Spanish.

- Product plan, roadmap and user stories: [`planning.md`](./planning.md)
- Technical design (schema, RLS, storage, crons, diagrams): [`docs/architecture.md`](./docs/architecture.md)
- Branches and commits: [`docs/git-workflow.md`](./docs/git-workflow.md)

## Stack

| Area | Technology |
| --- | --- |
| App | Next.js 16.5 (App Router, Cache Components), React 19, Tailwind CSS, shadcn/ui, pnpm |
| Hosting, database, auth | AWS Amplify Gen 3: PostgreSQL 17 with RLS behind a PostgREST-compatible data API, Better Auth (email and password, Google) |
| Files (QR codes, receipts) | Cloudflare R2 (S3-compatible), private bucket, server-side access only |
| Daily jobs | GitHub Actions calling `/api/cron/*` |

The schema, RLS policies, triggers and RPCs live in one migration, [`migrations/20261210000000_initial_schema.sql`](./migrations/20261210000000_initial_schema.sql).

## How files are protected

R2 has no per-user permissions, so access is decided in the app (`lib/storage/access.ts`) and the bucket stays private (no public `r2.dev` access, no custom public domain).

- The server reads the owning database row through the signed-in user's RLS client before it uploads, signs or deletes anything.
- Uploads go through a Server Action (`PutObject`) after a size and magic-byte check. The browser never receives R2 credentials or an upload URL.
- Reads use presigned GET URLs that last 10 minutes, created only for keys that match a row the user can read.
- Keys: `qrs/<groupId>/<serviceId>/<uuid>.<ext>` and `receipts/<groupId>/<paymentRecordId>/<userId>/<uuid>.<ext>`. The database checks both layouts.

## Run locally

Requirements: Node 24 (22 or later works), pnpm, Docker, the AWS CLI with the `amplifygen3` commands.

1. Install dependencies: `pnpm install`.
2. Copy `.env.example` to `.env.local` and fill it in (each variable says where its value comes from).
3. Start the local backend (PostgreSQL, auth, a mail catcher) and the dev server: `aws amplifygen3 local run`. It applies `migrations/` and passes `AMPLIFY_BACKEND_URL` and `AMPLIFY_BACKEND_PUBLISHABLE_KEY` to the dev server. Stop it with `aws amplifygen3 local stop`. Sign-up emails arrive in the local mail catcher (Mailpit).
4. Storage: use a real R2 bucket, or point `R2_ENDPOINT` at any local S3-compatible server such as MinIO (it switches the client to path-style addressing). Without storage the app still works, but QR codes and receipt images are not shown and uploads fail with an error message.

Other commands:

```bash
pnpm dev     # Next.js dev server only (needs the backend variables)
pnpm build   # production build
pnpm lint    # ESLint
```

## Configuration

All variables are listed in [`.env.example`](./.env.example). In Amplify, plain values and secrets are set with `aws amplifygen3 var set` (add `--secret` for secrets) and take effect on the next deployment.

| Variable | Purpose |
| --- | --- |
| `AMPLIFY_BACKEND_URL`, `AMPLIFY_BACKEND_PUBLISHABLE_KEY` | Backend location and public key. Set by Amplify. |
| `NEXT_PUBLIC_SITE_URL` | Public URL of the site, used in WhatsApp reminder links. |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME` | Cloudflare R2 access. Server-only secrets. |
| `R2_ENDPOINT` | Optional. Overrides the R2 endpoint (local S3 server). |
| `CRON_SECRET` | Shared secret of `/api/cron/*`. Also a GitHub Actions secret. |
| `FX_API_URL`, `FX_FALLBACK_RATE` | Optional exchange-rate provider and last-resort rate. |

### R2 bucket

1. Create a bucket and keep public access disabled.
2. Create an R2 API token with Object Read & Write limited to that bucket.
3. Set the four `R2_*` variables as server-side secrets. No CORS rules are needed: the browser only loads images and downloads through signed URLs.

### Daily jobs

[`.github/workflows/daily-cron.yml`](./.github/workflows/daily-cron.yml) runs at 04:30 UTC (00:30 in La Paz): it calls `/api/cron/exchange-rate`, then `/api/cron/billing-cycle`. Set the repository secret `CRON_SECRET` (same value as in the app) and the repository variable `APP_URL`. GitHub can delay scheduled runs and disables them after 60 days without repository activity. Billing catches up on missed days, so a late run is recovered by the next one.

## Deployment

`main` deploys to the Amplify `production` environment and every other branch to `preview`. The build uses the Next.js adapter (`npx @aws-amplifygen3/adapter-nextjs`, see `amplify.jsonc`). A migration file must never be edited after a deployment has applied it: add a new file instead.
