// Escenario `winter-christmas` del combate: solo capas visuales, sin estado ni lógica de juego.
// Las imágenes salen del mockup (1711×749): fondo sin plataformas y cada plataforma recortada aparte.
import background from '../../../assets/christmas/battle/background.png'
import padFoe from '../../../assets/christmas/battle/pad-foe.png'
import padMe from '../../../assets/christmas/battle/pad-me.png'

export const WINTER_SCENE = 'winter-christmas'

export function WinterBackground() {
  return <img className="winter-bg" src={background} alt="" draggable={false} />
}

export function WinterPlatforms() {
  return (
    <>
      <img className="winter-pad foe" src={padFoe} alt="" draggable={false} />
      <img className="winter-pad me" src={padMe} alt="" draggable={false} />
    </>
  )
}

export function WinterSnow() {
  return (
    <div className="winter-snow" aria-hidden="true">
      <i className="far" />
      <i className="near" />
    </div>
  )
}
