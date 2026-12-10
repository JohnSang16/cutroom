import { Slider } from '../Inspector'
import { coverUrl } from '../api'
import { MOCK_FRAME } from '../mock'
import type { PanelProps } from '../Editor'

const STYLES = ['bold', 'punchy', 'pixel', 'regular', 'premiere']
const HIGHLIGHTS = ['#ffd400', '#4cc38a', '#6ea8ff', '#e5484d', '#ffffff']

export default function CaptionsPanel({ p, patch }: PanelProps) {
  const c = p.captions
  const set = (part: Partial<typeof c>) => patch({ captions: { ...c, ...part } })

  return (
    <div className="sec">
      <label className="row-toggle">
        <span className="label-inline">Show captions</span>
        <Switch on={c.enabled} onChange={(enabled) => set({ enabled })} label="Show captions" />
      </label>
      <fieldset className={`fields ${c.enabled ? '' : 'is-off'}`} disabled={!c.enabled}>
        <div className="label">Words per caption</div>
        <Seg value={c.max_words} options={[1, 2, 3, 4]} format={String} label="Words per caption" onChange={(max_words) => set({ max_words })} />

        <div className="label">Size</div>
        <Slider value={c.scale ?? 1} min={0.5} max={2} step={0.05} label="Caption size" format={(v) => `${Math.round(v * 100)}%`} onCommit={(scale) => set({ scale })} />
        <div className="label">Position</div>
        <Slider value={c.position} min={0.1} max={0.9} step={0.01} label="Caption position" format={(v) => `${Math.round(v * 100)}%`} onCommit={(position) => set({ position })} />

        <label className="row-toggle">
          <span className="label-inline">Highlight each word</span>
          <Switch on={!!c.active_word} onChange={(active_word) => set({ active_word })} label="Highlight the word being said" />
        </label>
        {c.active_word && (
          <div className="swatches" role="radiogroup" aria-label="Highlight color">
            {HIGHLIGHTS.map((h) => (
              <button key={h} role="radio" aria-checked={(c.highlight ?? HIGHLIGHTS[0]) === h} aria-label={`Highlight ${h}`} title={h}
                className={(c.highlight ?? HIGHLIGHTS[0]) === h ? 'is-on' : ''} style={{ background: h }} onClick={() => set({ highlight: h })} />
            ))}
          </div>
        )}

        <label className="row-toggle">
          <span className="label-inline">Remove filler words (um, uh)</span>
          <Switch on={!!c.drop_fillers} onChange={(drop_fillers) => set({ drop_fillers })} label="Remove filler words from captions" />
        </label>
        <span className="meta-s">Filler cleanup changes caption text only. Your audio stays the same.</span>

        <div className="label">Style</div>
        {/* thumbnail cards over the cover frame, after openreel-video (MIT, Augani) */}
        <div className="style-grid">
          {STYLES.map((s) => (
            <button key={s} className={`style-card ${c.style === s ? 'is-on' : ''}`} onClick={() => set({ style: s })} aria-pressed={c.style === s}>
              <span className="style-thumb" style={{ backgroundImage: `url("${p.render ? coverUrl(p) : MOCK_FRAME}")` }}>
                <span className={`style-sample cap-${s}`}>{s === 'bold' ? 'WORDS THAT STICK' : 'words that stick'}</span>
              </span>
              <span className="style-name">{s[0].toUpperCase() + s.slice(1)}</span>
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

export function Seg<T extends number | string>({ value, options, format, label, onChange }: { value: T; options: T[]; format: (v: T) => string; label: string; onChange: (v: T) => void }) {
  return (
    <div className="segc" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o} role="radio" aria-checked={value === o} className={value === o ? 'is-on' : ''} onClick={() => onChange(o)}>{format(o)}</button>
      ))}
    </div>
  )
}
