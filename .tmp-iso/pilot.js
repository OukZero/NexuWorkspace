const fs = require('fs')
const f = 'C:/Users/marti/Nexu/NexuWorkspace/src/renderer/src/components/PlazaScene.tsx'
let s = fs.readFileSync(f, 'utf8')
const crlf = s.includes('\r\n')
s = s.replace(/\r\n/g, '\n')
const a = s.indexOf('function Sofa({ n }')
const b = s.indexOf('function Table({ n }')
if (a < 0 || b < 0) throw new Error('anchors')
const art = String.raw`/** Sombreado fijo (luz arriba a la izquierda): realce claro en tapas y sombra oscura en el lado contrario. */
const HI = 'rgba(255,255,255,.22)'
const SH = 'rgba(0,0,0,.26)'

function Sofa({ n }: { n: number }): ReactNode {
  const w = n * T
  const dark = mix(42, '#120c20')
  const main = mix(68, '#1b1530')
  return (
    <>
      <rect x="3" y="51" width={w - 6} height="7" rx="3.5" fill="#000" opacity=".3" />
      <rect x="4" y="2" width={w - 8} height="28" rx="9" style={{ fill: dark }} stroke={OL} strokeWidth="1.5" />
      <rect x="8" y="3.5" width={w - 16} height="4" rx="2" fill={HI} />
      <rect x="6" y="32" width={w - 12} height="17" rx="4" style={{ fill: dark }} stroke={OL} strokeWidth="1.5" />
      <rect x="6" y="42" width={w - 12} height="7" rx="3" fill={SH} />
      {Array.from({ length: n }, (_, i) => {
        const x = 12 + i * ((w - 24) / n)
        const cw = (w - 24) / n - 1.5
        return (
          <g key={i}>
            <rect x={x} y="23" width={cw} height="22" rx="6" style={{ fill: main }} stroke={OL} strokeWidth="1.5" />
            <rect x={x + 2} y="24.5" width={cw - 4} height="3.5" rx="1.75" fill={HI} />
            <rect x={x + 1} y="38" width={cw - 2} height="6" rx="3" fill={SH} />
          </g>
        )
      })}
      {[1, w - 14].map((x) => (
        <g key={x}>
          <rect x={x} y="13" width="13" height="37" rx="6" style={{ fill: dark }} stroke={OL} strokeWidth="1.5" />
          <rect x={x + 2.5} y="14.5" width="8" height="9" rx="4" fill={HI} />
          <rect x={x + 1} y="41" width="11" height="8" rx="4" fill={SH} />
        </g>
      ))}
      <rect x="8" y="49" width="4" height="4" rx="1" fill={OL} />
      <rect x={w - 12} y="49" width="4" height="4" rx="1" fill={OL} />
    </>
  )
}

/** Sofá visto desde un lado (giro 90°/270°): respaldo contra una pared, asientos en columna, brazos en los extremos y el frente del brazo bajo la tapa. */
function SofaSide({ n, mirror }: { n: number; mirror: boolean }): ReactNode {
  const L = n * T
  const H = RISE.S! * T
  const dark = mix(42, '#120c20')
  const main = mix(68, '#1b1530')
  return (
    <g transform={mirror ? 'translate(' + T + ' 0) scale(-1 1)' : undefined}>
      <rect x="3" y={L + H - 4} width={T - 6} height="7" rx="3.5" fill="#000" opacity=".3" />
      <rect x="3" y={L - 6} width={T - 8} height={H + 4} rx="4" style={{ fill: dark }} stroke={OL} strokeWidth="1.5" />
      <rect x="3" y={L + H * 0.45} width={T - 8} height={H * 0.55 - 3} rx="3" fill={SH} />
      <rect x="2" y="0" width={T - 6} height={L} rx="7" style={{ fill: dark }} stroke={OL} strokeWidth="1.5" />
      <rect x={T - 17} y="2" width="13" height={L - 4} rx="5" style={{ fill: dark }} stroke={OL} strokeWidth="1.2" />
      <rect x={T - 15} y="4" width="3" height={L - 8} rx="1.5" fill={HI} />
      {Array.from({ length: n }, (_, i) => (
        <g key={i}>
          <rect x="6" y={i * T + 9} width={T - 24} height={T - 12} rx="5" style={{ fill: main }} stroke={OL} strokeWidth="1.5" />
          <rect x="8" y={i * T + 10.5} width={T - 28} height="3.5" rx="1.75" fill={HI} />
        </g>
      ))}
      <rect x="2" y="0" width={T - 6} height="10" rx="5" style={{ fill: dark }} stroke={OL} strokeWidth="1.5" />
      <rect x="5" y="1.5" width={T - 12} height="3.5" rx="1.75" fill={HI} />
      <rect x="2" y={L - 11} width={T - 6} height="11" rx="5" style={{ fill: dark }} stroke={OL} strokeWidth="1.5" />
      <rect x="5" y={L - 10} width={T - 12} height="3.5" rx="1.75" fill={HI} />
    </g>
  )
}

const BOOKS = ['#e0557a', '#5b73f0', '#ffd166', '#43b96a', '#8a6cf0', '#ff8a3d', '#6fe0ff']
function Shelf({ n }: { n: number }): ReactNode {
  const w = n * T
  const bases = [30, 48, 64]
  const books: ReactNode[] = []
  bases.forEach((base, k) => {
    for (let x = 6, j = 0; x < w - 8; j++) {
      const bw = 4 + Math.floor(rnd(j * 13 + k * 7) * 4)
      const bh = 9 + Math.floor(rnd(j * 5 + k * 11 + 3) * 7)
      if (rnd(j * 3 + k) > 0.12) {
        const col = BOOKS[Math.floor(rnd(j * 17 + k * 5) * BOOKS.length)]
        books.push(
          <g key={k + '-' + j}>
            <rect x={x} y={base - bh} width={bw} height={bh} rx="1" fill={col} stroke="#1a0f08" strokeWidth=".7" />
            <rect x={x + bw - 1.4} y={base - bh} width="1.4" height={bh} fill={SH} />
            <rect x={x + 0.6} y={base - bh + 0.6} width="0.9" height={bh - 1.2} fill={HI} />
          </g>
        )
      }
      x += bw + 1
    }
  })
  return (
    <>
      <rect x="4" y="69" width={w - 6} height="7" rx="3.5" fill="#000" opacity=".3" />
      <rect x="2" y="10" width={w - 4} height="62" rx="2" fill="#6b4527" stroke="#2a180c" strokeWidth="1.5" />
      <rect x="5" y="13" width={w - 10} height="54" fill="#2c1d12" />
      <rect x="5" y="13" width={w - 10} height="6" fill="rgba(0,0,0,.4)" />
      {books}
      {bases.map((y) => (
        <g key={y}>
          <rect x="5" y={y} width={w - 10} height="4" fill="#8b5e3c" stroke="#2a180c" strokeWidth=".8" />
          <rect x="5" y={y} width={w - 10} height="1.2" fill="rgba(255,220,170,.35)" />
        </g>
      ))}
      <rect x="2" y="2" width={w - 4} height="9" rx="2" fill="#a77248" stroke="#2a180c" strokeWidth="1.5" />
      <rect x="4" y="3" width={w - 8} height="2.2" rx="1.1" fill="rgba(255,230,190,.45)" />
      <rect x={w - 6} y="11" width="4" height="60" fill={SH} />
      <rect x="2" y="70" width={w - 4} height="4" fill="#4a2f1a" stroke="#2a180c" strokeWidth="1" />
    </>
  )
}

/** Estantería vista desde un lado (giro 90°/270°): se ve la tapa con los huecos y los lomos desde arriba, el tablero trasero y el canto de la base. */
function ShelfSide({ n, mirror }: { n: number; mirror: boolean }): ReactNode {
  const L = n * T
  const H = RISE.B! * T
  return (
    <g transform={mirror ? 'translate(' + T + ' 0) scale(-1 1)' : undefined}>
      <rect x="3" y={L + H - 4} width={T - 6} height="7" rx="3.5" fill="#000" opacity=".3" />
      <rect x="3" y={L} width={T - 6} height={H} rx="1.5" fill="#6b4527" stroke="#2a180c" strokeWidth="1.5" />
      <rect x="3" y={L} width="3" height={H} fill={HI} />
      <rect x={T - 9} y={L} width="3" height={H} fill={SH} />
      <rect x="3" y={L + H - 5} width={T - 6} height="5" fill="#4a2f1a" />
      <rect x="2" y="0" width={T - 4} height={L + 1} rx="2" fill="#a77248" stroke="#2a180c" strokeWidth="1.5" />
      <rect x="5" y="3" width={T - 18} height={L - 6} fill="#2c1d12" />
      <rect x={T - 13} y="3" width="8" height={L - 6} fill="#8b5e3c" stroke="#2a180c" strokeWidth=".8" />
      {Array.from({ length: n }, (_, i) =>
        [0, 1, 2].map((r) => {
          const col = BOOKS[Math.floor(rnd(i * 7 + r * 3 + 1) * BOOKS.length)]
          return <rect key={i + '-' + r} x="7" y={i * T + 6 + r * 11} width={T - 22} height="8" rx="1.5" fill={col} stroke="#1a0f08" strokeWidth=".7" />
        })
      )}
      <rect x="4" y="1.5" width={T - 8} height="2" rx="1" fill="rgba(255,230,190,.45)" />
    </g>
  )
}

`
s = s.slice(0, a) + art + s.slice(b)
const r1 = '  if (p.rot) {\n    return (\n      <svg viewBox={`0 0 ${h} ${w}`}'
if (!s.includes(r1)) throw new Error('r1')
s = s.replace(
  r1,
  "  if (p.rot && SIDE_ART.includes(p.ch)) {\n    // vista lateral: la caja mide 1 celda de ancho y n + altura de alto (la tapa queda alzada sobre la huella)\n    const Side = p.ch === 'S' ? SofaSide : ShelfSide\n    return (\n      <svg viewBox={`0 0 ${T} ${w + rise * T}`} width=\"100%\" height=\"100%\" preserveAspectRatio={fit} aria-hidden=\"true\" style={{ overflow: 'visible' }}>\n        <Side n={p.n} mirror={p.rot === 3} />\n      </svg>\n    )\n  }\n" + r1
)
s = s.replace('/** Dibujo de la pieza ya orientada', "/** Piezas con dibujo propio al girarlas 90° (el resto se tumba rotando el dibujo de frente). */\nconst SIDE_ART = 'SB'\n/** Dibujo de la pieza ya orientada")
const r2 = '  if (p.rot) {\n    // tumbada 90°'
if (!s.includes(r2)) throw new Error('r2')
s = s.replace(
  r2,
  "  if (p.rot && SIDE_ART.includes(p.ch)) {\n    return (\n      <div\n        className=\"plaza-prop\"\n        style={{ left: `${(p.x / PLAZA_COLS) * 100}%`, top: `${((p.y - rise) / PLAZA_ROWS) * 100}%`, width: `${(1 / PLAZA_COLS) * 100}%`, height: `${((p.n + rise) / PLAZA_ROWS) * 100}%`, zIndex: (p.y + p.n) * 10 }}\n      >\n        <SpriteSvg p={p} />\n      </div>\n    )\n  }\n" + r2
)
s = s.replace('const ratio = p.rot ? 1 + rise : 1 / (1 + rise)', "const ratio = p.rot && SIDE_ART.includes(p.ch) ? 1 / (1 + rise) : p.rot ? 1 + rise : 1 / (1 + rise)")
fs.writeFileSync(f, crlf ? s.replace(/\n/g, '\r\n') : s)
console.log('ok')
