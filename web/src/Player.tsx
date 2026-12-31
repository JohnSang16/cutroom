import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { AlertCircle, ArrowLeftToLine, ArrowRightToLine, Camera, Check, ChevronDown, Frame, Menu, Pause, Play, RotateCw, StepBack, StepForward } from 'lucide-react'
import { api, MOCK, toast, type BrollClip, type Project, type Segment } from './api'
import { cap, directSrc, segStyle, FX_CSS, fmtTC, outToSrc, seqName, seqSettings, type Cue, type OutSeg, cutawayStyle, isRemix, pictureBox } from './edl'
import { clearLive, liveStyle, useLive, type Live } from './live'
import { RenderBar, type InOut, type PatchFn, type RunFn } from './Editor'
import { MOCK_FRAME } from './mock'
import Hooks from './Hooks'
import Transform from './Transform'
import PlainTitle from './PlainTitle'
import { brollAt, LiveMedia, type LiveEdit } from './liveplay'
import type { Selection } from './Editor'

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
  fs: boolean
  inOut: InOut
  setInOut: (v: InOut) => void
  sel: Selection
  select: (s: Selection) => void
}

const FITS = [{ v: 0.5, label: '50%' }, { v: 0.75, label: '75%' }, { v: 1, label: 'Fit' }, { v: 1.5, label: '150%' }, { v: 2, label: '200%' }, { v: 3, label: '300%' }]
const clampFit = (v: number) => Math.round(Math.min(4, Math.max(0.25, v)) * 100) / 100
const ic = { size: 15, strokeWidth: 1.5 }

