// Canales de «Portabilidad del conocimiento». Todo lo que toca disco, red o permisos se decide AQUÍ (main): las rutas salen de
// diálogos del sistema y el envío de correo exige una confirmación nativa que ni el renderer ni un modelo pueden contestar.
import { app, BrowserWindow, dialog, safeStorage, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { api } from '../../../api'
import { broadcast, getDb } from '../../../db'
import { memDb } from '../../memory/store'
import { REDIRECT, REDIRECT_PORT } from '../../calendar/service'
import { personalEnabled } from '../context/runtime'
import { PROJECT_ZIP_LIMITS } from './container'
import { createGraphMail, MAX_ATTACHMENT, validRecipient, type MailTokens } from './mail'
import { createPortability, type Portability } from './service'
import { workerHeavy } from './heavy'

let cached: { conn: unknown; svc: Portability } | null = null
function service(): Portability {
  if (!personalEnabled()) throw new Error('La memoria personal está desactivada.')
  const conn = memDb()
  if (cached?.conn !== conn) cached = { conn, svc: createPortability({ conn, appVersion: app.getVersion(), stage: (label, done, total) => broadcast('kx:stage', { label, done, total }), heavy: workerHeavy(path.join(__dirname, 'portability-worker.js')), backupDir: path.join(app.getPath('userData'), 'restore-backups') }) }
  return cached.svc
}

const tokenFile = (): string => path.join(app.getPath('userData'), 'kx-mail.bin')
const mail = createGraphMail({
  fetch: (...a) => fetch(...a),
  clientId: () => (getDb().settings.outlookClientId ?? '').trim(),
  tenant: () => (getDb().settings.outlookTenant ?? '').trim() || 'common',
  load: async () => {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) return null
    return JSON.parse((await safeStorage.decryptStringAsync(fs.readFileSync(tokenFile()))).result) as MailTokens
  },
  // sin cifrado del sistema no se guarda nada: nunca un token en claro
  save: async (t) => {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('El cifrado del sistema no está disponible: no se puede guardar la sesión de correo.')
    fs.writeFileSync(tokenFile(), await safeStorage.encryptStringAsync(JSON.stringify(t)))
  },
  clear: () => fs.rmSync(tokenFile(), { force: true }),
  openExternal: (u) => void shell.openExternal(u),
  port: REDIRECT_PORT,
  redirect: REDIRECT
})

const win = (): BrowserWindow | undefined => BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
const id = (v: unknown): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) throw new Error('El identificador no es válido.')
  return v
}
const text = (v: unknown, max = 200): string => {
  if (typeof v !== 'string' || !v || v.length > max) throw new Error('El dato no es válido.')
  return v
}
const PACKAGE = /\.(nexu|zip|nxkx)$/i
const pass = (v: unknown): string | undefined => (typeof v === 'string' && v ? v.slice(0, 500) : undefined)

