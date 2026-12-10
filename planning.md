# cupo.bo: Planificación

Documento de planificación del producto: visión, estado actual, roadmap por fases e historias de usuario. Los detalles técnicos están en [`docs/architecture.md`](./docs/architecture.md). La convención de ramas y commits está en [`docs/git-workflow.md`](./docs/git-workflow.md).

## Contenido

1. [Visión del proyecto](#1-visión-del-proyecto)
2. [Resumen de arquitectura](#2-resumen-de-arquitectura)
3. [Estado actual](#3-estado-actual)
4. [Roadmap por fases](#4-roadmap-por-fases)
5. [Historias de usuario](#5-historias-de-usuario)
6. [Riesgos y decisiones abiertas](#6-riesgos-y-decisiones-abiertas)
7. [Variables de entorno](#7-variables-de-entorno)

## 1. Visión del proyecto

**Problema.** En Bolivia, repartir una suscripción (streaming, IA, almacenamiento) entre amigos o familia es incómodo. No hay una pasarela de pagos accesible para este caso. Quien administra la cuenta lleva el control en WhatsApp y hojas de cálculo, cobra por QR bancario, pide capturas de pantalla y comparte la contraseña por chat. Además, el precio del servicio está en dólares y el pago es en bolivianos.

**Solución.** cupo.bo ordena ese flujo sin intermediar el dinero:

1. El **líder** crea un grupo, invita a personas con un enlace y publica un servicio con su precio por cupo en USD, el número de cupos, el día de cobro y su **QR bancario**.
2. Cada **miembro** se suscribe a los servicios que quiere. La app calcula el monto en BOB con el tipo de cambio del día.
3. El miembro paga desde la app de su banco (fuera del sistema) y **sube el comprobante**.
4. El líder revisa el comprobante y lo **aprueba o rechaza** de forma manual.
5. Al aprobarse el pago, el miembro ve las **credenciales** del servicio. Antes de eso, la base de datos no las entrega (RLS).
6. Cada mes el sistema genera los cobros nuevos, y el líder envía recordatorios por **WhatsApp** con un enlace `wa.me`.

La app no procesa ni retiene dinero. Solo registra, valida y desbloquea.

## 2. Resumen de arquitectura

Detalle completo en [`docs/architecture.md`](./docs/architecture.md).

**Stack.** Next.js 16 (App Router, sin `src/`), React, Tailwind CSS 3, shadcn/ui, Supabase (Auth, Postgres con RLS, Storage) y Vercel (hosting y Cron).

**Tres clientes Supabase y sus reglas.**

| Cliente | Archivo | Clave | Regla |
| --- | --- | --- | --- |
| Navegador | `lib/supabase/client.ts` | Publishable | Singleton, solo en Client Components. |
| Servidor | `lib/supabase/server.ts` | Publishable + cookies | Fábrica asíncrona nueva en cada petición (`await cookies()`). Nunca global. |
| Admin | `lib/supabase/admin.ts` (pendiente) | `SUPABASE_SERVICE_ROLE_KEY` | `getAdminClient()` singleton. `import 'server-only'`. Solo crons. Omite RLS. |

**`proxy.ts`.** En Next.js 16 `middleware` pasó a llamarse `proxy`. El `proxy.ts` de la raíz delega en `updateSession()` (`lib/supabase/proxy.ts`), que refresca la sesión con `getClaims()` y protege las rutas. Son públicas `/auth/*` y `/join/[inviteCode]`.

**Storage.** Dos buckets privados, `service-qrs` y `payment-receipts`, siempre con URLs firmadas.

**Vercel Cron.** Dos rutas, `/api/cron/exchange-rate` y `/api/cron/billing-cycle`, protegidas con `Authorization: Bearer ${CRON_SECRET}` y ejecutadas una vez al día (compatible con el plan Hobby).

## 3. Estado actual

Auditoría del código en la rama `dev`.

| Área | Estado | Notas |
| --- | --- | --- |
| Registro con email y contraseña | ✅ | Con confirmación de contraseña. |
| Google OAuth | ✅ | Botones en login y registro. |
| Rutas de autenticación | ✅ | `/auth/callback` (protege contra open redirect), `/auth/confirm`, forgot-password, update-password y logout. |
| `proxy.ts` y `updateSession()` | ✅ | Refresca sesión con `getClaims()`. Públicas: `/auth/*` y `/join/[inviteCode]`. |
| Clientes `client.ts` y `server.ts` | ✅ | Singleton de navegador y fábrica asíncrona por petición. |
| Grupos (Fase 2) | ⚠️ | `createGroupAction`, `joinGroupAction` (upsert en `group_id,user_id` con `ignoreDuplicates`), `/dashboard`, `/dashboard/groups/[groupId]`, `/join/[inviteCode]`, `CreateGroupForm`, `CopyInviteLink`, `lib/groups.ts`. |
| RPC `get_group_by_invite` | ⚠️ | Devuelve `id`, `name`, `owner_name`, `member_count`. Existe en la migración del repo, pendiente de reconciliar con el remoto. |
| Servicios con QR (Fase 2) | ⚠️ | `createServiceAction` sube el QR a `service-qrs` en `{user_id}/{groupId}-{uuid}.{ext}` (png, jpeg, webp, máximo 5 MB), usa URLs firmadas de 1 h y guarda credenciales. `CreateServiceForm`. |
| Tipo de cambio (lectura) | ⚠️ | `lib/exchange-rate.ts` lee el último USD→BOB de la base. Nada lo escribe todavía. |
| Migraciones versionadas | ⚠️ | Existe `supabase/migrations/20261123000000_phase2_groups_services.sql` (commit `6719bdd`), pero es un borrador con supuestos y difiere del esquema objetivo (ver [arquitectura](./docs/architecture.md#migración-existente-y-diferencias-con-el-esquema-objetivo)). No hay `supabase/config.toml`. `supabase/.temp/` está versionado. |
| `lib/supabase/admin.ts` | ❌ | No existe. |
| Tipos generados (`lib/supabase/database.types.ts`) | ❌ | No existen. |
| `profiles` completo y trigger | ⚠️ | La migración crea `profiles(id, full_name)` y `handle_new_user`. Faltan `avatar_url`, `whatsapp_phone` y timestamps. |
| `service_subscriptions` y `payment_records` | ❌ | No existen. La migración actual usa una tabla `payments` provisional. |
| Bucket `payment-receipts` | ❌ | No existe. |
| RLS de credenciales por estado de pago | ⚠️ | La migración usa `payments` y el mes calendario, no `has_approved_payment`. |
| `vercel.json` y rutas `/api/cron/*` | ❌ | No existen. |
| `.env.example` | ⚠️ | Solo tiene `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` y `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_SECRET`. Faltan `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` y `FX_API_URL`. |
| Validación de entrada (zod) | ❌ | Sin librería de validación. |
| Tests | ❌ | No hay. |
| Convención de commits | ❌ | Los commits actuales no siguen Conventional Commits. |

## 4. Roadmap por fases

Estados: ✅ hecho, ⚠️ parcial, ⏳ pendiente.

### Fase 1: Auth, Perfiles y Fundación RLS

- **Estado:** ⚠️ Casi completa.
- **Objetivo:** que cualquier persona pueda registrarse, tener un perfil con su WhatsApp, y que el esquema de base de datos viva versionado en el repositorio con la base de RLS lista.
- **Alcance:** autenticación (hecha), perfil, migraciones, funciones auxiliares RLS, cliente admin, tipos y variables de entorno.
- **Entregables pendientes:**
  - Migraciones versionadas y `supabase/config.toml`, reconciliadas con el esquema remoto.
  - Tabla `profiles` completa (`avatar_url`, `whatsapp_phone`, `updated_at`) y trigger `handle_new_user`.
  - Funciones `is_group_member`, `is_group_leader` y `has_approved_payment` con `search_path = ''`.
  - `lib/supabase/admin.ts` con `getAdminClient()`.
  - Tipos generados en `lib/supabase/database.types.ts`.
  - `.env.example` actualizado y `supabase/.temp/` fuera de git.
- **Rama:** `feat/phase-1-schema-migrations`.
- **Historias:** HUS-01 ✅, HUS-02 ✅, HUS-03 ⏳.

### Fase 2: Grupos, Invitaciones y Servicios con QR

- **Estado:** ⚠️ Parcial.
- **Objetivo:** que un líder cree un grupo, invite gente y publique servicios con su QR.
- **Alcance:** acciones y páginas existentes, más SQL versionado, RLS y validación.
- **Entregables pendientes:**
  - SQL versionado de `groups`, `group_members`, `group_services`, `service_credentials`, RPC `get_group_by_invite` y bucket `service-qrs` con sus políticas.
  - RLS conforme al esquema objetivo (la unión a un grupo solo por RPC o Server Action).
  - Validación de entrada con `zod` en las Server Actions.
- **Ramas:** `feat/phase-2-groups-and-services`, o sub-ramas por historia si el trabajo se divide.
- **Historias:** HUS-04 ⚠️, HUS-05 ⚠️, HUS-06 ⚠️.

### Fase 3: Suscripciones flexibles, Comprobantes, Validación del Líder y Bóveda

- **Estado:** ⏳ Pendiente.
- **Objetivo:** que cada miembro elija a qué servicios se suscribe, pague, suba su comprobante y, tras la aprobación del líder, acceda a las credenciales.
- **Alcance:** `service_subscriptions`, `payment_records`, bucket `payment-receipts`, trigger `enforce_payment_transition`, RLS de credenciales y las pantallas asociadas.
- **Ramas:**
  - `feat/phase-3-subscriptions`
  - `feat/phase-3-receipt-upload`
  - `feat/phase-3-leader-review`
  - `feat/phase-3-credentials-vault`
- **Historias:** HUS-07, HUS-08, HUS-09, HUS-10.

### Fase 4: Cron de tipo de cambio, ciclo de facturación mensual y recordatorios

- **Estado:** ⏳ Pendiente.
- **Objetivo:** automatizar el tipo de cambio y los cobros mensuales, y facilitar los recordatorios.
- **Alcance:** `vercel.json`, dos rutas `/api/cron/*`, exclusión de `/api/cron` en `proxy.ts` y enlaces de WhatsApp.
- **Ramas:**
  - `feat/phase-4-exchange-rate-cron`
  - `feat/phase-4-billing-cycle`
  - `feat/phase-4-whatsapp-reminders`
- **Historias:** HUS-11, HUS-12.

## 5. Historias de usuario

**Definición de terminado común.** Cada historia incluye su propia lista. Todas comparten estos mínimos: lint y build pasan, la migración está versionada si hay cambios de base de datos, y la documentación está actualizada.

---

## Fase 1: Auth, Perfiles y Fundación RLS

### HUS-01: Registro con email y contraseña con confirmación

**Título y rol.** Registro de usuario. Rol: visitante.

**Descripción.** Como visitante, quiero registrarme con mi correo y una contraseña que debo confirmar, para tener una cuenta en cupo.bo.

**Criterios de aceptación.**

1. **Dado** que estoy en `/auth/sign-up`, **cuando** envío un correo válido y dos contraseñas iguales, **entonces** se crea la cuenta y veo `/auth/sign-up-success` con la indicación de revisar mi correo.
2. **Dado** que las dos contraseñas no coinciden, **cuando** envío el formulario, **entonces** veo un error y no se crea ninguna cuenta.
3. **Dado** que abro el enlace de confirmación del correo, **cuando** llega a `/auth/callback` (o a `/auth/confirm` si la plantilla de correo usa `token_hash`), **entonces** mi cuenta queda confirmada y entro a la app (o a la ruta interna indicada en `next`).
4. **Dado** que ya tengo sesión, **cuando** visito `/auth/sign-up`, **entonces** el proxy me redirige a `/dashboard`.
5. **Caso de seguridad.** **Dado** un enlace de confirmación con un `next` externo (por ejemplo `https://sitio-malicioso.com`), **cuando** se procesa, **entonces** se ignora el destino externo y se redirige a la raíz `/` de la app.

**Notas técnicas.**

- Páginas y componentes: `app/auth/sign-up/page.tsx`, `components/sign-up-form.tsx`, `app/auth/confirm/route.ts`.
- Cliente: `lib/supabase/client.ts` (`auth.signUp`).
- El trigger `handle_new_user` crea la fila de `profiles` (ver HUS-03).

**DoD.**

- [x] Registro con confirmación de contraseña funcionando.
- [x] Ruta `/auth/confirm` operativa.
- [x] Lint y build pasan.
- [ ] Prueba manual del caso de `next` externo documentada.

**Rama objetivo.** `develop` (ya integrado en `dev`).

**Estado.** Hecho.

### HUS-02: Login con Google OAuth

**Título y rol.** Acceso con Google. Rol: visitante.

**Descripción.** Como visitante, quiero iniciar sesión con mi cuenta de Google, para entrar sin crear otra contraseña.

**Criterios de aceptación.**

1. **Dado** que estoy en `/auth/login`, **cuando** pulso "Continuar con Google" y acepto, **entonces** vuelvo a `/auth/callback`, se crea mi sesión y entro a la app.
2. **Dado** que intenté entrar a `/join/[inviteCode]` sin sesión, **cuando** inicio sesión con Google, **entonces** regreso al enlace de invitación.
3. **Dado** que cancelo en la pantalla de Google, **cuando** vuelvo a la app, **entonces** veo `/auth/error` y no queda sesión creada.
4. **Caso de seguridad.** **Dado** un parámetro `next` que apunta a otro dominio o empieza con `//`, **cuando** `/auth/callback` lo procesa, **entonces** se descarta el valor y se redirige a la raíz `/` de la app.

**Notas técnicas.**

- `app/auth/callback/route.ts` (intercambia el código por sesión y valida `next`), `components/login-form.tsx`, `components/sign-up-form.tsx`.
- Variable `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_SECRET` y proveedor Google configurados en Supabase.
- La URL de callback debe estar en la lista de redirecciones permitidas de Supabase.

**DoD.**

- [x] Login con Google funcionando en login y registro.
- [x] `/auth/callback` protegido contra open redirect.
- [x] Lint y build pasan.
- [ ] URLs de redirección de producción verificadas en Supabase.

**Rama objetivo.** `develop` (ya integrado en `dev`).

**Estado.** Hecho.

### HUS-03: Perfil con nombre y WhatsApp, y fundación RLS

**Título y rol.** Perfil de usuario. Rol: usuario autenticado.

**Descripción.** Como usuario autenticado, quiero tener un perfil con mi nombre y mi número de WhatsApp, para que mi líder pueda contactarme, y quiero que la base de datos proteja mis datos desde el primer día.

**Criterios de aceptación.**

1. **Dado** que me registro por cualquier método, **cuando** se crea mi usuario en `auth.users`, **entonces** el trigger `handle_new_user` crea mi fila en `profiles` con `full_name` tomado de los metadatos o del correo.
2. **Dado** que estoy en mi perfil, **cuando** guardo un número en formato E.164 (por ejemplo `+59171234567`), **entonces** se guarda en `whatsapp_phone`.
3. **Dado** que ingreso un número inválido (por ejemplo `71234567` sin prefijo), **cuando** guardo, **entonces** veo un error de validación y no se modifica nada.
4. **Dado** que existen los usuarios A y B sin grupo en común, **cuando** A consulta `profiles`, **entonces** solo recibe su propia fila.
5. **Dado** que A y B comparten un grupo, **cuando** A consulta `profiles`, **entonces** recibe su fila y la de B.
6. **Caso de seguridad.** **Dado** el usuario A, **cuando** intenta hacer `UPDATE` sobre el perfil de B, **entonces** RLS rechaza la operación (0 filas afectadas).

**Notas técnicas.**

- Tabla `profiles`: `id` (FK a `auth.users.id`, `ON DELETE CASCADE`), `full_name`, `avatar_url`, `whatsapp_phone`, `created_at`, `updated_at`.
- Trigger `handle_new_user` en `auth.users` y backfill de usuarios existentes.
- Funciones `SECURITY DEFINER` con `set search_path = ''`: `is_group_member`, `is_group_leader`, `has_approved_payment`.
- RLS de `profiles`: lectura y actualización propias, lectura de perfiles que comparten grupo.
- Server Action `updateProfileAction` con validación `zod` (E.164).
- `lib/supabase/admin.ts` (`getAdminClient()`, `import 'server-only'`), `lib/supabase/database.types.ts` generado y `.env.example` actualizado.
- Reconciliar con el remoto: la migración existente tiene `profiles` con lectura abierta (`using (true)`) y sin `whatsapp_phone`.

**DoD.**

- [ ] Migración versionada de `profiles`, trigger y helpers.
- [ ] RLS probado con 2 usuarios (propio, compartido y ajeno).
- [ ] `supabase/config.toml` agregado y `supabase/.temp/` fuera de git.
- [ ] Tipos regenerados (`chore(types)` en commit aparte).
- [ ] `.env.example` con `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` y `FX_API_URL`.
- [ ] Lint y build pasan.
- [ ] Documentación actualizada.

**Rama objetivo.** `feat/phase-1-schema-migrations`.

**Estado.** Pendiente.

---

## Fase 2: Grupos, Invitaciones y Servicios con QR

### HUS-04: El líder crea un grupo

**Título y rol.** Creación de grupo. Rol: líder.

**Descripción.** Como usuario autenticado, quiero crear un grupo, para administrar los servicios compartidos con mis conocidos y convertirme en su líder.

**Criterios de aceptación.**

1. **Dado** que estoy en `/dashboard`, **cuando** envío un nombre válido en `CreateGroupForm`, **entonces** se crea el grupo con un `invite_code` único y entro a `/dashboard/groups/[groupId]`.
2. **Dado** que el grupo se creó, **cuando** reviso `group_members`, **entonces** existe una fila con mi `user_id` y `role = 'LEADER'`, creada por el trigger y no por la aplicación.
3. **Dado** que envío un nombre vacío o de más de 60 caracteres, **cuando** guardo, **entonces** veo un error de validación y no se crea nada.
4. **Dado** que tengo varios grupos, **cuando** abro `/dashboard`, **entonces** veo solo los grupos de los que soy miembro.
5. **Caso de seguridad.** **Dado** el usuario A, **cuando** intenta insertar un grupo con `owner_id` de B, **entonces** RLS rechaza la operación.

**Notas técnicas.**

- Tablas: `groups`, `group_members` (trigger de inserción del dueño como `LEADER`).
- Server Action: `createGroupAction` (`app/actions/groups.ts`). Añadir esquema `zod`.
- RLS: `INSERT` en `groups` con `owner_id = auth.uid()`. `SELECT` con `is_group_member`.
- Páginas: `/dashboard`, `components/CreateGroupForm.tsx`, `lib/groups.ts`.
- Pendiente: SQL versionado conforme al esquema objetivo (`owner_id` apunta a `profiles`, rol como enum `member_role`).

**DoD.**

- [ ] Migración versionada de `groups`, `group_members` y trigger.
- [ ] RLS probado con 2 usuarios.
- [ ] Validación `zod` en `createGroupAction`.
- [ ] Tipos regenerados.
- [ ] Lint y build pasan.
- [ ] Documentación actualizada.

**Rama objetivo.** `feat/phase-2-groups-and-services`.

**Estado.** Parcial (acción y UI existen, falta SQL versionado conforme al objetivo, validación y pruebas).

### HUS-05: Enlace de invitación y unión a un grupo

**Título y rol.** Invitación y unión. Rol: líder (comparte) y miembro (se une).

**Descripción.** Como líder, quiero compartir un enlace de invitación, para que otras personas se unan a mi grupo. Como invitado, quiero ver a qué grupo me invitan antes de unirme.

**Criterios de aceptación.**

1. **Dado** que soy líder, **cuando** abro el grupo, **entonces** veo el enlace `/join/[inviteCode]` y puedo copiarlo con `CopyInviteLink`.
2. **Dado** que abro un enlace válido sin sesión, **cuando** carga `/join/[inviteCode]`, **entonces** veo nombre del grupo, nombre del líder y número de miembros, y un botón para iniciar sesión que conserva el enlace.
3. **Dado** que tengo sesión, **cuando** confirmo la unión, **entonces** quedo como `MEMBER` y llego al grupo.
4. **Dado** que ya soy miembro, **cuando** abro el enlace de nuevo, **entonces** no se duplica mi fila ni cambia mi rol.
5. **Dado** un código inexistente, **cuando** abro el enlace, **entonces** veo un mensaje de "invitación no válida".
6. **Caso de seguridad.** **Dado** un usuario autenticado, **cuando** intenta insertar directamente en `group_members` con `role = 'LEADER'` o sin conocer el código, **entonces** RLS lo rechaza. La unión solo ocurre por la RPC o Server Action.

**Notas técnicas.**

- RPC `get_group_by_invite(p_invite_code)` devuelve `id`, `name`, `owner_name`, `member_count`. `SECURITY DEFINER`, `search_path = ''`, `EXECUTE` para `anon` y `authenticated`.
- Server Action: `joinGroupAction` (upsert en `group_id,user_id` con `ignoreDuplicates`). Objetivo: moverla a una RPC `join_group(p_invite_code)` `SECURITY DEFINER` que inserte siempre con `role = 'MEMBER'`, y eliminar la política de `INSERT` directo.
- `proxy.ts`: `/join/[inviteCode]` es pública.
- Pantallas: `app/join/[inviteCode]/page.tsx`, `components/CopyInviteLink.tsx`.
- Riesgo: el `invite_code` es un secreto de acceso. Definir longitud mínima y regeneración.

**DoD.**

- [ ] Migración versionada de la RPC y de la unión sin `INSERT` directo.
- [ ] RLS probado con 2 usuarios (miembro, no miembro y anónimo).
- [ ] Redirección posterior al login conserva `/join/[inviteCode]`.
- [ ] Tipos regenerados.
- [ ] Lint y build pasan.
- [ ] Documentación actualizada.

**Rama objetivo.** `feat/phase-2-groups-and-services`.

**Estado.** Parcial.

### HUS-06: El líder crea un servicio con precio, cupos, día de cobro y QR

**Título y rol.** Creación de servicio. Rol: líder.

**Descripción.** Como líder, quiero crear un servicio con su precio por cupo en USD, número de cupos, día de cobro, mi QR bancario y las credenciales de la cuenta, para que los miembros puedan suscribirse y pagarme.

**Criterios de aceptación.**

1. **Dado** que soy líder del grupo, **cuando** completo nombre, precio mayor a 0, cupos mayores a 0, día de cobro entre 1 y 28 y un QR válido, **entonces** se crea el servicio, se sube el QR y se guardan las credenciales.
2. **Dado** que subo un archivo que no es png, jpeg o webp, o que pesa más de 5 MB, **cuando** envío el formulario, **entonces** veo un error y no se crea el servicio.
3. **Dado** que falla el guardado después de subir el QR, **cuando** la acción termina con error, **entonces** se elimina el QR subido y no queda un servicio a medias.
4. **Dado** que ingreso día de cobro 31, **cuando** guardo, **entonces** se rechaza (el máximo es 28).
5. **Caso de seguridad.** **Dado** un miembro que no es líder, **cuando** intenta crear o modificar un servicio del grupo (por la UI o directo contra la API), **entonces** RLS lo rechaza.
6. **Caso de seguridad.** **Dado** un usuario ajeno al grupo, **cuando** pide una URL firmada del QR, **entonces** Storage la rechaza.

**Notas técnicas.**

- Tablas: `group_services` (`price_per_seat_usd numeric(10,2) CHECK > 0`, `max_seats int CHECK > 0`, `billing_day smallint CHECK 1..28`, `qr_image_path`, `is_active`) y `service_credentials` (1:1).
- Server Action: `createServiceAction` (ya sube el QR a `service-qrs` en `{user_id}/{groupId}-{uuid}.{ext}`, URLs firmadas de 1 h). Añadir `zod`.
- Bucket `service-qrs` privado. Escritura solo del líder **de ese grupo** (la migración actual permite a cualquier líder). Lectura solo de miembros del grupo.
- RLS: `INSERT`, `UPDATE` y `DELETE` en `group_services` con `is_group_leader`. CRUD de `service_credentials` solo para el líder.
- UI: `components/CreateServiceForm.tsx`.
- Pendiente: cambiar `billing_day` de 1..31 a 1..28 y agregar `is_active`.

**DoD.**

- [ ] Migración versionada de tablas, bucket y políticas de Storage.
- [ ] RLS y Storage probados con 2 usuarios (líder y miembro).
- [ ] Validación `zod` en `createServiceAction`.
- [ ] Tipos regenerados.
- [ ] Lint y build pasan.
- [ ] Documentación actualizada.

**Rama objetivo.** `feat/phase-2-groups-and-services`.

**Estado.** Parcial.

---

## Fase 3: Suscripciones flexibles, Comprobantes, Validación del Líder y Bóveda

### HUS-07: El miembro se suscribe a servicios específicos

**Título y rol.** Suscripción a servicios. Rol: miembro.

**Descripción.** Como miembro de un grupo, quiero suscribirme solo a los servicios que me interesan, respetando el número de cupos, para pagar únicamente lo que uso.

**Criterios de aceptación.**

1. **Dado** que soy miembro y el servicio tiene cupos libres, **cuando** pulso "Suscribirme", **entonces** se crea una `service_subscriptions` en `ACTIVE` y el servicio muestra un cupo menos.
2. **Dado** que el servicio ya tiene `max_seats` suscripciones `ACTIVE`, **cuando** intento suscribirme, **entonces** veo "Sin cupos disponibles" y no se crea la suscripción.
3. **Dado** que dos miembros se suscriben al mismo tiempo al último cupo, **cuando** ambas peticiones llegan a la base, **entonces** solo una se acepta.
4. **Dado** que ya tengo una suscripción `ACTIVE` al servicio, **cuando** intento suscribirme otra vez, **entonces** se rechaza por el índice único parcial.
5. **Dado** que cancelo mi suscripción, **cuando** confirmo, **entonces** pasa a `CANCELLED` con `cancelled_at`, libera el cupo y puedo suscribirme de nuevo más adelante.
6. **Caso de seguridad.** **Dado** un usuario que no pertenece al grupo del servicio, **cuando** intenta suscribirse, **entonces** la base lo rechaza.
7. **Caso de seguridad.** **Dado** el miembro A, **cuando** intenta cancelar la suscripción de B, **entonces** RLS lo rechaza.

**Notas técnicas.**

- Tabla `service_subscriptions`: `status subscription_status`, índice único parcial `(service_id, user_id) WHERE status = 'ACTIVE'`.
- Límite de cupos: función o trigger `SECURITY DEFINER` que bloquea la fila de `group_services` (`FOR UPDATE`) y cuenta las `ACTIVE` antes de insertar. Verifica además que el usuario sea miembro del grupo.
- RLS: el miembro inserta y cancela las suyas. El líder lee todas las del grupo.
- Server Actions: `subscribeToServiceAction`, `cancelSubscriptionAction`.
- UI: lista de servicios del grupo con cupos disponibles.

**DoD.**

- [ ] Migración versionada de tabla, índice, enum y control de cupos.
- [ ] RLS probado con 2 usuarios, incluida la carrera por el último cupo.
- [ ] Validación `zod` de las acciones.
- [ ] Tipos regenerados.
- [ ] Lint y build pasan.
- [ ] Documentación actualizada.

**Rama objetivo.** `feat/phase-3-subscriptions`.

**Estado.** Pendiente.

### HUS-08: El miembro ve el QR y el monto en BOB, y sube el comprobante

**Título y rol.** Pago y comprobante. Rol: miembro.

**Descripción.** Como miembro suscrito, quiero ver el QR del líder y el monto a pagar en bolivianos, y subir mi comprobante, para que el líder confirme mi pago.

**Criterios de aceptación.**

1. **Dado** que tengo un cobro `PENDING`, **cuando** abro el servicio, **entonces** veo el QR del líder (URL firmada), el monto en USD, el monto en BOB y la fecha de vencimiento.
2. **Dado** que pagué desde mi banco, **cuando** subo un comprobante png, jpeg o webp de hasta 5 MB, **entonces** el cobro pasa a `UNDER_REVIEW` y veo "En revisión".
3. **Dado** que subo un archivo de otro tipo o mayor a 5 MB, **cuando** envío, **entonces** veo un error y el estado no cambia.
4. **Dado** que mi pago fue `REJECTED`, **cuando** abro el servicio, **entonces** veo el motivo y puedo subir un nuevo comprobante, que lo devuelve a `UNDER_REVIEW`.
5. **Caso de seguridad.** **Dado** un miembro, **cuando** intenta pasar su pago directamente a `APPROVED` (por la API), **entonces** el trigger `enforce_payment_transition` lo rechaza.
6. **Caso de seguridad.** **Dado** un miembro, **cuando** intenta cambiar `amount_bob` o subir un comprobante a la carpeta de otro usuario, **entonces** la base y Storage lo rechazan.

**Notas técnicas.**

- Tablas: `payment_records` (`status`, `receipt_path`, `submitted_at`), `exchange_rates`.
- Bucket `payment-receipts` privado, ruta `{group_id}/{service_id}/{user_id}/{payment_record_id}.{ext}`. Escribe el dueño. Leen el dueño y el líder, con URL firmada.
- Server Action: `uploadReceiptAction` (valida tipo y tamaño, sube a Storage, luego `UPDATE` a `UNDER_REVIEW`). Si el `UPDATE` falla, borra el objeto subido.
- Trigger `BEFORE UPDATE` `enforce_payment_transition` (transiciones permitidas, rol y columnas inmutables).
- RLS: el miembro lee sus `payment_records` y solo mueve `PENDING|REJECTED` a `UNDER_REVIEW`.
- Lectura de tasa: `lib/exchange-rate.ts` (`getLatestUsdBobRate`). El monto en BOB de un cobro lo fija el cron al crearlo.
- Diagrama: [`payment-vault-sequence.mmd`](./docs/diagrams/payment-vault-sequence.mmd).

**DoD.**

- [ ] Migración versionada de `payment_records`, trigger, bucket y políticas.
- [ ] RLS y Storage probados con 2 usuarios (dueño y ajeno).
- [ ] Transiciones inválidas probadas contra el trigger.
- [ ] Tipos regenerados.
- [ ] Lint y build pasan.
- [ ] Documentación actualizada.

**Rama objetivo.** `feat/phase-3-receipt-upload`.

**Estado.** Pendiente.

### HUS-09: El líder aprueba o rechaza pagos con motivo

**Título y rol.** Revisión de pagos. Rol: líder.

**Descripción.** Como líder, quiero ver los comprobantes pendientes y aprobarlos o rechazarlos con un motivo, para confirmar quién pagó antes de entregar las credenciales.

**Criterios de aceptación.**

1. **Dado** que hay pagos `UNDER_REVIEW` en mi grupo, **cuando** abro la lista de pendientes, **entonces** veo miembro, servicio, monto en BOB y el comprobante con URL firmada.
2. **Dado** que el comprobante es correcto, **cuando** pulso "Aprobar", **entonces** el pago pasa a `APPROVED` y se guardan `reviewed_by` y `reviewed_at`.
3. **Dado** que el comprobante no corresponde, **cuando** pulso "Rechazar" e ingreso un motivo, **entonces** el pago pasa a `REJECTED` con `rejection_reason`.
4. **Dado** que intento rechazar sin motivo, **cuando** envío, **entonces** veo un error y el estado no cambia.
5. **Dado** un pago que ya está `APPROVED`, **cuando** intento rechazarlo, **entonces** se rechaza la transición.
6. **Caso de seguridad.** **Dado** el líder de otro grupo o un miembro común, **cuando** intenta aprobar o ver el comprobante, **entonces** RLS y Storage lo rechazan.
7. **Caso de seguridad.** **Dado** el líder, **cuando** intenta aprobar un pago que no está `UNDER_REVIEW` (por ejemplo `PENDING`), **entonces** el trigger lo rechaza.

**Notas técnicas.**

- Server Action: `reviewPaymentAction(paymentRecordId, decision, reason?)`.
- Trigger `enforce_payment_transition`: `UNDER_REVIEW` a `APPROVED|REJECTED` solo si `is_group_leader` del grupo del servicio. Exige `rejection_reason` al rechazar. Rellena `reviewed_by` y `reviewed_at` en el servidor.
- RLS: el líder lee los `payment_records` de las suscripciones de sus servicios.
- Storage: el líder lee `payment-receipts` por el primer segmento de la ruta (`group_id`).
- UI: lista de pendientes con comprobante y botones de decisión.
- Un líder que también es suscriptor de su propio servicio: decidir si puede aprobarse a sí mismo (propuesta: sí, el líder es dueño del servicio).

**DoD.**

- [ ] Políticas y trigger versionados.
- [ ] RLS y Storage probados con 2 usuarios (líder y miembro) y con un líder de otro grupo.
- [ ] Transiciones inválidas probadas.
- [ ] Tipos regenerados si cambia el esquema.
- [ ] Lint y build pasan.
- [ ] Documentación actualizada.

**Rama objetivo.** `feat/phase-3-leader-review`.

**Estado.** Pendiente.

### HUS-10: Bóveda de credenciales desbloqueada por RLS

**Título y rol.** Bóveda de credenciales. Rol: líder (administra) y miembro (consulta).

**Descripción.** Como líder, quiero guardar las credenciales del servicio y que solo las vean los miembros con pago aprobado, para no compartir contraseñas por chat. Como miembro, quiero ver las credenciales cuando mi pago esté aprobado.

**Criterios de aceptación.**

1. **Dado** que soy líder, **cuando** guardo o edito las credenciales, **entonces** se actualiza `service_credentials` y `updated_at`.
2. **Dado** que mi pago del periodo vigente está `APPROVED` y mi suscripción `ACTIVE`, **cuando** abro el servicio, **entonces** veo cuenta, contraseña, enlace e instrucciones.
3. **Dado** que mi pago está `PENDING`, `UNDER_REVIEW` o `REJECTED`, **cuando** pido las credenciales, **entonces** la consulta devuelve 0 filas y veo "Credenciales bloqueadas".
4. **Dado** que comienza un nuevo periodo y mi cobro nuevo está `PENDING`, **cuando** abro el servicio, **entonces** vuelvo a ver las credenciales bloqueadas hasta que se apruebe el pago.
5. **Dado** que cancelo mi suscripción, **cuando** pido las credenciales, **entonces** la consulta devuelve 0 filas.
6. **Caso de seguridad.** **Dado** un miembro con pago aprobado en el servicio X, **cuando** consulta las credenciales del servicio Y, **entonces** recibe 0 filas.
7. **Caso de seguridad.** **Dado** un miembro, **cuando** intenta `UPDATE` o `INSERT` en `service_credentials`, **entonces** RLS lo rechaza.

**Notas técnicas.**

- Tabla `service_credentials` (1:1 con `group_services`).
- Función `has_approved_payment(service_id)` `SECURITY DEFINER`, `search_path = ''`: suscripción `ACTIVE` del usuario y `payment_records` en `APPROVED` para el `period_start` vigente (zona `America/La_Paz`).
- RLS: CRUD completo para el líder. `SELECT` para el miembro solo si `has_approved_payment`.
- Server Actions: `upsertCredentialsAction` (líder). Lectura desde Server Component con `lib/supabase/server.ts`.
- La lectura nunca usa el cliente admin: la protección depende de RLS.
- Riesgo abierto: contraseñas en texto plano. Evaluar Supabase Vault o `pgsodium` en esta fase.
- Diagrama: [`payment-vault-sequence.mmd`](./docs/diagrams/payment-vault-sequence.mmd).

**DoD.**

- [ ] Migración versionada de `has_approved_payment` y políticas de credenciales.
- [ ] RLS probado con 2 usuarios (líder, miembro aprobado, miembro no aprobado) en todos los estados de pago.
- [ ] Decisión sobre cifrado documentada en `docs/architecture.md`.
- [ ] Tipos regenerados.
- [ ] Lint y build pasan.
- [ ] Documentación actualizada.

**Rama objetivo.** `feat/phase-3-credentials-vault`.

**Estado.** Pendiente.

---

## Fase 4: Cron de tipo de cambio, ciclo de facturación mensual y recordatorios

### HUS-11: El sistema obtiene el tipo de cambio diario

**Título y rol.** Tipo de cambio diario. Rol: sistema (cron).

**Descripción.** Como sistema, quiero obtener cada día el tipo de cambio USD a BOB y guardarlo, para calcular los montos en bolivianos de los cobros.

**Criterios de aceptación.**

1. **Dado** que Vercel Cron llama a `/api/cron/exchange-rate` con `Authorization: Bearer ${CRON_SECRET}`, **cuando** el proveedor responde una tasa válida, **entonces** se hace `upsert` en `exchange_rates` por `(base, target, rate_date)` y la ruta responde `200`.
2. **Dado** que el cron corre dos veces el mismo día, **cuando** la segunda ejecución termina, **entonces** hay una sola fila para esa fecha.
3. **Dado** que el proveedor falla o devuelve un valor no numérico o menor o igual a 0, **cuando** el handler lo detecta, **entonces** conserva la última tasa, registra el error y responde `502`.
4. **Caso de seguridad.** **Dado** una llamada sin `Authorization` o con un secreto incorrecto, **cuando** llega a la ruta, **entonces** responde `401` y no consulta al proveedor ni escribe en la base.
5. **Caso de seguridad.** **Dado** un usuario autenticado sin service role, **cuando** intenta `INSERT` o `UPDATE` en `exchange_rates`, **entonces** RLS lo rechaza.

**Notas técnicas.**

- Ruta: `app/api/cron/exchange-rate/route.ts` (`GET`). Horario `0 12 * * *` UTC (08:00 en Bolivia).
- Usa `getAdminClient()` (`lib/supabase/admin.ts`) y variables `CRON_SECRET` y `FX_API_URL`.
- Proveedor tipo Cucu. El endpoint exacto y su formato de respuesta están pendientes de verificar. Se aísla en una función `fetchUsdBobRate()` para poder cambiarlo.
- `exchange_rates` tiene `UNIQUE(base, target, rate_date)` y `source`.
- `vercel.json` con las entradas de `crons`.
- `proxy.ts` debe excluir `/api/cron` para que Vercel Cron no sea redirigido a `/auth/login`.
- Diagrama: [`exchange-rate-cron-sequence.mmd`](./docs/diagrams/exchange-rate-cron-sequence.mmd).

**DoD.**

- [ ] Ruta, `vercel.json` y exclusión en `proxy.ts` implementados.
- [ ] Prueba manual con `curl` con y sin `CRON_SECRET`.
- [ ] Endpoint del proveedor verificado y documentado.
- [ ] Migración de `exchange_rates` versionada (si cambia).
- [ ] Lint y build pasan.
- [ ] Documentación actualizada.

**Rama objetivo.** `feat/phase-4-exchange-rate-cron`.

**Estado.** Pendiente.

### HUS-12: El sistema genera los cobros mensuales y el líder envía recordatorios por WhatsApp

**Título y rol.** Ciclo de facturación y recordatorios. Rol: sistema (cron) y líder.

**Descripción.** Como sistema, quiero crear cada mes los cobros de cada suscripción activa en su día de cobro. Como líder, quiero enviar recordatorios por WhatsApp a quienes no han pagado, para cobrar a tiempo sin escribir cada mensaje a mano.

**Criterios de aceptación.**

1. **Dado** que hoy (zona `America/La_Paz`) coincide con el `billing_day` de un servicio, **cuando** corre `/api/cron/billing-cycle`, **entonces** se crea un `payment_records` en `PENDING` por cada suscripción `ACTIVE`, con `period_start`, `due_date`, `amount_usd` y `amount_bob = amount_usd × tasa del día`.
2. **Dado** que el cron corre dos veces el mismo día, **cuando** termina la segunda ejecución, **entonces** no hay cobros duplicados (`ON CONFLICT (subscription_id, period_start) DO NOTHING`).
3. **Dado** que no hay tasa para hoy, **cuando** corre el cron, **entonces** usa la última tasa disponible y deja registrado su `exchange_rate_id`.
4. **Dado** que una suscripción está `CANCELLED`, **cuando** corre el cron, **entonces** no se le genera cobro.
5. **Dado** que soy líder y un miembro tiene un cobro `PENDING` o `REJECTED`, **cuando** pulso "Recordar por WhatsApp", **entonces** se abre `https://wa.me/<whatsapp_phone>?text=<mensaje codificado>` con el servicio, el monto en BOB y la fecha límite.
6. **Dado** que el miembro no tiene `whatsapp_phone`, **cuando** miro la lista, **entonces** el botón aparece deshabilitado con una indicación.
7. **Caso de seguridad.** **Dado** una llamada sin el `Bearer ${CRON_SECRET}` correcto, **cuando** llega a `/api/cron/billing-cycle`, **entonces** responde `401` y no crea cobros.
8. **Caso de seguridad.** **Dado** un miembro que no es líder, **cuando** intenta ver los teléfonos de otros miembros, **entonces** solo accede a los permitidos por la RLS de `profiles` y la UI de recordatorios no se le muestra.

**Notas técnicas.**

- Ruta: `app/api/cron/billing-cycle/route.ts` (`GET`). Horario `0 13 * * *` UTC (09:00 en Bolivia). Usa `getAdminClient()`.
- Cálculo de periodo: `period_start` es el día `billing_day` del mes actual si hoy es mayor o igual, si no del mes anterior. Zona `America/La_Paz`.
- Los cobros se insertan solo con service role. Los usuarios no pueden insertar `payment_records`.
- Recordatorios: función `buildWhatsappReminderUrl()` con `encodeURIComponent`. Sin API de mensajería.
- UI: lista de cobros del líder con botón por miembro.
- Diagrama de estados: [`payment-status-state.mmd`](./docs/diagrams/payment-status-state.mmd).

**DoD.**

- [ ] Ruta y `vercel.json` implementados.
- [ ] Idempotencia probada (dos ejecuciones el mismo día).
- [ ] Prueba del cálculo de `period_start` en límites de mes y zona horaria.
- [ ] RLS probado con 2 usuarios en `payment_records`.
- [ ] Tipos regenerados si cambia el esquema.
- [ ] Lint y build pasan.
- [ ] Documentación actualizada.

**Rama objetivo.** `feat/phase-4-billing-cycle` y `feat/phase-4-whatsapp-reminders`.

**Estado.** Pendiente.

## 6. Riesgos y decisiones abiertas

| # | Tema | Descripción | Acción propuesta |
| --- | --- | --- | --- |
| 1 | Deriva entre el esquema remoto y el repositorio | La migración del repo se escribió con supuestos sobre un esquema remoto y difiere del objetivo (ver [arquitectura](./docs/architecture.md#migración-existente-y-diferencias-con-el-esquema-objetivo)). Además, el remoto puede tener cambios hechos desde el panel. | En la Fase 1, comparar con `supabase db diff` o `supabase db pull`, y reconciliar con migraciones incrementales. |
| 2 | Proveedor de tipo de cambio | No está confirmado el proveedor (tipo Cucu), ni su endpoint, formato, límites o términos de uso. | Verificar antes de la Fase 4. Aislar la llamada en una función reemplazable. |
| 3 | Credenciales en texto plano | `service_credentials.account_password` no está cifrada. | Evaluar Supabase Vault o `pgsodium` en la Fase 3. Mientras tanto, RLS estricta. |
| 4 | `billing_day` limitado a 1..28 | Evita meses cortos, pero un líder con cobro el día 30 o 31 no puede usarlo. | Aceptado para el MVP. Revisar con usuarios reales. |
| 5 | Zona horaria | El servidor corre en UTC y el negocio opera en `America/La_Paz` (UTC-4, sin horario de verano). Un cálculo en UTC puede caer un día antes o después. | Calcular fechas con la zona `America/La_Paz` y probar los límites de día. |
| 6 | Límites de Vercel Cron en Hobby | Solo una ejecución diaria por cron y sin precisión de minuto (puede ejecutarse dentro de la hora programada). | Diseñar los handlers idempotentes y tolerantes a retrasos. Subir de plan si hace falta mayor frecuencia. |
| 7 | `proxy.ts` y `/api/cron/*` | El `matcher` actual cubre `/api/cron/*`, y el proxy redirige a `/auth/login` a quien no tenga sesión. | Excluir `/api/cron` del proxy en la Fase 4. |
| 8 | Rama de integración `dev` vs `develop` | Existía `dev` (local y remota) con el trabajo más reciente. La convención del proyecto es `develop`, que se creó a partir de `dev`. | Decisión del dueño: retirar `dev` cuando se confirme el remoto. Ver [git-workflow](./docs/git-workflow.md). |
| 9 | Archivos locales de la CLI en git | `supabase/.temp/` está versionado (incluye `linked-project.json`). | Agregar a `.gitignore` en la Fase 1. |
| 10 | Seguridad del enlace de invitación | Quien tenga el `invite_code` puede unirse. | Entropía suficiente y opción de regenerar el código. Evaluar aprobación del líder. |
| 11 | Sin pruebas automatizadas | Las pruebas de RLS son manuales. | Evaluar pruebas SQL (`pgTAP`) o scripts con dos usuarios en la Fase 2 o 3. |

## 7. Variables de entorno

Solo nombres. Los valores van en `.env.local` (no versionado) y en la configuración de Vercel.

| Variable | Propósito | Exposición | En `.env.example` |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | URL del proyecto Supabase. | Pública | Sí |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Clave publishable (sujeta a RLS). | Pública | Sí |
| `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_SECRET` | Secreto del cliente OAuth de Google. | Solo servidor | Sí |
| `SUPABASE_SERVICE_ROLE_KEY` | Clave service role para `getAdminClient()`. Omite RLS. | Solo servidor | No (falta) |
| `CRON_SECRET` | Secreto que autentica las llamadas de Vercel Cron a `/api/cron/*`. | Solo servidor | No (falta) |
| `FX_API_URL` | URL del proveedor de tipo de cambio USD a BOB. | Solo servidor | No (falta) |
