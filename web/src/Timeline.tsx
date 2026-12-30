import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Copy, Eye, EyeOff, Lock, LockOpen, Magnet, MousePointer2, Pencil, Scissors, Trash2, ZoomIn, ZoomOut } from 'lucide-react'
import { api, brollUrl, coverUrl, thumbUrl, type Note, type NoteTrack, type Project } from './api'
import { cap, fmtShort, fmtTC, outSegments as outSegmentsOf, seqName, splitAt, type Cue, type OutWord } from './edl'
import type { InOut, PanelProps, Selection } from './Editor'
import CoverPanel from './tools/CoverPanel'
import { openSeqSettings } from './SeqSettings'

interface Props extends PanelProps {
  ow: OutWord[]; cues: Cue[]; duration: number; sel: Selection; select: (s: Selection) => void; hidden?: boolean; inOut: InOut
}

const STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60]
const PAD = 1.5  // the timeline scrolls to 1.5x the sequence, empty space after the end like premiere
const TRACK_OFF = ['v3', 'v2', 'v1', 'a1', 'a3'] as const  // server render.TRACK_OFF
const TRACKS: { id: string; name: string; sw: string; on?: boolean }[] = [
  { id: 'c1', name: 'Captions', sw: '#4b5a82' },
  { id: 'v3', name: 'B-roll', sw: '#3f7479' },
  { id: 'v2', name: 'Titles', sw: '#7a5a9a' },
  { id: 'v1', name: 'Video', sw: '#4a6a88', on: true },
  { id: 'a1', name: 'Voice', sw: '#6f9fd0', on: true },
  { id: 'a2', name: 'Music', sw: '#8e8fb8' },
  { id: 'a3', name: 'SFX', sw: '#9a8f78' },
]
export const NOTE_TRACKS: NoteTrack[] = ['video', 'broll', 'captions', 'voice', 'music', 'sfx', 'cover']
type Draft = { id?: string; at: number; track: NoteTrack; top: number }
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
  const { p, segs, ow, cues, time, duration, seek, sel, select, patch, inOut } = props
  const scroller = useRef<HTMLDivElement>(null)
  const [tab, setTab] = useState<'seq' | 'cover'>('seq')
  const [menu, setMenu] = useState(new URLSearchParams(location.search).has('seqs'))
  const [width, setWidth] = useState(800)
  const saved = useMemo(() => JSON.parse(localStorage.getItem(`cutroom.view.${p.id}`) || '{}') as { zoom?: number; start?: number }, [p.id])
  const [zoom, setZoom] = useState(() => Math.max(1, Number(new URLSearchParams(location.search).get('z')) || saved.zoom || PAD))  // PAD: the clip fills the view
  const [locked, setLocked] = useState<Record<string, boolean>>({})
  const [start, setStart] = useState(saved.start ?? 0)  // left edge of the visible window, 0..1 of the scroll range (the one source of truth)
  const [snap, setSnap] = useState(localStorage.getItem('cutroom.snap') !== '0')
  const [names, setNames] = useState<Record<string, string>>(() => JSON.parse(localStorage.getItem('cutroom.tracknames') || '{}'))
  const [renaming, setRenaming] = useState<string | null>(null)
  const [vk, setVk] = useState(1), [ak, setAk] = useState(1)  // video / audio track height multipliers (right side bars)
  const hidden = new Set(p.hidden ?? [])
  const toggleHidden = (id: string) => patch({ hidden: hidden.has(id) ? [...hidden].filter((t) => t !== id) : [...hidden, id] })
  const rename = (id: string, v: string) => {
    const n = { ...names, [id]: v.trim() }
    if (!v.trim()) delete n[id]
    setNames(n); localStorage.setItem('cutroom.tracknames', JSON.stringify(n)); setRenaming(null)
  }
  useEffect(() => { localStorage.setItem(`cutroom.view.${p.id}`, JSON.stringify({ zoom, start })) }, [p.id, zoom, start])
  const view = useRef({ a: 0, b: 1 })
  const writing = useRef(false)  // our own scrollLeft write, so its scroll event isn't read back
  const barDrag = useRef(false)  // while the zoom bar is held, the playhead doesn't pull the view
  const maxZ = Math.max(12, duration / 4) * PAD  // zoom in to about 4 visible seconds, whatever the length
  const MIN_Z = 1  // all the way out: the whole scroll range, the clip plus the empty space after it
  const [tool, setTool] = useState<'select' | 'blade'>('select')
  const [marq, setMarq] = useState<{ a: number; b: number } | null>(null)  // shift-drag range, in seconds
  const lastVol = useRef(p.music.volume || 0.12)
  const sfx = p.sfx ?? []
  const notes = p.notes ?? []
  const [draft, setDraft] = useState<Draft | null>(null)
  const hover = useRef<NoteTrack>('video')
  const lanesRef = useRef<HTMLDivElement>(null)
  const laneTop = (track: NoteTrack) => (lanesRef.current?.querySelector<HTMLElement>(`[data-track="${track}"]`)?.offsetTop ?? 28)
  // the composer opens on its track row, nudged up so it never runs off the bottom of the timeline
  const openDraft = (d: Omit<Draft, 'top'>) => { setTab('seq'); setDraft({ ...d, top: Math.max(0, Math.min(laneTop(d.track) + 4, (lanesRef.current?.clientHeight ?? 300) - 142)) }) }
  const saveNotes = (next: Note[]) => { setDraft(null); patch({ notes: next }) }

  // N drops a note at the playhead on the track row under the pointer
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'n' || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return
      e.preventDefault()
      openDraft({ at: time, track: hover.current })
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })

  // V selection tool, B blade tool (after openreel-video, MIT, Augani)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || (e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return
      const k = e.key.toLowerCase()
      if ((e.metaKey || e.ctrlKey) && k !== 'a') return
      if (k === '=' || k === '+') zoomAt(0.5, 1.4)
      if (k === '-' || k === '_') zoomAt(0.5, 1 / 1.4)
      if (k === '\\') setRange(0, 1 / PAD)  // fit the whole sequence
      if (k === 'v') setTool('select')
      if (k === 'b') setTool('blade')
      if (k === 'a' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); selectClips(segs.map((_, i) => i)) }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })

  /** drag a clip's left or right edge to trim it (capcut / premiere ripple trim): the later clips follow */
  const [trim, setTrim] = useState<{ i: number; side: 'l' | 'r'; s: number; e: number; x0: number } | null>(null)
  const room = (t: number): [number, number] => {  // how far a clip's edges can go: its own file inside a joined source
    const c = p.clips?.find((c) => t >= c.s && t < c.e)
    return c ? [c.s, c.e] : [0, p.source?.duration ?? Infinity]
  }
  const trimDown = (i: number, side: 'l' | 'r') => (e: React.PointerEvent) => {
    if (locked.v1 || e.button) return
    e.stopPropagation(); e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId)
    setTrim({ i, side, s: p.segments[i].s, e: p.segments[i].e, x0: e.clientX })
  }
  const trimMove = (e: React.PointerEvent) => {
    if (!trim || !e.buttons) return
    const g = p.segments[trim.i], [lo, hi] = room((g.s + g.e) / 2), sp = Math.min(4, Math.max(0.25, g.speed || 1)), d = ((e.clientX - trim.x0) / pps) * sp
    if (trim.side === 'l') setTrim({ ...trim, s: +Math.min(g.e - 0.1, Math.max(lo, g.s + d)).toFixed(3) })
    else setTrim({ ...trim, e: +Math.max(g.s + 0.1, Math.min(hi, g.e + d)).toFixed(3) })
  }
  const trimUp = (e: React.PointerEvent) => {
    e.stopPropagation()
    if (trim) {
      const g = p.segments[trim.i]
      if (trim.s !== g.s || trim.e !== g.e) patch({ segments: p.segments.map((x, j) => (j === trim.i ? { ...x, s: trim.s, e: trim.e } : x)) })
    }
    setTrim(null)
  }
  const vsegs = useMemo(() => (trim ? outSegmentsOf(p.segments.map((x, j) => (j === trim.i ? { ...x, s: trim.s, e: trim.e } : x))) : segs), [trim, p.segments, segs])

  /** blade: split clip i at the clicked output time into two clips with the same look */
  const blade = (i: number) => (e: React.MouseEvent) => {
    e.stopPropagation()
    if (locked.v1) return
    const next = splitAt(p.segments, segs, i, snapT((e.clientX - lanesRef.current!.getBoundingClientRect().left) / pps))
    if (next) patch({ segments: next })
  }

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
      const r = el.getBoundingClientRect()
      zoomAt((e.clientX - r.left) / r.width, e.deltaY < 0 ? 1.12 : 1 / 1.12)
    }
    const onScroll = () => {  // trackpad / shift+wheel scrolling the lanes directly
      if (writing.current) return
      setStart(el.scrollLeft / Math.max(1, el.scrollWidth))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('scroll', onScroll)
    return () => { ro.disconnect(); el.removeEventListener('wheel', onWheel); el.removeEventListener('scroll', onScroll) }
  }, [tab])

  const pps = duration ? (width / (duration * PAD)) * zoom : 10
  // premiere's zoom scrollbar: the visible window is [a, b] of the whole sequence; zoom = 1 / (b - a)
  const span0 = Math.min(1, 1 / zoom)
  const a = Math.max(0, Math.min(1 - span0, start)), b = a + span0
  view.current = { a, b }
  const setRange = (na: number, nb: number) => {
    const span = Math.min(1, Math.max(1 / maxZ, nb - na))
    setZoom(1 / span)
    setStart(Math.max(0, Math.min(1 - span, na)))
  }
  function zoomAt(f: number, k: number) {  // f: 0..1 across the visible window, kept under the cursor
    const { a, b } = view.current, at = a + f * (b - a)
    const span = Math.min(1, Math.max(1 / maxZ, (b - a) / k))
    setRange(at - f * span, at - f * span + span)
  }
  const inner = Math.max(width, duration * PAD * pps)
  const x = (t: number) => t * pps
  useLayoutEffect(() => {  // the view drives the lanes' scroll, same frame as the zoom
    const el = scroller.current, want = Math.round(a * inner)
    if (el && Math.abs(el.scrollLeft - want) > 0.5) { writing.current = true; el.scrollLeft = want; requestAnimationFrame(() => { writing.current = false }) }
  }, [a, inner])

  useEffect(() => {  // keep the playhead in view when it moves (not while the zoom bar is held)
    if (barDrag.current || !inner) return
    const f = x(time) / inner
    if (f < a || f > b - 0.02) setStart(Math.max(0, f - (b - a) * 0.1))
  }, [time])

  const step = STEPS.find((s) => s * pps >= 90) ?? 60
  const labels: number[] = []
  for (let t = 0; t <= Math.max(duration, inner / pps) + 0.001; t += step) labels.push(t)

  const speaking = useMemo(() => (t: number) => ow.some((w) => t >= w.os && t <= w.oe), [ow])
  const voicePath = useMemo(() => wave(420, 34, (f) => (speaking(f * duration) ? 1 : 0.06)), [speaking, duration])
  const musicPath = useMemo(() => wave(300, 24, (f) => (0.6 + 0.4 * Math.sin(f * Math.PI * 3)) * (p.music.duck && speaking(f * duration) ? 0.5 : 1)),
    [speaking, duration, p.music.duck])
  const volY = 88 - Math.min(1, p.music.volume / 0.25) * 60

  const edges = useMemo(() => [0, duration, ...segs.flatMap((g) => [g.os, g.oe]), ...(p.titles ?? []).flatMap((t) => [t.at, t.at + t.dur]),
    ...(p.broll ?? []).flatMap((b) => [b.at, b.at + (b.dur ?? 2)]), ...(p.markers ?? []).map((m) => m.at), ...[inOut.i, inOut.o].filter((v): v is number => v != null)],
  [segs, p.titles, p.broll, p.markers, inOut.i, inOut.o, duration])
  const snapT = (t: number) => {  // magnet on: within 8px of an edge, land on it
    if (!snap) return t
    const e = edges.reduce((b, v) => (Math.abs(v - t) < Math.abs(b - t) ? v : b), Infinity)
    return Math.abs(e - t) * pps <= 8 ? e : t
  }
  const seekAt = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    seek(snapT((e.clientX - r.left) / pps))
  }
  const drag = {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      const el = e.target as HTMLElement
      if (el.closest('.note-pop, .pin')) return
      const lane = el.closest<HTMLElement>('[data-track]')
      if (e.altKey && lane) {
        e.preventDefault()
        const r = e.currentTarget.getBoundingClientRect()
        openDraft({ at: Math.max(0, Math.min(duration, (e.clientX - r.left) / pps)), track: lane.dataset.track as NoteTrack })
        return
      }
      if (e.shiftKey && !el.closest('.vclip')) { e.currentTarget.setPointerCapture(e.pointerId); const t = tAt(e); setMarq({ a: t, b: t }); return }
      if (el.closest('.c')) return
      e.currentTarget.setPointerCapture(e.pointerId)
      select(null)
      seekAt(e)
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-track]')?.dataset.track
      if (t) hover.current = t as NoteTrack
      if (e.buttons && e.currentTarget.hasPointerCapture(e.pointerId)) { if (marq) setMarq({ ...marq, b: tAt(e) }); else seekAt(e) }
    },
    onPointerUp: () => {
      if (!marq) return
      const [a, b] = [Math.min(marq.a, marq.b), Math.max(marq.a, marq.b)]
      setMarq(null)
      selectClips(segs.flatMap((g, i) => (g.oe > a && g.os < b ? [i] : [])))
    },
  }
  const tAt = (e: React.PointerEvent<HTMLDivElement>) => Math.max(0, Math.min(duration, (e.clientX - e.currentTarget.getBoundingClientRect().left) / pps))
  /** multi-select clips: Cmd+A, shift-click, shift-drag across the lanes */
  const selectClips = (is: number[]) => { if (is.length && !locked.v1) select({ kind: 'segment', i: is[0], many: is.length > 1 ? is : undefined }) }
  const many = new Set(sel?.kind === 'segment' ? sel.many ?? [sel.i] : [])
  const pick = (track: string, s: Selection) => (e: React.MouseEvent) => {
    e.stopPropagation()
    if (locked[track] || e.altKey) return
    if (e.shiftKey && s?.kind === 'segment' && sel?.kind === 'segment') {
      const next = many.has(s.i) ? [...many].filter((x) => x !== s.i) : [...many, s.i].sort((a, b) => a - b)
      return next.length ? select({ kind: 'segment', i: next.includes(sel.i) ? sel.i : next[0], many: next.length > 1 ? next : undefined }) : select(null)
    }
    select(s)
  }
  const isSel = (kind: string, i: number) => sel?.kind === kind && sel.i === i
  const activeCue = cues.findIndex((c) => time >= c.s && time < c.e)
  const strip = p.render ? `url("${coverUrl(p)}")` : undefined

  return (
    <section className="panel tl" aria-label="Timeline" hidden={props.hidden}>
      <div className="tlmain">
        <div className="tl-head">
          <div className="ptabs" role="tablist">
            <button role="tab" aria-selected={tab === 'seq'} aria-haspopup="menu" aria-expanded={menu} className={`seq-tab ${tab === 'seq' ? 'on' : ''}`}
              onClick={() => (tab === 'seq' ? setMenu((m) => !m) : setTab('seq'))} title="Switch sequence">
              {seqName(p)}<ChevronDown size={12} strokeWidth={1.5} />
            </button>
            <button role="tab" aria-selected={tab === 'cover'} className={tab === 'cover' ? 'on' : ''} onClick={() => setTab('cover')}>Cover</button>
          </div>
          {menu && <SeqMenu {...props} onClose={() => setMenu(false)} />}
          <span className="tc tc-now">{fmtTC(time)}</span>
          {tab === 'seq' && (
            <div className="tl-tools" role="radiogroup" aria-label="Timeline tool">
              <button className={`ib ${tool === 'select' ? 'lit' : ''}`} role="radio" aria-checked={tool === 'select'} aria-label="Selection tool" title="Selection tool (V)" onClick={() => setTool('select')}><MousePointer2 {...sm} /></button>
              <button className={`ib ${tool === 'blade' ? 'lit' : ''}`} role="radio" aria-checked={tool === 'blade'} aria-label="Blade tool" title="Blade tool (B): click a video clip to split it" onClick={() => setTool('blade')}><Scissors {...sm} /></button>
              <button className={`ib ${snap ? 'lit' : ''}`} aria-pressed={snap} aria-label="Snap" title="Snap: the playhead and cuts stick to clip edges, markers and in/out"
                onClick={() => { localStorage.setItem('cutroom.snap', snap ? '0' : '1'); setSnap(!snap) }}><Magnet {...sm} /></button>
              <span className="meta-s">{segs.length} clips</span>
            </div>
          )}
          {tab === 'seq' && (
            <div className="zoombar">
              <button className="ib xs" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(MIN_Z, z / 1.5))}><ZoomOut {...sm} /></button>
              <input type="range" className="slider" min={MIN_Z} max={maxZ} step={0.1} value={zoom} aria-label="Timeline zoom"
                style={{ width: 90, flex: 'none', ['--p' as string]: `${((zoom - MIN_Z) / (maxZ - MIN_Z)) * 100}%` }} onChange={(e) => setZoom(+e.target.value)} />
              <button className="ib xs" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(maxZ, z * 1.5))}><ZoomIn {...sm} /></button>
            </div>
          )}
        </div>

        {tab === 'cover' ? <div className="tl-cover"><CoverPanel {...props} /></div> : (
          <div className="tl-body" style={{ ['--vk' as string]: vk, ['--ak' as string]: ak }}>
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
                  {renaming === t.id ? (
                    <input className="nm nm-edit" autoFocus defaultValue={names[t.id] ?? t.name} aria-label="Track name"
                      onBlur={(e) => rename(t.id, e.currentTarget.value)}
                      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setRenaming(null) }} />
                  ) : <span className="nm" title="Double click to rename" onDoubleClick={() => setRenaming(t.id)}>{names[t.id] ?? t.name}</span>}
                  {(TRACK_OFF as readonly string[]).includes(t.id) && (t.id[0] === 'v' ? (
                    <button className="ib xs" aria-label={hidden.has(t.id) ? `Show ${t.name}` : `Hide ${t.name}`} aria-pressed={hidden.has(t.id)}
                      title={hidden.has(t.id) ? 'Show track' : 'Hide track'} onClick={() => toggleHidden(t.id)}>
                      {hidden.has(t.id) ? <EyeOff {...sm} /> : <Eye {...sm} />}
                    </button>
                  ) : (
                    <button className={`ms ${hidden.has(t.id) ? 'on' : ''}`} aria-pressed={hidden.has(t.id)} aria-label={`Mute ${t.name}`} title="Mute track"
                      onClick={() => toggleHidden(t.id)}>M</button>
                  ))}
                  {t.id === 'c1' && (
                    <button className="ib xs" aria-label={p.captions.enabled ? 'Hide captions' : 'Show captions'} aria-pressed={p.captions.enabled}
                      onClick={() => patch({ captions: { ...p.captions, enabled: !p.captions.enabled } })}>
                      {p.captions.enabled ? <Eye {...sm} /> : <EyeOff {...sm} />}
                    </button>
                  )}
                  {t.id === 'a2' && (
                    <button disabled={!p.music.track} className={`ms ${p.music.volume ? '' : 'on'}`} aria-label={p.music.volume ? 'Mute music' : 'Unmute music'} aria-pressed={!p.music.volume} title="Mute"
                      onClick={() => {
                        if (p.music.volume) lastVol.current = p.music.volume
                        patch({ music: { ...p.music, volume: p.music.volume ? 0 : lastVol.current } })
                      }}>M</button>
                  )}
                </div>
              ))}
            </div>

            <div className="tl-scroll" ref={scroller}>
              <div className={`lanes ${tool === 'blade' ? 'blade' : ''}`} ref={lanesRef} style={{ width: inner }} {...drag} title="Alt-click a track, or press N, to pin a note">
                <div className="rul" style={{ ['--minor' as string]: `${(step / 5) * pps}px` }}>
                  {labels.map((t) => <span key={t} className="tc" style={{ left: x(t) }}>{step < 1 ? `${t.toFixed(1)}s` : fmtShort(t).padStart(5, '0')}</span>)}
                  {notes.map((n) => <i key={n.id} className={`ntick ${n.status}`} style={{ left: x(n.at) }} />)}
                  {(p.markers ?? []).map((m, i) => <button key={i} className="mtick" style={{ left: x(m.at) }} title={m.text || `Marker ${i + 1}`} aria-label={`Marker ${i + 1}`} onClick={(e) => { e.stopPropagation(); seek(m.at) }} />)}
                </div>

                <div className={`lane h-c1 ${p.captions.enabled ? '' : 'off'} ${locked.c1 ? 'locked' : ''}`} data-track="captions">
                  {cues.map((c, i) => (
                    <button key={i} className={`c word ${i === activeCue ? 'hl' : ''} ${isSel('cue', i) ? 'sel' : ''}`}
                      style={{ left: x(c.s), width: Math.max(3, (c.e - c.s) * pps - 2) }} onClick={pick('c1', { kind: 'cue', i })} title={c.text}>
                      {c.text}
                    </button>
                  ))}
                </div>

                <div className={`lane h-v3 ${locked.v3 ? 'locked' : ''}`} data-track="broll">
                  {p.broll.map((b, i) => (
                    <button key={i} className={`c bclip ${isSel('broll', i) ? 'sel' : ''}`} style={{ left: x(b.at), width: Math.max(4, b.dur * pps) }}
                      onClick={pick('v3', { kind: 'broll', i })} title={b.file}>
                      <div className="lb">{b.file.split('/').pop()?.replace(/\.\w+$/, '').replace(/-/g, ' ')}</div>
                      <div className="strip" style={{ backgroundImage: /\.(jpe?g|png|webp|gif)$/i.test(b.file) ? `url("${brollUrl(b.file)}")` : undefined }} />
                    </button>
                  ))}
                </div>

                <div className={`lane h-v2 ${locked.v2 ? 'locked' : ''}`}>
                  {(p.titles ?? []).map((t, i) => (
                    <button key={i} className={`c tclip ${t.behind ? 'behind' : ''} ${isSel('title', i) ? 'sel' : ''}`} style={{ left: x(t.at), width: Math.max(4, t.dur * pps - 2) }}
                      onClick={pick('v2', { kind: 'title', i })} title={t.text}>{t.text}</button>
                  ))}
                </div>

                <div className={`lane h-v1 ${locked.v1 ? 'locked' : ''}`} data-track="video">
                  {vsegs.map((g, i) => {
                    const w = Math.max(3, (g.oe - g.os) * pps - 2)
                    const own = (p.clips?.length ?? 0) > 1 ? p.clips!.find((c) => g.s >= c.s && g.s < c.e) : undefined
                    const label = own ? own.name.replace(/\.\w+$/, '') : `Clip ${i + 1}`
                    return (
                      <button key={i} className={`c vclip ${many.has(i) ? 'sel' : ''} ${trim?.i === i ? 'trimming' : ''}`} style={{ left: x(g.os) + 1, width: w }}
                        onClick={tool === 'blade' ? blade(i) : pick('v1', { kind: 'segment', i })} title={`${label}, ${Math.round(g.zoom * 100)}%`}>
                        <div className="lb">{w > 30 && label}{w > 80 && <span className="zb">{Math.round(g.zoom * 100)}%</span>}</div>
                        <div className="strip" style={{ backgroundImage: own ? `url("${thumbUrl(own.path)}")` : strip }} />
                        {tool === 'select' && <i className="trim l" title="Drag to trim the start" onPointerDown={trimDown(i, 'l')} onPointerMove={trimMove} onPointerUp={trimUp} onClick={(e) => e.stopPropagation()} />}
                        {tool === 'select' && <i className="trim r" title="Drag to trim the end" onPointerDown={trimDown(i, 'r')} onPointerMove={trimMove} onPointerUp={trimUp} onClick={(e) => e.stopPropagation()} />}
                      </button>
                    )
                  })}
                </div>

                <div className={`lane h-a1 ${locked.a1 ? 'locked' : ''}`} data-track="voice">
                  {duration > 0 && (
                    <button className={`c aclip ${isSel('voice', 0) ? 'sel' : ''}`} style={{ left: 1, width: duration * pps - 2 }} onClick={pick('a1', { kind: 'voice', i: 0 })} title="Voice, click for clean voice">
                      <span className="lb">Voice</span>
                      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden><path d={voicePath} fill="rgba(111,159,208,.8)" /></svg>
                    </button>
                  )}
                </div>

                <div className={`lane h-a2 ${locked.a2 ? 'locked' : ''}`} data-track="music">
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

                <div className={`lane h-a3 ${locked.a3 ? 'locked' : ''}`} data-track="sfx">
                  {sfx.map((f, i) => (
                    <button key={i} className={`c sfxchip ${isSel('sfx', i) ? 'sel' : ''}`} style={{ left: x(f.at) }}
                      onClick={pick('a3', { kind: 'sfx', i })} title={`${f.name} at ${f.at.toFixed(2)}s, ${f.gain_db} dB`}>
                      {f.name}
                    </button>
                  ))}
                </div>

                {notes.filter((n) => n.track !== 'cover').map((n) => (
                  <button key={n.id} className={`pin ${n.status}`} style={{ left: x(n.at), top: laneTop(n.track) }} aria-label={`Note at ${fmtShort(n.at)}: ${n.text}`} title={n.text}
                    onClick={(e) => { e.stopPropagation(); openDraft({ id: n.id, at: n.at, track: n.track }) }}><i /></button>
                ))}
                {draft && <NoteComposer key={draft.id ?? `${draft.at}${draft.track}`} draft={draft} note={notes.find((n) => n.id === draft.id)}
                  left={Math.min(x(draft.at), inner - 260)} onClose={() => setDraft(null)}
                  onSave={(n) => saveNotes(notes.some((o) => o.id === n.id) ? notes.map((o) => (o.id === n.id ? n : o)) : [...notes, n])}
                  onDelete={(id) => saveNotes(notes.filter((o) => o.id !== id))} />}
                {(inOut.i != null || inOut.o != null) && <div className="tl-inout" style={{ left: x(inOut.i ?? 0), width: x((inOut.o ?? duration) - (inOut.i ?? 0)) }} />}
                {marq && <div className="tl-marq" style={{ left: x(Math.min(marq.a, marq.b)), width: Math.abs(x(marq.b) - x(marq.a)) }} />}
                <div className="ph" style={{ left: x(time) }} />
              </div>
            </div>
            <div className="vbars">
              <div className="hdr-top" />
              <VBar k={vk} setK={setVk} cls="vb-v" label="Video track height" />
              <VBar k={ak} setK={setAk} cls="vb-a" label="Audio track height" />
            </div>
            <ZoomScroll a={a} b={b} setRange={setRange} zoomAt={zoomAt} held={barDrag} />
          </div>
        )}
      </div>
    </section>
  )
}

