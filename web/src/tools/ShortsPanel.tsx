import { useState } from 'react'
import { Scissors, Sparkles } from 'lucide-react'
import { api } from '../api'
import { fmtShort, isBusy } from '../edl'
import type { PanelProps } from '../Editor'

/** long take to shorts: claude finds standalone clips, each one can become its own sequence */
export default function ShortsPanel({ p, run }: PanelProps) {
  const [finding, setFinding] = useState(false)
  const shorts = p.shorts ?? []
  const find = async () => {
    setFinding(true)
    try { await run(() => api.findShorts(p.id)) } finally { setFinding(false) }
  }

  return (
    <>
      <div className="sec">
        <p className="muted">Finds clips in this take that stand on their own, a hook up front and a payoff before the end.</p>
        <button className="pill outline block" disabled={finding || !p.words.length} onClick={find}>
          <Sparkles size={13} strokeWidth={1.5} />{finding ? 'Reading your take' : shorts.length ? 'Find again' : 'Find shorts'}
        </button>
      </div>
      {shorts.length > 0 && (
        <div className="sec">
          <div className="sec-h"><span className="label">Candidates</span><span className="meta-s">{shorts.length}</span></div>
          <div className="shorts">
            {shorts.map((c, i) => (
              <div key={`${c.start}-${c.end}`} className="short">
                <div className="sec-h">
                  <span className="row-title">{c.title || `Clip ${i + 1}`}</span>
                  <span className="meta-s tc" title="Score out of 10">{c.score}/10</span>
                </div>
                <span className="meta-s tc">{fmtShort(c.start)} to {fmtShort(c.end)}, {Math.round(c.end - c.start)}s</span>
                {c.why && <p className="short-why">{c.why}</p>}
                <button className="pill outline sm" disabled={isBusy(p)} onClick={() => run(() => api.shortSequence(p.id, i))}>
                  <Scissors size={12} strokeWidth={1.5} />Make sequence
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
      {!finding && p.shorts && !shorts.length && <div className="empty">Nothing here stands alone as a short.</div>}
    </>
  )
}
