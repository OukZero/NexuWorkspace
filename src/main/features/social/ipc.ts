import { app, BrowserWindow, desktopCapturer, safeStorage } from 'electron'
import fs from 'fs'
import path from 'path'
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'
import { PET_HATS, PET_KINDS, PET_MODES, PET_NECKS, PET_STATES, PET_WEARS } from '../../../shared/types'

/** Solo se aceptan prendas conocidas (lo que llega de otros clientes no es de fiar). */
const okPart = (list: Array<[string, string]>, v: unknown): string | undefined => (typeof v === 'string' && v !== 'ninguno' && list.some(([id]) => id === v) ? v : undefined)
import type { PresenceStatus, SocialMedia, SocialPeer, SocialPet, SocialPost, SocialStatus, TeamCharacter } from '../../../shared/types'
import { applyPlazaLayout, PLAZA_COLS, PLAZA_ROWS, PLAZA_SPAWN } from '../../../shared/plazaMap'
import { api } from '../../api'
import { supabaseConfig } from '../../auth'
import { getDb } from '../../db'
import { emitSocial, socialWindow } from '../../windows'
import { notify } from '../../notify'
import { activeEntry } from '../time/timer'
import { setShareSource } from '../meetings/service'
import { askClaude } from '../ai/summary'

// La clave «publishable» es pública por diseño: la seguridad real la dan las reglas RLS de supabase/schema.sql.
let client: SupabaseClient | null = null

/** La sesión se guarda en disco, cifrada con el almacén del sistema cuando está disponible. */
const storage = {
  file: (): string => path.join(app.getPath('userData'), 'social-session.bin'),
  read(): Record<string, string> {
    try {
      const raw = fs.readFileSync(this.file())
      const txt = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(raw) : raw.toString('utf8')
      return JSON.parse(txt) as Record<string, string>
    } catch {
      return {}
    }
  },
  write(data: Record<string, string>): void {
    const txt = JSON.stringify(data)
    fs.writeFileSync(this.file(), safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(txt) : Buffer.from(txt, 'utf8'))
  },
  getItem(k: string): string | null {
    return this.read()[k] ?? null
  },
  setItem(k: string, v: string): void {
    this.write({ ...this.read(), [k]: v })
  },
  removeItem(k: string): void {
    const d = this.read()
    delete d[k]
    this.write(d)
  }
}

function sb(): SupabaseClient {
  const { url, key } = supabaseConfig() // misma configuración que el acceso a la app (resources/auth.config.json)
  // el SDK solo se carga si se usa Social
  const { createClient } = require('@supabase/supabase-js') as typeof import('@supabase/supabase-js')
  client ??= createClient(url, key, {
    auth: { storage: { getItem: (k) => storage.getItem(k), setItem: (k, v) => storage.setItem(k, v), removeItem: (k) => storage.removeItem(k) }, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false }
  })
  return client
}

/** Mensajes de Supabase en español para los fallos habituales. */
function fail(message: string): Error {
  const m = message.toLowerCase()
  if (m.includes('invalid login')) return new Error('Correo o contraseña incorrectos.')
  if (m.includes('email not confirmed')) return new Error('Falta confirmar tu correo: abre el enlace que te enviamos y vuelve a entrar.')
  if (m.includes('expired') || m.includes('otp') || m.includes('token has')) return new Error('El código no es válido o caducó. Pide uno nuevo.')
  if (m.includes('already registered')) return new Error('Ese correo ya tiene una cuenta. Inicia sesión.')
  if (m.includes('password should be')) return new Error('La contraseña es demasiado corta (mínimo 6 caracteres).')
  if (m.includes('rate limit')) return new Error('Demasiados intentos. Espera unos minutos.')
  if (m.includes('fetch failed') || m.includes('network')) return new Error('Sin conexión con el servidor social.')
  return new Error(message)
}

