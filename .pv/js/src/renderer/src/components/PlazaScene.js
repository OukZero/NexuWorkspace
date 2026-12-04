"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PlazaScene = exports.STRETCH = void 0;
exports.XmasTree = XmasTree;
exports.plazaVariants = plazaVariants;
exports.PiecePreview = PiecePreview;
const jsx_runtime_1 = require("react/jsx-runtime");
const react_1 = require("react");
const plazaMap_1 = require("../../../shared/plazaMap");
/** Dibujo de la oficina: suelo y paredes en una capa y cada mueble como un sprite SVG con el mismo trazo oscuro que los personajes. */
const T = 40; // unidades del viewBox por celda
// contorno: tinte oscuro del acento en vez de casi negro, para que las piezas no parezcan recortadas (Gather no usa negro puro)
const OL = 'color-mix(in srgb, var(--accent) 14%, #0e0f24)';
const W = plazaMap_1.PLAZA_COLS * T;
const H = plazaMap_1.PLAZA_ROWS * T;
/** Pared que cierra el paso. La puerta O solo es pared en la fila 0: en el tabique es un hueco que se cruza. */
const solid = (l, x, y) => {
    const c = l.obj[y]?.[x] ?? '#';
    return plazaMap_1.PLAZA_WALLS.includes(c) && !(c === 'O' && y > 0);
};
// colores que siguen el acento del tema
const mix = (pct, base) => `color-mix(in srgb, var(--accent) ${pct}%, ${base})`;
const rnd = (n) => ((n * 9301 + 49297) % 233280) / 233280;
/** Cuánto sobresale cada mueble por encima de su celda (pantallas, hojas, respaldo, copa), en celdas. */
const RISE = { T: 0.85, U: 0.6, W: 0.85, V: 0.8, P: 0.9, F: 0.75, Y: 0.75, A: 1.3, Z: 0.55, p: 1.35, b: 1.1, u: 0.35, m: 0.3, n: 0.25, l: 0.5, i: 0.45, y: 0.1, o: 0.05, q: 0.05, S: 0.4, B: 0.9, M: 0.25, K: 0.6, L: 1, X: 1.3, D: 0.85, I: 0.85, C: 0.5, H: 0.6, J: 0.3, a: 1.6, c: 0.5, e: 0.7, g: 0.3, h: 0.3, s: 0.9 };
/** Los que se unen en un solo sprite cuando hay varias celdas seguidas. */
const MERGE = 'TUWSBMKCHJmD';
const CHAIRS = 'CHJ';
/** Piezas altas y simétricas (plantas, lámparas): solo se espejan, no se tumban a 90°. */
const UPRIGHT = 'PFYAZpbuLXlacegh' + 's';
/** Piezas que se alargan: al girar 90° ocupan celdas hacia abajo. */
exports.STRETCH = 'SBMKm';
function props(l, seated, lamps) {
    const out = [];
    const rc = (x, y) => l.rot?.[y]?.[x] ?? '.';
    // giro de una pieza no escritorio ni silla: 1 y 3 solo con muebles que se pueden tumbar
    const turn = (c, x, y) => {
        if ('TUWV'.includes(c))
            return (0, plazaMap_1.deskRot)(c, rc(x, y));
        if ('DI'.includes(c) || CHAIRS.includes(c) || plazaMap_1.PLAZA_WALLS.includes(c))
            return 0;
        const m = rc(x, y);
        return m === '1' || m === '3' ? (UPRIGHT.includes(c) ? 0 : Number(m)) : m === '2' || m === 'x' ? 2 : 0;
    };
    l.obj.forEach((row, y) => {
        for (let x = 0; x < row.length; x++) {
            const c = row[x];
            if (!RISE[c])
                continue;
            const face = CHAIRS.includes(c) ? (0, plazaMap_1.chairFacing)(l.obj, x, y, l.rot) : 'd';
            const q = turn(c, x, y);
            let n = 1;
            if (q % 2 === 1) {
                // en vertical: la pieza empieza en su celda superior y baja mientras haya la misma pieza con el mismo giro
                if (exports.STRETCH.includes(c) || 'TUWV'.includes(c)) {
                    if (l.obj[y - 1]?.[x] === c && turn(c, x, y - 1) === q)
                        continue;
                    while (l.obj[y + n]?.[x] === c && turn(c, x, y + n) === q)
                        n++;
                }
            }
            else if (MERGE.includes(c)) {
                // las sillas contiguas solo se unen si miran igual
                while (row[x + n] === c && (!CHAIRS.includes(c) || (0, plazaMap_1.chairFacing)(l.obj, x + n, y, l.rot) === face))
                    n++;
            }
            let on = false;
            // encendido si hay alguien sentado al lado o si se encendió a mano (la propia celda del escritorio)
            for (let i = 0; i < n && !on; i++)
                for (const [dx, dy] of [[0, 0], [0, 1], [0, -1], [1, 0], [-1, 0]])
                    on ||= seated.has(q % 2 === 1 ? `${x + dx},${y + i + dy}` : `${x + i + dx},${y + dy}`);
            if (c === 'q')
                on = seated.has(`b:${x},${y}`);
            const desk = 'TUWVDI'.includes(c);
            const info = (i) => (0, plazaMap_1.deskGet)(c, q % 2 === 1 ? rc(x, y + i) : rc(x + i, y));
            const scr = desk ? ['', 'p', 'm', 'g', 'e'][info(0).d] : '';
            const acc = desk ? Array.from({ length: n }, (_, i) => info(i).a & 11) : [];
            const mons = desk ? Array.from({ length: n }, (_, i) => info(i).mon) : [];
            const v = c === 'I' ? (l.obj[y - 1]?.[x] === c ? (l.obj[y + 1]?.[x] === c ? 'mid' : 'bot') : l.obj[y + 1]?.[x] === c ? 'top' : 'one') : '';
            const backable = 'TUWVD'.includes(c) || 'SBK'.includes(c);
            const back = 'TUWVD'.includes(c) ? q % 2 === 0 && (info(0).a & 4) > 0 : 'SBK'.includes(c) && q === 2;
            const flip = !backable && (c === 'I' ? (info(0).a & 4) > 0 : q === 2);
            out.push({ ch: c, x, y, n, floor: l.floor[y]?.[x] ?? '.', face, scr, on, acc, mons, v, flip, back, rot: q % 2 === 1 ? q : 0, lit: lamps.has(`${x},${y}`) });
            if (q % 2 === 0)
                x += n - 1;
        }
    });
    return out;
}
/** Cuerpo común de los escritorios: sombra, patas, frente con cajón, tablero con canto y brillo (luz arriba a la izquierda). */
function DeskBase({ w, R, top, front, edge }) {
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: "4", y: R + 31, width: w - 4, height: "8", rx: "4", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("rect", { x: "5", y: R + 20, width: w - 10, height: "14", rx: "3", fill: front, stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "6", y: R + 28, width: w - 12, height: "5", rx: "2", fill: SH }), (0, jsx_runtime_1.jsx)("rect", { x: "8", y: R + 24, width: w - 16, height: "7", rx: "1.5", fill: "none", stroke: OL, strokeOpacity: ".35", strokeWidth: "1" }), (0, jsx_runtime_1.jsx)("rect", { x: w * 0.5 - 7, y: R + 25, width: "14", height: "3", rx: "1.5", fill: "#d9a35f", stroke: OL, strokeWidth: ".8" }), (0, jsx_runtime_1.jsx)("rect", { x: "2", y: R + 6, width: w - 4, height: "18", rx: "5", fill: top, stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "3.5", y: R + 19, width: w - 7, height: "4", rx: "2", fill: SH }), (0, jsx_runtime_1.jsx)("path", { d: "M" + (w - 2) + " " + (R + 10) + "l4 -3v22l-4 3z", fill: "#000", opacity: ".32" }), (0, jsx_runtime_1.jsx)("rect", { x: "6", y: R + 8, width: w - 14, height: "3", rx: "1.5", fill: "#fff", opacity: ".3" }), (0, jsx_runtime_1.jsx)("rect", { x: "3", y: R + 8, width: "2.5", height: "11", rx: "1.2", fill: HI }), edge && (0, jsx_runtime_1.jsx)("rect", { x: "4", y: R + 21, width: w - 8, height: "2.5", rx: "1.2", fill: edge })] }));
}
/** Taza con asa, café y vapor. */
const Mug = ({ w, R }) => ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: w - 14, y: R + 8, width: "7", height: "8", rx: "2", fill: "#f4f6fc", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: w - 13, y: R + 8.5, width: "5", height: "2", rx: "1", fill: "#6b4527" }), (0, jsx_runtime_1.jsx)("rect", { x: w - 8.5, y: R + 10, width: "1.2", height: "5", fill: SH }), (0, jsx_runtime_1.jsx)("path", { d: "M" + (w - 7) + " " + (R + 10) + "q4 0 0 4", fill: "none", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("path", { d: "M" + (w - 11) + " " + (R + 6) + "q-2 -2 0 -4", fill: "none", stroke: "#fff", strokeOpacity: ".5", strokeWidth: "1", strokeLinecap: "round" })] }));
/** Teclado con teclas y, opcionalmente, ratón al lado. */
function Keys({ x, y, w, mouse }) {
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: x, y: y, width: w, height: "7", rx: "2", fill: "#dfe4f2", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: x + 1, y: y + 1, width: w - 2, height: "1.5", rx: ".7", fill: "#fff", opacity: ".7" }), (0, jsx_runtime_1.jsx)("path", { d: "M" + (x + 3) + " " + (y + 3.6) + "h" + (w - 6) + "M" + (x + 3) + " " + (y + 5.4) + "h" + (w - 6), stroke: "#8a93b4", strokeWidth: "1.2", strokeDasharray: "1.6 1.2" }), mouse && ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: x + w + 5, cy: y + 4, rx: "2.6", ry: "3.6", fill: "#f4f6fc", stroke: OL, strokeWidth: "1.3" }), (0, jsx_runtime_1.jsx)("path", { d: "M" + (x + w + 5) + " " + (y + 1) + "v2", stroke: OL, strokeWidth: ".8" })] }))] }));
}
/** Monitor con marco fino, pie y reflejo; (x, y) es la esquina de la caja y la pantalla va dentro. */
function Monitor({ x, y, w, h, d, on, grad, bezel = '#1a1d33' }) {
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: x + w / 2 - 5, y: y + h, width: "10", height: "3", fill: "#2a2f4a", stroke: OL, strokeWidth: "1.2" }), (0, jsx_runtime_1.jsx)("rect", { x: x + w / 2 - 8, y: y + h + 2, width: "16", height: "3.5", rx: "1.7", fill: "#3a4160", stroke: OL, strokeWidth: "1.3" }), (0, jsx_runtime_1.jsx)("rect", { x: x, y: y, width: w, height: h, rx: "2.5", fill: bezel, stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)(Display, { x: x + 2, y: y + 2, w: w - 4, h: h - 5, d: d, on: on, grad: grad }), (0, jsx_runtime_1.jsx)("rect", { x: x + 1.5, y: y + h - 3, width: w - 3, height: "1.5", fill: SH }), (0, jsx_runtime_1.jsx)("rect", { x: x + 1, y: y + 1, width: w - 2, height: "1", fill: "#fff", opacity: ".2" })] }));
}
/** Contenido de un monitor: apagado es negro; encendido muestra el diseño elegido o el degradado de serie. */
function Display({ x, y, w, h, d, on, grad }) {
    if (!on) {
        return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: x, y: y, width: w, height: h, rx: "1.5", fill: "#0b0d18" }), (0, jsx_runtime_1.jsx)("path", { d: `M${x + 1} ${y + h - 1}L${x + w * 0.55} ${y + 1}h${w * 0.2}L${x + w * 0.2} ${y + h - 1}z`, fill: "#fff", opacity: ".07" })] }));
    }
    const u = (f) => x + w * f;
    const v = (f) => y + h * f;
    switch (d) {
        case 'p': // programador: editor oscuro con código
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: x, y: y, width: w, height: h, rx: "1.5", fill: "#12172b" }), (0, jsx_runtime_1.jsx)("path", { d: `M${u(0.1)} ${v(0.2)}h${w * 0.3}`, stroke: "#c678dd", strokeWidth: "1.6", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("path", { d: `M${u(0.2)} ${v(0.45)}h${w * 0.5}`, stroke: "#61afef", strokeWidth: "1.6", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("path", { d: `M${u(0.2)} ${v(0.7)}h${w * 0.35}`, stroke: "#98c379", strokeWidth: "1.6", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("path", { d: `M${u(0.1)} ${v(0.9)}h${w * 0.2}`, stroke: "#e5c07b", strokeWidth: "1.6", strokeLinecap: "round" })] }));
        case 'm': // marketing: gráfico de barras
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: x, y: y, width: w, height: h, rx: "1.5", fill: "#fff4ea" }), [0.35, 0.6, 0.45, 0.85].map((a, i) => ((0, jsx_runtime_1.jsx)("rect", { x: u(0.12 + i * 0.22), y: v(0.92 - a * 0.8), width: w * 0.15, height: h * a * 0.8, fill: ['#ff8a5c', '#ffb86c', '#43b9a0', '#6a7cf5'][i] }, i))), (0, jsx_runtime_1.jsx)("path", { d: `M${u(0.08)} ${v(0.5)}L${u(0.4)} ${v(0.3)}L${u(0.6)} ${v(0.4)}L${u(0.92)} ${v(0.1)}`, fill: "none", stroke: "#2a2f4a", strokeWidth: "1.2" })] }));
        case 'g': // diseño: formas sobre lienzo
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: x, y: y, width: w, height: h, rx: "1.5", fill: "#2b2540" }), (0, jsx_runtime_1.jsx)("circle", { cx: u(0.3), cy: v(0.42), r: h * 0.25, fill: "#ff6fa8" }), (0, jsx_runtime_1.jsx)("rect", { x: u(0.5), y: v(0.2), width: w * 0.3, height: h * 0.4, fill: "#6fe0ff" }), (0, jsx_runtime_1.jsx)("path", { d: `M${u(0.2)} ${v(0.9)}l${w * 0.2} -${h * 0.3}l${w * 0.2} ${h * 0.3}z`, fill: "#ffd166" })] }));
        case 'e': // correo: bandeja de entrada
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: x, y: y, width: w, height: h, rx: "1.5", fill: "#eaf1ff" }), (0, jsx_runtime_1.jsx)("rect", { x: u(0.12), y: v(0.15), width: w * 0.76, height: h * 0.3, rx: "1", fill: "#fff", stroke: "#6a7cf5", strokeWidth: "1" }), (0, jsx_runtime_1.jsx)("path", { d: `M${u(0.12)} ${v(0.15)}l${w * 0.38} ${h * 0.15}l${w * 0.38} -${h * 0.15}`, fill: "none", stroke: "#6a7cf5", strokeWidth: "1" }), (0, jsx_runtime_1.jsx)("path", { d: `M${u(0.12)} ${v(0.62)}h${w * 0.6}M${u(0.12)} ${v(0.84)}h${w * 0.45}`, stroke: "#9aa3c4", strokeWidth: "1.6", strokeLinecap: "round" })] }));
        default:
            return (0, jsx_runtime_1.jsx)("rect", { x: x, y: y, width: w, height: h, rx: "1.5", fill: grad });
    }
}
/** T: doble pantalla en la oficina; sobre madera, una mesa con papeles. */
function Desk({ n, office, scr, on }) {
    const w = n * T;
    const R = RISE.T * T;
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)(DeskBase, { w: w, R: R, top: "#8b5e3c", front: "#5b3b25" }), Array.from({ length: n }, (_, i) => {
                const cx = i * T + T / 2;
                return office ? ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)(Monitor, { x: cx - 19.5, y: R - 21, w: 19, h: 23, d: scr, on: on, grad: "url(#plz-scr0)" }), (0, jsx_runtime_1.jsx)(Monitor, { x: cx + 0.5, y: R - 21, w: 19, h: 23, d: scr, on: on, grad: "url(#plz-scr1)" }), on && !scr && (0, jsx_runtime_1.jsx)("path", { d: `M${cx - 16} ${R - 13}h9M${cx - 16} ${R - 8}h6M${cx - 16} ${R - 3}h8M${cx + 4} ${R - 13}h10M${cx + 4} ${R - 8}h7M${cx + 4} ${R - 3}h9`, stroke: "#fff", strokeOpacity: ".6", strokeWidth: "1.6", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)(Keys, { x: cx - 12, y: R + 12, w: 20, mouse: true })] }, i)) : ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: cx - 9, y: R + 12, width: "20", height: "8", rx: "1.5", fill: "#dfe4f2", stroke: OL, strokeWidth: "1.2" }), (0, jsx_runtime_1.jsx)("rect", { x: cx - 11, y: R + 10, width: "20", height: "9", rx: "1.5", fill: "#f4f6fc", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("path", { d: `M${cx - 8} ${R + 13}h14M${cx - 8} ${R + 16}h9`, stroke: "#9aa3c4", strokeWidth: "1" }), (0, jsx_runtime_1.jsx)("path", { d: `M${cx + 6} ${R + 17}l7 -3`, stroke: "#ff6fa8", strokeWidth: "2", strokeLinecap: "round" })] }, i));
            }), (0, jsx_runtime_1.jsx)(Mug, { w: w, R: R })] }));
}
/** U: escritorio claro con portátil. */
function LaptopDesk({ n, scr, on }) {
    const w = n * T;
    const R = RISE.U * T;
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)(DeskBase, { w: w, R: R, top: "#c9a679", front: "#8a6a48" }), Array.from({ length: n }, (_, i) => {
                const cx = i * T + T / 2;
                return ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("path", { d: `M${cx - 12} ${R + 12}l2 -19h20l2 19z`, fill: "#2b3150", stroke: OL, strokeWidth: "2", strokeLinejoin: "round" }), scr || !on ? (0, jsx_runtime_1.jsx)(Display, { x: cx - 8, y: R - 4, w: 16, h: 13, d: scr, on: on, grad: "url(#plz-scr2)" }) : (0, jsx_runtime_1.jsx)("path", { d: `M${cx - 9.5} ${R + 10}l1.5 -15h16l1.5 15z`, fill: "url(#plz-scr2)" }), on && !scr && (0, jsx_runtime_1.jsx)("circle", { cx: cx, cy: R + 1, r: "2.2", fill: "#fff", opacity: ".7" }), (0, jsx_runtime_1.jsx)("rect", { x: cx - 15, y: R + 12, width: "30", height: "6.5", rx: "2", fill: "#cfd5ea", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: cx - 14, y: R + 12.8, width: "28", height: "1.4", rx: ".7", fill: "#fff", opacity: ".7" }), (0, jsx_runtime_1.jsx)("path", { d: `M${cx - 10} ${R + 15}h20`, stroke: "#8a93b4", strokeWidth: "1.4", strokeDasharray: "1.8 1.4" }), (0, jsx_runtime_1.jsx)("rect", { x: cx - 3, y: R + 17, width: "6", height: "1.2", rx: ".6", fill: "#8a93b4" })] }, i));
            }), (0, jsx_runtime_1.jsx)(Mug, { w: w, R: R })] }));
}
/** W: escritorio gaming con tira RGB, monitor panorámico, teclado luminoso y torre. */
function GamingDesk({ n, scr, on }) {
    const w = n * T;
    const R = RISE.W * T;
    const tower = n >= 2;
    const mx = 8;
    const mw = w - 16 - (tower ? 20 : 0);
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)(DeskBase, { w: w, R: R, top: "#2b2e4a", front: "#191b30", edge: "url(#plz-rgb)" }), (0, jsx_runtime_1.jsx)("rect", { x: mx + mw / 2 - 3, y: R + 1, width: "6", height: "8", fill: "#14162b", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: mx + mw / 2 - 9, y: R + 5, width: "18", height: "3.5", rx: "1.7", fill: "#14162b", stroke: OL, strokeWidth: "1.3" }), (0, jsx_runtime_1.jsx)("rect", { x: mx, y: R - 18, width: mw, height: "21", rx: "3", fill: "#10121f", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: mx + 1, y: R - 17, width: mw - 2, height: "1", fill: "#fff", opacity: ".18" }), (0, jsx_runtime_1.jsx)(Display, { x: mx + 2, y: R - 16, w: mw - 4, h: 17, d: scr, on: on, grad: "url(#plz-scr2)" }), on && !scr && (0, jsx_runtime_1.jsx)("path", { d: `M${mx + 6} ${R - 11}h${mw * 0.3}M${mx + 6} ${R - 6}h${mw * 0.2}`, stroke: "#fff", strokeOpacity: ".5", strokeWidth: "2", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("rect", { x: mx + 2, y: R - 2, width: mw - 4, height: "2", fill: "url(#plz-rgb)" }), (0, jsx_runtime_1.jsx)("rect", { x: mx + mw / 2 - 12, y: R + 12, width: "24", height: "6", rx: "2", fill: "#0f1120", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: mx + mw / 2 - 9, y: R + 14, width: "18", height: "2", fill: "url(#plz-rgb)" }), (0, jsx_runtime_1.jsx)("ellipse", { cx: mx + mw / 2 + 19, cy: R + 15, rx: "3", ry: "4", fill: "#0f1120", stroke: OL, strokeWidth: "1.5" }), tower && ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: w - 22, y: R - 10, width: "16", height: "32", rx: "3", fill: "#14162b", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: w - 19, y: R - 6, width: "10", height: "14", rx: "1.5", fill: "url(#plz-rgb)", opacity: ".85" }), (0, jsx_runtime_1.jsx)("circle", { cx: w - 14, cy: R + 15, r: "2", fill: "#43e0a0" })] }))] }));
}
/** V: pantalla de pie (para presentaciones). */
function Screen({ scr, on }) {
    const R = RISE.V * T;
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 36, rx: "13", ry: "3.8", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 33, rx: "11", ry: "3", fill: "#2a2f4a", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: "18", y: "30", width: "4", height: R + 4, fill: "#8a92aa", stroke: OL, strokeWidth: "1" }), (0, jsx_runtime_1.jsx)("rect", { x: "18", y: "30", width: "1.6", height: R + 4, fill: HI }), (0, jsx_runtime_1.jsx)("rect", { x: "2", y: "2", width: "36", height: "30", rx: "3", fill: "#1a1d33", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "3", y: "3", width: "34", height: "1.8", rx: ".9", fill: HI }), (0, jsx_runtime_1.jsx)("rect", { x: "3", y: "29.2", width: "34", height: "2.2", rx: "1", fill: SH }), (0, jsx_runtime_1.jsx)(Display, { x: 5, y: 5, w: 30, h: 24, d: scr, on: on, grad: "url(#plz-scr1)" }), on && !scr && ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("path", { d: "M5 24Q13 16 20 22T35 18V29H5z", fill: "#fff", opacity: ".22" }), (0, jsx_runtime_1.jsx)("circle", { cx: "27", cy: "12", r: "3", fill: "#fff", opacity: ".6" })] }))] }));
}
/** P: monstera de hojas grandes con cortes, en maceta de cerámica con banda del acento. */
function Monstera() {
    const R = RISE.P * T;
    const leaves = [[-68, 0.8, '#1f7a46'], [68, 0.8, '#1f7a46'], [-34, 1, '#2a8f55'], [34, 1, '#2a8f55'], [0, 1.15, '#38a863']];
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 36, rx: "15", ry: "4.5", fill: "#000", opacity: ".3" }), leaves.map(([a, s, f]) => ((0, jsx_runtime_1.jsxs)("g", { transform: `translate(20 ${R + 14}) rotate(${a}) scale(${s})`, children: [(0, jsx_runtime_1.jsx)("path", { d: "M0 0C-13 -2 -17 -17 -8 -26C-4 -30 -1 -27 0 -25C1 -27 4 -30 8 -26C17 -17 13 -2 0 0z", fill: f, stroke: OL, strokeWidth: "2", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("path", { d: "M0 0C-13 -2 -17 -17 -8 -26C-4 -30 -1 -27 0 -25z", fill: "#fff", opacity: ".12" }), (0, jsx_runtime_1.jsx)("path", { d: "M0 -3V-24M-1 -12L-10 -17M1 -12L10 -17M-1 -7L-8 -9M1 -7L8 -9", stroke: "#0e3a22", strokeOpacity: ".55", strokeWidth: "1.5", strokeLinecap: "round" })] }, a))), (0, jsx_runtime_1.jsx)("path", { d: `M10 ${R + 14}h20l-3 20h-14z`, fill: "#e9dcc6", stroke: OL, strokeWidth: "2", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("path", { d: `M10.8 ${R + 20}h18.4l-.8 5h-16.8z`, style: { fill: mix(70, '#2a1630') } }), (0, jsx_runtime_1.jsx)("path", { d: `M24 ${R + 17}h6l-3 17h-5z`, fill: SH }), (0, jsx_runtime_1.jsx)("rect", { x: "10", y: R + 12.5, width: "8", height: "1.6", rx: ".8", fill: "#fff", opacity: ".6" }), (0, jsx_runtime_1.jsx)("rect", { x: "8", y: R + 11, width: "24", height: "6", rx: "2.5", fill: "#f4ead6", stroke: OL, strokeWidth: "2" })] }));
}
/** F: helecho de frondas arqueadas en cesto trenzado. */
function Fern() {
    const R = RISE.F * T;
    const fronds = ['M20 0Q6 -8 2 8', 'M20 0Q34 -8 38 8', 'M20 0Q10 -18 8 -6', 'M20 0Q30 -18 32 -6', 'M20 0Q20 -20 20 -14'];
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 36, rx: "14", ry: "4.2", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("g", { transform: `translate(0 ${R + 12})`, children: fronds.map((d, i) => ((0, jsx_runtime_1.jsxs)("g", { fill: "none", strokeLinecap: "round", children: [(0, jsx_runtime_1.jsx)("path", { d: d, stroke: OL, strokeWidth: "8.5" }), (0, jsx_runtime_1.jsx)("path", { d: d, stroke: i % 2 ? '#2f9e57' : '#3fb86a', strokeWidth: "5.5" }), (0, jsx_runtime_1.jsx)("path", { d: d, stroke: "#a8f0b8", strokeOpacity: ".7", strokeWidth: "2", strokeDasharray: "2.5 3" })] }, i))) }), (0, jsx_runtime_1.jsx)("path", { d: `M9 ${R + 13}h22l-2 20q-9 3 -18 0z`, fill: "#c79a5a", stroke: OL, strokeWidth: "2", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("path", { d: `M24 ${R + 13}h7l-2 20q-3 1 -5 1z`, fill: SH }), (0, jsx_runtime_1.jsx)("path", { d: `M12 ${R + 15}l2 17M17 ${R + 15}l1 18M22 ${R + 15}l-1 18M27 ${R + 15}l-2 17M10.5 ${R + 20}h19M11 ${R + 26}h18`, stroke: "#7a5128", strokeOpacity: ".7", strokeWidth: "1.3" })] }));
}
/** Y: cactus con brazos y flor. */
function Cactus() {
    const R = RISE.Y * T;
    const g = '#3fa86a';
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 36, rx: "12", ry: "3.8", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("rect", { x: "5", y: R - 8, width: "9", height: "16", rx: "4.5", fill: g, stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "5", y: R + 3, width: "14", height: "7", rx: "3.5", fill: g, stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "26", y: R - 14, width: "9", height: "18", rx: "4.5", fill: g, stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "21", y: R - 1, width: "13", height: "7", rx: "3.5", fill: g, stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "13", y: "3", width: "14", height: R + 18, rx: "7", fill: "#46b873", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "21", y: "4", width: "5", height: R + 16, rx: "2.5", fill: SH }), (0, jsx_runtime_1.jsx)("rect", { x: "15", y: "6", width: "2.5", height: R + 10, rx: "1.2", fill: "#fff", opacity: ".25" }), (0, jsx_runtime_1.jsx)("path", { d: `M20 6V${R + 14}M16.5 8V${R + 12}M23.5 8V${R + 12}`, stroke: "#1f6a3a", strokeOpacity: ".55", strokeWidth: "1.4" }), (0, jsx_runtime_1.jsx)("path", { d: `M16 14h-2M24 20h2M16 ${R - 2}h-2M24 ${R + 6}h2M9 ${R - 2}h-2M30 ${R - 6}h2`, stroke: "#fff", strokeOpacity: ".8", strokeWidth: "1.2", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("circle", { cx: "20", cy: "4", r: "4", fill: "#ff7a9c", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("circle", { cx: "20", cy: "4", r: "1.5", fill: "#ffd166" }), (0, jsx_runtime_1.jsx)("path", { d: `M11 ${R + 16}h18l-2.5 18h-13z`, fill: "#c8643b", stroke: OL, strokeWidth: "2", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("path", { d: `M25 ${R + 19}h4l-2 15h-3z`, fill: SH }), (0, jsx_runtime_1.jsx)("rect", { x: "9", y: R + 13, width: "22", height: "6", rx: "2.5", fill: "#e07a4d", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "11", y: R + 14, width: "10", height: "1.5", rx: ".7", fill: "#fff", opacity: ".4" })] }));
}
/** A: ficus alto de tronco y copa frondosa. */
function Ficus() {
    const R = RISE.A * T;
    const crown = [[20, -14, 13, '#2a8f55'], [10, -6, 10, '#237a49'], [30, -6, 10, '#237a49'], [14, -24, 10, '#2f9e5c'], [26, -24, 10, '#2f9e5c'], [20, -33, 9, '#3cb06a'], [8, -17, 8, '#237a49'], [32, -17, 8, '#237a49']];
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 36, rx: "13", ry: "4", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("path", { d: `M18 ${R + 26}L19 ${R + 2}L14 ${R - 12}M22 ${R + 26}L21 ${R + 2}L27 ${R - 12}M20 ${R + 4}V${R - 20}`, stroke: OL, strokeWidth: "6.5", strokeLinecap: "round", strokeLinejoin: "round", fill: "none" }), (0, jsx_runtime_1.jsx)("path", { d: `M18 ${R + 26}L19 ${R + 2}L14 ${R - 12}M22 ${R + 26}L21 ${R + 2}L27 ${R - 12}M20 ${R + 4}V${R - 20}`, stroke: "#8b5e3c", strokeWidth: "3.5", strokeLinecap: "round", strokeLinejoin: "round", fill: "none" }), crown.map(([cx, cy, r, f], i) => ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("circle", { cx: cx, cy: R + cy, r: r, fill: f, stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("path", { d: `M${cx + r * 0.2} ${R + cy + r * 0.95}A${r} ${r} 0 0 0 ${cx + r * 0.95} ${R + cy - r * 0.2}A${r * 0.8} ${r * 0.8} 0 0 1 ${cx + r * 0.2} ${R + cy + r * 0.95}z`, fill: SH }), (0, jsx_runtime_1.jsx)("circle", { cx: cx - r * 0.3, cy: R + cy - r * 0.3, r: r * 0.4, fill: "#fff", opacity: ".16" })] }, i))), (0, jsx_runtime_1.jsx)("path", { d: `M10 ${R + 24}h20l-2.5 14h-15z`, fill: "#3a3f5e", stroke: OL, strokeWidth: "2", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("rect", { x: "8", y: R + 21, width: "24", height: "6", rx: "2.5", fill: "#4a5075", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "9", y: R + 28, width: "22", height: "3", style: { fill: mix(65, '#1b1530') } }), (0, jsx_runtime_1.jsx)("path", { d: `M25 ${R + 27}h5l-2 11h-4z`, fill: SH }), (0, jsx_runtime_1.jsx)("rect", { x: "11", y: R + 22, width: "9", height: "1.5", rx: ".7", fill: "#fff", opacity: ".3" })] }));
}
/** Z: maceta de flores de colores. */
function Flowers() {
    const R = RISE.Z * T;
    const fl = [[10, -6, '#ff7a9c'], [20, -12, '#ffd166'], [30, -6, '#f4f6fc'], [15, 2, '#c08aff'], [26, 3, '#ff8a3d']];
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 36, rx: "12", ry: "3.8", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("path", { d: `M20 ${R + 18}V${R - 10}M20 ${R + 18}L10 ${R - 6}M20 ${R + 18}L30 ${R - 6}M20 ${R + 18}L15 ${R + 2}M20 ${R + 18}L26 ${R + 3}`, stroke: "#2a8f55", strokeWidth: "2.5", strokeLinecap: "round", fill: "none" }), (0, jsx_runtime_1.jsx)("path", { d: `M20 ${R + 14}q-9 -2 -10 -9q9 0 10 9zM20 ${R + 14}q9 -2 10 -9q-9 0 -10 9z`, fill: "#38a863", stroke: OL, strokeWidth: "1.5" }), fl.map(([cx, cy, c], i) => ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("circle", { cx: cx, cy: R + cy, r: "5.5", fill: c, stroke: OL, strokeWidth: "1.8" }), (0, jsx_runtime_1.jsx)("circle", { cx: cx, cy: R + cy, r: "1.8", fill: "#ffb02e" })] }, i))), (0, jsx_runtime_1.jsx)("path", { d: `M11 ${R + 17}h18l-2 17h-14z`, style: { fill: mix(60, '#2a1630') }, stroke: OL, strokeWidth: "2", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("path", { d: `M25 ${R + 19}h4l-2 15h-3z`, fill: SH }), (0, jsx_runtime_1.jsx)("rect", { x: "9", y: R + 14, width: "22", height: "5", rx: "2", style: { fill: mix(75, '#2a1630') }, stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "11", y: R + 15, width: "10", height: "1.4", rx: ".7", fill: "#fff", opacity: ".35" })] }));
}
/** Sombreado fijo (luz arriba a la izquierda): realce claro en tapas y sombra oscura en el lado contrario. */
const HI = 'rgba(255,255,255,.22)';
const SH = 'rgba(0,0,0,.26)';
function Sofa({ n }) {
    const w = n * T;
    const dark = mix(42, '#120c20');
    const main = mix(68, '#1b1530');
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: "3", y: "51", width: w - 6, height: "7", rx: "3.5", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("rect", { x: "4", y: "2", width: w - 8, height: "28", rx: "9", style: { fill: dark }, stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: "8", y: "3.5", width: w - 16, height: "4", rx: "2", fill: HI }), (0, jsx_runtime_1.jsx)("rect", { x: "6", y: "32", width: w - 12, height: "17", rx: "4", style: { fill: dark }, stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: "6", y: "42", width: w - 12, height: "7", rx: "3", fill: SH }), Array.from({ length: n }, (_, i) => {
                const x = 12 + i * ((w - 24) / n);
                const cw = (w - 24) / n - 1.5;
                return ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: x, y: "23", width: cw, height: "22", rx: "6", style: { fill: main }, stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: x + 2, y: "24.5", width: cw - 4, height: "3.5", rx: "1.75", fill: HI }), (0, jsx_runtime_1.jsx)("rect", { x: x + 1, y: "38", width: cw - 2, height: "6", rx: "3", fill: SH })] }, i));
            }), [1, w - 14].map((x) => ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: x, y: "13", width: "13", height: "37", rx: "6", style: { fill: dark }, stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: x + 2.5, y: "14.5", width: "8", height: "9", rx: "4", fill: HI }), (0, jsx_runtime_1.jsx)("rect", { x: x + 1, y: "41", width: "11", height: "8", rx: "4", fill: SH })] }, x))), (0, jsx_runtime_1.jsx)("rect", { x: "8", y: "49", width: "4", height: "4", rx: "1", fill: OL }), (0, jsx_runtime_1.jsx)("rect", { x: w - 12, y: "49", width: "4", height: "4", rx: "1", fill: OL })] }));
}
/** Sofá visto desde un lado (giro 90°/270°): respaldo contra una pared, asientos en columna, brazos en los extremos y el frente del brazo bajo la tapa. */
function SofaSide({ n, mirror }) {
    const L = n * T;
    const H = RISE.S * T;
    const dark = mix(42, '#120c20');
    const main = mix(68, '#1b1530');
    return ((0, jsx_runtime_1.jsxs)("g", { transform: mirror ? 'translate(' + T + ' 0) scale(-1 1)' : undefined, children: [(0, jsx_runtime_1.jsx)("rect", { x: "3", y: L + H - 4, width: T - 6, height: "7", rx: "3.5", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("rect", { x: "3", y: L - 6, width: T - 8, height: H + 4, rx: "4", style: { fill: dark }, stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: "3", y: L + H * 0.45, width: T - 8, height: H * 0.55 - 3, rx: "3", fill: SH }), (0, jsx_runtime_1.jsx)("rect", { x: "2", y: "0", width: T - 6, height: L, rx: "7", style: { fill: dark }, stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: T - 17, y: "2", width: "13", height: L - 4, rx: "5", style: { fill: dark }, stroke: OL, strokeWidth: "1.2" }), (0, jsx_runtime_1.jsx)("rect", { x: T - 15, y: "4", width: "3", height: L - 8, rx: "1.5", fill: HI }), Array.from({ length: n }, (_, i) => ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: "6", y: i * T + 9, width: T - 24, height: T - 12, rx: "5", style: { fill: main }, stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: "8", y: i * T + 10.5, width: T - 28, height: "3.5", rx: "1.75", fill: HI })] }, i))), (0, jsx_runtime_1.jsx)("rect", { x: "2", y: "0", width: T - 6, height: "10", rx: "5", style: { fill: dark }, stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: "5", y: "1.5", width: T - 12, height: "3.5", rx: "1.75", fill: HI }), (0, jsx_runtime_1.jsx)("rect", { x: "2", y: L - 11, width: T - 6, height: "11", rx: "5", style: { fill: dark }, stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: "5", y: L - 10, width: T - 12, height: "3.5", rx: "1.75", fill: HI })] }));
}
const BOOKS = ['#e0557a', '#5b73f0', '#ffd166', '#43b96a', '#8a6cf0', '#ff8a3d', '#6fe0ff'];
function Shelf({ n }) {
    const w = n * T;
    const bases = [30, 48, 64];
    const books = [];
    bases.forEach((base, k) => {
        for (let x = 6, j = 0; x < w - 8; j++) {
            const bw = 4 + Math.floor(rnd(j * 13 + k * 7) * 4);
            const bh = 9 + Math.floor(rnd(j * 5 + k * 11 + 3) * 7);
            if (rnd(j * 3 + k) > 0.12) {
                const col = BOOKS[Math.floor(rnd(j * 17 + k * 5) * BOOKS.length)];
                books.push((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: x, y: base - bh, width: bw, height: bh, rx: "1", fill: col, stroke: "#1a0f08", strokeWidth: ".7" }), (0, jsx_runtime_1.jsx)("rect", { x: x + bw - 1.4, y: base - bh, width: "1.4", height: bh, fill: SH }), (0, jsx_runtime_1.jsx)("rect", { x: x + 0.6, y: base - bh + 0.6, width: "0.9", height: bh - 1.2, fill: HI })] }, k + '-' + j));
            }
            x += bw + 1;
        }
    });
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: "4", y: "69", width: w - 6, height: "7", rx: "3.5", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("rect", { x: "2", y: "10", width: w - 4, height: "62", rx: "2", fill: "#6b4527", stroke: "#2a180c", strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: "5", y: "13", width: w - 10, height: "54", fill: "#2c1d12" }), (0, jsx_runtime_1.jsx)("rect", { x: "5", y: "13", width: w - 10, height: "6", fill: "rgba(0,0,0,.4)" }), books, bases.map((y) => ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: "5", y: y, width: w - 10, height: "4", fill: "#8b5e3c", stroke: "#2a180c", strokeWidth: ".8" }), (0, jsx_runtime_1.jsx)("rect", { x: "5", y: y, width: w - 10, height: "1.2", fill: "rgba(255,220,170,.35)" })] }, y))), (0, jsx_runtime_1.jsx)("rect", { x: "2", y: "2", width: w - 4, height: "9", rx: "2", fill: "#a77248", stroke: "#2a180c", strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: "4", y: "3", width: w - 8, height: "2.2", rx: "1.1", fill: "rgba(255,230,190,.45)" }), (0, jsx_runtime_1.jsx)("rect", { x: w - 6, y: "11", width: "4", height: "60", fill: SH }), (0, jsx_runtime_1.jsx)("rect", { x: "2", y: "70", width: w - 4, height: "4", fill: "#4a2f1a", stroke: "#2a180c", strokeWidth: "1" })] }));
}
/** Estantería vista desde un lado (giro 90°/270°): como en Gather, solo se ve el costado, una columna estrecha y maciza con la tapa clara y el canto frontal oscuro. */
function ShelfSide({ n, mirror }) {
    const L = n * T;
    const H = RISE.B * T;
    const x0 = 10;
    const w = T - 20;
    return ((0, jsx_runtime_1.jsxs)("g", { transform: mirror ? 'translate(' + T + ' 0) scale(-1 1)' : undefined, children: [(0, jsx_runtime_1.jsx)("rect", { x: x0 - 1, y: L + H - 4, width: w + 2, height: "7", rx: "3.5", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("rect", { x: x0, y: L - 2, width: w, height: H + 2, rx: "2", fill: "#5a3a20", stroke: "#2a180c", strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: x0, y: L - 2, width: "3", height: H + 2, fill: HI }), (0, jsx_runtime_1.jsx)("rect", { x: x0 + w - 4, y: L - 2, width: "4", height: H + 2, fill: SH }), (0, jsx_runtime_1.jsx)("rect", { x: x0, y: L + H - 6, width: w, height: "6", fill: "#3a2412" }), (0, jsx_runtime_1.jsx)("rect", { x: x0 - 1, y: "0", width: w + 2, height: L, rx: "3", fill: "#a77248", stroke: "#2a180c", strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: x0 + 2, y: "2", width: "3", height: L - 4, rx: "1.5", fill: "rgba(255,230,190,.5)" }), (0, jsx_runtime_1.jsx)("rect", { x: x0 + w - 5, y: "3", width: "3", height: L - 6, rx: "1.5", fill: SH }), Array.from({ length: n }, (_, i) => ((0, jsx_runtime_1.jsx)("rect", { x: x0 + 4, y: i * T + T - 1.5, width: w - 8, height: "2", rx: "1", fill: "#6b4527", opacity: ".7" }, i)))] }));
}
/** Mostrador visto de lado: el tablero claro corre a lo largo con sus objetos y al final se ve el costado del mueble con la puerta y el tirador. */
function CounterSide({ n, mirror }) {
    const L = n * T;
    const H = RISE.K * T;
    const x0 = 4;
    const w = T - 8;
    return ((0, jsx_runtime_1.jsxs)("g", { transform: mirror ? 'translate(' + T + ' 0) scale(-1 1)' : undefined, children: [(0, jsx_runtime_1.jsx)("rect", { x: x0 - 1, y: L + H - 5, width: w + 2, height: "8", rx: "4", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("rect", { x: x0 + 1, y: L - 2, width: w - 2, height: H + 2, rx: "2", fill: "#46506e", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: x0 + 1, y: L - 2, width: "3", height: H + 2, fill: HI }), (0, jsx_runtime_1.jsx)("rect", { x: x0 + w - 5, y: L - 2, width: "4", height: H + 2, fill: SH }), (0, jsx_runtime_1.jsx)("rect", { x: x0 + 6, y: L + 6, width: w - 12, height: H - 12, rx: "1.5", fill: "none", stroke: OL, strokeOpacity: ".5" }), (0, jsx_runtime_1.jsx)("rect", { x: x0 + w / 2 - 1, y: L + 9, width: "2", height: "7", rx: "1", fill: "#d9a35f" }), (0, jsx_runtime_1.jsx)("rect", { x: x0, y: "0", width: w, height: L, rx: "3", fill: "#d7dcec", stroke: OL, strokeWidth: "1.8" }), (0, jsx_runtime_1.jsx)("rect", { x: x0 + 2, y: "2", width: "3", height: L - 4, rx: "1.5", fill: "#fff", opacity: ".8" }), (0, jsx_runtime_1.jsx)("rect", { x: x0 + w - 5, y: "3", width: "3", height: L - 6, rx: "1.5", fill: SH }), Array.from({ length: n }, (_, i) => {
                const cy = i * T + T / 2;
                return i % 3 === 0 ? ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: x0 + 7, y: cy - 8, width: "16", height: "16", rx: "2", fill: "#2a2f4a", stroke: OL, strokeWidth: "1.3" }), (0, jsx_runtime_1.jsx)("rect", { x: x0 + 10, y: cy - 5, width: "10", height: "6", rx: "1", fill: "#6fe0ff", opacity: ".7" }), (0, jsx_runtime_1.jsx)("circle", { cx: x0 + 15, cy: cy + 4, r: "1.6", fill: "#ff5c7a" })] }, i)) : i % 3 === 1 ? ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: x0 + 9, y: cy - 9, width: "8", height: "7", rx: "2", fill: "#f4f6fc", stroke: OL, strokeWidth: "1.3" }), (0, jsx_runtime_1.jsx)("rect", { x: x0 + 9, y: cy + 2, width: "8", height: "7", rx: "2", fill: "#66738f", stroke: OL, strokeWidth: "1.3" })] }, i)) : ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: x0 + w / 2, cy: cy, rx: "9", ry: "10", fill: "#b9683f", stroke: OL, strokeWidth: "1.3" }), (0, jsx_runtime_1.jsx)("circle", { cx: x0 + w / 2 - 3, cy: cy - 3, r: "3.6", fill: "#ff8a3d", stroke: OL, strokeWidth: "1" }), (0, jsx_runtime_1.jsx)("circle", { cx: x0 + w / 2 + 3, cy: cy + 3, r: "3.6", fill: "#ffd166", stroke: OL, strokeWidth: "1" })] }, i));
            })] }));
}
function Table({ n }) {
    const w = n * T;
    const R = RISE.M * T;
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: "5", y: R + 29, width: w - 8, height: "8", rx: "4", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("rect", { x: "4", y: R + 18, width: w - 8, height: "12", rx: "2", fill: "#4f4a45", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "1", y: R - 5, width: w - 2, height: "28", rx: "3", fill: "#8f857b", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "8", y: R - 2, width: w - 16, height: "4", rx: "2", fill: "#fff", opacity: ".22" }), Array.from({ length: n }, (_, i) => ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: i * T + 9, y: R + 5, width: "14", height: "9", rx: "1.5", fill: "#f4f6fc", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: i * T + 27, y: R + 6, width: "6", height: "7", rx: "2", fill: "#ff7a9c", stroke: OL, strokeWidth: "1.5" })] }, i)))] }));
}
function Counter({ n }) {
    const w = n * T;
    const R = RISE.K * T;
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: "3", y: R + 34, width: w - 4, height: "6", rx: "3", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("rect", { x: "1", y: R + 12, width: w - 2, height: "24", rx: "3", fill: "#46506e", stroke: OL, strokeWidth: "2" }), Array.from({ length: n }, (_, i) => ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("path", { d: `M${i * T + 20} ${R + 17}v16`, stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: i * T + 16, y: R + 22, width: "2", height: "6", rx: "1", fill: "#d9a35f" }), (0, jsx_runtime_1.jsx)("rect", { x: i * T + 22, y: R + 22, width: "2", height: "6", rx: "1", fill: "#d9a35f" })] }, i))), (0, jsx_runtime_1.jsx)("rect", { x: "0", y: R + 4, width: w, height: "11", rx: "3", fill: "#d7dcec", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "2", y: R + 5.5, width: w - 4, height: "2", rx: "1", fill: "#fff", opacity: ".75" }), (0, jsx_runtime_1.jsx)("rect", { x: "2", y: R + 12.5, width: w - 4, height: "1.6", rx: ".8", fill: SH }), (0, jsx_runtime_1.jsx)("path", { d: `M${w} ${R + 7}l4 -3v26l-4 4z`, fill: "#000", opacity: ".3" }), Array.from({ length: n }, (_, i) => {
                const cx = i * T + T / 2;
                if (i % 3 === 0)
                    return ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: cx - 8, y: R - 15, width: "16", height: "20", rx: "2", fill: "#2a2f4a", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: cx - 5, y: R - 11, width: "10", height: "5", rx: "1", fill: "#6fe0ff", opacity: ".7" }), (0, jsx_runtime_1.jsx)("circle", { cx: cx, cy: R - 2, r: "2", fill: "#ff5c7a" })] }, i));
                if (i % 3 === 1)
                    return ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: cx - 10, y: R - 3, width: "7", height: "8", rx: "2", fill: "#f4f6fc", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: cx + 3, y: R - 3, width: "7", height: "8", rx: "2", fill: "#ff7a9c", stroke: OL, strokeWidth: "1.5" })] }, i));
                return ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: cx, cy: R + 2, rx: "10", ry: "4", fill: "#b9683f", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("circle", { cx: cx - 4, cy: R - 2, r: "4", fill: "#ff8a3d", stroke: OL, strokeWidth: "1.2" }), (0, jsx_runtime_1.jsx)("circle", { cx: cx + 3, cy: R - 3, r: "4", fill: "#ffd166", stroke: OL, strokeWidth: "1.2" })] }, i));
            })] }));
}
/** Monitor suelto sobre un escritorio vacío: 1 monitor, 2 doble, 3 portátil; sin teclado ni tazas. */
function BareMonitor({ cx, R, mon, scr, on }) {
    if (mon === 1)
        return ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: cx - 3, y: R + 1, width: "6", height: "8", fill: "#2a2f4a", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: cx - 6, y: R + 8, width: "12", height: "3", rx: "1.5", fill: "#2a2f4a", stroke: OL, strokeWidth: "1.2" }), (0, jsx_runtime_1.jsx)("rect", { x: cx - 14, y: R - 17, width: "28", height: "20", rx: "2.5", fill: "#1a1d33", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)(Display, { x: cx - 12, y: R - 15, w: 24, h: 16, d: scr, on: on, grad: "url(#plz-scr1)" })] }));
    if (mon === 2)
        return ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: cx - 3, y: R + 1, width: "6", height: "8", fill: "#2a2f4a", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: cx - 19, y: R - 15, width: "18", height: "17", rx: "2.5", fill: "#1a1d33", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)(Display, { x: cx - 17, y: R - 13, w: 14, h: 12, d: scr, on: on, grad: "url(#plz-scr0)" }), (0, jsx_runtime_1.jsx)("rect", { x: cx + 1, y: R - 15, width: "18", height: "17", rx: "2.5", fill: "#1a1d33", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)(Display, { x: cx + 3, y: R - 13, w: 14, h: 12, d: scr, on: on, grad: "url(#plz-scr1)" })] }));
    if (mon === 3)
        return ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("path", { d: `M${cx - 12} ${R + 12}l2 -19h20l2 19z`, fill: "#2b3150", stroke: OL, strokeWidth: "2", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)(Display, { x: cx - 8, y: R - 4, w: 16, h: 13, d: scr, on: on, grad: "url(#plz-scr2)" }), (0, jsx_runtime_1.jsx)("rect", { x: cx - 15, y: R + 12, width: "30", height: "6", rx: "2", fill: "#cfd5ea", stroke: OL, strokeWidth: "1.5" })] }));
    return null;
}
/** D: escritorio horizontal vacío; los monitores y accesorios se le añaden aparte. */
function BareDesk({ n, scr, on, mons }) {
    const w = n * T;
    const R = RISE.D * T;
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)(DeskBase, { w: w, R: R, top: "#a97c50", front: "#6a4630" }), mons.map((m, i) => ((0, jsx_runtime_1.jsx)(BareMonitor, { cx: i * T + T / 2, R: R, mon: m, scr: scr, on: on }, i)))] }));
}
/** I: tramo de escritorio vertical (visto de lado); un tramo por celda, con el monitor mirando a la izquierda (o a la derecha si se espeja). */
function VDesk({ v, mon, acc, on }) {
    const R = RISE.I * T;
    const top = v === 'top' || v === 'one';
    const bot = v === 'bot' || v === 'one';
    const y0 = top ? R + 4 : R;
    const y1 = bot ? R + 34 : R + T;
    const m3 = mon === 3;
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [bot && (0, jsx_runtime_1.jsx)("rect", { x: "8", y: R + 34, width: "26", height: "7", rx: "3", fill: "#000", opacity: ".3" }), bot && (0, jsx_runtime_1.jsx)("rect", { x: "8", y: y1 - 6, width: "26", height: "12", rx: "3", fill: "#6a4630", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "7", y: y0, width: "26", height: y1 - y0, rx: top || bot ? 5 : 0, fill: "#a97c50", stroke: top || bot ? OL : 'none', strokeWidth: "2" }), !top && !bot && (0, jsx_runtime_1.jsx)("path", { d: `M7 ${y0}V${y1}M33 ${y0}V${y1}`, stroke: OL, strokeWidth: "2" }), top && !bot && (0, jsx_runtime_1.jsx)("path", { d: `M7 ${y0 + 4}V${y1}M33 ${y0 + 4}V${y1}`, stroke: OL, strokeWidth: "2" }), bot && !top && (0, jsx_runtime_1.jsx)("path", { d: `M7 ${y0}V${y1 - 4}M33 ${y0}V${y1 - 4}`, stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("path", { d: `M10 ${y0 + 3}V${y1 - 4}`, stroke: "#fff", strokeOpacity: ".2", strokeWidth: "2.5", strokeLinecap: "round" }), acc & 1 ? ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: "9", y: R + 6, width: "8", height: "22", rx: "2", fill: "#e8ecf8", stroke: OL, strokeWidth: "1.4" }), (0, jsx_runtime_1.jsx)("path", { d: `M12 ${R + 9}v16M15 ${R + 9}v16`, stroke: "#8a93b4", strokeWidth: "1.2", strokeDasharray: "2 1.5" })] })) : null, acc & 2 ? ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: "21", y: R + 24, width: "10", height: "12", rx: "3", fill: "#3b3a7a", stroke: OL, strokeWidth: "1.4" }), (0, jsx_runtime_1.jsx)("ellipse", { cx: "26", cy: R + 30, rx: "2.2", ry: "3", fill: "#f4f6fc", stroke: OL, strokeWidth: "1" })] })) : null, mon > 0 && ((0, jsx_runtime_1.jsxs)("g", { children: [mon === 2 && (0, jsx_runtime_1.jsx)("path", { d: `M17 ${R - 8}L26 ${R - 12}V${R + 3}L17 ${R + 7}z`, fill: on ? 'url(#plz-scr0)' : '#0b0d18', stroke: OL, strokeWidth: "1.6", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("rect", { x: "22", y: R + 17, width: "3", height: "6", fill: "#2a2f4a", stroke: OL, strokeWidth: "1" }), (0, jsx_runtime_1.jsx)("path", { d: `M14 ${R + (m3 ? 6 : 2)}L26 ${R - (m3 ? 1 : 4)}V${R + (m3 ? 12 : 17)}L14 ${R + (m3 ? 18 : 21)}z`, fill: on ? 'url(#plz-scr1)' : '#0b0d18', stroke: OL, strokeWidth: "1.8", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("path", { d: `M26 ${R - (m3 ? 1 : 4)}L30 ${R - (m3 ? 0 : -1)}V${R + (m3 ? 11 : 16)}L26 ${R + (m3 ? 12 : 17)}z`, fill: "#1a1d33", stroke: OL, strokeWidth: "1.4", strokeLinejoin: "round" })] }))] }));
}
/** X: lámpara de sala (farola alta con pantalla ancha); alumbra toda la sala. */
function Floodlamp({ lit }) {
    const R = RISE.X * T;
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [lit && (0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 4, rx: "34", ry: "26", fill: "#fff3c4", opacity: ".25" }), (0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 36, rx: "12", ry: "4", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 33, rx: "9", ry: "3.2", fill: "#2a2f4a", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: "18.5", y: R + 2, width: "3", height: "32", fill: "#8a92aa", stroke: OL, strokeWidth: "1" }), (0, jsx_runtime_1.jsx)("path", { d: `M5 ${R + 4}L13 ${R - 12}H27L35 ${R + 4}z`, fill: lit ? '#fff3c4' : '#6b7088', stroke: OL, strokeWidth: "2", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 4, rx: "15", ry: "3.5", fill: lit ? '#fffbe6' : '#8a92aa', stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("path", { d: `M27 ${R - 12}L35 ${R + 4}H29z`, fill: SH }), (0, jsx_runtime_1.jsx)("path", { d: `M13 ${R - 7}h10`, stroke: "#fff", strokeOpacity: ".55", strokeWidth: "2", strokeLinecap: "round" })] }));
}
function Lamp({ lit }) {
    const R = RISE.L * T;
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [lit && (0, jsx_runtime_1.jsx)("circle", { cx: "20", cy: R - 24, r: "30", fill: "#ffd166", opacity: ".22" }), (0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 36, rx: "11", ry: "3.5", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 33, rx: "8", ry: "3", fill: "#2a2f4a", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: "19", y: R - 18, width: "2.5", height: "52", fill: "#8a92aa", stroke: OL, strokeWidth: "1" }), (0, jsx_runtime_1.jsx)("path", { d: `M8 ${R - 18}L32 ${R - 18}L27 ${R - 36}L13 ${R - 36}z`, fill: lit ? '#ffd166' : '#6b7088', stroke: OL, strokeWidth: "2", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("path", { d: `M24 ${R - 18}L27 ${R - 36}L30 ${R - 18}z`, fill: SH }), (0, jsx_runtime_1.jsx)("path", { d: `M14 ${R - 33}h12`, stroke: "#fff", strokeOpacity: ".5", strokeWidth: "2", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("rect", { x: "19.6", y: R - 16, width: "1", height: "48", fill: "#fff", opacity: ".35" })] }));
}
/** Silla vista de perfil: el respaldo queda en el lado opuesto al que mira quien se sienta. */
function SideChair({ face, color, tall }) {
    const R = RISE.C * T;
    // de perfil la cadera de quien se sienta queda más abajo que el asiento de frente: se baja asiento y respaldo (patas y sombra no se mueven)
    const d = 6;
    const top = (tall ? R - 10 : R - 4) + d;
    return ((0, jsx_runtime_1.jsxs)("g", { transform: face === 'l' ? 'translate(40 0) scale(-1 1)' : undefined, children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 36, rx: "12", ry: "3.5", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("path", { d: `M20 ${R + 28}l-9 7M20 ${R + 28}l9 7M20 ${R + 28}v8`, stroke: OL, strokeWidth: "2", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("rect", { x: "18.5", y: R + 20 + d, width: "3", height: 10 - d, fill: "#2a2f4a" }), (0, jsx_runtime_1.jsx)("rect", { x: "2", y: top, width: "8", height: R + 22 + d - top, rx: "4", style: { fill: color }, stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "4", y: R + 16 + d, width: "28", height: "7", rx: "3", fill: "#3a4064", stroke: OL, strokeWidth: "2" })] }));
}
/** C: silla de oficina con respaldo del acento. */
function Chair({ face }) {
    const R = RISE.C * T;
    if (face === 'l' || face === 'r')
        return (0, jsx_runtime_1.jsx)(SideChair, { face: face, color: mix(55, '#1b1530') });
    const base = ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 36, rx: "12", ry: "3.5", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("path", { d: `M20 ${R + 28}l-9 7M20 ${R + 28}l9 7M20 ${R + 28}v8`, stroke: OL, strokeWidth: "2", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("rect", { x: "18.5", y: R + 20, width: "3", height: "10", fill: "#2a2f4a" })] }));
    // de espaldas (mira al escritorio de arriba): el respaldo queda delante y tapa el torso de quien se sienta
    if (face === 'u')
        return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [base, (0, jsx_runtime_1.jsx)("rect", { x: "9", y: R + 16, width: "22", height: "7", rx: "3", fill: "#2a2f4a", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "9", y: R + 5, width: "22", height: "19", rx: "7", style: { fill: mix(55, '#1b1530') }, stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "25", y: R + 7, width: "5", height: "14", rx: "2.5", fill: SH }), (0, jsx_runtime_1.jsx)("rect", { x: "12", y: R + 7, width: "16", height: "3", rx: "1.5", fill: "#fff", opacity: ".25" })] }));
    // de frente: el respaldo queda detrás (asoma por arriba) y se ve el asiento delante
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [base, (0, jsx_runtime_1.jsx)("rect", { x: "10", y: R - 4, width: "20", height: "22", rx: "7", style: { fill: mix(55, '#1b1530') }, stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "14", y: R - 1, width: "12", height: "3", rx: "1.5", fill: "#fff", opacity: ".25" }), (0, jsx_runtime_1.jsx)("rect", { x: "7", y: R + 10, width: "4", height: "9", rx: "2", fill: "#2a2f4a", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: "29", y: R + 10, width: "4", height: "9", rx: "2", fill: "#2a2f4a", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: "9", y: R + 16, width: "22", height: "7", rx: "3", fill: "#3a4064", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "11", y: R + 17, width: "18", height: "2", rx: "1", fill: HI }), (0, jsx_runtime_1.jsx)("rect", { x: "10", y: R + 21, width: "20", height: "2", rx: "1", fill: SH })] }));
}
/** H: silla gamer de respaldo alto con reposacabezas y laterales. */
function GamerChair({ face }) {
    const R = RISE.H * T;
    if (face === 'l' || face === 'r')
        return (0, jsx_runtime_1.jsx)(SideChair, { face: face, color: mix(80, '#2a1630'), tall: true });
    const acc = { fill: mix(80, '#2a1630') };
    const base = ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 36, rx: "13", ry: "3.6", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("path", { d: `M20 ${R + 28}l-10 7M20 ${R + 28}l10 7M20 ${R + 28}v8`, stroke: OL, strokeWidth: "2.2", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("rect", { x: "18.5", y: R + 20, width: "3", height: "10", fill: "#2a2f4a" })] }));
    const back = ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: "9", y: "3", width: "22", height: R + 16, rx: "8", fill: "#1d2036", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("path", { d: `M9.5 16Q9 ${R + 6} 12 ${R + 15}H9.5zM30.5 16Q31 ${R + 6} 28 ${R + 15}H30.5z`, style: acc }), (0, jsx_runtime_1.jsx)("rect", { x: "18", y: "14", width: "4", height: R - 3, rx: "2", style: acc }), (0, jsx_runtime_1.jsx)("rect", { x: "13", y: "0", width: "14", height: "9", rx: "4", style: acc, stroke: OL, strokeWidth: "1.8" }), (0, jsx_runtime_1.jsx)("rect", { x: "15", y: "2", width: "10", height: "2", rx: "1", fill: "#fff", opacity: ".3" })] }));
    const arms = ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: "4", y: R + 10, width: "4", height: "10", rx: "2", fill: "#1d2036", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: "32", y: R + 10, width: "4", height: "10", rx: "2", fill: "#1d2036", stroke: OL, strokeWidth: "1.5" })] }));
    // de espaldas: respaldo alto delante (cubre más cuerpo); de frente: respaldo detrás y asiento con reposabrazos delante
    if (face === 'u')
        return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [base, arms, (0, jsx_runtime_1.jsx)("rect", { x: "8", y: R + 15, width: "24", height: "8", rx: "3.5", fill: "#1d2036", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("g", { transform: `translate(0 ${Math.round(R * 0.4)}) scale(1 .95)`, children: back })] }));
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [base, back, arms, (0, jsx_runtime_1.jsx)("rect", { x: "8", y: R + 15, width: "24", height: "8", rx: "3.5", fill: "#2a2f4a", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "10", y: R + 17, width: "20", height: "2", rx: "1", style: acc })] }));
}
/** J: taburete redondo. */
function Stool() {
    const R = RISE.J * T;
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 37, rx: "11", ry: "3", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("path", { d: `M14 ${R + 24}l-3 12M26 ${R + 24}l3 12M20 ${R + 25}v11`, stroke: OL, strokeWidth: "2.4", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("path", { d: `M14 ${R + 24}l-3 12M26 ${R + 24}l3 12`, stroke: "#8a92aa", strokeWidth: "1", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 31, rx: "9", ry: "2.6", fill: "none", stroke: OL, strokeWidth: "1.8" }), (0, jsx_runtime_1.jsx)("rect", { x: "8", y: R + 17, width: "24", height: "7", rx: "3.5", style: { fill: mix(42, '#120c20') }, stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 17, rx: "12", ry: "5.5", style: { fill: mix(68, '#1b1530') }, stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("ellipse", { cx: "17", cy: R + 15.5, rx: "5", ry: "1.8", fill: "#fff", opacity: ".25" })] }));
}
const Pot = ({ y = 26 }) => ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: y + 12, rx: "11", ry: "3.5", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("path", { d: `M10 ${y}h20l-3 12h-14z`, fill: "#b8643c", stroke: OL, strokeWidth: "2", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("path", { d: `M25 ${y}h5l-3 12h-4z`, fill: SH }), (0, jsx_runtime_1.jsx)("rect", { x: "9", y: y - 2, width: "22", height: "4", rx: "2", fill: "#d27a4c", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: "11", y: y - 1.4, width: "9", height: "1.2", rx: ".6", fill: "#fff", opacity: ".4" })] }));
/** a: árbol de Navidad (luces que parpadean, guirnalda dorada, estrella y regalos al pie). */
function XmasTree() {
    const bulbs = [[16, 40, '#ff5a5f'], [25, 54, '#ffd166'], [12, 68, '#6ea8ff'], [22, 74, '#ff9ff3'], [31, 86, '#ff5a5f'], [9, 88, '#ffd166'], [20, 24, '#6ea8ff']];
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: "101", rx: "17", ry: "3.5", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("rect", { x: "17", y: "90", width: "6", height: "11", rx: "1.5", fill: "#7a5230", stroke: OL, strokeWidth: "1.6" }), (0, jsx_runtime_1.jsx)("path", { d: "M20 46 L37 92 Q20 97 3 92z", fill: "#1f7a46", stroke: OL, strokeWidth: "2", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("path", { d: "M20 26 L34 68 Q20 73 6 68z", fill: "#27934f", stroke: OL, strokeWidth: "2", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("path", { d: "M20 8 L30 44 Q20 48 10 44z", fill: "#31ab5b", stroke: OL, strokeWidth: "2", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("path", { d: "M20 12 L12 42M20 30 L9 66M20 50 L7 90", stroke: "#fff", strokeOpacity: ".16", strokeWidth: "3", strokeLinecap: "round", fill: "none" }), (0, jsx_runtime_1.jsx)("path", { d: "M12 36Q20 42 28 34M9 62Q20 70 31 60M6 86Q20 95 34 85", stroke: "#ffd166", strokeWidth: "2", fill: "none", strokeLinecap: "round" }), bulbs.map(([x, y, c], i) => ((0, jsx_runtime_1.jsx)("circle", { cx: x, cy: y, r: "2.6", fill: c, stroke: OL, strokeWidth: "1", className: "xm-blink", style: { animationDelay: `${(i % 4) * 0.35}s` } }, i))), (0, jsx_runtime_1.jsx)("path", { d: "M20 -1 L22.4 4.2 L28 4.8 L23.8 8.6 L25 14 L20 11.2 L15 14 L16.2 8.6 L12 4.8 L17.6 4.2z", transform: "translate(0 2)", fill: "#ffd54a", stroke: OL, strokeWidth: "1.2", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("rect", { x: "22", y: "92", width: "9", height: "8", rx: "1", fill: "#e5484d", stroke: OL, strokeWidth: "1.2" }), (0, jsx_runtime_1.jsx)("path", { d: "M26.5 92v8M22 96h9", stroke: "#ffe08a", strokeWidth: "1.4" }), (0, jsx_runtime_1.jsx)("rect", { x: "8", y: "94", width: "8", height: "6", rx: "1", fill: "#4a8cff", stroke: OL, strokeWidth: "1.2" }), (0, jsx_runtime_1.jsx)("path", { d: "M12 94v6", stroke: "#fff", strokeWidth: "1.2" })] }));
}
/** c: dos bastones de caramelo. */
function CandyCanes() {
    const cane = (d) => ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("path", { d: d, fill: "none", stroke: OL, strokeWidth: "7", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("path", { d: d, fill: "none", stroke: "#fff", strokeWidth: "4.6", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("path", { d: d, fill: "none", stroke: "#e5484d", strokeWidth: "4.6", strokeDasharray: "4 4.5" })] }));
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: "57", rx: "16", ry: "3", fill: "#000", opacity: ".3" }), cane('M10 56V26a7 7 0 0 1 14 0'), cane('M30 56V39a4.5 4.5 0 0 1 9 0'), (0, jsx_runtime_1.jsx)("path", { d: "M10 36l-4 -3v7zM10 36l4 -3v7z", fill: "#2a9d5c", stroke: OL, strokeWidth: "1", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("circle", { cx: "10", cy: "36", r: "1.8", fill: "#e5484d", stroke: OL, strokeWidth: ".8" })] }));
}
/** e: muñeco de nieve con bufanda y sombrero. */
function Snowman() {
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: "66", rx: "14", ry: "3", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("path", { d: "M8 40L2 33M32 40L38 33", stroke: "#7a5230", strokeWidth: "2.4", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("circle", { cx: "20", cy: "54", r: "13", fill: "#f4f8ff", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("circle", { cx: "20", cy: "37", r: "10", fill: "#f4f8ff", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("circle", { cx: "20", cy: "21", r: "8", fill: "#f4f8ff", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("path", { d: "M26 50a13 13 0 0 1-12 16 13 13 0 0 0 18-12z", fill: "#bcd0ee", opacity: ".6" }), (0, jsx_runtime_1.jsx)("path", { d: "M11 29h18l2 5H9z", fill: "#e5484d", stroke: OL, strokeWidth: "1.5", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("path", { d: "M25 33l2 9 4-1-2-8z", fill: "#c62d3a", stroke: OL, strokeWidth: "1.2", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("circle", { cx: "17", cy: "19", r: "1.3", fill: OL }), (0, jsx_runtime_1.jsx)("circle", { cx: "23", cy: "19", r: "1.3", fill: OL }), (0, jsx_runtime_1.jsx)("path", { d: "M20 22l7 2-7 1.5z", fill: "#ff9a3c", stroke: OL, strokeWidth: ".8", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("circle", { cx: "20", cy: "43", r: "1.4", fill: OL }), (0, jsx_runtime_1.jsx)("circle", { cx: "20", cy: "50", r: "1.4", fill: OL }), (0, jsx_runtime_1.jsx)("circle", { cx: "20", cy: "57", r: "1.4", fill: OL }), (0, jsx_runtime_1.jsx)("rect", { x: "11", y: "12", width: "18", height: "3.5", rx: "1.5", fill: "#25253a", stroke: OL, strokeWidth: "1.2" }), (0, jsx_runtime_1.jsx)("rect", { x: "14", y: "3", width: "12", height: "10", rx: "1.5", fill: "#25253a", stroke: OL, strokeWidth: "1.2" }), (0, jsx_runtime_1.jsx)("rect", { x: "14", y: "9", width: "12", height: "2.6", fill: "#e5484d" })] }));
}
/** g: montoncito de regalos. */
function Gifts() {
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: "50", rx: "17", ry: "3", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("rect", { x: "5", y: "32", width: "21", height: "17", rx: "2", fill: "#e5484d", stroke: OL, strokeWidth: "1.8" }), (0, jsx_runtime_1.jsx)("path", { d: "M15.5 32v17M5 40h21", stroke: "#ffe08a", strokeWidth: "2.6" }), (0, jsx_runtime_1.jsx)("rect", { x: "22", y: "39", width: "14", height: "10", rx: "1.5", fill: "#4a8cff", stroke: OL, strokeWidth: "1.6" }), (0, jsx_runtime_1.jsx)("path", { d: "M29 39v10M22 44h14", stroke: "#fff", strokeWidth: "1.8" }), (0, jsx_runtime_1.jsx)("rect", { x: "10", y: "23", width: "12", height: "9", rx: "1.5", fill: "#2a9d5c", stroke: OL, strokeWidth: "1.6" }), (0, jsx_runtime_1.jsx)("path", { d: "M16 23v9", stroke: "#ffe08a", strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("path", { d: "M16 23q-5 -6 -6 -1q1 3 6 1zM16 23q5 -6 6 -1q-1 3 -6 1z", fill: "#ffe08a", stroke: OL, strokeWidth: "1", strokeLinejoin: "round" })] }));
}
/** h: ramita de muérdago colgada de una cinta (para ponerla junto a las puertas). */
function Mistletoe() {
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("path", { d: "M20 0V16", stroke: "#e5484d", strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("path", { d: "M20 14l-7 -4v8zM20 14l7 -4v8z", fill: "#e5484d", stroke: OL, strokeWidth: "1.2", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("circle", { cx: "20", cy: "14", r: "2.2", fill: "#c62d3a", stroke: OL, strokeWidth: "1" }), [-40, 0, 40].map((a) => ((0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: "29", rx: "4", ry: "10", transform: `rotate(${a} 20 18)`, fill: "#3cc06e", stroke: OL, strokeWidth: "1.3" }, a))), [[16, 30], [24, 30], [20, 34]].map(([x, y], i) => ((0, jsx_runtime_1.jsx)("circle", { cx: x, cy: y, r: "2.4", fill: "#fff", stroke: OL, strokeWidth: "1" }, i)))] }));
}
/** s: cascanueces, la figurita de soldado. */
function Nutcracker() {
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: "75", rx: "13", ry: "3", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("rect", { x: "9", y: "70", width: "22", height: "5", rx: "1.5", fill: "#7a5230", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: "13", y: "58", width: "6", height: "13", fill: "#f4f1ea", stroke: OL, strokeWidth: "1.3" }), (0, jsx_runtime_1.jsx)("rect", { x: "21", y: "58", width: "6", height: "13", fill: "#f4f1ea", stroke: OL, strokeWidth: "1.3" }), (0, jsx_runtime_1.jsx)("rect", { x: "6", y: "34", width: "5", height: "20", rx: "2", fill: "#c62d3a", stroke: OL, strokeWidth: "1.4" }), (0, jsx_runtime_1.jsx)("rect", { x: "29", y: "34", width: "5", height: "20", rx: "2", fill: "#c62d3a", stroke: OL, strokeWidth: "1.4" }), (0, jsx_runtime_1.jsx)("rect", { x: "11", y: "32", width: "18", height: "28", rx: "3", fill: "#c62d3a", stroke: OL, strokeWidth: "1.8" }), (0, jsx_runtime_1.jsx)("rect", { x: "11", y: "50", width: "18", height: "4", fill: "#ffd166", stroke: OL, strokeWidth: "1" }), (0, jsx_runtime_1.jsx)("circle", { cx: "20", cy: "40", r: "1.5", fill: "#ffd166" }), (0, jsx_runtime_1.jsx)("circle", { cx: "20", cy: "45", r: "1.5", fill: "#ffd166" }), (0, jsx_runtime_1.jsx)("circle", { cx: "20", cy: "26", r: "7", fill: "#f2c9a0", stroke: OL, strokeWidth: "1.6" }), (0, jsx_runtime_1.jsx)("circle", { cx: "17.5", cy: "25", r: "1.1", fill: OL }), (0, jsx_runtime_1.jsx)("circle", { cx: "22.5", cy: "25", r: "1.1", fill: OL }), (0, jsx_runtime_1.jsx)("path", { d: "M13 29q7 9 14 0q-2 8 -7 8t-7 -8z", fill: "#fff", stroke: OL, strokeWidth: "1.2", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("rect", { x: "12", y: "4", width: "16", height: "16", rx: "2", fill: "#c62d3a", stroke: OL, strokeWidth: "1.6" }), (0, jsx_runtime_1.jsx)("rect", { x: "12", y: "15", width: "16", height: "3.5", fill: "#ffd166", stroke: OL, strokeWidth: "1" }), (0, jsx_runtime_1.jsx)("path", { d: "M20 6l1.2 2.6 2.8.3-2.1 1.9.6 2.8-2.5-1.4-2.5 1.4.6-2.8-2.1-1.9 2.8-.3z", fill: "#ffd166" })] }));
}
/** p: palmera alta de hojas arqueadas. */
function Palm() {
    const R = RISE.p * T;
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("g", { transform: `translate(0 ${R - 14})`, children: (0, jsx_runtime_1.jsx)(Pot, {}) }), (0, jsx_runtime_1.jsx)("path", { d: `M20 ${R + 12}Q23 ${R - 14} 20 ${R - 30}`, fill: "none", stroke: "#7a5230", strokeWidth: "4", strokeLinecap: "round" }), [-62, -30, 0, 30, 62].map((a) => ((0, jsx_runtime_1.jsx)("path", { d: "M0 0Q14 -6 24 6Q12 0 0 0z", transform: `translate(20 ${R - 30}) rotate(${a - 90}) scale(1.6)`, fill: "#2a8f55", stroke: OL, strokeWidth: "1.2" }, a)))] }));
}
/** b: bambú en maceta, cañas verdes con nudos. */
function Bamboo() {
    const R = RISE.b * T;
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("g", { transform: `translate(0 ${R - 14})`, children: (0, jsx_runtime_1.jsx)(Pot, {}) }), [13, 20, 27].map((x, i) => ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: x - 2, y: R - 30 + i * 4, width: "4", height: 36 - i * 4, rx: "2", fill: "#6fbf5c", stroke: OL, strokeWidth: "1.3" }), (0, jsx_runtime_1.jsx)("path", { d: `M${x - 2} ${R - 18 + i * 4}h4M${x - 2} ${R - 6}h4`, stroke: OL, strokeWidth: "1" }), (0, jsx_runtime_1.jsx)("path", { d: `M${x} ${R - 24 + i * 4}l7 -4`, stroke: "#2a8f55", strokeWidth: "2.5", strokeLinecap: "round" })] }, x)))] }));
}
/** u: suculenta pequeña. */
function Succulent() {
    const R = RISE.u * T;
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("g", { transform: `translate(0 ${R - 16})`, children: (0, jsx_runtime_1.jsx)(Pot, { y: 28 }) }), [-50, -25, 0, 25, 50].map((a) => ((0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 6, rx: "3.4", ry: "9", transform: `rotate(${a} 20 ${R + 14})`, fill: "#58b88a", stroke: OL, strokeWidth: "1.3" }, a)))] }));
}
/** m: mesa redonda de reunión. */
function RoundTable({ n }) {
    const w = n * T;
    const R = RISE.m * T;
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: w / 2, cy: R + 33, rx: w / 2 - 3, ry: "5", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("rect", { x: w / 2 - 3, y: R + 18, width: "6", height: "15", fill: "#5b3b25", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("ellipse", { cx: w / 2, cy: R + 20, rx: w / 2 - 2, ry: "13", fill: "#6b4527", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("ellipse", { cx: w / 2, cy: R + 16, rx: w / 2 - 2, ry: "13", fill: "#a97449", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("path", { d: `M${w / 2 - 14} ${R + 6}Q${w / 2} ${R + 1} ${w / 2 + 14} ${R + 6}`, fill: "none", stroke: "#fff", strokeOpacity: ".3", strokeWidth: "1.6", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("ellipse", { cx: w / 2, cy: R + 14, rx: w / 2 - 8, ry: "8", fill: "#fff", opacity: ".12" })] }));
}
/** n: mesita auxiliar con un libro. */
function SideTable() {
    const R = RISE.n * T;
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 35, rx: "12", ry: "3.5", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("rect", { x: "9", y: R + 14, width: "3", height: "21", fill: "#5b3b25" }), (0, jsx_runtime_1.jsx)("rect", { x: "28", y: R + 14, width: "3", height: "21", fill: "#5b3b25" }), (0, jsx_runtime_1.jsx)("rect", { x: "5", y: R + 8, width: "30", height: "9", rx: "3", fill: "#c9a679", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "6", y: R + 13, width: "28", height: "3", rx: "1.5", fill: SH }), (0, jsx_runtime_1.jsx)("rect", { x: "7", y: R + 9.5, width: "18", height: "1.6", rx: ".8", fill: "#fff", opacity: ".4" }), (0, jsx_runtime_1.jsx)("rect", { x: "12", y: R + 3, width: "14", height: "5", rx: "1", fill: "var(--accent)", stroke: OL, strokeWidth: "1.3" })] }));
}
/** l: lámpara de mesa pequeña. */
function DeskLamp({ lit }) {
    const R = RISE.l * T;
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 35, rx: "9", ry: "3", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 33, rx: "7", ry: "2.6", fill: "#2a2f4a", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: "19", y: R + 8, width: "2.5", height: "25", fill: "#8a92aa", stroke: OL, strokeWidth: "1" }), (0, jsx_runtime_1.jsx)("path", { d: `M10 ${R + 8}L30 ${R + 8}L26 ${R - 8}L14 ${R - 8}z`, fill: lit ? '#ffd166' : '#6b7088', stroke: OL, strokeWidth: "2", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("path", { d: `M24 ${R + 8}L26 ${R - 8}L28 ${R + 8}z`, fill: SH }), lit && (0, jsx_runtime_1.jsx)("circle", { cx: "20", cy: R, r: "20", fill: "#ffd166", opacity: ".25" })] }));
}
/** i: impresora de oficina con una hoja asomando. */
function Printer() {
    const R = RISE.i * T;
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 36, rx: "16", ry: "3.5", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("rect", { x: "9", y: R - 2, width: "22", height: "9", fill: "#fff", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("path", { d: `M13 ${R + 2}h14M13 ${R + 5}h9`, stroke: "#9aa3c4", strokeWidth: "1" }), (0, jsx_runtime_1.jsx)("rect", { x: "4", y: R + 8, width: "32", height: "22", rx: "4", fill: "#dfe4f2", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "8", y: R + 20, width: "24", height: "6", rx: "2", fill: "#8a93b4", stroke: OL, strokeWidth: "1.3" }), (0, jsx_runtime_1.jsx)("circle", { cx: "30", cy: R + 13, r: "1.8", fill: "#43e0a0" }), (0, jsx_runtime_1.jsx)("rect", { x: "7", y: R + 12, width: "10", height: "3", rx: "1", fill: "#2a2f4a" })] }));
}
/** y: teclado suelto. */
function Keyboard() {
    const R = RISE.y * T;
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: "4", y: R + 18, width: "32", height: "14", rx: "3", fill: "#2a2f4a", stroke: OL, strokeWidth: "2" }), [0, 1, 2].map((r) => ((0, jsx_runtime_1.jsx)("path", { d: `M${8 + r} ${R + 22 + r * 3.2}h${24 - r * 2}`, stroke: "#cfd5ea", strokeWidth: "1.7", strokeDasharray: "2.5 1.5" }, r)))] }));
}
/** q: cama de mascota (no bloquea el paso: la mascota se sube y duerme encima). */
function PetBed() {
    const R = RISE.q * T;
    return ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 33, rx: "17", ry: "4", fill: "rgba(0,0,0,.22)" }), (0, jsx_runtime_1.jsx)("path", { d: `M3 ${R + 24}Q3 ${R + 14} 20 ${R + 14}T37 ${R + 24}Q37 ${R + 34} 20 ${R + 34}T3 ${R + 24}Z`, fill: "#c98a5b", stroke: OL, strokeWidth: "2", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 24, rx: "12", ry: "6.5", fill: "#f3d9b8", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 23, rx: "6", ry: "2.8", fill: "var(--accent)", opacity: ".55" })] }));
}
/** o: alfombrilla con ratón. */
function Mousepad() {
    const R = RISE.o * T;
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: "5", y: R + 12, width: "30", height: "22", rx: "5", fill: "#3b3a7a", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "7", y: R + 14, width: "26", height: "3", rx: "1.5", fill: "var(--accent)", opacity: ".7" }), (0, jsx_runtime_1.jsx)("ellipse", { cx: "22", cy: R + 25, rx: "4", ry: "5.5", fill: "#f4f6fc", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("path", { d: `M22 ${R + 20}v4`, stroke: OL, strokeWidth: "1" })] }));
}
/** Teclado y alfombrilla sueltos sobre cada celda del escritorio. */
function DeskAcc({ p }) {
    const R = (RISE[p.ch] ?? 0.85) * T;
    return ((0, jsx_runtime_1.jsx)(jsx_runtime_1.Fragment, { children: p.acc.map((a, i) => {
            const cx = i * T + T / 2;
            return ((0, jsx_runtime_1.jsxs)("g", { children: [a & 8 ? ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("path", { d: `M${cx + 9} ${R + 4}h10l-1.5 7h-7z`, fill: "#c8744a", stroke: OL, strokeWidth: "1.2", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("path", { d: `M${cx + 16} ${R + 4}h3l-1.5 7h-2z`, fill: SH }), (0, jsx_runtime_1.jsx)("path", { d: `M${cx + 10} ${R + 5.2}h3`, stroke: "#fff", strokeOpacity: ".4", strokeWidth: "1", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("path", { d: `M${cx + 14} ${R + 4}q-6 -4 -3 -9M${cx + 14} ${R + 4}q1 -7 4 -8M${cx + 14} ${R + 4}q6 -3 6 -8`, fill: "none", stroke: "#2f9e5c", strokeWidth: "2.4", strokeLinecap: "round" })] })) : null, a & 2 ? ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: cx + 6, y: R + 11, width: "14", height: "11", rx: "3", fill: "#3b3a7a", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("ellipse", { cx: cx + 13, cy: R + 16, rx: "2.3", ry: "3.2", fill: "#f4f6fc", stroke: OL, strokeWidth: "1.2" }), (0, jsx_runtime_1.jsx)("rect", { x: cx + 6, y: R + 11, width: "14", height: "2.5", rx: "1.2", fill: HI })] })) : null, a & 1 ? ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: cx - 17, y: R + 13, width: "22", height: "8", rx: "2", fill: "#e8ecf8", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("path", { d: `M${cx - 14} ${R + 16}h16M${cx - 14} ${R + 19}h16`, stroke: "#8a93b4", strokeWidth: "1.4", strokeDasharray: "2 1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: cx - 17, y: R + 13, width: "22", height: "1.6", rx: ".8", fill: "#fff", opacity: ".7" })] })) : null] }, i));
        }) }));
}
/** Mueble visto de espaldas: se ve el reverso de los monitores y los paneles lisos, sin pantallas ni teclados. */
function BackArt({ p }) {
    const w = p.n * T;
    const R = (RISE[p.ch] ?? 0.85) * T;
    if (p.ch === 'V')
        return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 36, rx: "13", ry: "3.8", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("ellipse", { cx: "20", cy: R + 33, rx: "11", ry: "3", fill: "#2a2f4a", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: "18", y: "30", width: "4", height: R + 4, fill: "#8a92aa", stroke: OL, strokeWidth: "1" }), (0, jsx_runtime_1.jsx)("rect", { x: "2", y: "2", width: "36", height: "30", rx: "3", fill: "#232844", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "14", y: "11", width: "12", height: "9", rx: "2", fill: "#2f3556", stroke: OL, strokeWidth: "1.2" }), (0, jsx_runtime_1.jsx)("path", { d: "M5 6h30", stroke: "#fff", strokeOpacity: ".12", strokeWidth: "2", strokeLinecap: "round" })] }));
    if (p.ch === 'S') {
        const dark = mix(42, '#120c20');
        const main = mix(68, '#1b1530');
        return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: "2", y: R + 32, width: w - 4, height: "8", rx: "4", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("rect", { x: "2", y: "3", width: w - 4, height: R + 32, rx: "11", style: { fill: main }, stroke: OL, strokeWidth: "2" }), Array.from({ length: p.n }, (_, i) => ((0, jsx_runtime_1.jsx)("rect", { x: 9 + i * ((w - 18) / p.n), y: "9", width: (w - 18) / p.n - 3, height: R + 18, rx: "8", style: { fill: dark }, opacity: ".55" }, i))), (0, jsx_runtime_1.jsx)("rect", { x: "8", y: "6", width: w - 16, height: "3", rx: "1.5", fill: "#fff", opacity: ".18" })] }));
    }
    if (p.ch === 'B')
        return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: "4", y: R + 33, width: w - 6, height: "7", rx: "3.5", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("rect", { x: "2", y: "3", width: w - 4, height: R + 31, rx: "3", fill: "#6b4527", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "6", y: "7", width: w - 12, height: R + 23, fill: "#7c5230", stroke: OL, strokeWidth: "1" }), (0, jsx_runtime_1.jsx)("path", { d: `M6 ${R / 2 + 6}h${w - 12}M${w / 2} 7v${R + 23}`, stroke: OL, strokeOpacity: ".5", strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: "2", y: "3", width: w - 4, height: "3", rx: "1.5", fill: "#fff", opacity: ".18" })] }));
    if (p.ch === 'K')
        return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: "3", y: R + 34, width: w - 4, height: "6", rx: "3", fill: "#000", opacity: ".3" }), (0, jsx_runtime_1.jsx)("rect", { x: "1", y: R + 12, width: w - 2, height: "24", rx: "3", fill: "#3c4560", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "0", y: R + 4, width: w, height: "11", rx: "3", fill: "#d7dcec", stroke: OL, strokeWidth: "2" })] }));
    // escritorios: tablero y trasera lisa; los monitores se ven por detrás
    const gaming = p.ch === 'W';
    const top = gaming ? '#2b2e4a' : p.ch === 'U' ? '#c9a679' : '#8b5e3c';
    const front = gaming ? '#191b30' : p.ch === 'U' ? '#8a6a48' : '#5b3b25';
    const mons = p.ch === 'D' ? p.mons : Array.from({ length: p.n }, () => (p.ch === 'U' ? 3 : p.ch === 'T' && p.floor !== 'w' ? 2 : p.ch === 'T' ? 0 : 1));
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)(DeskBase, { w: w, R: R, top: top, front: front, edge: gaming ? 'url(#plz-rgb)' : undefined }), Array.from({ length: p.n }, (_, i) => {
                const cx = i * T + T / 2;
                const m = gaming ? 1 : (mons[i] ?? 0);
                if (m === 0)
                    return null;
                if (m === 3)
                    return (0, jsx_runtime_1.jsx)("path", { d: `M${cx - 12} ${R + 8}l2 -13h20l2 13z`, fill: "#2b3150", stroke: OL, strokeWidth: "2", strokeLinejoin: "round" }, i);
                const mw = gaming ? w - 16 : m === 2 ? 38 : 28;
                const mx = gaming ? 8 : cx - mw / 2;
                return ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: cx - 3, y: R + 1, width: "6", height: "8", fill: "#2a2f4a", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: mx, y: R - 17, width: mw, height: "20", rx: "3", fill: "#232844", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: mx + mw / 2 - 4, y: R - 11, width: "8", height: "6", rx: "1.5", fill: "#2f3556" })] }, i));
            })] }));
}
/** Monitor de canto (pantalla hacia la izquierda): panel fino con la cara a la izquierda, carcasa trasera y pie. `a` lo inclina para formar la «V» de las pantallas dobles. */
function SideMon({ x, y, len, a = 0, on, grad }) {
    const cy = y + len / 2;
    return ((0, jsx_runtime_1.jsxs)("g", { transform: a ? `rotate(${a} ${x + 4} ${cy})` : undefined, children: [(0, jsx_runtime_1.jsx)("rect", { x: x + 6, y: cy - 4.5, width: "11", height: "9", rx: "2.5", fill: "#2a2f4a", stroke: OL, strokeWidth: "1.3" }), (0, jsx_runtime_1.jsx)("rect", { x: x + 6, y: cy - 4.5, width: "11", height: "2", rx: "1", fill: HI }), (0, jsx_runtime_1.jsx)("rect", { x: x, y: y, width: "8", height: len, rx: "2.2", fill: "#10121f", stroke: OL, strokeWidth: "1.8" }), (0, jsx_runtime_1.jsx)("rect", { x: x + 0.9, y: y + 1.8, width: "3.6", height: len - 3.6, rx: "1", fill: on ? grad : '#1a1d33' }), (0, jsx_runtime_1.jsx)("rect", { x: x + 5.6, y: y + 2, width: "1", height: len - 4, rx: ".5", fill: "#fff", opacity: ".18" })] }));
}
/** Teclado de canto sobre la mesa: las filas de teclas corren a lo largo del escritorio. */
function SideKeys({ x, y, len, rgb }) {
    return ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: x, y: y, width: "12", height: len, rx: "2.5", fill: rgb ? '#0f1120' : '#2a2f4a', stroke: OL, strokeWidth: "1.6" }), [0, 1, 2].map((c) => ((0, jsx_runtime_1.jsx)("path", { d: `M${x + 3 + c * 3} ${y + 3}V${y + len - 3}`, stroke: rgb ? 'url(#plz-rgb)' : '#cfd5ea', strokeWidth: "1.8", strokeDasharray: "2.4 1.4" }, c)))] }));
}
function SideMouse({ x, y, rgb }) {
    return ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: x, cy: y, rx: "3.4", ry: "4.4", fill: rgb ? '#0f1120' : '#f4f6fc', stroke: OL, strokeWidth: "1.4" }), (0, jsx_runtime_1.jsx)("path", { d: `M${x - 2.6} ${y}h5.2`, stroke: rgb ? '#a06cf0' : OL, strokeWidth: "1" })] }));
}
/** Portátil de canto: base con teclas a lo largo y la tapa en pie al fondo, con su pantalla mirando a la izquierda. */
function SideLaptop({ y0, on, grad }) {
    return ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: "8", y: y0 + 5, width: "19", height: "27", rx: "3", fill: "#cfd5ea", stroke: OL, strokeWidth: "1.6" }), (0, jsx_runtime_1.jsx)("rect", { x: "9", y: y0 + 6, width: "2.4", height: "25", rx: "1.2", fill: "#fff", opacity: ".7" }), [0, 1, 2].map((c) => ((0, jsx_runtime_1.jsx)("path", { d: `M${15 + c * 3.2} ${y0 + 8}V${y0 + 29}`, stroke: "#8a93b4", strokeWidth: "1.5", strokeDasharray: "2 1.4" }, c))), (0, jsx_runtime_1.jsx)("rect", { x: "11", y: y0 + 12, width: "3", height: "10", rx: "1", fill: "#aab2cf" }), (0, jsx_runtime_1.jsx)(SideMon, { x: 26, y: y0 + 5, len: 27, on: on, grad: grad })] }));
}
/** Escritorio girado 90° visto de lado: tablero alargado y, sobre él, cada equipo con su propio perfil
 *  (pantallas dobles en «V», pantalla única, portátil, panorámico curvo con torre, teclado y ratón).
 *  Se dibuja con el frente a la izquierda (giro 1); el giro 3 lo espeja. La huella ocupa la columna 0..T. */
