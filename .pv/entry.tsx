import { renderToStaticMarkup } from 'react-dom/server'
import { PetFigure } from '../src/renderer/src/components/PlazaPet'
import { writeFileSync } from 'fs'
const kinds=['🐱','🐶','🐰','🐥','🦊','🐹','🐭','🐢','🐲']
const looks=[{}, {hat:'santa',wear:'jersey',neck:'campana'},{hat:'corona',wear:'capa',neck:'bufanda'},{hat:'copa',wear:'rayas',neck:'pajarita'},{hat:'astas',wear:'chaleco',neck:'guirnalda'}]
let h='<body style="background:#1b1d33;margin:0"><style>svg{width:190px;margin:4px}</style>'
for(const k of kinds){h+='<div>';for(const l of looks)h+=renderToStaticMarkup(<PetFigure kind={k} look={l}/>);h+='</div>'}
writeFileSync('.pv/out.html',h)
