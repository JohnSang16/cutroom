import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { brollUrl, coverUrl, type CleanVoice } from './api'
import { cap, fmt, fmtTC, type Cue } from './edl'
import type { PanelProps, Selection } from './Editor'
import EditPanel from './tools/EditPanel'
import ExportPanel from './tools/ExportPanel'
import CaptionsPanel, { Seg, Switch } from './tools/CaptionsPanel'
import Chat from './Chat'
import { Gutter, px } from './Resize'
import type { CSSProperties } from 'react'

interface Props extends PanelProps {
  sel: Selection
  setSel: (s: Selection) => void
  exporting: boolean
  cues: Cue[]
  send: (m: string) => Promise<void>
  sendNotes: () => Promise<void>
  nh?: number
  setNh: (v?: number) => void
  hidden: boolean
  notesMin: boolean
  toggleNotes: () => void
}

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

export default function Inspector(props: Props) {
  const { p, patch, sel, setSel, exporting, cues, segs, send, sendNotes, seek, nh, setNh, hidden, notesMin, toggleNotes } = props
  const g = sel?.kind === 'segment' ? segs[sel.i] : null
  const b = sel?.kind === 'broll' ? p.broll[sel.i] : null
  const cue = sel?.kind === 'cue' ? cues[sel.i] : null
  const fxs = p.sfx ?? []
  const fx = sel?.kind === 'sfx' ? fxs[sel.i] : null
  const moveFx = (d: number) => sel && patch({ sfx: fxs.map((x, i) => (i === sel.i ? { ...x, at: Math.max(0, +(x.at + d).toFixed(3)) } : x)) })
  const setZoom = (zoom: number) => sel && patch({ segments: p.segments.map((s, i) => (i === sel.i ? { ...s, zoom } : s)) })

  return (
    <aside hidden={hidden} className={`panel right-panel${nh && !notesMin ? ' sized' : ''}${notesMin || exporting ? ' notes-min' : ''}`} aria-label="Properties and notes" style={{ '--nh': nh && `${nh}px` } as CSSProperties}>
      <div className="ptabs">
        <button className="on">{exporting ? 'Export' : 'Properties'}</button>
        <span className="sp" />
        {sel && <button className="ib" aria-label="Clear selection" title="Clear selection (Esc)" onClick={() => setSel(null)}><X size={14} strokeWidth={1.5} /></button>}
      </div>
      <div className="props" key={`${exporting}${sel?.kind}${sel?.i}`}>
        {exporting && <ExportPanel {...props} />}

        {!exporting && g && sel && (
          <>
            <div className="sec">
              <div className="clip-id">
                <div className="th" style={{ backgroundImage: p.render ? `url("${coverUrl(p)}")` : undefined }} />
                <div><b>Clip {sel.i + 1}</b><span>V1, {(g.e - g.s).toFixed(1)}s{g.zoom > 1 ? `, punched in ${Math.round(g.zoom * 100)}%` : ''}</span></div>
              </div>
            </div>
            <div className="sec two">
              <div><span className="label">In</span><span className="field tc">{fmtTC(g.s)}</span></div>
              <div><span className="label">Out</span><span className="field tc">{fmtTC(g.e)}</span></div>
            </div>
            <div className="sec">
              <div className="sec-h"><span className="label">Punch-in zoom</span><Switch on={g.zoom > 1} label="Punch-in zoom" onChange={(on) => setZoom(on ? 1.12 : 1)} /></div>
              <Slider value={Math.max(1, g.zoom)} min={1} max={1.5} step={0.01} label="Zoom amount" format={(z) => `${Math.round(z * 100)}%`} onCommit={setZoom} />
            </div>
            <div className="sec">
              <div className="sec-h"><span className="label">Clean voice</span><span className="meta-s">Whole reel</span></div>
              <Seg value={p.audio?.clean_voice ?? 'off'} options={['off', 'light', 'normal', 'strong'] as CleanVoice[]} format={(v) => v[0].toUpperCase() + v.slice(1)} label="Clean voice"
                onChange={(clean_voice) => patch({ audio: { ...p.audio, clean_voice } })} />
            </div>
          </>
        )}

        {!exporting && b && sel && (
          <>
            <div className="sec">
              <div className="clip-id">
                <div className="th" style={{ backgroundImage: /\.(jpe?g|png|webp|gif)$/i.test(b.file) ? `url("${brollUrl(b.file)}")` : undefined }} />
                <div><b>{b.file.split('/').pop()}</b><span>V2, b-roll at {fmt(b.at)}</span></div>
              </div>
            </div>
            <div className="sec">
              <div className="sec-h"><span className="label">Length</span></div>
              <Seg value={b.dur} options={[1.5, 2.5, 4]} format={(d) => `${d}s`} label="B-roll length"
                onChange={(dur) => patch({ broll: p.broll.map((x, i) => (i === sel.i ? { ...x, dur } : x)) })} />
              <button className="pill outline block neg-text" onClick={() => { patch({ broll: p.broll.filter((_, i) => i !== sel.i) }); setSel(null) }}>Remove from reel</button>
            </div>
          </>
        )}

        {!exporting && cue && (
          <>
            <div className="sec">
              <div className="clip-id"><div><b>“{cue.text}”</b><span className="tc">{fmtTC(cue.s)} to {fmtTC(cue.e)}</span></div></div>
            </div>
            <CaptionsPanel {...props} />
          </>
        )}

        {!exporting && sel?.kind === 'music' && (
          <>
            <div className="sec">
              <div className="clip-id"><div><b>{cap(p.music.track?.replace(/-/g, ' ') ?? 'No music')}</b><span>A2, music</span></div></div>
            </div>
            <div className="sec">
              <div className="sec-h"><span className="label">Volume</span></div>
              <Slider value={p.music.volume} min={0} max={0.5} step={0.01} label="Music volume" format={(v) => `${Math.round(v * 100)}%`}
                onCommit={(volume) => patch({ music: { ...p.music, volume } })} />
              <div className="sec-h" style={{ marginTop: 8 }}><span className="label">Duck under voice</span><Switch on={p.music.duck} onChange={(duck) => patch({ music: { ...p.music, duck } })} label="Duck under voice" /></div>
            </div>
          </>
        )}

        {!exporting && fx && sel && (
          <>
            <div className="sec">
              <div className="clip-id"><div><b>{cap(fx.name)}</b><span>A3, sound effect at {fmt(fx.at)}, {fx.gain_db} dB</span></div></div>
            </div>
            <div className="sec">
              <div className="sec-h"><span className="label">Move</span></div>
              <div className="btn-row">
                <button className="pill outline" onClick={() => moveFx(-0.25)}>0.25s earlier</button>
                <button className="pill outline" onClick={() => moveFx(0.25)}>0.25s later</button>
              </div>
              <button className="pill outline block neg-text" onClick={() => { patch({ sfx: fxs.filter((_, i) => i !== sel.i) }); setSel(null) }}>Remove from reel</button>
            </div>
          </>
        )}

        {!exporting && !sel && <EditPanel {...props} />}
      </div>
      {!exporting && !notesMin && <Gutter axis="y" dir={-1} className="g-notes" label="Resize notes" target=".notes-wrap" min={120}
        max={() => px('.right-panel', 'y') - 120} onChange={setNh} />}
      {!exporting && <Chat p={p} send={send} sendNotes={sendNotes} seek={seek} collapsed={notesMin} onToggle={toggleNotes} />}
    </aside>
  )
}
