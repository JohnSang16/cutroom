import { useEffect, useState } from 'react'
import { Crosshair } from 'lucide-react'
import { coverUrl } from '../api'
import { fmt, outToSrc } from '../edl'
import type { PanelProps } from '../Editor'

export default function CoverPanel({ p, patch, time, segs }: PanelProps) {
  const [title, setTitle] = useState(p.cover.title)
  const [broken, setBroken] = useState(false)
  useEffect(() => setTitle(p.cover.title), [p.cover.title])
  useEffect(() => setBroken(false), [p.render?.version])
  const commit = () => title.trim() !== p.cover.title && patch({ cover: { ...p.cover, title: title.trim() } })

  return (
    <div className="panel">
      <div className="panel-head"><h3>cover</h3></div>
      <div className="cover-preview">
        {p.render && !broken ? <img src={coverUrl(p)} alt="cover preview" onError={() => setBroken(true)} /> : <div className="thumb-empty muted">cover shows up after the first render</div>}
      </div>
      <div className="field-label">title</div>
      <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} aria-label="cover title" />
      <div className="field-label">frame <span className="muted tnum">source {fmt(p.cover.at)}</span></div>
      <button className="btn btn-block" onClick={() => patch({ cover: { ...p.cover, at: +outToSrc(time, segs).toFixed(2) } })}>
        <Crosshair size={14} /> use current frame <span className="tnum btn-sub">{fmt(time)}</span>
      </button>
    </div>
  )
}
