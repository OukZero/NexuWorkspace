import { createRoot } from 'react-dom/client'
import '../src/styles/style.css'
import '../src/styles/extra.css'
import '../src/styles/cockpit.css'
import '../src/styles/navidad.css'
import '../src/styles/nuevo-diseno.css'
import '../src/styles/equipo.css'
import '../src/styles/sorvo.css'
import '../src/styles/glass.css'
import '../src/styles/chat-glass.css'
import '../src/styles/home-fx.css'
import '../src/styles/fx.css'
import '../src/styles/ambient.css'
import '../src/styles/navidad-temas.css'
import '../src/styles/navidad-sprites.css'
import '../src/styles/composer.css'
import '../src/styles/buttons.css'
import '../src/styles/home.css'
import '../src/styles/tooltip.css'
import { initTheme } from '../src/theme'
import { PlazaRoom } from '../src/components/plaza/PlazaRoom'
const w = window as any
w.subs = {}
const peers = [{ id: 'yo', name: 'martin', x: 12, y: 8, character: {} }, { id: 'b', name: 'mescobedo216', x: 15, y: 8, character: {} }]
w.api = new Proxy({}, { get: (_t, k: string) => (k === 'call' ? async (ch: string) => (ch === 'team:get' ? { character: { name: 'martin', role: 'Dev', skin: '#e8b48f', hair: 'corto', gear: 'ninguno', outfit: 'sudadera' }, agents: [{ id: 'a', name: 'Bot', emoji: '🤖', color: '#7c8cff', model: 'haiku', prompt: '', skills: [] }], decor: [], props: [] } : undefined) : (cb: any) => { w.subs[k] = cb; return () => {} }) })
w.peers = peers
const ed = JSON.parse(decodeURIComponent(location.hash.slice(1) || '[]')) as Array<[number, number, string, string?]>
const rp = (a: string[], x: number, y: number, c: string) => { a[y] = a[y].slice(0, x) + c + a[y].slice(x + 1) }
for (const [x, y, c, r] of ed) { rp(PM.PLAZA_MAP, x, y, c); rp(PM.PLAZA_ROT, x, y, r ?? '.') }
initTheme()
createRoot(document.getElementById('root')!).render(<main className="soc-window"><div className="soc"><PlazaRoom myId="yo" /></div></main>)
import * as PM from '../../shared/plazaMap'
;(window as any).PM = PM
