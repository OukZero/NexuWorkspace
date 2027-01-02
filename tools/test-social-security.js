// Hito 14: comprobaciones ESTÁTICAS de la autorización de Social (supabase/schema.sql y el cliente).
// No sustituyen a una prueba contra Postgres: ver docs/NEXU-HITO-14-SECURITY.md.
const { test } = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n')
const sql = read('supabase/schema.sql').replace(/--.*$/gm, '')
const tables = [...sql.matchAll(/create table(?: if not exists)? public\.(\w+)/g)].map((m) => m[1])
const policies = [...sql.matchAll(/create policy "([^"]+)" on ([\w.]+) for (\w+) to (\w+)([\s\S]*?);/g)].map(([, name, table, op, role, body]) => ({ name, table, op, role, body }))
// reglas que solo dejan ver la propia fila: no dependen de ser miembro
const OWN_ROW = ['public.social_members', 'public.plaza_admins']

test('todas las tablas tienen seguridad por filas', () => {
  assert.ok(tables.length >= 5)
  for (const t of tables) assert.match(sql, new RegExp(`alter table public\\.${t} enable row level security`), t)
})

test('ninguna regla es abierta y todas exigen ser miembro o dueño de la fila', () => {
  assert.ok(policies.length >= 14)
  for (const p of policies) {
    assert.equal(p.role, 'authenticated', p.name)
    assert.doesNotMatch(p.body, /(using|check)\s*\(\s*true\s*\)/, p.name)
    if (OWN_ROW.includes(p.table)) assert.match(p.body, /auth\.uid\(\) = user_id/, p.name)
    else assert.match(p.body, /can_use_social\(\)/, p.name)
  }
})

test('en las escrituras de datos personales se comprueba además la propiedad', () => {
  for (const p of policies.filter((x) => ['public.profiles', 'public.posts', 'public.plaza_offices'].includes(x.table) && x.op !== 'select'))
    assert.match(p.body, /auth\.uid\(\) = (id|user_id|owner_id)/, p.name)
})

test('el canal en tiempo real queda limitado a la plaza', () => {
  const rt = policies.filter((p) => p.table === 'realtime.messages')
  assert.equal(rt.length, 2)
  for (const p of rt) assert.match(p.body, /realtime\.topic\(\) = 'plaza'/)
})

test('nadie se habilita a sí mismo y la siembra de cuentas existentes ocurre una sola vez', () => {
  assert.doesNotMatch(sql, /grant [^;]*(insert|update|delete)[^;]*public\.(social_members|plaza_admins|app_access)/)
  assert.doesNotMatch(sql, /create policy[^;]*on public\.social_members for (insert|update|delete|all)/)
  assert.equal(sql.match(/insert into public\.social_members/g).length, 1)
  assert.match(sql, /if to_regclass\('public\.social_members'\) is null then[\s\S]*insert into public\.social_members/)
  assert.doesNotMatch(sql, /grant [^;]*to anon/)
})

test('el cliente no ofrece registro ni lleva la clave escrita en Social', () => {
  for (const f of ['src/main/features/social/ipc.ts', 'src/renderer/src/components/plaza/SocialView.tsx', 'src/shared/types.ts'])
    assert.doesNotMatch(read(f), /signUp/, f)
  assert.doesNotMatch(read('src/main/features/social/ipc.ts'), /sb_publishable_|supabase\.co/)
})

test('ninguna clave de servicio en el cliente', () => {
  assert.doesNotMatch(read('resources/auth.config.json'), /service_role|sb_secret_/)
})
