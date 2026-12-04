import { useEffect, useState } from 'react'
import type { PanelProps } from '../Editor'

const STYLES = ['bold', 'clean', 'boxed']

export default function CaptionsPanel({ p, patch }: PanelProps) {
  const c = p.captions
  const [pos, setPos] = useState(c.position)
  useEffect(() => setPos(c.position), [c.position])
  const set = (part: Partial<typeof c>) => patch({ captions: { ...c, ...part } })
  const commitPos = () => pos !== c.position && set({ position: pos })

  return (
    <div className="section">
      <label className="row-toggle">
        <span className="label-inline">show captions</span>
        <Switch on={c.enabled} onChange={(enabled) => set({ enabled })} label="show captions" />
      </label>
      <fieldset className={`fields ${c.enabled ? '' : 'is-off'}`} disabled={!c.enabled}>
        <div className="label">words per caption</div>
        <Seg value={c.max_words} options={[1, 2, 3, 4]} format={String} label="words per caption" onChange={(max_words) => set({ max_words })} />

        <div className="label">position <span className="meta">{Math.round(pos * 100)}% down</span></div>
        <input type="range" className="range" min={0.1} max={0.9} step={0.01} value={pos} aria-label="caption position"
          onChange={(e) => setPos(+e.target.value)} onPointerUp={commitPos} onKeyUp={commitPos} />

        <div className="label">style</div>
        <div className="style-grid">
          {STYLES.map((s) => (
            <button key={s} className={`style-card ${c.style === s ? 'is-on' : ''}`} onClick={() => set({ style: s })} aria-pressed={c.style === s}>
              <span className={`style-sample cap-${s}`}>NO RETAKES</span>
              <span className="style-name">{s}</span>
            </button>
          ))}
        </div>
      </fieldset>
    </div>
  )
}

export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} className={`switch ${on ? 'is-on' : ''}`} onClick={() => onChange(!on)}>
      <span />
    </button>
  )
}

export function Seg<T extends number>({ value, options, format, label, onChange }: { value: T; options: T[]; format: (v: T) => string; label: string; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o} role="radio" aria-checked={value === o} className={value === o ? 'is-on' : ''} onClick={() => onChange(o)}>{format(o)}</button>
      ))}
    </div>
  )
}
