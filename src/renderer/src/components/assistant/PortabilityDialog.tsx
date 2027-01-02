import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { KxComparison, KxImport, KxInspection, KxItem, KxItemAction, KxLogEntry, KxMailStatus, KxMatchStatus, KxMode, KxOpenResult, KxPreview, KxProject } from '../../../../shared/types'
import { useUi } from '../../ui'

const MATCH: Record<KxMatchStatus, string> = { vigente: 'Vigente', modificado: 'Modificado', obsoleto: 'Obsoleto', 'no-encontrado': 'No encontrado', contradictorio: 'Contradictorio', revision: 'Pendiente de revisión' }
const KIND: Record<KxItem['kind'], string> = { fact: 'Hecho', decision: 'Decisión', proposal: 'Propuesta sin confirmar', summary: 'Resumen', observation: 'Observación', history: 'Historial' }
const BASIS: Record<KxItem['basis'], string> = { 'verified-code': 'verificado en el código', 'user-confirmed': 'confirmado por el usuario', derived: 'derivado de evidencia', inferred: 'inferido', unknown: 'desconocido', outdated: 'desactualizado' }
const STATE: Record<KxItem['state'], string> = { imported: 'Importado (sin aplicar)', adopted: 'Adoptado', proposed: 'Enviado a propuestas', dismissed: 'Descartado', duplicate: 'Duplicado' }
const COUNT: Record<string, string> = { archivos: 'archivos', dependencias: 'dependencias', vinculos: 'vínculos', fact: 'hechos', decision: 'decisiones', proposal: 'propuestas', summary: 'resúmenes', observation: 'observaciones', history: 'historial', cerebro: 'del Cerebro' }
const counts = (c: Record<string, number>): string => Object.entries(c).map(([k, v]) => `${COUNT[k] ?? k}: ${v}`).join(', ')
const kb = (n: number): string => `${Math.max(1, Math.round(n / 1024))} KB`
const when = (t: number): string => new Date(t).toLocaleString()

type Tab = 'export' | 'import' | 'log'

export function PortabilityDialog({ onClose }: { onClose(): void }): ReactNode {
  const [tab, setTab] = useState<Tab>('export')
  return (
    <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog asst-dialog asst-kx" role="dialog" aria-modal="true" aria-labelledby="kx-title">
        <h2 id="kx-title">Portabilidad del conocimiento</h2>
        <p className="asst-hint">
          Lleva a otra instalación lo que NexuWorkspace sabe de un proyecto. No incluye código fuente, credenciales, archivos sensibles, conversaciones ni tu memoria personal. Nada sale sin que lo pidas tú.
        </p>
        <div className="asst-kx-tabs" role="tablist">
          {(['export', 'import', 'log'] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} className={`btn sm ${tab === t ? 'primary' : 'ghost'}`} onClick={() => setTab(t)}>
              {t === 'export' ? 'Exportar' : t === 'import' ? 'Importar' : 'Historial'}
            </button>
          ))}
        </div>
        {tab === 'export' ? <ExportTab /> : tab === 'import' ? <ImportTab /> : <LogTab />}
        <div className="asst-actions">
          <button className="btn" onClick={onClose}>Cerrar</button>
        </div>
      </div>
    </div>
  )
}