function SeqMenu({ p, run, onClose }: Props & { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const seqs = p.sequences ?? []
  useEffect(() => {
    const off = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest('.seq-tab') && onClose()
    addEventListener('pointerdown', off)
    return () => removeEventListener('pointerdown', off)
  }, [onClose])
  const go = (f: () => Promise<Project>) => { onClose(); run(f) }
  return (
    <div ref={ref} className="seq-menu" role="menu" onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') onClose() }}>
      <button role="menuitem" className="seq-set" onClick={() => { onClose(); openSeqSettings() }}>Sequence settings…<kbd>⇧⌘9</kbd></button>
      <i className="menu-sep" />
      {seqs.map((s) => (
        <div key={s.id} className={`seq-row ${s.id === p.active_sequence ? 'is-on' : ''}`}>
          <span className="seq-mark">{s.id === p.active_sequence && <Check size={12} strokeWidth={2} />}</span>
          {editing === s.id ? (
            <input className="input" autoFocus defaultValue={s.name} aria-label="Sequence name"
              onBlur={(e) => { const v = e.target.value.trim(); setEditing(null); if (v && v !== s.name) run(() => api.seqRename(p.id, s.id, v)) }}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.stopPropagation(); setEditing(null) } }} />
          ) : (
            <button role="menuitem" className="seq-name" title="Double-click to rename" onDoubleClick={() => setEditing(s.id)} onClick={() => (s.id === p.active_sequence ? onClose() : go(() => api.seqActivate(p.id, s.id)))}>{s.name}</button>
          )}
          <button className="ib xs" aria-label={`Rename ${s.name}`} title="Rename" onClick={() => setEditing(s.id)}><Pencil size={12} strokeWidth={1.5} /></button>
          <button className="ib xs" aria-label={`Delete ${s.name}`} title={seqs.length > 1 ? 'Delete' : 'Can’t delete the only sequence'} disabled={seqs.length < 2}
            onClick={() => confirm(`Delete ${s.name}? This can’t be undone.`) && go(() => api.seqRemove(p.id, s.id))}><Trash2 size={12} strokeWidth={1.5} /></button>
        </div>
      ))}
      <button role="menuitem" className="seq-row seq-new" onClick={() => go(() => api.seqNew(p.id))}>
        <span className="seq-mark"><Copy size={12} strokeWidth={1.5} /></span>Duplicate as new sequence
      </button>
    </div>
  )
}

