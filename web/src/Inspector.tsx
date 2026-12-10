import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AudioLines, ChevronDown, Film, Image, Music, RotateCcw, Scan, Square, Type, Volume2, X } from 'lucide-react'
import { brollUrl, coverUrl, type CaptionAnim, type CleanVoice, type Segment, type Title } from './api'
import { cap, fmt, fmtTC, seqSettings, type Cue } from './edl'
import { openSeqSettings } from './SeqSettings'
import type { PanelProps, Selection } from './Editor'
import { setLive, type LiveKey } from './live'
import EditPanel from './tools/EditPanel'
import CaptionsPanel, { Seg, Switch } from './tools/CaptionsPanel'

interface Props extends PanelProps {
  sel: Selection
  setSel: (s: Selection) => void
  cues: Cue[]
  hidden: boolean
}

const ic = { size: 14, strokeWidth: 1.5 }
export const ANIMS: CaptionAnim[] = ['none', 'pop', 'bounce', 'fade', 'karaoke', 'typewriter', 'squeeze', 'stretch', 'flicker', 'rise', 'blur']

/** a range that edits locally while dragging and commits once on release */
export function Slider({ value, min, max, step, label, format, onCommit, disabled }: {
  value: number; min: number; max: number; step: number; label: string; format: (v: number) => string; onCommit: (v: number) => void; disabled?: boolean
}) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  const commit = () => v !== value && onCommit(v)
  const pct = ((v - min) / (max - min)) * 100
  return (
    <div className="row">
      <input type="range" className="slider" min={min} max={max} step={step} value={v} aria-label={label} disabled={disabled}
        style={{ ['--p' as string]: `${pct}%` }}
        onChange={(e) => setV(+e.target.value)} onPointerUp={commit} onKeyUp={commit} />
      <span className="field num">{format(v)}</span>
    </div>
  )
}

/** Premiere's blue number: drag left/right to scrub, click to type, arrows nudge. shown = value * k */
export function Num({ value, onCommit, onLive, label, step = 1, k = 1, min = -Infinity, max = Infinity, unit = '', digits = 0 }: {
  value: number; onCommit: (v: number) => void; onLive?: (v: number) => void; label: string; step?: number; k?: number; min?: number; max?: number; unit?: string; digits?: number
}) {
  const [v, setV] = useState(value * k)
  const [typing, setTyping] = useState(false)
  const drag = useRef<{ x: number; v: number; moved: boolean } | null>(null)
  useEffect(() => setV(value * k), [value, k])
  const clamp = (x: number) => Math.min(max, Math.max(min, +x.toFixed(digits)))
  const commit = (x: number) => { const c = clamp(x); setV(c); if (c !== +(value * k).toFixed(digits)) onCommit(c / k) }
  if (typing) return (
    <input className="num-in" autoFocus defaultValue={v.toFixed(digits)} aria-label={label}
      onBlur={(e) => { setTyping(false); const n = parseFloat(e.target.value); if (isFinite(n)) commit(n) }}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setTyping(false); e.stopPropagation() }} />
  )
  return (
    <span className="num-v" role="spinbutton" tabIndex={0} aria-label={label} aria-valuenow={v} title="Drag to change, click to type"
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, v, moved: false } }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d || !e.buttons) return
        const dx = e.clientX - d.x
        if (Math.abs(dx) > 2) d.moved = true
        if (d.moved) { const n = clamp(d.v + dx * step * (e.shiftKey ? 10 : 1)); setV(n); onLive?.(n / k) }
      }}
      onPointerUp={() => { const d = drag.current; drag.current = null; if (!d) return; if (d.moved) commit(v); else setTyping(true) }}
      onKeyDown={(e) => {
        const n = ({ ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 } as Record<string, number>)[e.key]
        if (n) { e.preventDefault(); e.stopPropagation(); commit(v + n * step * (e.shiftKey ? 10 : 1)) }
        if (e.key === 'Enter') setTyping(true)
      }}>
      {v.toFixed(digits)}<i>{unit}</i>
    </span>
  )
}

const CLIP_TABS = ['video', 'audio', 'speed', 'color'] as const
type ClipTab = (typeof CLIP_TABS)[number]

