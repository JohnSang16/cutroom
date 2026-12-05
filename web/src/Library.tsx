import { useEffect, useRef, useState } from 'react'
import { AlertCircle, ChevronDown, ChevronUp, Hourglass, Home, LayoutGrid, List, NotebookPen, Plus, ScanSearch, Search, Trash2, Upload, X } from 'lucide-react'
import { api, MOCK, savedPlan, setSavedPlan, toast, type Project, type ProjectSummary } from './api'
import { fmtShort, outSegments } from './edl'
import { MOCK_FRAME } from './mock'

const ic = { size: 15, strokeWidth: 1.5 }
const sm = { size: 13, strokeWidth: 1.5 }
const STATUS: Record<string, string> = { processing: 'Editing', rendering: 'Rendering', ready: 'Ready', error: 'Stopped', idle: 'Idle' }

export function ago(iso: string) {
  const d = new Date(iso)
  const s = (Date.now() - d.getTime()) / 1000
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (s < 60) return 'Just now'
  if (s < 3600) { const m = Math.floor(s / 60); return `${m} ${m === 1 ? 'minute' : 'minutes'} ago` }
  if (new Date().toDateString() === d.toDateString()) return `Today at ${time}`
  if (new Date(Date.now() - 86400e3).toDateString() === d.toDateString()) return `Yesterday at ${time}`
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
}

/** shared left rail for Home and Plan a video */
export function Side({ on, onNew, onOpen }: { on: 'home' | 'plan' | 'study'; onNew: () => void; onOpen: () => void }) {
  return (
    <aside className="side">
      <div className="brand"><div className="mark"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12" /></svg></div><b>cutroom</b></div>
      <button className="pill primary" onClick={onNew}><Plus {...sm} />New project</button>
      <button className="side-link" onClick={onOpen}>Open project</button>
      <div className="side-rule" />
      <nav className="nav">
        <a className={on === 'home' ? 'on' : ''} href="#/"><Home {...ic} />Home</a>
        <a className={on === 'plan' ? 'on' : ''} href="#/plan"><NotebookPen {...ic} />Plan a video</a>
        <a className={on === 'study' ? 'on' : ''} href="#/study"><ScanSearch {...ic} />Study a reel</a>
      </nav>
      {MOCK && <div className="side-foot">Mock data. The server on port 8787 isn’t connected.</div>}
    </aside>
  )
}

/** a hidden file input plus the upload flow, shared by every "new project" entry point */
export function useUpload() {
  const input = useRef<HTMLInputElement>(null)
  const [upload, setUpload] = useState<{ name: string; frac: number } | null>(null)
  async function send(file?: File) {
    if (!file) return
    if (!file.type.startsWith('video/') && !/\.(mov|mp4|m4v|webm|mkv)$/i.test(file.name)) return toast('That isn’t a video file')
    setUpload({ name: file.name, frac: 0 })
    try {
      const p = await api.upload(file, (frac) => setUpload({ name: file.name, frac }))
      location.hash = `#/p/${p.id}`
    } catch (e) {
      toast((e as Error).message)
      setUpload(null)
    }
  }
  const pick = () => !upload && input.current?.click()
  const el = <input ref={input} type="file" accept="video/*" hidden onChange={(e) => send(e.target.files?.[0])} />
  return { upload, send, pick, el }
}

type Detail = { style: string | null; length: number | null }

