import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { PersonalPiFileRow, PersonalPiGraph, PersonalPiItemDetail, PersonalPiPage, PersonalPiRelationRow, PersonalPiSymbolRow, PersonalPkEntry, PersonalPkHistory, PersonalPkOverview } from '../../../../shared/types'
import { useUi } from '../../ui'
import { Skeleton } from '../ui/EmptyState'
import { GraphView } from './GraphView'

type Tab = 'summary' | 'files' | 'symbols' | 'graph' | 'learned'
const TOPIC: Record<string, string> = { technology: 'Tecnologías', entrypoint: 'Puntos de entrada', script: 'Scripts', build: 'Construcción', dependency: 'Dependencias', layout: 'Estructura', doc: 'Documentación', hub: 'Archivos centrales', monorepo: 'Monorepo', gap: 'Lo que no se pudo determinar' }
const LEVEL: Record<string, string> = { direct: 'leído directamente', derived: 'derivado', inference: 'inferencia', unknown: 'desconocido' }
const STATUS_TXT: Record<string, string> = { available: 'Al día', stale: 'Posiblemente desactualizado', partial: 'Análisis parcial', 'not-analyzed': 'Sin analizar', error: 'Con error', unavailable: 'No disponible', disabled: 'Memoria personal desactivada' }
type Target = { kind: 'file'; rel: string } | { kind: 'symbol'; key: string } | null

const VIG: Record<string, string> = { current: 'vigente', previous: 'previo', invalid: 'inválido' }
const RES: Record<string, string> = { resolved: 'resuelta', external: 'paquete externo', 'not-found': 'no encontrada', ambiguous: 'ambigua', unsupported: 'no soportada', unverifiable: 'no verificable' }
const ANALYSIS: Record<string, string> = { analyzed: 'analizado', stale: 'desactualizado', pending: 'pendiente', outdated: 'versión antigua', none: 'sin analizador' }

/** Etiqueta de vigencia: lo que no es vigente nunca se presenta como actual. */
function vig(v: string, reason: string): string {
  return v === 'current' ? '' : ` · ${VIG[v] ?? v}${reason && reason !== 'previous' ? ` (${reason})` : ''}`
}

function RelRow({ r, onOpen }: { r: PersonalPiRelationRow; onOpen(rel: string): void }): ReactNode {
  const unresolved = r.resolution !== 'resolved'
  return (
    <li className={unresolved || r.provenance.vigencia !== 'current' ? 'asst-kn-weak' : undefined}>
      <b>{r.kind}</b> {r.symbol || r.specifier}
      {r.to ? <> → <button className="btn sm" onClick={() => onOpen(r.to)}>{r.to}</button></> : null}
      <small>
        {' '}· {RES[r.resolution] ?? r.resolution}{r.detail ? ` (${r.detail})` : ''}{r.typeOnly ? ' · solo tipos' : ''} · línea {r.line}
        {vig(r.provenance.vigencia, r.provenance.invalidReason)} · {r.provenance.analyzer} v{r.provenance.analyzerVersion}
        {r.evidence ? ` · evidencia: ${r.evidence.analyzer} v${r.evidence.version}` : ''}
      </small>
    </li>
  )
}