function SideDesk({ p }) {
    const w = p.n * T;
    const gaming = p.ch === 'W';
    const light = p.ch === 'U' || (p.ch === 'T' && p.floor !== 'w');
    const bare = p.ch === 'D';
    const top = gaming ? '#2b2e4a' : bare ? '#a97c50' : light ? '#c9a679' : '#8b5e3c';
    const side = gaming ? '#191b30' : bare ? '#6a4630' : light ? '#8a6a48' : '#5b3b25';
    const g0 = 'url(#plz-scr0)';
    const g1 = p.scr === 'm' || p.scr === 'g' ? 'url(#plz-scr1)' : 'url(#plz-scr0)';
    const tower = gaming && p.n >= 2;
    const mlen = w - 10 - (tower ? 30 : 0);
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: "1", y: "5", width: "38", height: w - 2, rx: "5", fill: "#000", opacity: ".28" }), (0, jsx_runtime_1.jsx)("rect", { x: "2", y: "2", width: "36", height: w - 4, rx: "5", fill: top, stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "2", y: w - 9, width: "36", height: "7", rx: "3", fill: side, stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: "3", y: "4", width: "3", height: w - 14, rx: "1.5", fill: "#fff", opacity: ".2" }), gaming && (0, jsx_runtime_1.jsx)("path", { d: `M3.5 5v${w - 14}`, stroke: "url(#plz-rgb)", strokeWidth: "2.2", strokeLinecap: "round" }), gaming && ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: "22", y: 5 + mlen / 2 - 5, width: "12", height: "10", rx: "2.5", fill: "#14162b", stroke: OL, strokeWidth: "1.3" }), (0, jsx_runtime_1.jsx)("path", { d: `M${27} 5Q${33} ${5 + mlen / 2} 27 ${5 + mlen}`, fill: "none", stroke: OL, strokeWidth: "10", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("path", { d: `M${27} 5Q${33} ${5 + mlen / 2} 27 ${5 + mlen}`, fill: "none", stroke: "#10121f", strokeWidth: "7.4", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("path", { d: `M${25.6} 6.5Q${31.4} ${5 + mlen / 2} 25.6 ${5 + mlen - 1.5}`, fill: "none", stroke: p.on ? 'url(#plz-scr2)' : '#1a1d33', strokeWidth: "3.4", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("path", { d: `M${30} 7Q${35.6} ${5 + mlen / 2} 30 ${5 + mlen - 2}`, fill: "none", stroke: "#fff", strokeOpacity: ".16", strokeWidth: "1" })] })), tower && ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: "16", y: w - 34, width: "18", height: "26", rx: "3", fill: "#14162b", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "18", y: w - 32, width: "3", height: "22", rx: "1.5", fill: "url(#plz-rgb)", opacity: ".9" }), (0, jsx_runtime_1.jsx)("rect", { x: "24", y: w - 31, width: "7", height: "3", rx: "1", fill: "#2a2f4a" }), (0, jsx_runtime_1.jsx)("circle", { cx: "28", cy: w - 14, r: "2", fill: "#43e0a0" })] })), Array.from({ length: p.n }, (_, i) => {
                const y0 = i * T;
                const a = p.acc[i] ?? 0;
                const mon = bare ? (p.mons[i] ?? 0) : p.ch === 'T' && !light ? 2 : p.ch === 'T' ? 3 : p.ch === 'U' ? 3 : gaming ? -1 : 1;
                const lap = mon === 3;
                const kb = !lap && mon !== 0 && !(a & 1);
                return ((0, jsx_runtime_1.jsxs)("g", { children: [mon === 2 && ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)(SideMon, { x: 27, y: y0 + 1.5, len: 18, a: -6, on: p.on, grad: g0 }), (0, jsx_runtime_1.jsx)(SideMon, { x: 27, y: y0 + 20.5, len: 18, a: 6, on: p.on, grad: g1 })] })), mon === 1 && (0, jsx_runtime_1.jsx)(SideMon, { x: 27, y: y0 + 6, len: 28, on: p.on, grad: g1 }), lap && (0, jsx_runtime_1.jsx)(SideLaptop, { y0: y0, on: p.on, grad: "url(#plz-scr2)" }), kb && (0, jsx_runtime_1.jsx)(SideKeys, { x: 9, y: y0 + 5, len: 24 }), gaming && i === 0 && (0, jsx_runtime_1.jsx)(SideKeys, { x: 7, y: 6, len: 24, rgb: true }), (kb || (gaming && i === 0)) && !(a & 2) ? (0, jsx_runtime_1.jsx)(SideMouse, { x: gaming ? 13 : 15, y: y0 + (gaming ? 34 : 36), rgb: gaming }) : null, a & 1 ? ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: "10", y: y0 + 6, width: "10", height: "22", rx: "2", fill: "#e8ecf8", stroke: OL, strokeWidth: "1.3" }), (0, jsx_runtime_1.jsx)("path", { d: `M13 ${y0 + 9}v16M16 ${y0 + 9}v16`, stroke: "#8a93b4", strokeWidth: "1.2", strokeDasharray: "2 1.5" })] })) : null, a & 2 ? ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: "9", y: y0 + 28, width: "11", height: "9", rx: "3", fill: "#3b3a7a", stroke: OL, strokeWidth: "1.3" }), (0, jsx_runtime_1.jsx)("ellipse", { cx: "14.5", cy: y0 + 32.5, rx: "3", ry: "2.2", fill: "#f4f6fc", stroke: OL, strokeWidth: "1" })] })) : null, a & 8 ? ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("circle", { cx: "21", cy: y0 + 30, r: "5.5", fill: "#2f9e5c", stroke: OL, strokeWidth: "1.2" }), (0, jsx_runtime_1.jsx)("circle", { cx: "21", cy: y0 + 30, r: "2.8", fill: "#c8744a", stroke: OL, strokeWidth: "1" })] })) : null] }, i));
            })] }));
}
/** V: pantalla de pie de canto: pie ovalado, mástil y panel fino con la cara a la izquierda. */
function SideScreen({ on, scr }) {
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "22", cy: "20", rx: "10", ry: "15", fill: "#000", opacity: ".28" }), (0, jsx_runtime_1.jsx)("ellipse", { cx: "21", cy: "20", rx: "9", ry: "14", fill: "#2a2f4a", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: "16", y: "17", width: "10", height: "6", rx: "2", fill: "#8a92aa", stroke: OL, strokeWidth: "1" }), (0, jsx_runtime_1.jsx)("rect", { x: "9", y: "2", width: "9", height: "36", rx: "2.5", fill: "#1a1d33", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: "10.2", y: "4", width: "3.8", height: "32", rx: "1", fill: on ? (scr ? 'url(#plz-scr1)' : 'url(#plz-scr1)') : '#0b0d18' }), (0, jsx_runtime_1.jsx)("rect", { x: "15.4", y: "4", width: "1", height: "32", fill: "#fff", opacity: ".18" })] }));
}
function Art({ p }) {
    if (p.back)
        return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)(BackArt, { p: p }), p.acc.some((a) => a & 8) && (0, jsx_runtime_1.jsx)(DeskAcc, { p: { ...p, acc: p.acc.map((a) => a & 8) } })] }));
    if (p.ch !== 'I' && p.acc.some((a) => a > 0)) {
        return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)(ArtBase, { p: p }), (0, jsx_runtime_1.jsx)(DeskAcc, { p: p })] }));
    }
    return (0, jsx_runtime_1.jsx)(ArtBase, { p: p });
}
function ArtBase({ p }) {
    switch (p.ch) {
        case 'T':
            return (0, jsx_runtime_1.jsx)(Desk, { n: p.n, office: p.floor !== 'w', scr: p.scr, on: p.on });
        case 'U':
            return (0, jsx_runtime_1.jsx)(LaptopDesk, { n: p.n, scr: p.scr, on: p.on });
        case 'W':
            return (0, jsx_runtime_1.jsx)(GamingDesk, { n: p.n, scr: p.scr, on: p.on });
        case 'V':
            return (0, jsx_runtime_1.jsx)(Screen, { scr: p.scr, on: p.on });
        case 'D':
            return (0, jsx_runtime_1.jsx)(BareDesk, { n: p.n, scr: p.scr, on: p.on, mons: p.mons });
        case 'I':
            return (0, jsx_runtime_1.jsx)(VDesk, { v: p.v, mon: p.mons[0] ?? 0, acc: p.acc[0] ?? 0, on: p.on });
        case 'a':
            return (0, jsx_runtime_1.jsx)(XmasTree, {});
        case 'c':
            return (0, jsx_runtime_1.jsx)(CandyCanes, {});
        case 'e':
            return (0, jsx_runtime_1.jsx)(Snowman, {});
        case 'g':
            return (0, jsx_runtime_1.jsx)(Gifts, {});
        case 'h':
            return (0, jsx_runtime_1.jsx)(Mistletoe, {});
        case 's':
            return (0, jsx_runtime_1.jsx)(Nutcracker, {});
        case 'p':
            return (0, jsx_runtime_1.jsx)(Palm, {});
        case 'b':
            return (0, jsx_runtime_1.jsx)(Bamboo, {});
        case 'u':
            return (0, jsx_runtime_1.jsx)(Succulent, {});
        case 'm':
            return (0, jsx_runtime_1.jsx)(RoundTable, { n: p.n });
        case 'n':
            return (0, jsx_runtime_1.jsx)(SideTable, {});
        case 'l':
            return (0, jsx_runtime_1.jsx)(DeskLamp, { lit: p.lit });
        case 'i':
            return (0, jsx_runtime_1.jsx)(Printer, {});
        case 'y':
            return (0, jsx_runtime_1.jsx)(Keyboard, {});
        case 'o':
            return (0, jsx_runtime_1.jsx)(Mousepad, {});
        case 'q':
            // ocupada: la mascota dibuja su propia cama debajo, así no se ven dos
            return p.on ? null : (0, jsx_runtime_1.jsx)(PetBed, {});
        case 'P':
            return (0, jsx_runtime_1.jsx)(Monstera, {});
        case 'F':
            return (0, jsx_runtime_1.jsx)(Fern, {});
        case 'Y':
            return (0, jsx_runtime_1.jsx)(Cactus, {});
        case 'A':
            return (0, jsx_runtime_1.jsx)(Ficus, {});
        case 'Z':
            return (0, jsx_runtime_1.jsx)(Flowers, {});
        case 'S':
            return (0, jsx_runtime_1.jsx)(Sofa, { n: p.n });
        case 'B':
            return (0, jsx_runtime_1.jsx)(Shelf, { n: p.n });
        case 'M':
            return (0, jsx_runtime_1.jsx)(Table, { n: p.n });
        case 'K':
            return (0, jsx_runtime_1.jsx)(Counter, { n: p.n });
        case 'L':
            return (0, jsx_runtime_1.jsx)(Lamp, { lit: p.lit });
        case 'X':
            return (0, jsx_runtime_1.jsx)(Floodlamp, { lit: p.lit });
        default:
            return ((0, jsx_runtime_1.jsx)(jsx_runtime_1.Fragment, { children: Array.from({ length: p.n }, (_, i) => ((0, jsx_runtime_1.jsx)("g", { transform: `translate(${i * T} 0)`, children: p.ch === 'H' ? (0, jsx_runtime_1.jsx)(GamerChair, { face: p.face }) : p.ch === 'J' ? (0, jsx_runtime_1.jsx)(Stool, {}) : (0, jsx_runtime_1.jsx)(Chair, { face: p.face }) }, i))) }));
    }
}
/** Piezas con dibujo propio al girarlas 90° (el resto se tumba rotando el dibujo de frente). */
const SIDE_ART = 'SBK';
/** Dibujo de la pieza ya orientada (el mismo que la escena y las vistas previas de la paleta). */
function SpriteSvg({ p, fit = 'none' }) {
    const rise = RISE[p.ch];
    const w = p.n * T;
    const h = T + rise * T;
    if (p.rot && SIDE_ART.includes(p.ch)) {
        // vista lateral: la caja mide 1 celda de ancho y n + altura de alto (la tapa queda alzada sobre la huella)
        const Side = p.ch === 'S' ? SofaSide : p.ch === 'K' ? CounterSide : ShelfSide;
        return ((0, jsx_runtime_1.jsx)("svg", { viewBox: `0 0 ${T} ${w + rise * T}`, width: "100%", height: "100%", preserveAspectRatio: fit, "aria-hidden": "true", style: { overflow: 'visible' }, children: (0, jsx_runtime_1.jsx)(Side, { n: p.n, mirror: p.rot === 3 }) }));
    }
    if (p.rot) {
        return ((0, jsx_runtime_1.jsx)("svg", { viewBox: `0 0 ${h} ${w}`, width: "100%", height: "100%", preserveAspectRatio: fit, "aria-hidden": "true", children: 'TUWDV'.includes(p.ch) ? ((0, jsx_runtime_1.jsx)("g", { transform: p.rot === 3 ? `translate(${h} 0) scale(-1 1)` : undefined, children: (0, jsx_runtime_1.jsx)(SideDesk, { p: p }) })) : ((0, jsx_runtime_1.jsx)("g", { transform: `translate(${h / 2} ${w / 2}) rotate(${p.rot === 1 ? 90 : -90}) translate(${-w / 2} ${-h / 2})`, children: (0, jsx_runtime_1.jsx)(Art, { p: p }) })) }));
    }
    return ((0, jsx_runtime_1.jsx)("svg", { viewBox: `0 0 ${w} ${h}`, width: "100%", height: "100%", preserveAspectRatio: fit, "aria-hidden": "true", style: p.flip ? { transform: 'scaleX(-1)' } : undefined, children: (0, jsx_runtime_1.jsx)(Art, { p: p }) }));
}
/** Variantes de dirección de cada pieza: código que se guarda en la capa `rot` y nombre. El dibujo de cada una es fijo. */
const FACES = [{ code: 'd', label: 'Frente' }, { code: 'l', label: 'Izquierda' }, { code: 'u', label: 'Espalda' }, { code: 'r', label: 'Derecha' }];
const SIDES = [{ code: '.', label: 'Frente' }, { code: '1', label: 'Izquierda' }, { code: '2', label: 'Espalda' }, { code: '3', label: 'Derecha' }];
function plazaVariants(ch) {
    if ('CH'.includes(ch))
        return FACES;
    if ('SBK'.includes(ch))
        return SIDES;
    if ('Mm'.includes(ch))
        return [{ code: '.', label: 'Horizontal' }, { code: '1', label: 'Vertical' }];
    if ('TUW'.includes(ch))
        return [{ code: (0, plazaMap_1.deskSet)(ch, { d: 0, a: 0, r: 0, mon: 0 }), label: 'Frente' }, { code: (0, plazaMap_1.deskSet)(ch, { d: 0, a: 0, r: 1, mon: 0 }), label: 'Izquierda' }, { code: (0, plazaMap_1.deskSet)(ch, { d: 0, a: 4, r: 0, mon: 0 }), label: 'Espalda' }, { code: (0, plazaMap_1.deskSet)(ch, { d: 0, a: 0, r: 3, mon: 0 }), label: 'Derecha' }];
    if (ch === 'V')
        return [{ code: '.', label: 'Frente' }, { code: (0, plazaMap_1.deskSet)(ch, { d: 0, a: 0, r: 1, mon: 0 }), label: 'Izquierda' }, { code: (0, plazaMap_1.deskSet)(ch, { d: 0, a: 0, r: 3, mon: 0 }), label: 'Derecha' }];
    if (ch === 'O')
        return [{ code: '.', label: 'Abierta' }, { code: 'c', label: 'Cerrada' }];
    return [];
}
const PREVIEW_EMPTY = ['...', '...', '...'];
/** Miniatura de una pieza con el giro `code`: usa el mismo dibujo que la escena. */
function PiecePreview({ ch, code }) {
    const p = (0, react_1.useMemo)(() => {
        const obj = PREVIEW_EMPTY.map((r, y) => (y === 1 ? r.slice(0, 1) + ch + r.slice(2) : r));
        const rot = PREVIEW_EMPTY.map((r, y) => (y === 1 ? r.slice(0, 1) + code + r.slice(2) : r));
        const l = { obj, floor: PREVIEW_EMPTY, rot };
        return props(l, NONE, NONE)[0];
    }, [ch, code]);
    if (!p)
        return null;
    const rise = RISE[p.ch];
    const ratio = p.rot && SIDE_ART.includes(p.ch) ? 1 / (1 + rise) : p.rot ? 1 + rise : 1 / (1 + rise);
    return ((0, jsx_runtime_1.jsx)("span", { className: "piece-prev", style: { aspectRatio: String(ratio) }, children: (0, jsx_runtime_1.jsx)(SpriteSvg, { p: p, fit: "xMidYMid meet" }) }));
}
function Sprite({ p }) {
    const rise = RISE[p.ch];
    const w = p.n * T;
    const h = T + rise * T;
    if (p.rot && SIDE_ART.includes(p.ch)) {
        return ((0, jsx_runtime_1.jsx)("div", { className: "plaza-prop", style: { left: `${(p.x / plazaMap_1.PLAZA_COLS) * 100}%`, top: `${((p.y - rise) / plazaMap_1.PLAZA_ROWS) * 100}%`, width: `${(1 / plazaMap_1.PLAZA_COLS) * 100}%`, height: `${((p.n + rise) / plazaMap_1.PLAZA_ROWS) * 100}%`, zIndex: (p.y + p.n) * 10 }, children: (0, jsx_runtime_1.jsx)(SpriteSvg, { p: p }) }));
    }
    if (p.rot) {
        // tumbada 90° (hacia la derecha o la izquierda): ocupa 1 celda de ancho más lo que sobresale, y n celdas de alto
        // la huella en el suelo es la franja inferior del dibujo: al tumbar a la derecha queda a la izquierda de la caja y lo alto sobresale a la derecha (y al revés a la izquierda)
        const gx = p.rot === 1 ? 0 : rise;
        return ((0, jsx_runtime_1.jsx)("div", { className: "plaza-prop", style: { left: `${((p.x - gx) / plazaMap_1.PLAZA_COLS) * 100}%`, top: `${(p.y / plazaMap_1.PLAZA_ROWS) * 100}%`, width: `${((1 + rise) / plazaMap_1.PLAZA_COLS) * 100}%`, height: `${(p.n / plazaMap_1.PLAZA_ROWS) * 100}%`, zIndex: (p.y + p.n) * 10 }, children: (0, jsx_runtime_1.jsx)("svg", { viewBox: `0 0 ${h} ${w}`, width: "100%", height: "100%", preserveAspectRatio: "none", "aria-hidden": "true", children: 'TUWV'.includes(p.ch) && p.ch !== 'V' ? ((0, jsx_runtime_1.jsx)("g", { transform: p.rot === 3 ? `translate(${h} 0) scale(-1 1)` : undefined, children: p.ch === 'V' ? (0, jsx_runtime_1.jsx)(SideScreen, { on: p.on, scr: p.scr }) : (0, jsx_runtime_1.jsx)(SideDesk, { p: p }) })) : ((0, jsx_runtime_1.jsx)("g", { transform: `translate(${h / 2} ${w / 2}) rotate(${p.rot === 1 ? 90 : -90}) translate(${-w / 2} ${-h / 2})`, children: (0, jsx_runtime_1.jsx)(Art, { p: p }) })) }) }));
    }
    return ((0, jsx_runtime_1.jsx)("div", { className: "plaza-prop", 
        // las sillas se pisan: quien se sienta mirando al escritorio queda entre el escritorio y el respaldo (se ve su espalda tras la silla)
        style: { left: `${(p.x / plazaMap_1.PLAZA_COLS) * 100}%`, top: `${((p.y - rise) / plazaMap_1.PLAZA_ROWS) * 100}%`, width: `${(p.n / plazaMap_1.PLAZA_COLS) * 100}%`, height: `${((1 + rise) / plazaMap_1.PLAZA_ROWS) * 100}%`, zIndex: CHAIRS.includes(p.ch) ? p.y * 10 + 4 : (p.y + 1) * 10, transform: p.flip ? 'scaleX(-1)' : undefined, ...(p.flip ? { "--fx": -1 } : null) }, children: (0, jsx_runtime_1.jsx)("svg", { viewBox: `0 0 ${w} ${h}`, width: "100%", height: "100%", preserveAspectRatio: "none", "aria-hidden": "true", children: (0, jsx_runtime_1.jsx)(Art, { p: p }) }) }));
}
/** Puerta del tabique (celda con suelo): en paredes horizontales se ve de frente (hoja con cuarterones; abierta, jambas y la hoja girada); en verticales, de canto. Marca c = cerrada. */
function DoorTile({ l, x, y }) {
    const px = x * T;
    const py = y * T;
    const shut = l.rot?.[y]?.[x] === 'c';
    const isO = (dx, dy) => l.obj[y + dy]?.[x + dx] === 'O';
    const horiz = solid(l, x - 1, y) || solid(l, x + 1, y) || isO(-1, 0) || isO(1, 0);
    const wood = '#c9a06a';
    const dark = '#6b4527';
    if (horiz) {
        const left = isO(-1, 0);
        const right = isO(1, 0);
        const x0 = left ? px : px + 2;
        const x1 = right ? px + T : px + T - 2;
        const hx = left ? x0 + 5 : x1 - 6;
        return ((0, jsx_runtime_1.jsx)("g", { children: shut ? ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: px, y: py + 1, width: T, height: T - 2, fill: dark }), (0, jsx_runtime_1.jsx)("rect", { x: x0, y: py + 4, width: x1 - x0, height: T - 7, fill: wood, stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: x0 + 4, y: py + 8, width: x1 - x0 - 8, height: "9", rx: "1", fill: "#b48a55", stroke: dark }), (0, jsx_runtime_1.jsx)("rect", { x: x0 + 4, y: py + 21, width: x1 - x0 - 8, height: "9", rx: "1", fill: "#b48a55", stroke: dark }), (0, jsx_runtime_1.jsx)("rect", { x: x0 + 1, y: py + 5, width: "2", height: T - 9, fill: "#fff", opacity: ".22" }), (0, jsx_runtime_1.jsx)("rect", { x: x1 - 4, y: py + 5, width: "3", height: T - 9, fill: SH }), (0, jsx_runtime_1.jsx)("circle", { cx: hx, cy: py + 21, r: "2.2", fill: "#f0c860", stroke: OL, strokeWidth: "1" }), (0, jsx_runtime_1.jsx)("circle", { cx: hx - 0.6, cy: py + 20.4, r: ".8", fill: "#fff", opacity: ".8" }), (0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: T, height: "5", fill: dark, stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: T, height: "1.5", fill: "#fff", opacity: ".25" })] })) : ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: T, height: T, fill: "#000", opacity: ".12" }), (0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: "5", height: T, fill: dark }), (0, jsx_runtime_1.jsx)("rect", { x: px + T - 5, y: py, width: "5", height: T, fill: dark }), (0, jsx_runtime_1.jsx)("rect", { x: px + 5, y: py + 4, width: "6", height: T - 8, rx: "1", fill: wood, stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: px + 6, y: py + 5, width: "1.6", height: T - 10, fill: "#fff", opacity: ".25" }), (0, jsx_runtime_1.jsx)("rect", { x: px + 11, y: py + 6, width: "5", height: T - 12, fill: "#000", opacity: ".18" }), (0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: T, height: "5", fill: dark, stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: T, height: "1.5", fill: "#fff", opacity: ".25" })] })) }));
    }
    const top = !isO(0, -1);
    const bot = !isO(0, 1);
    return ((0, jsx_runtime_1.jsxs)("g", { children: [shut ? ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: px + 5, y: py, width: T - 10, height: T, fill: wood, stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: px + 9, y: py + (top ? 6 : 0), width: T - 18, height: T - (top ? 6 : 0) - (bot ? 6 : 0), rx: "1", fill: "#b48a55", stroke: dark }), (0, jsx_runtime_1.jsx)("rect", { x: px + 6, y: py, width: "2", height: T, fill: "#fff", opacity: ".22" }), (0, jsx_runtime_1.jsx)("rect", { x: px + T - 9, y: py, width: "3", height: T, fill: SH }), (0, jsx_runtime_1.jsx)("circle", { cx: px + T - 12, cy: top ? py + T - 5 : py + 5, r: "2.2", fill: "#f0c860", stroke: OL, strokeWidth: "1" })] })) : ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: px + 4, y: py, width: T - 8, height: T, fill: "#000", opacity: ".1" }), top && (0, jsx_runtime_1.jsx)("rect", { x: px + 5, y: py + 5, width: T - 10, height: "6", rx: "1", fill: wood, stroke: OL, strokeWidth: "1.5" }), top && (0, jsx_runtime_1.jsx)("rect", { x: px + 5, y: py + 11, width: T - 10, height: "3", fill: SH })] })), top && (0, jsx_runtime_1.jsx)("rect", { x: px + 3, y: py, width: T - 6, height: "5", rx: "1.5", fill: dark, stroke: OL, strokeWidth: "1.5" }), bot && (0, jsx_runtime_1.jsx)("rect", { x: px + 3, y: py + T - 5, width: T - 6, height: "5", rx: "1.5", fill: dark, stroke: OL, strokeWidth: "1.5" })] }));
}
/** Un tramo de suelo: cada tipo tiene su textura y la alfombra marca borde solo hacia fuera. La puerta del tabique es un umbral de madera. */
function FloorTile({ l, x, y }) {
    const f = l.floor[y]?.[x] ?? '.';
    const px = x * T;
    const py = y * T;
    const same = (dx, dy) => (l.floor[y + dy]?.[x + dx] ?? 'x') === f;
    const ao = solid(l, x, y - 1);
    const door = l.obj[y]?.[x] === 'O';
    let base;
    if (f === 'w')
        base = ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: T, height: T, fill: y % 2 ? '#7d7167' : '#766b61' }), (0, jsx_runtime_1.jsx)("path", { d: `M${px} ${py + T / 2}h${T}M${px + ((y * 17 + 9) % T)} ${py}v${T / 2}M${px + ((y * 11 + 25) % T)} ${py + T / 2}v${T / 2}`, stroke: "#000", strokeOpacity: ".22" })] }));
    else if (f === 't')
        base = ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: T, height: T, fill: (x + y) % 2 ? '#6f7886' : '#6a7380' }), (0, jsx_runtime_1.jsx)("rect", { x: px + 1, y: py + 1, width: T - 2, height: T - 2, fill: "none", stroke: "#fff", strokeOpacity: ".09" }), (0, jsx_runtime_1.jsx)("path", { d: `M${px + 5} ${py + 7}l8 -3`, stroke: "#fff", strokeOpacity: ".14", strokeWidth: "2", strokeLinecap: "round" })] }));
    else if (f === 'g')
        base = ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: T, height: T, fill: (x + y) % 2 ? '#6fbf7e' : '#68b877' }), [0, 1, 2, 3, 4].map((i) => ((0, jsx_runtime_1.jsx)("path", { d: `M${px + 4 + rnd(x * 7 + y * 3 + i) * 32} ${py + 8 + rnd(x + y * 5 + i * 2) * 26}l1.5 -5l1.5 5`, fill: "none", stroke: "#43b96a", strokeOpacity: ".6", strokeWidth: "1.5", strokeLinecap: "round" }, i)))] }));
    else if (f === 'r')
        base = ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: T, height: T, style: { fill: mix(40, '#2b2f3a') } }), (0, jsx_runtime_1.jsx)("rect", { x: px + 6, y: py + 6, width: T - 12, height: T - 12, rx: "4", fill: "none", stroke: "#fff", strokeOpacity: ".22", strokeDasharray: "4 4" }), !same(0, -1) && (0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: T, height: "3", fill: OL }), !same(0, 1) && (0, jsx_runtime_1.jsx)("rect", { x: px, y: py + T - 3, width: T, height: "3", fill: OL }), !same(-1, 0) && (0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: "3", height: T, fill: OL }), !same(1, 0) && (0, jsx_runtime_1.jsx)("rect", { x: px + T - 3, y: py, width: "3", height: T, fill: OL })] }));
    else
        base = (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: T, height: T, fill: (x + y) % 2 ? '#857f7a' : '#7f7a75' }), (0, jsx_runtime_1.jsx)("path", { d: `M${px} ${py + T - 0.5}h${T}M${px + T - 0.5} ${py}v${T}`, stroke: "#000", strokeOpacity: ".1" })] });
    return ((0, jsx_runtime_1.jsxs)("g", { children: [base, ao && (0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: T, height: "18", fill: "url(#plz-ao)" }), solid(l, x - 1, y) && (0, jsx_runtime_1.jsx)("path", { d: `M${px} ${py}h8v${T}h-8z`, fill: "#000", opacity: ".13" }), solid(l, x - 1, y) && (0, jsx_runtime_1.jsx)("path", { d: `M${px} ${py}h3v${T}h-3z`, fill: "#000", opacity: ".12" }), door && (0, jsx_runtime_1.jsx)(DoorTile, { l: l, x: x, y: y })] }));
}
/** Detalle de la cara frontal (la que se ve cuando hay suelo debajo) de cada tipo de pared. */
/** k: aplique de pared; encendido, un halo cálido. */
function Sconce({ px, py, lit }) {
    return ((0, jsx_runtime_1.jsxs)("g", { children: [lit && (0, jsx_runtime_1.jsx)("circle", { cx: px + T / 2, cy: py + 16, r: "17", fill: "#ffd166", opacity: ".3" }), (0, jsx_runtime_1.jsx)("rect", { x: px + 17, y: py + 5, width: "6", height: "16", rx: "2", fill: "#8a92aa", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("path", { d: `M${px + 12} ${py + 18}h16l-3 -10h-10z`, fill: lit ? '#ffd166' : '#6b7088', stroke: OL, strokeWidth: "1.8", strokeLinejoin: "round" })] }));
}
function WallFace({ l, x, y, lamps }) {
    const c = l.obj[y][x];
    const px = x * T;
    const py = y * T;
    const at = (dx, dy) => l.obj[y + dy]?.[x + dx] ?? '#';
    switch (c) {
        case 'k':
            return (0, jsx_runtime_1.jsx)(Sconce, { px: px, py: py, lit: lamps.has(`${x},${y}`) });
        case 'N': {
            // variante de la ventana (marca en la capa rot): noche de serie · a amanecer · b atardecer · d día · g persiana
            const w = l.rot?.[y]?.[x] ?? '.';
            const sky = w === 'a' ? 'dawn' : w === 'b' ? 'dusk' : w === 'd' || w === 'g' ? 'day' : 'night';
            return ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: px + 4, y: py + 6, width: T - 8, height: T - 20, rx: "3", fill: `url(#plz-${sky})`, stroke: OL, strokeWidth: "2" }), sky === 'night' && (x % 2 === 0 ? (0, jsx_runtime_1.jsx)("circle", { cx: px + 25, cy: py + 15, r: "4", fill: "#f4f1d0", opacity: ".9" }) : (0, jsx_runtime_1.jsx)("circle", { cx: px + 14, cy: py + 13, r: "1.2", fill: "#fff" })), sky === 'night' && (0, jsx_runtime_1.jsx)("circle", { cx: px + 28, cy: py + 24, r: "1", fill: "#fff" }), sky === 'day' && (0, jsx_runtime_1.jsx)("path", { d: `M${px + 9} ${py + 17}q2 -5 7 -3q3 -4 7 0q4 0 3 3z`, fill: "#fff", opacity: ".9" }), sky === 'dawn' && (0, jsx_runtime_1.jsx)("circle", { cx: px + 14, cy: py + 20, r: "5", fill: "#ffe9a8", opacity: ".9" }), sky === 'dusk' && (0, jsx_runtime_1.jsx)("circle", { cx: px + 26, cy: py + 20, r: "5", fill: "#ffd27a", opacity: ".95" }), (0, jsx_runtime_1.jsx)("rect", { x: px + 4, y: py + 6, width: T - 8, height: "3", fill: SH }), (0, jsx_runtime_1.jsx)("path", { d: `M${px + 8} ${py + T - 12}l7 -17h5l-7 17z`, fill: "#fff", opacity: ".28" }), w === 'g' && [0, 1, 2, 3, 4].map((i) => (0, jsx_runtime_1.jsx)("rect", { x: px + 5, y: py + 7 + i * 3.4, width: T - 10, height: "2.2", fill: "#e6eaf5", stroke: OL, strokeWidth: ".6" }, i)), w !== 'g' && (0, jsx_runtime_1.jsx)("path", { d: `M${px + T / 2} ${py + 7}v${T - 22}M${px + 5} ${py + 17}h${T - 10}`, stroke: "#e6eaf5", strokeWidth: "2" }), at(-1, 0) !== 'N' && (0, jsx_runtime_1.jsx)("path", { d: `M${px + 1} ${py + 4}h9q3 13 -1 24h-8z`, style: { fill: mix(75, '#2a1630') }, stroke: OL, strokeWidth: "1.5" }), at(1, 0) !== 'N' && (0, jsx_runtime_1.jsx)("path", { d: `M${px + T - 1} ${py + 4}h-9q-3 13 1 24h8z`, style: { fill: mix(75, '#2a1630') }, stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: px + 2, y: py + T - 14, width: T - 4, height: "4", rx: "2", fill: "#d6dbea", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: px + 4, y: py + T - 13.5, width: T - 12, height: "1.2", rx: ".6", fill: "#fff", opacity: ".7" }), (0, jsx_runtime_1.jsx)("rect", { x: px + 3, y: py + T - 10, width: T - 6, height: "2.5", rx: "1", fill: "#000", opacity: ".22" })] }));
        }
        case 'Q':
            return ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: px, y: py + 6, width: T, height: T - 16, fill: "#f4f6fc" }), (0, jsx_runtime_1.jsx)("rect", { x: px, y: py + 6, width: T, height: "2", fill: OL }), (0, jsx_runtime_1.jsx)("rect", { x: px, y: py + T - 12, width: T, height: "2", fill: OL }), at(-1, 0) !== 'Q' && (0, jsx_runtime_1.jsx)("rect", { x: px, y: py + 6, width: "2", height: T - 16, fill: OL }), at(1, 0) !== 'Q' && (0, jsx_runtime_1.jsx)("rect", { x: px + T - 2, y: py + 6, width: "2", height: T - 16, fill: OL }), (0, jsx_runtime_1.jsx)("path", { d: `M${px + 6} ${py + 15}h${10 + rnd(x) * 18}M${px + 6} ${py + 23}h${8 + rnd(x + 3) * 22}`, stroke: "#9aa3c4", strokeWidth: "2", strokeLinecap: "round" }), x % 3 === 0 && (0, jsx_runtime_1.jsx)("path", { d: `M${px + 22} ${py + 12}l5 8l5 -8`, fill: "none", stroke: "var(--accent)", strokeWidth: "2.5", strokeLinecap: "round", strokeLinejoin: "round" })] }));
        case 'R':
            return ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: px + 5, y: py + 5, width: T - 10, height: T - 17, rx: "2", fill: "#e0b85a", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: px + 8, y: py + 8, width: T - 16, height: T - 23, fill: "url(#plz-art)" }), (0, jsx_runtime_1.jsx)("rect", { x: px + 8, y: py + 8, width: T - 16, height: "2.5", fill: SH }), (0, jsx_runtime_1.jsx)("rect", { x: px + 6, y: py + 6, width: T - 12, height: "1.4", fill: "#fff", opacity: ".45" }), (0, jsx_runtime_1.jsx)("rect", { x: px + 6, y: py + T - 14, width: T - 12, height: "2", fill: SH }), (0, jsx_runtime_1.jsx)("path", { d: `M${px + 8} ${py + T - 15}l7 -9l5 5l5 -7l7 11z`, fill: "#2a6a52", opacity: ".9" }), (0, jsx_runtime_1.jsx)("circle", { cx: px + 27, cy: py + 13, r: "2.5", fill: "#ffe27a" })] }));
        case 'O': {
            // puerta de madera con marco, dos paneles y pomo; abierta se ve el hueco y la hoja girada hacia un lado (marca c = cerrada)
            const shut = l.rot?.[y]?.[x] === 'c' || y === 0;
            return ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: px + 2, y: py + 1, width: T - 4, height: T - 4, rx: "3", fill: "#6b4527", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: px + 2, y: py + 1, width: T - 4, height: "4", rx: "2", fill: "#fff", opacity: ".2" }), (0, jsx_runtime_1.jsx)("rect", { x: px + 4, y: py + 3, width: T - 8, height: T - 8, rx: "2.5", fill: "#5a3a20", stroke: OL, strokeWidth: "1.5" }), shut ? ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: px + 7, y: py + 6, width: T - 14, height: T - 14, rx: "1", fill: "#c9a06a", stroke: OL, strokeWidth: "1.5" }), (0, jsx_runtime_1.jsx)("rect", { x: px + 10, y: py + 9, width: T - 20, height: "8", rx: "1", fill: "#b48a55", stroke: "#5a3a20", strokeWidth: "1" }), (0, jsx_runtime_1.jsx)("rect", { x: px + 10, y: py + 20, width: T - 20, height: "7", rx: "1", fill: "#b48a55", stroke: "#5a3a20", strokeWidth: "1" }), (0, jsx_runtime_1.jsx)("rect", { x: px + T - 11, y: py + 6, width: "4", height: T - 14, fill: SH }), (0, jsx_runtime_1.jsx)("rect", { x: px + 8, y: py + 7, width: "2", height: T - 16, fill: "#fff", opacity: ".22" }), (0, jsx_runtime_1.jsx)("circle", { cx: px + T - 12, cy: py + 19, r: "2.2", fill: "#f0c860", stroke: OL, strokeWidth: "1" }), (0, jsx_runtime_1.jsx)("circle", { cx: px + T - 12.6, cy: py + 18.4, r: ".8", fill: "#fff", opacity: ".8" })] })) : ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: px + 7, y: py + 6, width: T - 14, height: T - 14, fill: "#120c20" }), (0, jsx_runtime_1.jsx)("path", { d: `M${px + 7} ${py + 6}l8 3v${T - 20}l-8 3z`, fill: "#c9a06a", stroke: OL, strokeWidth: "1.5", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("circle", { cx: px + 13, cy: py + 20, r: "1.4", fill: "#f0c860", stroke: OL, strokeWidth: ".8" })] })), (0, jsx_runtime_1.jsx)("rect", { x: px + 3, y: py + T - 6, width: T - 6, height: "3", rx: "1", fill: "#d6dbea" }), (0, jsx_runtime_1.jsx)("rect", { x: px + 3, y: py + T - 6, width: T - 6, height: "1", fill: "#fff", opacity: ".7" })] }));
        }
        case 'r': // reloj
            return ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("circle", { cx: px + T / 2 + 2, cy: py + 17, r: "12", fill: "#000", opacity: ".2" }), (0, jsx_runtime_1.jsx)("circle", { cx: px + T / 2, cy: py + 15, r: "12", fill: "#f4f6fc", stroke: OL, strokeWidth: "2.5" }), (0, jsx_runtime_1.jsx)("path", { d: `M${px + T / 2 + 8} ${py + 20}A10 10 0 0 1 ${px + T / 2 - 4} ${py + 24.5}A12 12 0 0 0 ${px + T / 2 + 10} ${py + 14}z`, fill: SH }), (0, jsx_runtime_1.jsx)("circle", { cx: px + T / 2 - 5, cy: py + 9, r: "2.2", fill: "#fff", opacity: ".7" }), (0, jsx_runtime_1.jsx)("path", { d: `M${px + T / 2} ${py + 15}v-7M${px + T / 2} ${py + 15}l5 3`, stroke: OL, strokeWidth: "2", strokeLinecap: "round" }), [0, 90, 180, 270].map((a) => ((0, jsx_runtime_1.jsx)("circle", { cx: px + T / 2 + Math.sin((a * Math.PI) / 180) * 9, cy: py + 15 - Math.cos((a * Math.PI) / 180) * 9, r: "1", fill: OL }, a)))] }));
        case 'j': // póster
            return ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: px + 10, y: py + 5, width: T - 16, height: T - 14, rx: "1.5", fill: "#000", opacity: ".2" }), (0, jsx_runtime_1.jsx)("rect", { x: px + 8, y: py + 3, width: T - 16, height: T - 14, rx: "1.5", fill: "#f4f6fc", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("rect", { x: px + 9.5, y: py + 4.5, width: T - 19, height: "1.4", fill: "#fff" }), (0, jsx_runtime_1.jsx)("rect", { x: px + T - 14, y: py + 4, width: "5", height: T - 16, fill: SH }), (0, jsx_runtime_1.jsx)("rect", { x: px + 11, y: py + 6, width: T - 22, height: "9", fill: "url(#plz-art)" }), (0, jsx_runtime_1.jsx)("path", { d: `M${px + 11} ${py + 19}h${T - 22}M${px + 11} ${py + 23}h12`, stroke: "#9aa3c4", strokeWidth: "1.6", strokeLinecap: "round" })] }));
        case 'f': // guirnalda de luces
            return ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("path", { d: `M${px} ${py + 6}Q${px + T / 2} ${py + 22} ${px + T} ${py + 6}`, fill: "none", stroke: OL, strokeWidth: "1.5" }), [0.2, 0.5, 0.8].map((f, i) => ((0, jsx_runtime_1.jsx)("circle", { cx: px + T * f, cy: py + 6 + Math.sin(f * Math.PI) * 11, r: "3", fill: ['#ffd166', '#ff8ab8', '#6fe0ff'][i], stroke: OL, strokeWidth: "1" }, f)))] }));
        case 'E':
            return ((0, jsx_runtime_1.jsx)("g", { children: [0, 1, 2, 3].map((r) => ((0, jsx_runtime_1.jsx)("path", { d: `M${px} ${py + 8 + r * 8}h${T}M${px + ((r % 2) * 10 + 10)} ${py + r * 8}v8M${px + ((r % 2) * 10 + 30)} ${py + r * 8}v8`, stroke: "#2a1512", strokeOpacity: ".5", strokeWidth: "1.2" }, r))) }));
        case 'G':
            return ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: px + 3, y: py + 5, width: T - 6, height: T - 12, rx: "2", fill: "#9fdcff", fillOpacity: ".28", stroke: OL, strokeWidth: "2" }), (0, jsx_runtime_1.jsx)("path", { d: `M${px + 9} ${py + T - 10}l9 -22M${px + 20} ${py + T - 10}l9 -22`, stroke: "#fff", strokeOpacity: ".4", strokeWidth: "2.5", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("rect", { x: px + 3, y: py + T - 12, width: T - 6, height: "3", fill: "#8a92aa", stroke: OL, strokeWidth: "1" })] }));
        default:
            return null;
    }
}
/** Pared con volumen: cara frontal (zócalo y detalle del material) donde hay suelo debajo y tapa más clara donde continúa. */
function WallTile({ l, x, y, lamps }) {
    const c = l.obj[y][x];
    const px = x * T;
    const py = y * T;
    const wall = (dx, dy) => solid(l, x + dx, y + dy);
    if (wall(0, 1)) {
        const cap = c === 'E' ? '#7a5648' : c === 'G' ? '#5f7f99' : '#3f4350';
        const vertical = wall(0, -1) || wall(0, 1);
        const thin = !wall(-1, 0) && !wall(1, 0);
        return ((0, jsx_runtime_1.jsxs)("g", { children: [thin && (0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: T, height: T, fill: "#857f7a" }), (0, jsx_runtime_1.jsxs)("g", { transform: thin ? `translate(${px + T / 2} 0) scale(.42 1) translate(${-(px + T / 2)} 0)` : undefined, children: [(0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: T, height: T, fill: cap }), c === 'E' && (0, jsx_runtime_1.jsx)("path", { d: `M${px} ${py + 10}h${T}M${px} ${py + 20}h${T}M${px} ${py + 30}h${T}`, stroke: "#000", strokeOpacity: ".22" }), c === 'G' && (vertical ? (0, jsx_runtime_1.jsx)("rect", { x: px + 15, y: py, width: "10", height: T, fill: "#9fdcff", opacity: ".35" }) : (0, jsx_runtime_1.jsx)("rect", { x: px, y: py + 15, width: T, height: "10", fill: "#9fdcff", opacity: ".35" })), (0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: T, height: "2", fill: "#fff", opacity: ".1" }), !wall(0, -1) && (0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: T, height: "4", fill: "#fff", opacity: ".22" }), !wall(-1, 0) && (0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: "3", height: T, fill: "#fff", opacity: ".12" }), !wall(1, 0) && (0, jsx_runtime_1.jsx)("rect", { x: px + T - 4, y: py, width: "4", height: T, fill: "#000", opacity: ".25" })] }), c === 'k' && (0, jsx_runtime_1.jsx)("circle", { cx: px + T / 2, cy: py + T / 2, r: "7", fill: lamps.has(`${x},${y}`) ? '#ffd166' : '#6b7088', stroke: OL, strokeWidth: "1.8" })] }));
    }
    return ((0, jsx_runtime_1.jsxs)("g", { children: [c === 'E' ? (0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: T, height: T, fill: "#7a4a3c" }) : (0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: T, height: T, style: { fill: mix(10, '#727886') } }), (0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: T, height: "5", fill: "#fff", opacity: ".12" }), c !== 'E' && ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: T, height: "7", fill: "#000", opacity: ".16" }), (0, jsx_runtime_1.jsx)("rect", { x: px, y: py + 7, width: T, height: "1.6", fill: "#fff", opacity: ".4" }), x % 2 === 0 && (0, jsx_runtime_1.jsx)("rect", { x: px, y: py + 9, width: T, height: T - 14, fill: "#fff", opacity: ".1" }), (0, jsx_runtime_1.jsx)("path", { d: `M${px + T / 2} ${py + 10}v${T - 14}`, stroke: "#fff", strokeOpacity: ".16" })] })), (0, jsx_runtime_1.jsx)("path", { d: `M${px} ${py + 5}v${T - 12}`, stroke: "#000", strokeOpacity: ".16" }), (0, jsx_runtime_1.jsx)(WallFace, { l: l, x: x, y: y, lamps: lamps })] }));
}
/** Parte baja de la cara de una pared (zócalo y rodapié): cae sobre la fila de suelo de debajo y da la altura de la pared. */
function WallBase({ c, x, y }) {
    const px = x * T;
    const py = (y + 1) * T;
    // solo un rodapié: tapa lo mínimo del suelo de debajo (antes llegaba a casi una fila entera)
    const h = T * 0.42;
    return ((0, jsx_runtime_1.jsxs)("g", { children: [(0, jsx_runtime_1.jsx)("rect", { x: px, y: py, width: T, height: h, fill: c === 'E' ? '#7a4a3c' : undefined, style: c === 'E' ? undefined : { fill: mix(10, '#727886') } }), c !== 'E' && ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: px, y: py + h - 9, width: T, height: "9", style: { fill: mix(12, '#565b68') } }), (0, jsx_runtime_1.jsx)("rect", { x: px, y: py + h - 10.5, width: T, height: "2", fill: "#e9dcc8" }), (0, jsx_runtime_1.jsx)("rect", { x: px, y: py + h - 8.5, width: T, height: "1", fill: "#000", opacity: ".22" })] })), (0, jsx_runtime_1.jsx)("rect", { x: px, y: py + h - 4, width: T, height: "4", fill: "#000", opacity: ".28" }), (0, jsx_runtime_1.jsx)("rect", { x: px, y: py + h, width: T, height: "3", fill: "#000", opacity: ".14" })] }));
}
const Floor = (0, react_1.memo)(function Floor({ l, lamps }) {
    const tiles = [];
    for (let y = 0; y < plazaMap_1.PLAZA_ROWS; y++) {
        for (let x = 0; x < plazaMap_1.PLAZA_COLS; x++) {
            tiles.push(solid(l, x, y) ? (0, jsx_runtime_1.jsx)(WallTile, { l: l, x: x, y: y, lamps: lamps }, `${x},${y}`) : (0, jsx_runtime_1.jsx)(FloorTile, { l: l, x: x, y: y }, `${x},${y}`));
        }
    }
    // la altura de la pared: su zócalo se pinta después del suelo para que lo tape
    for (let y = 0; y < plazaMap_1.PLAZA_ROWS - 1; y++) {
        for (let x = 0; x < plazaMap_1.PLAZA_COLS; x++) {
            const c = l.obj[y][x];
            if (solid(l, x, y) && !solid(l, x, y + 1) && !'GO'.includes(c))
                tiles.push((0, jsx_runtime_1.jsx)(WallBase, { c: c, x: x, y: y }, `b${x},${y}`));
        }
    }
    return ((0, jsx_runtime_1.jsxs)("svg", { className: "plaza-floor", viewBox: `0 0 ${W} ${H}`, width: "100%", height: "100%", preserveAspectRatio: "none", "aria-hidden": "true", children: [(0, jsx_runtime_1.jsxs)("defs", { children: [(0, jsx_runtime_1.jsxs)("linearGradient", { id: "plz-ao", x1: "0", y1: "0", x2: "0", y2: "1", children: [(0, jsx_runtime_1.jsx)("stop", { offset: "0", stopColor: "#000", stopOpacity: ".5" }), (0, jsx_runtime_1.jsx)("stop", { offset: "1", stopColor: "#000", stopOpacity: "0" })] }), (0, jsx_runtime_1.jsxs)("linearGradient", { id: "plz-scr0", x1: "0", y1: "0", x2: "1", y2: "1", children: [(0, jsx_runtime_1.jsx)("stop", { offset: "0", stopColor: "#6fe0ff" }), (0, jsx_runtime_1.jsx)("stop", { offset: "1", stopColor: "#6a7cf5" })] }), (0, jsx_runtime_1.jsxs)("linearGradient", { id: "plz-scr1", x1: "0", y1: "0", x2: "1", y2: "1", children: [(0, jsx_runtime_1.jsx)("stop", { offset: "0", stopColor: "#ff8ab8" }), (0, jsx_runtime_1.jsx)("stop", { offset: "1", stopColor: "#8a6cf0" })] }), (0, jsx_runtime_1.jsxs)("linearGradient", { id: "plz-scr2", x1: "0", y1: "0", x2: "1", y2: "1", children: [(0, jsx_runtime_1.jsx)("stop", { offset: "0", stopColor: "#1f3a5a" }), (0, jsx_runtime_1.jsx)("stop", { offset: ".55", stopColor: "#2a6a8a" }), (0, jsx_runtime_1.jsx)("stop", { offset: "1", stopColor: "#43b9a0" })] }), (0, jsx_runtime_1.jsxs)("linearGradient", { id: "plz-rgb", x1: "0", y1: "0", x2: "1", y2: "0", children: [(0, jsx_runtime_1.jsx)("stop", { offset: "0", stopColor: "#ff4d6d" }), (0, jsx_runtime_1.jsx)("stop", { offset: ".25", stopColor: "#ffd166" }), (0, jsx_runtime_1.jsx)("stop", { offset: ".5", stopColor: "#43e0a0" }), (0, jsx_runtime_1.jsx)("stop", { offset: ".75", stopColor: "#6fe0ff" }), (0, jsx_runtime_1.jsx)("stop", { offset: "1", stopColor: "#a06cf0" })] }), (0, jsx_runtime_1.jsxs)("linearGradient", { id: "plz-art", x1: "0", y1: "0", x2: "0", y2: "1", children: [(0, jsx_runtime_1.jsx)("stop", { offset: "0", stopColor: "#ffb27a" }), (0, jsx_runtime_1.jsx)("stop", { offset: "1", stopColor: "#6a7cf5" })] }), (0, jsx_runtime_1.jsxs)("linearGradient", { id: "plz-night", x1: "0", y1: "0", x2: "0", y2: "1", children: [(0, jsx_runtime_1.jsx)("stop", { offset: "0", stopColor: "#141a42" }), (0, jsx_runtime_1.jsx)("stop", { offset: "1", stopColor: "#3b3a7a" })] }), (0, jsx_runtime_1.jsxs)("linearGradient", { id: "plz-day", x1: "0", y1: "0", x2: "0", y2: "1", children: [(0, jsx_runtime_1.jsx)("stop", { offset: "0", stopColor: "#5ab4f0" }), (0, jsx_runtime_1.jsx)("stop", { offset: "1", stopColor: "#c8ecff" })] }), (0, jsx_runtime_1.jsxs)("linearGradient", { id: "plz-dawn", x1: "0", y1: "0", x2: "0", y2: "1", children: [(0, jsx_runtime_1.jsx)("stop", { offset: "0", stopColor: "#6e86d8" }), (0, jsx_runtime_1.jsx)("stop", { offset: "1", stopColor: "#ffc9a0" })] }), (0, jsx_runtime_1.jsxs)("linearGradient", { id: "plz-dusk", x1: "0", y1: "0", x2: "0", y2: "1", children: [(0, jsx_runtime_1.jsx)("stop", { offset: "0", stopColor: "#4a2f7a" }), (0, jsx_runtime_1.jsx)("stop", { offset: "1", stopColor: "#ff8a5c" })] })] }), tiles] }));
});
const NONE = new Set();
/** `seated`: celdas "x,y" donde hay alguien sentado; los ordenadores de al lado se encienden. */
/** `lamps`: celdas "x,y" de lámparas encendidas. */
exports.PlazaScene = (0, react_1.memo)(function PlazaScene({ layout, seated = NONE, lamps = NONE }) {
    const items = (0, react_1.useMemo)(() => props(layout, seated, lamps), [layout, seated, lamps]);
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)(Floor, { l: layout, lamps: lamps }), items.map((p) => ((0, jsx_runtime_1.jsx)(Sprite, { p: p }, `${p.ch}${p.face}${p.scr}${p.acc.join('')}${p.on ? 1 : 0}${p.lit ? 1 : 0}${p.flip ? 1 : 0}${p.back ? 1 : 0}${p.x},${p.y}`)))] }));
});
