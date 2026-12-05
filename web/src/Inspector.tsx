import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AudioLines, ChevronDown, Clapperboard, Film, Image, Link2, Music, Scan, Square, Type, Volume2, X } from 'lucide-react'
import { brollUrl, coverUrl, type CaptionAnim, type CleanVoice, type Segment, type Title } from './api'
import { cap, fmt, fmtTC, seqName, type Cue } from './edl'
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
    </>
  )
}

export default function Inspector(props: Props) {
  const { p, patch, sel, setSel, cues, segs, hidden } = props
  const g = sel?.kind === 'segment' ? segs[sel.i] : null
  const b = sel?.kind === 'broll' ? p.broll[sel.i] : null
  const cue = sel?.kind === 'cue' ? cues[sel.i] : null
  const titles = p.titles ?? []
  const ti = sel?.kind === 'title' ? titles[sel.i] : null
  const fxs = p.sfx ?? []
  const fx = sel?.kind === 'sfx' ? fxs[sel.i] : null
  const moveFx = (d: number) => sel && patch({ sfx: fxs.map((x, i) => (i === sel.i ? { ...x, at: Math.max(0, +(x.at + d).toFixed(3)) } : x)) })
  // dragging a clip number previews it on the monitor right away (see live.ts), the render follows on release
  const live = (key: LiveKey, def: number) => (v: number) => g && sel && setLive(sel.i, key, (g[key] as number | undefined) ?? def, v)
  const setSeg = (part: Partial<Segment>) => sel && patch({ segments: p.segments.map((s, i) => (i === sel.i ? { ...s, ...part } : s)) })
  const setTitle = (part: Partial<Title>) => sel && patch({
    titles: titles.map((t, i) => (i === sel.i ? { ...t, ...part } : part.behind ? { ...t, behind: false } : t)),  // one behind-speaker word at a time
  })

  return (
    <aside hidden={hidden} className="panel right-panel" aria-label="Properties">
      <div className="ptabs">
        <button className="on">Properties</button>
        <span className="sp" />
        {sel && <button className="ib" aria-label="Clear selection" title="Clear selection (Esc)" onClick={() => setSel(null)}><X {...ic} /></button>}
      </div>
      <div className="props" key={`${sel?.kind}${sel?.i}`}>
        {g && sel && (
          <>
            <Head icon={<div className="th" style={{ backgroundImage: p.render ? `url("${coverUrl(p)}")` : undefined }} />}
              name={`Clip ${sel.i + 1}`} meta={`V1, ${fmtTC(g.os)}, ${(g.oe - g.os).toFixed(1)}s`} />
            <Group name="Clip transform">
              <div className="fillfit" role="radiogroup" aria-label="Fill or fit">
                {(['fill', 'fit'] as const).map((f) => (
                  <button key={f} role="radio" aria-checked={(g.fit ?? 'fill') === f} className={(g.fit ?? 'fill') === f ? 'is-on' : ''} onClick={() => setSeg({ fit: f })}>
                    {f === 'fill' ? <Square {...ic} /> : <Scan {...ic} />}{cap(f)}
                  </button>
                ))}
              </div>
              <Row k="Position"><Num label="Position X" value={g.x ?? 0} onLive={live('x', 0)} unit=" X" onCommit={(x) => setSeg({ x })} /><Num label="Position Y" value={g.y ?? 0} onLive={live('y', 0)} unit=" Y" onCommit={(y) => setSeg({ y })} /></Row>
              <Row k="Scale"><Num label="Scale" value={g.scale ?? 1} onLive={live('scale', 1)} k={100} min={10} max={400} unit=" %" onCommit={(scale) => setSeg({ scale })} /><Link2 size={13} strokeWidth={1.5} className="linked" aria-label="Width and height linked" /></Row>
              <Row k="Rotation"><Num label="Rotation" value={g.rotation ?? 0} onLive={live('rotation', 0)} min={-180} max={180} unit=" °" onCommit={(rotation) => setSeg({ rotation })} /></Row>
              <Row k="Opacity"><Num label="Opacity" value={g.opacity ?? 1} onLive={live('opacity', 1)} k={100} min={0} max={100} unit=" %" onCommit={(opacity) => setSeg({ opacity })} /></Row>
              <Row k="Speed"><Num label="Speed" value={g.speed ?? 1} k={100} min={25} max={400} unit=" %" onLive={live('speed', 1)} onCommit={(speed) => setSeg({ speed })} /></Row>
              <Row k="Punch in"><Num label="Punch-in zoom" value={Math.max(1, g.zoom)} k={100} min={100} max={150} unit=" %" onCommit={(zoom) => setSeg({ zoom })} /></Row>
            </Group>
            <Group name="Layout">
              <Seg value={g.layout ?? 'full'} options={['full', 'split'] as ('full' | 'split')[]} format={(v) => (v === 'full' ? 'Full frame' : 'Split cards')} label="Layout" onChange={(layout) => setSeg({ layout })} />
              <span className="label">Headline</span>
              <TextField value={g.title ?? ''} label="Headline" placeholder="No headline" onCommit={(title) => setSeg({ title })} />
            </Group>
            <Group name="Audio"><CleanVoiceRow p={p} patch={patch} /></Group>
            <Group name="Time">
              <Row k="In"><span className="tc pv-t">{fmtTC(g.s)}</span></Row>
              <Row k="Out"><span className="tc pv-t">{fmtTC(g.e)}</span></Row>
            </Group>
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
            <Head icon={<span className="pico"><Type {...ic} /></span>} name={`“${cue.text}”`} meta={`C1, ${fmtTC(cue.s)} to ${fmtTC(cue.e)}`} />
            <Group name="Animation">
              <Row k="Preset"><AnimSelect value={p.captions.animation ?? 'pop'} onChange={(animation) => patch({ captions: { ...p.captions, animation } })} /></Row>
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
            <Head icon={<span className="pico"><Clapperboard {...ic} /></span>} name={seqName(p)} meta="Sequence settings" />
            <Group name="Sequence">
              <Row k="Frame size"><span className="pv-t">1080 x 1920</span></Row>
              <Row k="Frame rate"><span className="pv-t">{p.source?.fps ?? 30} fps</span></Row>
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