/** Exploración mínima del conocimiento estructurado de un proyecto autorizado. Solo lee, nunca toca archivos. */
export function KnowledgeDialog({ project, onClose }: { project: { id: number; name: string }; onClose(): void }): ReactNode {
  const ui = useUi()
  const pid = project.id
  const [tab, setTab] = useState<Tab>('summary')
  const [ov, setOv] = useState<PersonalPkOverview | null>(null)
  const [entries, setEntries] = useState<PersonalPkEntry[] | null>(null)
  const [hist, setHist] = useState<PersonalPkHistory[] | null>(null)
  const [gfile, setGfile] = useState('')
  const [text, setText] = useState('')
  const [withPrev, setWithPrev] = useState(false)
  const [denied, setDenied] = useState('')
  const [files, setFiles] = useState<PersonalPiPage<PersonalPiFileRow> | null>(null)
  const [syms, setSyms] = useState<PersonalPiPage<PersonalPiSymbolRow> | null>(null)
  const [target, setTarget] = useState<Target>(null)
  const [outs, setOuts] = useState<PersonalPiPage<PersonalPiRelationRow> | null>(null)
  const [ins, setIns] = useState<PersonalPiPage<PersonalPiRelationRow> | null>(null)
  const [graph, setGraph] = useState<PersonalPiGraph | null>(null)
  const [item, setItem] = useState<PersonalPiItemDetail | null>(null)
  const include = withPrev ? 'withPrevious' : 'current'

  // Si el proyecto deja de estar autorizado, el main lanza: se vacía todo y no se conserva nada anterior.
  const fail = useCallback((): void => {
    setDenied('El proyecto ya no está disponible para consultas (acceso retirado, revocado o con purga pendiente).')
    setFiles(null); setSyms(null); setTarget(null); setOuts(null); setIns(null); setGraph(null); setItem(null); setOv(null); setEntries(null); setHist(null); setGfile('')
  }, [])
  const call = useCallback(
    async <T,>(p: Promise<T | undefined | null>): Promise<T | null> => {
      const r = await p
      if (r == null) { fail(); return null }
      setDenied('')
      return r
    },
    [fail]
  )

  const loadFiles = useCallback(async (offset = 0): Promise<void> => {
    const r = await call(ui.run('personal:pi-files', pid, { pathPrefix: text.trim() || undefined, limit: 50, offset }))
    if (r) setFiles((old) => (offset && old ? { ...r, items: [...old.items, ...r.items] } : r))
  }, [call, ui, pid, text])
  const loadSyms = useCallback(async (offset = 0): Promise<void> => {
    if (!text.trim()) { setSyms(null); return }
    const r = await call(ui.run('personal:pi-symbols', pid, { name: text.trim(), match: 'contains', include, limit: 50, offset }))
    if (r) setSyms((old) => (offset && old ? { ...r, items: [...old.items, ...r.items] } : r))
  }, [call, ui, pid, text, include])

  useEffect(() => { if (tab === 'files') void loadFiles(); else if (tab === 'symbols') void loadSyms() }, [tab, loadFiles, loadSyms])
  // resumen y aprendido se piden una vez por visita a la pestaña (no en cada pulsación)
  useEffect(() => {
    if (tab !== 'summary') return
    void (async () => {
      const r = await call(ui.run('personal:pk-overview', pid))
      if (!r) return
      if (r.status === 'unavailable') { fail(); return }
      setOv(r)
    })()
  }, [tab, call, ui, pid, fail])
  const loadLearned = useCallback(async (): Promise<void> => {
    const [e, h] = await Promise.all([call(ui.run('personal:pk-entries', pid, false)), call(ui.run('personal:pk-history', pid))])
    if (e && h) { setEntries(e); setHist(h) }
  }, [call, ui, pid])
  useEffect(() => { if (tab === 'learned') void loadLearned() }, [tab, loadLearned])
  const retract = async (id: number): Promise<void> => {
    if (!(await ui.confirm('Se retirará esta entrada del conocimiento confirmado del proyecto. Queda en el historial.', { title: 'Retirar conocimiento', confirmLabel: 'Retirar', danger: true }))) return
    if (await ui.run('personal:pk-retract', pid, id)) await loadLearned()
  }
  const showGraph = (rel: string): void => { setGfile(rel); setTab('graph') }

  const open = useCallback(async (t: Target): Promise<void> => {
    setTarget(t); setOuts(null); setIns(null); setGraph(null); setItem(null)
    if (!t) return
    if (t.kind === 'file') {
      const [o, i, g] = await Promise.all([
        call(ui.run('personal:pi-relations', pid, { file: t.rel, direction: 'out', include, limit: 100 })),
        call(ui.run('personal:pi-relations', pid, { file: t.rel, direction: 'in', include, limit: 100 })),
        call(ui.run('personal:pi-graph', pid, { file: t.rel, depth: 2, include }))
      ])
      setOuts(o); setIns(i); setGraph(g)
    } else {
      setItem(await call(ui.run('personal:pi-item', pid, t.key)))
    }
  }, [call, ui, pid, include])
  const openFile = (rel: string): void => { void open({ kind: 'file', rel }) }

  return (
    <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog asst-dialog" role="dialog" aria-modal="true" aria-labelledby="asst-kn-title">
        <h2 id="asst-kn-title">Conocimiento de «{project.name}»</h2>
        <p className="asst-hint">Solo lectura. Muestra lo vigente; lo previo, inválido o sin resolver se marca como tal y nunca se da por cierto.</p>
        {denied ? <p className="asst-error" role="alert">{denied}</p> : null}
        <div className="asst-actions asst-tabs">
          <button className="btn sm" aria-pressed={tab === 'summary'} onClick={() => setTab('summary')}>Resumen</button>
          <button className="btn sm" aria-pressed={tab === 'files'} onClick={() => setTab('files')}>Archivos</button>
          <button className="btn sm" aria-pressed={tab === 'symbols'} onClick={() => setTab('symbols')}>Símbolos</button>
          <button className="btn sm" aria-pressed={tab === 'graph'} onClick={() => setTab('graph')}>Grafo</button>
          <button className="btn sm" aria-pressed={tab === 'learned'} onClick={() => setTab('learned')}>Aprendido</button>
          {tab === 'files' || tab === 'symbols' ? <input aria-label={tab === 'files' ? 'Prefijo de ruta' : 'Nombre del símbolo'} placeholder={tab === 'files' ? 'Prefijo de ruta (src/…)' : 'Nombre del símbolo'} value={text} maxLength={300} onChange={(e) => setText(e.target.value)} /> : null}
          <label><input type="checkbox" checked={withPrev} onChange={(e) => setWithPrev(e.target.checked)} /> Incluir resultados previos</label>
        </div>
        {!denied && tab === 'summary' ? (
          !ov ? <Skeleton label="Cargando resumen" rows={3} /> : (
            <section className="asst-kn-summary" data-testid="kn-summary" aria-label="Resumen del proyecto">
              <p><b className={`asst-st asst-st-${ov.status}`}>{STATUS_TXT[ov.status]}</b>{ov.analyzedAt ? ` · analizado ${new Date(ov.analyzedAt).toLocaleString()}` : ''}</p>
              {ov.reason ? <p className="asst-hint">{ov.reason}</p> : null}
              {ov.facts.length ? (
                <>
                  <p className="asst-hint">Resumen sobre {ov.coverage.files} archivo(s){ov.coverage.truncated ? ' (una muestra: el proyecto es mayor)' : ''}. Esto describe lo observado; lo que no aparece no se da por inexistente.</p>
                  {Object.entries(ov.facts.reduce<Record<string, typeof ov.facts>>((m, f) => ((m[f.topic] ??= []).push(f), m), {})).map(([topic, fs]) => (
                    <details key={topic} open={topic === 'technology' || topic === 'entrypoint'}>
                      <summary>{TOPIC[topic] ?? topic} ({fs.length})</summary>
                      <ul className="asst-kn-list">{fs.map((f, i) => <li key={i} className={f.level === 'unknown' || f.level === 'inference' ? 'asst-kn-weak' : undefined}>{f.text}<small> · {LEVEL[f.level]}{f.evidence.length ? ` · en ${f.evidence.slice(0, 3).join(', ')}` : ''}</small></li>)}</ul>
                    </details>
                  ))}
                </>
              ) : !ov.reason ? <p className="asst-hint">Sin hechos que resumir todavía.</p> : null}
            </section>
          )
        ) : null}
        {!denied && tab === 'graph' ? (
          gfile ? <GraphView pid={pid} file={gfile} include={include} onOpen={showGraph} onDenied={fail} /> : <p className="asst-hint">Elige un archivo en «Archivos» y pulsa «Ver en el grafo» para explorar sus dependencias.</p>
        ) : null}
        {!denied && tab === 'learned' ? (
          !entries || !hist ? <Skeleton label="Cargando conocimiento confirmado" rows={3} /> : (
            <section data-testid="kn-learned" aria-label="Conocimiento confirmado">
              <p className="asst-hint">Solo lo que tú confirmaste. Lo propuesto por el asistente espera en el chat hasta que lo confirmes.</p>
              {entries.length ? <ul className="asst-kn-list">{entries.map((e) => <li key={e.id}>{e.text}<small> · {e.kind} · {new Date(e.updatedAt).toLocaleDateString()} </small><button className="btn sm" onClick={() => void retract(e.id)}>Retirar</button></li>)}</ul> : <p className="asst-hint">Aún no hay conocimiento confirmado para este proyecto.</p>}
              <details><summary>Historial ({hist.length})</summary>
                <ul className="asst-kn-list">{hist.map((h) => <li key={h.id}>{h.action}<small> · {new Date(h.at).toLocaleString()}</small>{h.newText ? <> — {h.newText}</> : null}</li>)}</ul>
              </details>
            </section>
          )
        ) : null}
        {!denied && tab === 'files' ? (
          !files ? <Skeleton label="Cargando archivos" rows={3} /> : files.items.length === 0 ? <p className="asst-hint">{files.reason || 'Sin archivos catalogados con ese criterio.'}</p> : (
            <ul className="asst-kn-list" data-testid="kn-files">
              {files.items.map((f) => (
                <li key={f.rel}><button className="btn sm" onClick={() => openFile(f.rel)}>{f.rel}</button><small> · {ANALYSIS[f.analysis]}{f.hasPrevious ? ' · con resultados previos' : ''}{f.analyzers.length ? ` · ${f.analyzers.map((a) => `${a.id} v${a.version}`).join(', ')}` : ''}</small></li>
              ))}
              {files.truncated ? <li><button className="btn sm" onClick={() => void loadFiles(files.nextOffset ?? 0)}>Mostrar más</button></li> : null}
            </ul>
          )
        ) : null}
        {!denied && tab === 'symbols' ? (
          !text.trim() ? <p className="asst-hint">Escribe parte del nombre. Un nombre puede repetirse en varios archivos: cada resultado es distinto.</p> : !syms ? <Skeleton label="Buscando símbolos" rows={3} /> : syms.items.length === 0 ? <p className="asst-hint">{syms.reason || 'Sin símbolos vigentes con ese nombre.'}</p> : (
            <ul className="asst-kn-list" data-testid="kn-symbols">
              {syms.items.map((s) => (
                <li key={s.key}><button className="btn sm" onClick={() => void open({ kind: 'symbol', key: s.key })}>{s.name}</button><small> · {s.type} · {s.file}:{s.line}{s.exportedAs.length ? ` · exportado como ${s.exportedAs.join(', ')}` : ''}{vig(s.provenance.vigencia, s.provenance.invalidReason)}</small></li>
              ))}
              {syms.truncated ? <li><button className="btn sm" onClick={() => void loadSyms(syms.nextOffset ?? 0)}>Mostrar más</button></li> : null}
            </ul>
          )
        ) : null}
        {!denied && target?.kind === 'file' ? (
          <section className="asst-kn-detail" aria-label="Detalle del archivo" data-testid="kn-detail">
            <h3>{target.rel}</h3>
            {!outs || !ins || !graph ? <Skeleton label="Cargando relaciones" rows={2} /> : (
              <>
                <p><button className="btn sm" onClick={() => showGraph(target.rel)}>Ver en el grafo</button></p>
                <h4>Declara ({outs.items.length}{outs.truncated ? '+' : ''})</h4>
                {outs.items.length ? <ul>{outs.items.map((r) => <RelRow key={r.key} r={r} onOpen={openFile} />)}</ul> : <p className="asst-hint">Sin relaciones vigentes.</p>}
                <h4>Lo importan ({ins.items.length}{ins.truncated ? '+' : ''})</h4>
                {ins.items.length ? <ul>{ins.items.map((r) => <RelRow key={r.key} r={{ ...r, to: r.from }} onOpen={openFile} />)}</ul> : <p className="asst-hint">Nadie lo importa (con correspondencia demostrada).</p>}
                <h4>Dependencias (hasta 2 niveles)</h4>
                {graph.edges.length ? <ul>{graph.edges.map((e) => <li key={`${e.from}|${e.to}|${e.kind}`}>{e.from} → {e.to}<small> · nivel {e.depth} · {e.kind}</small></li>)}</ul> : <p className="asst-hint">{graph.reason || 'Sin dependencias internas demostradas.'}</p>}
                {graph.unresolved ? <p className="asst-hint">{graph.unresolved} dependencia(s) sin resolver: no se muestran como arista porque no están demostradas.</p> : null}
                {graph.truncated ? <p className="asst-hint">Resultado acotado: hay más grafo del que se muestra.</p> : null}
              </>
            )}
          </section>
        ) : null}
        {!denied && target?.kind === 'symbol' ? (
          <section className="asst-kn-detail" aria-label="Detalle del símbolo" data-testid="kn-detail">
            {!item ? <Skeleton label="Cargando símbolo" rows={2} /> : !item.found || !item.symbol ? <p className="asst-hint">{item.reason}</p> : (
              <>
                <h3>{item.symbol.name} <small>({item.symbol.type})</small></h3>
                <p><button className="btn sm" onClick={() => openFile(item.symbol!.file)}>{item.symbol.file}</button> línea {item.symbol.line}<small>{vig(item.symbol.provenance.vigencia, item.symbol.provenance.invalidReason)} · {item.symbol.provenance.analyzer} v{item.symbol.provenance.analyzerVersion} · {item.symbol.provenance.origin}</small></p>
                <h4>Quién lo importa o reexporta ({item.consumers.length}{item.consumersTruncated ? '+' : ''})</h4>
                {item.consumers.length ? <ul>{item.consumers.map((r) => <li key={r.key}><button className="btn sm" onClick={() => openFile(r.from)}>{r.from}</button><small> · {r.kind} · línea {r.line}</small></li>)}</ul> : <p className="asst-hint">Ningún consumidor con correspondencia demostrada.</p>}
              </>
            )}
          </section>
        ) : null}
        <div className="asst-actions"><button className="btn primary" onClick={onClose}>Cerrar</button></div>
      </div>
    </div>
  )
}
