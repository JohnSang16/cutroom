import { useEffect, useRef, useState, type RefObject } from 'react'
import type { Title } from './api'

// matches render.PLAIN: Helvetica Neue regular 70px at 1080 wide, block centered at 80% height, lines left aligned
const SIZE = 70, Y = 0.8

/** the daily-lc caption on the monitor: drag to move, double click to edit. Invisible over the baked text until touched. */
export default function PlainTitle({ t, frame, size: [W, H], onCommit, show }: {
  show?: boolean; t: Title; frame: RefObject<HTMLDivElement>; size: [number, number]; onCommit: (part: Partial<Title>) => void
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
  const x = pos?.x ?? t.x ?? 0, y = pos?.y ?? t.y ?? 0
  const style = {
    left: `${50 + (x / W) * 100}%`, top: `${Y * 100 + (y / H) * 100}%`, fontSize: (SIZE * W / 1080) * fw / W,
  }
  const done = (text: string) => { setEdit(false); if (text.trim() && text !== t.text) onCommit({ text }) }
  return (
    <div className={`plain-title ${pos || edit ? 'live' : ''} ${show ? 'show' : ''}`} style={style} title="Drag to move, double click to edit"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => { e.stopPropagation(); setEdit(true) }}
      onPointerDown={(e) => {
        if (edit || e.button) return
        e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { x0: e.clientX - (x / W) * fw, y0: e.clientY - (y / W) * fw, k: W / fw }
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (d && e.buttons && (pos || Math.hypot(e.clientX - d.x0 - (x / W) * fw, e.clientY - d.y0 - (y / W) * fw) >= 6)) setPos({ x: Math.round((e.clientX - d.x0) * d.k), y: Math.round((e.clientY - d.y0) * d.k) })
      }}
      onPointerUp={() => { drag.current = null; if (pos && (pos.x !== (t.x ?? 0) || pos.y !== (t.y ?? 0))) onCommit(pos) }}>
      {edit ? (
        <textarea autoFocus defaultValue={t.text} rows={t.text.split('\n').length} cols={Math.max(...t.text.split('\n').map((l) => l.length))}
          onFocus={(e) => { const i = e.currentTarget.value.indexOf('  '); if (i >= 0) e.currentTarget.setSelectionRange(i + 1, i + 1) }}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') setEdit(false); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); done(e.currentTarget.value) } }}
          onBlur={(e) => done(e.currentTarget.value)} />
      ) : t.text}
    </div>
  )
}
