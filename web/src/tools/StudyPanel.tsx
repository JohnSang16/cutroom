import { useEffect, useState } from 'react'
import { Gauge, Link2, Wand2 } from 'lucide-react'
import { api, toast, type Recipe, type Study } from '../api'
import { cap, isBusy } from '../edl'
import type { PanelProps } from '../Editor'

/** study a reference reel, measure its edit (cuts, punch ins, sfx, music, captions), apply it as one undo step */
export default function StudyPanel({ p, run }: PanelProps) {
  const [list, setList] = useState<Study[] | null>(null)
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const load = () => api.studies().then(setList, (e) => { toast(e.message); setList([]) })
  useEffect(() => { load() }, [])

  const start = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy('new')
    try { await api.study(url.trim()); setUrl(''); await load() } catch (x) { toast((x as Error).message) } finally { setBusy(null) }
  }
  const measure = async (s: Study) => {
    setBusy(s.id)
    try {
      const r = await api.recipe(s.id)
      setList((xs) => (xs ?? []).map((x) => (x.id === s.id ? { ...x, recipe: r.recipe } : x)))
      setOpen(s.id)
    } catch (x) { toast((x as Error).message) } finally { setBusy(null) }
  }

  return (
    <>
      <div className="sec">
        <span className="label">Study a reel</span>
        <form className="inline-form" onSubmit={start}>
          <div className="input-icon"><Link2 size={14} strokeWidth={1.5} /><input className="input" placeholder="Instagram or TikTok link" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Reel link" /></div>
          <button className="pill outline" disabled={!/^https?:\/\//.test(url.trim()) || busy === 'new'}>{busy === 'new' ? 'Starting' : 'Study'}</button>
        </form>
        <p className="muted">Measures the cuts, punch ins, sound effects, music and captions, then copies them onto this edit.</p>
      </div>
      <div className="sec">
        <div className="sec-h"><span className="label">References</span><span className="meta-s">{list?.length ?? ''}</span></div>
        <div className="list">
          {!list && [0, 1].map((i) => <div key={i} className="row-item skeleton" />)}
          {list?.map((s) => (
            <div key={s.id} className="study">
              <button className="row-item" onClick={() => setOpen(open === s.id ? null : s.id)} aria-expanded={open === s.id}>
                <span className="row-title">{s.title || s.url}{s.creator && <span className="meta">, {s.creator}</span>}</span>
                <span className="meta-s">{s.status === 'running' ? cap(s.step ?? 'working') : s.duration ? `${Math.round(s.duration)}s` : cap(s.status)}</span>
              </button>
              {open === s.id && (
                <div className="study-b">
                  {s.hook && <p className="short-why">“{s.hook}”</p>}
                  {s.recipe ? <RecipeView r={s.recipe} /> : <p className="muted">Not measured yet.</p>}
                  <div className="btn-row">
                    <button className="pill outline sm" disabled={busy === s.id || s.status === 'running'} onClick={() => measure(s)}>
                      <Gauge size={12} strokeWidth={1.5} />{busy === s.id ? 'Measuring' : s.recipe ? 'Measure again' : 'Measure'}
                    </button>
                    <button className="pill primary sm" disabled={!s.recipe || isBusy(p)} onClick={() => run(() => api.applyRecipe(p.id, s.id))}>
                      <Wand2 size={12} strokeWidth={1.5} />Apply to this edit
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
          {list?.length === 0 && <div className="empty">No references yet. Paste a reel you want to edit like.</div>}
        </div>
      </div>
    </>
  )
}

function RecipeView({ r }: { r: Recipe }) {
  const cuts = r.cuts ?? []
  const span = cuts.length > 1 ? (cuts[cuts.length - 1] - cuts[0]) / (cuts.length - 1) : null
  const roles = Object.entries((r.sfx ?? []).reduce<Record<string, number>>((a, x) => ({ ...a, [x.role]: (a[x.role] ?? 0) + 1 }), {}))
  const rows: [string, string][] = [
    ['Cuts', cuts.length ? `${cuts.length}${span ? `, one every ${span.toFixed(1)}s` : ''}` : 'none'],
    ['Punch ins', String(r.punch_ins?.length ?? 0)],
    ['Sound effects', roles.length ? roles.map(([k, n]) => `${n} ${k}`).join(', ') : 'none'],
    ['Music', r.music ? [r.music.bpm && `${Math.round(r.music.bpm)} bpm`, r.music.level_db != null && `${r.music.level_db} dB`].filter(Boolean).join(', ') || 'yes' : 'none'],
    ['Captions', r.captions ? [r.captions.max_words && `${r.captions.max_words} words`, r.captions.style, r.captions.case, r.captions.animation].filter(Boolean).join(', ') : 'none'],
  ]
  return <dl className="facts">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
}
