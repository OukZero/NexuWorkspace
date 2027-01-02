# Hito 14 — Seguridad de Nexu Social

Fecha: 02-01-2027. Estado en una línea: **cambios locales hechos; en producción NO se ha aplicado nada y el registro sigue abierto.**

## 1. Estado de producción (comprobado, solo lectura)

| Comprobación | Resultado |
|---|---|
| `GET /auth/v1/settings` → `disable_signup` | `false` (**registro abierto**) |
| Lectura anónima de `profiles`, `posts`, `plaza_layout`, `plaza_offices`, `plaza_admins`, `app_access` | 401 en todas |
| Políticas desplegadas | No verificables sin acceso al proyecto |

## 2. Lo que tienes que hacer (en este orden)

1. Supabase → Authentication → Sign In / Providers → desactivar **Allow new users to sign up**.
2. SQL Editor: ejecutar `supabase/access.sql` (si no está) y después `supabase/schema.sql`.
3. Revisar quién quedó habilitado (el registro estuvo abierto):
   `select u.email, u.created_at, m.active from public.social_members m join auth.users u on u.id = m.user_id order by u.created_at;`
4. Verificar: `disable_signup` debe ser `true`, y
   `select tablename, policyname, cmd, qual, with_check from pg_policies where schemaname in ('public','realtime') order by 1,2;`
   no debe mostrar ningún `true` suelto. Revisa también si hay tablas que no estén en el repositorio.

> El SQL **no se ha ejecutado contra ningún Postgres** (no hay uno local ni proyecto de prueba). Pruébalo primero en un proyecto de prueba si puedes.

## 3. Autorización

Una sola función, `public.can_use_social()`, usada por todas las políticas:

- Si la persona está en `app_access`, manda esa fila (retirarla de la app la retira de Social).
- Si no, vale `social_members`.
- La primera ejecución incluye en `social_members` las cuentas con correo confirmado que ya existían; las posteriores no entran solas, **aunque el interruptor de registro siguiera encendido**.
- Nadie puede escribir en `social_members`, `plaza_admins` ni `app_access` desde la app.

Habilitar o retirar (no borra cuentas ni datos): instrucciones en los comentarios de `schema.sql`. Es la base para un futuro sistema de invitaciones.

## 4. Reglas por recurso

| Recurso | Leer | Escribir |
|---|---|---|
| `profiles` | la propia, o miembro | crear/editar solo la propia, siendo miembro |
| `posts` | miembros | crear/borrar solo lo propio, siendo miembro |
| `plaza_layout` | miembros | miembros (oficina compartida: es el requisito) |
| `plaza_offices` | miembros | cada uno la suya; borrar: dueño o admin |
| `plaza_admins`, `social_members` | solo tu fila | nadie desde la app |
| Canal `plaza` (tiempo real) | miembros, solo ese tema | miembros, solo ese tema |
| Sin sesión | nada | nada |

No hay datos públicos intencionales.

## 5. Cambios en la app

- Quitados el formulario y el canal `social:signUp`; la pantalla dice que el registro está temporalmente deshabilitado.
- Entrar y recuperar contraseña siguen igual.
- Una cuenta no habilitada recibe un mensaje claro (la decisión la toma la base, no la app).
- URL y clave publishable salen de `resources/auth.config.json`, una sola vez. No hay claves de servicio en el cliente.

## 6. Sesiones

Siguen siendo dos (acceso a la app y Social): unificarlas es de Nexu ID. Se corrigió su efecto peor: **cerrar sesión en la app no cerraba Social**, así que la siguiente persona en el equipo heredaba la cuenta. Ahora se cierra la de este equipo.

## 7. Pruebas

- `tools/test-social-security.js` (7): **estáticas** sobre el SQL y el cliente. No prueban el comportamiento de RLS.
- `tests/e2e/social-signup.spec.ts`: la pantalla no ofrece registro.
- **No probado:** acceso propio/ajeno contra una base real, ni login de cuentas existentes contra Supabase.

## 8. Riesgos pendientes

- Registro abierto hasta que hagas el paso 1 (y sin el paso 2, cualquier cuenta sigue viendo todo).
- Los mensajes «privados», la señalización de llamadas y los combates van por el canal común y se filtran en cada cliente: **entre miembros no son confidenciales**.
- Cualquier miembro puede cambiar el plano y las luces.
- Los clientes 1.0.52 ya instalados siguen mostrando «Regístrate»; fallará al cerrar el interruptor.
- El repositorio de GitHub sigue público.
