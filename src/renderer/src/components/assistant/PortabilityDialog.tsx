import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { KxComparison, KxImport, KxItem, KxItemAction, KxLogEntry, KxMailStatus, KxMatchStatus, KxPreview, KxProject } from '../../../../shared/types'
import { useUi } from '../../ui'
import { ExportFlow, ImportFlow } from './KxProject'

const MATCH: Record<KxMatchStatus, string> = { vigente: 'Vigente', modificado: 'Modificado', obsoleto: 'Obsoleto', 'no-encontrado': 'No encontrado', contradictorio: 'Contradictorio', revision: 'Pendiente de revisión' }
const KIND: Record<KxItem['kind'], string> = { fact: 'Hecho', decision: 'Decisión', proposal: 'Propuesta sin confirmar', summary: 'Resumen', observation: 'Observación', history: 'Historial' }
const BASIS: Record<KxItem['basis'], string> = { 'verified-code': 'verificado en el código', 'user-confirmed': 'confirmado por el usuario', derived: 'derivado de evidencia', inferred: 'inferido', unknown: 'desconocido', outdated: 'desactualizado' }
const STATE: Record<KxItem['state'], string> = { imported: 'Importado (sin aplicar)', adopted: 'Adoptado', proposed: 'Enviado a propuestas', dismissed: 'Descartado', duplicate: 'Duplicado' }
const kb = (n: number): string => `${Math.max(1, Math.round(n / 1024))} KB`
const when = (t: number): string => new Date(t).toLocaleString()

type Tab = 'export' | 'import' | 'log'

export function PortabilityDialog({ onClose, onAsk }: { onClose(): void; onAsk?(projectId: number, text: string): void }): ReactNode {
  const [tab, setTab] = useState<Tab>('export')
  return (
    <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog asst-dialog asst-kx" role="dialog" aria-modal="true" aria-labelledby="kx-title">
        <h2 id="kx-title">Portabilidad del conocimiento</h2>
        <p className="asst-hint">
          Lleva un proyecto a otra instalación: su conocimiento y, si eliges «Proyecto completo», también sus archivos. Nunca incluye credenciales, archivos sensibles, conversaciones ni tu memoria personal. Nada sale sin que lo pidas tú.
        </p>
        <div className="asst-kx-tabs" role="tablist">
          {(['export', 'import', 'log'] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} className={`btn sm ${tab === t ? 'primary' : 'ghost'}`} onClick={() => setTab(t)}>
              {t === 'export' ? 'Exportar' : t === 'import' ? 'Importar' : 'Historial'}
            </button>
          ))}
        </div>
        {tab === 'export' ? <ExportFlow mail={(preview, pass, passOk, encrypted) => <MailSection preview={preview} pass={pass} passOk={passOk} encrypted={encrypted} />} /> : tab === 'import' ? <ImportTab onAsk={onAsk} /> : <LogTab />}
        <div className="asst-actions">
          <button className="btn" onClick={onClose}>Cerrar</button>
        </div>
      </div>
    </div>
  )
}

function MailSection({ preview, pass, passOk, encrypted }: { preview: KxPreview; pass?: string; passOk: boolean; encrypted: boolean }): ReactNode {
  const ui = useUi()
  const [st, setSt] = useState<KxMailStatus | null>(null)
  const [to, setTo] = useState('')
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')
  useEffect(() => {
    void ui.run('personal:kx-mail-status').then((r) => r && setSt(r))
  }, [ui])
  if (!st) return null
  const tooBig = preview.size > st.maxBytes
  const act = async (channel: 'personal:kx-mail-connect' | 'personal:kx-mail-disconnect', label: string): Promise<void> => {
    setBusy(label)
    const r = await ui.run(channel)
    setBusy('')
    if (r) setSt(r)
  }
  const send = async (): Promise<void> => {
    setNote('')
    setBusy('Enviando…')
    const r = await ui.run('personal:kx-mail-send', preview.previewId, to.trim(), pass)
    setBusy('')
    if (r) setNote(r.sent ? `Enviado a ${r.recipient} (${kb(r.size)}).` : r.reason)
  }
  return (
    <details className="asst-kx-mail">
      <summary>Enviar por correo (opcional)</summary>
      {!st.configured ? (
        <p className="asst-hint">No hay correo configurado: la exportación funciona igual guardando el archivo. Para usar Outlook, añade el identificador de aplicación en Ajustes.</p>
      ) : !st.connected ? (
        <>
          <p className="asst-hint">Proveedor: Microsoft (Outlook). Solo se pide permiso para enviar; la contraseña se escribe en la web de Microsoft.</p>
          <button className="btn sm" disabled={!!busy} onClick={() => void act('personal:kx-mail-connect', 'Esperando la autorización en el navegador…')}>Conectar Outlook</button>
        </>
      ) : (
        <>
          <p>Cuenta: <b>{st.account}</b> (Microsoft) <button className="btn sm ghost" onClick={() => void act('personal:kx-mail-disconnect', 'Desconectando…')}>Desconectar</button></p>
          <p className="asst-hint">Adjunto: {preview.fileName}.{encrypted ? 'nxkx' : 'zip'} · {kb(preview.size)} · {encrypted ? 'cifrado' : 'sin cifrar (recomendamos cifrar)'}. Microsoft y el destinatario conservarán copia del mensaje.</p>
          {tooBig && <p className="asst-kx-warn">Supera los {kb(st.maxBytes)} que admite el envío: guárdalo como archivo.</p>}
          <div className="asst-kx-row">
            <input type="email" aria-label="Destinatario" placeholder="destinatario@dominio" value={to} onChange={(e) => setTo(e.target.value)} />
            <button className="btn sm" disabled={!to.trim() || tooBig || !passOk || !!busy} onClick={() => void send()}>Enviar…</button>
          </div>
        </>
      )}
      {busy && <p className="asst-hint" role="status">{busy}</p>}
      {st.error && <p className="asst-error" role="alert">{st.error}</p>}
      {note && <p role="status">{note}</p>}
    </details>
  )
}

