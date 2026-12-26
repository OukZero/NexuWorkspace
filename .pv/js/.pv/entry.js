"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const jsx_runtime_1 = require("react/jsx-runtime");
const server_1 = require("react-dom/server");
const PlazaPet_1 = require("../src/renderer/src/components/PlazaPet");
const fs_1 = require("fs");
const kinds = ['🐱', '🐶', '🐰', '🐥', '🦊', '🐹', '🐭', '🐢', '🐲'];
const looks = [{}, { hat: 'santa', wear: 'jersey', neck: 'campana' }, { hat: 'corona', wear: 'capa', neck: 'bufanda' }, { hat: 'copa', wear: 'rayas', neck: 'pajarita' }, { hat: 'astas', wear: 'chaleco', neck: 'guirnalda' }];
let h = '<body style="background:#1b1d33;margin:0"><style>svg{width:190px;margin:4px}</style>';
for (const k of kinds) {
    h += '<div>';
    for (const l of looks)
        h += (0, server_1.renderToStaticMarkup)((0, jsx_runtime_1.jsx)(PlazaPet_1.PetFigure, { kind: k, look: l }));
    h += '</div>';
}
(0, fs_1.writeFileSync)('.pv/out.html', h);
