# Arquitectura de cupo.bo

Documento técnico de la arquitectura de cupo.bo. El roadmap y las historias de usuario están en [`planning.md`](../planning.md). La convención de ramas y commits está en [`git-workflow.md`](./git-workflow.md).

> **Esquema objetivo.** El modelo de datos, las políticas RLS y los buckets descritos aquí son el **esquema objetivo**. Hay que reconciliarlo con el proyecto Supabase remoto durante la Fase 1 (ver [Migración existente y diferencias](#migración-existente-y-diferencias-con-el-esquema-objetivo)).

## Contenido

1. [Visión general](#1-visión-general)
2. [Reglas de los clientes Supabase](#2-reglas-de-los-clientes-supabase)
3. [proxy.ts](#3-proxyts)
4. [Modelo de datos](#4-modelo-de-datos)
5. [RLS y funciones auxiliares](#5-rls-y-funciones-auxiliares)
6. [Storage](#6-storage)
7. [Crons](#7-crons)
8. [Diagramas](#8-diagramas)
9. [Seguridad](#9-seguridad)

## 1. Visión general

cupo.bo permite repartir suscripciones (streaming, IA, etc.) entre un grupo de personas en Bolivia, sin pasarela de pagos. El líder del grupo publica un QR de cobro, los miembros pagan desde la app de su banco, suben el comprobante y el líder lo aprueba manualmente. Al aprobarse el pago, el miembro puede ver las credenciales del servicio.

Stack: Next.js 16 (App Router, sin `src/`), React, Tailwind CSS 3, shadcn/ui, Supabase (Auth, Postgres con RLS, Storage) y Vercel (hosting y Cron).

```mermaid
flowchart LR
    Browser["Navegador<br/>(miembro / líder)"]

    subgraph Vercel["Next.js en Vercel"]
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
    RSC -->|"clave publishable + sesión"| PG
    SA -->|"clave publishable + sesión"| PG
    SA --> ST
    Browser -->|"OAuth / email"| Auth
    Cron -->|"GET + Bearer CRON_SECRET"| RH
    RH -->|"getAdminClient() (service role)"| PG
    RH --> FX
```

## 2. Reglas de los clientes Supabase

Hay tres clientes. Cada uno tiene un archivo, una clave y restricciones de uso.

| Archivo | Fábrica | Clave | Dónde se usa | Prohibiciones |
| --- | --- | --- | --- | --- |
| `lib/supabase/client.ts` | `createClient()` (singleton de navegador, `createBrowserClient`) | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Client Components (formularios de login, registro, logout). | No usarlo en el servidor. No consultar datos sensibles desde el navegador si pueden resolverse en una Server Action. |
| `lib/supabase/server.ts` | `await createClient()` (fábrica asíncrona por petición, usa `await cookies()`) | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` + cookies de sesión | Server Components, Server Actions, Route Handlers que actúan en nombre del usuario. | No guardarlo en una variable global ni reutilizarlo entre peticiones. Crear uno nuevo en cada llamada. |
| `lib/supabase/admin.ts` (**pendiente**, Fase 1) | `getAdminClient()` (singleton de servidor) | `SUPABASE_SERVICE_ROLE_KEY` | Solo `/api/cron/*` y tareas del sistema (insertar `exchange_rates`, crear `payment_records`). | Nunca importarlo desde código de cliente. El archivo debe empezar con `import 'server-only'`. Nunca usarlo en Server Actions disparadas por usuarios. No persistir sesión (`persistSession: false`). Esta clave **omite RLS**. |

Notas:

- El navegador y las acciones de usuario siempre pasan por RLS. El cliente admin existe solo para el sistema.
- `proxy.ts` crea su propio cliente dentro de `updateSession()` (ver sección 3).
- La clave `SUPABASE_SERVICE_ROLE_KEY` no lleva el prefijo `NEXT_PUBLIC_`, por lo que Next.js no la expone al bundle del cliente.

## 3. proxy.ts

Desde Next.js 16 la convención de archivo `middleware` está obsoleta y se renombró a `proxy`. La documentación instalada (`node_modules/next/dist/docs/app/api-reference/file-conventions/proxy.md`) dice:

> "The `proxy.js|ts` file is used to write Proxy and run code on the server before a request is completed."
> "Proxy executes before routes are rendered. It's particularly useful for implementing custom server-side logic like authentication, logging, or handling redirects."
> "Proxy defaults to using the Node.js runtime. The `runtime` config option is not available in Proxy files."

El archivo vive en la raíz del proyecto (al mismo nivel que `app/`), exporta una función `proxy` (o `default`) y un `config.matcher` opcional. Sin `matcher`, se ejecuta en todas las peticiones, incluidos los estáticos.

En este repositorio:

- `proxy.ts` exporta `proxy(request)`, que delega en `updateSession()` de `lib/supabase/proxy.ts`.
- `updateSession()` crea un cliente Supabase con las cookies de la petición, llama a `supabase.auth.getClaims()` para refrescar la sesión y decide si redirige.
- El `matcher` excluye `_next/static`, `_next/image`, `favicon.ico` y las imágenes `.svg`, `.png`, `.jpg`, `.jpeg`, `.gif` y `.webp`.
- No debe ejecutarse código entre `createServerClient` y `getClaims()`. Quitar `getClaims()` puede cerrar sesiones de forma aleatoria.
- Debe devolverse el objeto `supabaseResponse` tal cual para no desincronizar las cookies.

Reglas de acceso actuales:

| Ruta | Sin sesión | Con sesión |
| --- | --- | --- |
| `/auth/*` (login, sign-up, forgot-password, etc.) | Pública | Redirige a `/dashboard`, salvo `/auth/callback`, `/auth/confirm` y `/auth/update-password`. |
| `/join/[inviteCode]` | Pública (vista previa del grupo vía RPC `get_group_by_invite`) | Accesible. |
| Cualquier otra ruta (incluida `/`) | Redirige a `/auth/login?next=<ruta original>` | Accesible. |

> **Pendiente para la Fase 4.** El `matcher` actual también captura `/api/cron/*`. Como Vercel Cron no envía sesión, el proxy redirigiría esas peticiones a `/auth/login`. Antes de publicar los crons hay que excluir `/api/cron` del proxy (por `matcher` o como ruta pública). La autenticación de esas rutas la hace el propio handler con `CRON_SECRET`.

## 4. Modelo de datos

Esquema objetivo. Enums:

- `member_role`: `LEADER`, `MEMBER`.
- `payment_status`: `PENDING`, `UNDER_REVIEW`, `APPROVED`, `REJECTED`.
- `subscription_status`: `ACTIVE`, `CANCELLED`.

```mermaid
%% Esquema objetivo (Fase 1). Debe reconciliarse con el proyecto Supabase remoto.
%% auth_users representa a auth.users (tabla gestionada por Supabase Auth).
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

Fuente: [`diagrams/er-diagram.mmd`](./diagrams/er-diagram.mmd).

### Tablas

**`profiles`**. Una fila por usuario de `auth.users`.
`id` (PK, FK a `auth.users.id`, `ON DELETE CASCADE`), `full_name`, `avatar_url`, `whatsapp_phone` (formato E.164, se usa para los enlaces `wa.me`), `created_at`, `updated_at`. La crea el trigger `handle_new_user` en `auth.users`.

**`groups`**. Un grupo con un dueño.
`id` (PK), `name`, `owner_id` (FK a `profiles.id`), `invite_code` (único), `created_at`.

**`group_members`**. Pertenencia de usuarios a grupos.
`group_id` (FK a `groups`, `ON DELETE CASCADE`), `user_id` (FK a `profiles`), `role` (`member_role`), `joined_at`. PK compuesta `(group_id, user_id)`. Un trigger en `groups` inserta al dueño como `LEADER` después de cada `INSERT`.

**`group_services`**. Un servicio compartido dentro de un grupo.
`id`, `group_id`, `name`, `price_per_seat_usd` (`numeric(10,2)`, `CHECK > 0`), `max_seats` (`int`, `CHECK > 0`), `billing_day` (`smallint`, `CHECK` entre 1 y 28, para evitar problemas con meses cortos), `qr_image_path` (bucket `service-qrs`), `is_active`, `created_at`.

**`service_credentials`**. Credenciales del servicio, relación 1:1.
`service_id` (PK y FK a `group_services`, `ON DELETE CASCADE`), `account_email`, `account_password`, `invite_link`, `extra_instructions`, `updated_at`. Hoy se guardan en texto plano (ver [Seguridad](#9-seguridad)).

**`service_subscriptions`**. Cupo que un miembro toma en un servicio.
`id`, `service_id`, `user_id`, `status` (`subscription_status`), `joined_at`, `cancelled_at`. Índice único parcial `(service_id, user_id) WHERE status = 'ACTIVE'`. El suscriptor debe ser miembro del grupo del servicio. El límite de cupos (cantidad de suscripciones `ACTIVE` ≤ `max_seats`) se aplica en una función `SECURITY DEFINER` o un trigger que bloquea la fila del servicio (`SELECT ... FOR UPDATE`) para evitar condiciones de carrera.

**`payment_records`**. Un cobro por suscripción y periodo.
`id`, `subscription_id`, `period_start` (fecha de inicio del ciclo de cobro), `due_date`, `amount_usd` (`numeric(10,2)`), `amount_bob` (`numeric(12,2)`), `exchange_rate_id` (FK a `exchange_rates`), `status` (`payment_status`, por defecto `PENDING`), `receipt_path` (bucket `payment-receipts`), `submitted_at`, `reviewed_by` (FK a `profiles`), `reviewed_at`, `rejection_reason`, `created_at`. Restricción `UNIQUE(subscription_id, period_start)`.

**`exchange_rates`**. Tipo de cambio histórico.
`id` (`bigint` identity), `base` (por defecto `'USD'`), `target` (por defecto `'BOB'`), `rate` (`numeric(12,4)`), `source`, `rate_date`, `fetched_at`. Restricción `UNIQUE(base, target, rate_date)`.

### Periodo vigente

`period_start` es la fecha con día igual a `billing_day` en el mes actual si hoy es mayor o igual a `billing_day`. Si no, es esa fecha en el mes anterior. La zona horaria de referencia es `America/La_Paz`.

Ejemplo con `billing_day = 15`: el 20 de marzo el periodo vigente empieza el 15 de marzo. El 10 de marzo empieza el 15 de febrero.

## 5. RLS y funciones auxiliares

Todas las tablas del esquema `public` tienen RLS habilitado.

### Funciones auxiliares

Las tres son `SECURITY DEFINER` con `set search_path = ''` (todas las referencias llevan esquema explícito). Evitan la recursión infinita de RLS al consultar `group_members` desde sus propias políticas.

| Función | Devuelve `true` cuando |
| --- | --- |
| `is_group_member(group_id)` | `auth.uid()` es miembro del grupo. |
| `is_group_leader(group_id)` | `auth.uid()` es `LEADER` del grupo. |
| `has_approved_payment(service_id)` | `auth.uid()` tiene una suscripción `ACTIVE` al servicio y un `payment_records` en estado `APPROVED` para el `period_start` vigente. |

### Políticas por tabla

| Tabla | Regla |
| --- | --- |
| `profiles` | Cada usuario lee y actualiza su propia fila. Lee los perfiles de quienes comparten un grupo con él. |
| `groups`, `group_members`, `group_services` | `SELECT` si `is_group_member`. `INSERT`, `UPDATE` y `DELETE` de servicios solo si `is_group_leader`. Unirse a un grupo ocurre por la RPC o Server Action de unión, nunca con un `INSERT` directo con un rol arbitrario. |
| `service_credentials` | El líder tiene CRUD completo. Un miembro tiene `SELECT` solo si `has_approved_payment(service_id)`. |
| `service_subscriptions` | Un miembro crea y cancela las suyas. El líder del grupo lee todas las suscripciones de sus servicios. |
| `payment_records` | El miembro lee los suyos y solo puede pasar `PENDING` o `REJECTED` a `UNDER_REVIEW` con `receipt_path` informado. El líder del grupo pasa `UNDER_REVIEW` a `APPROVED` o `REJECTED`. Las filas las inserta el cron con service role. |
| `exchange_rates` | `SELECT` para `authenticated`. Escritura solo con service role. |

### Trigger `enforce_payment_transition`

RLS no restringe columnas, así que un `UPDATE` permitido podría cambiar cualquier campo. El trigger `BEFORE UPDATE` en `payment_records`:

- Valida que la transición de estado sea una de las permitidas (ver diagrama de estados).
- Valida el rol de quien actúa: el miembro dueño de la suscripción para `PENDING|REJECTED → UNDER_REVIEW`, el líder del grupo para `UNDER_REVIEW → APPROVED|REJECTED`.
- Exige `receipt_path` al pasar a `UNDER_REVIEW` y `rejection_reason` al pasar a `REJECTED`.
- Impide modificar `amount_usd`, `amount_bob`, `exchange_rate_id`, `period_start` y `subscription_id` desde sesiones de usuario.
- Rellena `submitted_at`, `reviewed_by` y `reviewed_at` con valores del servidor.

### Migración existente y diferencias con el esquema objetivo

El repositorio sí contiene una migración, `supabase/migrations/20261123000000_phase2_groups_services.sql` (243 líneas, commit `6719bdd` en `dev`). No existe `supabase/config.toml`. La migración se escribió con supuestos explícitos sobre un esquema remoto de Fase 1, por lo que hay que reconciliarla. Diferencias detectadas:

| Tema | Migración actual | Esquema objetivo |
| --- | --- | --- |
| Roles | `group_members.role text` con `CHECK` | Enum `member_role` |
| Pagos | Tabla `payments(service_id, user_id, period, status)` con estados `PENDING/APPROVED/REJECTED` | `service_subscriptions` + `payment_records` con `UNDER_REVIEW` |
| `profiles` | Solo `id`, `full_name`. El backfill inserta una columna `email` que la sentencia `CREATE TABLE` no define (solo funciona si la tabla remota ya la tiene) | Añade `avatar_url`, `whatsapp_phone`, `created_at`, `updated_at` |
| Lectura de `profiles` | `using (true)` para todo `authenticated` | Solo el propio perfil y los de grupos compartidos |
| `owner_id` y `user_id` | FK a `auth.users` | FK a `profiles` |
| `billing_day` | 1 a 31 | 1 a 28 |
| `group_services` | Sin `is_active` | Con `is_active` |
| `exchange_rates` | Sin `source`, `rate_date` ni restricción única | Con las tres |
| `search_path` de helpers | `public` | `''` |
| Unión a grupos | Política `members join self` permite `INSERT` directo con `role = 'MEMBER'` | Solo por RPC o Server Action |
| Bucket `service-qrs` | Lectura para cualquier `authenticated`. Escritura si es líder de cualquier grupo (`is_any_leader`) y la carpeta es su `auth.uid()` | Lectura solo para miembros del grupo (URL firmada). Escritura solo del líder del grupo |
| Credenciales | Política contra `payments.period` = primer día del mes | `has_approved_payment` contra `period_start` |
| Destructivo | Un bloque `DO` elimina **todas** las políticas existentes de 7 tablas antes de recrearlas | Migraciones incrementales, sin borrado masivo |

Además, `supabase/.temp/` (incluye `linked-project.json` con el `ref` y la organización del proyecto) está versionado. Son archivos locales de la CLI y conviene agregarlos a `.gitignore` en la Fase 1.

## 6. Storage

Ambos buckets son **privados**. Nunca se usan URLs públicas: la app genera URLs firmadas de corta duración desde el servidor.

| Bucket | Ruta del objeto | Escribe | Lee |
| --- | --- | --- | --- |
| `service-qrs` | `{user_id}/{groupId}-{uuid}.{ext}` (ruta actual) | El líder del grupo del servicio | Miembros del grupo, con URL firmada (1 h) |
| `payment-receipts` | `{group_id}/{service_id}/{user_id}/{payment_record_id}.{ext}` | El dueño del pago (`user_id` de la ruta = `auth.uid()`) | El dueño y el líder del grupo, con URL firmada |

Las políticas de `storage.objects` usan las rutas para decidir: en `payment-receipts`, el primer segmento (`group_id`) permite a `is_group_leader` leer, y el tercero (`user_id`) permite al dueño escribir y leer.

Validación de archivos en el servidor (`createServiceAction` ya lo hace para el QR; `uploadReceiptAction` debe repetirlo):

- Tipos permitidos: `image/png`, `image/jpeg`, `image/webp`.
- Tamaño máximo: 5 MB.
- La extensión se deriva del tipo MIME validado, no del nombre original del archivo.
- Si falla el paso posterior a la subida, se elimina el objeto subido para no dejar huérfanos.

## 7. Crons

Vercel Cron llama por `GET` a rutas de la app. Los horarios están en UTC. Una ejecución al día es compatible con el plan Hobby. Bolivia es UTC-4 (`America/La_Paz`) y no usa horario de verano.

La configuración vivirá en `vercel.json` (hoy no existe):

```json
{
  "crons": [
    { "path": "/api/cron/exchange-rate", "schedule": "0 12 * * *" },
    { "path": "/api/cron/billing-cycle", "schedule": "0 13 * * *" }
  ]
}
```

| Ruta | Horario UTC | Hora en Bolivia | Función |
| --- | --- | --- | --- |
| `/api/cron/exchange-rate` | `0 12 * * *` | 08:00 | Obtiene el tipo de cambio y lo guarda en `exchange_rates`. |
| `/api/cron/billing-cycle` | `0 13 * * *` | 09:00 | Crea los cobros `PENDING` del día. |

Reglas comunes de los handlers:

- Validan `Authorization: Bearer ${CRON_SECRET}` y responden `401` si no coincide.
- Usan `getAdminClient()` para escribir.
- Son idempotentes: una segunda ejecución el mismo día no duplica filas.
- Registran los errores en el log de la función.

**`exchange-rate`**. Consulta `FX_API_URL` (proveedor tipo Cucu; el endpoint exacto está pendiente de verificar), valida que la tasa sea un número finito mayor que 0 y hace `upsert` en `exchange_rates` por `(base, target, rate_date)`. Si el proveedor falla, conserva la última tasa guardada, registra el error y responde `502`.

**`billing-cycle`**. Para cada servicio activo cuyo `billing_day` coincide con el día de hoy en La Paz, crea un `payment_records` en `PENDING` por cada suscripción `ACTIVE`, con `amount_bob = amount_usd × tasa del día`, usando `INSERT ... ON CONFLICT (subscription_id, period_start) DO NOTHING`. El día se calcula con la zona `America/La_Paz`, no con la hora UTC del servidor.

**Recordatorios por WhatsApp.** No hay API de mensajería. La interfaz del líder genera enlaces `https://wa.me/<whatsapp_phone>?text=<mensaje codificado>` (con `encodeURIComponent`) y el líder los abre manualmente.

## 8. Diagramas

Cada diagrama tiene su fuente `.mmd` en [`docs/diagrams/`](./diagrams/).

### 8.1 Modelo entidad-relación

El diagrama está embebido en la [sección 4](#4-modelo-de-datos). Fuente: [`er-diagram.mmd`](./diagrams/er-diagram.mmd).

### 8.2 Pago, comprobante y bóveda de credenciales

Fuente: [`payment-vault-sequence.mmd`](./diagrams/payment-vault-sequence.mmd).

```mermaid
sequenceDiagram
    autonumber
    actor M as Miembro
    participant A as App (Next.js)
    participant DB as Supabase DB (RLS)
    participant S as Storage (payment-receipts)
    participant B as Banco
    actor L as Líder

    M->>A: Abre el servicio
    A->>DB: SELECT payment_records (status PENDING) + exchange_rates (última tasa)
    DB-->>A: Cobro del periodo, monto en USD y BOB
    A->>S: createSignedUrl del QR (service-qrs)
    S-->>A: URL firmada (1 h)
    A-->>M: Muestra QR y monto en BOB

    M->>B: Paga con la app de su banco (fuera del sistema)
    B-->>M: Comprobante de pago

    M->>A: uploadReceiptAction(paymentRecordId, archivo)
    A->>A: Valida tipo y tamaño del archivo
    A->>S: upload en {group_id}/{service_id}/{user_id}/{payment_record_id}.{ext}
    S-->>A: OK
    A->>DB: UPDATE payment_records SET status UNDER_REVIEW, receipt_path
    Note over DB: El trigger enforce_payment_transition valida PENDING o REJECTED hacia UNDER_REVIEW
    DB-->>A: OK
    A-->>M: Comprobante en revisión

    L->>A: Abre la lista de pagos pendientes
    A->>DB: SELECT payment_records (status UNDER_REVIEW) del grupo
    DB-->>A: Pagos en revisión
    A->>S: createSignedUrl del comprobante
    S-->>A: URL firmada
    A-->>L: Muestra comprobante y monto

    alt El líder aprueba
        L->>A: reviewPaymentAction(paymentRecordId, APPROVED)
        A->>DB: UPDATE status APPROVED, reviewed_by, reviewed_at
        Note over DB: enforce_payment_transition valida UNDER_REVIEW hacia APPROVED y que quien actúa sea el líder
        DB-->>A: OK
    else El líder rechaza
        L->>A: reviewPaymentAction(paymentRecordId, REJECTED, motivo)
        A->>DB: UPDATE status REJECTED, rejection_reason
        DB-->>A: OK
        A-->>M: Pago rechazado con motivo
        M->>A: uploadReceiptAction (nuevo comprobante)
        Note over M,DB: El estado vuelve a UNDER_REVIEW y se repite la revisión
    end

    M->>A: Solicita las credenciales del servicio
    A->>DB: SELECT service_credentials WHERE service_id
    alt has_approved_payment(service_id) es true
        DB-->>A: Fila con las credenciales
        A-->>M: Muestra cuenta, contraseña y enlace
    else Pago aún no aprobado
        DB-->>A: 0 filas (RLS)
        A-->>M: Credenciales bloqueadas
    end
```

### 8.3 Cron de tipo de cambio

Fuente: [`exchange-rate-cron-sequence.mmd`](./diagrams/exchange-rate-cron-sequence.mmd).

```mermaid
sequenceDiagram
    autonumber
    participant C as Vercel Cron
    participant R as Route Handler /api/cron/exchange-rate
    participant FX as FX API (FX_API_URL)
    participant DB as Supabase DB
    actor U as Cliente (navegador)
    participant SC as Server Component

    C->>R: GET /api/cron/exchange-rate (Authorization Bearer CRON_SECRET)
    alt Secreto inválido o ausente
        R-->>C: 401 Unauthorized
    else Secreto válido
        R->>FX: GET tipo de cambio USD a BOB
        alt La API responde correctamente
            FX-->>R: JSON con la tasa
            R->>R: Valida respuesta (número finito y mayor que 0)
            R->>DB: getAdminClient().upsert exchange_rates (base, target, rate_date)
            DB-->>R: OK
            R-->>C: 200 OK
        else La API falla o la respuesta no es válida
            FX--xR: Error, timeout o datos inválidos
            R->>R: Registra el error y conserva la última tasa
            R-->>C: 502 Bad Gateway
        end
    end

    U->>SC: Abre un servicio o el dashboard
    SC->>DB: SELECT última tasa USD a BOB (RLS: authenticated puede leer)
    DB-->>SC: rate
    SC-->>U: Monto en BOB calculado con la tasa
```

### 8.4 Estados de un pago

Fuente: [`payment-status-state.mmd`](./diagrams/payment-status-state.mmd).

```mermaid
stateDiagram-v2
    [*] --> PENDING : cron billing-cycle crea el cobro
    PENDING --> UNDER_REVIEW : el miembro sube el comprobante
    UNDER_REVIEW --> APPROVED : el líder aprueba
    UNDER_REVIEW --> REJECTED : el líder rechaza con motivo
    REJECTED --> UNDER_REVIEW : el miembro vuelve a subir el comprobante
    APPROVED --> [*]

    note right of APPROVED
        APPROVED desbloquea la bóveda
        de credenciales durante el periodo
    end note

    note left of UNDER_REVIEW
        Las transiciones y el rol de quien las ejecuta
        los valida el trigger enforce_payment_transition
    end note
```

## 9. Seguridad

- **Secretos.** `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` y `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_SECRET` son solo de servidor. Nunca llevan prefijo `NEXT_PUBLIC_`, no se registran en logs y no se versionan. `.env*` está fuera de git, salvo `.env.example` con nombres y valores de ejemplo.
- **Cliente admin.** `lib/supabase/admin.ts` lleva `import 'server-only'` para que el build falle si alguien lo importa desde un Client Component. Omite RLS, así que solo lo usan los crons.
- **`CRON_SECRET`.** Cadena aleatoria larga, configurada en Vercel. Vercel la envía como `Authorization: Bearer <valor>` en las llamadas de cron. El handler compara el valor y responde `401` si no coincide. Conviene una comparación en tiempo constante (`crypto.timingSafeEqual`).
- **Validación de archivos.** Tipo MIME y tamaño se validan en el servidor antes de subir (ver sección 6). La ruta del objeto la construye el servidor con identificadores validados, nunca con el nombre que envía el usuario.
- **Validación de entrada.** Hoy no hay librería de validación. La Fase 2 incorpora `zod` para validar los datos de cada Server Action en el servidor.
- **Redirección abierta.** `/auth/callback` valida el parámetro `next` para aceptar solo rutas relativas internas. `proxy.ts` genera `next` a partir de la ruta original de la propia app.
- **RLS como control principal.** La autorización no depende de la UI. Cada tabla y bucket tiene políticas, y las transiciones de pago las valida un trigger.
- **Funciones `SECURITY DEFINER`.** Usan `search_path = ''` y se les revoca `EXECUTE` a `public` cuando no deben ser invocables por `anon`. `get_group_by_invite` es la excepción intencional: devuelve nombre del grupo, nombre del dueño y número de miembros a quien tenga el código de invitación.
- **Credenciales en texto plano (riesgo abierto).** `service_credentials.account_password` se guarda sin cifrar. Quien obtenga acceso a la base de datos o a un backup las vería. En la Fase 3 hay que evaluar Supabase Vault o `pgsodium` (cifrado en reposo con descifrado controlado por una función) y decidir si el costo de complejidad se justifica. Mientras tanto, RLS limita la lectura al líder y a miembros con pago aprobado.
- **Códigos de invitación.** `invite_code` es un secreto de acceso al grupo. Debe tener suficiente entropía y el líder debería poder regenerarlo.