async function status(): Promise<SocialStatus> {
  const { data } = await sb().auth.getSession()
  const u = data.session?.user
  if (!u) return { signedIn: false }
  return { signedIn: true, id: u.id, email: u.email, name: String(u.user_metadata?.['name'] ?? u.email?.split('@')[0] ?? '') }
}

async function requireUser(): Promise<string> {
  const s = await status()
  if (!s.id) throw new Error('Inicia sesión en el apartado social.')
  return s.id
}

interface Row {
  id: string
  user_id: string
  body: string
  created_at: string
  profiles: { name: string } | { name: string }[] | null
}

function toPost(r: Row, me: string): SocialPost {
  const p = Array.isArray(r.profiles) ? r.profiles[0] : r.profiles
  return { id: r.id, userId: r.user_id, author: p?.name || 'Anónimo', body: r.body, createdAt: r.created_at, mine: r.user_id === me }
}

const SELECT = 'id, user_id, body, created_at, profiles(name)'

/** Plaza: presencia en tiempo real (canal privado de Supabase Realtime, solo para usuarios con sesión). */
let room: RealtimeChannel | null = null
let pos = { ...PLAZA_SPAWN }
let meId = ''
let meStyle = 'clasico'
let mePet: SocialPet | undefined
let mePetKnown = false
let meRoom: number | undefined
let meRoomAt = 0
let trackTimer: NodeJS.Timeout | undefined
let taskTimer: NodeJS.Timeout | undefined
let watchTimer: NodeJS.Timeout | undefined
let meStatus: PresenceStatus = 'disponible'
let shareTask = false
let meSit = false
let meMedia: SocialMedia = {}
let lastTask = ''
const STYLES = ['clasico', 'chibi', 'plano', 'pixel', 'kawaii', 'gather']
const STATUSES: PresenceStatus[] = ['disponible', 'ocupado', 'reunion', 'fuera']
const FALLBACK: TeamCharacter = { name: 'Tú', role: '', skin: '#f2c9a5', hair: 'corto', gear: 'ninguno', outfit: 'sudadera' }

const clamp = (n: number, max: number): number => Math.max(0, Math.min(max, Number.isFinite(n) ? n : 0))

/** Título de la tarea con el timer en marcha, solo si el usuario decidió compartirla. */
function currentTask(): string {
  if (!shareTask) return ''
  const e = activeEntry()
  return (e && getDb().tasks.find((t) => t.id === e.taskId)?.title.slice(0, 60)) || ''
}

async function mine(): Promise<Omit<SocialPeer, 'id'>> {
  const s = await status()
  const base = getDb().agentTeam?.character ?? FALLBACK
  lastTask = currentTask()
  return { name: s.name || 'Anónimo', x: pos.x, y: pos.y, style: meStyle, pet: mePet, room: meRoom, roomAt: meRoom ? meRoomAt : undefined, status: meStatus, task: lastTask || undefined, sit: meSit, media: meMedia, character: { ...base, name: s.name || base.name } }
}

/** Quien desaparece de la presencia se mantiene unos segundos: una reconexión breve suya no debe parecer que «se fue» ni cortar la llamada. */
const GRACE_MS = 8000
// un toque cada pocos segundos por persona: ni se spamea ni te lo pueden spamear
const buzzAt = new Map<string, number>()
function allowBuzz(key: string): boolean {
  const now = Date.now()
  if (now - (buzzAt.get(key) ?? 0) < 5000) return false
  buzzAt.set(key, now)
  return true
}
let lastPeers = new Map<string, SocialPeer>()
const absent = new Map<string, number>()
let graceTimer: NodeJS.Timeout | undefined

