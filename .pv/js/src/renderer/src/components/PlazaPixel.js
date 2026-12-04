"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GatherBody = GatherBody;
exports.PixelBody = PixelBody;
const jsx_runtime_1 = require("react/jsx-runtime");
const CharStyles_1 = require("./CharStyles");
/**
 * Muñeco pixel art de la plaza. Mismo rig que PlazaWalker (clases leg/arm/hd/eye para el CSS) pero
 * dibujado en una cuadrícula de 32×50 celdas de 2 unidades: pies en la fila 48, cadera en la 33.
 */
const OL = '#12142a';
const U = 2;
const R = (x, y, w, h, fill, op) => ((0, jsx_runtime_1.jsx)("rect", { x: x * U, y: y * U, width: w * U, height: h * U, fill: fill, opacity: op }));
/** Bloque con las esquinas cortadas: da el aspecto redondeado del pixel art. */
const B = (x, y, w, h, fill) => ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(x + 1, y, w - 2, h, fill), R(x, y + 1, w, h - 2, fill)] }));
const OB = (x, y, w, h, fill) => ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [B(x - 1, y - 1, w + 2, h + 2, OL), B(x, y, w, h, fill)] }));
function Leg({ x, w = 4, fill, toe = 0, side, L }) {
    return ((0, jsx_runtime_1.jsxs)("g", { className: `leg ${side}`, children: [L.short ? ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [OB(x, 33, w, 13, L.skin), OB(x, 33, w, 6, fill)] })) : OB(x, 33, w, 13, fill), OB(x - 1, 45, w + 2 + toe, 3, L.shoe)] }));
}
function Arm({ x, side, L, dim }) {
    return ((0, jsx_runtime_1.jsxs)("g", { className: `arm av-arm ${side}`, children: [OB(x, 21, 4, 12, dim ? L.o2 : L.o1), R(x, 32, 4, 3, L.skin), R(x, 35, 4, 1, OL)] }));
}
/** Detalle de la prenda en el torso frontal (x 10..22, y 20..33). */
function Outfit({ L }) {
    const { o1, o2 } = L;
    switch (L.c.outfit) {
        case 'sudadera':
        case 'capucha':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(12, 20, 8, 2, o2), R(14, 22, 1, 4, '#e8ebf4'), R(17, 22, 1, 4, '#e8ebf4'), R(12, 29, 8, 4, o2, 0.35)] }));
        case 'camisa':
        case 'bata':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(13, 20, 6, 2, '#fff'), R(15, 22, 2, 11, '#8a92aa', 0.5), L.c.outfit === 'camisa' && R(15, 22, 2, 6, '#4a5a7a')] }));
        case 'traje':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(13, 20, 6, 8, '#fff'), R(15, 21, 2, 7, '#c0392b'), R(10, 20, 3, 13, o2), R(19, 20, 3, 13, o2)] }));
        case 'overol':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(12, 20, 2, 5, '#4a6fa5'), R(18, 20, 2, 5, '#4a6fa5'), R(11, 25, 10, 8, '#4a6fa5'), R(12, 26, 1, 1, '#ffd166'), R(19, 26, 1, 1, '#ffd166')] }));
        case 'delantal':
            return R(11, 25, 10, 8, '#e8ebf4');
        case 'bufanda':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(10, 20, 12, 3, '#ff7a9c'), R(19, 22, 3, 7, '#e0557a')] }));
        case 'rayas':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(10, 23, 12, 1, '#5b73f0'), R(10, 27, 12, 1, '#5b73f0'), R(10, 31, 12, 1, '#5b73f0')] }));
        case 'hawaiana':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(12, 24, 2, 2, '#ffd166'), R(18, 28, 2, 2, '#ffd166'), R(15, 31, 2, 1, '#ff7a9c')] }));
        case 'jersey':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(12, 20, 8, 1, '#f4f1ea'), R(10, 31, 12, 2, '#f4f1ea'), R(15, 23, 2, 1, '#2a9d5c'), R(14, 24, 4, 1, '#2a9d5c'), R(13, 25, 6, 1, '#2a9d5c'), R(11, 24, 1, 1, '#f4f1ea'), R(20, 27, 1, 1, '#f4f1ea'), R(11, 28, 1, 1, '#f4f1ea')] }));
        case 'santa':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(12, 20, 8, 1, '#f4f1ea'), R(15, 21, 2, 12, '#f4f1ea'), R(10, 27, 12, 2, '#1d1d28'), R(15, 27, 2, 2, '#ffd166')] }));
        default:
            return R(13, 20, 6, 1, o2);
    }
}
/** Peinado sobre la cabeza (x 8..24, y 4..20). En la espalda cubre todo. */
function Hair({ view, L }) {
    const { hc, c } = L;
    const back = view === 'u';
    const side = view === 's';
    switch (c.hair) {
        case 'calvo':
            return null;
        case 'rapado':
            return side || back ? R(8, 4, 16, back ? 16 : 5, hc, 0.55) : R(8, 4, 16, 4, hc, 0.55);
        case 'gorro':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [B(7, 3, 18, 7, L.o2), R(7, 8, 18, 3, L.o1), R(15, 1, 3, 2, '#e8ebf4')] }));
        default: {
            const top = B(7, 3, 18, 6, hc);
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [c.hair === 'cresta' && R(14, 0, 4, 4, hc), c.hair === 'mono' && B(13, 0, 6, 4, hc), c.hair === 'rizado' && ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(6, 5, 2, 6, hc), R(24, 5, 2, 6, hc)] })), back ? B(7, 3, 18, 17, hc) : top, !back && !side && ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(8, 9, 3, 4, hc), R(21, 9, 3, 4, hc)] })), side && R(8, 9, 6, 8, hc), c.hair === 'largo' && R(back ? 7 : 6, 12, 3, 12, hc), c.hair === 'largo' && !side && R(23, 12, 3, 12, hc)] }));
        }
    }
}
function Gear({ kind, color, view, L }) {
    const g = color;
    const dk = (d) => (0, CharStyles_1.darken)(g ?? d, 0.7);
    const front = view === 'd';
    switch (kind) {
        case 'halo':
            return R(11, 0, 10, 1, g ?? '#ffd166');
        case 'corona':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(10, 2, 12, 2, g ?? '#ffd166'), R(10, 0, 2, 2, g ?? '#ffd166'), R(15, 0, 2, 2, g ?? '#ffd166'), R(20, 0, 2, 2, g ?? '#ffd166')] }));
        case 'gorroNavidad':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [B(8, 0, 16, 6, g ?? '#d6343b'), R(23, 3, 3, 3, g ?? '#d6343b'), R(7, 6, 18, 2, '#f4f1ea'), R(25, 4, 3, 3, '#f4f1ea')] }));
        case 'astas':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(9, 0, 1, 5, g ?? '#8a5a3c'), R(7, 1, 2, 1, g ?? '#8a5a3c'), R(22, 0, 1, 5, g ?? '#8a5a3c'), R(23, 1, 2, 1, g ?? '#8a5a3c')] }));
        case 'gorra':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [B(7, 2, 18, 6, g ?? '#c0392b'), front && R(8, 8, 16, 1, dk('#c0392b')), view === 's' && R(21, 7, 6, 2, dk('#c0392b'))] }));
        case 'audifonos':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(8, 3, 16, 1, g ?? '#8a92aa'), view === 's' ? R(12, 10, 3, 5, g ?? '#2b3150') : ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(6, 9, 3, 6, g ?? '#2b3150'), R(23, 9, 3, 6, g ?? '#2b3150')] }))] }));
        case 'lentes':
        case 'sol': {
            if (view === 'u')
                return null;
            const lens = kind === 'sol' ? OL : 'rgba(255,255,255,.35)';
            return view === 's' ? ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(19, 11, 5, 3, lens), R(14, 12, 5, 1, OL)] })) : ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(10, 11, 5, 3, lens), R(17, 11, 5, 3, lens), R(15, 12, 2, 1, OL)] }));
        }
        case 'orejas':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(8, 1, 3, 4, L.hc), R(21, 1, 3, 4, L.hc), R(9, 2, 1, 2, '#ff7a9c'), R(22, 2, 1, 2, '#ff7a9c')] }));
        case 'lazo':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(20, 2, 2, 4, g ?? '#ff7a9c'), R(24, 2, 2, 4, g ?? '#ff7a9c'), R(22, 3, 2, 2, dk('#ff7a9c'))] }));
        case 'cinta':
            return R(8, 6, 16, 1, g ?? '#ff7a9c');
        default:
            return null;
    }
}
function Head({ view, L }) {
    const { skin, eye, c } = L;
    const gear = ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)(Gear, { kind: c.gear, color: c.gearColor, view: view, L: L }), (0, jsx_runtime_1.jsx)(Gear, { kind: c.gear2, color: c.gear2Color, view: view, L: L })] }));
    if (view === 's')
        return ((0, jsx_runtime_1.jsxs)("g", { className: "hd", children: [OB(9, 4, 15, 16, skin), R(14, 11, 2, 3, (0, CharStyles_1.darken)(skin, 0.85)), (0, jsx_runtime_1.jsxs)("g", { className: "eye av-eyes", children: [R(19, 12, 2, 3, eye), R(19, 12, 1, 1, '#fff')] }), R(21, 15, 2, 1, '#ff7a9c', 0.5), R(21, 17, 3, 1, OL), (0, jsx_runtime_1.jsx)(Hair, { view: "s", L: L }), gear] }));
    return ((0, jsx_runtime_1.jsxs)("g", { className: "hd", children: [view === 'd' && ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(6, 11, 2, 3, skin), R(24, 11, 2, 3, skin)] })), OB(8, 4, 16, 16, skin), view === 'd' && ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsxs)("g", { className: "eye av-eyes", children: [R(12, 12, 2, 3, eye), R(12, 12, 1, 1, '#fff')] }), (0, jsx_runtime_1.jsxs)("g", { className: "eye av-eyes", children: [R(18, 12, 2, 3, eye), R(18, 12, 1, 1, '#fff')] }), R(10, 15, 2, 1, '#ff7a9c', 0.5), R(20, 15, 2, 1, '#ff7a9c', 0.5), c.mouth === 'neutral' ? R(14, 17, 4, 1, OL) : c.mouth === 'sorpresa' ? R(15, 16, 2, 2, OL) : ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(14, 17, 4, 1, OL), R(13, 16, 1, 1, OL), R(18, 16, 1, 1, OL)] }))] })), (0, jsx_runtime_1.jsx)(Hair, { view: view, L: L }), gear] }));
}
/**
 * Estilo «gather»: sprite propio, dibujado celda a celda con la anatomía de los avatares nativos de Gather:
 * cabeza enorme y redonda (más de la mitad del alto), ojos pequeños y bajos, cuerpo diminuto, piernas muy cortas.
 * Mismas clases que el resto (hd/arm/leg/eye) para que el CSS siga animándolo. Pies en la fila 48.
 */
