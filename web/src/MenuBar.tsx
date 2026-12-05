import { useEffect, useRef, useState } from 'react'
import spec from './menus.json'

type Item = [string, string, string?] | '-'
const MENUS = spec.menus as [string, Item[]][]

/** fire a menu command; Editor (and panels.ts for zoom) listen for cutroom:cmd */
export const cmd = (name: string) => dispatchEvent(new CustomEvent('cutroom:cmd', { detail: name }))
const desktop = () => 'pywebview' in window

/** File Edit Clip Sequence View Window Help, adapted from openreel-video (MIT, Augani), its EditorMenuBar. hidden in the desktop app, which has the native one */
export default function MenuBar() {
  const [open, setOpen] = useState<string | null>(null)
  const [native, setNative] = useState(desktop)
  const ref = useRef<HTMLElement>(null)
  useEffect(() => { const f = () => setNative(true); addEventListener('pywebviewready', f); return () => removeEventListener('pywebviewready', f) }, [])
  useEffect(() => {
    if (!open) return
    const off = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(null)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null)
    addEventListener('pointerdown', off)
    addEventListener('keydown', esc)
    return () => { removeEventListener('pointerdown', off); removeEventListener('keydown', esc) }
  }, [open])
  if (native) return null
  return (
    <nav className="menubar" ref={ref} aria-label="Menu bar" role="menubar">
      {MENUS.map(([title, items]) => (
        <div key={title} className="menu-wrap">
          <button role="menuitem" aria-haspopup="menu" aria-expanded={open === title} className={open === title ? 'on' : ''}
            onClick={() => setOpen(open === title ? null : title)} onPointerEnter={() => open && setOpen(title)}>{title}</button>
          {open === title && (
            <div className="menu left" role="menu" aria-label={title}>
              {items.map((it, i) => it === '-' ? <i key={i} className="menu-sep" /> : (
                <button key={it[1] + i} role="menuitem" onClick={() => { setOpen(null); cmd(it[1]) }}>
                  <span className="mk" />{it[0]}{it[2] && <kbd className="menu-kbd">{it[2]}</kbd>}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
    </nav>
  )
}
