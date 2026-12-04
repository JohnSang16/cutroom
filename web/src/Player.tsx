import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { AlertCircle, Bookmark, Check, ChevronDown, Expand, Frame, Pause, Play, RotateCw, StepBack, StepForward } from 'lucide-react'
import { api, MOCK, toast, type Project } from './api'
import { fmtTC, outToSrc, type Cue, type OutSeg } from './edl'
import type { PatchFn } from './Editor'

export type Media = Pick<HTMLVideoElement, 'currentTime' | 'paused' | 'play' | 'pause' | 'playbackRate'>

/** stand-in clock for mock mode, same surface as a video element */
class FakeMedia implements Media {
  currentTime = 0
  paused = true
  playbackRate = 1
  private raf = 0
  constructor(public duration: number) {}
  play() {
    if (!this.paused) return Promise.resolve()
    this.paused = false
    let last = performance.now()
    const tick = (now: number) => {
      this.currentTime = Math.min(this.duration, this.currentTime + ((now - last) / 1000) * this.playbackRate)
      last = now
      if (this.currentTime >= this.duration) { this.paused = true; return }
      this.raf = requestAnimationFrame(tick)
    }
    this.raf = requestAnimationFrame(tick)
    return Promise.resolve()
  }
  pause() { this.paused = true; cancelAnimationFrame(this.raf) }
}

interface Props {
  p: Project
  media: MutableRefObject<Media | null>
  time: number
  playing: boolean
  duration: number
  segs: OutSeg[]
  cues: Cue[]
  onToggle: () => void
  onSeek: (t: number) => void
  safe: boolean
  onSafe: () => void
  patch: PatchFn
}

const FITS = [{ v: 1, label: 'fit' }, { v: 0.75, label: '75%' }, { v: 0.5, label: '50%' }]
const ic = { size: 16, strokeWidth: 1.5 }