export function registerPortabilityIpc(scan: (projectId: number) => void): void {
  api('personal:kx-projects', () => (personalEnabled() ? service().projects() : []))
  api('personal:kx-preview', (req) => service().preview(req))
  api('personal:kx-preview-file', (p, f) => service().previewFile(text(p), text(f)))
  let saved = ''
  api('personal:kx-export', async (previewId, passphrase) => {
    const s = service()
    const pkg = s.bytes(text(previewId), pass(passphrase))
    const ext = path.extname(pkg.fileName).slice(1)
    const w = win()
    const opts = { title: 'Guardar paquete', defaultPath: pkg.fileName, filters: [{ name: ext === 'nxkx' ? 'Paquete cifrado' : ext === 'nexu' ? 'Proyecto de Nexu' : 'Paquete de conocimiento', extensions: [ext] }] }
    const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) {
      s.record('exportar', pkg.name, 'cancelado')
      return { canceled: true as const }
    }
    s.write(r.filePath, pkg.data, pkg.name)
    s.exported(previewId)
    saved = r.filePath
    return { canceled: false as const, path: r.filePath, size: pkg.data.length, encrypted: pkg.encrypted }
  })
  const openFile = async (file: string) => {
    const s = service()
    const st = fs.statSync(file)
    if (!PACKAGE.test(file) || !st.isFile() || st.size > PROJECT_ZIP_LIMITS.packageBytes + 4096) throw new Error('El archivo no es un paquete de Nexu (.nexu, .zip o .nxkx) o supera el tamaño máximo.')
    return s.openAsync(await fs.promises.readFile(file), path.basename(file))
  }
  api('personal:kx-open', async () => {
    service()
    const w = win()
    const opts = { title: 'Importar proyecto', properties: ['openFile' as const], filters: [{ name: 'Paquete de Nexu', extensions: ['nexu', 'zip', 'nxkx'] }] }
    const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths[0]) return { status: 'canceled' as const }
    return openFile(r.filePaths[0])
  })
  api('personal:kx-open-path', (p) => openFile(text(p, 1000)))
  api('personal:kx-unlock', (t, p) => service().validate(text(t), text(p, 500)))
  api('personal:kx-cancel', () => {
    service().cancel()
    return true
  })
  api('personal:kx-restore-suggest', (t) => {
    // solo las pruebas cambian la base: Documentos reales no se tocan y el temporal está vetado
    const base = (process.env.SHUTOKI_TEST && process.env.SHUTOKI_KX_BASE) || path.join(app.getPath('documents'), 'Proyectos Nexu')
    return service().suggestDestination(text(t), base)
  })
  api('personal:kx-reveal', (what, token) => {
    const target = what === 'export' ? saved : service().destinationOf(text(token))
    if (!target || !fs.existsSync(target)) throw new Error('No hay nada que abrir.')
    if (what === 'export') shell.showItemInFolder(target)
    else void shell.openPath(target)
    return true
  })
  api('personal:kx-import', (t, pid) => service().import(text(t), id(pid)))
  api('personal:kx-discard', (t) => service().discard(text(t)))
  api('personal:kx-restore-pick', async (t) => {
    const s = service()
    const w = win()
    // el destino solo puede salir de este diálogo: el renderer no propone rutas
    const opts = { title: 'Carpeta donde reconstruir el proyecto', properties: ['openDirectory' as const, 'createDirectory' as const] }
    const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths[0]) return { canceled: true as const }
    return s.restorePlan(text(t), r.filePaths[0])
  })
  api('personal:kx-restore-diff', (t, f) => service().restoreDiff(text(t), text(f, 400)))
  api('personal:kx-restore', async (t, o) => {
    const overwrite = Array.isArray(o?.overwrite) ? o.overwrite.filter((x): x is string => typeof x === 'string').slice(0, 20_000) : []
    const report = await service().restore(text(t), { overwrite, adopt: o?.adopt === true })
    if (report.projectId) {
      try {
        scan(report.projectId) // Project Intelligence vuelve a leer lo reconstruido: estructura, dependencias y comandos salen de ahí
      } catch (e) {
        report.errors.push(`No se pudo iniciar la exploración: ${(e as Error).message}`)
      }
    }
    return report
  })
  api('personal:kx-imports', () => (personalEnabled() ? service().imports() : []))
  api('personal:kx-items', (i) => service().items(id(i)))
  api('personal:kx-link', (i, p) => service().link(id(i), id(p)))
  api('personal:kx-compare', (i) => service().compare(id(i)))
  api('personal:kx-item-action', (i, a, r) => service().itemAction(id(i), a, r === 'replace' || r === 'keep-both' ? r : undefined))
  api('personal:kx-revert', (i) => service().revert(id(i)))
  api('personal:kx-log', () => (personalEnabled() ? service().log() : []))

  api('personal:kx-mail-status', () => mail.status())
  api('personal:kx-mail-connect', () => mail.connect())
  api('personal:kx-mail-disconnect', () => mail.disconnect())
  api('personal:kx-mail-send', async (previewId, recipient, passphrase) => {
    const s = service()
    const to = text(recipient, 254).trim()
    if (!validRecipient(to)) throw new Error('La dirección del destinatario no es válida.')
    const st = await mail.status()
    if (!st.connected) throw new Error('El correo no está conectado: puedes guardar el paquete como archivo.')
    const pkg = s.bytes(text(previewId), pass(passphrase))
    if (pkg.data.length > MAX_ATTACHMENT) throw new Error('El paquete supera los 3 MB que admite el envío: guárdalo como archivo y compártelo por otro medio.')
    const w = win()
    const opts = {
      type: 'warning' as const,
      title: 'Confirmar envío',
      message: `¿Enviar el conocimiento de «${pkg.name}» a ${to}?`,
      detail: `Desde: ${st.account} (Microsoft)\nAdjunto: ${pkg.fileName} · ${Math.ceil(pkg.data.length / 1024)} KB · ${pkg.encrypted ? 'cifrado' : 'SIN CIFRAR'}\n\nEl proveedor y el destinatario conservarán copia del mensaje y del adjunto.`,
      buttons: ['Cancelar', 'Enviar'],
      defaultId: 0,
      cancelId: 0
    }
    const r = w ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts)
    const dest = `correo (microsoft): ${to}`
    if (r.response !== 1) {
      s.record('enviar', pkg.name, 'cancelado', dest)
      return { sent: false as const, reason: 'Envío cancelado.' }
    }
    authorizeAgain(s, previewId)
    try {
      await mail.send({ to, subject: `Conocimiento del proyecto ${pkg.name}`, body: 'Paquete de conocimiento exportado desde NexuWorkspace. Impórtalo desde «Portabilidad del conocimiento».', fileName: pkg.fileName, data: pkg.data })
    } catch (e) {
      s.record('enviar', pkg.name, `error: ${(e as Error).message}`, dest)
      throw e
    }
    s.record('enviar', pkg.name, 'correcto', dest)
    return { sent: true as const, recipient: to, size: pkg.data.length }
  })
}

/** Entre el diálogo y el envío pudo revocarse el permiso: `bytes` vuelve a comprobarlo. */
const authorizeAgain = (s: Portability, previewId: string): void => void s.bytes(previewId)
