import { useEffect, useMemo, useRef, useState } from 'react'
import { Eye, EyeOff, Lock, LockOpen, Volume2, VolumeX, ZoomIn, ZoomOut } from 'lucide-react'
import type { Project } from './api'
import { fmtShort, fmtTC, type Cue, type OutSeg, type OutWord } from './edl'
import type { PatchFn, Selection } from './Editor'

interface Props {
  p: Project; segs: OutSeg[]; ow: OutWord[]; cues: Cue[]; time: number; duration: number
  seek: (t: number) => void; sel: Selection; select: (s: Selection) => void; patch: PatchFn
}

const STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60]
const PAD = 12
const TRACKS = ['v2', 'v1', 'c1', 'a1', 'a2'] as const
const NAMES: Record<string, string> = { v2: 'b-roll', v1: 'video', c1: 'captions', a1: 'voice', a2: 'music' }
const ic = { size: 14, strokeWidth: 1.5 }

// deterministic 0..1 noise so waveforms do not jump between renders
const rnd = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x) }

export default function Timeline({ p, segs, ow, cues, time, duration, seek, sel, select, patch }: Props) {
  const scroller = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(800)
  const [zoom, setZoom] = useState(() => Math.min(12, Math.max(1, Number(new URLSearchParams(location.search).get('z')) || 1)))
  const [locked, setLocked] = useState<Record<string, boolean>>({})
  const lastVol = useRef(p.music.volume || 0.12)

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

  const pps = duration ? ((width - PAD * 2) / duration) * zoom : 10
  const inner = Math.max(width, duration * pps + PAD * 2)
  const x = (t: number) => PAD + t * pps

  useEffect(() => {
    const el = scroller.current
    if (!el || zoom === 1) return
    const px = x(time)
    if (px < el.scrollLeft || px > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = px - 80
  })

  const step = STEPS.find((s) => s * pps >= 80) ?? 60
  const minor = step / (step >= 5 ? 5 : 2)
  const ticks: { t: number; major: boolean }[] = []
  for (let t = 0; t <= duration + 0.001; t += minor) ticks.push({ t, major: Math.abs(t / step - Math.round(t / step)) < 0.001 })

  // cue index per kept word, so the caption chips group the way the captions show
  const cueOf = useMemo(() => {
    const m = new Map<number, number>()
    ow.forEach((w, k) => m.set(w.i, Math.floor(k / p.captions.max_words)))
    return m
  }, [ow, p.captions.max_words])
  const activeCue = cues.findIndex((c) => time >= c.s && time < c.e)

  const voicePath = useMemo(() => wave(ow.map((w) => [w.os, w.oe, w.i]), pps, 14, 0.035), [ow, pps])
  const musicPath = useMemo(() => {
    if (!p.music.track) return ''
    let path = ''
    for (let t = 0; t < duration; t += 0.09) {
      const speech = p.music.duck && ow.some((w) => t >= w.os - 0.1 && t <= w.oe + 0.1)
      const a = (0.35 + rnd(t * 9) * 0.65) * (speech ? 0.45 : 1) * 9
      const px = (PAD + t * pps).toFixed(1)
      path += `M${px} ${(14 - a).toFixed(1)}V${(14 + a).toFixed(1)}`
    }
    return path
  }, [p.music.track, p.music.duck, ow, duration, pps])

  const seekAt = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    seek((e.clientX - r.left - PAD) / pps)
  }
  const drag = {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement).closest('.clip')) return
      e.currentTarget.setPointerCapture(e.pointerId)
      select(null)
      seekAt(e)
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => e.buttons && e.currentTarget.hasPointerCapture(e.pointerId) && seekAt(e),
  }
  const pick = (track: string, s: Selection) => (e: React.MouseEvent) => {
    e.stopPropagation()
    if (!locked[track]) select(s)
  }
  const isSel = (kind: string, i: number) => sel?.kind === kind && sel.i === i

  return (
    <section className="panel timeline" aria-label="timeline">
      <div className="panel-head tl-head">
        <span className="panel-title">sequence</span>
        <span className="tc tc-accent">{fmtTC(time)}</span>
        <div className="spacer" />
        <span className="meta">ctrl scroll to zoom</span>
        <button className="icon-btn sm" aria-label="zoom out" onClick={() => setZoom((z) => Math.max(1, z / 1.5))}><ZoomOut {...ic} /></button>
        <input type="range" className="range tl-zoom" min={1} max={12} step={0.1} value={zoom} aria-label="timeline zoom" onChange={(e) => setZoom(+e.target.value)} />
        <button className="icon-btn sm" aria-label="zoom in" onClick={() => setZoom((z) => Math.min(12, z * 1.5))}><ZoomIn {...ic} /></button>
      </div>
      <div className="tl-body">
        <div className="tl-headers">
          <div className="tl-ruler-spacer" />
          {TRACKS.map((t) => (
            <div key={t} className={`track-head th-${t}`}>
              <button className="icon-btn xs" aria-label={`${locked[t] ? 'unlock' : 'lock'} ${NAMES[t]} track`} aria-pressed={!!locked[t]}
                onClick={() => setLocked((l) => ({ ...l, [t]: !l[t] }))}>
                {locked[t] ? <Lock {...ic} /> : <LockOpen {...ic} />}
              </button>
              <span className="track-id">{t}</span>
              <span className="track-name">{NAMES[t]}</span>
              {t === 'c1' && (
                <button className="icon-btn xs" aria-label={p.captions.enabled ? 'hide captions' : 'show captions'} aria-pressed={p.captions.enabled}
                  onClick={() => patch({ captions: { ...p.captions, enabled: !p.captions.enabled } })}>
                  {p.captions.enabled ? <Eye {...ic} /> : <EyeOff {...ic} />}
                </button>
              )}
              {t === 'a2' && p.music.track && (
                <button className="icon-btn xs" aria-label={p.music.volume ? 'mute music' : 'unmute music'} aria-pressed={!p.music.volume}
                  onClick={() => {
                    if (p.music.volume) lastVol.current = p.music.volume
                    patch({ music: { ...p.music, volume: p.music.volume ? 0 : lastVol.current } })
                  }}>
                  {p.music.volume ? <Volume2 {...ic} /> : <VolumeX {...ic} />}
                </button>
              )}
            </div>
          ))}
        </div>

        <div className="tl-scroll" ref={scroller}>
          <div className="tl-inner" style={{ width: inner }} {...drag}>
            <div className="ruler">
              {ticks.map(({ t, major }) => (
                <div key={t.toFixed(2)} className={`tick ${major ? 'major' : ''}`} style={{ left: x(t) }}>
                  {major && <span>{step < 1 ? `${t.toFixed(1)}s` : `00:${fmtShort(t).padStart(5, '0').slice(-5)}`}</span>}
                </div>
              ))}
            </div>

            <div className={`lane lane-v2 ${locked.v2 ? 'is-locked' : ''}`}>
              {p.broll.map((b, i) => (
                <button key={i} className={`clip clip-broll ${isSel('broll', i) ? 'is-sel' : ''}`} style={{ left: x(b.at), width: Math.max(4, b.dur * pps - 2) }}
                  onClick={pick('v2', { kind: 'broll', i })} title={b.file}>
                  {b.dur * pps > 44 && <span>{b.file.split('/').pop()?.replace(/\.\w+$/, '')}</span>}
                </button>
              ))}
            </div>

            <div className={`lane lane-v1 ${locked.v1 ? 'is-locked' : ''}`}>
              {segs.map((g, i) => {
                const w = Math.max(3, (g.oe - g.os) * pps - 2)
                return (
                  <button key={i} className={`clip clip-video ${g.zoom > 1 ? 'is-zoom' : ''} ${isSel('segment', i) ? 'is-sel' : ''}`} style={{ left: x(g.os), width: w }}
                    onClick={pick('v1', { kind: 'segment', i })} title={`clip ${i + 1}${g.zoom > 1 ? `, zoom ${g.zoom}×` : ''}`}>
                    {w > 56 && <span>clip {i + 1}</span>}
                    {w > 76 && g.zoom > 1 && <em>{g.zoom}×</em>}
                  </button>
                )
              })}
            </div>

            <div className={`lane lane-c1 ${p.captions.enabled ? '' : 'is-off'} ${locked.c1 ? 'is-locked' : ''}`}>
              {ow.map((w) => {
                const c = cueOf.get(w.i) ?? 0
                const left = x(w.os)
                const width = Math.max(3, (w.oe - w.os) * pps - 2)
                return (
                  <button key={w.i} className={`clip chip ${c === activeCue ? 'is-live' : ''} ${isSel('cue', c) ? 'is-sel' : ''}`} style={{ left, width }}
                    onClick={pick('c1', { kind: 'cue', i: c })} title={w.w}>
                    {width > 22 && <span>{w.w}</span>}
                  </button>
                )
              })}
            </div>

            <div className={`lane lane-a1 ${locked.a1 ? 'is-locked' : ''}`}>
              {segs.map((g, i) => <div key={i} className="clip clip-voice" style={{ left: x(g.os), width: Math.max(3, (g.oe - g.os) * pps - 2) }} />)}
              <svg className="wave" width={inner} height={28} aria-hidden style={{ top: 'calc(50% - 14px)' }}><path d={voicePath} /></svg>
            </div>

            <div className={`lane lane-a2 ${locked.a2 ? 'is-locked' : ''}`}>
              {p.music.track && (
                <button className={`clip clip-music ${isSel('music', 0) ? 'is-sel' : ''}`} style={{ left: x(0), width: duration * pps }} onClick={pick('a2', { kind: 'music', i: 0 })}>
                  <svg className="wave" width={inner} height={28} aria-hidden style={{ left: -PAD, top: 'calc(50% - 14px)' }}><path d={musicPath} /></svg>
                  <span>{p.music.track.replace(/-/g, ' ')}</span>
                  <em>{Math.round(p.music.volume * 100)}%{p.music.duck ? ', ducked' : ''}</em>
                </button>
              )}
            </div>

            <div className="playhead" style={{ left: x(time) }}><div className="playhead-cap" /></div>
          </div>
        </div>
      </div>
    </section>
  )
}

/** vertical-line waveform path, one line every few px, shaped per word */
function wave(spans: [number, number, number][], pps: number, mid: number, stepS: number) {
  let path = ''
  const stepT = Math.max(stepS, 2.5 / pps)
  for (const [s, e, i] of spans) {
    for (let t = s; t < e; t += stepT) {
      const k = (t - s) / Math.max(0.05, e - s)
      const env = Math.sin(Math.PI * Math.min(1, Math.max(0, k)))
      const a = Math.max(0.8, (0.35 + rnd(i * 31 + t * 17) * 0.65) * env * (mid - 2))
      const px = (PAD + t * pps).toFixed(1)
      path += `M${px} ${(mid - a).toFixed(1)}V${(mid + a).toFixed(1)}`
    }
  }
  return path
}