function NoteComposer({ draft, note, left, onClose, onSave, onDelete }: {
  draft: Draft; note?: Note; left: number; onClose: () => void; onSave: (n: Note) => void; onDelete: (id: string) => void
}) {
  const [text, setText] = useState(note?.text ?? '')
  const [track, setTrack] = useState<NoteTrack>(note?.track ?? draft.track)
  const save = () => {
    const t = text.trim()
    if (!t) return onClose()
    onSave(note && t === note.text && track === note.track ? note
      : { id: note?.id ?? Math.random().toString(36).slice(2, 10), at: +draft.at.toFixed(2), track, text: t, status: 'open', reply: '', version: null })
  }
  return (
    <form className="note-pop" style={{ left: Math.max(0, left), top: draft.top }} onSubmit={(e) => { e.preventDefault(); save() }}
      onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') onClose() }}>
      <div className="note-pop-h">
        <span className="tc">{fmtTC(draft.at)}</span>
        <label className="pop">
          <select value={track} onChange={(e) => setTrack(e.target.value as NoteTrack)} aria-label="Track">
            {NOTE_TRACKS.map((t) => <option key={t} value={t}>{cap(t === 'broll' ? 'b-roll' : t === 'sfx' ? 'SFX' : t)}</option>)}
          </select>
        </label>
        {note && <span className={`meta-s note-state ${note.status}`}>{note.status === 'done' ? 'Done' : 'Open'}</span>}
      </div>
      <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="What’s wrong here" aria-label="Note" className="input" />
      {note?.reply && <p className="note-reply">{note.reply}</p>}
      <div className="btn-row">
        <button type="submit" className="pill primary" disabled={!text.trim()}>{note ? 'Save' : 'Pin note'}</button>
        {note?.status === 'done' && <button type="button" className="pill ghost" onClick={() => onSave({ ...note, status: 'open' })}>Reopen</button>}
        {note && <button type="button" className="pill ghost neg-text" onClick={() => onDelete(note.id)}>Delete</button>}
        <button type="button" className="pill ghost" onClick={onClose}>Cancel</button>
      </div>
    </form>
  )
}