function emitPeers(): void {
  if (!room) return
  const state = room.presenceState<Omit<SocialPeer, 'id'>>()
  const now = Date.now()
  const cur = new Map<string, SocialPeer>()
  for (const [id, list] of Object.entries(state)) if (list[0]) cur.set(id, { ...list[0], id })
  for (const [id, p] of lastPeers) {
    if (cur.has(id)) {
      absent.delete(id)
      continue
    }
    if (!absent.has(id)) absent.set(id, now)
    if (now - (absent.get(id) ?? now) < GRACE_MS) cur.set(id, p)
    else absent.delete(id)
  }
  lastPeers = cur
  if (absent.size) {
    clearTimeout(graceTimer)
    graceTimer = setTimeout(emitPeers, GRACE_MS / 2)
  }
  emitSocial('social:room', [...cur.values()])
}

/** Lo que llega de otros (presencia o tabla) no es de fiar: solo pasan animales y prendas conocidos. */
function cleanPet(pet: SocialPet | null | undefined): SocialPet | undefined {
  if (!pet || !PET_KINDS.includes(pet.kind)) return undefined
  const b = pet.bed
  const bed = b && Number.isInteger(b.x) && Number.isInteger(b.y) && b.x >= 0 && b.x < PLAZA_COLS && b.y >= 0 && b.y < PLAZA_ROWS ? { x: b.x, y: b.y } : undefined
  return { kind: pet.kind, name: String(pet.name ?? '').trim().slice(0, 20), mode: PET_MODES.includes(pet.mode ?? '') ? pet.mode : 'sigue', bed, hat: okPart(PET_HATS, pet.hat), wear: okPart(PET_WEARS, pet.wear), neck: okPart(PET_NECKS, pet.neck) }
}

/** Sin la tabla (schema.sql sin ejecutar) las oficinas siguen funcionando como antes. */
const noTable = (e: { code?: string }): boolean => e.code === '42P01' || e.code === 'PGRST205'

const officeChanged = (): void => {
  if (room) void room.send({ type: 'broadcast', event: 'office', payload: { id: meId } })
}

/** Mantiene al día tu nombre y tu mascota en tu oficina: es lo que ven los demás cuando no estás. */
async function syncOffice(): Promise<void> {
  // hasta que la plaza no diga cuál es tu mascota no se escribe, o se borraría la guardada
  if (!meId || !mePetKnown) return
  const s = await status()
  await sb().from('plaza_offices').update({ name: (s.name || 'Anónimo').slice(0, 40), pet: mePet ?? null }).eq('owner_id', meId)
}

/** join/leave se encadenan: al abrir y cerrar la vista rápido (o con el doble montaje de desarrollo) no se pisan. */
let queue: Promise<unknown> = Promise.resolve()
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = queue.then(fn, fn)
  queue = run.catch(() => undefined)
  return run
}

async function leaveNow(): Promise<void> {
  room = null
  clearTimeout(trackTimer)
  clearInterval(taskTimer)
  clearInterval(watchTimer)
  clearTimeout(graceTimer)
  lastPeers = new Map()
  absent.clear()
  // también los canales de «plaza» que hayan quedado a medias: supabase-js reutiliza el canal por nombre y ya no admite callbacks nuevos
  for (const c of sb().getChannels()) if (c.topic === 'realtime:plaza') await sb().removeChannel(c)
}
const leave = (): Promise<void> => serial(leaveNow)

/** Cierra la sesión de Social (también al cerrar sesión en la app: si no, la siguiente persona del equipo la heredaba). */
export async function endSocialSession(): Promise<void> {
  if (!client && !fs.existsSync(storage.file())) return // nunca se usó: no hay que cargar nada
  await leave()
  await sb().auth.signOut({ scope: 'local' }) // solo este equipo
  meId = ''
  mePetKnown = false
}

