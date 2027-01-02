// Portabilidad del conocimiento (Hito 6): exportar, inspeccionar, importar, comparar, adoptar, revertir y el registro de operaciones.
// Lo importado queda en cuarentena (`pai_kx_*`): no entra en el chat ni se convierte en conocimiento confirmado sin una acción del usuario.
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { KxComparison, KxImport, KxInspection, KxItem, KxItemAction, KxLogEntry, KxMatchStatus, KxOpenResult, KxPreview, KxPreviewRequest, KxProject } from '../../../../shared/types'
import { redact } from '../../memory/redact'
import { type CandidateKind, topicTokens } from '../context/project/learning'
import { createPkStore } from '../context/project/store'
import { analysisUsable, createRepoRegistry } from '../projects/repos'
import { inTx } from '../projects/purge'
import { listExclusions, normProject } from '../activity/exclusions'
import { collectBrain, importBrain, revertBrain } from './brain'
import { type Built, type Parsed, buildPackage, parsePackage, SCHEMA_VERSION } from './bundle'
import { cleaner, knowledge, logicalIdOf, scriptCommands, snapshot, type Snapshot } from './collect'
import { decrypt, encrypt, isEncrypted, PackageError, ZIP_LIMITS } from './container'
import { createClassifier, diffSnapshots } from './match'

export function ensureKxSchema(conn: DatabaseSync): void {
  conn.exec(`
    CREATE TABLE IF NOT EXISTS pai_kx_imports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      export_id TEXT NOT NULL,
      logical_id TEXT NOT NULL,
      name TEXT NOT NULL,
      mode TEXT NOT NULL,
      project_id INTEGER NOT NULL DEFAULT 0,
      exported_at INTEGER NOT NULL,
      imported_at INTEGER NOT NULL,
      state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','reverted')),
      snapshot TEXT NOT NULL,
      links TEXT NOT NULL DEFAULT '[]'
    );
    CREATE TABLE IF NOT EXISTS pai_kx_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      import_id INTEGER NOT NULL,
      uid TEXT NOT NULL,
      kind TEXT NOT NULL,
      text TEXT NOT NULL,
      basis TEXT NOT NULL,
      confidence REAL NOT NULL DEFAULT 0,
      source_created_at INTEGER NOT NULL DEFAULT 0,
      source_updated_at INTEGER NOT NULL DEFAULT 0,
      source_status TEXT NOT NULL DEFAULT '',
      origin TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL DEFAULT 'imported' CHECK (state IN ('imported','adopted','proposed','dismissed','duplicate')),
      entry_id INTEGER NOT NULL DEFAULT 0,
      replaced_id INTEGER NOT NULL DEFAULT 0,
      match TEXT NOT NULL DEFAULT '',
      match_confidence REAL NOT NULL DEFAULT 0,
      evidence TEXT NOT NULL DEFAULT '[]'
    );
    CREATE UNIQUE INDEX IF NOT EXISTS pai_kx_items_uid ON pai_kx_items(import_id, uid);
    CREATE TABLE IF NOT EXISTS pai_kx_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      op TEXT NOT NULL,
      project TEXT NOT NULL DEFAULT '',
      result TEXT NOT NULL,
      destination TEXT NOT NULL DEFAULT ''
    );`)
  // bases que crearon la tabla antes de guardar la fecha de actualización del origen
  if (!(conn.prepare('PRAGMA table_info(pai_kx_items)').all() as { name: string }[]).some((c) => c.name === 'source_updated_at'))
    conn.exec('ALTER TABLE pai_kx_items ADD COLUMN source_updated_at INTEGER NOT NULL DEFAULT 0')
}

export interface PortabilityDeps {
  conn: DatabaseSync
  now?: () => number
  appVersion?: string
  /** Rutas propias que nunca deben aparecer en un paquete. */
  home?: string
}

