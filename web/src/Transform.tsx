import { useEffect, useRef, useState, type RefObject } from 'react'
import { Lock, LockOpen, Move } from 'lucide-react'
import type { Segment } from './api'
import { setLive, useLive, type LiveKey } from './live'

// on-canvas transform box for the selected clip: drag to move (x/y), corners and edges to scale.
// adapted from openreel-video (MIT, Augani): the 8 handle box, center move handle and lock over the program monitor
// ponytail: the box is the sequence frame times scale, so a "fit" clip's letterbox bars count as clip area

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const
const DEF: Partial<Record<LiveKey, number>> = { x: 0, y: 0, scale: 1, rotation: 0 }

export default function Transform({ g, i, frame, onCommit, size: [W, H], src }: {
  g: Segment; i: number; frame: RefObject<HTMLDivElement>; onCommit: (part: Partial<Segment>) => void; size: [number, number]
  src?: [number, number]  // source width/height: the box hugs the real picture (fit leaves letterbox outside it)
}) {
  const [guide, setGuide] = useState<{ v: boolean; h: boolean }>({ v: false, h: false })
  const live = useLive()
  const [locked, setLocked] = useState(false)
  const drag = useRef<{ mode: 'move' | 'scale' | 'rotate'; x0: number; y0: number; v: Record<string, number>; cx: number; cy: number; d0: number } | null>(null)
  const val = (k: LiveKey) => (live?.i === i ? live.cur[k] : undefined) ?? (g[k] as number | undefined) ?? DEF[k]!
  const x = val('x'), y = val('y'), scale = val('scale'), rot = val('rotation')
  const [sw, sh] = src && src[0] && src[1] ? src : [W, H]
  const base = (g.fit === 'fit' ? Math.min : Math.max)(W / sw, H / sh) * (g.zoom ?? 1)
  const bw = sw * base * scale, bh = sh * base * scale  // box size in sequence px
  // arrow keys nudge the selected clip 1px (shift: 10px) instead of stepping frames
  useEffect(() => {
    if (locked) return
    const onKey = (e: KeyboardEvent) => {
      const d = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[e.key.toLowerCase()]
      if (!d || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return
      e.preventDefault(); e.stopImmediatePropagation()
      const n = e.shiftKey ? 10 : 1
      onCommit({ x: (g.x ?? 0) + d[0] * n, y: (g.y ?? 0) + d[1] * n })
    }
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  }, [g.x, g.y, locked, onCommit])

  const start = (mode: 'move' | 'scale' | 'rotate') => (e: React.PointerEvent) => {
    e.stopPropagation()
    if (locked || e.button) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const r = frame.current!.getBoundingClientRect()
    const cx = r.left + r.width / 2 + (x / W) * r.width, cy = r.top + r.height / 2 + (y / H) * r.height
    drag.current = { mode, x0: e.clientX, y0: e.clientY, v: { x, y, scale, rot, k: W / r.width, a0: Math.atan2(e.clientY - cy, e.clientX - cx) }, cx, cy, d0: Math.hypot(e.clientX - cx, e.clientY - cy) || 1 }
  }
  const move = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || !e.buttons) return
    if (!d.v.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 6) return  // a click with a wiggle is not a drag
    d.v.moved = 1
    if (d.mode === 'rotate') {  // shift snaps to 15 degrees
      let r = d.v.rot + ((Math.atan2(e.clientY - d.cy, e.clientX - d.cx) - d.v.a0) * 180) / Math.PI
      r = ((r + 540) % 360) - 180
      setLive(i, 'rotation', g.rotation ?? 0, Math.round(e.shiftKey ? Math.round(r / 15) * 15 : r * 10) / (e.shiftKey ? 1 : 10))
    } else if (d.mode === 'move') {
      // capcut style snapping: center and frame edges pull within 8 screen px (hold cmd to move freely)
      const thr = 8 * d.v.k, free = e.metaKey || e.ctrlKey
      const snap = (v: number, half: number, full: number) => {
        for (const c of [0, full / 2 - half, half - full / 2]) if (!free && Math.abs(v - c) < thr) return [c, c === 0] as const
        return [v, false] as const
      }
      const [nx, cv] = snap(Math.round(d.v.x + (e.clientX - d.x0) * d.v.k), bw / 2, W)
      const [ny, ch] = snap(Math.round(d.v.y + (e.clientY - d.y0) * d.v.k), bh / 2, H)
      setGuide({ v: cv, h: ch })
      setLive(i, 'x', (g.x ?? 0), nx)
      setLive(i, 'y', (g.y ?? 0), ny)
    } else {
      const s = d.v.scale * Math.hypot(e.clientX - d.cx, e.clientY - d.cy) / d.d0
      setLive(i, 'scale', g.scale ?? 1, Math.min(4, Math.max(0.1, +s.toFixed(2))))
    }
  }
  const end = () => {
    const d = drag.current
    drag.current = null
    setGuide({ v: false, h: false })
    if (!d) return
    const part: Partial<Segment> = d.mode === 'move' ? { x: val('x'), y: val('y') } : d.mode === 'rotate' ? { rotation: val('rotation') } : { scale: val('scale') }
    if (Object.entries(part).some(([k, v]) => v !== ((g[k as LiveKey] as number | undefined) ?? DEF[k as LiveKey]))) onCommit(part)
  }

  return (
    <>
    {guide.v && <div className="snap-guide v" />}
    {guide.h && <div className="snap-guide h" />}
    <div className={`xf ${locked ? 'locked' : ''}`} onClick={(e) => e.stopPropagation()}
      style={{ left: `${50 + (x / W) * 100}%`, top: `${50 + (y / H) * 100}%`, width: `${(bw / W) * 100}%`, height: `${(bh / H) * 100}%`, transform: `translate(-50%, -50%) rotate(${rot}deg)` }}>
      <div className="xf-body" title="Drag to move, double click to reset" onPointerDown={start('move')} onPointerMove={move} onPointerUp={end}
        onDoubleClick={() => !locked && onCommit({ x: 0, y: 0, scale: 1, rotation: 0 })} />
      {!locked && HANDLES.map((h) => (
        <i key={h} className={`xf-h xf-${h}`} onPointerDown={start('scale')} onPointerMove={move} onPointerUp={end} aria-hidden />
      ))}
      {!locked && <i className="xf-rot" title="Drag to rotate (shift: 15° steps)" onPointerDown={start('rotate')} onPointerMove={move} onPointerUp={end} aria-hidden />}
      {!locked && (
        <button className="xf-move" aria-label="Move clip" title="Drag to move" onPointerDown={start('move')} onPointerMove={move} onPointerUp={end}>
          <Move size={14} strokeWidth={1.5} />
        </button>
      )}
      <button className="xf-lock" aria-pressed={locked} aria-label={locked ? 'Unlock transform' : 'Lock transform'} title={locked ? 'Unlock' : 'Lock'}
        onPointerDown={(e) => e.stopPropagation()} onClick={() => setLocked(!locked)}>
        {locked ? <Lock size={12} strokeWidth={1.5} /> : <LockOpen size={12} strokeWidth={1.5} />}
      </button>
    </div>
    </>
  )
}