/** OpenReel's slider plus box: the range previews live while dragging, both commit on release. shown = value * k */
function SlideNum({ value, onCommit, onLive, label, k = 1, min, max }: {
  value: number; onCommit: (v: number) => void; onLive?: (v: number) => void; label: string; k?: number; min: number; max: number
}) {
  const [v, setV] = useState(Math.round(value * k))
  useEffect(() => setV(Math.round(value * k)), [value, k])
  const commit = () => v !== Math.round(value * k) && onCommit(v / k)
  return (
    <span className="slidenum">
      <input type="range" className="slider" min={min} max={max} step={1} value={v} aria-label={label} style={{ ['--p' as string]: `${((v - min) / (max - min)) * 100}%` }}
        onChange={(e) => { setV(+e.target.value); onLive?.(+e.target.value / k) }} onPointerUp={commit} onKeyUp={commit} />
      <span className="box"><Num label={label} value={value} k={k} min={min} max={max} onLive={onLive} onCommit={onCommit} /></span>
    </span>
  )
}

export const KEYS: [string, [string, string[]][]][] = [
  ['Playback', [['Play or pause', ['Space']], ['Pause', ['K']], ['Back 5 seconds', ['J']], ['Play, press again to speed up', ['L']],
    ['Step one frame', ['←', '→']], ['Step one second', ['⇧', '← →']], ['Safe zones', ['G']]]],
  ['Edit', [['Undo', ['⌘', 'Z']], ['Redo', ['⇧', '⌘', 'Z']], ['Cut or keep a word', ['Click']], ['Cut a range of words', ['⇧', 'Click']],
    ['Seek to a word', ['⌘', 'Click']], ['Delete the selection (clips close the gap)', ['Delete']], ['Clear selection', ['Esc']],
    ['Split at the playhead', ['⌘', 'K']], ['Trim clip start to the playhead', ['Q']], ['Trim clip end to the playhead', ['W']], ['Cut out the in to out range', ["'"]]]],
  ['Video box', [['Nudge the selected clip or caption', ['←', '→', '↑', '↓']], ['Nudge 10px', ['⇧', 'Arrows']], ['Move without snapping', ['⌘', 'Drag']], ['Rotate in 15° steps', ['⇧', 'Drag']], ['Reset the clip', ['Double click']], ['Edit the caption', ['Double click']]]],
  ['Timeline', [['Select all clips', ['⌘', 'A']], ['Add a clip to the selection', ['⇧', 'Click']], ['Select clips in a range', ['⇧', 'Drag']], ['Selection tool', ['V']], ['Blade tool', ['B']], ['Mark in', ['I']], ['Mark out', ['O']], ['Add marker', ['M']], ['Add edit at playhead', ['⇧', '⌘', 'K']], ['Fullscreen', ['⇧', '⌘', 'F']], ['Sequence settings', ['⇧', '⌘', '9']], ['Maximize panel', ['`']], ['Pin a note at the playhead', ['N']], ['Pin a note on a track', ['⌥', 'Click']], ['Zoom', ['⌘', 'Scroll']], ['Zoom in or out', ['+', '−']], ['Fit the whole video', ['\\']], ['Trim a clip', ['Drag its edge']]]],
  ['Help', [['Show shortcuts', ['?']]]],
]
const SHOWN = ['Play or pause', 'Pause', 'Back 5 seconds', 'Step one frame', 'Mark in', 'Mark out', 'Selection tool', 'Blade tool', 'Undo', 'Clear selection', 'Pin a note at the playhead', 'Fullscreen']

/** a collapsible properties group, open state kept per name */
function Group({ name, children, right }: { name: string; children: ReactNode; right?: ReactNode }) {
  const key = `cutroom.props.${name}`
  const [open, setOpen] = useState(localStorage.getItem(key) !== '0')
  return (
    <div className="pgrp">
      <div className="pgrp-h">
        <button aria-expanded={open} onClick={() => { localStorage.setItem(key, open ? '0' : '1'); setOpen(!open) }}>
          <ChevronDown size={13} strokeWidth={1.5} className="chev" />{name}
        </button>
        {right}
      </div>
      {open && <div className="pgrp-b">{children}</div>}
    </div>
  )
}
const Row = ({ k, children }: { k: string; children: ReactNode }) => <div className="prow"><span className="pk">{k}</span><span className="pv">{children}</span></div>

