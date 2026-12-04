import { useState } from 'react'

/** panel sizes in px; a missing key means the stylesheet default */
export type Layout = Partial<Record<'lw' | 'rw' | 'th' | 'nh', number>>
const KEY = 'cutroom.layout'

export function useLayout() {
  const [lay, setLay] = useState<Layout>(() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') } catch { return {} } })
  const set = (k: keyof Layout, v?: number) => setLay((l) => {
    const n = { ...l, [k]: v }
    localStorage.setItem(KEY, JSON.stringify(n))
    return n
  })
  return [lay, set] as const
}

export const px = (sel: string, axis: 'x' | 'y') => {
  const r = document.querySelector(sel)?.getBoundingClientRect()
  return r ? (axis === 'x' ? r.width : r.height) : 0
}

/** drag (or arrow-key) handle that resizes `target`; dir is +1 when moving right/down grows it */
export function Gutter({ axis, dir, target, min, max, onChange, className, label }: {
  axis: 'x' | 'y'; dir: 1 | -1; target: string; min: number; max: () => number
  onChange: (v?: number) => void; className: string; label: string
}) {
  const clamp = (v: number) => Math.round(Math.min(Math.max(v, min), Math.max(min, max())))
  return (
    <div role="separator" aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'} aria-label={label} tabIndex={0}
      className={`gutter ${axis} ${className}`} title="Drag to resize, double-click to reset"
      onPointerDown={(e) => {
        e.preventDefault()
        const el = e.currentTarget
        el.setPointerCapture(e.pointerId)
        const start = axis === 'x' ? e.clientX : e.clientY
        const base = px(target, axis)
        const move = (ev: PointerEvent) => onChange(clamp(base + dir * ((axis === 'x' ? ev.clientX : ev.clientY) - start)))
        const up = () => {
          el.removeEventListener('pointermove', move)
          el.removeEventListener('pointerup', up)
          el.removeEventListener('pointercancel', up)
          document.body.classList.remove('resizing')
        }
        el.addEventListener('pointermove', move)
        el.addEventListener('pointerup', up)
        el.addEventListener('pointercancel', up)
        document.body.classList.add('resizing')
      }}
      onDoubleClick={() => onChange(undefined)}
      onKeyDown={(e) => {
        const k = ({ ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 } as Record<string, number>)[e.key]
        if (k) { e.preventDefault(); onChange(clamp(px(target, axis) + dir * k * 16)) }
      }} />
  )
}