export function registerSocialIpc(): void {
  api('social:status', status)
  // Recuperación por código de 6 dígitos (plantilla con {{ .Token }}): una app de escritorio no tiene a dónde redirigir un enlace
  api('social:recover', async (email) => {
    const { error } = await sb().auth.resetPasswordForEmail(email.trim())
    if (error) throw fail(error.message)
  })
  api('social:resetPassword', async (email, code, password) => {
    const v = await sb().auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'recovery' })
    if (v.error) throw fail(v.error.message)
    const { error } = await sb().auth.updateUser({ password })
    if (error) throw fail(error.message)
    return status()
  })
  api('social:signIn', async (email, password) => {
    const { error } = await sb().auth.signInWithPassword({ email: email.trim(), password })
    if (error) throw fail(error.message)
    // solo para explicarlo: quien decide son las reglas de la base. Sin la función desplegada no se bloquea a nadie.
    const allowed = await sb().rpc('can_use_social')
    if (allowed.data === false) {
      await sb().auth.signOut({ scope: 'local' })
      throw new Error('Tu cuenta todavía no está habilitada para Social. Pídeselo al administrador.')
    }
    return status()
  })
  api('social:signOut', async () => {
    await endSocialSession()
    return { signedIn: false }
  })
  api('social:feed', async () => {
    const me = await requireUser()
    const { data, error } = await sb().from('posts').select(SELECT).order('created_at', { ascending: false }).limit(50)
    if (error) throw fail(error.message)
    return ((data ?? []) as unknown as Row[]).map((r) => toPost(r, me))
  })
  api('social:post', async (body) => {
    const me = await requireUser()
    const text = body.trim().slice(0, 500)
    if (!text) throw new Error('Escribe algo para publicar.')
    // cuentas creadas antes del esquema no tienen perfil y la publicación fallaría por la clave foránea
    const s = await status()
    const prof = await sb().from('profiles').upsert({ id: me, name: s.name || 'Anónimo' }, { onConflict: 'id', ignoreDuplicates: true })
    if (prof.error) throw new Error(`No se pudo crear tu perfil: ${prof.error.message}. Ejecuta supabase/schema.sql en Supabase; si sigue igual, cierra sesión y vuelve a entrar.`)
    const { data, error } = await sb().from('posts').insert({ user_id: me, body: text }).select(SELECT).single()
    if (error) throw fail(error.message)
    return toPost(data as unknown as Row, me)
  })
  api('social:delete', async (id) => {
    await requireUser()
    const { error } = await sb().from('posts').delete().eq('id', id)
    if (error) throw fail(error.message)
  })

  const joinNow = async (style?: string, start?: { x: number; y: number; sit?: boolean }): Promise<void> => {
    const id = await requireUser()
    if (room) return emitPeers()
    const { data } = await sb().auth.getSession()
    await sb().realtime.setAuth(data.session?.access_token ?? null)
    meId = id
    meStyle = STYLES.includes(style ?? '') ? (style as string) : 'clasico'
    // vuelve donde te quedaste; sin posición guardada, aparece en el pasillo central
    pos = start && Number.isFinite(start.x) && Number.isFinite(start.y) ? { x: clamp(start.x, PLAZA_COLS), y: clamp(start.y, PLAZA_ROWS) } : { x: PLAZA_SPAWN.x + (Math.random() - 0.5) * 4, y: PLAZA_SPAWN.y }
    meSit = !!start?.sit
    const ch = sb().channel('plaza', { config: { private: true, presence: { key: id }, broadcast: { self: true } } })
    ch.on('presence', { event: 'sync' }, emitPeers)
    // los mensajes privados viajan por el mismo canal, pero solo los ve quien los envía o los recibe
    ch.on('broadcast', { event: 'say' }, ({ payload }) => {
      const to = (payload as { to?: string }).to
      if (!to || to === meId || (payload as { id?: string }).id === meId) emitSocial('social:say', payload)
    })
    // toque para llamar la atención: solo suena a quien va dirigido
    ch.on('broadcast', { event: 'buzz' }, ({ payload }) => {
      const p = payload as { id?: string; to?: string }
      if (p.to !== meId || !p.id || p.id === meId || !allowBuzz(`<${p.id}`)) return
      emitSocial('social:buzz', { id: p.id })
      // con la app en segundo plano el cartel de dentro no se ve: aviso del sistema
      if (BrowserWindow.getFocusedWindow()) return
      const own = socialWindow('state').open
      notify({ kind: 'attention', title: '👋 Te dieron un toque', body: `${lastPeers.get(p.id)?.name ?? 'Un compañero'} quiere hablar contigo en la oficina.`, goto: 'social', flash: true, tg: false, ...(own ? { onClick: () => void socialWindow('open') } : {}) })
    })
    // señalización WebRTC: solo la recibe su destinatario
    ch.on('broadcast', { event: 'rtc' },({ payload }) => {
      const p = payload as { id?: string; to?: string; data?: unknown }
      if (p.to === meId && p.id) emitSocial('social:rtc', { id: p.id, data: p.data })
    })
    // combate 1vs1: solo lo recibe su destinatario
    ch.on('broadcast', { event: 'battle' }, ({ payload }) => {
      const p = payload as { id?: string; to?: string }
      if (p.to === meId && p.id && p.id !== meId) emitSocial('social:battle', payload)
    })
    ch.on('broadcast', { event: 'emote' }, ({ payload }) => emitSocial('social:emote', payload))
    ch.on('broadcast', { event: 'board' }, ({ payload }) => {
      if ((payload as { id?: string }).id !== meId) emitSocial('social:board', payload)
    })
    ch.on('broadcast', { event: 'layout' }, ({ payload }) => {
      if ((payload as { id?: string }).id !== meId) emitSocial('social:layout', payload)
    })
    ch.on('broadcast', { event: 'pos' }, ({ payload }) => {
      if ((payload as { id?: string }).id !== meId) emitSocial('social:pos', payload)
    })
    ch.on('broadcast', { event: 'office' }, ({ payload }) => {
      if ((payload as { id?: string }).id !== meId) emitSocial('social:office', null)
    })
    let ready = false
    await new Promise<void>((ok, no) => {
      ch.subscribe((st, err) => {
        if (st === 'SUBSCRIBED') {
          if (!ready) {
            ready = true
            ok()
          } else if (room === ch) {
            // reconexión automática: el servidor olvida la presencia del canal anterior y los demás nos darían por ausentes
            void mine().then((m) => ch.track(m)).catch(() => undefined)
          }
        } else if (!ready && (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT')) no(new Error(`No se pudo entrar a la plaza${err?.message ? `: ${err.message}` : ''}. ¿Ejecutaste el SQL de supabase/schema.sql?`))
      })
    }).catch(async (e) => {
      await sb().removeChannel(ch)
      throw e
    })
    room = ch
    await ch.track(await mine())
    void syncOffice().catch(() => undefined)
    // si cambia la tarea del timer, se actualiza la presencia (sin llamadas a la IA: solo lectura local)
    clearInterval(taskTimer)
    taskTimer = setInterval(() => {
      if (room && shareTask && currentTask() !== lastTask) void mine().then((p) => room?.track(p))
    }, 20000)
    // vigilante: si la conexión cae o el servidor pierde nuestra presencia, se recupera sola (si no, cada uno ve una «sala» distinta)
    clearInterval(watchTimer)
    let down = 0
    watchTimer = setInterval(() => {
      const ch2 = room
      if (!ch2) return
      if ((ch2.state as string) === 'joined') {
        down = 0
        if (!ch2.presenceState()[meId]) void mine().then((m) => ch2.track(m)).catch(() => undefined)
      } else if (++down >= 2) {
        down = 0
        void serial(async () => {
          if (room !== ch2) return
          await leaveNow()
          await joinNow(meStyle, { x: pos.x, y: pos.y, sit: meSit })
        }).catch(() => undefined)
      }
    }, 8000)
  }
  api('social:join', (style, start) => serial(() => joinNow(style, start)))
  api('social:leave', leave)
  api('social:refresh', async (style, pet) => {
    if (style && STYLES.includes(style)) meStyle = style
    // undefined = sin cambios; null = quitar la mascota
    if (pet !== undefined) {
      mePet = cleanPet(pet)
      mePetKnown = true
    }
    if (room) await room.track(await mine())
    void syncOffice().catch(() => undefined)
  })
  api('social:offices', async () => {
    const id = await requireUser()
    const res = await sb().from('plaza_offices').select('room, owner_id, name, pet, claimed_at')
    if (res.error) {
      if (noTable(res.error)) return { ready: false, admin: false, offices: [] }
      throw fail(res.error.message)
    }
    const adm = await sb().from('plaza_admins').select('user_id').eq('user_id', id).maybeSingle()
    const offices = (res.data as Array<{ room: number; owner_id: string; name: string; pet: SocialPet | null; claimed_at: string }>).map((o) => ({ room: o.room, owner: o.owner_id, name: o.name, pet: cleanPet(o.pet), at: Date.parse(o.claimed_at) || 0 }))
    return { ready: true, admin: !!adm.data, offices }
  })
  api('social:officeClaim', async (n) => {
    const id = await requireUser()
    if (!Number.isInteger(n) || n < 1 || n > 10) throw new Error('Habitación no válida.')
    const s = await status()
    const row = { room: n, name: (s.name || 'Anónimo').slice(0, 40), claimed_at: new Date().toISOString(), ...(mePetKnown ? { pet: mePet ?? null } : {}) }
    // si ya tenías otra, se muda tu fila; si la nueva está ocupada, la clave primaria lo impide y conservas la anterior
    let res = await sb().from('plaza_offices').update(row).eq('owner_id', id).select('room')
    if (!res.error && !res.data.length) res = await sb().from('plaza_offices').insert({ ...row, owner_id: id }).select('room')
    if (res.error) throw res.error.code === '23505' ? new Error('Esa habitación ya tiene dueño.') : res.error.code === '23514' ? new Error('La base de datos aún solo admite las habitaciones 1–6: ejecuta la migración de supabase/schema.sql (plaza_offices).') : fail(res.error.message)
    officeChanged()
  })
  api('social:officeRelease', async (n) => {
    await requireUser()
    // RLS: solo borra si es tuya o eres admin
    const { data, error } = await sb().from('plaza_offices').delete().eq('room', n).select('room')
    if (error) throw fail(error.message)
    if (!data.length) throw new Error('No se pudo quitar: ya estaba libre o no tienes permiso.')
    officeChanged()
  })
  api('social:claimRoom', async (n, at) => {
    meRoom = typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 10 ? n : undefined
    meRoomAt = Number(at) || Date.now()
    if (room) await room.track(await mine())
  })
  api('social:move', async (x, y, vx, vy, sit) => {
    if (!room) return
    pos = { x: clamp(x, PLAZA_COLS), y: clamp(y, PLAZA_ROWS) }
    meSit = sit === true
    // el movimiento fino va por broadcast; la presencia solo se actualiza al parar, para quien entre después
    void room.send({ type: 'broadcast', event: 'pos', payload: { id: meId, ...pos, vx: Number(vx) || 0, vy: Number(vy) || 0, sit: meSit } })
    clearTimeout(trackTimer)
    trackTimer = setTimeout(() => {
      if (room) void mine().then((m) => room?.track(m))
    }, 600)
  })
  // la mascota viaja como un «pos» más, con id `pet:<dueño>`
  api('social:petMove', async (x, y, vx, vy, st) => {
    if (!room || !mePet) return
    void room.send({ type: 'broadcast', event: 'pos', payload: { id: `pet:${meId}`, x: clamp(x, PLAZA_COLS), y: clamp(y, PLAZA_ROWS), vx: Number(vx) || 0, vy: Number(vy) || 0, st: PET_STATES.includes(st ?? '') ? st : 'idle' } })
  })
  api('social:say', async (text, all, to, attach) => {
    const id = await requireUser()
    const t = text.trim().slice(0, 240)
    // el canal limita el tamaño del mensaje: solo pasan data URL de imagen o audio y de tamaño razonable
    const ok = attach && /^data:(image\/(jpeg|png|webp)|audio\/(webm|ogg|mp4))[;,]/.test(attach.data) && attach.data.length <= 190_000
    if (attach && !ok) throw new Error('El archivo es demasiado grande o no es compatible.')
    if (room && (t || ok)) await room.send({ type: 'broadcast', event: 'say', payload: { id, text: t, all: all === true, ...(to ? { to } : {}), ...(ok ? { attach: { kind: attach.kind === 'voice' ? 'voice' : 'img', data: attach.data, secs: attach.secs } } : {}) } })
  })
  api('social:presence', async (st, share) => {
    meStatus = STATUSES.includes(st) ? st : 'disponible'
    shareTask = share === true
    if (room) await room.track(await mine())
  })
  api('social:media', async (md) => {
    meMedia = { mic: md.mic === true, cam: md.cam === true, share: md.share === true, call: md.call === true, lights: Array.isArray(md.lights) ? md.lights.filter((e) => Array.isArray(e) && typeof e[0] === 'string' && /^(\d{1,2},\d{1,2}|z\d)$/.test(e[0]) && Number.isFinite(e[2])).slice(-40).map((e) => [e[0], e[1] ? 1 : 0, Number(e[2])] as [string, number, number]) : [], pcs: Array.isArray(md.pcs) ? md.pcs.filter((s) => typeof s === 'string' && /^\d{1,2},\d{1,2}$/.test(s)).slice(0, 24) : [] }
    if (room) await room.track(await mine())
  })
  api('social:rtc', async (to, data) => {
    const id = await requireUser()
    if (room && to) await room.send({ type: 'broadcast', event: 'rtc', payload: { id, to, data } })
  })
  api('social:battle', async (to, kind, bid, data) => {
    const id = await requireUser()
    if (!room || !to || !['invite', 'accept', 'start', 'decline', 'pick', 'cancel'].includes(kind)) return
    // lo que llega de otros clientes no es de fiar: el combate es pequeño, se recorta lo que no cabe
    if (JSON.stringify(data ?? null).length > 1500) throw new Error('Mensaje de combate no válido.')
    await room.send({ type: 'broadcast', event: 'battle', payload: { id, to, kind, bid: String(bid).slice(0, 40), data } })
  })
  api('social:screenSources', async () => {
    await requireUser()
    const src = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 } })
    return src.map((s) => ({ id: s.id, name: s.name, thumb: s.thumbnail.toDataURL() }))
  })
  api('social:screenChoose', async (id) => {
    await requireUser()
    setShareSource(id)
  })
  api('social:emote', async (emoji) => {
    const id = await requireUser()
    const e = [...emoji.trim()].slice(0, 4).join('')
    if (room && e) await room.send({ type: 'broadcast', event: 'emote', payload: { id, emoji: e } })
  })
  api('social:buzz', async (to) => {
    const id = await requireUser()
    if (!room || !to || to === id) return
    if (!allowBuzz(`>${to}`)) throw new Error('Espera unos segundos antes de dar otro toque.')
    await room.send({ type: 'broadcast', event: 'buzz', payload: { id, to } })
  })
  api('social:board', async (type, code) => {
    const id = await requireUser()
    // el canal en tiempo real limita el tamaño de cada mensaje
    if (typeof code !== 'string' || code.length > 120_000) throw new Error('El diagrama es demasiado grande para compartirlo.')
    if (room) await room.send({ type: 'broadcast', event: 'board', payload: { id, type: String(type).slice(0, 20), code } })
  })
  // diagrama generado por IA a partir de una descripción: solo cuando alguien lo pide en la pizarra
  const BOARD_SHAPES: Record<string, string> = {
    flow: 'start, process, decision, io, subprocess, doc, db, end, note',
    sequence: 'participant, actor',
    class: 'class, interface, note',
    state: 'initial, state, choice, final, note',
    er: 'entity, note'
  }
  const BOARD_EDGES: Record<string, string> = { flow: 'arrow, line, dashed', sequence: 'sync, async, return', class: 'association, arrow, inherit, realize, compose, aggregate, dashed', state: 'arrow, dashed', er: '1-1, 1-N, N-1, N-N' }
  api('social:boardAi', async (type, desc) => {
    await requireUser()
    const shapes = BOARD_SHAPES[type]
    const text = String(desc ?? '').trim().slice(0, 1200)
    if (!shapes || !text) throw new Error('Describe qué diagrama quieres.')
    const prompt = [
      `Genera un diagrama de tipo "${type}" en español a partir de esta descripción:`,
      text,
      '',
      'Responde SOLO con un JSON válido (sin texto ni bloques de código) con esta forma:',
      '{"nodes":[{"id":"a","shape":"...","label":"...","rows":["..."]}],"edges":[{"from":"a","to":"b","label":"...","style":"..."}]}',
      `Formas permitidas (shape): ${shapes}. Estilos de arista (style): ${BOARD_EDGES[type]}.`,
      '"rows" solo para class, interface y entity (atributos y métodos; usa "--" como separador). Máximo 14 nodos, etiquetas cortas. No incluyas posiciones.'
    ].join('\n')
    const out = await askClaude(prompt, getDb().settings.claudeCmd, 90_000)
    const m = out.match(/\{[\s\S]*\}/)
    if (!m) throw new Error('La IA no devolvió un diagrama válido.')
    try {
      JSON.parse(m[0])
    } catch {
      throw new Error('La IA no devolvió un diagrama válido.')
    }
    return m[0]
  })
  // oficina compartida: una sola fila en Supabase; quien edita la guarda y avisa en directo a los demás
  api('social:layoutLoad', async () => {
    await requireUser()
    let res = await sb().from('plaza_layout').select('obj, floor, rot').eq('id', 1).maybeSingle()
    // sin la columna rot (schema.sql sin actualizar) la oficina carga igual, sin orientaciones
    if (res.error && /rot/.test(res.error.message)) res = (await sb().from('plaza_layout').select('obj, floor').eq('id', 1).maybeSingle()) as typeof res
    if (res.error) throw fail(res.error.message)
    const data = res.data as { obj: string[]; floor: string[]; rot?: string[] | null } | null
    return data ? { obj: data.obj, floor: data.floor, rot: data.rot ?? undefined } : null
  })
  // luces de las zonas comunes: se guardan en la misma fila para que no se pierdan al irse todos (sin la columna, solo valen en directo)
  api('social:lightsLoad', async () => {
    await requireUser()
    const res = await sb().from('plaza_layout').select('lights').eq('id', 1).maybeSingle()
    return res.error ? [] : ((res.data as { lights?: string[] | null } | null)?.lights ?? [])
  })
  api('social:lightsSave', async (list) => {
    await requireUser()
    const ok = list.filter((e) => /^(\d{1,2},\d{1,2}|z\d{1,2})\|[01]\|\d{10,15}$/.test(e)).slice(-80)
    await sb().from('plaza_layout').update({ lights: ok }).eq('id', 1)
  })
  api('social:layoutSave', async (l) => {
    const id = await requireUser()
    // valida (tamaño y piezas conocidas) antes de guardar: nadie puede dejar la oficina rota
    const ok = applyPlazaLayout(l)
    if (!ok) throw new Error('Diseño de oficina no válido.')
    const row = { id: 1, obj: ok.obj, floor: ok.floor, updated_by: id, updated_at: new Date().toISOString() }
    let { error } = await sb().from('plaza_layout').upsert({ ...row, rot: ok.rot })
    if (error && /rot/.test(error.message)) error = (await sb().from('plaza_layout').upsert(row)).error
    if (error) throw new Error(`${fail(error.message).message}. Ejecuta de nuevo supabase/schema.sql para crear la tabla de la oficina.`)
    if (room) void room.send({ type: 'broadcast', event: 'layout', payload: { id, obj: ok.obj, floor: ok.floor, rot: ok.rot } })
  })
}
