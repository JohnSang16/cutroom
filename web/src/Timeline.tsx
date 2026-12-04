import { useEffect, useMemo, useRef, useState } from 'react'
import { Eye, EyeOff, Lock, LockOpen, ZoomIn, ZoomOut } from 'lucide-react'
import { brollUrl, coverUrl } from './api'
import { cap, fmtShort, fmtTC, type Cue, type OutWord } from './edl'
import type { PanelProps, Selection } from './Editor'
import CoverPanel from './tools/CoverPanel'

interface Props extends PanelProps {
  ow: OutWord[]; cues: Cue[]; duration: number; sel: Selection; select: (s: Selection) => void; hidden?: boolean
}

const STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60]
const TRACKS = [
  { id: 'v2', name: 'B-roll', sw: '#3f7479' },
  { id: 'v1', name: 'Video', sw: '#4a6a88', on: true },
  { id: 'c1', name: 'Captions', sw: '#4b5a82' },
  { id: 'a1', name: 'Voice', sw: '#6f9fd0', on: true },
  { id: 'a2', name: 'Music', sw: '#8e8fb8' },
  { id: 'a3', name: 'SFX', sw: '#9a8f78' },
]
const sm = { size: 13, strokeWidth: 1.5 }

// deterministic 0..1 noise so waveforms don't jump between renders
const rnd = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x) }

/** mirrored filled waveform in a 1000x100 box, amp(t) in 0..1 */
function wave(n: number, max: number, amp: (f: number) => number) {
  const pts: [number, number][] = []
  for (let i = 0; i <= n; i++) pts.push([(i / n) * 1000, Math.max(3, (rnd(i) * 0.6 + 0.4) * amp(i / n) * max)])
  let d = 'M0 50'
  for (const [x, h] of pts) d += ` L${x.toFixed(1)} ${(50 - h).toFixed(1)}`
  for (const [x, h] of pts.reverse()) d += ` L${x.toFixed(1)} ${(50 + h).toFixed(1)}`
  return d + 'Z'
}

