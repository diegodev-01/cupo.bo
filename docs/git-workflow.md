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
   - [ ] Migration versioned in `supabase/migrations/` (if the schema changes).
   - [ ] Types regenerated in `lib/supabase/database.types.ts` (if the schema changes).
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
| `db` | **Project-specific type.** Migrations, SQL, RLS, functions, triggers and Storage policies. It is not part of the Conventional Commits standard. |
| `test` | Tests. |
| `style` | Formatting with no logic change. |
| `perf` | Performance improvement. |
| `ci` | Pipelines and automation (GitHub Actions, Vercel). |

### Suggested scopes

`auth`, `groups`, `services`, `subscriptions`, `payments`, `vault`, `fx`, `billing`, `ui`, `storage`, `cron`. `planning`, `architecture`, `git` and `types` are also accepted for documentation and generated types.

### Examples

```text
feat(auth): add google oauth sign-in
fix(groups): avoid duplicate member on repeated join
db(payments): add enforce_payment_transition trigger
chore(types): regenerate supabase types
docs(planning): mark US-04 to US-06 as done
```

## 4. Atomicity rules

- **One logical change per commit.** If the message needs "and" to describe it, it is probably two commits.
- **A migration is never mixed with UI.** Database changes go in `db(...)` commits separate from `feat(...)` commits.
- **Every commit builds.** A broken intermediate commit makes `git bisect` and reverts harder.
- **`.env*` is never committed.** Only `.env.example`, with names and sample values.
- **Generated types go in their own commit:** `chore(types): regenerate supabase types`, after the migration that causes them.
- **Do not stage files with `git add .` or `git add -A`.** Stage them by path or with `git add -p` so unrelated files are not swept in.
- **Published history is never rewritten.** No `push --force` on `main`, `develop` or shared branches.

## 5. Example: Phase 2 on `feat/phase-2-groups-and-services`

Suggested commit sequence:

1. `db(groups): add groups and group_members tables with leader trigger`
2. `db(groups): add get_group_by_invite rpc and rls helpers`
3. `db(storage): add service-qrs bucket and storage policies`
4. `db(services): add group_services and service_credentials with rls`
5. `chore(types): regenerate supabase database types`
6. `feat(groups): implement createGroup and joinGroup server actions`
7. `feat(services): implement createService action with qr upload`
8. `feat(ui): add group invite page and service creation form`
9. `docs(planning): mark US-04 to US-06 as done`

Commits 1 to 4 are SQL, 5 is types, 6 to 8 are application code and 9 is documentation. This separation lets each layer be reviewed and reverted on its own.

## 6. Examples for Phases 3 and 4

**Phase 3** (for example `feat/phase-3-receipt-upload`):

```text
db(payments): add payment_records table and payment_status enum
db(payments): add enforce_payment_transition trigger
db(storage): add payment-receipts bucket and policies
chore(types): regenerate supabase types
feat(payments): implement uploadReceiptAction with file validation
feat(ui): add receipt upload form and payment status badge
docs(planning): mark US-08 as done
```

**Phase 4** (for example `feat/phase-4-exchange-rate-cron`):

```text
feat(cron): add exchange-rate route handler with bearer auth
feat(fx): add fetchUsdBobRate with response validation
ci(cron): add vercel.json cron schedules
fix(auth): exclude /api/cron from proxy matcher
docs(architecture): document fx provider endpoint
```

## 7. Useful commands

```bash
# Create a branch from develop
git switch -c feat/phase-2-groups-and-services develop

# See what changed and what is staged
git status
git diff
git diff --staged

# Stage only parts of a file
git add -p

# Stage files by path (never git add . or git add -A)
git add supabase/migrations/<timestamp>_add_groups.sql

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