export default function Player({ p, media, time, playing, duration, segs, cues, onToggle, onSeek, safe, onSafe, patch, run, fs, inOut, setInOut, sel, select }: Props) {
  const video = useRef<HTMLVideoElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const resume = useRef(0)
  const [fit, setFit] = useState(1)
  // middle mouse (wheel) drag pans the view like premiere's hand tool; view only, nothing in the edit changes
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const panDrag = useRef<{ x0: number; y0: number; px: number; py: number } | null>(null)
  useEffect(() => { if (fit <= 1) setPan({ x: 0, y: 0 }) }, [fit])
  const [preview, setPreview] = useState<string | null>(null)  // a hook variant's file instead of the edit
  const busy = p.status === 'processing' || p.status === 'rendering'
  const firstRun = p.status === 'processing' && !p.render?.url  // render is there from the start, its url only after the first edit

  // live player: the edit plays from the original recording, nothing is rendered until export
  const lp = !MOCK && !preview && !!p.source && (!isRemix(p) || !!p.clips)  // a new remix has no source until its clips are joined
  const lm = useRef<LiveMedia | null>(null)
  const [libs, setLibs] = useState<{ music: Record<string, string>; sfx: Record<string, string> }>({ music: {}, sfx: {} })
  useEffect(() => {
    if (MOCK) return
    Promise.all([api.music(), api.sfx()]).then(([m, x]) => setLibs({
      music: Object.fromEntries(m.filter((t) => t.url).map((t) => [t.slug, t.url!])),
      sfx: Object.fromEntries([...x].reverse().map((t) => [t.name, t.url])),
    })).catch(() => {})
  }, [p.music?.track, (p.sfx ?? []).length])
  const hid = new Set(p.hidden ?? [])
  const liveEdit: LiveEdit = { segs, music: p.music, musicUrl: (p.music?.track && libs.music[p.music.track]) || null,
    sfx: (p.sfx ?? []).map((x) => ({ ...x, url: libs.sfx[x.name] })),
    muteVoice: hid.has('a1') || !!(p as { mute_voice?: boolean }).mute_voice, muteMusic: hid.has('a2'), muteSfx: hid.has('a3') }
  lm.current?.update(liveEdit)
  useEffect(() => {
    if (!lp || !video.current) return
    const m = new LiveMedia(video.current, liveEdit)
    lm.current = m
    media.current = m
    return () => { m.dispose(); if (lm.current === m) lm.current = null }
  }, [lp])  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (lp) return
    if (!MOCK) { media.current = video.current; if (video.current) video.current.volume = +(localStorage.getItem('cutroom.volume') ?? 1); return }
    const prev = media.current
    const fake = new FakeMedia(duration)
    const start = Number(new URLSearchParams(location.search).get('t') || 0)
    fake.currentTime = Math.min(prev?.currentTime || start, duration)
    media.current = fake
    return () => fake.pause()
  }, [duration, media, p.render?.url, lp])

  const ss = seqSettings(p), size: [number, number] = [ss.w, ss.h]
  const seg = segs.find((g) => time >= g.os && time < g.oe)
  const live = useLive()
  const segI = seg ? segs.indexOf(seg) : -1
  const baked = segI >= 0 ? p.render?.baked?.[segI] : undefined
  const liveRaw = !MOCK && live && seg && segs[live.i] === seg ? live : null
  // moves not rendered yet: preview them as css on top of the render (base = what's baked in, cur = the clip now)
  const liveOn: Live | null = !MOCK && seg && baked ? { i: segI, base: baked, cur: { x: seg.x ?? 0, y: seg.y ?? 0, scale: seg.scale ?? 1, rotation: seg.rotation ?? 0, opacity: seg.opacity ?? 1, ...liveRaw?.cur } } : liveRaw
  useEffect(() => clearLive, [p.render?.url])  // the new render has the dragged values baked in
  useEffect(() => {
    const v = video.current
    if (v && !lp && liveOn?.cur.speed) v.playbackRate = liveOn.cur.speed / (liveOn.base.speed || 1)  // a new src resets it to 1
  }, [liveOn])
  const dStyle = lp && seg ? segStyle(p, seg, liveRaw?.cur as Partial<Segment> | undefined) : undefined
  const broll = lp && !hid.has('v3') ? brollAt(p, time) : undefined
  const cue = cues.find((c) => time >= c.s && time < c.e)
  const title = (p.titles ?? []).find((t) => time >= t.at && time < t.at + t.dur)
  // mock only: the real video is already rendered with the transform baked in
  const mseg = seg && live && segs[live.i] === seg ? { ...seg, ...live.cur } : seg
  const look = mseg && { transform: `translate(${(((mseg.x ?? 0) + ss.x) / ss.w) * 100}%, ${(((mseg.y ?? 0) + ss.y) / ss.h) * 100}%) scale(${(ss.punch_ins ? mseg.zoom ?? 1 : 1) * (mseg.scale ?? 1) * ss.scale}) rotate(${mseg.rotation ?? 0}deg)`,
    opacity: mseg.opacity ?? 1, filter: `saturate(${mseg.saturation ?? 1}) sepia(${Math.max(0, mseg.temperature ?? 0) / 300}) ${(mseg.effects ?? []).map((e) => FX_CSS[e]).join(' ')}`, objectFit: mseg.fit === 'fit' ? 'contain' as const : 'cover' as const }
  const stop = (e: React.MouseEvent) => e.preventDefault()
  const stage = useRef<HTMLDivElement>(null)
  // ctrl/cmd + wheel (and trackpad pinch) zooms the monitor, like premiere; plain wheel pans when zoomed in
  useEffect(() => {
    const el = stage.current
    if (!el) return
    const wheel = (e: WheelEvent) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); setFit((f) => clampFit(f * Math.exp(-e.deltaY / 200))) } }
    let base = 1
    const gs = (e: Event) => { e.preventDefault(); setFit((f) => (base = f)) }
    const gc = (e: Event) => { e.preventDefault(); setFit(clampFit(base * (e as unknown as { scale: number }).scale)) }
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('gesturestart', gs); el.addEventListener('gesturechange', gc)
    return () => { el.removeEventListener('wheel', wheel); el.removeEventListener('gesturestart', gs); el.removeEventListener('gesturechange', gc) }
  }, [])

  const setCover = () => patch({ cover: { ...p.cover, at: +outToSrc(time, segs).toFixed(2) } })

  return (
    <>
      <div className="mon-head">
        <span className="ph-t">{preview ? 'Hook preview' : `Program: ${seqName(p)}`}</span>
        <Menu size={13} strokeWidth={1.5} className="muted" />
      </div>
      <Hooks p={p} patch={patch} preview={preview} setPreview={(u) => { setPreview(u); if (u) setTimeout(() => { resume.current = 0; video.current?.play()?.catch(() => {}) }, 50) }} />
      <div ref={stage} className={`stage ${fs ? 'fs' : ''} ${fit > 1 ? 'zoomed' : ''}`} onClick={(e) => e.target === e.currentTarget && sel && select(null)} onDoubleClick={(e) => e.currentTarget === document.fullscreenElement && document.exitFullscreen()}
        onPointerDownCapture={(e) => {
          if (e.button !== 1) return
          e.preventDefault(); e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId)
          panDrag.current = { x0: e.clientX, y0: e.clientY, px: pan.x, py: pan.y }
        }}
        onPointerMove={(e) => { const d = panDrag.current; if (d) setPan({ x: d.px + e.clientX - d.x0, y: d.py + e.clientY - d.y0 }) }}
        onPointerUp={() => { panDrag.current = null }}
        onAuxClick={(e) => e.preventDefault()}
        onMouseDown={(e) => { if (e.button === 1) e.preventDefault() }}>
        <div ref={frame} className={`frame ${(busy && firstRun) || p.status === 'error' ? 'is-dim' : ''}`} style={{ ['--fit' as string]: fit, translate: `${pan.x}px ${pan.y}px`, ['--ar' as string]: ss.w / ss.h }}
          onClick={() => seg && !preview && select({ kind: 'segment', i: segs.indexOf(seg) })}>
          <div className="clipbox">
          {MOCK ? (
            <img className="mock-frame" src={MOCK_FRAME} alt="" style={look || undefined} />
          ) : !lp && !p.render?.url ? <div className="frame-empty" /> : (
            <video ref={video} src={lp ? directSrc(p) : preview ?? p.render!.url} playsInline preload="auto" style={dStyle ?? (liveOn && !preview ? liveStyle(liveOn, seg!, size) : undefined)}
              onLoadedMetadata={(e) => { if (lp && lm.current) lm.current.currentTime = resume.current; else e.currentTarget.currentTime = resume.current }}
              onEmptied={() => { resume.current = time }} />
          )}
          {broll && <Broll key={`${broll.file}${broll.at}`} p={p} b={broll} time={time} playing={playing} />}
          </div>
          {MOCK && title?.behind && <div className="mock-behind">{title.text}</div>}
          {MOCK && title && !title.behind && <div className="mock-title">{title.text}</div>}
          {!preview && !p.hidden?.includes('v2') && (p.titles ?? []).map((t, i) => time >= t.at && time < t.at + t.dur && (
            <PlainTitle key={i} t={t} frame={frame} size={size} show {...(t.style === 'plain' ? {} : t.style ? { className: `look-host look-${t.style}`, children: <span>{t.text}</span> } : { y0: 150 / 1920, className: 'head-host', children: <span className="head-box">{t.text}</span> })} onDelete={() => patch({ titles: (p.titles ?? []).filter((_, j) => j !== i) })} onCommit={(part) => patch({ titles: (p.titles ?? []).map((o, j) => (j === i ? { ...o, ...part } : o)) })} />
          ))}
          {safe && <SafeZones />}
          {(lp || p.render) && p.captions.enabled && cue && !busy && (
            <PlainTitle t={{ text: cue.text, x: p.captions.x ?? 0, y: p.captions.y ?? 0, scale: p.captions.scale ?? 1, rotation: p.captions.rotation ?? 0 }}
              frame={frame} size={size} show y0={p.captions.position} base={(CAP_PX[p.captions.style] ?? CAP_PX.bold)[0]} className={`cap-host cap-${p.captions.style}`}
              onSelect={() => select({ kind: 'cue', i: Math.max(0, cues.indexOf(cue)) })}
              onCommit={(part) => patch({ captions: { ...p.captions, ...(part.x != null ? { x: part.x } : {}), ...(part.y != null ? { y: part.y } : {}), ...(part.scale != null ? { scale: part.scale } : {}), ...(part.rotation != null ? { rotation: part.rotation } : {}) } })}>
              <CapWords p={p} cue={cue} time={time} />
            </PlainTitle>
          )}
          {busy && <Progress p={p} firstRun={firstRun} run={run} />}
          {seg && !preview && sel?.kind === 'segment' && segs[sel.i] === seg && (
            <Transform size={size} src={p.source ? [pictureBox(p, seg.s).w, pictureBox(p, seg.s).h] : undefined} g={seg} i={sel.i} frame={frame} onCommit={(part) => patch({ segments: p.segments.map((s, j) => ((sel.many ?? [sel.i]).includes(j) ? { ...s, ...part } : s)) })} />
          )}
          {p.status === 'error' && (
            <div className="frame-overlay" role="alert">
              <div className="overlay-card">
                <AlertCircle size={16} strokeWidth={1.5} className="neg" />
                <b>This edit stopped</b>
                <span>{p.error || 'Something went wrong'}</span>
                <button className="pill outline" onClick={() => (p.remix_job ? api.retry : api.render)(p.id).catch((e) => toast(e.message))}><RotateCw size={13} strokeWidth={1.5} />Try again</button>
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="mon-bar">
        <span className="tc tc-now">{fmtTC(time)}</span>
        <label className="pop pop-select">
          <select value={fit} onChange={(e) => { setFit(+e.target.value); setPan({ x: 0, y: 0 }) }} aria-label="Monitor zoom">
            {!FITS.some((f) => f.v === fit) && <option value={fit}>{Math.round(fit * 100)}%</option>}
            {FITS.map((f) => <option key={f.v} value={f.v}>{f.label}</option>)}
          </select>
          <ChevronDown size={13} strokeWidth={1.5} />
        </label>
        <span style={{ flex: 1 }} />
        <span className="meta-s">{ss.fps} fps, {ss.w} x {ss.h}</span>
        <span className="tc tc-total">{fmtTC(duration)}</span>
      </div>
      <Scrub time={time} duration={duration} onSeek={onSeek} inOut={inOut} />
      <div className="transport">
        <div className="l">
          <button className={`ib ${safe ? 'on' : ''}`} onMouseDown={stop} onClick={onSafe} aria-label="Safe zones" aria-pressed={safe} title="Safe zones (G)"><Frame {...ic} /></button>
        </div>
        <button className="ib glyph" onMouseDown={stop} onClick={() => setInOut({ ...inOut, i: time })} aria-label="Mark in" title="Mark in (I)">{'{'}</button>
        <button className="ib glyph" onMouseDown={stop} onClick={() => setInOut({ ...inOut, o: time })} aria-label="Mark out" title="Mark out (O)">{'}'}</button>
        <span className="tsep" />
        <button className="ib" onMouseDown={stop} onClick={() => onSeek(inOut.i ?? 0)} aria-label="Go to in" title="Go to in"><ArrowLeftToLine {...ic} /></button>
        <button className="ib" onMouseDown={stop} onClick={() => onSeek(time - 1 / 30)} aria-label="Step back one frame" title="Step back (←)"><StepBack {...ic} /></button>
        <button className="ib play" onMouseDown={stop} onClick={onToggle} aria-label={playing ? 'Pause' : 'Play'} title="Play (space)" disabled={!p.render}>
          {playing ? <Pause size={15} strokeWidth={1.5} fill="currentColor" /> : <Play size={15} strokeWidth={1.5} fill="currentColor" />}
        </button>
        <button className="ib" onMouseDown={stop} onClick={() => onSeek(time + 1 / 30)} aria-label="Step forward one frame" title="Step forward (→)"><StepForward {...ic} /></button>
        <button className="ib" onMouseDown={stop} onClick={() => onSeek(inOut.o ?? duration)} aria-label="Go to out" title="Go to out"><ArrowRightToLine {...ic} /></button>
        <span className="tsep" />
        <button className="ib" onMouseDown={stop} disabled={!p.render} onClick={setCover} aria-label="Use this frame as the cover" title="Use this frame as the cover"><Camera {...ic} /></button>
        <div className="r">
          {(inOut.i != null || inOut.o != null) && <button className="pill ghost sm" onMouseDown={stop} onClick={() => setInOut({ i: null, o: null })}>Clear in and out</button>}
        </div>
      </div>
    </>
  )
}

