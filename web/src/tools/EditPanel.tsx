import { useState } from 'react'
import { ChevronDown, RotateCw } from 'lucide-react'
import { api, toast } from '../api'
import { REASONS, fmt, isBusy } from '../edl'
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

  return (
    <>
      <div className="section">
        <div className="label">what i did</div>
        {p.status === 'error' && <div className="note-error">{p.error || 'something went wrong'}</div>}
        {allDone ? (
          <button className="done-row" aria-expanded={open} onClick={() => setOpen(!open)}>
            <span className="dot dot-ready" />
            <span>all {p.steps.length} steps done</span>
            {p.render && <span className="meta">{p.render.seconds.toFixed(1)}s render</span>}
            <ChevronDown size={14} strokeWidth={1.5} className="chev" />
          </button>
        ) : null}
        {!allDone && isBusy(p) && (
          <>
            <div className="live-row">
              <span>{p.steps.find((s) => s.state === 'active')?.label ?? 'working'}</span>
              <span className="meta">{p.steps.filter((s) => s.state === 'done').length + 1} of {p.steps.length}</span>
            </div>
            <div className="progress"><div style={{ transform: `scaleX(${p.steps.filter((s) => s.state === 'done').length / p.steps.length})` }} /></div>
          </>
        )}
        {((!allDone && !isBusy(p)) || open) && <StepList steps={p.steps} failed={p.status === 'error'} />}
      </div>

      {raw > 0 && cutDur > 0 && (
        <div className="section">
          <div className="label">length</div>
          <div className="figures">
            <div><b>{fmt(raw)}</b><span>raw take</span></div>
            <div><b className="accent">{fmt(cutDur)}</b><span>reel</span></div>
          </div>
          <div className="meta">{Math.round((1 - cutDur / raw) * 100)}% shorter, {segs.length} clips, {zooms} punch ins</div>
        </div>
      )}

      {totalCut > 0 && (
        <div className="section">
          <div className="label">words cut <span className="meta">{totalCut}</span></div>
          <div className="bars">
            {Object.entries(byReason).sort((a, b) => b[1] - a[1]).map(([r, n]) => (
              <div key={r} className={`bar-row r-${r}`}>
                <span>{REASONS[r]}</span>
                <div className="bar-track"><div style={{ width: `${(n / totalCut) * 100}%` }} /></div>
                <span className="meta">{n}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="section">
        <button className="btn btn-block" disabled={isBusy(p)} onClick={() => api.render(p.id).catch((e) => toast(e.message))}>
          <RotateCw size={14} strokeWidth={1.5} /> render again
        </button>
      </div>
    </>
  )
}