function ImportTab({ onAsk }: { onAsk?(projectId: number, text: string): void }): ReactNode {
  const ui = useUi()
  const [imports, setImports] = useState<KxImport[] | null>(null)
  const [projects, setProjects] = useState<KxProject[]>([])
  const [open, setOpen] = useState(0)

  const load = useCallback(async () => {
    setImports((await ui.run('personal:kx-imports')) ?? [])
    setProjects((await ui.run('personal:kx-projects')) ?? [])
  }, [ui])
  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="asst-kx-body">
      <ImportFlow projects={projects} onImported={(id) => (id && setOpen(id), void load())} onAsk={onAsk} />
      <h3>Conocimiento importado</h3>
      {!imports ? (
        <p className="asst-hint" role="status">Cargando…</p>
      ) : !imports.length ? (
        <p className="asst-hint">Todavía no has importado ningún paquete.</p>
      ) : (
        imports.map((i) => (
          <article key={i.id} className="asst-kx-import">
            <header>
              <b>{i.name}</b>
              <small>
                {i.state === 'reverted' ? 'Revertida' : i.projectName ? `Asociado a ${i.projectName}` : 'Sin asociar'} · {when(i.importedAt)} · {i.items} elementos · {i.adopted} adoptados{i.conflicts ? ` · ${i.conflicts} conflictos` : ''}
              </small>
              {i.state === 'active' && <button className="btn sm" aria-expanded={open === i.id} onClick={() => setOpen(open === i.id ? 0 : i.id)}>Revisar</button>}
            </header>
            {open === i.id && i.state === 'active' && <ImportDetail imp={i} projects={projects} onChanged={load} />}
          </article>
        ))
      )}
    </div>
  )
}

