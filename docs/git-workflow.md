# Git Workflow

Branch, commit and pull request conventions for cupo.bo. The roadmap is in [`planning.md`](../planning.md) and the architecture is in [`architecture.md`](./architecture.md).

## 1. Branch model

| Branch | Purpose | Created from | Merged into |
| --- | --- | --- | --- |
| `main` | Production only. Every commit is deployable. | n/a | Receives merges by PR from `develop` or from `hotfix/*`. |
| `develop` | Integration. Finished features are collected here. | `main` (or `dev`, see note) | `main` by PR. |
| `feat/phase-<N>-<slug>` | One feature of a roadmap phase. | `develop` | `develop` by PR. |
| `fix/<slug>` | Fix for a non-urgent bug. | `develop` | `develop` by PR. |
| `docs/<slug>` | Documentation-only changes. | `develop` | `develop` by PR. |
| `hotfix/<slug>` | Urgent production fix. | `main` | `main` by PR, then `develop`. |

Example names: `feat/phase-1-schema-migrations`, `feat/phase-3-receipt-upload`, `fix/join-duplicate-member`, `docs/initial-planning`, `hotfix/cron-secret-check`.

> **Note on `dev` and `develop`.** The repository had a historical `dev` branch (local and on `origin`) with the most recent work. The integration branch in this convention is `develop`, and it was created from the tip of `dev` (at that moment `main`, `dev` and `develop` pointed to the same commit). We recommend retiring `dev` once the state of the remote is confirmed, but that decision belongs to the repository owner. In the meantime, `dev` is neither deleted nor renamed, and new work starts from `develop`.

### Example history

```mermaid
gitGraph
    commit id: "initial release"
    branch develop
    checkout develop
    commit id: "docs(planning)"
    branch feat/phase-1-schema-migrations
    checkout feat/phase-1-schema-migrations
    commit id: "db(profiles): add profiles table and trigger"
    commit id: "feat(auth): add admin client"
    checkout develop
    merge feat/phase-1-schema-migrations
    branch feat/phase-2-groups-and-services
    checkout feat/phase-2-groups-and-services
    commit id: "db(groups): add groups tables"
    commit id: "feat(groups): add server actions"
    checkout develop
    merge feat/phase-2-groups-and-services
    checkout main
    merge develop tag: "v0.1.0"
    branch hotfix/cron-secret-check
    checkout hotfix/cron-secret-check
    commit id: "fix(cron): reject empty secret"
    checkout main
    merge hotfix/cron-secret-check tag: "v0.1.1"
    checkout develop
    merge hotfix/cron-secret-check
```

## 2. Branch lifecycle

