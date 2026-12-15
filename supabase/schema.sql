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
-- estado de las luces de las zonas comunes ("x,y|1|marca" o "zN|0|marca"): sobrevive a que todos se desconecten
alter table public.plaza_layout add column if not exists lights text[];
alter table public.plaza_layout enable row level security;
drop policy if exists "oficina visible" on public.plaza_layout;
create policy "oficina visible" on public.plaza_layout for select to authenticated using (true);
drop policy if exists "oficina creada por el equipo" on public.plaza_layout;
create policy "oficina creada por el equipo" on public.plaza_layout for insert to authenticated with check (auth.uid() = updated_by);
drop policy if exists "oficina editada por el equipo" on public.plaza_layout;
create policy "oficina editada por el equipo" on public.plaza_layout for update to authenticated using (true) with check (auth.uid() = updated_by);
grant select, insert, update on public.plaza_layout to authenticated;

-- Copia de la distribución actual de la oficina (muebles, suelos y orientaciones; 28 filas, con salón y cocina). Solo se inserta si no hay ninguna,
-- así que volver a ejecutar este archivo no pisa los cambios. Para restaurarla: delete from public.plaza_layout; y ejecutar de nuevo.
insert into public.plaza_layout (id, obj, floor, rot) values (1,
  array[
    'EEQQQQkRE##NNkR#NNkR#NNR#NN#######',
    '.F....BBA#.TT.#.UU.#.TT.#WW.#peeeb',
    '.........#.CC.#.CC.#.CC.#HH.#c...c',
    '.4......V#GOOG#GOOG#GOOG#OOG#..CC.',
    '...CCC...#.........0A...l...#..MM.',
    '.Z.MMM...#....P.............#..CC.',
    '...CCC...O..................O.....',
    '.........O..................O.....',
    '.........#..................#.....',
    '....X....######O####ttOOttttt.....',
    '.........#X.......d.t...56.2t..CC.',
    '..WW.UU..#..ga......t.......t..MM.',
    '..HH.JJ..#..g...BBBAt..C..JKt..CC.',
    '.........#.......S..t.C&..JKt.....',
    '.A......L#.....S...St.....JKtZ...A',
    '.........#.....S.I.St.....JKt.....',
    '.........#.....^...^t....KKKt.....',
    '.Z.....BB#s.........t......Pt.....',
    '...CCC...######O#N####OO#G##Gu...p',
    '...MMM...G..................#..Z..',
    '...CCC...O..................#.....',
    '.......F.O.........F.......A#.....',
    '#OO###OO##rOOR#OOjj#OO##rOO##.....',
    'u..##A..B#....#..BX#..A#....#.....',
    'a...#S..q#S..b#....#...#S..p#u...p',
    'h.CW#S...#S...#I..Z#..U#S..I#..Z..',
    'c.CW#.C..#...H#IH.S#..C#..HI#.....',
    'XsgK#TTTL#XgDD#I.qS#L..#X.qI#.....'
  ],
  array[
    '..................................',
    'wwwwwwwww....................ggggg',
    'wwwwwwwww....................wwwww',
    'wwrrrrrww....................wwwww',
    'wwrrrrrww.rrrrrrrrrrrrrrrrrr.wwwww',
    'wwrrrrrww.rrrrrrrrrrrrrrrrrr.wwwww',
    'wwrrrrrww....................wwwww',
    'wwrrrrrww....................wwwww',
    'wwwwwwwww....................wwwww',
    'wwwwwwwww....................wwwww',
    'wwwwwwwww............ccccccc.wwwww',
    'wwwwwwwww...r.uuuuuu.ccccccc.wwwww',
    'wwwwwwwww...ruuuuuuurccccccc.wwwww',
    'wwwwwwwww...ruuuuuuurccccccc.wwwww',
    'wwwwwwwww...ruuuuuuurccccccc.wwwww',
    'wwwwwwwww...ruuuuuuurccccccc.wwwww',
    'wwwwwwwww...ruuuuuuurccccccc.ggggg',
    'wwrrrrrww...ruuuuuuurccccccc.ggggg',
    'wwrrrrrww....................ggggg',
    'wwrrrrrww....................ggggg',
    'wwrrrrrww....................ggggg',
    'wwrrrrrww....................ggggg',
    '.............................ggggg',
    'wwww.rrrr.wwww.rrrrwwww.rrrr.ggggg',
    'wwww.rrrr.wwww.rrrrwwww.rrrr.ggggg',
    'wwww.rrrr.wwww.rrrrwwww.rrrr.ggggg',
    'wwww.rrrr.wwww.rrrrwwww.rrrr.ggggg',
    'wwww.rrrr.wwww.rrrrwwww.rrrr.ggggg'
  ],
  array[
    '...........vv...vv................',
    '..................................',
    '..................................',
    '...........cc........cc..cc.......',
    '..................................',
    '..................................',
    '............................c.....',
    '............................c.....',
    '..................................',
    '..........ffrffMffff..GG..k.......',
    '..................................',
    '..................................',
    '.......................d...3......',
    '......................r....3......',
    '...............3...1.......3......',
    '...............3.ķ.1......33......',
    '.........................223......',
    '..................................',
    '...............M......GG..........',
    '..................................',
    '.........b........................',
    '.........b........................',
    '......c.....c.............c.......',
    '..................................',
    '.....3....3.............3.........',
    '..rȰ.3....3.............3..ķ......',
    '..rȰ..d........āl.1........Ĕ......',
    '.....AAA....ųĞ.ŋ..1........ķ......'
  ]
) on conflict (id) do nothing;

