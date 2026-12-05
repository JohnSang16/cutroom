import { Sparkles } from 'lucide-react'
import { EFFECTS, type Effect } from '../api'
import type { PanelProps, Selection } from '../Editor'

// per clip effects, adapted from openreel-video (MIT, Augani), its effects panel. the render maps each to ffmpeg (render.py EFFECTS)
const INFO: Record<Effect, [string, string]> = {
  blur: ['Blur', 'Gaussian blur, for a background b-roll feel'], vignette: ['Vignette', 'Darkens the corners'],
  sharpen: ['Sharpen', 'Crisper detail on soft phone footage'], bw: ['Black and white', 'Drops all color'],
  warm: ['Warm', 'Golden look'], cool: ['Cool', 'Blue look'], film: ['Film', 'Vintage curve, softer color, grain'],
}

export default function EffectsPanel({ p, patch, time, segs, sel }: PanelProps & { sel: Selection }) {
  const at = segs.findIndex((g) => time >= g.os && time < g.oe)
  const picked = sel?.kind === 'segment' ? (sel.many ?? [sel.i]) : at >= 0 ? [at] : []
  const on = (e: Effect) => picked.length > 0 && picked.every((i) => p.segments[i]?.effects?.includes(e))
  const toggle = (e: Effect) => {
    const add = !on(e)
    patch({ segments: p.segments.map((g, i) => {
      if (!picked.includes(i)) return g
      const fx = (g.effects ?? []).filter((x) => x !== e)
      return { ...g, effects: add ? [...fx, e] : fx }
    }) })
  }
  return (
    <div className="sec">
      <div className="sec-h"><span className="label">Effects</span>
        <span className="meta-s">{picked.length ? (picked.length > 1 ? `${picked.length} clips` : `Clip ${picked[0] + 1}`) : 'No clip'}</span></div>
      <span className="meta-s">{sel?.kind === 'segment' ? 'Applies to the selected clips.' : 'Applies to the clip under the playhead. Select clips on the timeline to pick others.'}</span>
      <div className="list">
        {EFFECTS.map((e) => (
          <button key={e} className={`row-item ${on(e) ? 'is-matched' : ''}`} aria-pressed={on(e)} disabled={!picked.length} onClick={() => toggle(e)} title={INFO[e][1]}>
            <span className="row-icon"><Sparkles size={14} strokeWidth={1.5} /></span>
            <span className="row-title">{INFO[e][0]}</span>
            <span className="meta">{on(e) ? 'On' : ''}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