export default function Timeline(props: Props) {
  const { p, segs, ow, cues, time, duration, seek, sel, select, patch } = props
  const scroller = useRef<HTMLDivElement>(null)
  const [tab, setTab] = useState<'seq' | 'cover'>('seq')
  const [width, setWidth] = useState(800)
  const [zoom, setZoom] = useState(() => Math.min(12, Math.max(1, Number(new URLSearchParams(location.search).get('z')) || 1)))
  const [locked, setLocked] = useState<Record<string, boolean>>({})
  const lastVol = useRef(p.music.volume || 0.12)
  const sfx = p.sfx ?? []

  // Delete / Backspace removes the selected sfx chip
  useEffect(() => {
    if (sel?.kind !== 'sfx') return
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'Delete' && e.key !== 'Backspace') || (e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return
      e.preventDefault()
      select(null)
      patch({ sfx: sfx.filter((_, j) => j !== sel.i) })
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [sel, sfx, patch, select])

  useEffect(() => {
    const el = scroller.current
    if (!el) return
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
  }, [tab])

  const pps = duration ? (width / duration) * zoom : 10
  const inner = Math.max(width, duration * pps)
  const x = (t: number) => t * pps

  useEffect(() => {
    const el = scroller.current
    if (!el || zoom === 1) return
    const px = x(time)
    if (px < el.scrollLeft || px > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = px - 80
  })

  const step = STEPS.find((s) => s * pps >= 90) ?? 60
  const labels: number[] = []
  for (let t = 0; t <= duration + 0.001; t += step) labels.push(t)

  const speaking = useMemo(() => (t: number) => ow.some((w) => t >= w.os && t <= w.oe), [ow])
  const voicePath = useMemo(() => wave(420, 34, (f) => (speaking(f * duration) ? 1 : 0.06)), [speaking, duration])
  const musicPath = useMemo(() => wave(300, 24, (f) => (0.6 + 0.4 * Math.sin(f * Math.PI * 3)) * (p.music.duck && speaking(f * duration) ? 0.5 : 1)),
    [speaking, duration, p.music.duck])
  const volY = 88 - Math.min(1, p.music.volume / 0.25) * 60

  const seekAt = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    seek((e.clientX - r.left) / pps)
  }
  const drag = {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement).closest('.c')) return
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
  const activeCue = cues.findIndex((c) => time >= c.s && time < c.e)
  const strip = p.render ? `url("${coverUrl(p)}")` : undefined

  return (
    <section className="panel tl" aria-label="Timeline" hidden={props.hidden}>
      <div className="tlmain">
        <div className="tl-head">
          <div className="ptabs" role="tablist">
            <button role="tab" aria-selected={tab === 'seq'} className={tab === 'seq' ? 'on' : ''} onClick={() => setTab('seq')}>Sequence 01</button>
            <button role="tab" aria-selected={tab === 'cover'} className={tab === 'cover' ? 'on' : ''} onClick={() => setTab('cover')}>Cover</button>
          </div>
          <span className="tc tc-now">{fmtTC(time)}</span>
          {tab === 'seq' && (
            <div className="zoombar">
              <button className="ib xs" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(1, z / 1.5))}><ZoomOut {...sm} /></button>
              <input type="range" className="slider" min={1} max={12} step={0.1} value={zoom} aria-label="Timeline zoom"
                style={{ width: 90, flex: 'none', ['--p' as string]: `${((zoom - 1) / 11) * 100}%` }} onChange={(e) => setZoom(+e.target.value)} />
              <button className="ib xs" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(12, z * 1.5))}><ZoomIn {...sm} /></button>
            </div>
          )}
        </div>

        {tab === 'cover' ? <div className="tl-cover"><CoverPanel {...props} /></div> : (
          <div className="tl-body">
            <div className="hdrs">
              <div className="hdr-top" />
              {TRACKS.map((t) => (
                <div key={t.id} className={`th-row h-${t.id}`}>
                  <button className="ib xs" aria-label={`${locked[t.id] ? 'Unlock' : 'Lock'} ${t.name.toLowerCase()} track`} aria-pressed={!!locked[t.id]}
                    onClick={() => setLocked((l) => ({ ...l, [t.id]: !l[t.id] }))}>
                    {locked[t.id] ? <Lock {...sm} /> : <LockOpen {...sm} />}
                  </button>
                  <i className="sw" style={{ background: t.sw }} />
                  <span className={`tgt ${t.on ? 'on' : ''}`}>{t.id.toUpperCase()}</span>
                  <span className="nm">{t.name}</span>
                  {t.id === 'c1' && (
                    <button className="ib xs" aria-label={p.captions.enabled ? 'Hide captions' : 'Show captions'} aria-pressed={p.captions.enabled}
                      onClick={() => patch({ captions: { ...p.captions, enabled: !p.captions.enabled } })}>
                      {p.captions.enabled ? <Eye {...sm} /> : <EyeOff {...sm} />}
                    </button>
                  )}
                  {t.id === 'a2' && p.music.track && (
                    <button className={`ms ${p.music.volume ? '' : 'on'}`} aria-label={p.music.volume ? 'Mute music' : 'Unmute music'} aria-pressed={!p.music.volume} title="Mute"
                      onClick={() => {
                        if (p.music.volume) lastVol.current = p.music.volume
                        patch({ music: { ...p.music, volume: p.music.volume ? 0 : lastVol.current } })
                      }}>M</button>
                  )}
                </div>
              ))}
            </div>

            <div className="tl-scroll" ref={scroller}>
              <div className="lanes" style={{ width: inner }} {...drag}>
                <div className="rul" style={{ ['--minor' as string]: `${(step / 5) * pps}px` }}>
                  {labels.map((t) => <span key={t} className="tc" style={{ left: x(t) }}>{step < 1 ? `${t.toFixed(1)}s` : fmtShort(t).padStart(5, '0')}</span>)}
                </div>

                <div className={`lane h-v2 ${locked.v2 ? 'locked' : ''}`}>
                  {p.broll.map((b, i) => (
                    <button key={i} className={`c bclip ${isSel('broll', i) ? 'sel' : ''}`} style={{ left: x(b.at), width: Math.max(4, b.dur * pps) }}
                      onClick={pick('v2', { kind: 'broll', i })} title={b.file}>
                      <div className="lb">{b.file.split('/').pop()?.replace(/\.\w+$/, '').replace(/-/g, ' ')}</div>
                      <div className="strip" style={{ backgroundImage: /\.(jpe?g|png|webp|gif)$/i.test(b.file) ? `url("${brollUrl(b.file)}")` : undefined }} />
                    </button>
                  ))}
                </div>

                <div className={`lane h-v1 ${locked.v1 ? 'locked' : ''}`}>
                  {segs.map((g, i) => {
                    const w = Math.max(3, (g.oe - g.os) * pps - 2)
                    return (
                      <button key={i} className={`c vclip ${isSel('segment', i) ? 'sel' : ''}`} style={{ left: x(g.os) + 1, width: w }}
                        onClick={pick('v1', { kind: 'segment', i })} title={`Clip ${i + 1}, ${Math.round(g.zoom * 100)}%`}>
                        <div className="lb">{w > 30 && <>Clip {i + 1}</>}{w > 80 && <span className="zb">{Math.round(g.zoom * 100)}%</span>}</div>
                        <div className="strip" style={{ backgroundImage: strip }} />
                      </button>
                    )
                  })}
                </div>

                <div className={`lane h-c1 ${p.captions.enabled ? '' : 'off'} ${locked.c1 ? 'locked' : ''}`}>
                  {cues.map((c, i) => (
                    <button key={i} className={`c word ${i === activeCue ? 'hl' : ''} ${isSel('cue', i) ? 'sel' : ''}`}
                      style={{ left: x(c.s), width: Math.max(3, (c.e - c.s) * pps - 2) }} onClick={pick('c1', { kind: 'cue', i })} title={c.text}>
                      {c.text}
                    </button>
                  ))}
                </div>

                <div className={`lane h-a1 ${locked.a1 ? 'locked' : ''}`}>
                  {duration > 0 && (
                    <div className="c aclip" style={{ left: 1, width: duration * pps - 2 }}>
                      <span className="lb">Voice</span>
                      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden><path d={voicePath} fill="rgba(111,159,208,.8)" /></svg>
                    </div>
                  )}
                </div>

                <div className={`lane h-a2 ${locked.a2 ? 'locked' : ''}`}>
                  {p.music.track && duration > 0 && (
                    <button className={`c mclip ${isSel('music', 0) ? 'sel' : ''}`} style={{ left: 1, width: duration * pps - 2 }} onClick={pick('a2', { kind: 'music', i: 0 })}
                      title={`${Math.round(p.music.volume * 100)}%${p.music.duck ? ', ducked under voice' : ''}`}>
                      <span className="lb">{cap(p.music.track.replace(/-/g, ' '))}</span>
                      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden>
                        <path d={musicPath} fill="rgba(142,143,184,.6)" />
                        <path d={`M0 ${volY} L1000 ${volY}`} fill="none" stroke="#c4c5e6" strokeWidth="1.25" vectorEffect="non-scaling-stroke" />
                      </svg>
                    </button>
                  )}
                </div>

                <div className={`lane h-a3 ${locked.a3 ? 'locked' : ''}`}>
                  {sfx.map((f, i) => (
                    <button key={i} className={`c sfxchip ${isSel('sfx', i) ? 'sel' : ''}`} style={{ left: x(f.at) }}
                      onClick={pick('a3', { kind: 'sfx', i })} title={`${f.name} at ${f.at.toFixed(2)}s, ${f.gain_db} dB`}>
                      {f.name}
                    </button>
                  ))}
                </div>

                <div className="ph" style={{ left: x(time) }} />
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