/** Aclara un #rrggbb mezclándolo con blanco (reflejos del pelo y del calzado). */
const lighten = (hex, f = 0.35) => {
    const n = parseInt(hex.slice(1), 16);
    if (Number.isNaN(n) || hex.length !== 7)
        return hex;
    const ch = (s) => Math.round(((n >> s) & 255) + (255 - ((n >> s) & 255)) * f).toString(16).padStart(2, '0');
    return `#${ch(16)}${ch(8)}${ch(0)}`;
};
/** Calzado: zapatillas (suela clara y puntera), botas (caña alta) o formales (brillo). */
function GShoe({ x, w, toe, L }) {
    const ww = w + 2 + toe;
    const sh = L.shoe;
    if (L.shoeKind === 'botas')
        return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [OB(x - 1, 41, ww, 7, sh), R(x - 1, 41, ww, 1, (0, CharStyles_1.darken)(sh, 0.7)), R(x - 1, 47, ww, 1, (0, CharStyles_1.darken)(sh, 0.6))] }));
    if (L.shoeKind === 'formales')
        return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [OB(x - 1, 44, ww, 4, sh), R(x + toe, 45, 1, 1, lighten(sh, 0.6)), R(x - 1, 47, ww, 1, (0, CharStyles_1.darken)(sh, 0.6))] }));
    return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [OB(x - 1, 44, ww, 4, sh), R(x - 1, 47, ww, 1, '#f4f1ea'), R(x - 1 + ww - 2, 45, 1, 2, lighten(sh, 0.5)), R(x, 44, 2, 1, lighten(sh, 0.6))] }));
}
function GLeg({ x, w = 4, fill, toe = 0, side, L }) {
    return ((0, jsx_runtime_1.jsxs)("g", { className: `leg ${side}`, children: [L.short ? ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [OB(x, 36, w, 9, L.skin), OB(x, 36, w, 5, fill)] })) : OB(x, 36, w, 9, fill), (0, jsx_runtime_1.jsx)(GShoe, { x: x, w: w, toe: toe, L: L })] }));
}
function GArm({ x, side, L, dim }) {
    return ((0, jsx_runtime_1.jsxs)("g", { className: `arm av-arm ${side}`, children: [OB(x, 29, 3, 7, dim ? L.o2 : L.o1), R(x, 35, 3, 2, L.skin), R(x, 37, 3, 1, OL)] }));
}
/** Prenda en el torso frontal (x 11..21, y 28..37). */
function GOutfit({ L }) {
    const { o1, o2 } = L;
    switch (L.c.outfit) {
        case 'sudadera':
        case 'capucha':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(13, 28, 6, 2, o2), R(14, 30, 1, 3, '#e8ebf4'), R(17, 30, 1, 3, '#e8ebf4'), R(13, 34, 6, 2, o2, 0.35)] }));
        case 'camisa':
        case 'bata':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(14, 28, 4, 2, '#fff'), R(15, 30, 2, 7, '#8a92aa', 0.5), L.c.outfit === 'camisa' && R(15, 30, 2, 4, '#4a5a7a')] }));
        case 'traje':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(13, 28, 6, 5, '#fff'), R(15, 29, 2, 5, '#7a4a4a'), R(11, 28, 2, 9, o2), R(19, 28, 2, 9, o2)] }));
        case 'overol':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(13, 28, 1, 3, '#4a5a74'), R(18, 28, 1, 3, '#4a5a74'), R(12, 31, 8, 6, '#4a5a74'), R(13, 32, 1, 1, '#ffd166'), R(18, 32, 1, 1, '#ffd166')] }));
        case 'delantal':
            return R(12, 31, 8, 6, '#e8ebf4');
        case 'bufanda':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(11, 28, 10, 2, '#7a4a4a'), R(18, 30, 2, 4, '#5e3838')] }));
        case 'jersey':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(12, 28, 8, 1, '#f4f1ea'), R(11, 36, 10, 1, '#f4f1ea'), R(15, 30, 2, 1, '#2a9d5c'), R(14, 31, 4, 1, '#2a9d5c'), R(13, 32, 6, 1, '#2a9d5c'), R(12, 31, 1, 1, '#f4f1ea'), R(20, 33, 1, 1, '#f4f1ea')] }));
        case 'santa':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(12, 28, 8, 1, '#f4f1ea'), R(15, 29, 2, 8, '#f4f1ea'), R(11, 33, 10, 2, '#1d1d28'), R(15, 33, 2, 2, '#ffd166')] }));
        case 'rayas':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(11, 30, 10, 1, '#d9d4c9'), R(11, 33, 10, 1, '#d9d4c9'), R(11, 36, 10, 1, '#d9d4c9')] }));
        case 'hawaiana':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(13, 31, 2, 1, '#ffd166'), R(17, 34, 2, 1, '#ffd166')] }));
        default:
            return R(14, 28, 4, 1, o2);
    }
}
/** Peinado de la cabeza gather (cabeza x 6..26, y 9..28). */
function GHair({ view, L }) {
    const { hc, c } = L;
    const back = view === 'u';
    const side = view === 's';
    const hi = lighten(hc, 0.3);
    const dk = (0, CharStyles_1.darken)(hc, 0.72);
    switch (c.hair) {
        case 'calvo':
            return null;
        case 'rapado':
            return side || back ? R(7, 9, 18, back ? 18 : 5, hc, 0.55) : R(7, 9, 18, 4, hc, 0.55);
        case 'gorro':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [B(4, 7, 24, 9, OL), B(5, 7, 22, 8, L.o2), R(5, 13, 22, 3, L.o1), R(15, 4, 3, 3, '#e8ebf4')] }));
        default:
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [c.hair === 'cresta' && (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(14, 4, 4, 4, hc), R(15, 4, 1, 4, hi)] }), c.hair === 'afro' && (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [B(2, 3, 28, 14, OL), B(3, 4, 26, 12, hc), R(2, 10, 4, 12, OL), R(3, 10, 3, 11, hc), R(26, 10, 4, 12, OL), R(26, 10, 3, 11, hc), R(7, 5, 5, 1, hi), R(13, 4, 3, 1, hi), R(21, 6, 4, 1, hi)] }), c.hair === 'despeinado' && (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(8, 4, 3, 4, hc), R(13, 3, 3, 5, hc), R(18, 4, 3, 4, hc), R(22, 5, 3, 3, hc)] }), c.hair === 'coleta' && (back ? (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(14, 24, 4, 9, OL), R(15, 24, 2, 8, hc), R(14, 22, 4, 2, dk)] }) : side ? (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(2, 13, 4, 11, OL), R(3, 13, 2, 10, hc), R(5, 12, 2, 2, dk)] }) : R(24, 5, 4, 3, hc)), c.hair === 'mono' && B(13, 4, 6, 4, hc), c.hair === 'rizado' && ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(3, 10, 3, 6, hc), R(26, 10, 3, 6, hc)] })), back ? ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [B(4, 7, 24, 23, OL), B(5, 8, 22, 21, hc), R(9, 10, 6, 1, hi), R(7, 27, 18, 1, dk)] })) : ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [B(4, 7, side ? 23 : 24, 10, OL), B(5, 8, side ? 21 : 22, 8, hc), R(8, 9, 7, 1, hi), R(8, 10, 3, 1, hi), side ? R(5, 14, 9, 10, hc) : ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(6, 15, 20, 1, dk), R(9, 16, 6, 1, hc), R(19, 16, 5, 1, hc), R(5, 15, 2, 7, hc), R(25, 15, 2, 7, hc)] }))] })), c.hair === 'largo' && (back ? R(7, 27, 18, 5, hc) : R(5, 15, 3, 13, hc)), c.hair === 'largo' && !side && !back && R(24, 15, 3, 13, hc), c.hair === 'melena' && (back ? (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(6, 27, 20, 7, hc), R(6, 33, 20, 1, dk)] }) : side ? R(4, 15, 6, 17, hc) : (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(4, 15, 4, 17, hc), R(24, 15, 4, 17, hc), R(4, 31, 4, 1, dk), R(24, 31, 4, 1, dk)] })), c.hair === 'trenzas' && (side ? (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(4, 15, 3, 16, hc), [17, 21, 25, 29].map((y) => R(4, y, 3, 1, dk))] }) : (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(4, 15, 3, 16, hc), R(25, 15, 3, 16, hc), [17, 21, 25, 29].map((y) => (0, jsx_runtime_1.jsxs)("g", { children: [R(4, y, 3, 1, dk), R(25, y, 3, 1, dk)] }, y))] })), c.hair === 'raya' && !back && (side ? R(13, 9, 1, 5, dk) : (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(13, 9, 1, 7, dk), R(6, 16, 7, 2, hc), R(14, 16, 1, 1, hi)] })), c.hair === 'ondulado' && !back && !side && (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(5, 15, 3, 3, hc), R(4, 18, 3, 3, hc), R(5, 21, 3, 3, hc), R(24, 15, 3, 3, hc), R(25, 18, 3, 3, hc), R(24, 21, 3, 3, hc), R(9, 16, 2, 1, hi), R(17, 16, 2, 1, hi)] }), c.hair === 'flequillo' && !back && (side ? R(15, 14, 11, 2, hc) : (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(6, 15, 20, 3, hc), R(8, 16, 4, 1, hi), R(6, 18, 2, 1, dk), R(24, 18, 2, 1, dk)] })), c.hair === 'undercut' && !back && (0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(5, 15, 2, 6, hc, 0.45), R(25, 15, 2, 6, hc, 0.45), R(8, 5, 16, 2, hi)] })] }));
    }
}
function GGear({ kind, color, view, L }) {
    const g = color;
    const dk = (d) => (0, CharStyles_1.darken)(g ?? d, 0.7);
    const front = view === 'd';
    const side = view === 's';
    switch (kind) {
        case 'halo':
            return R(10, 3, 12, 1, g ?? '#ffd166');
        case 'corona':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(9, 5, 14, 3, g ?? '#ffd166'), R(9, 3, 3, 2, g ?? '#ffd166'), R(15, 3, 3, 2, g ?? '#ffd166'), R(20, 3, 3, 2, g ?? '#ffd166')] }));
        case 'gorroNavidad':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [B(6, 2, 20, 9, OL), B(7, 3, 18, 7, g ?? '#d6343b'), R(24, 6, 4, 4, g ?? '#d6343b'), R(5, 10, 22, 3, '#f4f1ea'), R(26, 8, 4, 4, '#f4f1ea')] }));
        case 'astas':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(8, 2, 2, 7, g ?? '#8a5a3c'), R(6, 3, 2, 2, g ?? '#8a5a3c'), R(22, 2, 2, 7, g ?? '#8a5a3c'), R(24, 3, 2, 2, g ?? '#8a5a3c')] }));
        case 'gorra':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [B(4, 6, side ? 22 : 24, 9, OL), B(5, 6, side ? 20 : 22, 8, g ?? '#c0392b'), front && R(5, 14, 22, 1, dk('#c0392b')), side && R(24, 13, 6, 2, dk('#c0392b'))] }));
        case 'audifonos':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(5, 8, 22, 1, g ?? '#8a92aa'), side ? R(12, 17, 4, 7, g ?? '#2b3150') : ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(3, 17, 3, 7, g ?? '#2b3150'), R(26, 17, 3, 7, g ?? '#2b3150')] }))] }));
        case 'lentes':
        case 'sol': {
            if (view === 'u')
                return null;
            const lens = kind === 'sol' ? OL : 'rgba(255,255,255,.35)';
            return side ? ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(19, 18, 6, 4, lens), R(13, 19, 6, 1, OL)] })) : ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(9, 18, 6, 4, lens), R(17, 18, 6, 4, lens), R(15, 19, 2, 1, OL)] }));
        }
        case 'orejas':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(7, 4, 4, 5, L.hc), R(21, 4, 4, 5, L.hc), R(8, 5, 2, 3, '#ff7a9c'), R(22, 5, 2, 3, '#ff7a9c')] }));
        case 'lazo':
            return ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(20, 5, 3, 4, g ?? '#ff7a9c'), R(25, 5, 3, 4, g ?? '#ff7a9c'), R(23, 6, 2, 2, dk('#ff7a9c'))] }));
        case 'cinta':
            return R(5, 12, 22, 1, g ?? '#ff7a9c');
        default:
            return null;
    }
}
function GHead({ view, L }) {
    const { skin, eye, c } = L;
    const gear = ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)(GGear, { kind: c.gear, color: c.gearColor, view: view, L: L }), (0, jsx_runtime_1.jsx)(GGear, { kind: c.gear2, color: c.gear2Color, view: view, L: L })] }));
    if (view === 's')
        return ((0, jsx_runtime_1.jsxs)("g", { className: "hd", children: [c.hair === 'largo' && R(6, 12, 12, 16, L.hc), OB(7, 9, 19, 19, skin), R(13, 20, 2, 3, (0, CharStyles_1.darken)(skin, 0.85)), (0, jsx_runtime_1.jsxs)("g", { className: "eye av-eyes", children: [R(20, 19, 2, 3, eye), R(20, 19, 1, 1, '#fff')] }), R(22, 22, 2, 1, '#e8a0a8', 0.55), R(23, 24, 2, 1, OL), (0, jsx_runtime_1.jsx)(GHair, { view: "s", L: L }), gear] }));
    return ((0, jsx_runtime_1.jsxs)("g", { className: "hd", children: [c.hair === 'largo' && view === 'd' && R(5, 12, 22, 16, L.hc), OB(6, 9, 20, 19, skin), view === 'd' && ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsxs)("g", { className: "eye av-eyes", children: [R(11, 19, 2, 3, eye), R(11, 19, 1, 1, '#fff')] }), (0, jsx_runtime_1.jsxs)("g", { className: "eye av-eyes", children: [R(19, 19, 2, 3, eye), R(19, 19, 1, 1, '#fff')] }), R(8, 22, 2, 1, '#e8a0a8', 0.55), R(22, 22, 2, 1, '#e8a0a8', 0.55), c.mouth === 'sorpresa' ? R(15, 24, 2, 2, OL) : c.mouth === 'neutral' ? R(15, 24, 2, 1, OL) : ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(15, 24, 2, 1, OL), R(14, 23, 1, 1, OL), R(17, 23, 1, 1, OL)] }))] })), (0, jsx_runtime_1.jsx)(GHair, { view: view, L: L }), gear] }));
}
function GatherBody({ view, L }) {
    const side = view === 's';
    return ((0, jsx_runtime_1.jsxs)("g", { className: `v v-${view}`, children: [side && (0, jsx_runtime_1.jsx)(GArm, { x: 14, side: "l", L: L, dim: true }), side ? ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)(GLeg, { x: 13, w: 5, fill: L.pants2, toe: 2, side: "l", L: L }), (0, jsx_runtime_1.jsx)(GLeg, { x: 13, w: 5, fill: L.pants, toe: 2, side: "r", L: L })] })) : ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)(GLeg, { x: 11, fill: L.pants, side: "l", L: L }), (0, jsx_runtime_1.jsx)(GLeg, { x: 17, fill: L.pants, side: "r", L: L })] })), side ? OB(12, 28, 8, 9, L.o1) : OB(11, 28, 10, 9, L.o1), view === 'd' && (0, jsx_runtime_1.jsx)(GOutfit, { L: L }), L.belt && ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(side ? 12 : 11, L.beltKind === 'ancho' ? 34 : 35, side ? 8 : 10, L.beltKind === 'ancho' ? 2 : 1, L.belt), R(side ? 12 : 11, 36, side ? 8 : 10, 1, (0, CharStyles_1.darken)(L.belt, 0.7)), view !== 'u' && L.beltKind !== 'fino' && R(side ? 16 : 15, L.beltKind === 'ancho' ? 34 : 35, 2, L.beltKind === 'ancho' ? 2 : 1, '#e0c878')] })), side ? (0, jsx_runtime_1.jsx)(GArm, { x: 14, side: "r", L: L }) : ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)(GArm, { x: 8, side: "l", L: L }), (0, jsx_runtime_1.jsx)(GArm, { x: 21, side: "r", L: L })] })), (0, jsx_runtime_1.jsx)(GHead, { view: view, L: L })] }));
}
/** Una de las tres vistas (d frente, u espalda, s perfil mirando a la derecha). */
function PixelBody({ view, L }) {
    const side = view === 's';
    return ((0, jsx_runtime_1.jsxs)("g", { className: `v v-${view}`, children: [L.c.hair === 'largo' && R(8, 14, 16, 12, L.hc), side && (0, jsx_runtime_1.jsx)(Arm, { x: 14, side: "l", L: L, dim: true }), side ? ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)(Leg, { x: 13, w: 5, fill: L.pants2, toe: 2, side: "l", L: L }), (0, jsx_runtime_1.jsx)(Leg, { x: 13, w: 5, fill: L.pants, toe: 2, side: "r", L: L })] })) : ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)(Leg, { x: 11, fill: L.pants, side: "l", L: L }), (0, jsx_runtime_1.jsx)(Leg, { x: 17, fill: L.pants, side: "r", L: L })] })), side ? OB(12, 20, 8, 14, L.o1) : OB(10, 20, 12, 14, L.o1), view === 'd' && (0, jsx_runtime_1.jsx)(Outfit, { L: L }), L.belt && ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [R(side ? 12 : 10, 31, side ? 8 : 12, L.beltKind === 'ancho' ? 3 : 2, L.belt), view !== 'u' && L.beltKind !== 'fino' && R(15, 31, 2, L.beltKind === 'ancho' ? 3 : 2, '#e0c878')] })), side ? (0, jsx_runtime_1.jsx)(Arm, { x: 14, side: "r", L: L }) : ((0, jsx_runtime_1.jsxs)(jsx_runtime_1.Fragment, { children: [(0, jsx_runtime_1.jsx)(Arm, { x: 6, side: "l", L: L }), (0, jsx_runtime_1.jsx)(Arm, { x: 22, side: "r", L: L })] })), (0, jsx_runtime_1.jsx)(Head, { view: view, L: L })] }));
}
