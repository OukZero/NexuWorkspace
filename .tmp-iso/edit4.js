const fs = require('fs')
const root = 'C:/Users/marti/Nexu/NexuWorkspace/src/renderer/src/'
function patch(file, fn) {
  let s = fs.readFileSync(root + file, 'utf8')
  const crlf = s.includes('\r\n')
  s = s.replace(/\r\n/g, '\n')
  const rep = (from, to) => {
    if (!s.includes(from)) throw new Error(file + ' missing: ' + from.slice(0, 80))
    s = s.replace(from, to)
  }
  const cut = (a, b, keepB = true) => {
    const i = s.indexOf(a)
    const j = b == null ? s.length : s.indexOf(b, i)
    if (i < 0 || j < 0) throw new Error(file + ' cut anchors: ' + a.slice(0, 60))
    s = s.slice(0, i) + (b == null ? '' : keepB ? s.slice(j) : s.slice(j + b.length))
  }
  fn(rep, cut)
  fs.writeFileSync(root + file, crlf ? s.replace(/\n/g, '\r\n') : s)
}

// ── CSS: fuera todo el bloque isométrico
patch('styles/extra.css', (rep, cut) => {
  cut('\n/* Vista isométrica (2:1)', null)
})

// ── Walker: fuera la versión 3D
patch('components/PlazaWalker.tsx', (rep, cut) => {
  cut('/** Vista isométrica: el muñeco son cuatro láminas', '/** Muñeco de frente para el equipo y el acompañante')
})

// ── Scene: fuera cajas 3D, muros 3D y parámetro iso
patch('components/PlazaScene.tsx', (rep, cut) => {
  cut("type Side = 'S' | 'N' | 'E' | 'W'", 'function Sprite({ p, iso = false }')
  rep('function Sprite({ p, iso = false }: { p: Prop; iso?: boolean }): ReactNode {\n  if (iso) return \'CH\'.includes(p.ch) ? <ChairIso p={p} /> : <CrossIso p={p} />\n', 'function Sprite({ p }: { p: Prop }): ReactNode {\n')
  rep('const Floor = memo(function Floor({ l, lamps, iso = false }: { l: PlazaLayout; lamps: ReadonlySet<string>; iso?: boolean }): ReactNode {', 'const Floor = memo(function Floor({ l, lamps }: { l: PlazaLayout; lamps: ReadonlySet<string> }): ReactNode {')
  rep('solid(l, x, y) && !iso ? <WallTile', 'solid(l, x, y) ? <WallTile')
  rep('export function PlazaScene({ layout, seated = NONE, lamps = NONE, iso = false }: { layout: PlazaLayout; seated?: ReadonlySet<string>; lamps?: ReadonlySet<string>; iso?: boolean }): ReactNode {', 'export function PlazaScene({ layout, seated = NONE, lamps = NONE }: { layout: PlazaLayout; seated?: ReadonlySet<string>; lamps?: ReadonlySet<string> }): ReactNode {')
  rep('<Floor l={layout} lamps={lamps} iso={iso} />\n      {iso && <WallsIso l={layout} lamps={lamps} />}', '<Floor l={layout} lamps={lamps} />')
  rep('<Sprite iso={iso} key=', '<Sprite key=')
})

// ── Room
patch('components/PlazaRoom.tsx', (rep, cut) => {
  rep('import { PlazaWalker, PlazaWalkerIso }', 'import { PlazaWalker }')
  cut("const ISO_KEY = 'plaza-iso'", '/** Última posición guardada')
  cut('  /** Contenedor del mapa: en la vista isométrica es el plano que se inclina. */', '  const turnIso')
  cut('  const turnIso', '\n', false)
  rep('const w = worldEl.current?.clientWidth ?? 0', 'const w = roomEl.current?.clientWidth ?? 0')
  rep('const h = worldEl.current?.clientHeight ?? 0', 'const h = roomEl.current?.clientHeight ?? 0')
  cut('        // la cámara es solo visual: hacia dónde mira', '        if (id !== myId) {')
  rep("if (Math.abs(ux) > 0.1) el.style.setProperty('--face', ux < 0 ? '-1' : '1')", "if (Math.abs(vx) > 0.1) el.style.setProperty('--face', vx < 0 ? '-1' : '1')")
  rep("el.dataset['dir'] = Math.abs(ux) > Math.abs(uy) ? 's' : uy < 0 ? 'u' : 'd'", "el.dataset['dir'] = Math.abs(vx) > Math.abs(vy) ? 's' : vy < 0 ? 'u' : 'd'")
  cut('        // hacia dónde mira en el mundo (0 = sur)', '        // se inclina hacia donde avanza')
  rep('(ux / SPEED) * 6', '(vx / SPEED) * 6')
  rep('const depth = isoRef.current ? 1 : 0.92 + 0.16 * (s.y / PLAZA_ROWS)', 'const depth = 0.92 + 0.16 * (s.y / PLAZA_ROWS)')
  rep(
    "    const { x, y } = isoRef.current && worldEl.current\n      ? isoCell(worldEl.current, e.clientX, e.clientY, isoRotRef.current)\n      : { x: Math.floor(((e.clientX - box.left) / box.width) * PLAZA_COLS), y: Math.floor(((e.clientY - box.top) / box.height) * PLAZA_ROWS) }\n",
    '    const x = Math.floor(((e.clientX - box.left) / box.width) * PLAZA_COLS)\n    const y = Math.floor(((e.clientY - box.top) / box.height) * PLAZA_ROWS)\n'
  )
  rep("<div className={`plaza-room ${iso ? 'iso' : ''}`} ref={roomEl} style={{ aspectRatio: iso ? ISO_ASPECT : `${PLAZA_COLS} / ${PLAZA_ROWS}`, '--cols': PLAZA_COLS, '--rows': PLAZA_ROWS, '--rz': `${45 + isoRot * 45}deg` } as CSSProperties}", "<div className=\"plaza-room\" ref={roomEl} style={{ aspectRatio: `${PLAZA_COLS} / ${PLAZA_ROWS}`, '--cols': PLAZA_COLS, '--rows': PLAZA_ROWS } as CSSProperties}")
  rep('        <div className="plaza-world" ref={worldEl}>\n', '')
  rep(' iso={iso} />', ' />')
  rep(
    '            {iso && (\n              <div className="plaza-av3d">\n                <PlazaWalkerIso c={p.character} style={p.style} />\n              </div>\n            )}\n            <div className="plaza-av">\n              {!iso && <PlazaWalker c={p.character} style={p.style} />}',
    '            <div className="plaza-av">\n              <PlazaWalker c={p.character} style={p.style} />'
  )
  cut('          <button\n            className={iso ? \'on\' : \'\'}', '          <button className={editing ? \'on\' : \'\'} onClick={() => setEditing((v) => !v)}>')
  // cierre del contenedor plaza-world que ya no existe
  rep('        </div>\n        <div className="plaza-edit">', '        <div className="plaza-edit">')
})
console.log('ok')
