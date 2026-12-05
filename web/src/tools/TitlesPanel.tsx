import { useState } from 'react'
import { Plus, Type } from 'lucide-react'
import type { Title } from '../api'
import { fmtTC } from '../edl'
import type { PanelProps, Selection } from '../Editor'

/** V2 headlines in output time, like Premiere's Graphics list: time, preview, text */
export default function TitlesPanel({ p, patch, time, seek, select }: PanelProps & { select: (s: Selection) => void }) {
  const [text, setText] = useState('')
  const titles = p.titles ?? []
  const add = () => {
    const t = text.trim()
    if (!t) return
    const next: Title[] = [...titles, { at: +time.toFixed(2), dur: 3, text: t, animation: 'pop' as const }].sort((a, b) => a.at - b.at)
    setText('')
    patch({ titles: next }).then(() => select({ kind: 'title', i: next.findIndex((x) => x.text === t) }))
  }
  return (
    <div className="sec">
      <div className="sec-h"><span className="label">Titles</span><span className="meta-s">{titles.length}</span></div>
      <form className="inline-form" onSubmit={(e) => { e.preventDefault(); add() }}>
        <div className="input-icon"><Type size={14} strokeWidth={1.5} /><input className="input" placeholder="Headline at the playhead" value={text} onChange={(e) => setText(e.target.value)} aria-label="New title" /></div>
        <button className="pill outline" disabled={!text.trim()}><Plus size={13} strokeWidth={1.5} />Add</button>
      </form>
      <div className="gfx-list">
        {titles.map((t, i) => (
          <button key={`${t.at}${t.text}`} className="gfx" onClick={() => { seek(t.at); select({ kind: 'title', i }) }}>
            <span className="gfx-tc tc"><b>V2</b>{fmtTC(t.at)}<br />{fmtTC(t.at + t.dur)}</span>
            <span className={`gfx-th ${t.behind ? 'behind' : ''}`}><i>{t.text}</i></span>
            <span className="gfx-t">{t.text}{t.behind && <span className="ref-tag">Behind you</span>}</span>
          </button>
        ))}
        {!titles.length && <div className="empty">No titles yet. Type one above and it lands at the playhead.</div>}
      </div>
    </div>
  )
}
