// Tooltips con estilo propio para todo `title="…"` de la app (el nativo del sistema es un recuadro sin estilo y no se puede cambiar).
// Mientras el ratón esté sobre un elemento se le quita el `title` (y el de sus ancestros) para que no salga también el nativo;
// solo se devuelve cuando el ratón sale de verdad, aunque el tooltip propio ya se haya ocultado (click, tecla, rueda…).
const DELAY = 380

export function initTooltips(): void {
  const tip = document.createElement('div')
  tip.className = 'app-tip'
  tip.setAttribute('role', 'tooltip')
  document.body.appendChild(tip)

  let stash: { el: HTMLElement; title: string }[] = [] // elementos con el title retirado
  let target: HTMLElement | null = null // elemento cuyo texto se muestra
  let timer = 0

  const place = (el: HTMLElement): void => {
    const r = el.getBoundingClientRect()
    const w = tip.offsetWidth
    const h = tip.offsetHeight
    const m = 8
    let x = r.left + r.width / 2 - w / 2
    x = Math.max(m, Math.min(window.innerWidth - w - m, x))
    const bar = document.querySelector('.winbar')?.getBoundingClientRect().bottom ?? 0
    const above = r.top - h - 10 >= bar + m
    const y = above ? r.top - h - 10 : Math.min(window.innerHeight - h - m, r.bottom + 10)
    tip.style.left = `${Math.round(x)}px`
    tip.style.top = `${Math.round(y)}px`
    tip.dataset['side'] = above ? 'top' : 'bottom'
    tip.style.setProperty('--tip-ax', `${Math.round(Math.max(12, Math.min(w - 12, r.left + r.width / 2 - x)))}px`)
  }

  const hideTip = (): void => {
    window.clearTimeout(timer)
    tip.classList.remove('on')
  }
  const restore = (): void => {
    hideTip()
    for (const s of stash) if (s.el.isConnected && !s.el.hasAttribute('title')) s.el.setAttribute('title', s.title)
    stash = []
    target = null
  }

  document.addEventListener('mouseover', (e) => {
    const start = (e.target as Element | null)?.closest?.('[title]') as HTMLElement | null
    // Un title que React haya vuelto a poner mientras seguimos encima también se retira.
    for (const s of stash) if (s.el.hasAttribute('title')) { s.title = s.el.getAttribute('title') ?? s.title; s.el.removeAttribute('title') }
    if (!start) { if (stash.length && !stash[stash.length - 1]!.el.contains(e.target as Node)) restore(); return }
    if (start === target) return
    // Nuevo elemento: se retiran los title de él y de todos sus ancestros (si no, al pasar de un hijo a otro saldría el nativo del padre).
    const fresh: { el: HTMLElement; title: string }[] = []
    for (let el: HTMLElement | null = start; el; el = el.parentElement) {
      const t = el.getAttribute('title')
      if (t !== null) { fresh.push({ el, title: t }); el.removeAttribute('title') }
    }
    hideTip()
    // los que ya estaban retirados y ya no están bajo el ratón se devuelven
    for (const s of stash) if (!fresh.some((f) => f.el === s.el)) { if (s.el.isConnected) s.el.setAttribute('title', s.title) }
    stash = fresh
    target = start
    const text = (fresh[0]?.title ?? '').trim()
    if (!text) return
    timer = window.setTimeout(() => {
      tip.textContent = text
      tip.classList.add('on')
      place(start)
    }, DELAY)
  })
  document.addEventListener('mouseout', (e) => {
    const rel = e.relatedTarget as Node | null
    const outer = stash[stash.length - 1]?.el
    if (!outer) return
    if (rel && outer.contains(rel)) return // sigue dentro del conjunto
    restore()
  })
  for (const ev of ['mousedown', 'wheel', 'keydown', 'blur'] as const) window.addEventListener(ev, hideTip, true)
}
