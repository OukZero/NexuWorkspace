"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.look = look;
exports.PlazaWalker = PlazaWalker;
exports.GatherFigure = GatherFigure;
exports.CharFigure = CharFigure;
const jsx_runtime_1 = require("react/jsx-runtime");
const CharStyles_1 = require("./CharStyles");
const PlazaPixel_1 = require("./PlazaPixel");
/**
 * Personaje de la plaza: muñeco chibi de cuerpo entero dibujado por piezas (cabeza, torso, brazos, piernas)
 * en tres vistas (frente, espalda, perfil) para que el CSS anime cada pieza por separado.
 * El perfil mira a la derecha; para ir a la izquierda el contenedor se voltea con --face.
 * Lienzo 64×100, pies en y=96, cadera en y=66, hombros en y=49.
 */
const OL = '#12142a';
const STYLES = ['clasico', 'chibi', 'plano', 'pixel', 'kawaii', 'gather'];
const LINE = { stroke: OL, strokeWidth: 1.4, strokeLinejoin: 'round' };
const LINE_CHIBI = { stroke: OL, strokeWidth: 2, strokeLinejoin: 'round' };
/** Apaga un color saturado hacia un gris (look de oficina): los colores neón de un avatar guardado quedan sobrios. */
function muted(hex) {
    const m = /^#([0-9a-f]{6})$/i.exec(hex);
    if (!m)
        return hex;
    const n = parseInt(m[1], 16);
    const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    const g = ch[0] * 0.3 + ch[1] * 0.59 + ch[2] * 0.11;
    return '#' + ch.map((v) => Math.round(v * 0.55 + g * 0.45).toString(16).padStart(2, '0')).join('');
}
function look(c, s) {
    const o1 = muted(c.outfitColor ?? CharStyles_1.OUTFIT_COLOR[c.outfit] ?? '#4f5d7a');
    const pants = c.pantsColor ?? (c.outfit === 'traje' ? '#262a35' : c.outfit === 'overol' ? '#4a5a74' : '#33384a');
    const shoeKind = c.shoes ?? 'zapatillas';
    const shoe = c.shoesColor ?? (shoeKind === 'zapatillas' ? '#d9d4c9' : '#3a332e');
    const belt = c.belt && c.belt !== 'ninguno' ? (c.beltColor ?? '#2b2f3a') : null;
    return { s, st: s === 'chibi' ? LINE_CHIBI : s === 'clasico' ? LINE : {}, skin: c.skin, hc: c.hairColor ?? '#2b2f4a', eye: c.eyeColor ?? '#1a1c28', o1, o2: (0, CharStyles_1.darken)(o1), pants, pants2: (0, CharStyles_1.darken)(pants, 0.8), short: c.pants === 'corto', shoe, shoeKind, belt, beltKind: c.belt && c.belt !== 'ninguno' ? c.belt : 'fino', c };
}
/* ───────── piezas ───────── */
function Shoe({ x, w = 14, toe = 0, L }) {
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: x, y: "86", width: w + toe, height: "10", rx: "4.6", fill: L.shoe, ...L.st }), (0, jsx_runtime_1.jsx)("path", { d: `M${x + 1.5} 93 h${w + toe - 3}`, stroke: L.shoeKind === 'zapatillas' ? '#fff' : '#c9bfb2', strokeWidth: "1.2", strokeLinecap: "round", opacity: ".5" })] }));
}
/** Pierna del muñeco clásico: con pantalón corto se ve la piel desde la rodilla. */
function LegRect({ x, fill, L }) {
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [L.short && (0, jsx_runtime_1.jsx)("rect", { x: x, y: "66", width: "9", height: "22", rx: "4", fill: L.skin, ...L.st }), (0, jsx_runtime_1.jsx)("rect", { x: x, y: "66", width: "9", height: L.short ? 11 : 22, rx: "4", fill: fill, ...L.st })] }));
}
/** Pierna de perfil articulada: muslo + espinilla con pivote en la rodilla (sentado, el muslo va hacia delante y la espinilla cae). */
function SideLeg({ side, fill, L }) {
    const x = 27.5;
    const thigh = (0, jsx_runtime_1.jsx)("rect", { x: x, y: "66", width: "9", height: "13", rx: "4", fill: fill, ...L.st });
    const shin = ((0, jsx_runtime_1.jsxs)("g", { className: "shin", style: { transformBox: 'view-box', transformOrigin: `${x + 4.5}px 77px` }, children: [(0, jsx_runtime_1.jsx)("rect", { x: x, y: "74", width: "9", height: "14", rx: "4", fill: L.short ? L.skin : fill, ...L.st }), !L.short && (0, jsx_runtime_1.jsx)("rect", { x: x + 1, y: "75", width: "7", height: "6", fill: fill }), (0, jsx_runtime_1.jsx)(Shoe, { x: 26, w: 12, toe: 5, L: L })] }));
    return ((0, jsx_runtime_1.jsx)("g", { className: `leg ${side}`, children: L.short ? (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [shin, thigh] }) : (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [thigh, shin] }) }));
}
function Legs({ view, L }) {
    if (view === 's')
        return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)(SideLeg, { side: "l", fill: L.pants2, L: L }), (0, jsx_runtime_1.jsx)(SideLeg, { side: "r", fill: L.pants, L: L })] }));
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsxs)("g", { className: "leg l", children: [(0, jsx_runtime_1.jsx)(LegRect, { x: 22, fill: L.pants, L: L }), (0, jsx_runtime_1.jsx)(Shoe, { x: 19, L: L })] }), (0, jsx_runtime_1.jsxs)("g", { className: "leg r", children: [(0, jsx_runtime_1.jsx)(LegRect, { x: 33, fill: L.pants, L: L }), (0, jsx_runtime_1.jsx)(Shoe, { x: 31, L: L })] })] }));
}
function Arm({ x, side, L, dim }) {
    const sleeve = dim ? L.o2 : L.o1;
    return ((0, jsx_runtime_1.jsxs)("g", { className: `arm av-arm ${side}`, children: [(0, jsx_runtime_1.jsx)("rect", { x: x, y: "48", width: "8", height: "13", rx: "4", fill: sleeve, ...L.st }), (0, jsx_runtime_1.jsxs)("g", { className: "fore", style: { transformBox: 'view-box', transformOrigin: `${x + 4}px 57px` }, children: [(0, jsx_runtime_1.jsx)("rect", { x: x, y: "53", width: "8", height: "14", rx: "4", fill: sleeve, ...L.st }), (0, jsx_runtime_1.jsx)("rect", { x: x + 1, y: "54", width: "6", height: "8", fill: sleeve }), (0, jsx_runtime_1.jsx)("circle", { cx: x + 4, cy: "69", r: "4", fill: L.skin, ...L.st })] })] }));
}
/** Detalle de cada prenda sobre el torso (solo vista frontal; el resto de vistas usa el color base). */
function OutfitFront({ L }) {
    const { o1, o2 } = L;
    switch (L.c.outfit) {
        case 'sudadera':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("path", { d: "M25 43 q7 8 14 0", stroke: o2, strokeWidth: "3", fill: "none", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("path", { d: "M29 50 v7 M35 50 v7", stroke: "#e8ebf4", strokeWidth: "1.4", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("path", { d: "M23 60 h18 q2 0 2 3 v5 h-22 v-5 q0 -3 2 -3z", fill: o2, opacity: ".35" })] }));
        case 'polera':
            return (0, jsx_runtime_1.jsx)("path", { d: "M25 44 q7 6 14 0", stroke: o2, strokeWidth: "4", fill: "none", strokeLinecap: "round" });
        case 'camisa':
        case 'bata':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("path", { d: "M32 51 v17", stroke: "#8a92aa", strokeWidth: "1" }), (0, jsx_runtime_1.jsx)("path", { d: "M26 43 l6 8 l6 -8 l-3 -1 l-3 4 l-3 -4z", fill: "#fff", stroke: OL, strokeWidth: ".9", strokeLinejoin: "round" }), L.c.outfit === 'bata' && (0, jsx_runtime_1.jsx)("path", { d: "M36 58 h6 v6 h-6z", fill: "none", stroke: "#b6bdd0", strokeWidth: "1" }), L.c.outfit === 'camisa' && (0, jsx_runtime_1.jsx)("path", { d: "M32 52 l-2.2 3 l2.2 9 l2.2 -9z", fill: "#4a5a7a" })] }));
        case 'chaqueta':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("path", { d: "M27 43 l5 25 l5 -25z", fill: "#e8ebf4" }), (0, jsx_runtime_1.jsx)("path", { d: "M27 43 l5 25 M37 43 l-5 25", stroke: o2, strokeWidth: "1.6" })] }));
        case 'traje':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("path", { d: "M27 43 l5 14 l5 -14z", fill: "#fff" }), (0, jsx_runtime_1.jsx)("path", { d: "M32 46 l-2 3 l2 11 l2 -11z", fill: "#c0392b" }), (0, jsx_runtime_1.jsx)("path", { d: "M26 43 l6 14 l-4.5 -3.5z M38 43 l-6 14 l4.5 -3.5z", fill: o2 })] }));
        case 'capucha':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("path", { d: "M21 44 q11 8 22 0 v5 q-11 8 -22 0z", fill: o2, stroke: OL, strokeWidth: ".9", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("path", { d: "M29 53 v7 M35 53 v7", stroke: "#e8ebf4", strokeWidth: "1.4", strokeLinecap: "round" })] }));
        case 'overol':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("path", { d: "M26 43 v11 M38 43 v11", stroke: "#4a6fa5", strokeWidth: "3" }), (0, jsx_runtime_1.jsx)("rect", { x: "25", y: "54", width: "14", height: "14", rx: "2", fill: "#4a6fa5", stroke: OL, strokeWidth: ".9" }), (0, jsx_runtime_1.jsx)("circle", { cx: "26", cy: "55", r: "1.2", fill: "#ffd166" }), (0, jsx_runtime_1.jsx)("circle", { cx: "38", cy: "55", r: "1.2", fill: "#ffd166" })] }));
        case 'delantal':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("path", { d: "M26 44 l-2 8 M38 44 l2 8", stroke: "#e8ebf4", strokeWidth: "2", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("rect", { x: "24", y: "52", width: "16", height: "16", rx: "3", fill: "#e8ebf4", stroke: OL, strokeWidth: ".9" })] }));
        case 'bufanda':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: "20", y: "42", width: "24", height: "6", rx: "3", fill: "#7a4a4a", ...L.st }), (0, jsx_runtime_1.jsx)("rect", { x: "37", y: "46", width: "6", height: "14", rx: "2", fill: "#5e3838", ...L.st })] }));
        case 'rayas':
            return (0, jsx_runtime_1.jsx)("path", { d: "M21 50 h22 M21 56 h22 M21 62 h22", stroke: "#5b73f0", strokeWidth: "2.4" });
        case 'jersey':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("path", { d: "M25 43 q7 6 14 0", stroke: "#f4f1ea", strokeWidth: "3.5", fill: "none", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("rect", { x: "20", y: "62", width: "24", height: "5", rx: "2", fill: "#f4f1ea" }), (0, jsx_runtime_1.jsx)("path", { d: "M32 47 l-4 6 h8z M32 51 l-5 7 h10z", fill: "#2a9d5c", stroke: OL, strokeWidth: ".7", strokeLinejoin: "round" }), (0, jsx_runtime_1.jsx)("circle", { cx: "32", cy: "46.5", r: "1", fill: "#ffd166" }), (0, jsx_runtime_1.jsxs)("g", { fill: "#f4f1ea", children: [(0, jsx_runtime_1.jsx)("circle", { cx: "24", cy: "51", r: "1" }), (0, jsx_runtime_1.jsx)("circle", { cx: "40", cy: "54", r: "1" }), (0, jsx_runtime_1.jsx)("circle", { cx: "23", cy: "57", r: "1" }), (0, jsx_runtime_1.jsx)("circle", { cx: "41", cy: "48", r: "1" })] })] }));
        case 'santa':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("path", { d: "M25 43 q7 6 14 0", stroke: "#f4f1ea", strokeWidth: "4", fill: "none", strokeLinecap: "round" }), (0, jsx_runtime_1.jsx)("rect", { x: "30", y: "46", width: "4", height: "22", rx: "1.5", fill: "#f4f1ea" }), (0, jsx_runtime_1.jsx)("rect", { x: "20", y: "55", width: "24", height: "5", fill: "#1d1d28" }), (0, jsx_runtime_1.jsx)("rect", { x: "28.5", y: "54", width: "7", height: "7", rx: "1", fill: "#ffd166", stroke: OL, strokeWidth: ".7" })] }));
        default:
            return null;
    }
}
function Torso({ view, L }) {
    const w = view === 's' ? 16 : 26;
    const x = 32 - w / 2;
    const hooded = L.c.outfit === 'sudadera' || L.c.outfit === 'capucha';
    return ((0, jsx_runtime_1.jsxs)("g", { children: [L.s === 'kawaii' ? ((0, jsx_runtime_1.jsx)("path", { d: view === 's' ? 'M24 73 q-2 -29 8 -30 q10 1 8 30z' : 'M20 73 q-3 -29 12 -30 q15 1 12 30z', fill: L.o1 })) : ((0, jsx_runtime_1.jsx)("rect", { x: x, y: "43", width: w, height: "25", rx: "8", fill: L.o1, ...L.st })), (0, jsx_runtime_1.jsx)("rect", { x: x + 1, y: "58", width: w - 2, height: "9", rx: "4", fill: "#000", opacity: ".1" }), L.s === 'plano' && view !== 's' && (0, jsx_runtime_1.jsx)("path", { d: "M32 43 h5 q8 0 8 8 v10 q0 7 -8 7 h-5z", fill: "#000", opacity: ".14" }), view === 'd' && (0, jsx_runtime_1.jsx)(OutfitFront, { L: L }), L.belt && ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: x + 0.5, y: L.beltKind === 'ancho' ? 61.5 : 63, width: w - 1, height: L.beltKind === 'ancho' ? 5 : 2.6, fill: L.belt }), view === 'd' && L.beltKind !== 'fino' && (0, jsx_runtime_1.jsx)("rect", { x: "29.5", y: L.beltKind === 'ancho' ? 61.8 : 62.6, width: "5", height: L.beltKind === 'ancho' ? 4.4 : 3.4, rx: "1", fill: "#d9c27a", stroke: OL, strokeWidth: ".7" })] })), view === 'u' && hooded && (0, jsx_runtime_1.jsx)("path", { d: "M22 44 q10 9 20 0 v6 q-10 8 -20 0z", fill: L.o2, stroke: OL, strokeWidth: ".9", strokeLinejoin: "round" }), view === 's' && hooded && (0, jsx_runtime_1.jsx)("path", { d: "M26 44 q4 9 9 4 v4 q-5 7 -9 0z", fill: L.o2 })] }));
}
/* ───────── pelo ───────── */
/** Mechón que cae por detrás de los hombros (va antes del torso). */
function HairBack({ view, L }) {
    if (L.c.hair !== 'largo')
        return null;
    const d = view === 's' ? 'M14 26 q-3 26 3 34 h18 q4 -10 -2 -34z' : 'M12 26 q-3 26 3 34 h34 q6 -8 3 -34z';
    return (0, jsx_runtime_1.jsx)("path", { d: d, fill: L.hc, ...L.st });
}
/** Peinado visto de frente (flequillo sobre la cara) o de espaldas (cubre toda la cabeza). */
function Hair({ view, L }) {
    const { hc, c } = L;
    const fringe = (0, jsx_runtime_1.jsx)("path", { d: "M13.5 27 q-1.5 -19 18.5 -19 q20 0 18.5 19 q-3 -9 -11 -11 q-8 3.5 -15 1.5 q-8 1 -11 9.5z", fill: hc, ...L.st });
    const full = (0, jsx_runtime_1.jsx)("ellipse", { cx: "32", cy: "27", rx: "19", ry: "18", fill: hc, ...L.st });
    const cover = view === 'u' ? full : fringe;
    const shine = view === 'u' ? null : (0, jsx_runtime_1.jsx)("path", { d: "M22 14 q8 -5 17 -2", stroke: "#fff", strokeWidth: "2.4", strokeLinecap: "round", fill: "none", opacity: ".22" });
    switch (c.hair) {
        case 'afro':
            return (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [[[14, 22], [18, 12], [27, 7], [37, 7], [46, 12], [50, 22], [32, 5]].map(([x, y]) => (0, jsx_runtime_1.jsx)("circle", { cx: x, cy: y, r: "8", fill: hc, ...L.st }, `${x}-${y}`)), cover, shine] });
        case 'melena':
            return (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [cover, shine, (0, jsx_runtime_1.jsx)("path", { d: "M13 24 q-3 18 2 30 h5 q-4 -14 -2 -30z M51 24 q3 18 -2 30 h-5 q4 -14 2 -30z", fill: hc, ...L.st })] });
        case 'coleta':
            return (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [cover, shine, (0, jsx_runtime_1.jsx)("path", { d: "M46 20 q12 4 8 22 q-5 -8 -10 -10z", fill: hc, ...L.st })] });
        case 'trenzas':
            return (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [cover, shine, (0, jsx_runtime_1.jsx)("path", { d: "M14 26 q-4 14 0 28 q4 -12 4 -28z M50 26 q4 14 0 28 q-4 -12 -4 -28z", fill: hc, ...L.st })] });
        case 'undercut':
            return view === 'u' ? (0, jsx_runtime_1.jsx)("ellipse", { cx: "32", cy: "26", rx: "19", ry: "17", fill: hc, ...L.st }) : (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("path", { d: "M14 24 q-1 -16 18 -16 q19 0 18 16 q-4 -6 -9 -6 h-18 q-5 0 -9 6z", fill: hc, opacity: ".5" }), (0, jsx_runtime_1.jsx)("path", { d: "M18 14 q14 -10 30 -2 q-2 6 -10 6 h-14z", fill: hc, ...L.st }), shine] });
        case 'despeinado':
            return (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [cover, shine, (0, jsx_runtime_1.jsx)("path", { d: "M18 13 l-3 -8 l8 5 l3 -8 l5 8 l6 -7 l2 8 l8 -3 l-4 8z", fill: hc, ...L.st })] });
        case 'raya':
        case 'ondulado':
        case 'flequillo':
            return (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [cover, shine] });
        case 'calvo':
            return null;
        case 'rapado':
            return view === 'u' ? (0, jsx_runtime_1.jsx)("ellipse", { cx: "32", cy: "27", rx: "19", ry: "18", fill: hc, opacity: ".6" }) : (0, jsx_runtime_1.jsx)("path", { d: "M13.5 27 q-1.5 -19 18.5 -19 q20 0 18.5 19 q-4 -9 -9 -11 q-9 3 -19 0 q-6 3 -9 11z", fill: hc, opacity: ".55" });
        case 'rizado':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [[[17, 15], [25, 10], [32, 8], [39, 10], [47, 15], [13, 24], [51, 24]].map(([x, y]) => ((0, jsx_runtime_1.jsx)("circle", { cx: x, cy: y, r: "6.5", fill: hc, ...L.st }, `${x}-${y}`))), cover] }));
        case 'mono':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("circle", { cx: "32", cy: "5", r: "6", fill: hc, ...L.st }), cover] }));
        case 'cresta':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("path", { d: "M26 15 l2 -12 l4 6 l4 -6 l2 12z", fill: hc, ...L.st }), view === 'u' ? (0, jsx_runtime_1.jsx)("ellipse", { cx: "32", cy: "27", rx: "19", ry: "18", fill: hc, opacity: ".55" }) : (0, jsx_runtime_1.jsx)("path", { d: "M13.5 27 q-1.5 -19 18.5 -19 q20 0 18.5 19 q-4 -9 -9 -11 q-9 3 -19 0 q-6 3 -9 11z", fill: hc, opacity: ".5" })] }));
        case 'gorro':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("path", { d: "M13 24 q0 -18 19 -18 q19 0 19 18z", fill: L.o2, ...L.st }), (0, jsx_runtime_1.jsx)("rect", { x: "12", y: "22", width: "40", height: "7", rx: "3.5", fill: L.o1, ...L.st }), (0, jsx_runtime_1.jsx)("circle", { cx: "32", cy: "5", r: "4", fill: "#e8ebf4", ...L.st })] }));
        default:
            return cover;
    }
}
function HairSide({ L }) {
    const { hc, c } = L;
    const cap = (0, jsx_runtime_1.jsx)("path", { d: "M15 28 q-2 -20 18 -20 q16 0 17 16 q-7 -7 -14 -6 q-8 2 -9 12 q-1 6 -4 8 q-6 -2 -8 -10z", fill: hc, ...L.st });
    switch (c.hair) {
        case 'afro':
            return (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [[[18, 18], [24, 9], [34, 7], [44, 12], [14, 26]].map(([x, y]) => (0, jsx_runtime_1.jsx)("circle", { cx: x, cy: y, r: "8", fill: hc, ...L.st }, `${x}-${y}`)), cap] });
        case 'melena':
        case 'trenzas':
            return (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [cap, (0, jsx_runtime_1.jsx)("path", { d: "M16 26 q-4 18 2 30 h8 q-4 -14 -2 -30z", fill: hc, ...L.st })] });
        case 'coleta':
            return (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [cap, (0, jsx_runtime_1.jsx)("path", { d: "M16 24 q-10 6 -6 20 q6 -8 8 -14z", fill: hc, ...L.st })] });
        case 'despeinado':
            return (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [cap, (0, jsx_runtime_1.jsx)("path", { d: "M20 12 l-2 -8 l7 5 l4 -7 l3 8 l7 -5 l-2 9z", fill: hc, ...L.st })] });
        case 'calvo':
            return null;
        case 'rapado':
            return (0, jsx_runtime_1.jsx)("path", { d: "M15 28 q-2 -20 18 -20 q16 0 17 16 q-6 -6 -12 -6 q-9 1 -12 10z", fill: hc, opacity: ".55" });
        case 'rizado':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [[[20, 14], [28, 9], [36, 9], [44, 13], [15, 24]].map(([x, y]) => ((0, jsx_runtime_1.jsx)("circle", { cx: x, cy: y, r: "6.5", fill: hc, ...L.st }, `${x}-${y}`))), cap] }));
        case 'mono':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("circle", { cx: "24", cy: "7", r: "6", fill: hc, ...L.st }), cap] }));
        case 'cresta':
            return (0, jsx_runtime_1.jsx)("path", { d: "M24 13 l2 -11 l4 6 l4 -6 l2 11z", fill: hc, ...L.st });
        case 'gorro':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("path", { d: "M14 24 q0 -18 19 -18 q17 0 17 18z", fill: L.o2, ...L.st }), (0, jsx_runtime_1.jsx)("rect", { x: "13", y: "22", width: "38", height: "7", rx: "3.5", fill: L.o1, ...L.st }), (0, jsx_runtime_1.jsx)("circle", { cx: "26", cy: "5", r: "4", fill: "#e8ebf4", ...L.st })] }));
        default:
            return cap;
    }
}
/* ───────── accesorios ───────── */
function Gear({ kind, color, view, L }) {
    switch (kind) {
        case 'halo':
            return (0, jsx_runtime_1.jsx)("ellipse", { cx: "32", cy: "3.5", rx: "11", ry: "3", fill: "none", stroke: color ?? '#ffd166', strokeWidth: "2.2" });
        case 'gorroNavidad': {
            const g = color ?? '#d6343b';
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("path", { d: "M15 22 Q14 5 31 5 Q44 5 49 17 L51 22z", fill: g, ...L.st }), (0, jsx_runtime_1.jsx)("rect", { x: "12.5", y: "19.5", width: "39", height: "6.5", rx: "3.2", fill: "#f4f1ea", ...L.st }), (0, jsx_runtime_1.jsx)("circle", { cx: "50", cy: "19", r: "4.2", fill: "#f4f1ea", ...L.st })] }));
        }
        case 'astas': {
            const g = color ?? '#8a5a3c';
            return ((0, jsx_runtime_1.jsxs)("g", { fill: "none", stroke: g, strokeWidth: "2.2", strokeLinecap: "round", strokeLinejoin: "round", children: [(0, jsx_runtime_1.jsx)("path", { d: "M20 12 q-4 -6 -2 -12 M19 6 q-4 -1 -6 -4" }), (0, jsx_runtime_1.jsx)("path", { d: "M44 12 q4 -6 2 -12 M45 6 q4 -1 6 -4" })] }));
        }
        case 'corona':
            return (0, jsx_runtime_1.jsx)("path", { d: "M22 12 l2 -9 l4.5 4.5 l3.5 -7 l3.5 7 l4.5 -4.5 l2 9z", fill: color ?? '#ffd166', ...L.st });
        case 'gorra': {
            const g = color ?? '#c0392b';
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("path", { d: "M13.5 22 q0 -16 18.5 -16 q18.5 0 18.5 16z", fill: g, ...L.st }), view === 's' ? (0, jsx_runtime_1.jsx)("path", { d: "M40 20 h17 q2 0 1 3 h-18z", fill: (0, CharStyles_1.darken)(g), ...L.st }) : view === 'd' ? (0, jsx_runtime_1.jsx)("ellipse", { cx: "32", cy: "22.5", rx: "16", ry: "3", fill: (0, CharStyles_1.darken)(g), ...L.st }) : null] }));
        }
        case 'audifonos':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("path", { d: "M14 28 q0 -22 18 -22 q18 0 18 22", stroke: OL, strokeWidth: "3.6", fill: "none" }), (0, jsx_runtime_1.jsx)("path", { d: "M14 28 q0 -22 18 -22 q18 0 18 22", stroke: color ?? '#8a92aa', strokeWidth: "1.8", fill: "none" }), view === 's' ? (0, jsx_runtime_1.jsx)("circle", { cx: "29", cy: "29", r: "4.8", fill: color ?? '#2b3150', ...L.st }) : ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("circle", { cx: "13.5", cy: "29", r: "4.6", fill: color ?? '#2b3150', ...L.st }), (0, jsx_runtime_1.jsx)("circle", { cx: "50.5", cy: "29", r: "4.6", fill: color ?? '#2b3150', ...L.st })] }))] }));
        case 'lentes':
            if (view === 'u')
                return null;
            return view === 's' ? ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("circle", { cx: "41", cy: "29", r: "5", fill: "rgba(255,255,255,.2)", stroke: OL, strokeWidth: "1.4" }), (0, jsx_runtime_1.jsx)("path", { d: "M36 28 l-8 -1", stroke: OL, strokeWidth: "1.4" })] })) : ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("circle", { cx: "25.5", cy: "29", r: "5.2", fill: "rgba(255,255,255,.2)", stroke: OL, strokeWidth: "1.4" }), (0, jsx_runtime_1.jsx)("circle", { cx: "38.5", cy: "29", r: "5.2", fill: "rgba(255,255,255,.2)", stroke: OL, strokeWidth: "1.4" }), (0, jsx_runtime_1.jsx)("path", { d: "M30.7 28.5 h2.6", stroke: OL, strokeWidth: "1.4" })] }));
        case 'sol':
            if (view === 'u')
                return null;
            return view === 's' ? ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: "35.5", y: "25", width: "13", height: "8", rx: "3", fill: OL }), (0, jsx_runtime_1.jsx)("path", { d: "M36 27 l-8 -1", stroke: OL, strokeWidth: "1.6" })] })) : ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("rect", { x: "19", y: "25", width: "12.5", height: "8", rx: "3", fill: OL }), (0, jsx_runtime_1.jsx)("rect", { x: "32.5", y: "25", width: "12.5", height: "8", rx: "3", fill: OL }), (0, jsx_runtime_1.jsx)("path", { d: "M31 27 h2", stroke: OL, strokeWidth: "1.6" })] }));
        case 'orejas':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("path", { d: "M16 17 l-1 -14 l11 7z M48 17 l1 -14 l-11 7z", fill: L.hc, ...L.st }), (0, jsx_runtime_1.jsx)("path", { d: "M17 13 l-.5 -6 l5 3z M47 13 l.5 -6 l-5 3z", fill: "#ff7a9c" })] }));
        case 'lazo':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("path", { d: "M44 13 l9 -6 v12z M44 13 l-3 -6 v12z", fill: color ?? '#ff7a9c', ...L.st }), (0, jsx_runtime_1.jsx)("circle", { cx: "44", cy: "13", r: "2.6", fill: (0, CharStyles_1.darken)(color ?? '#ff7a9c'), ...L.st })] }));
        case 'cinta':
            return (0, jsx_runtime_1.jsx)("path", { d: "M13.5 21 q18.5 -9 37 0 v4 q-18.5 -9 -37 0z", fill: color ?? '#ff7a9c', ...L.st });
        default:
            return null;
    }
}
/* ───────── cabeza ───────── */
function Face({ L }) {
    const m = L.c.mouth;
    if (L.s === 'chibi' || L.s === 'kawaii' || L.s === 'plano')
        return (0, jsx_runtime_1.jsx)(FaceStyled, { L: L });
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsxs)("g", { className: "eye av-eyes", children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "25.5", cy: "29", rx: "2.7", ry: "3.7", fill: L.eye }), (0, jsx_runtime_1.jsx)("circle", { cx: "26.4", cy: "27.6", r: "1", fill: "#fff" })] }), (0, jsx_runtime_1.jsxs)("g", { className: "eye av-eyes", children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "38.5", cy: "29", rx: "2.7", ry: "3.7", fill: L.eye }), (0, jsx_runtime_1.jsx)("circle", { cx: "39.4", cy: "27.6", r: "1", fill: "#fff" })] }), (0, jsx_runtime_1.jsx)("circle", { cx: "20.5", cy: "35", r: "2.8", fill: "#ff7a9c", opacity: ".35" }), (0, jsx_runtime_1.jsx)("circle", { cx: "43.5", cy: "35", r: "2.8", fill: "#ff7a9c", opacity: ".35" }), m === 'neutral' ? ((0, jsx_runtime_1.jsx)("path", { d: "M29 37.5 h6", stroke: OL, strokeWidth: "1.5", strokeLinecap: "round" })) : m === 'sorpresa' ? ((0, jsx_runtime_1.jsx)("ellipse", { cx: "32", cy: "38", rx: "2", ry: "2.6", fill: OL })) : m === 'grande' ? ((0, jsx_runtime_1.jsx)("path", { d: "M27.5 36 q4.5 6.5 9 0z", fill: OL, stroke: OL, strokeWidth: "1.2", strokeLinejoin: "round" })) : ((0, jsx_runtime_1.jsx)("path", { d: "M28.5 36.8 q3.5 3.4 7 0", stroke: OL, strokeWidth: "1.5", strokeLinecap: "round", fill: "none" }))] }));
}
/** Ojos y boca propios de chibi (ojos grandes con brillo), plano (círculos lisos) y kawaii (óvalos con dos brillos y mejillas grandes). */
function FaceStyled({ L }) {
    const m = L.c.mouth;
    const k = L.s === 'kawaii';
    const ex = k ? 7.3 : 6.5;
    const eyes = (cx) => ((0, jsx_runtime_1.jsxs)("g", { className: "eye av-eyes", children: [L.s === 'chibi' && ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: cx, cy: "29", rx: "4.2", ry: "5", fill: "#fff", stroke: OL, strokeWidth: "1.3" }), (0, jsx_runtime_1.jsx)("circle", { cx: cx + 0.4, cy: "30", r: "3.2", fill: L.eye }), (0, jsx_runtime_1.jsx)("circle", { cx: cx + 0.4, cy: "30", r: "1.6", fill: "#0b0c14" }), (0, jsx_runtime_1.jsx)("circle", { cx: cx + 1.6, cy: "28.4", r: "1.2", fill: "#fff" })] })), L.s === 'plano' && ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("circle", { cx: cx, cy: "29", r: "2.8", fill: L.eye }), (0, jsx_runtime_1.jsx)("circle", { cx: cx + 0.9, cy: "28", r: "0.9", fill: "#fff" })] })), k && ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: cx, cy: "30", rx: "2.6", ry: "3.4", fill: L.eye }), (0, jsx_runtime_1.jsx)("circle", { cx: cx + 0.9, cy: "28.6", r: "1.1", fill: "#fff" }), (0, jsx_runtime_1.jsx)("circle", { cx: cx - 0.9, cy: "31.4", r: "0.6", fill: "#fff" })] }))] }));
    const mc = '#1a1c28';
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [eyes(32 - ex), eyes(32 + ex), (0, jsx_runtime_1.jsx)("ellipse", { cx: k ? 19.5 : 20.5, cy: "35.5", rx: k ? 4 : 2.8, ry: k ? 2.5 : 2, fill: "#ff7a9c", opacity: k ? 0.5 : 0.32 }), (0, jsx_runtime_1.jsx)("ellipse", { cx: k ? 44.5 : 43.5, cy: "35.5", rx: k ? 4 : 2.8, ry: k ? 2.5 : 2, fill: "#ff7a9c", opacity: k ? 0.5 : 0.32 }), m === 'neutral' ? ((0, jsx_runtime_1.jsx)("path", { d: "M29.5 38 h5", stroke: mc, strokeWidth: "1.4", strokeLinecap: "round" })) : m === 'sorpresa' ? ((0, jsx_runtime_1.jsx)("ellipse", { cx: "32", cy: "38.4", rx: "1.8", ry: "2.3", fill: "#7a2a3a" })) : m === 'grande' ? ((0, jsx_runtime_1.jsx)("path", { d: "M28 36.4 q4 6 8 0z", fill: "#7a2a3a", stroke: "#7a2a3a", strokeWidth: "1", strokeLinejoin: "round" })) : k ? ((0, jsx_runtime_1.jsx)("path", { d: "M29.2 37.4 q1.4 2 2.8 0 q1.4 2 2.8 0", stroke: mc, strokeWidth: "1.3", strokeLinecap: "round", strokeLinejoin: "round", fill: "none" })) : ((0, jsx_runtime_1.jsx)("path", { d: "M28.5 36.8 q3.5 3.4 7 0", stroke: mc, strokeWidth: "1.5", strokeLinecap: "round", fill: "none" }))] }));
}
function Head({ view, L }) {
    const { c, skin } = L;
    const g = ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)(Gear, { kind: c.gear, color: c.gearColor, view: view, L: L }), (0, jsx_runtime_1.jsx)(Gear, { kind: c.gear2, color: c.gear2Color, view: view, L: L })] }));
    if (view === 's')
        return ((0, jsx_runtime_1.jsxs)("g", { className: "hd", children: [(0, jsx_runtime_1.jsx)("circle", { cx: "50", cy: "32", r: "2.2", fill: skin, ...L.st }), (0, jsx_runtime_1.jsx)("ellipse", { cx: "33", cy: "27", rx: "17.5", ry: "18", fill: skin, ...L.st }), (0, jsx_runtime_1.jsx)("ellipse", { cx: "33", cy: "42", rx: "12", ry: "3", fill: "#000", opacity: ".07" }), (0, jsx_runtime_1.jsx)(HairSide, { L: L }), (0, jsx_runtime_1.jsx)("circle", { cx: "28", cy: "29", r: "3.4", fill: skin, ...L.st }), (0, jsx_runtime_1.jsxs)("g", { className: "eye av-eyes", children: [(0, jsx_runtime_1.jsx)("ellipse", { cx: "41", cy: "29", rx: "2.5", ry: "3.7", fill: L.eye }), (0, jsx_runtime_1.jsx)("circle", { cx: "41.8", cy: "27.6", r: "1", fill: "#fff" })] }), (0, jsx_runtime_1.jsx)("circle", { cx: "44", cy: "35", r: "2.6", fill: "#ff7a9c", opacity: ".35" }), (0, jsx_runtime_1.jsx)("path", { d: "M43 37.5 q2.5 2 5 .5", stroke: OL, strokeWidth: "1.5", strokeLinecap: "round", fill: "none" }), g] }));
    return ((0, jsx_runtime_1.jsxs)("g", { className: "hd", children: [(0, jsx_runtime_1.jsx)("circle", { cx: "13", cy: "29", r: "3.6", fill: skin, ...L.st }), (0, jsx_runtime_1.jsx)("circle", { cx: "51", cy: "29", r: "3.6", fill: skin, ...L.st }), (0, jsx_runtime_1.jsx)("ellipse", { cx: "32", cy: "27", rx: "19", ry: "18", fill: skin, ...L.st }), (0, jsx_runtime_1.jsx)("ellipse", { cx: "32", cy: "42", rx: "13", ry: "3", fill: "#000", opacity: ".07" }), view === 'd' && (0, jsx_runtime_1.jsx)(Face, { L: L }), (0, jsx_runtime_1.jsx)(Hair, { view: view, L: L }), g] }));
}
/* ───────── ensamblaje ───────── */
/** Cabeza más grande en chibi y kawaii (escala desde la barbilla). */
const HEAD_SCALE = {
    clasico: undefined,
    plano: undefined,
    pixel: undefined,
    gather: undefined,
    chibi: 'translate(32 44) scale(1.1) translate(-32 -44)',
    kawaii: 'translate(32 44) scale(1.18) translate(-32 -44)'
};
function ViewBody({ view, L }) {
    return ((0, jsx_runtime_1.jsxs)("g", { className: `v v-${view}`, children: [(0, jsx_runtime_1.jsx)(HairBack, { view: view, L: L }), view === 's' && (0, jsx_runtime_1.jsx)(Arm, { x: 28, side: "l", L: L, dim: true }), L.s === 'kawaii' ? (0, jsx_runtime_1.jsx)("g", { transform: "translate(0 96) scale(1 .78) translate(0 -96)", children: (0, jsx_runtime_1.jsx)(Legs, { view: view, L: L }) }) : (0, jsx_runtime_1.jsx)(Legs, { view: view, L: L }), (0, jsx_runtime_1.jsx)(Torso, { view: view, L: L }), view === 's' ? (0, jsx_runtime_1.jsx)(Arm, { x: 28, side: "r", L: L }) : ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)(Arm, { x: 13.5, side: "l", L: L }), (0, jsx_runtime_1.jsx)(Arm, { x: 42.5, side: "r", L: L })] })), (0, jsx_runtime_1.jsx)("g", { transform: HEAD_SCALE[L.s], children: (0, jsx_runtime_1.jsx)(Head, { view: view, L: L }) })] }));
}
/** Cuál de las tres vistas se ve lo decide el CSS con `data-dir` del contenedor (d = frente, u = espalda, s = perfil). */
function PlazaWalker({ c, style }) {
    const st = (STYLES.includes(style ?? '') ? style : 'clasico');
    const L = look(c, st);
    const Body = st === 'gather' ? PlazaPixel_1.GatherBody : st === 'pixel' ? PlazaPixel_1.PixelBody : ViewBody;
    return ((0, jsx_runtime_1.jsx)("div", { className: "walker", children: (0, jsx_runtime_1.jsx)("div", { className: "walker-top", children: (0, jsx_runtime_1.jsxs)("svg", { viewBox: "0 0 64 100", shapeRendering: st === 'pixel' || st === 'gather' ? 'crispEdges' : undefined, role: "img", "aria-label": `Personaje ${c.name}`, children: [(0, jsx_runtime_1.jsx)(Body, { view: "d", L: L }), (0, jsx_runtime_1.jsx)(Body, { view: "u", L: L }), (0, jsx_runtime_1.jsx)(Body, { view: "s", L: L })] }) }) }));
}
/** Muñeco de frente para el equipo y el acompañante: respira, parpadea y teclea con las clases av-* de equipo.css. */
/** El sprite gather de la plaza, de frente y quieto: es lo que se ve en las vistas previas de Apariencia y Equipo. */
function GatherFigure({ c, size = 150, live }) {
    const h = size * 1.13;
    return ((0, jsx_runtime_1.jsx)("svg", { className: `av cf ${live ? `av-${live}` : ''}`, width: h * 0.64, height: h, viewBox: "0 0 64 100", overflow: "visible", shapeRendering: "crispEdges", role: "img", "aria-label": `Personaje ${c.name}`, children: (0, jsx_runtime_1.jsx)("g", { className: "av-body", children: (0, jsx_runtime_1.jsx)(PlazaPixel_1.GatherBody, { view: "d", L: look(c, 'gather') }) }) }));
}
function CharFigure({ c, size = 150, live }) {
    const h = size * 1.13;
    return ((0, jsx_runtime_1.jsx)("svg", { className: `av cf ${live ? `av-${live}` : ''}`, width: h * 0.64, height: h, viewBox: "0 0 64 100", overflow: "visible", role: "img", "aria-label": `Personaje ${c.name}`, children: (0, jsx_runtime_1.jsx)("g", { className: "av-body", children: (0, jsx_runtime_1.jsx)(ViewBody, { view: "d", L: look(c, 'clasico') }) }) }));
}
