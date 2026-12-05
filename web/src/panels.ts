/** Premiere-style panel focus: click or hover a panel to focus it (highlighted), ` maximizes it, Esc or ` restores.
 * Cmd/Ctrl + = - 0 zoom the whole ui (native page zoom in the desktop app, css zoom in a browser). */
type Api = { zoom?: (z: number) => Promise<unknown> }
const api = () => (window as unknown as { pywebview?: { api?: Api } }).pywebview?.api
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

let zoom = +(localStorage.getItem('cutroom.zoom') ?? 1) || 1
function setZoom(z: number) {
  zoom = Math.round(Math.min(2, Math.max(0.5, z)) * 10) / 10
  localStorage.setItem('cutroom.zoom', String(zoom))
  const a = api()
  if (a?.zoom) { a.zoom(zoom); document.documentElement.style.removeProperty('zoom') }
  else document.documentElement.style.setProperty('zoom', String(zoom))
}
addEventListener('pywebviewready', () => setZoom(zoom))
setZoom(zoom)
addEventListener('cutroom:cmd', (e) => {  // View menu (MenuBar.tsx, native menu)
  const c = (e as CustomEvent<string>).detail
  if (c === 'zoom-in') setZoom(zoom + 0.1)
  if (c === 'zoom-out') setZoom(zoom - 0.1)
  if (c === 'zoom-reset') setZoom(1)
})

function focus(el: Element | null) {
  const p = el?.closest('.panel')
  if (!p || p.classList.contains('focused')) return
  document.querySelectorAll('.panel.focused').forEach((x) => x.classList.remove('focused'))
  p.classList.add('focused')
}
addEventListener('pointerdown', (e) => focus(e.target as Element), true)
addEventListener('focusin', (e) => focus(e.target as Element))
addEventListener('pointerover', (e) => { if (!document.querySelector('.panel.max')) focus(e.target as Element) })

addEventListener('keydown', (e) => {
  const mod = e.metaKey || e.ctrlKey
  if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); return setZoom(zoom + 0.1) }
  if (mod && e.key === '-') { e.preventDefault(); return setZoom(zoom - 0.1) }
  if (mod && e.key === '0') { e.preventDefault(); return setZoom(1) }
  if (typing(e.target) || mod || e.altKey) return
  const max = document.querySelector('.panel.max')
  if (e.key === '`' || (e.key === 'Escape' && max)) {
    e.preventDefault()
    if (max) max.classList.remove('max')
    else document.querySelector('.panel.focused')?.classList.add('max')
    dispatchEvent(new Event('resize'))
  }
}, true)