export default function Library() {
  const [items, setItems] = useState<ProjectSummary[] | null>(null)
  const [detail, setDetail] = useState<Record<string, Detail>>({})
  const [failed, setFailed] = useState(false)
  const [drag, setDrag] = useState(false)
  const [q, setQ] = useState('')
  const [view, setView] = useState<'list' | 'grid'>(() => (localStorage.getItem('cutroom.view') === 'grid' ? 'grid' : 'list'))
  const [hideTips, setHideTips] = useState(() => localStorage.getItem('cutroom.hideSuggestions') === '1')
  const seen = useRef<Record<string, string>>({})
  const recent = useRef<HTMLDivElement>(null)
  const { upload, send, pick, el } = useUpload()
  const [plan, setPlan] = useState(savedPlan)
  const clearPlan = () => { setSavedPlan(null); setPlan(null) }

  const load = () => api.list().then((x) => { setItems(x.sort((a, b) => b.created.localeCompare(a.created))); setFailed(false) }, () => setFailed(true))
  useEffect(() => {
    load()
    const t = setInterval(load, 4000)
    return () => clearInterval(t)
  }, [])

  // the list endpoint has no style or length, so read each project once per status/version change
  useEffect(() => {
    for (const p of items ?? []) {
      const key = `${p.status}:${p.render?.version ?? 0}`
      if (seen.current[p.id] === key) continue
      seen.current[p.id] = key
      api.get(p.id).then((full: Project) => {
        const segs = outSegments(full.segments)
        setDetail((d) => ({ ...d, [p.id]: { style: full.style_sheet ?? null, length: segs.length ? segs[segs.length - 1].oe : full.source?.duration ?? null } }))
      }, () => {})
    }
  }, [items])

  useEffect(() => localStorage.setItem('cutroom.view', view), [view])
  const toggleTips = () => setHideTips((h) => { localStorage.setItem('cutroom.hideSuggestions', h ? '0' : '1'); return !h })

  async function remove(e: React.MouseEvent, id: string) {
    e.stopPropagation()
    if (!confirm('Delete this project?')) return
    await api.remove(id).catch((err) => toast(err.message))
    load()
  }

  const shown = (items ?? []).filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase()))
  const open = (id: string) => (location.hash = `#/p/${id}`)
  const toRecent = () => recent.current?.scrollIntoView({ behavior: 'smooth' })
  const today = new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })
  const status = (p: ProjectSummary) => <span className="status"><i className={`dot dot-${p.status}`} />{STATUS[p.status] ?? p.status}</span>
  const length = (p: ProjectSummary) => { const l = p.duration ?? detail[p.id]?.length; return l ? fmtShort(l) : '' }

  return (
    <div className="home">
      <Side on="home" onNew={() => (location.hash = '#/import')} onOpen={toRecent} />
      {el}

      <main className="main">
        <div className="hello">
          <div>
            <h1>Your reels</h1>
            <span className="hello-sub">{today}</span>
          </div>
          <button className="pill ghost" onClick={toggleTips} aria-expanded={!hideTips}>
            {hideTips ? <ChevronDown {...sm} /> : <ChevronUp {...sm} />}{hideTips ? 'Show suggestions' : 'Hide suggestions'}
          </button>
        </div>

        {!hideTips && (
          <div className="tips">
            <section
              className={`tip tip-drop ${drag ? 'is-drag' : ''}`}
              onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); if (!upload) send(e.dataTransfer.files[0]) }}
            >
              <div className="tip-img"><img src={items?.find((p) => p.cover_url)?.cover_url ?? MOCK_FRAME} alt="" /><span className="tip-badge"><Upload {...sm} />Drop it here</span></div>
              <div className="tip-body">
                <h2>Drop a raw take. Get a cut reel.</h2>
                <p>One unedited talking-head video, MP4 or MOV, retakes and all. <span>cutroom removes the retakes and fillers, then builds a 9:16 cut with captions and music.</span></p>
                {plan && !upload && (
                  <span className="chip plan-chip" title="This upload is checked against the script you planned">
                    Using plan: {plan.topic}
                    <button className="ib xs" aria-label="Stop using this plan" onClick={clearPlan}><X size={12} strokeWidth={1.75} /></button>
                  </span>
                )}
                {upload ? (
                  <div className="drop-progress" role="status">
                    <div className="drop-file"><span>{upload.frac < 1 ? 'Uploading' : 'Starting the edit'}, {upload.name}</span><span>{Math.round(upload.frac * 100)}%</span></div>
                    <div className="bar"><i style={{ transform: `scaleX(${upload.frac})` }} /></div>
                  </div>
                ) : (
                  <div className="acts"><button className="pill primary" onClick={pick}>Choose a file</button><span className="fmt">Runs on this Mac. Nothing leaves it.</span></div>
                )}
              </div>
            </section>
            <div className="tip-col">
              <a className="tip tip-small" href="#/plan">
                <div className="tip-icon"><NotebookPen size={18} strokeWidth={1.5} /></div>
                <div className="tip-body"><h3>Plan your next video</h3><p>Give it a topic, get hooks, an outline and a call to action.</p><span className="tip-link">Open the script coach</span></div>
              </a>
              <div className="tip tip-small">
                <div className="tip-icon"><Hourglass size={18} strokeWidth={1.5} /></div>
                <div className="tip-body"><h3>Rehook every 25 seconds</h3><p>Viewers drift off in the middle of a reel. A new question or reveal every 25 seconds pulls them back before they scroll.</p></div>
              </div>
            </div>
          </div>
        )}

        <div className="sh" ref={recent}>
          <h3>Recent</h3>
          {items && <span className="cnt">{items.length} {items.length === 1 ? 'project' : 'projects'}</span>}
          <label className="search filter">
            <Search {...sm} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter recent projects" aria-label="Filter recent projects" />
          </label>
          <div className="seg" role="radiogroup" aria-label="View">
            <button role="radio" aria-checked={view === 'list'} aria-label="List" className={`seg-btn icon ${view === 'list' ? 'on' : ''}`} onClick={() => setView('list')}><List {...sm} /></button>
            <button role="radio" aria-checked={view === 'grid'} aria-label="Grid" className={`seg-btn icon ${view === 'grid' ? 'on' : ''}`} onClick={() => setView('grid')}><LayoutGrid {...sm} /></button>
          </div>
        </div>

        {failed && !items && <div className="empty"><AlertCircle {...ic} /> Can’t reach the server on port 8787</div>}
        {items && items.length === 0 && <div className="empty">No projects yet. Your first reel starts with a raw take.</div>}
        {items && items.length > 0 && q && shown.length === 0 && <div className="empty">No projects match “{q}”</div>}

        {view === 'list' ? (
          <table className="recent">
            <thead><tr><th>Name</th><th>Style</th><th className="num">Length</th><th>Status</th><th>Modified</th><th aria-label="Actions" /></tr></thead>
            <tbody>
              {!items && !failed && [0, 1, 2].map((i) => <tr key={i} className="sk"><td colSpan={6}><div className="skeleton" /></td></tr>)}
              {shown.map((p) => (
                <tr key={p.id} tabIndex={0} onClick={() => open(p.id)} onKeyDown={(e) => e.key === 'Enter' && open(p.id)}>
                  <td><div className="name-cell"><span className="mini">{p.cover_url && <img src={p.cover_url} alt="" />}</span><span className="nm">{p.name}</span></div></td>
                  <td className="t2">{detail[p.id] ? detail[p.id].style ?? 'Default' : ''}</td>
                  <td className="num tc t2">{length(p)}</td>
                  <td>{status(p)}</td>
                  <td className="t2">{ago(p.created)}</td>
                  <td className="act"><button className="ib" aria-label={`Delete ${p.name}`} title="Delete" onClick={(e) => remove(e, p.id)}><Trash2 {...sm} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="grid">
            {shown.map((p) => (
              <div key={p.id} className="card" role="link" tabIndex={0} onClick={() => open(p.id)} onKeyDown={(e) => e.key === 'Enter' && open(p.id)}>
                <div className="th">
                  {p.cover_url ? <img src={p.cover_url} alt="" /> : <div className="th-empty">{p.status === 'error' ? 'This edit stopped' : 'Cover after the first render'}</div>}
                  <span className={`st ${p.status === 'processing' || p.status === 'rendering' ? 'live' : ''}`}><i className={`dot dot-${p.status}`} />{STATUS[p.status] ?? p.status}</span>
                  {length(p) && <span className="dur tc">{length(p)}</span>}
                  <button className="del" aria-label={`Delete ${p.name}`} onClick={(e) => remove(e, p.id)}><Trash2 {...sm} /></button>
                </div>
                <div className="nm">{p.name}</div>
                <div className="md">{ago(p.created)}{p.render?.version ? `, v${p.render.version}` : ''}</div>
              </div>
            ))}
            {items && !q && (
              <button className="card empty" onClick={pick}><div className="th"><div><Plus size={20} strokeWidth={1.5} />New project</div></div></button>
            )}
          </div>
        )}
      </main>
    </div>
  )
}
