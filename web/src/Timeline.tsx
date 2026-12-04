import { useEffect, useRef, useState } from 'react'
import { Type, Film, Music2, Video, ZoomIn, ZoomOut } from 'lucide-react'
import type { Project } from './api'
import { fmt, fmtShort, type Cue, type OutSeg } from './edl'

interface Props { p: Project; segs: OutSeg[]; cues: Cue[]; time: number; duration: number; seek: (t: number) => void }

const STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60]

export default function Timeline({ p, segs, cues, time, duration, seek }: Props) {
  const scroller = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(800)
  const [zoom, setZoom] = useState(1)

  useEffect(() => {
    const el = scroller.current!
    setWidth(el.clientWidth)
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      setZoom((z) => Math.min(12, Math.max(1, z * (e.deltaY < 0 ? 1.12 : 1 / 1.12))))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => { ro.disconnect(); el.removeEventListener('wheel', onWheel) }
  }, [])

  const pad = 16
  const pps = duration ? ((width - pad * 2) / duration) * zoom : 10
  const inner = duration * pps + pad * 2
  const x = (t: number) => pad + t * pps

  // keep the playhead in view while it moves
  useEffect(() => {
    const el = scroller.current
    if (!el || zoom === 1) return
    const px = x(time)
    if (px < el.scrollLeft || px > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = px - 80
  })

  const step = STEPS.find((s) => s * pps >= 70) ?? 60
  const minor = step / (step >= 5 ? 5 : 2)
  const ticks: { t: number; major: boolean }[] = []
  for (let t = 0; t <= duration + 0.001; t += minor) ticks.push({ t, major: Math.abs(t / step - Math.round(t / step)) < 0.001 })

  const seekAt = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    seek((e.clientX - r.left - pad) / pps)
  }
  const drag = {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => { e.currentTarget.setPointerCapture(e.pointerId); seekAt(e) },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => e.buttons && seekAt(e),
  }
  const musicTitle = p.music.track?.replace(/-/g, ' ')

  return (
    <section className="timeline" aria-label="timeline">
      <div className="tl-bar">
        <span className="tl-title">timeline</span>
        <span className="muted tnum">{fmt(time)}</span>
        <div className="spacer" />
        <span className="muted tl-hint">ctrl + scroll to zoom</span>
        <button className="icon-btn sm" aria-label="zoom out" onClick={() => setZoom((z) => Math.max(1, z / 1.5))}><ZoomOut size={14} /></button>
        <input type="range" className="range tl-zoom" min={1} max={12} step={0.1} value={zoom} aria-label="timeline zoom"
          onChange={(e) => setZoom(+e.target.value)} />
        <button className="icon-btn sm" aria-label="zoom in" onClick={() => setZoom((z) => Math.min(12, z * 1.5))}><ZoomIn size={14} /></button>
      </div>
      <div className="tl-body">
        <div className="tl-labels">
          <div className="tl-label ruler-label" />
          <div className="tl-label lane-video"><Video size={13} /> video</div>
          <div className="tl-label"><Type size={13} /> captions</div>
          <div className="tl-label"><Film size={13} /> b-roll</div>
          <div className="tl-label"><Music2 size={13} /> music</div>
        </div>
        <div className="tl-scroll" ref={scroller}>
          <div className="tl-inner" style={{ width: inner }} {...drag}>
            <div className="ruler">
              {ticks.map(({ t, major }) => (
                <div key={t.toFixed(2)} className={`tick ${major ? 'major' : ''}`} style={{ left: x(t) }}>
                  {major && <span className="tnum">{step < 1 ? `${t.toFixed(1)}s` : fmtShort(t)}</span>}
                </div>
              ))}
            </div>
            <div className="lane lane-video">
              {segs.map((g, i) => (
                <div key={i} className={`clip clip-video ${g.zoom > 1 ? 'is-zoom' : ''}`} style={{ left: x(g.os), width: Math.max(2, (g.oe - g.os) * pps - 1) }}
                  title={`source ${fmt(g.s)} to ${fmt(g.e)}${g.zoom > 1 ? ` · zoom ${g.zoom}×` : ''}`}>
                  {g.zoom > 1 && (g.oe - g.os) * pps > 34 && <span className="clip-tag">{g.zoom}×</span>}
                </div>
              ))}
            </div>
            <div className="lane">
              {p.captions.enabled && cues.map((c, i) => (
                <div key={i} className="clip clip-cap" style={{ left: x(c.s), width: Math.max(2, (c.e - c.s) * pps - 1) }} title={c.text}>
                  {(c.e - c.s) * pps > 40 && <span>{c.text}</span>}
                </div>
              ))}
            </div>
            <div className="lane">
              {p.broll.map((b, i) => (
                <div key={i} className="clip clip-broll" style={{ left: x(b.at), width: b.dur * pps - 1 }} title={b.file}>
                  {b.dur * pps > 40 && <span>{b.file.split('/').pop()}</span>}
                </div>
              ))}
            </div>
            <div className="lane">
              {p.music.track && (
                <div className="clip clip-music" style={{ left: x(0), width: duration * pps }}>
                  <span>{musicTitle} · {Math.round(p.music.volume * 100)}%{p.music.duck ? ' · ducked' : ''}</span>
                </div>
              )}
            </div>
            <div className="playhead" style={{ left: x(time) }}><div className="playhead-cap" /></div>
          </div>
        </div>
      </div>
    </section>
  )
}