export default function Player({ p, media, time, playing, duration, segs, cues, onToggle, onSeek, safe, onSafe, patch }: Props) {
  const video = useRef<HTMLVideoElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const resume = useRef(0)
  const [fit, setFit] = useState(1)
  const busy = p.status === 'processing' || p.status === 'rendering'
  const firstRun = !p.render

  useEffect(() => {
    if (!MOCK) { media.current = video.current; return }
    const prev = media.current
    const fake = new FakeMedia(duration)
    const start = Number(new URLSearchParams(location.search).get('t') || 0)
    fake.currentTime = Math.min(prev?.currentTime || start, duration)
    media.current = fake
    return () => fake.pause()
  }, [duration, media, p.render?.url])

  const seg = segs.find((g) => time >= g.os && time < g.oe)
  const cue = cues.find((c) => time >= c.s && time < c.e)
  const stop = (e: React.MouseEvent) => e.preventDefault()

  return (
    <>
      <div className="panel-head">
        <span className="panel-title">program</span>
        <span className="meta">9:16, {p.source ? `${p.source.width} × ${p.source.height}` : '1080 × 1920'}, {p.source?.fps ?? 30} fps</span>
      </div>
      <div className="monitor">
        <div className="frame-wrap" style={{ ['--fit' as string]: fit }}>
          <div ref={frame} className={`frame ${busy || p.status === 'error' ? 'is-dim' : ''}`}>
            {MOCK || !p.render ? (
              <div className="fake-frame" style={{ transform: `scale(${seg?.zoom ?? 1})` }}><div className="fake-subject" /></div>
            ) : (
              <video ref={video} src={p.render.url} playsInline preload="auto"
                onLoadedMetadata={(e) => { e.currentTarget.currentTime = resume.current }}
                onEmptied={() => { resume.current = time }} />
            )}
            {MOCK && p.render && p.captions.enabled && cue && (
              <div className={`cap cap-${p.captions.style}`} style={{ top: `${p.captions.position * 100}%` }}>{cue.text.toUpperCase()}</div>
            )}
            {safe && <SafeZones />}
            {busy && <Progress p={p} firstRun={firstRun} />}
            {p.status === 'error' && (
              <div className="frame-overlay" role="alert">
                <div className="overlay-card error-card">
                  <AlertCircle {...ic} className="neg" />
                  <b>this edit stopped</b>
                  <span>{p.error || 'something went wrong'}</span>
                  <button className="btn" onClick={() => api.render(p.id).catch((e) => toast(e.message))}><RotateCw size={14} strokeWidth={1.5} /> try again</button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <Scrub time={time} duration={duration} onSeek={onSeek} />
      <div className="transport">
        <div className="transport-side">
          <span className="tc tc-accent">{fmtTC(time)}</span>
          <label className="select">
            <select value={fit} onChange={(e) => setFit(+e.target.value)} aria-label="monitor zoom">
              {FITS.map((f) => <option key={f.v} value={f.v}>{f.label}</option>)}
            </select>
            <ChevronDown size={12} strokeWidth={1.5} />
          </label>
        </div>
        <div className="transport-mid">
          <button className="icon-btn" onMouseDown={stop} onClick={() => onSeek(time - 1 / 30)} aria-label="step back one frame" title="step back (←)"><StepBack {...ic} /></button>
          <button className="icon-btn play" onMouseDown={stop} onClick={onToggle} aria-label={playing ? 'pause' : 'play'} title="play (space)" disabled={!p.render}>
            {playing ? <Pause size={18} strokeWidth={1.5} /> : <Play size={18} strokeWidth={1.5} />}
          </button>
          <button className="icon-btn" onMouseDown={stop} onClick={() => onSeek(time + 1 / 30)} aria-label="step forward one frame" title="step forward (→)"><StepForward {...ic} /></button>
          <span className="transport-sep" />
          <button className="icon-btn" onMouseDown={stop} disabled={!p.render} aria-label="mark this frame as the cover" title="mark cover frame"
            onClick={() => patch({ cover: { ...p.cover, at: +outToSrc(time, segs).toFixed(2) } })}><Bookmark {...ic} /></button>
          <button className={`icon-btn ${safe ? 'is-on' : ''}`} onMouseDown={stop} onClick={onSafe} aria-label="safe zones" aria-pressed={safe} title="safe zones (g)"><Frame {...ic} /></button>
          <button className="icon-btn" onMouseDown={stop} onClick={() => frame.current?.requestFullscreen?.()} aria-label="fullscreen" title="fullscreen"><Expand {...ic} /></button>
        </div>
        <div className="transport-side end"><span className="tc">{fmtTC(duration)}</span></div>
      </div>
    </>
  )
}

function Scrub({ time, duration, onSeek }: { time: number; duration: number; onSeek: (t: number) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const at = (x: number) => {
    const r = ref.current!.getBoundingClientRect()
    onSeek(((x - r.left) / r.width) * duration)
  }
  const pct = duration ? (time / duration) * 100 : 0
  return (
    <div ref={ref} className="scrub" role="slider" aria-label="seek" tabIndex={-1}
      aria-valuemin={0} aria-valuemax={duration} aria-valuenow={time}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); at(e.clientX) }}
      onPointerMove={(e) => e.buttons && at(e.clientX)}>
      <div className="scrub-ticks" />
      <div className="scrub-line" />
      <div className="scrub-head" style={{ left: `${pct}%` }} />
    </div>
  )
}

function SafeZones() {
  return (
    <div className="safe" aria-hidden>
      <div className="safe-box safe-face"><span>face</span></div>
      <div className="safe-box safe-caps"><span>captions</span></div>
      <div className="safe-box safe-ui"><span>buttons</span></div>
      <div className="safe-box safe-bottom"><span>caption and handle</span></div>
    </div>
  )
}

function Progress({ p, firstRun }: { p: Project; firstRun: boolean }) {
  const steps = firstRun ? p.steps : p.steps.filter((s) => s.key === 'render')
  const done = p.steps.filter((s) => s.state === 'done').length
  return (
    <div className="frame-overlay" role="status" aria-live="polite">
      <div className="overlay-card">
        <div className="overlay-head">
          <b>{firstRun ? 'editing your take' : `rendering v${(p.render?.version ?? 0) + 1}`}</b>
          {firstRun && <span className="meta">{done}/{p.steps.length}</span>}
        </div>
        <StepList steps={steps} failed={false} />
      </div>
    </div>
  )
}

export function StepList({ steps, failed }: { steps: Project['steps']; failed: boolean }) {
  return (
    <ol className="steps">
      {steps.map((s) => {
        const st = failed && s.state === 'active' ? 'failed' : s.state ?? 'todo'
        return (
          <li key={s.key} className={`step step-${st}`}>
            <span className="step-mark">{st === 'done' && <Check size={10} strokeWidth={2.5} />}</span>
            <span>{s.label}</span>
            {st === 'active' && <span className="step-live" aria-hidden />}
          </li>
        )
      })}
    </ol>
  )
}
