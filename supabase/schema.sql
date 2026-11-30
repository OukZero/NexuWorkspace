-- Esquema del apartado social. Pégalo en Supabase > SQL Editor > Run (se puede ejecutar más de una vez).

-- Perfil público de cada usuario (el nombre que ven los demás)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  created_at timestamptz not null default now()
);

-- Publicaciones del feed
create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists posts_created_idx on public.posts (created_at desc);

-- Al registrarse se crea el perfil con el nombre que viene en los metadatos
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, name)
  values (new.id, coalesce(nullif(left(new.raw_user_meta_data->>'name', 40), ''), split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- Reglas de acceso (RLS): sin ellas cualquiera con la clave pública podría leer o borrar todo
alter table public.profiles enable row level security;
alter table public.posts enable row level security;

drop policy if exists "perfiles visibles para usuarios con sesión" on public.profiles;
create policy "perfiles visibles para usuarios con sesión" on public.profiles for select to authenticated using (true);
drop policy if exists "editas solo tu perfil" on public.profiles;
create policy "editas solo tu perfil" on public.profiles for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "feed visible para usuarios con sesión" on public.posts;
create policy "feed visible para usuarios con sesión" on public.posts for select to authenticated using (true);
drop policy if exists "publicas solo como tú" on public.posts;
create policy "publicas solo como tú" on public.posts for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists "borras solo lo tuyo" on public.posts;
create policy "borras solo lo tuyo" on public.posts for delete to authenticated using (auth.uid() = user_id);

-- Permisos de tabla para usuarios con sesión (sin esto: «permission denied for table»). RLS sigue limitando las filas.
grant usage on schema public to authenticated;
grant select, update on public.profiles to authenticated;
grant select, insert, delete on public.posts to authenticated;

-- Perfiles de cuentas creadas antes del disparador (sin perfil no se puede publicar)
insert into public.profiles (id, name)
select u.id, coalesce(nullif(left(u.raw_user_meta_data->>'name', 40), ''), split_part(u.email, '@', 1))
from auth.users u
on conflict (id) do nothing;

-- La app también crea tu perfil si falta
grant insert on public.profiles to authenticated;
drop policy if exists "creas solo tu perfil" on public.profiles;
create policy "creas solo tu perfil" on public.profiles for insert to authenticated with check (auth.uid() = id);

-- Oficina compartida de la plaza: una sola fila que edita todo el equipo
create table if not exists public.plaza_layout (
  id int primary key check (id = 1),
  obj text[] not null,
  floor text[] not null,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
-- orientación de las sillas (se añade a las instalaciones anteriores)
alter table public.plaza_layout add column if not exists rot text[];
alter table public.plaza_layout enable row level security;
drop policy if exists "oficina visible" on public.plaza_layout;
create policy "oficina visible" on public.plaza_layout for select to authenticated using (true);
drop policy if exists "oficina creada por el equipo" on public.plaza_layout;
create policy "oficina creada por el equipo" on public.plaza_layout for insert to authenticated with check (auth.uid() = updated_by);
drop policy if exists "oficina editada por el equipo" on public.plaza_layout;
create policy "oficina editada por el equipo" on public.plaza_layout for update to authenticated using (true) with check (auth.uid() = updated_by);
grant select, insert, update on public.plaza_layout to authenticated;

-- Plaza en tiempo real: canal privado, solo usuarios con sesión pueden leer y escribir presencia
drop policy if exists "plaza lectura" on realtime.messages;
create policy "plaza lectura" on realtime.messages for select to authenticated using (true);
drop policy if exists "plaza escritura" on realtime.messages;
create policy "plaza escritura" on realtime.messages for insert to authenticated with check (true);
