import { Bookmark, Plus, X } from 'lucide-react'
import type { Marker } from '../api'
import { fmtTC } from '../edl'
import type { PanelProps } from '../Editor'

/** markers in output time, adapted from openreel-video (MIT, Augani), its MarkersPanel: add at playhead, rename, jump, delete. M adds one too */
export const withMarker = (ms: Marker[] | undefined, at: number): Marker[] => [...(ms ?? []), { at: +at.toFixed(3), text: '' }].sort((a, b) => a.at - b.at)

export default function MarkersPanel({ p, patch, time, seek }: PanelProps) {
  const ms = p.markers ?? []
  const set = (next: Marker[]) => patch({ markers: next })
  return (
    <div className="sec">
      <div className="sec-h"><span className="label">Markers</span><span className="meta-s">{ms.length}</span></div>
      <button className="pill outline block" onClick={() => set(withMarker(ms, time))}><Plus size={13} strokeWidth={1.5} />Add marker at playhead <span className="btn-meta">M</span></button>
      <div className="list">
        {ms.map((m, i) => (
          <div key={`${m.at}-${i}`} className="row-item">
            <button className="row-main" onClick={() => seek(m.at)} aria-label={`Go to marker ${i + 1}`}>
              <span className="row-icon"><Bookmark size={14} strokeWidth={1.5} /></span><span className="meta tc">{fmtTC(m.at)}</span>
            </button>
            <input className="input" defaultValue={m.text} placeholder={`Marker ${i + 1}`} aria-label={`Marker ${i + 1} name`}
              onBlur={(e) => e.target.value !== m.text && set(ms.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
            <button className="ib xs" aria-label={`Delete marker ${i + 1}`} onClick={() => set(ms.filter((_, j) => j !== i))}><X size={14} strokeWidth={1.5} /></button>
          </div>
        ))}
        {!ms.length && <div className="empty">No markers yet. Press M to drop one at the playhead.</div>}
      </div>
    </div>
  )
}