export function Scrub({ time, duration, onSeek, inOut }: { time: number; duration: number; onSeek: (t: number) => void; inOut?: InOut }) {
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
      {inOut && (inOut.i != null || inOut.o != null) && duration > 0 && (
        <div className="inout" style={{ left: `${((inOut.i ?? 0) / duration) * 100}%`, right: `${100 - ((inOut.o ?? duration) / duration) * 100}%` }} />
      )}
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
  const steps = firstRun ? p.steps : p.steps.filter((s) => (p.status === 'processing' ? s.state === 'active' : s.key === 'render'))
  const done = p.steps.filter((s) => s.state === 'done').length
  const [off, setOff] = useState({ x: 0, y: 0 })  // drag the re-render card out of the way
  const drag = (e: React.PointerEvent) => {
    if (firstRun || (e.target as Element).closest('button')) return
    const s = { x: e.clientX - off.x, y: e.clientY - off.y }
    const move = (ev: PointerEvent) => setOff({ x: ev.clientX - s.x, y: ev.clientY - s.y })
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up) }
    addEventListener('pointermove', move); addEventListener('pointerup', up)
  }
  return (
    <div className={`frame-overlay ${firstRun ? '' : 'top'}`} role="status" aria-live="polite">
      <div className="overlay-card" onPointerDown={drag} style={firstRun ? undefined : { translate: `${off.x}px ${off.y}px`, cursor: 'grab' }}>
        <div className="overlay-head">
          <span>{isRemix(p) && p.status === 'processing' ? 'Building your reel' : firstRun ? 'Editing your take' : `Rendering v${(p.render?.version ?? 0) + 1}`}</span>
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

// render.CAPTION_STYLES: font px at 1920 tall and stroke, so the box matches the baked caption
const CAP_PX: Record<string, [number, number]> = { bold: [92, 8], punchy: [96, 0], gus: [96, 0], pixel: [64, 0], regular: [52, 0], clean: [60, 0], premiere: [64, 0] }

/** the caption words with the active word highlighted. */
function CapWords({ p, cue, time }: { p: Project; cue: Cue; time: number }) {
  const c = p.captions
  const words = (c.style === 'bold' || c.style === 'clean' ? cue.text.toUpperCase() : cue.text.toLowerCase()).split(/\s+/)
  const on = c.active_word ? Math.max(0, (cue.at ?? []).filter((t) => t <= time).length - 1) : -1
  return <>{words.map((w, i) => <span key={i} style={i === on ? { color: c.highlight ?? '#ffd400' } : undefined}>{w}{i < words.length - 1 ? ' ' : ''}</span>)}</>
}

/** a b-roll clip drawn over the frame, kept in step with the playhead (full frame; the render's split top card is export only) */
function Broll({ p, b, time, playing }: { p: Project; b: BrollClip; time: number; playing: boolean }) {
  const v = useRef<HTMLVideoElement>(null)
  const own = b.src != null  // a cutaway to the reel's own footage
  const src = own ? directSrc(p) : `/media/broll/${b.file}`
  const want = (own ? b.src! : b.in ?? 0) + (time - b.at)
  useEffect(() => {
    const el = v.current
    if (!el) return
    if (Math.abs(el.currentTime - want) > 0.25) el.currentTime = want
    if (playing && el.paused) el.play().catch(() => {})
    if (!playing && !el.paused) el.pause()
  })
  const style: React.CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', zIndex: 1 }
  if (own) return <div style={{ ...style, overflow: 'hidden' }}><video ref={v} src={src} muted playsInline preload="auto" style={cutawayStyle(p, b)} /></div>
  return /\.(png|jpe?g|webp|gif|heic)$/i.test(b.file) ? <img src={src} alt="" style={style} /> : <video ref={v} src={src} muted playsInline preload="auto" style={style} />
}
