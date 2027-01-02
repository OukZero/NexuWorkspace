# Acceso solo para usuarios autorizados (Supabase) y actualizaciones privadas

Estado: implementado y probado con servidores **simulados**. **Apagado** (`enabled: false`) hasta completar estos pasos.

## Puesta en marcha
1. **Lista de autorizados.** Supabase → SQL Editor → ejecuta `supabase/access.sql`.
2. **Date acceso a ti primero** (con el correo de tu cuenta de Social):
   ```sql
   insert into public.app_access (user_id, note)
   select id, 'yo' from auth.users where email = 'TU-CORREO'
   on conflict (user_id) do update set active = true, expires_at = null;
   ```
   Comprueba que dice `INSERT 0 1`. Si dice `0 0`, esa cuenta no existe todavía.
3. **Token de GitHub** *fine-grained*: solo el repositorio `NexuWorkspace`, permiso **Contents: Read-only**. Anota cuándo caduca.
4. **Edge Function.** Con el CLI de Supabase:
   ```powershell
   npx supabase login
   ```
   ```powershell
   npx supabase functions deploy updates --project-ref gihxzjqsijdlkalndkbc --no-verify-jwt
   ```
   `--no-verify-jwt`: la función valida la sesión ella misma.
   El token se pone como secreto `GITHUB_TOKEN` en el panel (Edge Functions → Secrets), no en el repositorio.
5. **Activar:** en `resources/auth.config.json`, `"enabled": true`. Abre la app y entra con tu cuenta.
6. **Publicar** una versión con número mayor (`npm run release`).
7. **Hacer privado** el repositorio, cuando lo anterior funcione.

## Orden importante
Las copias ya instaladas buscan actualizaciones directamente en GitHub. Dejan de recibirlas al hacer privado el
repositorio salvo que antes hayan instalado una versión con este cambio (o se les pase el instalador nuevo).

## Cómo se comporta
- Sin sesión o sin autorización no se usa la app. Registrarse en Social no da acceso.
- Se vuelve a comprobar al abrir, al despertar el equipo y como mucho cada hora.
- Sin conexión: 7 días desde la última comprobación correcta.
- La sesión se guarda cifrada (DPAPI).
- En la app instalada las variables de entorno no cambian el servidor de acceso.

## Límites
- Es una app de escritorio: alguien con conocimientos puede modificarla y saltarse la pantalla de acceso. Protege de
  verdad lo que está en el servidor (aquí, las descargas).
- Las tablas de Social **no** consultan todavía `app_access`: cualquiera con cuenta puede seguir usando Social desde otro cliente.
- Crear cuentas: desde Social o en Supabase → Authentication → Users. La pantalla de acceso no tiene registro.
- «Olvidé mi contraseña» usa el código por correo que ya está configurado para Social.
- Para apagarlo todo: `"enabled": false` y publicar una versión.

## Pruebas
`node tools/test-access.js` (cliente y función) y `tests/e2e/access.spec.ts` (pantalla de acceso en la app).
