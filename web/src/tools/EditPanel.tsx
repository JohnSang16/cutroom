import { useState } from 'react'
import { ChevronDown, RotateCw } from 'lucide-react'
import { api, toast } from '../api'
import { REASONS, cap, fmtShort, isBusy, seqName } from '../edl'
import type { PanelProps } from '../Editor'
import { StepList } from '../Player'

export default function EditPanel({ p, segs }: PanelProps) {
  const [open, setOpen] = useState(false)
  const raw = p.source?.duration ?? 0
  const cutDur = segs.length ? segs[segs.length - 1].oe : 0
  const byReason: Record<string, number> = {}
  for (const w of p.words) if (!w.kept && w.reason) byReason[w.reason] = (byReason[w.reason] ?? 0) + 1
  const totalCut = Object.values(byReason).reduce((a, b) => a + b, 0)
  const zooms = segs.filter((g) => g.zoom > 1).length
  const allDone = p.steps.every((s) => s.state === 'done')
  const done = p.steps.filter((s) => s.state === 'done').length

  return (
    <>
      {raw > 0 && cutDur > 0 && (
        <div className="sec">
          <div className="clip-id">
            <div><b>{seqName(p)}</b><span>{segs.length} clips, {cutDur.toFixed(1)}s from a {fmtShort(raw)} take{zooms ? `, ${zooms} punch ins` : ''}</span></div>
          </div>
        </div>
      )}

      <div className="sec">
        <div className="sec-h"><span className="label">What I did</span>{p.render?.seconds ? <span className="meta-s">{p.render.seconds.toFixed(1)}s render</span> : null}</div>
        {p.status === 'error' && <div className="note-error">{p.error || 'Something went wrong'}</div>}
        {allDone && (
          <button className="done-row" aria-expanded={open} onClick={() => setOpen(!open)}>
            <span className="dot dot-ready" />
            <span>All {p.steps.length} steps done</span>
            <ChevronDown size={13} strokeWidth={1.5} className="chev" />
          </button>
        )}
        {!allDone && isBusy(p) && (
          <>
            <div className="live-row">
              <span>{cap(p.steps.find((s) => s.state === 'active')?.label ?? 'Working')}</span>
              <span className="meta-s">{done + 1} of {p.steps.length}</span>
            </div>
            <div className="bar"><i style={{ transform: `scaleX(${done / p.steps.length})` }} /></div>
          </>
        )}
        {((!allDone && !isBusy(p)) || open) && <StepList steps={p.steps} failed={p.status === 'error'} />}
      </div>

      {totalCut > 0 && (
        <div className="sec">
          <div className="sec-h"><span className="label">Words cut</span><span className="meta-s">{totalCut}</span></div>
          <div className="bars">
            {Object.entries(byReason).sort((a, b) => b[1] - a[1]).map(([r, n]) => (
              <div key={r} className="bar-row">
                <span>{REASONS[r]}</span>
                <div className="bar"><i style={{ transform: `scaleX(${n / totalCut})` }} /></div>
                <span className="meta-s">{n}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="sec">
        <button className="pill outline block" disabled={isBusy(p)} onClick={() => api.render(p.id).catch((e) => toast(e.message))}>
          <RotateCw size={13} strokeWidth={1.5} />Render again
        </button>
      </div>
    </>
  )
}
