import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { AlertCircle, ArrowLeftToLine, ArrowRightToLine, Camera, Check, ChevronDown, Frame, Maximize, Pause, Play, RotateCw, StepBack, StepForward } from 'lucide-react'
import { api, MOCK, toast, type Project } from './api'
import { cap, fmtTC, outToSrc, seqName, type Cue, type OutSeg } from './edl'
import { RenderBar, type PatchFn, type RunFn } from './Editor'
import { MOCK_FRAME } from './mock'
import Hooks from './Hooks'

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
  run: RunFn
}

const FITS = [{ v: 1, label: 'Fit' }, { v: 0.75, label: '75%' }, { v: 0.5, label: '50%' }]
const ic = { size: 15, strokeWidth: 1.5 }

export default function Player({ p, media, time, playing, duration, segs, cues, onToggle, onSeek, safe, onSafe, patch, run }: Props) {
  const video = useRef<HTMLVideoElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const resume = useRef(0)
  const [fit, setFit] = useState(1)
  const [preview, setPreview] = useState<string | null>(null)  // a hook variant's file instead of the edit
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

  const setCover = () => patch({ cover: { ...p.cover, at: +outToSrc(time, segs).toFixed(2) } })
  const capStyle = { top: `${p.captions.position * 100}%` }

  return (
    <>
      <div className="mon-head">
        <span className="meta">{preview ? 'Hook preview' : seqName(p)}</span>
      </div>
      <Hooks p={p} patch={patch} preview={preview} setPreview={(u) => { setPreview(u); if (u) setTimeout(() => { resume.current = 0; video.current?.play()?.catch(() => {}) }, 50) }} />
      <div className="stage">
        <span className="ptag"><i className="dot" />Program</span>
        <span className="res">{p.source ? `${p.source.width} x ${p.source.height}` : '1080 x 1920'}, {p.source?.fps ?? 30} fps</span>
        <div ref={frame} className={`frame ${busy || p.status === 'error' ? 'is-dim' : ''}`} style={{ ['--fit' as string]: fit }}>
          {MOCK ? (
            <img className="mock-frame" src={MOCK_FRAME} alt="" style={{ transform: `scale(${1.12 * (seg?.zoom ?? 1)})` }} />
          ) : !p.render?.url ? <div className="frame-empty" /> : (
            <video ref={video} src={preview ?? p.render.url} playsInline preload="auto"
              onLoadedMetadata={(e) => { e.currentTarget.currentTime = resume.current }}
              onEmptied={() => { resume.current = time }} />
          )}
          {safe && <SafeZones />}
          {MOCK && p.render && p.captions.enabled && cue && (
            <div className={`cap cap-${p.captions.style}`} style={capStyle}>{p.captions.style === 'bold' ? cue.text.toUpperCase() : cue.text}</div>
          )}
          {busy && <Progress p={p} firstRun={firstRun} run={run} />}
          {p.status === 'error' && (
            <div className="frame-overlay" role="alert">
              <div className="overlay-card">
                <AlertCircle size={16} strokeWidth={1.5} className="neg" />
                <b>This edit stopped</b>
                <span>{p.error || 'Something went wrong'}</span>
                <button className="pill outline" onClick={() => api.render(p.id).catch((e) => toast(e.message))}><RotateCw size={13} strokeWidth={1.5} />Try again</button>
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="mon-bar">
        <span className="tc tc-now">{fmtTC(time)}</span>
        <label className="pop pop-select">
          <select value={fit} onChange={(e) => setFit(+e.target.value)} aria-label="Monitor zoom">
            {FITS.map((f) => <option key={f.v} value={f.v}>{f.label}</option>)}
          </select>
          <ChevronDown size={13} strokeWidth={1.5} />
        </label>
        <span style={{ flex: 1 }} />
        <span className="tc tc-total">{fmtTC(duration)}</span>
      </div>
      <Scrub time={time} duration={duration} onSeek={onSeek} />
      <div className="transport">
        <div className="l">
          <button className={`ib ${safe ? 'on' : ''}`} onMouseDown={stop} onClick={onSafe} aria-label="Safe zones" aria-pressed={safe} title="Safe zones (G)"><Frame {...ic} /></button>
        </div>
        <button className="ib" onMouseDown={stop} onClick={() => onSeek(0)} aria-label="Go to start" title="Go to start"><ArrowLeftToLine {...ic} /></button>
        <button className="ib" onMouseDown={stop} onClick={() => onSeek(time - 1 / 30)} aria-label="Step back one frame" title="Step back (←)"><StepBack {...ic} /></button>
        <button className="ib play" onMouseDown={stop} onClick={onToggle} aria-label={playing ? 'Pause' : 'Play'} title="Play (space)" disabled={!p.render}>
          {playing ? <Pause size={15} strokeWidth={1.5} fill="currentColor" /> : <Play size={15} strokeWidth={1.5} fill="currentColor" />}
        </button>
        <button className="ib" onMouseDown={stop} onClick={() => onSeek(time + 1 / 30)} aria-label="Step forward one frame" title="Step forward (→)"><StepForward {...ic} /></button>
        <button className="ib" onMouseDown={stop} onClick={() => onSeek(duration)} aria-label="Go to end" title="Go to end"><ArrowRightToLine {...ic} /></button>
        <div className="r">
          <button className="ib" onMouseDown={stop} disabled={!p.render} onClick={setCover} aria-label="Use this frame as the cover" title="Use this frame as the cover"><Camera {...ic} /></button>
          <button className="ib" onMouseDown={stop} onClick={() => frame.current?.requestFullscreen?.()} aria-label="Fullscreen" title="Fullscreen"><Maximize {...ic} /></button>
        </div>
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
    <div ref={ref} className="ruler" role="slider" aria-label="Seek" tabIndex={-1}
      aria-valuemin={0} aria-valuemax={duration} aria-valuenow={time}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); at(e.clientX) }}
      onPointerMove={(e) => e.buttons && at(e.clientX)}>
      <div className="ticks" />
      <div className="track" />
      <div className="fill" style={{ width: `${pct}%` }} />
      <div className="knob" style={{ left: `${pct}%` }} />
    </div>
  )
}

function SafeZones() {
  return (
    <div className="safe" aria-hidden>
      <div className="safe-box safe-face"><span>Face</span></div>
      <div className="safe-box safe-caps"><span>Captions</span></div>
      <div className="safe-box safe-ui"><span>Buttons</span></div>
      <div className="safe-box safe-bottom"><span>Caption and handle</span></div>
    </div>
  )
}

function Progress({ p, firstRun, run }: { p: Project; firstRun: boolean; run: RunFn }) {
  const steps = firstRun ? p.steps : p.steps.filter((s) => s.key === 'render')
  const done = p.steps.filter((s) => s.state === 'done').length
  return (
    <div className="frame-overlay" role="status" aria-live="polite">
      <div className="overlay-card">
        <div className="overlay-head">
          <span>{firstRun ? 'Editing your take' : `Rendering v${(p.render?.version ?? 0) + 1}`}</span>
          {firstRun && <span className="meta">{done}/{p.steps.length}</span>}
        </div>
        {firstRun || p.status !== 'rendering' ? <StepList steps={steps} failed={false} /> : <RenderBar p={p} run={run} />}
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
            <span>{cap(s.label)}</span>
            {st === 'active' && <span className="step-live" aria-hidden />}
          </li>
        )
      })}
    </ol>
  )
}
