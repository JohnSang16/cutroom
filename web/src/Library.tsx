import { useEffect, useRef, useState } from 'react'
import { Film, Trash2, Upload, AlertCircle } from 'lucide-react'
import { api, MOCK, toast, type ProjectSummary } from './api'
import { fmtShort } from './edl'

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
      <header className="lib-head">
        <div className="brand"><span className="brand-mark" aria-hidden />cutroom</div>
        {MOCK && <span className="pill pill-mock">mock data</span>}
      </header>

      <main className="lib-main">
        <button
          className={`drop ${drag ? 'is-drag' : ''} ${upload ? 'is-busy' : ''}`}
          onClick={() => !upload && input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); if (!upload) send(e.dataTransfer.files[0]) }}
          aria-label="upload a video"
        >
          {upload ? (
            <div className="drop-progress">
              <div className="drop-file"><Film size={16} /> {upload.name.toLowerCase()}</div>
              <div className="bar"><div className="bar-fill" style={{ width: `${upload.frac * 100}%` }} /></div>
              <div className="muted tnum">{upload.frac < 1 ? `uploading ${Math.round(upload.frac * 100)}%` : 'starting the edit…'}</div>
            </div>
          ) : (
            <>
              <div className="drop-icon"><Upload size={20} /></div>
              <div className="drop-title">drop your raw take, retakes and all</div>
              <div className="muted">or click to choose a file · mov, mp4, webm</div>
            </>
          )}
        </button>
        <input ref={input} type="file" accept="video/*" hidden onChange={(e) => send(e.target.files?.[0])} />

        <section className="lib-section">
          <div className="section-head">
            <h2>projects</h2>
            {items && <span className="muted tnum">{items.length}</span>}
          </div>
          {failed && !items && <div className="empty"><AlertCircle size={16} /> could not reach the server</div>}
          {!items && !failed && (
            <div className="grid">{[0, 1, 2, 3].map((i) => <div key={i} className="card skeleton" />)}</div>
          )}
          {items?.length === 0 && <div className="empty">no projects yet. your first reel starts above.</div>}
          {items && items.length > 0 && (
            <div className="grid">
              {items.map((p) => (
                <div key={p.id} className="card" role="link" tabIndex={0}
                  onClick={() => (location.hash = `#/p/${p.id}`)}
                  onKeyDown={(e) => e.key === 'Enter' && (location.hash = `#/p/${p.id}`)}>
                  <div className="card-thumb">
                    {p.cover_url ? <img src={p.cover_url} alt="" /> : (
                      <div className="thumb-empty">
                        {p.status === 'processing' || p.status === 'rendering' ? <span className="thumb-state"><span className="pulse-dot" />editing…</span> : p.status === 'error' ? <span className="thumb-state"><AlertCircle size={18} className="err" />could not edit this one</span> : <Film size={18} />}
                      </div>
                    )}
                    {p.duration != null && <span className="card-dur tnum">{fmtShort(p.duration)}</span>}
                    <button className="icon-btn card-del" aria-label={`delete ${p.name}`} onClick={(e) => remove(e, p.id)}><Trash2 size={14} /></button>
                  </div>
                  <div className="card-meta">
                    <div className="card-name">{p.name}</div>
                    <div className="card-sub">
                      <StatusPill status={p.status} />
                      <span className="muted">{ago(p.created)}</span>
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

export function StatusPill({ status, version }: { status: string; version?: number }) {
  const label = status === 'ready' ? 'ready' : status === 'processing' ? 'editing' : status === 'rendering' ? 'rendering' : status === 'error' ? 'error' : 'idle'
  return (
    <span className={`pill pill-${status}`}>
      <span className="dot" aria-hidden />
      {label}{version != null && status === 'ready' ? ` · v${version}` : ''}
    </span>
  )
}
