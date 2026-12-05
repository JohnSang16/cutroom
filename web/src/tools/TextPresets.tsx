import { useState } from 'react'
import { Bookmark, Plus, Trash2 } from 'lucide-react'
import type { Captions, CaptionAnim, Title } from '../api'
import type { PanelProps, Selection } from '../Editor'

// title presets, each with its entry animation, adapted from openreel-video (MIT, Augani), its WorkspaceTextPanel presets
const PRESETS: { name: string; text: string; animation: CaptionAnim; dur: number; behind?: boolean; y?: number }[] = [
  { name: 'Headline', text: 'The one thing nobody tells you', animation: 'pop', dur: 3 },
  { name: 'Chapter', text: 'Step one', animation: 'rise', dur: 2.5 },
  { name: 'Calm', text: 'here is why', animation: 'fade', dur: 2.5 },
  { name: 'Punch word', text: 'NO', animation: 'bounce', dur: 1.2 },
  { name: 'Typed', text: 'loading the plan', animation: 'typewriter', dur: 2.5 },
  { name: 'Soft focus', text: 'wait for it', animation: 'blur', dur: 2 },
  { name: 'Behind you', text: 'RETAKES', animation: 'pop', dur: 2.4, behind: true },
  { name: 'Lower third', text: 'John Sang, software engineer', animation: 'rise', dur: 3, y: 1150 },
]

export function TextPresets({ p, patch, time, select }: PanelProps & { select: (s: Selection) => void }) {
  const add = (x: (typeof PRESETS)[number]) => {
    const t: Title = { at: +time.toFixed(2), dur: x.dur, text: x.text, animation: x.animation, ...(x.behind ? { behind: true } : {}), ...(x.y ? { y: x.y } : {}) }
    const next = [...(p.titles ?? []).map((o) => (t.behind ? { ...o, behind: false } : o)), t].sort((a, b) => a.at - b.at)
    patch({ titles: next }).then(() => select({ kind: 'title', i: next.indexOf(t) }))
  }
  return (
    <div className="sec">
      <div className="sec-h"><span className="label">Text presets</span><span className="meta-s">Lands at the playhead</span></div>
      <div className="style-grid">
        {PRESETS.map((x) => (
          <button key={x.name} className="style-card" onClick={() => add(x)} aria-label={`Add ${x.name}`} title={`${x.name}, ${x.animation} in`}>
            <span className="style-thumb text-preset"><span className={x.behind ? 'behind' : ''}>{x.text}</span></span>
            <span className="style-name">{x.name} <span className="meta-s">{x.animation}</span></span>
          </button>
        ))}
      </div>
    </div>
  )
}

type Saved = { name: string; captions: Partial<Captions> }
const KEY = 'cutroom.captionStyles'
const KNOBS = ['style', 'max_words', 'position', 'active_word', 'highlight', 'animation', 'drop_fillers'] as const
const load = (): Saved[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') } catch { return [] } }

/** caption looks saved by name in this browser (localStorage), applied to any project */
export function SavedStyles({ p, patch }: PanelProps) {
  const [list, setList] = useState(load)
  const [name, setName] = useState('')
  const store = (next: Saved[]) => { localStorage.setItem(KEY, JSON.stringify(next)); setList(next) }
  const save = () => {
    const n = name.trim()
    if (!n) return
    const captions = Object.fromEntries(KNOBS.filter((k) => p.captions[k] !== undefined).map((k) => [k, p.captions[k]])) as Partial<Captions>
    store([...list.filter((s) => s.name !== n), { name: n, captions }])
    setName('')
  }
  const same = (s: Saved) => KNOBS.every((k) => s.captions[k] === undefined || s.captions[k] === p.captions[k])
  return (
    <div className="sec">
      <div className="sec-h"><span className="label">Saved caption styles</span><span className="meta-s">{list.length}</span></div>
      <form className="inline-form" onSubmit={(e) => { e.preventDefault(); save() }}>
        <input className="input" placeholder="Name the current caption look" value={name} onChange={(e) => setName(e.target.value)} aria-label="Style name" />
        <button className="pill outline" disabled={!name.trim()}><Plus size={13} strokeWidth={1.5} />Save</button>
      </form>
      <div className="list">
        {list.map((s) => (
          <div key={s.name} className={`row-item ${same(s) ? 'is-matched' : ''}`}>
            <button className="row-main" onClick={() => patch({ captions: { ...p.captions, ...s.captions } })} aria-label={`Apply ${s.name}`}>
              <span className="row-icon"><Bookmark size={14} strokeWidth={1.5} /></span><span className="row-title">{s.name}</span>
              <span className="meta">{[s.captions.style, s.captions.animation, s.captions.max_words && `${s.captions.max_words} words`].filter(Boolean).join(', ')}</span>
            </button>
            <button className="ib xs" aria-label={`Delete ${s.name}`} onClick={() => store(list.filter((x) => x !== s))}><Trash2 size={13} strokeWidth={1.5} /></button>
          </div>
        ))}
        {!list.length && <div className="empty">Set captions the way you like, name the look, and reuse it on the next reel.</div>}
      </div>
    </div>
  )
}