function ExportTab(): ReactNode {
  const ui = useUi()
  const [projects, setProjects] = useState<KxProject[] | null>(null)
  const [pid, setPid] = useState(0)
  const [mode, setMode] = useState<KxMode>('knowledge')
  const [include, setInclude] = useState({ proposals: true, observations: true, history: true })
  const [preview, setPreview] = useState<KxPreview | null>(null)
  const [view, setView] = useState<{ path: string; text: string } | null>(null)
  const [encrypt, setEncrypt] = useState(false)
  const [pass, setPass] = useState('')
  const [pass2, setPass2] = useState('')
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')

  useEffect(() => {
    void ui.run('personal:kx-projects').then((r) => {
      setProjects(r ?? [])
      setPid(r?.find((p) => p.ready)?.id ?? 0)
    })
    // solo al abrir: un aviso cambia `ui` y no debe pisar el proyecto elegido
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const reset = (): void => {
    setPreview(null)
    setView(null)
    setNote('')
  }
  const generate = async (): Promise<void> => {
    reset()
    setBusy('Preparando el paquete…')
    const r = await ui.run('personal:kx-preview', { projectId: pid, mode, include })
    setBusy('')
    if (r) setPreview(r)
  }
  const passOk = !encrypt || (pass.length >= 10 && pass === pass2)
  const save = async (): Promise<void> => {
    if (!preview) return
    setBusy('Guardando…')
    const r = await ui.run('personal:kx-export', preview.previewId, encrypt ? pass : undefined)
    setBusy('')
    if (r) setNote(r.canceled ? 'Guardado cancelado: no se ha escrito nada.' : `Guardado en ${r.path} (${kb(r.size)}${r.encrypted ? ', cifrado' : ', sin cifrar'}).`)
  }
  const chosen = projects?.find((p) => p.id === pid)

  if (!projects) return <p className="asst-hint" role="status">Cargando proyectos…</p>
  if (!projects.length) return <p className="asst-hint">Aún no hay carpetas autorizadas. Añade una en «Carpetas autorizadas», prepárala y explórala.</p>
  return (
    <div className="asst-kx-body">
      <label className="asst-kx-field">
        Proyecto
        <select value={pid} onChange={(e) => (setPid(Number(e.target.value)), reset())}>
          <option value={0}>Elige un proyecto…</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id} disabled={!p.ready}>{p.name}{p.ready ? '' : ` — ${p.reason}`}</option>
          ))}
        </select>
      </label>
      <fieldset>
        <legend>Qué exportar</legend>
        <label><input type="radio" name="kx-mode" checked={mode === 'knowledge'} onChange={() => (setMode('knowledge'), reset())} /> Conocimiento: resúmenes, hechos, decisiones, relaciones e historial</label>
        <label><input type="radio" name="kx-mode" checked={mode === 'continuity'} onChange={() => (setMode('continuity'), reset())} /> Continuidad completa: además, estructura, flujos, comandos, configuración e integraciones</label>
        {(['proposals', 'observations', 'history'] as const).map((k) => (
          <label key={k}>
            <input type="checkbox" checked={include[k]} onChange={(e) => (setInclude({ ...include, [k]: e.target.checked }), reset())} />{' '}
            {k === 'proposals' ? 'Propuestas pendientes (marcadas como sin confirmar)' : k === 'observations' ? 'Observaciones de la carpeta' : 'Historial y planes'}
          </label>
        ))}
      </fieldset>
      <button className="btn" disabled={!pid || !chosen?.ready || !!busy} onClick={() => void generate()}>Revisar contenido</button>
      {busy && <p className="asst-hint" role="status">{busy}</p>}
      {preview && (
        <section aria-label="Revisión del paquete">
          <h3>Revisión antes de exportar</h3>
          <p>{preview.files.length} archivos · {kb(preview.size)} · {counts(preview.counts)}</p>
          {preview.warnings.map((w) => <p key={w} className="asst-kx-warn">{w}</p>)}
          {preview.findings.length ? (
            <ul className="asst-kx-warn">{preview.findings.map((f) => <li key={f}>{f}</li>)}</ul>
          ) : (
            <p className="asst-hint">No se detectaron secretos. La detección es por patrones: revisa los archivos.</p>
          )}
          <ul className="asst-kx-files">
            {preview.files.map((f) => (
              <li key={f.path}>
                <button className="btn sm ghost" onClick={() => void ui.run('personal:kx-preview-file', preview.previewId, f.path).then((t) => t !== undefined && setView({ path: f.path, text: t }))}>{f.path}</button>
              </li>
            ))}
          </ul>
          {view && (
            <>
              <b>{view.path}</b>
              <pre className="asst-kx-view" tabIndex={0}>{view.text}</pre>
            </>
          )}
          <label><input type="checkbox" checked={encrypt} onChange={(e) => setEncrypt(e.target.checked)} /> Cifrar con contraseña</label>
          {encrypt && (
            <div className="asst-kx-row">
              <input type="password" aria-label="Contraseña" placeholder="Contraseña (mín. 10)" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} />
              <input type="password" aria-label="Repite la contraseña" placeholder="Repítela" autoComplete="new-password" value={pass2} onChange={(e) => setPass2(e.target.value)} />
              <small className="asst-hint">No se guarda en ningún sitio: si la pierdes, el paquete no se puede abrir.</small>
            </div>
          )}
          <button className="btn primary" disabled={!passOk || !!busy} onClick={() => void save()}>Guardar en archivo…</button>
          {note && <p role="status">{note}</p>}
          <MailSection preview={preview} pass={encrypt ? pass : undefined} passOk={passOk} encrypted={encrypt} />
        </section>
      )}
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