type Row = Record<string, string | number>
const CACHE = 3
const keep = <T>(m: Map<string, T>, k: string, v: T): void => {
  m.set(k, v)
  while (m.size > CACHE) m.delete(m.keys().next().value!)
}
const slug = (s: string): string => s.normalize('NFKD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'proyecto'

export function createPortability(d: PortabilityDeps) {
  const { conn } = d
  const now = d.now ?? Date.now
  ensureKxSchema(conn)
  const repos = createRepoRegistry(conn, now)
  const pk = createPkStore(conn, now)
  const pkTx = createPkStore(conn, now, true) // dentro de una transacción propia
  const previews = new Map<string, { built: Built; name: string; projectId: number; excluded: string }>()
  const opened = new Map<string, { raw: Buffer; fileName: string; encrypted: boolean; parsed?: Parsed }>()

  const log = (op: string, project: string, result: string, destination = ''): void =>
    void conn.prepare('INSERT INTO pai_kx_log (at, op, project, result, destination) VALUES (?,?,?,?,?)').run(now(), op, redact(project).slice(0, 200), redact(result).slice(0, 200), redact(destination).slice(0, 300))

  const projectRow = (id: number): { id: number; name: string; path: string } | undefined =>
    conn.prepare('SELECT id, name, path FROM pai_projects WHERE id = ?').get(id) as { id: number; name: string; path: string } | undefined
  /** Autorización vigente del repositorio: la misma barrera que usa Project Intelligence. */
  const authorized = (id: number) => {
    const c = repos.check(id)
    if (!c.ok) throw new Error(`No se puede usar el proyecto: ${c.reason}`)
    return c.auth
  }
  /** Una vista previa solo vale mientras el permiso y las exclusiones sigan como cuando se generó. */
  const livePreview = (previewId: string) => {
    const p = previews.get(previewId)
    if (!p) throw new Error('La vista previa ya no está disponible: genérala de nuevo.')
    if (JSON.stringify(authorized(p.projectId).excludedRel) !== p.excluded) {
      previews.delete(previewId)
      throw new Error('Las exclusiones cambiaron: genera la vista previa de nuevo.')
    }
    return p
  }
  const cleanerFor = (root: string) => cleaner([[root, '<raíz>'], [d.home ?? os.homedir(), '~']])

  const importRow = (id: number): Row => {
    const r = conn.prepare('SELECT * FROM pai_kx_imports WHERE id = ?').get(id) as Row | undefined
    if (!r) throw new Error('Importación no encontrada.')
    return r
  }
  const activeImport = (id: number): Row => {
    const r = importRow(id)
    if (r.state !== 'active') throw new Error('Esta importación se revirtió.')
    return r
  }
  const toImport = (r: Row): KxImport => {
    const p = projectRow(Number(r.project_id))
    const items = conn.prepare('SELECT kind, text, state, source_status FROM pai_kx_items WHERE import_id = ?').all(r.id) as Row[]
    return {
      id: Number(r.id),
      exportId: String(r.export_id),
      name: String(r.name),
      mode: r.mode as KxImport['mode'],
      projectId: p ? p.id : 0,
      projectName: p?.name ?? '',
      exportedAt: Number(r.exported_at),
      importedAt: Number(r.imported_at),
      state: r.state as KxImport['state'],
      items: items.length,
      duplicates: items.filter((i) => i.state === 'duplicate').length,
      conflicts: p ? items.filter((i) => i.state === 'imported' && adoptable(i) && pk.findConflict(p.id, String(i.text))).length : 0,
      adopted: items.filter((i) => i.state === 'adopted').length
    }
  }
  const adoptable = (i: Row): boolean => i.kind !== 'history' && i.kind !== 'proposal' && i.source_status === 'active'
  const toItem = (r: Row, projectId: number): KxItem => ({
    id: Number(r.id),
    importId: Number(r.import_id),
    uid: String(r.uid),
    kind: r.kind as KxItem['kind'],
    text: String(r.text),
    basis: r.basis as KxItem['basis'],
    confidence: Number(r.confidence),
    sourceCreatedAt: Number(r.source_created_at),
    sourceUpdatedAt: Number(r.source_updated_at),
    sourceStatus: String(r.source_status),
    state: r.state as KxItem['state'],
    conflictWith: projectId && r.state === 'imported' && adoptable(r) ? (pk.findConflict(projectId, String(r.text))?.text ?? '') : '',
    match: r.match as KxItem['match'],
    matchConfidence: Number(r.match_confidence),
    evidence: JSON.parse(String(r.evidence)) as string[]
  })
  const itemsOf = (importId: number): KxItem[] => {
    const pid = toImport(importRow(importId)).projectId
    return (conn.prepare('SELECT * FROM pai_kx_items WHERE import_id = ? ORDER BY id').all(importId) as Row[]).map((r) => toItem(r, pid))
  }

  function candidates(parsed: Parsed): KxInspection['candidates'] {
    const { logicalId, name } = parsed.manifest.project
    const out: KxInspection['candidates'] = []
    for (const p of conn.prepare('SELECT id, name FROM pai_projects ORDER BY id').all() as { id: number; name: string }[]) {
      if (!repos.check(p.id).ok) continue
      if (logicalIdOf(conn, p.id, p.name) === logicalId) out.push({ projectId: p.id, name: p.name, why: 'misma identidad de proyecto' })
      else if (p.name.trim().toLowerCase() === name.trim().toLowerCase()) out.push({ projectId: p.id, name: p.name, why: 'mismo nombre' })
    }
    return out
  }
  const duplicateOf = (exportId: string): number =>
    Number((conn.prepare("SELECT id FROM pai_kx_imports WHERE export_id = ? AND state = 'active'").get(exportId) as { id: number } | undefined)?.id ?? 0)

  function inspection(token: string, passphrase?: string): KxOpenResult {
    const o = opened.get(token)
    if (!o) throw new Error('El paquete ya no está disponible: ábrelo de nuevo.')
    if (o.encrypted && passphrase === undefined) return { status: 'locked', token, fileName: o.fileName, error: '' }
    let parsed: Parsed
    try {
      parsed = parsePackage(o.encrypted ? decrypt(o.raw, passphrase!) : o.raw)
    } catch (e) {
      const why = e instanceof PackageError ? e.message : 'Paquete no válido.'
      log('abrir', '', `rechazado: ${why}`, o.fileName)
      if (o.encrypted && why.startsWith('No se pudo descifrar')) return { status: 'locked', token, fileName: o.fileName, error: why }
      opened.delete(token)
      throw new Error(why)
    }
    o.parsed = parsed
    const m = parsed.manifest
    const counts: Record<string, number> = { archivos: parsed.snap.files.length }
    for (const i of parsed.items) counts[i.kind] = (counts[i.kind] ?? 0) + 1
    if (parsed.brain.items.length) counts.cerebro = parsed.brain.items.length
    const warnings: string[] = []
    if (parsed.brain.items.length) warnings.push('El conocimiento del Cerebro entrará como pendiente de revisar, aunque en el origen estuviera confirmado.')
    if (!parsed.snap.analyzedAt) warnings.push('El origen no tenía el proyecto analizado: no se podrá comparar la estructura.')
    if (!o.encrypted) warnings.push('El paquete no está cifrado; las sumas de verificación detectan daños, no demuestran quién lo creó.')
    if (parsed.items.some((i) => redact(i.text) !== i.text)) warnings.push('Contiene texto con aspecto de secreto: se tapará al importar.')
    return {
      status: 'ready',
      inspection: {
        token,
        fileName: o.fileName,
        encrypted: o.encrypted,
        name: m.project.name,
        mode: m.mode,
        exportId: m.exportId,
        createdAt: m.createdAt,
        schemaVersion: SCHEMA_VERSION,
        counts,
        warnings,
        duplicateOf: duplicateOf(m.exportId),
        candidates: candidates(parsed)
      }
    }
  }

  return {
    log: (): KxLogEntry[] => conn.prepare('SELECT id, at, op, project, result, destination FROM pai_kx_log ORDER BY id DESC LIMIT 100').all() as unknown as KxLogEntry[],
    record: log,

    projects(): KxProject[] {
      return (conn.prepare('SELECT id, name FROM pai_projects ORDER BY name, id').all() as { id: number; name: string }[]).map((p) => {
        const c = repos.check(p.id)
        return { id: p.id, name: p.name, ready: c.ok, reason: c.ok ? '' : c.reason }
      })
    },

    // ── exportación ──
    async preview(req: KxPreviewRequest): Promise<KxPreview> {
      const id = Number(req?.projectId)
      if (req?.mode !== 'knowledge' && req?.mode !== 'continuity') throw new Error('El tipo de exportación no es válido.')
      const auth = authorized(id)
      const p = projectRow(id)!
      const clean = cleanerFor(auth.root)
      const include = { proposals: !!req.include?.proposals, observations: !!req.include?.observations, history: !!req.include?.history }
      const snap = snapshot(conn, id, clean)
      if (req.mode === 'continuity') {
        await scriptCommands(snap, auth.root, auth.excludedRel, clean)
        authorized(id) // el permiso pudo revocarse mientras se leían los manifiestos
      }
      const logicalId = logicalIdOf(conn, id, p.name)
      const know = knowledge(conn, id, p.path, logicalId, include, clean)
      const warnings: string[] = []
      if (!analysisUsable(snap.state, snap.analyzedAt)) warnings.push('Paquete incompleto: el proyecto no tiene un análisis utilizable (explóralo antes en «Carpetas autorizadas»).')
      else if (!snap.symbols.length && !snap.dependencies.length) warnings.push('Paquete incompleto: no hay símbolos ni dependencias analizados.')
      else if (snap.state === 'stale') warnings.push('El código cambió desde el último análisis: la estructura puede estar desactualizada.')
      if (snap.truncated) warnings.push('El proyecto supera los límites: la estructura es una muestra.')
      if (know.omitted) warnings.push(`Se han omitido ${know.omitted} elementos por superar los límites del paquete.`)
      const brain = collectBrain(conn, id, p.name, include.proposals, clean)
      if (brain.items.length) warnings.push('El Cerebro incluye frases que escribiste en tus conversaciones: revísalas en knowledge/brain.json antes de compartir.')
      if (!know.items.some((i) => (i.kind === 'fact' || i.kind === 'decision') && i.status === 'active')) warnings.push('No hay conocimiento confirmado: la lógica de negocio y las decisiones no se podrán reconstruir.')
      const pkgVersion = (conn.prepare("SELECT version FROM pai_pi_items WHERE project_id = ? AND type = 'package' AND valid = 1 ORDER BY id LIMIT 1").get(id) as { version: string } | undefined)?.version ?? ''
      const built = buildPackage({
        exportId: randomUUID(), createdAt: now(), mode: req.mode, appVersion: d.appVersion ?? '', name: clean(p.name, 'el nombre del proyecto'), logicalId,
        packageVersion: pkgVersion, snap, items: know.items, links: know.links, brain, findings: [...clean.findings], warnings
      })
      const previewId = randomUUID()
      keep(previews, previewId, { built, name: p.name, projectId: id, excluded: JSON.stringify(auth.excludedRel) })
      return {
        previewId,
        name: p.name,
        mode: req.mode,
        fileName: `conocimiento-${slug(p.name)}-${new Date(now()).toISOString().slice(0, 10)}`,
        size: built.zip.length,
        files: [...built.files].map(([f, b]) => ({ path: f, size: b.length })),
        counts: brain.items.length ? { ...built.manifest.counts, cerebro: brain.items.length } : built.manifest.counts,
        findings: [...clean.findings],
        warnings
      }
    },
    previewFile(previewId: string, file: string): string {
      const b = livePreview(previewId).built.files.get(file)
      if (!b) throw new Error('El archivo no está en la vista previa.')
      return b.toString('utf8').slice(0, 200_000)
    },
    /** Los bytes exactos que se revisaron, cifrados si se pide. */
    bytes(previewId: string, passphrase?: string): { data: Buffer; name: string; fileName: string; encrypted: boolean } {
      const p = livePreview(previewId)
      const encrypted = !!passphrase
      const data = encrypted ? encrypt(p.built.zip, passphrase!) : p.built.zip
      return { data, name: p.name, fileName: `conocimiento-${slug(p.name)}.${encrypted ? 'nxkx' : 'zip'}`, encrypted }
    },
    /** Escritura atómica en la ruta que el usuario eligió en el diálogo del sistema. */
    write(target: string, data: Buffer, projectName: string): void {
      const tmp = `${target}.${randomUUID().slice(0, 8)}.part`
      try {
        fs.writeFileSync(tmp, data, { flag: 'wx' })
        fs.renameSync(tmp, target)
      } catch (e) {
        fs.rmSync(tmp, { force: true })
        log('exportar', projectName, 'error al escribir', 'archivo local')
        throw e
      }
      log('exportar', projectName, 'correcto', `archivo local: ${path.basename(target)}`)
    },

    // ── importación ──
    open(raw: Buffer, fileName: string): KxOpenResult {
      if (raw.length > ZIP_LIMITS.packageBytes + 4096) throw new Error('El paquete supera el tamaño máximo.')
      const token = randomUUID()
      keep(opened, token, { raw, fileName: path.basename(fileName).slice(0, 200), encrypted: isEncrypted(raw) })
      return inspection(token)
    },
    unlock: (token: string, passphrase: string): KxOpenResult => inspection(token, String(passphrase)),
    discard(token: string): true {
      if (opened.delete(token)) log('importar', '', 'cancelado')
      return true
    },
    import(token: string, projectId: number): KxImport {
      const parsed = opened.get(token)?.parsed
      if (!parsed) throw new Error('El paquete ya no está disponible: ábrelo de nuevo.')
      if (projectId) authorized(projectId)
      const m = parsed.manifest
      let importId = 0
      try {
        importId = inTx(conn, () => {
          if (duplicateOf(m.exportId)) throw new Error('Este paquete ya está importado.')
          const r = conn
            .prepare('INSERT INTO pai_kx_imports (export_id, logical_id, name, mode, project_id, exported_at, imported_at, snapshot, links) VALUES (?,?,?,?,?,?,?,?,?)')
            .run(m.exportId, m.project.logicalId, redact(m.project.name), m.mode, projectId || 0, m.createdAt, now(), JSON.stringify(parsed.snap), JSON.stringify(parsed.links))
          const id = Number(r.lastInsertRowid)
          const have = conn.prepare("SELECT 1 FROM pai_kx_items i JOIN pai_kx_imports m ON m.id = i.import_id WHERE i.uid = ? AND m.state = 'active' AND m.id <> ?")
          const ins = conn.prepare('INSERT INTO pai_kx_items (import_id, uid, kind, text, basis, confidence, source_created_at, source_updated_at, source_status, origin, state) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
          for (const i of parsed.items) {
            const text = redact(i.text)
            const known = projectId && (i.kind === 'fact' || i.kind === 'decision') && i.status === 'active' && pk.known(projectId, text)
            const duplicate = known || !!have.get(i.uid, id)
            ins.run(id, i.uid, i.kind, text, i.basis, i.confidence, i.createdAt, i.updatedAt, i.status, i.origin === 'local' ? `export:${m.exportId}` : i.origin, duplicate ? 'duplicate' : 'imported')
          }
          return id
        })
      } catch (e) {
        log('importar', m.project.name, `error: ${(e as Error).message}`)
        throw e
      }
      // después de la transacción: el Cerebro tiene las suyas y su importación es repetible sin duplicar
      const project = projectId ? projectRow(projectId)!.name : m.project.name
      let note = 'correcto'
      if (parsed.brain.items.length) {
        if (listExclusions(conn).some((e) => e.kind === 'project' && e.value === normProject(project))) note = 'correcto; el Cerebro no se importó porque el proyecto está excluido'
        else {
          try {
            const r = importBrain(conn, parsed.brain, { importId, packageName: m.project.name, logicalId: m.project.logicalId, project: normProject(project), repoId: projectId || 0 })
            note = `correcto; cerebro: ${r.added} pendientes, ${r.duplicates} ya conocidos, ${r.conflicts} en conflicto`
          } catch (e) {
            note = `importado sin el Cerebro: ${(e as Error).message}`
          }
        }
      }
      opened.delete(token)
      log('importar', m.project.name, note)
      return toImport(importRow(importId))
    },
    imports: (): KxImport[] => (conn.prepare('SELECT * FROM pai_kx_imports ORDER BY id DESC LIMIT 100').all() as Row[]).map(toImport),
    items(importId: number): KxItem[] {
      activeImport(importId)
      return itemsOf(importId)
    },
    link(importId: number, projectId: number): KxImport {
      const r = activeImport(importId)
      if (conn.prepare("SELECT 1 FROM pai_kx_items WHERE import_id = ? AND state IN ('adopted','proposed')").get(importId)) throw new Error('Ya hay elementos aplicados a un proyecto: revierte la importación para asociarla a otro.')
      if (projectId) authorized(projectId)
      inTx(conn, () => {
        conn.prepare('UPDATE pai_kx_imports SET project_id = ? WHERE id = ?').run(projectId || 0, importId)
        conn.prepare("UPDATE pai_kx_items SET match = '', match_confidence = 0, evidence = '[]' WHERE import_id = ?").run(importId)
      })
      log('asociar', String(r.name), 'correcto')
      return toImport(importRow(importId))
    },

    // ── continuidad V1/V2 ──
    compare(importId: number): KxComparison {
      const r = activeImport(importId)
      const projectId = toImport(r).projectId
      if (!projectId) throw new Error('Asocia primero la importación a un proyecto local.')
      const auth = authorized(projectId)
      const v2 = snapshot(conn, projectId, cleanerFor(auth.root))
      if (!analysisUsable(v2.state, v2.analyzedAt)) throw new Error('El proyecto local no está analizado: explóralo en «Carpetas autorizadas» y vuelve a comparar.')
      const v1 = JSON.parse(String(r.snapshot)) as Snapshot
      // catalogado pero sin analizar: todo símbolo parecería eliminado
      if (v1.symbols.length && !v2.symbols.length && v2.files.some((f) => f.kind === 'code')) throw new Error('El proyecto local no está analizado: explóralo y analízalo en «Carpetas autorizadas» y vuelve a comparar.')
      const diff = diffSnapshots(v1, v2)
      const classify = createClassifier(v1, v2, diff)
      const notes: string[] = []
      if (!v1.analyzedAt) notes.push('El paquete no trae análisis del origen: los estados se basan solo en el proyecto local.')
      if (v1.truncated || v2.truncated) notes.push('Alguna de las dos fotos es parcial: la confianza se reduce.')
      if (v2.state === 'stale') notes.push('El análisis local está desactualizado: conviene volver a explorar.')
      notes.push('La coincidencia es estática (rutas, hashes, símbolos y dependencias): revisa cada cambio antes de adoptarlo.')
      const counts: Record<KxMatchStatus, number> = { vigente: 0, modificado: 0, obsoleto: 0, 'no-encontrado': 0, contradictorio: 0, revision: 0 }
      inTx(conn, () => {
        const set = conn.prepare('UPDATE pai_kx_items SET match = ?, match_confidence = ?, evidence = ? WHERE id = ?')
        for (const i of conn.prepare("SELECT id, text FROM pai_kx_items WHERE import_id = ? AND kind <> 'history'").all(importId) as Row[]) {
          let v = classify(String(i.text))
          const clash = pk.findConflict(projectId, String(i.text))
          if (clash) v = { match: 'contradictorio', confidence: 0.6, evidence: [`Choca con lo confirmado aquí: «${clash.text.slice(0, 160)}»`, ...v.evidence] }
          counts[v.match]++
          set.run(v.match, v.confidence, JSON.stringify(v.evidence), i.id)
        }
      })
      log('comparar', String(r.name), 'correcto')
      return { importId, projectName: projectRow(projectId)!.name, comparedAt: now(), ...diff, counts, items: itemsOf(importId), notes }
    },

    /** Decisión explícita del usuario sobre UN elemento importado. */
    itemAction(itemId: number, action: KxItemAction, resolution?: 'replace' | 'keep-both'): KxItem {
      const i = conn.prepare('SELECT * FROM pai_kx_items WHERE id = ?').get(itemId) as Row | undefined
      if (!i) throw new Error('Elemento no encontrado.')
      const imp = activeImport(Number(i.import_id))
      const projectId = toImport(imp).projectId
      const done = (): KxItem => toItem(conn.prepare('SELECT * FROM pai_kx_items WHERE id = ?').get(itemId) as Row, projectId)
      if (action === 'dismiss') {
        if (i.state !== 'imported' && i.state !== 'duplicate') throw new Error('El elemento ya se aplicó.')
        conn.prepare("UPDATE pai_kx_items SET state = 'dismissed' WHERE id = ?").run(itemId)
        return done()
      }
      if (action !== 'adopt' && action !== 'propose') throw new Error('La acción no es válida.')
      if (!projectId) throw new Error('Asocia primero la importación a un proyecto local.')
      authorized(projectId)
      if (i.state !== 'imported') throw new Error('El elemento ya está resuelto o duplicado.')
      if (i.kind === 'history') throw new Error('El historial se conserva como referencia: no se aplica.')
      if (action === 'adopt' && !adoptable(i)) throw new Error('Solo se puede adoptar conocimiento vigente en su origen; las propuestas pendientes siguen siendo propuestas.')
      const text = String(i.text)
      const kind: CandidateKind = i.kind === 'decision' ? 'architectural-decision' : 'contextual-observation'
      inTx(conn, () => {
        if (action === 'adopt' && pkTx.findConflict(projectId, text) && !resolution) throw new Error('Choca con conocimiento confirmado: elige reemplazarlo o conservar ambos.')
        const proposal = pkTx.propose({ kind, scope: 'project', text, origin: 'user', confidence: Number(i.confidence), dedupe: topicTokens(text).join(' ').slice(0, 100) || text.slice(0, 100) }, projectId, `kx:${imp.id}`)
        if (!proposal) throw new Error('No se puede añadir: ya se conoce, ya se propuso (o rechazó) antes, o la bandeja de propuestas está llena.')
        if (action === 'propose') return void conn.prepare("UPDATE pai_kx_items SET state = 'proposed' WHERE id = ?").run(itemId)
        const { entry } = pkTx.confirmProject(proposal.id, undefined, resolution)
        conn.prepare("UPDATE pai_kx_items SET state = 'adopted', entry_id = ?, replaced_id = ? WHERE id = ?").run(entry.id, resolution === 'replace' ? proposal.conflictWith : 0, itemId)
      })
      log(action === 'adopt' ? 'adoptar' : 'proponer', String(imp.name), 'correcto')
      return done()
    },

    /** Deshace una importación: retira lo adoptado, restaura lo reemplazado y borra sus propuestas. El historial permanece. */
    revert(importId: number): KxImport {
      const r = activeImport(importId)
      inTx(conn, () => {
        const note = (entry: number, project: number, action: string, oldText: string, newText: string): void =>
          void conn.prepare('INSERT INTO pai_pk_history (entry_id, proposal_id, project_id, action, old_text, new_text, at) VALUES (?,0,?,?,?,?,?)').run(entry, project, action, oldText, newText, now())
        const entry = (id: number): Row | undefined => conn.prepare('SELECT * FROM pai_pk_entries WHERE id = ?').get(id) as Row | undefined
        for (const i of conn.prepare("SELECT entry_id, replaced_id FROM pai_kx_items WHERE import_id = ? AND state = 'adopted' ORDER BY id DESC").all(importId) as Row[]) {
          const e = entry(Number(i.entry_id))
          if (e?.status !== 'active') continue
          conn.prepare("UPDATE pai_pk_entries SET status = 'superseded', updated_at = ? WHERE id = ?").run(now(), e.id)
          note(Number(e.id), Number(e.project_id), 'retract', String(e.text), '')
          const old = entry(Number(i.replaced_id))
          if (old?.status === 'superseded') {
            conn.prepare("UPDATE pai_pk_entries SET status = 'active', updated_at = ? WHERE id = ?").run(now(), old.id)
            note(Number(old.id), Number(old.project_id), 'restore', '', String(old.text))
          }
        }
        // solo las pendientes y las que respaldan lo adoptado: lo que el usuario confirmó o rechazó por su cuenta es suyo
        conn
          .prepare("DELETE FROM pai_pk_proposals WHERE source_conv = ? AND (status = 'pending' OR id IN (SELECT e.proposal_id FROM pai_pk_entries e JOIN pai_kx_items i ON i.entry_id = e.id WHERE i.import_id = ? AND i.state = 'adopted'))")
          .run(`kx:${importId}`, importId)
        conn.prepare('DELETE FROM pai_kx_items WHERE import_id = ?').run(importId)
        conn.prepare("UPDATE pai_kx_imports SET state = 'reverted', snapshot = '{}', links = '[]' WHERE id = ?").run(importId)
      })
      revertBrain(conn, importId)
      log('revertir', String(r.name), 'correcto')
      return toImport(importRow(importId))
    }
  }
}
export type Portability = ReturnType<typeof createPortability>
