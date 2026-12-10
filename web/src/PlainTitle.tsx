import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { Title } from './api'

// matches render.PLAIN: Lucida Grande regular 64px at 1080 wide, block centered at 80% height, lines left aligned
const SIZE = 64, Y = 0.8

/** the daily-lc caption on the monitor: drag to move, double click to edit. Invisible over the baked text until touched. */
export default function PlainTitle({ t, frame, size: [W, H], onCommit, show, onDelete, y0 = Y, base = SIZE, className = '', children, onSelect }: {
  show?: boolean; onDelete?: () => void; t: Pick<Title, 'text' | 'x' | 'y' | 'scale' | 'rotation'>; frame: RefObject<HTMLDivElement>; size: [number, number]; onCommit: (part: Partial<Title>) => void
  y0?: number; base?: number; className?: string; onSelect?: () => void
  children?: ReactNode  // drawn instead of t.text (captions: the styled cue); also turns off double click text editing
}) {
  const [fw, setFw] = useState(0)
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const [edit, setEdit] = useState(false)
  const drag = useRef<{ x0: number; y0: number; k: number } | null>(null)
  useEffect(() => {
    const el = frame.current
    if (!el) return
    const ro = new ResizeObserver(() => setFw(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [frame])
  useEffect(() => setPos(null), [t.x, t.y])
  const [on, setOn] = useState(false)  // selected: corner handles show
  const [sc, setSc] = useState<number | null>(null)  // scale while a corner is dragged
  useEffect(() => setSc(null), [t.scale])
  const [rot, setRot] = useState<number | null>(null)  // rotation while the top handle is dragged
  useEffect(() => setRot(null), [t.rotation])
  const angle = rot ?? t.rotation ?? 0
  const rd = useRef<{ cx: number; cy: number; a0: number; r0: number } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {  // click anywhere else deselects
    if (!on) return
    const off = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOn(false) }
    addEventListener('pointerdown', off, true)
    return () => removeEventListener('pointerdown', off, true)
  }, [on])
  const scale = sc ?? t.scale ?? 1
  const [guide, setGuide] = useState(false)
  useEffect(() => {  // selected: arrows nudge 1px (shift 10px), Delete removes it
    if (!on || edit) return
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest('input, textarea, select')) return
      const k = e.key.toLowerCase()
      if (k === 'escape') return setOn(false)
      if ((k === 'delete' || k === 'backspace') && onDelete) { e.preventDefault(); e.stopImmediatePropagation(); return onDelete() }
      const d = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k]
      if (!d) return
      e.preventDefault(); e.stopImmediatePropagation()
      const n = e.shiftKey ? 10 : 1
      onCommit({ x: (t.x ?? 0) + d[0] * n, y: (t.y ?? 0) + d[1] * n })
    }
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  }, [on, edit, t.x, t.y, onCommit, onDelete])
  const rs = useRef<{ cx: number; cy: number; d0: number; s0: number } | null>(null)
  const x = pos?.x ?? t.x ?? 0, y = pos?.y ?? t.y ?? 0
  const style = {
    left: `${50 + (x / W) * 100}%`, top: `${y0 * 100 + (y / H) * 100}%`, fontSize: (base * W / 1080) * scale * fw / W, transform: `translate(-50%, -50%) rotate(${angle}deg)`,
  }
  const done = (text: string) => { setEdit(false); if (text.trim() && text !== t.text) onCommit({ text }) }
  return (
    <>
    {guide && <div className="snap-guide v" />}
    <div ref={box} className={`plain-title ${className} ${pos || edit || sc || rot != null ? 'live' : ''} ${show ? 'show' : ''} ${on ? 'on' : ''}`} style={style} title={children ? "Drag to move, drag an edge or corner to resize, the top dot tilts" : "Drag to move, drag a corner to resize, double click to edit"}
      onClick={(e) => { e.stopPropagation(); setOn(true); onSelect?.() }}
      onDoubleClick={(e) => { e.stopPropagation(); if (!children) setEdit(true) }}
      onPointerDown={(e) => {
        if (edit || e.button) return
        e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId)
        if (!on) { setOn(true); onSelect?.() }  // one press selects, no hold needed
        drag.current = { x0: e.clientX - (x / W) * fw, y0: e.clientY - (y / W) * fw, k: W / fw }
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (d && e.buttons && (pos || Math.hypot(e.clientX - d.x0 - (x / W) * fw, e.clientY - d.y0 - (y / W) * fw) >= 6)) {
          let nx = Math.round((e.clientX - d.x0) * d.k)
          const snapped = !(e.metaKey || e.ctrlKey) && Math.abs(nx) < 8 * d.k  // pull to the frame's center line
          if (snapped) nx = 0
          setGuide(snapped)
          setPos({ x: nx, y: Math.round((e.clientY - d.y0) * d.k) })
        }
      }}
      onPointerUp={() => { drag.current = null; setGuide(false); if (pos && (pos.x !== (t.x ?? 0) || pos.y !== (t.y ?? 0))) onCommit(pos) }}>
      {edit ? (
        <textarea autoFocus defaultValue={t.text} rows={t.text.split('\n').length} cols={Math.max(...t.text.split('\n').map((l) => l.length))}
          onFocus={(e) => { const i = e.currentTarget.value.indexOf('  '); if (i >= 0) e.currentTarget.setSelectionRange(i + 1, i + 1) }}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') setEdit(false); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); done(e.currentTarget.value) } }}
          onBlur={(e) => done(e.currentTarget.value)} />
      ) : children ?? t.text}
      {on && !edit && (
        <i className="pt-rot" title="Drag to rotate (shift: 15° steps)"
          onPointerDown={(e) => {
            e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId)
            const r = box.current!.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2
            rd.current = { cx, cy, a0: Math.atan2(e.clientY - cy, e.clientX - cx), r0: angle }
          }}
          onPointerMove={(e) => {
            const d = rd.current
            if (!d || !e.buttons) return
            let r = d.r0 + ((Math.atan2(e.clientY - d.cy, e.clientX - d.cx) - d.a0) * 180) / Math.PI
            r = ((r + 540) % 360) - 180
            setRot(e.shiftKey ? Math.round(r / 15) * 15 : Math.round(r * 10) / 10)
          }}
          onPointerUp={(e) => { e.stopPropagation(); rd.current = null; if (rot != null && rot !== (t.rotation ?? 0)) onCommit({ rotation: rot }) }} />
      )}
      {on && !edit && (['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const).map((c) => (
        <i key={c} className={`pt-h pt-${c}`}
          onPointerDown={(e) => {
            e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId)
            const r = box.current!.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2
            rs.current = { cx, cy, d0: Math.hypot(e.clientX - cx, e.clientY - cy) || 1, s0: scale }
          }}
          onPointerMove={(e) => { const d = rs.current; if (d && e.buttons) setSc(Math.min(4, Math.max(0.3, +(d.s0 * Math.hypot(e.clientX - d.cx, e.clientY - d.cy) / d.d0).toFixed(3)))) }}
          onPointerUp={(e) => { e.stopPropagation(); rs.current = null; if (sc != null && sc !== (t.scale ?? 1)) onCommit({ scale: sc }) }} />
      ))}
    </div>
    </>
  )
}
