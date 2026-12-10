# Flujo de trabajo con Git

Convención de ramas, commits y pull requests de cupo.bo. El roadmap está en [`planning.md`](../planning.md) y la arquitectura en [`architecture.md`](./architecture.md).

## 1. Modelo de ramas

| Rama | Propósito | Se crea desde | Se integra en |
| --- | --- | --- | --- |
| `main` | Solo producción. Cada commit es desplegable. | n/a | Recibe merges por PR desde `develop` o desde `hotfix/*`. |
| `develop` | Integración. Aquí se juntan las funcionalidades terminadas. | `main` (o desde `dev`, ver nota) | `main` por PR. |
| `feat/phase-<N>-<slug>` | Una funcionalidad de una fase del roadmap. | `develop` | `develop` por PR. |
| `fix/<slug>` | Corrección de un error que no es urgente. | `develop` | `develop` por PR. |
| `docs/<slug>` | Cambios solo de documentación. | `develop` | `develop` por PR. |
| `hotfix/<slug>` | Corrección urgente de producción. | `main` | `main` por PR y luego `develop`. |

Ejemplos de nombres: `feat/phase-1-schema-migrations`, `feat/phase-3-receipt-upload`, `fix/join-duplicate-member`, `docs/initial-planning`, `hotfix/cron-secret-check`.

> **Nota sobre `dev` y `develop`.** El repositorio tenía una rama histórica `dev` (local y en `origin`) con el trabajo más reciente. La rama de integración de la convención es `develop`, y se creó a partir de la punta de `dev` (en ese momento `main`, `dev` y `develop` apuntaban al mismo commit). Se recomienda retirar `dev` cuando se confirme el estado del remoto, pero esa decisión le corresponde al dueño del repositorio. Mientras tanto, no se borra ni se renombra `dev`, y el trabajo nuevo parte de `develop`.

### Ejemplo de historial

