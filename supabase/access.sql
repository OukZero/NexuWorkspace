-- Quién puede usar Nexu. Ejecútalo una vez en Supabase → SQL Editor.
create table if not exists public.app_access (
  user_id uuid primary key references auth.users (id) on delete cascade,
  active boolean not null default true,
  expires_at timestamptz,
  note text not null default '',
  created_at timestamptz not null default now()
);

alter table public.app_access enable row level security;
-- según la configuración del proyecto las tablas nuevas no traen permisos: con sesión se puede leer (la política limita a tu fila)
grant select on public.app_access to authenticated;

-- Cada persona solo puede LEER su fila. Sin políticas de insert/update/delete, la lista solo la cambias tú (panel o SQL).
drop policy if exists "ves tu propio acceso" on public.app_access;
create policy "ves tu propio acceso" on public.app_access for select to authenticated using (auth.uid() = user_id);

-- DAR ACCESO (la persona ya tiene que tener cuenta, por ejemplo la de Social):
--   insert into public.app_access (user_id, note)
--   select id, 'nombre' from auth.users where email = 'correo@ejemplo.com'
--   on conflict (user_id) do update set active = true, expires_at = null;

-- QUITAR ACCESO:
--   update public.app_access set active = false
--   where user_id = (select id from auth.users where email = 'correo@ejemplo.com');
