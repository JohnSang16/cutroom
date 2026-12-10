import { useEffect, useState } from 'react'
import { AlertCircle, Check, RefreshCw } from 'lucide-react'
import { api, type Qc } from '../api'
import { fmtTC } from '../edl'
import type { PanelProps } from '../Editor'

const NAMES: Record<string, string> = { loudness: 'Loudness', true_peak: 'True peak', plays: 'Plays', size: 'Frame size', audio: 'Voice present', sync: 'Picture and sound end together', filesize: 'File size' }

/** server/qc.py on the latest render: loudness vs the reel target, caption reading speed, flicker, overlaps. adapted from openreel-video (MIT, Augani), its CaptionQcPanel */
export default function QcPanel({ p, seek }: PanelProps) {
  const [qc, setQc] = useState<Qc | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = () => { setQc(null); setErr(null); api.qc(p.id).then(setQc, (e) => setErr(e.message)) }
  useEffect(load, [p.id, p.render?.version])  // re-check after every render
  const ok = (on: boolean) => on ? <Check size={14} strokeWidth={1.75} /> : <AlertCircle size={14} strokeWidth={1.5} />
  return (
    <div className="sec">
      <div className="sec-h"><span className="label">Quality check</span>
        <button className="ib xs" aria-label="Run again" title="Run again" onClick={load}><RefreshCw size={13} strokeWidth={1.5} /></button></div>
      {err && <div className="empty">{err}</div>}
      {!qc && !err && <div className="empty">Checking v{p.render?.version ?? 0}</div>}
      {qc && (
        <>
          <div className="label">Audio, v{qc.version ?? 0}</div>
          {qc.loudness ? (
            <div className="list">
              {qc.loudness.checks.map((c) => (
                <div key={c.id} className={`row-item ${c.pass ? 'is-matched' : ''}`}>
                  <span className="row-icon">{ok(c.pass)}</span><span className="row-title">{NAMES[c.id] ?? c.id}</span>
                  <span className="meta">{c.measured.toFixed(1)}, want {c.want}</span>
                </div>
              ))}
            </div>
          ) : <div className="empty">Render once to check loudness</div>}
          {qc.file && (
            <>
              <div className="label">File</div>
              <div className="list">
                {qc.file.checks.map((c) => (
                  <div key={c.id} className={`row-item ${c.pass ? 'is-matched' : ''}`}>
                    <span className="row-icon">{ok(c.pass)}</span><span className="row-title">{NAMES[c.id] ?? c.id}</span><span className="meta">{c.msg}</span>
                  </div>
                ))}
                {qc.file.silences.map((s, i) => (
                  <button key={i} className="row-item" onClick={() => seek(s.at)}>
                    <span className="row-icon">{ok(false)}</span><span className="meta tc">{fmtTC(s.at)}</span><span className="row-title">{s.dur.toFixed(1)}s of silence, a pause to cut?</span>
                  </button>
                ))}
                {(qc.look_away ?? []).map(([a, b, y], i) => (
                  <button key={`l${i}`} className="row-item" onClick={() => seek(a)}>
                    <span className="row-icon">{ok(false)}</span><span className="meta tc">{fmtTC(a)}</span><span className="row-title">Looking away for {(b - a).toFixed(0)}s ({Math.abs(y).toFixed(0)}° off the lens)</span>
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="label">Captions <span className="meta">{qc.captions.length ? `${qc.captions.length} to look at` : 'all readable'}</span></div>
          <div className="list">
            {qc.captions.map((c, i) => (
              <button key={i} className="row-item" onClick={() => seek(c.at)}>
                <span className="row-icon">{ok(false)}</span><span className="meta tc">{fmtTC(c.at)}</span><span className="row-title">{c.msg}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
