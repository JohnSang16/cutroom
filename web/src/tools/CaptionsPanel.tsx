import { useEffect, useState } from 'react'
import type { PanelProps } from '../Editor'

const STYLES = [
  { key: 'bold', label: 'bold' },
  { key: 'clean', label: 'clean' },
  { key: 'boxed', label: 'boxed' },
]

export default function CaptionsPanel({ p, patch }: PanelProps) {
  const c = p.captions
  const [pos, setPos] = useState(c.position)
  useEffect(() => setPos(c.position), [c.position])
  const set = (part: Partial<typeof c>) => patch({ captions: { ...c, ...part } })
  const commitPos = () => pos !== c.position && set({ position: pos })

  return (
    <div className="panel">
      <div className="panel-head"><h3>captions</h3></div>
      <label className="row-toggle">
        <span>show captions</span>
        <Switch on={c.enabled} onChange={(enabled) => set({ enabled })} label="show captions" />
      </label>

      <fieldset className={`fields ${c.enabled ? '' : 'is-off'}`} disabled={!c.enabled}>
        <div className="field-label">words per cue</div>
        <div className="seg" role="radiogroup" aria-label="words per cue">
          {[1, 2, 3, 4].map((n) => (
            <button key={n} role="radio" aria-checked={c.max_words === n} className={c.max_words === n ? 'is-on' : ''} onClick={() => set({ max_words: n })}>{n}</button>
          ))}
        </div>

        <div className="field-label">position <span className="muted tnum">{Math.round(pos * 100)}%</span></div>
        <input type="range" className="range" min={0.1} max={0.9} step={0.01} value={pos} aria-label="caption position"
          onChange={(e) => setPos(+e.target.value)} onPointerUp={commitPos} onKeyUp={commitPos} />
        <div className="range-ends muted"><span>top</span><span>bottom</span></div>

        <div className="field-label">style</div>
        <div className="style-grid">
          {STYLES.map((s) => (
            <button key={s.key} className={`style-card ${c.style === s.key ? 'is-on' : ''}`} onClick={() => set({ style: s.key })} aria-pressed={c.style === s.key}>
              <span className={`style-sample cap-${s.key}`}>AI EDIT</span>
              <span className="style-name">{s.label}</span>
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
