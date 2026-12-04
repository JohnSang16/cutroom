import { useEffect, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { api, type Project, type StyleSheet } from '../api'
import type { PatchFn } from '../Editor'

let cache: Promise<StyleSheet[]> | null = null
function useStyles() {
  const [list, setList] = useState<StyleSheet[]>([])
  useEffect(() => {
    cache ??= api.styles().catch(() => { cache = null; return [] })
    cache.then(setList)
  }, [])
  return list
}

// ponytail: the backend has no "clear style sheet" patch, so Default only shows while none is picked
export function StyleSelect({ p, patch }: { p: Project; patch: PatchFn }) {
  const list = useStyles()
  if (!list.length) return null
  const cur = p.style_sheet ?? ''
  return (
    <label className="pop pop-select" title="Editing style">
      <span className="pop-k">Style</span>
      <select value={cur} aria-label="Editing style" onChange={(e) => e.target.value && patch({ style_sheet: e.target.value })}>
        {!cur && <option value="">Default</option>}
        {list.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
      </select>
      <ChevronDown size={13} strokeWidth={1.5} />
    </label>
  )
}

export function StyleList({ p, patch }: { p: Project; patch: PatchFn }) {
  const list = useStyles()
  if (!list.length) return null
  return (
    <div className="sec">
      <div className="sec-h"><span className="label">Editing style</span><span className="meta-s">Sets the captions, re-renders</span></div>
      <div className="list">
        {!p.style_sheet && (
          <div className="row-item is-on"><span className="row-title">Default</span><Check size={14} strokeWidth={1.75} /></div>
        )}
        {list.map((s) => (
          <button key={s.name} className={`row-item ${p.style_sheet === s.name ? 'is-on' : ''}`} aria-pressed={p.style_sheet === s.name}
            onClick={() => p.style_sheet !== s.name && patch({ style_sheet: s.name })}>
            <span className="row-title">{s.name}</span>
            <span className="meta-s">{s.knobs.max_words} {s.knobs.max_words === 1 ? 'word' : 'words'}, {s.knobs.style}</span>
            {p.style_sheet === s.name && <Check size={14} strokeWidth={1.75} />}
          </button>
        ))}
      </div>
    </div>
  )
}