function ImportTab(): ReactNode {
  const ui = useUi()
  const [imports, setImports] = useState<KxImport[] | null>(null)
  const [projects, setProjects] = useState<KxProject[]>([])
  const [locked, setLocked] = useState<{ token: string; fileName: string; error: string } | null>(null)
  const [found, setFound] = useState<KxInspection | null>(null)
  const [target, setTarget] = useState(0)
  const [pass, setPass] = useState('')
  const [open, setOpen] = useState(0)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')

  const load = useCallback(async () => {
    setImports((await ui.run('personal:kx-imports')) ?? [])
    setProjects((await ui.run('personal:kx-projects')) ?? [])
  }, [ui])
  useEffect(() => {
    void load()
  }, [load])

  const take = (r: KxOpenResult | undefined): void => {
    if (!r) return
    if (r.status === 'canceled') return setNote('No se eligió ningún archivo.')
    if (r.status === 'locked') return setLocked(r)
    setLocked(null)
    setPass('')
    setFound(r.inspection)
    setTarget(r.inspection.candidates[0]?.projectId ?? 0)
  }
  const choose = async (): Promise<void> => {
    setNote('')
    setFound(null)
    setLocked(null)
    setBusy('Comprobando el paquete…')
    const r = await ui.run('personal:kx-open')
    setBusy('')
    take(r)
  }
  const confirm = async (): Promise<void> => {
    if (!found) return
    setBusy('Importando…')
    const r = await ui.run('personal:kx-import', found.token, target)
    setBusy('')
    if (!r) return
    setFound(null)
    setNote(`Importado «${r.name}»: ${r.items} elementos, ${r.duplicates} duplicados, ${r.conflicts} conflictos. Nada se ha dado por confirmado.`)
    setOpen(r.id)
    await load()
  }
  const cancel = async (): Promise<void> => {
    if (found) await ui.run('personal:kx-discard', found.token)
    setFound(null)
    setLocked(null)
    setNote('Importación cancelada: no se ha guardado nada.')
  }

  return (
    <div className="asst-kx-body">
      <button className="btn" disabled={!!busy} onClick={() => void choose()}>Elegir paquete…</button>
      {busy && <p className="asst-hint" role="status">{busy}</p>}
      {locked && (
        <form
          className="asst-kx-row"
          onSubmit={(e) => {
            e.preventDefault()
            void ui.run('personal:kx-unlock', locked.token, pass).then(take)
          }}
        >
          <span>«{locked.fileName}» está cifrado.</span>
          <input type="password" aria-label="Contraseña del paquete" value={pass} onChange={(e) => setPass(e.target.value)} />
          <button className="btn sm primary" disabled={!pass}>Abrir</button>
          <button type="button" className="btn sm" onClick={() => void cancel()}>Cancelar</button>
          {locked.error && <p className="asst-error" role="alert">{locked.error}</p>}
        </form>
      )}
      {found && (
        <section aria-label="Resumen del paquete">
          <h3>{found.name}</h3>
          <p>{found.mode === 'continuity' ? 'Continuidad completa' : 'Solo conocimiento'} · exportado el {when(found.createdAt)} · formato v{found.schemaVersion} · {found.encrypted ? 'cifrado' : 'sin cifrar'} · integridad correcta</p>
          <p>{counts(found.counts)}</p>
          {found.warnings.map((w) => <p key={w} className="asst-kx-warn">{w}</p>)}
          {found.duplicateOf ? (
            <p className="asst-kx-warn">Este paquete ya está importado.</p>
          ) : (
            <label className="asst-kx-field">
              Asociar a un proyecto local
              <select value={target} onChange={(e) => setTarget(Number(e.target.value))}>
                <option value={0}>Sin asociar por ahora</option>
                {projects.filter((p) => p.ready).map((p) => {
                  const c = found.candidates.find((x) => x.projectId === p.id)
                  return <option key={p.id} value={p.id}>{p.name}{c ? ` — ${c.why}` : ''}</option>
                })}
              </select>
            </label>
          )}
          <div className="asst-kx-row">
            <button className="btn primary" disabled={!!found.duplicateOf || !!busy} onClick={() => void confirm()}>Importar</button>
            <button className="btn" onClick={() => void cancel()}>Cancelar</button>
          </div>
        </section>
      )}
      {note && <p role="status">{note}</p>}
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
