import { useEffect, useRef, useState } from 'react'
import { AlertCircle, Film, Trash2, Upload } from 'lucide-react'
import { api, MOCK, toast, type ProjectSummary } from './api'
import { fmt } from './edl'

function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  const d = Math.floor(s / 86400)
  return d === 1 ? 'yesterday' : `${d}d ago`
}

export default function Library() {
  const [items, setItems] = useState<ProjectSummary[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [drag, setDrag] = useState(false)
  const [upload, setUpload] = useState<{ name: string; frac: number } | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const load = () => api.list().then((x) => { setItems(x.sort((a, b) => b.created.localeCompare(a.created))); setFailed(false) }, () => setFailed(true))
  useEffect(() => {
    load()
    const t = setInterval(load, 4000)
    return () => clearInterval(t)
  }, [])

  async function send(file?: File) {
    if (!file) return
    if (!file.type.startsWith('video/') && !/\.(mov|mp4|m4v|webm|mkv)$/i.test(file.name)) return toast('that is not a video file')
    setUpload({ name: file.name, frac: 0 })
    try {
      const p = await api.upload(file, (frac) => setUpload({ name: file.name, frac }))
      location.hash = `#/p/${p.id}`
    } catch (e) {
      toast((e as Error).message)
      setUpload(null)
    }
  }

  async function remove(e: React.MouseEvent, id: string) {
    e.stopPropagation()
    if (!confirm('delete this project?')) return
    await api.remove(id).catch((err) => toast(err.message))
    load()
  }

  return (
    <div className="library">
      <header className="topbar">
        <div className="topbar-left"><span className="wordmark">cutroom</span></div>
        <div className="topbar-right">
          {MOCK && <span className="meta">mock data</span>}
          <span className="meta">local, port 8787</span>
        </div>
      </header>

      <main className="lib-main">
        <button
          className={`drop ${drag ? 'is-drag' : ''} ${upload ? 'is-busy' : ''}`}
          onClick={() => !upload && input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); if (!upload) send(e.dataTransfer.files[0]) }}
          aria-label="upload a raw take"
        >
          {upload ? (
            <div className="drop-progress">
              <div className="drop-file"><Film size={16} strokeWidth={1.5} /> {upload.name.toLowerCase()}<span className="meta">{Math.round(upload.frac * 100)}%</span></div>
              <div className="progress"><div style={{ transform: `scaleX(${upload.frac})` }} /></div>
              <div className="meta">{upload.frac < 1 ? 'uploading the take' : 'starting the edit'}</div>
            </div>
          ) : (
            <div className="drop-copy">
              <Upload size={18} strokeWidth={1.5} className="drop-icon" />
              <b>drop your raw take, retakes and all</b>
              <span>cutroom cuts the fillers, silences and earlier takes, adds captions and music, and hands back a 9:16 reel</span>
              <span className="meta">mov, mp4 or webm, or click to choose a file</span>
            </div>
          )}
          {!upload && (
            <ol className="drop-steps" aria-label="what happens to the take">
              {['copy the take', 'listen for every word', 'pick the best takes', 'add captions', 'pick music by mood', 'add b-roll you drop in', 'make the cover', 'render 1080 × 1920'].map((s, i) => (
                <li key={s}><span className="meta">{String(i + 1).padStart(2, '0')}</span>{s}</li>
              ))}
            </ol>
          )}
        </button>
        <input ref={input} type="file" accept="video/*" hidden onChange={(e) => send(e.target.files?.[0])} />

        <section className="lib-section">
          <div className="section-head">
            <span className="panel-title">projects</span>
            {items && <span className="meta">{items.length}</span>}
          </div>
          {failed && !items && <div className="empty"><AlertCircle size={16} strokeWidth={1.5} /> could not reach the server on port 8787</div>}
          {!items && !failed && <div className="grid">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="card skeleton" />)}</div>}
          {items?.length === 0 && <div className="empty">no projects yet, your first reel starts with a take above</div>}
          {items && items.length > 0 && (
            <div className="grid">
              {items.map((p) => (
                <div key={p.id} className="card" role="link" tabIndex={0}
                  onClick={() => (location.hash = `#/p/${p.id}`)}
                  onKeyDown={(e) => e.key === 'Enter' && (location.hash = `#/p/${p.id}`)}>
                  <div className="card-thumb">
                    {p.cover_url ? <img src={p.cover_url} alt="" /> : (
                      <div className="thumb-state">
                        {p.status === 'error' ? <AlertCircle size={16} strokeWidth={1.5} className="neg" /> : <Film size={16} strokeWidth={1.5} />}
                        <span>{p.status === 'error' ? 'this edit stopped' : 'editing'}</span>
                      </div>
                    )}
                    <button className="icon-btn sm card-del" aria-label={`delete ${p.name}`} onClick={(e) => remove(e, p.id)}><Trash2 size={14} strokeWidth={1.5} /></button>
                  </div>
                  <div className="card-meta">
                    <div className="card-name">{p.name}</div>
                    <div className="card-sub">
                      <StatusText status={p.status} />
                      <span className="meta">{p.duration != null ? fmt(p.duration) : ago(p.created)}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  )
}

export function StatusText({ status }: { status: string }) {
  const label = status === 'processing' ? 'editing' : status
  return <span className={`status status-${status}`}><span className="dot" aria-hidden />{label}</span>
}
