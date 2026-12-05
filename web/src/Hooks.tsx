import { Check, Pause, Play } from 'lucide-react'
import type { Project } from './api'
import type { PatchFn } from './Editor'

/** one card per hook variant: score, pattern, preview its own render, approve it into the main edit */
export default function Hooks({ p, patch, preview, setPreview }: { p: Project; patch: PatchFn; preview: string | null; setPreview: (url: string | null) => void }) {
  const vs = p.variants ?? []
  if (vs.length < 2) return null
  const busy = p.status === 'processing' || p.status === 'rendering'
  return (
    <div className="hooks" role="group" aria-label="Hook variants">
      <div className="hooks-h">
        <span className="label">Hooks</span>
        <span className="meta-s">{p.approved_variant ? 'Approved' : `${vs.length} versions, approve one to export`}</span>
      </div>
      <div className="hooks-row">
        {vs.map((v, k) => {
          const main = !!p.words[v.hook_words[0]]?.kept
          const on = !!v.render.url && preview === v.render.url
          return (
            <div key={v.id} className={`hook-card${on ? ' is-on' : ''}`} title={v.note || v.text}>
              <div className="hook-top">
                <span className="hook-n">{k + 1}</span>
                <span className="hook-label">{v.label}</span>
                <span className="hook-score tc">{v.score ?? '-'}/10</span>
              </div>
              <div className="hook-meta">{v.pattern || 'No pattern match'}{main ? ', in the edit' : ''}</div>
              <div className="hook-acts">
                <button className={`ib xs play-mini ${on ? 'is-playing' : ''}`} disabled={!v.render.url} aria-label={on ? `Back to the edit` : `Preview hook ${k + 1}`}
                  onClick={() => setPreview(on ? null : v.render.url)}>
                  {on ? <Pause size={11} strokeWidth={1.5} fill="currentColor" /> : <Play size={11} strokeWidth={1.5} fill="currentColor" />}
                </button>
                {p.approved_variant === v.id
                  ? <span className="hook-ok"><Check size={12} strokeWidth={2} />Approved</span>
                  : <button className="pill outline hook-approve" disabled={busy} onClick={() => { setPreview(null); patch({ approved_variant: v.id }) }}>Approve</button>}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
