import { createRoot } from 'react-dom/client'
import '../src/styles/style.css'
import '../src/styles/extra.css'
import '../src/styles/cockpit.css'
import '../src/styles/navidad.css'
import { PlazaDuel } from '../src/components/plaza/PlazaDuel'
;(window as any).api = { call: async () => undefined, onSocialBattle: () => () => {} }
createRoot(document.getElementById('root')!).render(<PlazaDuel open onClose={() => {}} myId="yo" peers={[]} pet={null} sound={false} />)