function Head({ icon, name, meta }: { icon: ReactNode; name: string; meta: string }) {
  return <div className="phead">{icon}<div><b>{name}</b><span>{meta}</span></div></div>
}

function TextField({ value, onCommit, label, placeholder }: { value: string; onCommit: (v: string) => void; label: string; placeholder?: string }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  return <input className="input" value={v} aria-label={label} placeholder={placeholder} onChange={(e) => setV(e.target.value)}
    onBlur={() => v.trim() !== value && onCommit(v.trim())} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); e.stopPropagation() }} />
}

function AnimSelect({ value, onChange }: { value: CaptionAnim; onChange: (v: CaptionAnim) => void }) {
  return (
    <label className="pop pop-select">
      <select value={value} aria-label="Animation preset" onChange={(e) => onChange(e.target.value as CaptionAnim)}>
        {ANIMS.map((a) => <option key={a} value={a}>{cap(a)}</option>)}
      </select>
      <ChevronDown size={13} strokeWidth={1.5} />
    </label>
  )
}

function CleanVoiceRow({ p, patch }: Pick<Props, 'p' | 'patch'>) {
  return (
    <>
      <Row k="Clean voice"><span className="meta-s">Whole reel</span></Row>
      <Seg value={p.audio?.clean_voice ?? 'off'} options={['off', 'light', 'normal', 'strong'] as CleanVoice[]} format={cap} label="Clean voice"
        onChange={(clean_voice) => patch({ audio: { ...p.audio, clean_voice } })} />
      <Row k="Background music"><span className="meta-s">In the recording</span></Row>
      <Seg value={p.audio?.remove_music ? 'removed' : 'kept'} options={['kept', 'removed']} format={cap} label="Background music in the recording"
        onChange={(v) => patch({ audio: { ...p.audio, remove_music: v === 'removed' } as NonNullable<typeof p.audio> })} />
    </>
  )
}