/** premiere's timeline scrollbar: drag the middle to scroll, drag an end circle to zoom (the other end stays put);
 * ctrl/cmd + wheel over it zooms, a plain wheel scrolls */
function ZoomScroll({ a, b, setRange, zoomAt, held }: { a: number; b: number; setRange: (a: number, b: number) => void; zoomAt: (f: number, k: number) => void; held: React.MutableRefObject<boolean> }) {
  const bar = useRef<HTMLDivElement>(null)
  const drag = useRef<{ mode: 'l' | 'r' | 'm'; x0: number; a0: number; b0: number; w: number } | null>(null)
  const down = (e: React.PointerEvent) => {
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    const end = (e.target as HTMLElement).dataset.end as 'l' | 'r' | undefined
    drag.current = { mode: end ?? 'm', x0: e.clientX, a0: a, b0: b, w: bar.current!.clientWidth }
    held.current = true
  }
  const move = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || !e.buttons) return
    const dx = (e.clientX - d.x0) / d.w
    if (d.mode === 'l') setRange(Math.min(d.a0 + dx, d.b0), d.b0)
    else if (d.mode === 'r') setRange(d.a0, Math.max(d.b0 + dx, d.a0))
    else { const sh = Math.max(-d.a0, Math.min(1 - d.b0, dx)); setRange(d.a0 + sh, d.b0 + sh) }
  }
  useEffect(() => {
    const el = bar.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      if (e.ctrlKey || e.metaKey) return zoomAt(0.5, e.deltaY < 0 ? 1.12 : 1 / 1.12)
      const { a, b } = { a: +el.dataset.a!, b: +el.dataset.b! }, sh = ((e.deltaX || e.deltaY) / el.clientWidth) * (b - a)
      const c = Math.max(-a, Math.min(1 - b, sh))
      setRange(a + c, b + c)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  })
  const up = () => { drag.current = null; held.current = false }
  return (
    <div className="zs" ref={bar} data-a={a} data-b={b} aria-label="Timeline zoom and scroll">
      <div className="zs-thumb" style={{ left: `${a * 100}%`, width: `${(b - a) * 100}%` }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <i className="zs-end l" data-end="l" />
        <i className="zs-end r" data-end="r" />
      </div>
    </div>
  )
}

/** premiere's right side bars: drag the bottom circle (or ctrl/cmd + wheel on it) to make that group's tracks taller */
function VBar({ k, setK, cls, label }: { k: number; setK: (k: number) => void; cls: string; label: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<{ y0: number; k0: number; h: number } | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const wheel = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); setK(Math.min(3, Math.max(0.6, k * (e.deltaY < 0 ? 1.08 : 1 / 1.08)))) }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  })
  return (
    <div className={`vb ${cls}`} ref={ref} aria-label={label} title={label}>
      <div className="vb-thumb">
        <i className="zs-end t" />
        <i className="zs-end b" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { y0: e.clientY, k0: k, h: ref.current!.clientHeight } }}
          onPointerMove={(e) => { const d = drag.current; if (d && e.buttons) setK(Math.min(3, Math.max(0.6, d.k0 * (1 + (e.clientY - d.y0) / d.h)))) }}
          onPointerUp={() => { drag.current = null }} onDoubleClick={() => setK(1)} />
      </div>
    </div>
  )
}