1. **Create the branch** from the right base: `git switch -c feat/phase-2-groups-and-services develop`.
2. **Make atomic commits** following [Conventional Commits](#3-conventional-commits).
3. **Update from `develop`** before the PR. On a local branch that nobody else uses and that has not been published, you can run `git rebase develop`. On a branch that is already published, run `git merge develop` so shared history is not rewritten.
4. **Open the PR** against `develop` with this checklist:
   - [ ] `lint` passes.
   - [ ] `build` passes.
   - [ ] RLS tested with 2 users (if the database or Storage changes).
   - [ ] Migration added in `migrations/` as a new file, never an edit of an applied one (if the schema changes). See [section 7](#7-amplify-environments-and-migrations).
   - [ ] `aws amplifygen3 local run` applies the migration and `aws amplifygen3 local db lint` reports no errors (if the schema changes).
   - [ ] Types regenerated with `aws amplifygen3 backend gen-types` (if the schema changes).
   - [ ] Documentation updated (`planning.md`, `docs/`).
   - [ ] No `.env*` files or secrets in the diff.
5. **Merge the PR.** A **merge commit** is recommended to keep the branch's atomic commits. A squash is only suitable for small branches or branches with a messy history.
6. **Delete the branch** once merged, both on the remote and locally.

PRs from `develop` to `main` use a merge commit and carry a version tag (`vX.Y.Z`).

## 3. Conventional Commits

Formato:

```text
<type>(<scope>): <summary>
```

Summary rules: in English, in the imperative mood ("add", not "added"), with no trailing period and **72 characters or fewer** in total. The body is optional. It is separated by a blank line and explains the why.

### Types

| Type | Use |
| --- | --- |
| `feat` | New user-facing feature. |
| `fix` | Bug fix. |
| `docs` | Documentation only. |
| `chore` | Maintenance that does not change behavior (dependencies, generated types, configuration). |
| `refactor` | Code change that does not change behavior. |
| `db` | **Project-specific type.** Migrations in `migrations/`: tables, RLS, grants, functions and triggers. A `db` commit contains only files of `migrations/`. It is not part of the Conventional Commits standard. |
| `test` | Tests. |
| `style` | Formatting with no logic change. |
| `perf` | Performance improvement. |
| `ci` | Pipelines and automation (GitHub Actions, Amplify build settings). |

### Suggested scopes

`auth`, `groups`, `services`, `subscriptions`, `payments`, `vault`, `fx`, `billing`, `ui`, `storage`, `cron`, `amplify`. `planning`, `architecture`, `git` and `types` are also accepted for documentation and generated types.

### Examples

```text
feat(auth): add google oauth sign-in
fix(groups): avoid duplicate member on repeated join
db(payments): add enforce_payment_transition trigger
chore(types): regenerate backend types
docs(planning): mark US-04 to US-06 as done
db(amplify): add whatsapp_phone to profiles
```

## 4. Atomicity rules

- **One logical change per commit.** If the message needs "and" to describe it, it is probably two commits.
- **A migration is never mixed with UI.** Database changes go in `db(...)` commits separate from `feat(...)` commits, and a `db(...)` commit touches `migrations/` and nothing else.
- **An applied migration is never edited.** Add a new file (see [section 7](#7-amplify-environments-and-migrations)).
- **Every commit builds.** A broken intermediate commit makes `git bisect` and reverts harder.
- **`.env*` is never committed.** Only `.env.example`, with names and sample values.
- **Generated types go in their own commit:** `chore(types): regenerate backend types`, after the migration that causes them.
- **Do not stage files with `git add .` or `git add -A`.** Stage them by path or with `git add -p` so unrelated files are not swept in.
- **Published history is never rewritten.** No `push --force` on `main`, `develop` or shared branches.

## 5. Example: a feature with a schema change

Suggested commit sequence for a branch such as `feat/phase-2-groups-and-services` (written for Amplify: one migration file per logical change, each its own `db` commit):

1. `db(groups): add groups and group_members tables with leader trigger`
2. `db(groups): add get_group_by_invite rpc and rls helpers`
3. `db(services): add group_services and service_credentials with rls`
4. `chore(types): regenerate backend types`
5. `feat(groups): implement createGroup and joinGroup server actions`
6. `feat(services): implement createService action with qr upload`
7. `feat(ui): add group invite page and service creation form`
8. `docs(planning): mark US-04 to US-06 as done`

Commits 1 to 3 are SQL (each a new file in `migrations/`), 4 is types, 5 to 7 are application code and 8 is documentation. This separation lets each layer be reviewed and reverted on its own. The first deployment of a Git branch to `preview` applies these files to its own, empty backend branch.

## 6. Examples for later phases

**Phase 3** (for example `feat/phase-3-receipt-upload`):

```text
db(payments): add payment_records table and payment_status enum
db(payments): add enforce_payment_transition trigger
chore(types): regenerate backend types
feat(payments): implement uploadReceiptAction with file validation
feat(storage): presign receipt downloads after an rls read
feat(ui): add receipt upload form and payment status badge
docs(planning): mark US-08 as done
```

**Phase 4** (for example `feat/phase-4-exchange-rate-cron`):

```text
feat(cron): add exchange-rate route handler with bearer auth
feat(fx): add fetchUsdBobRate with response validation
ci(cron): add github actions workflow for the daily crons
fix(auth): exclude /api/cron from proxy matcher
docs(architecture): document fx provider endpoint
```

## 7. Amplify environments and migrations

cupo.bo runs on AWS Amplify Gen 3. A deployment applies the new files of `migrations/` first, then builds and deploys the site. Reference: [Environments](https://docs.aws.amazon.com/amplify/latest/userguide/multi-environments.html), [Tables and migrations](https://docs.aws.amazon.com/amplify/latest/userguide/backend-data.html).

### 7.1 Git branches, environments and backend branches

The Amplify app is connected to the GitHub repository with `aws amplifygen3 app edit --git <url> --git-branch main`. `production` then deploys `main` and `preview` deploys every other branch. Every Git branch that deploys gets its own **backend branch**: a separate database, auth users, publishable key and URL. Nothing is copied between backend branches.

| Git branch | Amplify environment | Backend branch | Notes |
| --- | --- | --- | --- |
| `main` | `production` | `production` | Real users and data. Deployed on every merge from `develop` or `hotfix/*`. |
| `develop` | `preview` | `develop` | Integration data. Users and rows are test data, not shared with `production`. |
| `feat/*`, `fix/*`, `docs/*` | `preview` | One per Git branch, named after it | Starts empty: migrations applied, no rows, no users. Pull requests use the backend branch of their source Git branch. |
| `hotfix/*` | `preview` | One per Git branch | Test here, then merge to `main`. |
| none (`aws amplifygen3 deploy` from a computer) | the one you name, `preview` by default | `source-upload`, shared by every CLI deployment to that environment | Use a custom environment per developer if two people deploy from computers. |

Rules:

- A user created in one environment cannot sign in to another. Create test users in each backend branch (`aws amplifygen3 backend user create --env preview --email ... --email-verified`).
- Closing a pull request or deleting a Git branch does **not** delete its backend branch. Delete stale ones with `aws amplifygen3 branch delete --name <branch> --env preview` (permanent).
- `preview` builds each commit twice when push and pull request deployments are both on. Turn push deploys off once pull request previews work: `aws amplifygen3 env edit --deploy-on-push disable --env preview`.
- Secrets and variables are per environment. A new environment needs its own `GOOGLE_CLIENT_SECRET`, `CRON_SECRET` and the rest of [`planning.md` section 7](../planning.md#7-environment-variables).
- The app allows `http://localhost:3000` as a trusted origin only outside `production` (`amplify.jsonc`).

### 7.2 Migration rules

1. **Naming.** `<14-digit UTC timestamp>_<description>.sql`, created with `aws amplifygen3 local migration create --description "add profile screen columns"`. The command creates the file with a comment only. Write the SQL **before** you deploy: a comment-only file counts as applied, and adding SQL to it later fails with a checksum mismatch.
2. **Never edit an applied migration.** The backend stores each file's checksum. An edit fails the next deployment with `migration '<id>' already applied with a different checksum` (`checksum_mismatch`). Undo the edit and add a **new** migration. This applies the moment a file reached any backend branch, including `preview`.
3. **Order.** A new file must sort after every file that an environment has applied, otherwise the deployment fails with `out of order`. When two branches add migrations, the one merged second may have an earlier timestamp. Rename the **unapplied** file to a later timestamp before it reaches a shared branch. Never rename or delete an applied file.
4. **One transaction per file, no `COMMIT`.** A failed file is rolled back and the deployment stops. The files before it stay applied and the site keeps serving the previous deployment.
5. **A table, its grants and its RLS go in the same file.** Nothing is granted by default. Use `(select auth.uid())` in policies, `text` user ids, `set search_path = ''` on `SECURITY DEFINER` functions and explicit `grant execute`. A migration cannot create objects in `auth`, cannot create reserved schemas (`amplify`, `auth`, `extensions`, `storage`, `realtime`) and cannot add triggers on `auth."user"`.
6. **A `db(...)` commit touches `migrations/` only.** Application code that needs the change goes in a later `feat(...)` commit, and regenerated types in a `chore(types)` commit.
7. **Test locally first.** `aws amplifygen3 local run` applies the migrations to a local backend (Docker), `aws amplifygen3 local db lint` audits grants, RLS and `search_path`, and `aws amplifygen3 local reset` replays everything from zero. Then push: the branch deploys to `preview` with its own backend branch. Check `aws amplifygen3 migration list --env preview` and `aws amplifygen3 db lint --env preview --fail-on error`.
8. **Destructive SQL has no confirmation.** `drop table`, `drop column`, `truncate` and column type changes run in `production` as soon as `main` deploys. Take `aws amplifygen3 db dump --env production --output-file before.sql` first, and test on `preview`.
9. **A site rollback does not roll back the database.** Keep the schema compatible with the code that is live: add a column before the code reads it, drop it only after no deployed code uses it. To undo a schema change, write a new migration that reverses it.

## 8. Useful commands

```bash
# Create a branch from develop
git switch -c feat/phase-2-groups-and-services develop

# Create a migration file (Amplify naming), then write the SQL before deploying
aws amplifygen3 local migration create --description "add groups tables"

# Apply and audit the migrations on a local backend
aws amplifygen3 local run
aws amplifygen3 local db lint

# See what changed and what is staged
git status
git diff
git diff --staged

# Stage only parts of a file
git add -p

# Stage files by path (never git add . or git add -A)
git add migrations/<timestamp>_add_groups.sql

# Commit with a conventional message
git commit -m "db(groups): add groups and group_members tables with leader trigger"

# Commit only certain paths, even if other files are staged
git commit -m "docs(git): add branching strategy and commit conventions" -- docs/git-workflow.md

# Compact history
git log --oneline --graph --all -n 20

# Clean up the history of a LOCAL branch that has NOT been published yet, before the PR
git rebase -i develop

# Bring changes from develop into an already published branch (without rewriting history)
git merge develop
```

> `git rebase -i` rewrites commits. Use it only on local branches that have not been published. If the branch is already on the remote or someone else uses it, use `git merge develop`.
