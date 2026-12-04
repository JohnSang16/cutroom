import { useEffect, useState } from 'react'
import { Crosshair } from 'lucide-react'
import { coverUrl } from '../api'
import { fmtTC, outToSrc } from '../edl'
import type { PanelProps } from '../Editor'

export default function CoverPanel({ p, patch, time, segs }: PanelProps) {
  const [title, setTitle] = useState(p.cover.title)
  const [broken, setBroken] = useState(false)
  useEffect(() => setTitle(p.cover.title), [p.cover.title])
  useEffect(() => setBroken(false), [p.render?.version])
  const commit = () => title.trim() !== p.cover.title && patch({ cover: { ...p.cover, title: title.trim() } })

  return (
    <div className="sec cover-section">
      <div className="label">Cover</div>
      <div className="cover-row">
        <div className="cover-thumb">
          {p.render && !broken ? <img src={coverUrl(p)} alt="Cover preview" onError={() => setBroken(true)} /> : <span className="meta">After the first render</span>}
        </div>
        <div className="cover-fields">
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} onBlur={commit}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} aria-label="Cover title" />
          <span className="meta">frame {fmtTC(p.cover.at)}</span>
          <button className="pill outline block" onClick={() => patch({ cover: { ...p.cover, at: +outToSrc(time, segs).toFixed(2) } })}>
            <Crosshair size={14} strokeWidth={1.5} /> Use current frame
          </button>
        </div>
      </div>
    </div>
  )
}
