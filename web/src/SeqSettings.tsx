import { useState } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { Num } from './Inspector'
import { Switch } from './tools/CaptionsPanel'
import type { Project, SeqSettings } from './api'
import { aspect, seqName, seqSettings } from './edl'
import type { PatchFn } from './Editor'

/** Premiere's Sequence Settings, General tab: editing mode preset, timebase, frame size, sample rate */
const MODES: [string, number, number][] = [
  ['Reels, TikTok, Shorts', 1080, 1920], ['Feed 4:5', 1080, 1350], ['Square', 1080, 1080], ['Landscape', 1920, 1080],
]
const FPS = [24, 25, 29.97, 30, 60]
const RATES = [44100, 48000]

export const openSeqSettings = () => dispatchEvent(new Event('cutroom:seqsettings'))

export default function SeqSettingsDialog({ p, patch, onClose }: { p: Project; patch: PatchFn; onClose: () => void }) {
  const [s, setS] = useState<Required<SeqSettings>>(seqSettings(p))
  const mode = MODES.find(([, w, h]) => w === s.w && h === s.h)?.[0] ?? 'Custom'
  const even = (v: string, d: number) => { const n = Math.round(+v / 2) * 2; return isFinite(n) && n >= 240 && n <= 4096 ? n : d }
  const ok = () => {
    const cur = seqSettings(p)
    if (Object.keys(s).some((k) => s[k as keyof SeqSettings] !== cur[k as keyof SeqSettings])) patch({ sequence_settings: s })
    onClose()
  }
  const sel = (label: string, value: string | number, opts: [string | number, string][], on: (v: string) => void) => (
    <label className="pop pop-select seqs-sel">
      <select value={value} aria-label={label} onChange={(e) => on(e.target.value)}>{opts.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
      <ChevronDown size={13} strokeWidth={1.5} />
    </label>
  )
  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet seqs" role="dialog" aria-modal aria-label="Sequence settings" onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') onClose(); if (e.key === 'Enter' && !(e.target instanceof HTMLSelectElement)) ok() }}>
        <div className="sheet-h"><b>Sequence settings, {seqName(p)}</b><button className="ib" aria-label="Close" onClick={onClose}><X size={14} strokeWidth={1.5} /></button></div>
        <div className="sheet-g">
          <div className="sheet-r"><span>Editing mode</span>{sel('Editing mode', mode, [...MODES.map(([m]) => [m, m] as [string, string]), ['Custom', 'Custom']], (m) => {
            const x = MODES.find(([n]) => n === m)
            if (x) setS({ ...s, w: x[1], h: x[2] })
          })}</div>
          <div className="sheet-r"><span>Timebase</span>{sel('Timebase', s.fps, FPS.map((f) => [f, `${f} frames/second`]), (v) => setS({ ...s, fps: +v }))}</div>
        </div>
        <div className="sheet-g">
          <span className="label">Video</span>
          <div className="sheet-r"><span>Frame size</span>
            <span className="seqs-size">
              <input className="input" key={`w${s.w}`} defaultValue={s.w} aria-label="Frame width" onBlur={(e) => setS({ ...s, w: even(e.target.value, s.w) })} />
              <span className="muted">x</span>
              <input className="input" key={`h${s.h}`} defaultValue={s.h} aria-label="Frame height" onBlur={(e) => setS({ ...s, h: even(e.target.value, s.h) })} />
              <span className="meta-s">{aspect(s.w, s.h)}</span>
            </span>
          </div>
          {s.w * 16 !== s.h * 9 && <span className="meta-s">Not 9:16: split cards and behind the speaker titles draw as full frame and headlines.</span>}
        </div>
        <div className="sheet-g">
          <span className="label">Frame, every clip in this sequence</span>
          <div className="sheet-r"><span>Scale</span><span className="box"><Num label="Sequence scale" value={s.scale} k={100} min={10} max={400} unit=" %" onCommit={(scale) => setS({ ...s, scale })} /></span></div>
          <div className="sheet-r"><span>Position</span><span className="seqs-size">
            <span className="box"><i>X</i><Num label="Sequence X" value={s.x} onCommit={(x) => setS({ ...s, x })} /></span>
            <span className="box"><i>Y</i><Num label="Sequence Y" value={s.y} onCommit={(y) => setS({ ...s, y })} /></span>
          </span></div>
          <div className="sheet-r"><span>Punch ins</span><Switch on={s.punch_ins} label="Punch ins" onChange={(punch_ins) => setS({ ...s, punch_ins })} /></div>
          <span className="meta-s">Adds on top of each clip’s own transform. Punch ins off sets every clip back to 100%.</span>
        </div>
        <div className="sheet-g">
          <span className="label">Audio</span>
          <div className="sheet-r"><span>Sample rate</span>{sel('Sample rate', s.sample_rate, RATES.map((r) => [r, `${r} Hz`]), (v) => setS({ ...s, sample_rate: +v }))}</div>
        </div>
        <div className="btn-row seqs-foot">
          <button className="pill ghost" onClick={onClose}>Cancel</button>
          <button className="pill primary" onClick={ok}>OK</button>
        </div>
      </div>
    </div>
  )
}