-- Administradores: pueden quitar la oficina a cualquiera. Desde la app solo se puede leer; se añaden a mano aquí:
--   insert into public.plaza_admins select id from auth.users where email = 'correo@ejemplo.com';
create table if not exists public.plaza_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.plaza_admins enable row level security;
drop policy if exists "ves si eres admin" on public.plaza_admins;
create policy "ves si eres admin" on public.plaza_admins for select to authenticated using (auth.uid() = user_id);
revoke all on public.plaza_admins from anon, authenticated;
grant select on public.plaza_admins to authenticated;

-- Oficinas con dueño: una por habitación y una por persona; guarda la mascota para verla cuando el dueño no está
create table if not exists public.plaza_offices (
  room int primary key check (room between 1 and 10),
  owner_id uuid not null unique references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  pet jsonb check (pg_column_size(pet) < 1000),
  claimed_at timestamptz not null default now()
);
-- migración: ampliar el rango de habitaciones (1–6 → 1–10) en tablas ya creadas
alter table public.plaza_offices drop constraint if exists plaza_offices_room_check;
alter table public.plaza_offices add constraint plaza_offices_room_check check (room between 1 and 10);
alter table public.plaza_offices enable row level security;
drop policy if exists "oficinas visibles" on public.plaza_offices;
create policy "oficinas visibles" on public.plaza_offices for select to authenticated using (true);
drop policy if exists "reclamas solo para ti" on public.plaza_offices;
create policy "reclamas solo para ti" on public.plaza_offices for insert to authenticated with check (auth.uid() = owner_id);
drop policy if exists "editas solo tu oficina" on public.plaza_offices;
create policy "editas solo tu oficina" on public.plaza_offices for update to authenticated using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
drop policy if exists "la quita su dueño o un admin" on public.plaza_offices;
create policy "la quita su dueño o un admin" on public.plaza_offices for delete to authenticated
  using (auth.uid() = owner_id or exists (select 1 from public.plaza_admins a where a.user_id = auth.uid()));
grant select, insert, update, delete on public.plaza_offices to authenticated;

-- Plaza en tiempo real: canal privado, solo usuarios con sesión pueden leer y escribir presencia
drop policy if exists "plaza lectura" on realtime.messages;
create policy "plaza lectura" on realtime.messages for select to authenticated using (true);
drop policy if exists "plaza escritura" on realtime.messages;
create policy "plaza escritura" on realtime.messages for insert to authenticated with check (true);