```mermaid
gitGraph
    commit id: "release inicial"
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

## 2. Ciclo de vida de una rama

1. **Crear la rama** desde la base correcta: `git switch -c feat/phase-2-groups-and-services develop`.
2. **Hacer commits atómicos** siguiendo [Conventional Commits](#3-conventional-commits).
3. **Actualizar con `develop`** antes del PR. En una rama local que nadie más usa y que no se publicó, se puede hacer `git rebase develop`. En una rama ya publicada, se hace `git merge develop` para no reescribir historia compartida.
4. **Abrir el PR** hacia `develop` con esta lista:
   - [ ] `lint` pasa.
   - [ ] `build` pasa.
   - [ ] RLS probado con 2 usuarios (si cambia la base de datos o Storage).
   - [ ] Migración versionada en `supabase/migrations/` (si cambia el esquema).
   - [ ] Tipos regenerados en `lib/supabase/database.types.ts` (si cambia el esquema).
   - [ ] Documentación actualizada (`planning.md`, `docs/`).
   - [ ] Sin archivos `.env*` ni secretos en el diff.
5. **Integrar el PR.** Se recomienda **merge commit** para conservar los commits atómicos de la rama. Un squash solo sirve para ramas pequeñas o con historial desordenado.
6. **Borrar la rama** ya integrada, tanto en el remoto como en local.

Los PR de `develop` a `main` se hacen con merge commit y llevan una etiqueta de versión (`vX.Y.Z`).

## 3. Conventional Commits

Formato:

```text
<type>(<scope>): <summary>
```

Reglas del resumen: en inglés, en modo imperativo ("add", no "added"), sin punto final y de **72 caracteres o menos** en total. El cuerpo es opcional. Se separa con una línea en blanco y explica el porqué.

### Tipos

| Tipo | Uso |
| --- | --- |
| `feat` | Funcionalidad nueva para el usuario. |
| `fix` | Corrección de un error. |
| `docs` | Solo documentación. |
| `chore` | Mantenimiento que no cambia comportamiento (dependencias, tipos generados, configuración). |
| `refactor` | Cambio de código sin cambiar comportamiento. |
| `db` | **Tipo propio de este proyecto.** Migraciones, SQL, RLS, funciones, triggers y políticas de Storage. No es parte del estándar Conventional Commits. |
| `test` | Pruebas. |
| `style` | Formato sin cambio de lógica. |
| `perf` | Mejora de rendimiento. |
| `ci` | Pipelines y automatización (GitHub Actions, Vercel). |

### Scopes sugeridos

`auth`, `groups`, `services`, `subscriptions`, `payments`, `vault`, `fx`, `billing`, `ui`, `storage`, `cron`. También se aceptan `planning`, `architecture`, `git` y `types` para documentación y tipos generados.

### Ejemplos

```text
feat(auth): add google oauth sign-in
fix(groups): avoid duplicate member on repeated join
db(payments): add enforce_payment_transition trigger
chore(types): regenerate supabase types
docs(planning): mark HUS-04 to HUS-06 as done
```

## 4. Reglas de atomicidad

- **Un cambio lógico por commit.** Si el mensaje necesita "y" para describirse, probablemente son dos commits.
- **Una migración nunca se mezcla con UI.** Los cambios de base de datos van en commits `db(...)` separados de los `feat(...)`.
- **Cada commit compila.** Un commit intermedio roto dificulta `git bisect` y las reversiones.
- **Nunca se versiona `.env*`.** Solo `.env.example`, con nombres y valores de ejemplo.
- **Los tipos generados van en su propio commit:** `chore(types): regenerate supabase types`, después de la migración que los provoca.
- **No se añaden archivos con `git add .` ni `git add -A`.** Se agregan por ruta o con `git add -p` para no arrastrar archivos ajenos.
- **No se reescribe historia publicada.** Nada de `push --force` sobre `main`, `develop` ni ramas compartidas.

## 5. Ejemplo: Fase 2 en `feat/phase-2-groups-and-services`

Secuencia sugerida de commits:

1. `db(groups): add groups and group_members tables with leader trigger`
2. `db(groups): add get_group_by_invite rpc and rls helpers`
3. `db(storage): add service-qrs bucket and storage policies`
4. `db(services): add group_services and service_credentials with rls`
5. `chore(types): regenerate supabase database types`
6. `feat(groups): implement createGroup and joinGroup server actions`
7. `feat(services): implement createService action with qr upload`
8. `feat(ui): add group invite page and service creation form`
9. `docs(planning): mark HUS-04 to HUS-06 as done`

Los commits 1 a 4 son SQL, el 5 son tipos, del 6 al 8 es código de aplicación y el 9 es documentación. Esa separación permite revisar y revertir cada capa por separado.

## 6. Ejemplos para las Fases 3 y 4

**Fase 3** (por ejemplo `feat/phase-3-receipt-upload`):

```text
db(payments): add payment_records table and payment_status enum
db(payments): add enforce_payment_transition trigger
db(storage): add payment-receipts bucket and policies
chore(types): regenerate supabase types
feat(payments): implement uploadReceiptAction with file validation
feat(ui): add receipt upload form and payment status badge
docs(planning): mark HUS-08 as done
```

**Fase 4** (por ejemplo `feat/phase-4-exchange-rate-cron`):

```text
feat(cron): add exchange-rate route handler with bearer auth
feat(fx): add fetchUsdBobRate with response validation
ci(cron): add vercel.json cron schedules
fix(auth): exclude /api/cron from proxy matcher
docs(architecture): document fx provider endpoint
```

## 7. Comandos útiles

```bash
# Crear una rama desde develop
git switch -c feat/phase-2-groups-and-services develop

# Ver qué cambió y qué está preparado
git status
git diff
git diff --staged

# Preparar solo partes de un archivo
git add -p

# Preparar archivos por ruta (nunca git add . ni git add -A)
git add supabase/migrations/<timestamp>_add_groups.sql

# Commit con mensaje convencional
git commit -m "db(groups): add groups and group_members tables with leader trigger"

# Commitear solo ciertas rutas, aunque haya otros archivos preparados
git commit -m "docs(git): add branching strategy and commit conventions" -- docs/git-workflow.md

# Historial compacto
git log --oneline --graph --all -n 20

# Limpiar el historial de una rama LOCAL que aún NO se publicó, antes del PR
git rebase -i develop

# Traer cambios de develop a una rama ya publicada (sin reescribir historia)
git merge develop
```

> `git rebase -i` reescribe commits. Úsalo solo en ramas locales que no se hayan publicado. Si la rama ya está en el remoto o alguien más la usa, usa `git merge develop`.
