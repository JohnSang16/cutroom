/** fast tooltips: the native title tooltip waits about a second, this shows the same text after 250ms.
 * Every [title] element is covered: its title moves to data-tip on hover so the native one never doubles up. */
const tip = document.createElement('div')
tip.className = 'hover-tip'
let timer = 0, cur: HTMLElement | null = null

function hide() { clearTimeout(timer); tip.remove(); cur = null }

addEventListener('pointerover', (e) => {
  const el = (e.target as HTMLElement).closest?.<HTMLElement>('[title], [data-tip]')
  if (el === cur) return
  hide()
  if (!el) return
  if (el.title) { el.dataset.tip = el.title; el.removeAttribute('title') }
  if (!el.dataset.tip) return
  cur = el
  timer = window.setTimeout(() => {
    tip.textContent = el.dataset.tip!
    document.body.append(tip)
    const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight
    const below = r.bottom + 6 + h < innerHeight
    tip.style.left = `${Math.max(4, Math.min(innerWidth - w - 4, r.left + r.width / 2 - w / 2))}px`
    tip.style.top = `${below ? r.bottom + 6 : r.top - h - 6}px`
  }, 250)
})
addEventListener('pointerdown', hide, true)
addEventListener('scroll', hide, true)
addEventListener('blur', hide)
