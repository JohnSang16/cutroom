import { useState } from 'react'
import { Check, ChevronDown, RotateCw, X } from 'lucide-react'
import { api, toast } from '../api'
import { REASONS, fmt, isBusy } from '../edl'
import type { PanelProps } from '../Editor'

export default function EditPanel({ p, segs }: PanelProps) {
  const raw = p.source?.duration ?? 0
  const cutDur = segs.length ? segs[segs.length - 1].oe : 0
  const byReason: Record<string, number> = {}
  for (const w of p.words) if (!w.kept && w.reason) byReason[w.reason] = (byReason[w.reason] ?? 0) + 1
  const totalCut = Object.values(byReason).reduce((a, b) => a + b, 0)
  const zooms = segs.filter((g) => g.zoom > 1).length
  const allDone = p.steps.every((s) => s.state === 'done')
  const [open, setOpen] = useState(false)

  return (
    <div className="panel">
      <div className="panel-head"><h3>what i did</h3></div>
      {p.status === 'error' && <div className="note note-error">{p.error || 'something went wrong'}</div>}
      {allDone && (
        <button className="done-summary" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="step-mark"><Check size={11} strokeWidth={3} /></span>
          <span>
            <b>all {p.steps.length} steps done</b>
            {p.render && <small className="tnum">rendered in {p.render.seconds.toFixed(1)}s · v{p.render.version}</small>}
          </span>
          <ChevronDown size={14} className="chev" />
        </button>
      )}
      {(!allDone || open) && (
        <ol className="steps steps-panel">
          {p.steps.map((s) => (
            <li key={s.key} className={`step step-${p.status === 'error' && s.state === 'active' ? 'failed' : s.state ?? 'todo'}`}>
              <span className="step-mark">{s.state === 'done' ? <Check size={11} strokeWidth={3} /> : p.status === 'error' && s.state === 'active' ? <X size={11} strokeWidth={3} /> : null}</span>
              {s.label}
            </li>
          ))}
        </ol>
      )}

      {raw > 0 && cutDur > 0 && (
        <>
          <div className="divider" />
          <div className="field-label">length</div>
          <div className="dur-compare tnum">
            <div><span className="big">{fmt(raw)}</span><span className="muted">raw</span></div>
            <span className="arrow" aria-hidden>→</span>
            <div><span className="big accent">{fmt(cutDur)}</span><span className="muted">cut</span></div>
          </div>
          {cutDur > 0 && <div className="muted small">{Math.round((1 - cutDur / raw) * 100)}% shorter · {segs.length} segments · {zooms} punch-ins</div>}
        </>
      )}

      {totalCut > 0 && (
        <>
          <div className="divider" />
          <div className="field-label">words cut <span className="muted tnum">{totalCut}</span></div>
          <div className="reason-bars">
            {Object.entries(byReason).sort((a, b) => b[1] - a[1]).map(([r, n]) => (
              <div key={r} className={`reason-row r-${r}`}>
                <span>{REASONS[r]}</span>
                <div className="reason-track"><div style={{ width: `${(n / totalCut) * 100}%` }} /></div>
                <span className="tnum muted">{n}</span>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="panel-foot">
        <button className="btn btn-block" disabled={isBusy(p)} onClick={() => api.render(p.id).catch((e) => toast(e.message))}>
          <RotateCw size={14} /> re-render
        </button>
      </div>
    </div>
  )
}
