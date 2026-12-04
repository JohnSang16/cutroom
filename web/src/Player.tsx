import { useEffect, useRef, type MutableRefObject } from 'react'
import { AlertCircle, Check, Pause, Play, RotateCw, ScanFace } from 'lucide-react'
import { api, MOCK, toast, type Project } from './api'
import { fmt, type Cue, type OutSeg } from './edl'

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
}

export default function Player({ p, media, time, playing, duration, segs, cues, onToggle, onSeek, safe, onSafe }: Props) {
  const video = useRef<HTMLVideoElement>(null)
  const resume = useRef(0)
  const busy = p.status === 'processing' || p.status === 'rendering'
  const firstRun = !p.render

  useEffect(() => {
    if (!MOCK) { media.current = video.current; return }
    const prev = media.current
    const fake = new FakeMedia(duration)
    const start = Number(new URLSearchParams(location.search).get('t') || 0)
    fake.currentTime = Math.min(prev ? prev.currentTime || start : start, duration)
    media.current = fake
    return () => fake.pause()
  }, [duration, media, p.render?.url])

  const seg = segs.find((g) => time >= g.os && time < g.oe)
  const cue = cues.find((c) => time >= c.s && time < c.e)

  return (
    <div className="player">
      <div className="frame-wrap">
        <div className={`frame ${busy || p.status === 'error' ? 'is-busy' : ''}`}>
          {MOCK || !p.render ? (
            <div className="fake-frame" style={{ transform: `scale(${seg?.zoom ?? 1})` }}>
              <div className="fake-subject" />
            </div>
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
            <div className="progress-overlay" role="alert">
              <div className="progress-card error-card">
                <AlertCircle size={18} className="err" />
                <b>this edit hit a snag</b>
                <span className="muted">{p.error || 'something went wrong'}</span>
                <button className="btn" onClick={() => api.render(p.id).catch((e) => toast(e.message))}><RotateCw size={13} /> try again</button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="transport">
        <button className="icon-btn play-btn" onClick={onToggle} onMouseDown={(e) => e.preventDefault()}
          aria-label={playing ? 'pause' : 'play'} disabled={!p.render}>
          {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
        </button>
        <div className="timecode tnum"><span>{fmt(time)}</span><span className="muted"> / {fmt(duration)}</span></div>
        <Scrub time={time} duration={duration} onSeek={onSeek} />
        <button className={`icon-btn ${safe ? 'is-on' : ''}`} onClick={onSafe} onMouseDown={(e) => e.preventDefault()}
          aria-label="toggle safe zones (g)" aria-pressed={safe} title="safe zones (g)">
          <ScanFace size={15} />
        </button>
      </div>
    </div>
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
      <div className="scrub-track"><div className="scrub-fill" style={{ width: `${pct}%` }} /></div>
      <div className="scrub-knob" style={{ left: `${pct}%` }} />
    </div>
  )
}

function SafeZones() {
  return (
    <div className="safe" aria-hidden>
      <div className="safe-box safe-face"><span>face</span></div>
      <div className="safe-box safe-caps"><span>captions</span></div>
      <div className="safe-box safe-ui"><span>buttons</span></div>
      <div className="safe-box safe-bottom"><span>caption + handle</span></div>
    </div>
  )
}

function Progress({ p, firstRun }: { p: Project; firstRun: boolean }) {
  const steps = firstRun ? p.steps : p.steps.filter((s) => s.key === 'render' || s.state === 'active')
  const done = p.steps.filter((s) => s.state === 'done').length
  return (
    <div className="progress-overlay" role="status" aria-live="polite">
      <div className="progress-card">
        <div className="progress-head">
          <span>{firstRun ? 'editing your reel' : `rendering v${(p.render?.version ?? 0) + 1}`}</span>
          {firstRun && <span className="muted tnum">{done}/{p.steps.length}</span>}
        </div>
        <ol className="steps">
          {steps.map((s) => (
            <li key={s.key} className={`step step-${s.state ?? 'todo'}`}>
              <span className="step-mark">{s.state === 'done' ? <Check size={11} strokeWidth={3} /> : null}</span>
              {s.label}
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}