function ImportDetail({ imp, projects, onChanged }: { imp: KxImport; projects: KxProject[]; onChanged(): Promise<void> }): ReactNode {
  const ui = useUi()
  const [items, setItems] = useState<KxItem[] | null>(null)
  const [cmp, setCmp] = useState<KxComparison | null>(null)
  const [busy, setBusy] = useState('')

  // silencioso y sin depender de `ui`: al revertir, este detalle aún está montado y no debe mostrar un error
  const load = useCallback(async () => {
    const r = await window.api.call('personal:kx-items', imp.id).catch(() => null)
    if (r) setItems(r)
  }, [imp.id])
  useEffect(() => {
    void load()
  }, [load, imp.projectId])

  const compare = async (): Promise<void> => {
    setBusy('Comparando con el proyecto local…')
    const r = await ui.run('personal:kx-compare', imp.id)
    setBusy('')
    if (!r) return
    setCmp(r)
    setItems(r.items)
  }
  const act = async (item: KxItem, action: KxItemAction, resolution?: 'replace' | 'keep-both'): Promise<void> => {
    if (!(await ui.run('personal:kx-item-action', item.id, action, resolution))) return
    await load()
    await onChanged()
  }
  const link = async (pid: number): Promise<void> => {
    if (await ui.run('personal:kx-link', imp.id, pid)) {
      setCmp(null)
      await onChanged()
    }
  }
  const revert = async (): Promise<void> => {
    if (!(await ui.confirm(`Se retirará lo adoptado desde «${imp.name}», se restaurará lo que reemplazó y se borrará lo importado. El historial se conserva.`, { title: 'Revertir importación', confirmLabel: 'Revertir', danger: true }))) return
    if (await ui.run('personal:kx-revert', imp.id)) await onChanged()
  }

  return (
    <div>
      <div className="asst-kx-row">
        <label>
          Proyecto{' '}
          <select value={imp.projectId} onChange={(e) => void link(Number(e.target.value))}>
            <option value={0}>Sin asociar</option>
            {imp.projectId > 0 && !projects.some((p) => p.id === imp.projectId && p.ready) && <option value={imp.projectId} disabled>{imp.projectName} — sin permiso</option>}
            {projects.filter((p) => p.ready).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <button className="btn sm" disabled={!imp.projectId || !!busy} onClick={() => void compare()}>Comparar V1/V2</button>
        <button className="btn sm danger" onClick={() => void revert()}>Revertir importación</button>
      </div>
      {busy && <p className="asst-hint" role="status">{busy}</p>}
      {cmp && (
        <section aria-label="Comparación">
          <p>
            Archivos: {cmp.files.unchanged} sin cambios, {cmp.files.modified.length} modificados, {cmp.files.moved.length} movidos, {cmp.files.removed.length} eliminados, {cmp.files.added.length} nuevos, {cmp.files.ambiguous.length} ambiguos.
          </p>
          <ul>
            {cmp.files.moved.map((m) => <li key={m.from}>{m.from} → {m.to} ({Math.round(m.confidence * 100)} %, {m.why})</li>)}
            {cmp.files.removed.map((p) => <li key={p}>Eliminado: {p}</li>)}
            {cmp.files.added.slice(0, 30).map((p) => <li key={p}>Nuevo: {p}</li>)}
            {cmp.renamedSymbols.map((r) => <li key={r.file + r.from}>Posible renombrado en {r.file}: {r.from} → {r.to}</li>)}
            {cmp.dependencies.removed.map((d) => <li key={d}>Dependencia retirada: {d}</li>)}
            {cmp.dependencies.added.map((d) => <li key={d}>Dependencia nueva: {d}</li>)}
            {cmp.dependencies.changed.map((d) => <li key={d}>Versión distinta: {d}</li>)}
          </ul>
          <p>{(Object.keys(MATCH) as KxMatchStatus[]).map((k) => `${MATCH[k]}: ${cmp.counts[k]}`).join(' · ')}</p>
          {cmp.notes.map((n) => <p key={n} className="asst-hint">{n}</p>)}
        </section>
      )}
      {!items ? (
        <p className="asst-hint" role="status">Cargando…</p>
      ) : (
        <ul className="asst-kx-items">
          {items.map((i) => (
            <li key={i.id}>
              <p>{i.text}</p>
              <small>
                {KIND[i.kind]} · {BASIS[i.basis]} · {when(i.sourceCreatedAt)} · {STATE[i.state]}
                {i.match ? <> · <b className={`asst-kx-m asst-kx-${i.match}`}>{MATCH[i.match]}</b>{i.matchConfidence ? ` (${Math.round(i.matchConfidence * 100)} %)` : ''}</> : null}
              </small>
              {i.evidence.length > 0 && <small>{i.evidence.join(' · ')}</small>}
              {i.conflictWith && <small className="asst-kx-warn">Conflicto con lo confirmado aquí: «{i.conflictWith}»</small>}
              {i.state === 'imported' && i.kind !== 'history' && (
                <div className="asst-kx-row">
                  {i.kind !== 'proposal' && i.sourceStatus === 'active' && imp.projectId > 0 && (
                    i.conflictWith ? (
                      <>
                        <button className="btn sm" onClick={() => void act(i, 'adopt', 'replace')}>Reemplazar lo actual</button>
                        <button className="btn sm" onClick={() => void act(i, 'adopt', 'keep-both')}>Conservar ambos</button>
                      </>
                    ) : (
                      <button className="btn sm" onClick={() => void act(i, 'adopt')}>Adoptar</button>
                    )
                  )}
                  {imp.projectId > 0 && <button className="btn sm ghost" onClick={() => void act(i, 'propose')}>Proponer</button>}
                  <button className="btn sm ghost" onClick={() => void act(i, 'dismiss')}>Descartar</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function LogTab(): ReactNode {
  const ui = useUi()
  const [log, setLog] = useState<KxLogEntry[] | null>(null)
  useEffect(() => {
    void ui.run('personal:kx-log').then((r) => setLog(r ?? []))
  }, [ui])
  if (!log) return <p className="asst-hint" role="status">Cargando…</p>
  if (!log.length) return <p className="asst-hint">Aún no hay operaciones.</p>
  return (
    <ul className="asst-kx-items">
      {log.map((l) => (
        <li key={l.id}>
          <p>{l.op}{l.project ? ` · ${l.project}` : ''}: {l.result}</p>
          <small>{when(l.at)}{l.destination ? ` · ${l.destination}` : ''}</small>
        </li>
      ))}
    </ul>
  )
}