export default function Inspector(props: Props) {
  const { p, patch, sel, setSel, cues, segs, hidden } = props
  const g = sel?.kind === 'segment' ? segs[sel.i] : null
  const [tab, setTab] = useState<ClipTab>(() => CLIP_TABS.find((t) => t === localStorage.getItem('cutroom.cliptab')) ?? 'video')
  const pickTab = (t: ClipTab) => { localStorage.setItem('cutroom.cliptab', t); setTab(t) }
  const b = sel?.kind === 'broll' ? p.broll[sel.i] : null
  const cue = sel?.kind === 'cue' ? cues[sel.i] : null
  const titles = p.titles ?? []
  const ti = sel?.kind === 'title' ? titles[sel.i] : null
  const fxs = p.sfx ?? []
  const fx = sel?.kind === 'sfx' ? fxs[sel.i] : null
  const moveFx = (d: number) => sel && patch({ sfx: fxs.map((x, i) => (i === sel.i ? { ...x, at: Math.max(0, +(x.at + d).toFixed(3)) } : x)) })
  // dragging a clip number previews it on the monitor right away (see live.ts), the render follows on release
  const live = (key: LiveKey, def: number) => (v: number) => g && sel && setLive(sel.i, key, (g[key] as number | undefined) ?? def, v)
  const picked = new Set(sel?.many ?? (sel ? [sel.i] : []))
  const setSeg = (part: Partial<Segment>) => sel && patch({ segments: p.segments.map((s, i) => (picked.has(i) ? { ...s, ...part } : s)) })
  const setTitle = (part: Partial<Title>) => sel && patch({
    titles: titles.map((t, i) => (i === sel.i ? { ...t, ...part } : part.behind ? { ...t, behind: false } : t)),  // one behind-speaker word at a time
  })

  return (
    <aside hidden={hidden} className="panel right-panel" aria-label="Properties">
      <div className="ptabs">
        <button className="on">{g ? 'Clip' : 'Properties'}</button>
        <span className="sp" />
        {sel && <button className="ib" aria-label="Clear selection" title="Clear selection (Esc)" onClick={() => setSel(null)}><X {...ic} /></button>}
      </div>
      <div className="props" key={`${sel?.kind}${sel?.i}`}>
        {g && sel && (
          <>
            <div className="ptabs sub" role="tablist">
              {CLIP_TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => pickTab(t)}>{cap(t)}</button>)}
            </div>
            <div className="phead">
              <div className="th wide" style={{ backgroundImage: p.render ? `url("${coverUrl(p)}")` : undefined }} />
              <div><b>{picked.size > 1 ? `${picked.size} clips selected` : p.source?.file?.split('/').pop() ?? `Clip ${sel.i + 1}`}</b><span className="tc">V1 · {fmtTC(g.s)} → {fmtTC(g.e)}</span></div>
              <button className="ib" aria-label="Reset clip" title="Reset transform, color and speed"
                onClick={() => setSeg({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, fit: 'fill', saturation: 1, temperature: 0, speed: 1 })}><RotateCcw {...ic} /></button>
            </div>
            {tab === 'video' && (
              <>
                <Group name="Transform">
                  <div className="fillfit" role="radiogroup" aria-label="Fill or fit">
                    {(['fill', 'fit'] as const).map((f) => (
                      <button key={f} role="radio" aria-checked={(g.fit ?? 'fill') === f} className={(g.fit ?? 'fill') === f ? 'is-on' : ''} onClick={() => setSeg({ fit: f })}>
                        {f === 'fill' ? <Square {...ic} /> : <Scan {...ic} />}{cap(f)}
                      </button>
                    ))}
                  </div>
                  <Row k="Position"><span className="box"><i>X</i><Num label="Position X" value={g.x ?? 0} onLive={live('x', 0)} onCommit={(x) => setSeg({ x })} /></span><span className="box"><i>Y</i><Num label="Position Y" value={g.y ?? 0} onLive={live('y', 0)} onCommit={(y) => setSeg({ y })} /></span></Row>
                  <Row k="Scale"><span className="box grow"><Num label="Scale" value={g.scale ?? 1} onLive={live('scale', 1)} k={100} min={10} max={400} unit=" %" onCommit={(scale) => setSeg({ scale })} /></span></Row>
                  <Row k="Rotation"><span className="box grow"><Num label="Rotation" value={g.rotation ?? 0} onLive={live('rotation', 0)} min={-180} max={180} digits={1} unit="°" onCommit={(rotation) => setSeg({ rotation })} /></span></Row>
                  <Row k="Opacity"><SlideNum label="Opacity" value={g.opacity ?? 1} k={100} min={0} max={100} onLive={live('opacity', 1)} onCommit={(opacity) => setSeg({ opacity })} /></Row>
                </Group>
                <Group name="Punch in">
                  <Row k="Zoom"><span className="box grow"><Num label="Punch-in zoom" value={Math.max(1, g.zoom)} k={100} min={100} max={150} unit=" %" onCommit={(zoom) => setSeg({ zoom })} /></span></Row>
                </Group>
                <Group name="Layout">
                  <Seg value={g.layout ?? 'full'} options={['full', 'split'] as ('full' | 'split')[]} format={(v) => (v === 'full' ? 'Full frame' : 'Split cards')} label="Layout" onChange={(layout) => setSeg({ layout })} />
                  <span className="label">Headline</span>
                  <TextField value={g.title ?? ''} label="Headline" placeholder="No headline" onCommit={(title) => setSeg({ title })} />
                </Group>
              </>
            )}
            {tab === 'audio' && (
              <Group name="Audio">
                <CleanVoiceRow p={p} patch={patch} />
                <span className="meta-s">Clip volume isn’t separate yet: your take plays at one level, music and sound effects have their own.</span>
              </Group>
            )}
            {tab === 'speed' && (
              <Group name="Speed">
                <Row k="Speed"><SlideNum label="Speed" value={g.speed ?? 1} k={100} min={25} max={400} onLive={live('speed', 1)} onCommit={(speed) => setSeg({ speed })} /></Row>
                <Seg value={g.speed ?? 1} options={[0.5, 1, 1.5, 2]} format={(v) => `${v}x`} label="Speed presets" onChange={(speed) => setSeg({ speed })} />
                <span className="meta-s">Pitch is kept. Length on the timeline follows.</span>
              </Group>
            )}
            {tab === 'color' && (
              <Group name="Color correction">
                <Row k="Saturation"><SlideNum label="Saturation" value={g.saturation ?? 1} k={100} min={0} max={200} onLive={live('saturation', 1)} onCommit={(saturation) => setSeg({ saturation })} /></Row>
                <Row k="Temperature"><SlideNum label="Temperature" value={g.temperature ?? 0} min={-100} max={100} onCommit={(temperature) => setSeg({ temperature })} /></Row>
                <span className="meta-s">Warm is positive. Temperature shows after the render.</span>
              </Group>
            )}
          </>
        )}

        {sel?.kind === 'voice' && (
          <>
            <Head icon={<span className="pico"><AudioLines {...ic} /></span>} name="Voice" meta="A1, your take" />
            <Group name="Audio"><CleanVoiceRow p={p} patch={patch} /></Group>
          </>
        )}

        {ti && sel && (
          <>
            <Head icon={<span className="pico"><Type {...ic} /></span>} name={ti.text || 'Title'} meta={`V2, ${fmt(ti.at)} for ${ti.dur}s`} />
            <Group name="Text">
              <TextField value={ti.text} label="Title text" onCommit={(text) => text && setTitle({ text })} />
              <Row k="Start"><Num label="Start" value={ti.at} step={0.1} min={0} digits={1} unit=" s" onCommit={(at) => setTitle({ at })} /></Row>
              <Row k="Duration"><Num label="Duration" value={ti.dur} step={0.1} min={0.5} max={30} digits={1} unit=" s" onCommit={(dur) => setTitle({ dur })} /></Row>
            </Group>
            <Group name="Transform">
              <Row k="Position"><Num label="Title X" value={ti.x ?? 0} unit=" X" onCommit={(x) => setTitle({ x })} /><Num label="Title Y" value={ti.y ?? 0} unit=" Y" onCommit={(y) => setTitle({ y })} /></Row>
              <Row k="Animation"><AnimSelect value={ti.animation ?? 'pop'} onChange={(animation) => setTitle({ animation })} /></Row>
              <Row k="Behind speaker"><Switch on={!!ti.behind} label="Draw behind the speaker" onChange={(behind) => setTitle({ behind })} /></Row>
              <span className="meta-s">A giant word cut out around you. One at a time.</span>
            </Group>
            <div className="sec"><button className="pill outline block neg-text" onClick={() => { patch({ titles: titles.filter((_, i) => i !== sel.i) }); setSel(null) }}>Remove title</button></div>
          </>
        )}

        {b && sel && (
          <>
            <Head icon={<div className="th" style={{ backgroundImage: /\.(jpe?g|png|webp|gif)$/i.test(b.file) ? `url("${brollUrl(b.file)}")` : undefined }} />}
              name={b.file.split('/').pop()!} meta={`V3, b-roll at ${fmt(b.at)}`} />
            <Group name="Length">
              <Seg value={b.dur} options={[1.5, 2.5, 4]} format={(d) => `${d}s`} label="B-roll length"
                onChange={(dur) => patch({ broll: p.broll.map((x, i) => (i === sel.i ? { ...x, dur } : x)) })} />
              <button className="pill outline block neg-text" onClick={() => { patch({ broll: p.broll.filter((_, i) => i !== sel.i) }); setSel(null) }}>Remove from reel</button>
            </Group>
          </>
        )}

        {cue && (
          <>
            <Head icon={<span className="pico"><Type {...ic} /></span>} name="Captions" meta={`C1, all ${cues.length} pieces`} />
            <Group name="Transform">
              <Row k="Position"><Num label="Captions X" value={p.captions.x ?? 0} unit=" X" onCommit={(x) => patch({ captions: { ...p.captions, x } })} /><Num label="Captions Y" value={p.captions.y ?? 0} unit=" Y" onCommit={(y) => patch({ captions: { ...p.captions, y } })} /></Row>
              <Row k="Scale"><Num label="Captions scale" value={Math.round((p.captions.scale ?? 1) * 100)} min={30} max={400} unit="%" onCommit={(v) => patch({ captions: { ...p.captions, scale: v / 100 } })} /></Row>
              <Row k="Rotation"><Num label="Captions rotation" value={p.captions.rotation ?? 0} min={-180} max={180} digits={1} unit="°" onCommit={(rotation) => patch({ captions: { ...p.captions, rotation } })} /></Row>
              <Row k="Animation"><AnimSelect value={p.captions.animation ?? 'pop'} onChange={(animation) => patch({ captions: { ...p.captions, animation } })} /></Row>
            </Group>
            <CaptionsPanel {...props} />
          </>
        )}

        {sel?.kind === 'music' && (
          <>
            <Head icon={<span className="pico"><Music {...ic} /></span>} name={cap(p.music.track?.replace(/-/g, ' ') ?? 'No music')} meta="A2, music" />
            <Group name="Audio">
              <span className="label">Volume</span>
              <Slider value={p.music.volume} min={0} max={0.5} step={0.01} label="Music volume" format={(v) => `${Math.round(v * 100)}%`}
                onCommit={(volume) => patch({ music: { ...p.music, volume } })} />
              <Row k="Duck under voice"><Switch on={p.music.duck} onChange={(duck) => patch({ music: { ...p.music, duck } })} label="Duck under voice" /></Row>
              <Row k="Start in song"><Num label="Song start" value={p.music.start ?? 0} min={0} unit=" s" onCommit={(start) => patch({ music: { ...p.music, start } })} /></Row>
            </Group>
          </>
        )}

        {fx && sel && (
          <>
            <Head icon={<span className="pico"><Volume2 {...ic} /></span>} name={cap(fx.name)} meta={`A3, sound effect at ${fmt(fx.at)}`} />
            <Group name="Audio">
              <Row k="Level"><Num label="Gain" value={fx.gain_db} min={-40} max={0} unit=" dB" onCommit={(gain_db) => patch({ sfx: fxs.map((x, i) => (i === sel.i ? { ...x, gain_db } : x)) })} /></Row>
              <div className="btn-row">
                <button className="pill outline" onClick={() => moveFx(-1 / 30)}>1 frame earlier</button>
                <button className="pill outline" onClick={() => moveFx(1 / 30)}>1 frame later</button>
              </div>
              <button className="pill outline block neg-text" onClick={() => { patch({ sfx: fxs.filter((_, i) => i !== sel.i) }); setSel(null) }}>Remove from reel</button>
            </Group>
          </>
        )}

        {!sel && (
          <>
            <div className="nosel"><b>Nothing selected</b><span>Select a clip, title or sound to edit it here.</span></div>
            <div className="keys-list">
              <span className="label caps">Keyboard shortcuts</span>
              {KEYS.flatMap(([, rows]) => rows).filter(([w]) => SHOWN.includes(w)).map(([what, keys]) => (
                <div key={what} className="sheet-r"><span>{what}</span><span className="keys">{keys.map((k) => <kbd key={k}>{k}</kbd>)}</span></div>
              ))}
              <span className="meta-s">Press ? for all of them.</span>
            </div>
            <Group name="Sequence" right={<button className="pill ghost sm" onClick={openSeqSettings}>Settings</button>}>
              <Row k="Frame size"><span className="pv-t">{seqSettings(p).w} x {seqSettings(p).h}</span></Row>
              <Row k="Frame rate"><span className="pv-t">{seqSettings(p).fps} fps</span></Row>
              <Row k="Duration"><span className="tc pv-t">{fmtTC(segs.at(-1)?.oe ?? 0)}</span></Row>
              <Row k="Source"><span className="pv-t"><Film size={12} strokeWidth={1.5} />{p.source ? `${p.source.width} x ${p.source.height}` : 'none'}</span></Row>
              <Row k="Clips"><span className="pv-t">{segs.length}, {segs.filter((x) => x.zoom > 1).length} punch ins</span></Row>
              <Row k="Titles"><span className="pv-t"><Image size={12} strokeWidth={1.5} />{(p.titles ?? []).length}</span></Row>
            </Group>
            <EditPanel {...props} />
          </>
        )}
      </div>
    </aside>
  )
}
