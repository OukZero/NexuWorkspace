import { renderToStaticMarkup } from 'react-dom/server'
import { PlazaScene } from '../src/renderer/src/components/PlazaScene'
import { PlazaWalker } from '../src/renderer/src/components/PlazaWalker'
import { DEFAULT_PLAZA_LAYOUT as L, chairFacing, PLAZA_COLS, PLAZA_ROWS } from '../src/shared/plazaMap'
import { writeFileSync, readFileSync } from 'fs'
const F = (process.argv[2]||'l') as string
const cx=3, cy=6
const rotRows = (L.rot ?? L.obj.map((r:string)=>" ".repeat(r.length))).map((r:string)=>r.split(""))
rotRows[cy][cx]= process.env.CH==='J' ? (F==='u'?'2':F==='l'?'1':'3') : F
const objRows = L.obj.map((r:string,i:number)=> i===cy ? r.slice(0,cx)+(process.env.CH||r[cx])+r.slice(cx+1) : r)
const L2 = { ...L, obj: objRows, rot: rotRows.map((r:string[])=>r.join('')) }
const peers: Array<[number, number, string]> = [[cx,cy,F]]
const ch: any = { name:'a', role:'x', skin:'#e8b890', hair:'corto', gear:'gorroNavidad', outfit:'santa' }
const pick = process.argv[2]
const sel = peers
let peerHtml = ''
for (const [x,y,f] of sel) {
  const z = y*10+(process.env.ZB?5:3)
  const mag = parseFloat(process.argv[3]||'0'); const oyv = process.argv[4]||'0'; const zz = process.argv[5]; const ox = f==='l'? -mag : f==='r'? mag : 0
  peerHtml += `<div class="plaza-peer" data-sit="1" data-dir="${f==='u'?'u':'s'}" ${f!=='u'?`style="--face:${f==='l'?-1:1};--ox:${ox};--oy:${oyv};left:${(x+.5)/PLAZA_COLS*100}%;top:${(y+.5)/PLAZA_ROWS*100}%;z-index:${zz??z}"`:`style="--ox:0;--oy:0;left:${(x+.5)/PLAZA_COLS*100}%;top:${(y+.5)/PLAZA_ROWS*100}%;z-index:${z}"`}><div class="plaza-av">${renderToStaticMarkup(<PlazaWalker c={ch} style="gather" />)}</div></div>`
}
const css = ['cockpit','extra','equipo','nuevo-diseno','sorvo'].map(n=>readFileSync(`src/renderer/src/styles/${n}.css`,'utf8')).join('\n')
writeFileSync('.pv/scene.json', JSON.stringify(sel))
writeFileSync('.pv/out.html', `<body style="margin:0;background:#111"><style>${css}</style><div style="width:1000px"><div class="plaza-room" style="--cols:${PLAZA_COLS};--rows:${PLAZA_ROWS};aspect-ratio:${PLAZA_COLS}/${PLAZA_ROWS}">${renderToStaticMarkup(<PlazaScene layout={L2} />)}${peerHtml}</div></div>`)
