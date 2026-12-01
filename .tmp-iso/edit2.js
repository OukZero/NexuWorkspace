const fs = require('fs')
const root = 'C:/Users/marti/Nexu/NexuWorkspace/'
const f = root + 'src/renderer/src/components/PlazaScene.tsx'
let s = fs.readFileSync(f, 'utf8')
const nl = s.includes('\r\n') ? '\r\n' : '\n'
s = s.replace(/\r\n/g, '\n')
const a = s.indexOf('/** Vista isométrica: la pieza es una caja')
const b = s.indexOf('function Sprite({ p, iso')
if (a < 0 || b < 0) throw new Error('anchors')
const neu = fs.readFileSync(root + '.tmp-iso/iso_block.txt', 'utf8').replace(/\r\n/g, '\n')
s = s.slice(0, a) + neu + s.slice(b)
const rep = (from, to) => {
  if (!s.includes(from)) throw new Error('missing: ' + from.slice(0, 60))
  s = s.replace(from, to)
}
rep("if (iso && !p.rot && !p.back && 'TUWDISBK'.includes(p.ch)) return <SpriteIso p={p} />",
  "if (iso) return 'CH'.includes(p.ch) ? <ChairIso p={p} /> : 'TUWDISBK'.includes(p.ch) ? <SpriteIso p={p} /> : <CrossIso p={p} />")
rep('const Floor = memo(function Floor({ l, lamps }: { l: PlazaLayout; lamps: ReadonlySet<string> }): ReactNode {',
  'const Floor = memo(function Floor({ l, lamps, iso = false }: { l: PlazaLayout; lamps: ReadonlySet<string>; iso?: boolean }): ReactNode {')
rep('tiles.push(solid(l, x, y) ? <WallTile', 'tiles.push(solid(l, x, y) && !iso ? <WallTile')
rep('<Floor l={layout} lamps={lamps} />', '<Floor l={layout} lamps={lamps} iso={iso} />\n      {iso && <WallsIso l={layout} lamps={lamps} />}')
fs.writeFileSync(f, s.replace(/\n/g, nl))

fs.appendFileSync(root + 'src/renderer/src/styles/extra.css', `.plaza-room.iso .iso-card.dbl { backface-visibility: visible; }
.plaza-room.iso .iso-side { background: var(--tone, #4a3a5e); }
.plaza-room.iso .iso-side.sN { filter: brightness(.65); }
.plaza-room.iso .iso-side.sE { filter: brightness(.8); }
.plaza-room.iso .iso-side.sW { filter: brightness(.9); }
`)

const g = root + 'src/renderer/src/components/PlazaRoom.tsx'
let r = fs.readFileSync(g, 'utf8')
const crlf = r.includes('\r\n')
r = r.replace(/\r\n/g, '\n')
const rr = (from, to) => {
  if (!r.includes(from)) throw new Error('missing: ' + from.slice(0, 60))
  r = r.replace(from, to)
}
rr('        const vy = s.vy\n', '        const vy = s.vy\n        // la cámara es solo visual: hacia dónde mira el personaje se decide con su movimiento visto desde la cámara\n        let ux = vx\n        let uy = vy\n        if (isoRef.current) {\n          const a = ((45 + isoRotRef.current * 45) * Math.PI) / 180\n          ux = vx * Math.cos(a) - vy * Math.sin(a)\n          uy = vx * Math.sin(a) + vy * Math.cos(a)\n        }\n')
rr("if (Math.abs(vx) > 0.1) el.style.setProperty('--face', vx < 0 ? '-1' : '1')", "if (Math.abs(ux) > 0.1) el.style.setProperty('--face', ux < 0 ? '-1' : '1')")
rr("if (Math.hypot(vx, vy) > 0.3) el.dataset['dir'] = Math.abs(vx) > Math.abs(vy) ? 's' : vy < 0 ? 'u' : 'd'", "if (Math.hypot(vx, vy) > 0.3) el.dataset['dir'] = Math.abs(ux) > Math.abs(uy) ? 's' : uy < 0 ? 'u' : 'd'")
rr('(vx / SPEED) * 6', '(ux / SPEED) * 6')
rr('(en pruebas: solo el suelo está en isométrico)', '(en pruebas). Girar la cámara es solo visual: no cambia nada del mapa')
fs.writeFileSync(g, crlf ? r.replace(/\n/g, '\r\n') : r)
console.log('ok')
