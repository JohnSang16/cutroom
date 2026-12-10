import { useEffect, useRef, useState } from 'react'
import { Check, CircleDashed, Download, Plus, Search, Upload, X } from 'lucide-react'
import { api, toast, type BrollItem, type CommonsHit } from '../api'
import { fmt } from '../edl'
import type { PanelProps } from '../Editor'

export default function BrollPanel({ p, patch, time, seek }: PanelProps) {
  const [items, setItems] = useState<BrollItem[] | null>(null)
  const [folder, setFolder] = useState('all')
  const [sel, setSel] = useState<string | null>(null)
  const [uploadFolder, setUploadFolder] = useState('')
  const [uploading, setUploading] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const [ref, setRef] = useState('')
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<CommonsHit[] | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => { api.broll().then(setItems, (e) => { toast(e.message); setItems([]) }) }, [])

  const folders = ['all', ...new Set((items ?? []).map((i) => i.folder))]
  const shown = (items ?? []).filter((i) => folder === 'all' || i.folder === folder)

  async function upload(f?: File) {
    if (!f) return
    setUploading(true)
    try {
      const item = await api.addBroll(f, uploadFolder.trim() || (folder !== 'all' ? folder : 'uploads'))
      setItems((x) => [...(x ?? []), item])
      setSel(item.file)
    } catch (e) { toast((e as Error).message) } finally { setUploading(false) }
  }

  async function addRef(r: string) {
    if (!r.trim()) return
    setBusy(true)
    try {
      const item = await api.fetchBroll(r.trim())
      setItems((x) => [...(x ?? []).filter((i) => i.file !== item.file), item])
      setSel(item.file)
      setRef('')
    } catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }
  async function search() {
    if (!q.trim()) return
    setBusy(true)
    try { setHits(await api.searchBroll(q)) } catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }
  async function describe(f: string, desc: string) {
    try { const item = await api.noteBroll(f, { desc }); setItems((x) => (x ?? []).map((i) => (i.file === f ? item : i))) } catch (e) { toast((e as Error).message) }
  }
  const selected = (items ?? []).find((i) => i.file === sel)

  const insert = () => sel && patch({ broll: [...p.broll, { file: sel, at: +time.toFixed(2), dur: 2.5 }].sort((a, b) => a.at - b.at) })
  const removeAt = (i: number) => patch({ broll: p.broll.filter((_, j) => j !== i) })

  return (
    <>
      {p.keywords && p.keywords.length > 0 && (
        <div className="sec">
          <div className="label">Words that want b-roll <span className="meta">{p.keywords.filter((k) => k.matched).length} of {p.keywords.length} matched</span></div>
          <div className="list">
            {p.keywords.map((k, i) => (
              <button key={i} className={`row-item kw ${k.matched ? 'is-matched' : ''}`} onClick={() => seek(k.at)}>
                <span className="row-icon">{k.matched ? <Check size={14} strokeWidth={1.75} /> : <CircleDashed size={14} strokeWidth={1.5} />}</span>
                <span className="kw-word">{k.word}</span>
                <span className="meta">{fmt(k.at)}</span>
                <span className="kw-state">{typeof k.matched === 'string' ? k.matched.split('/').pop() : k.matched ? 'Matched' : 'Needs a clip'}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="sec">
        <div className="filter-row" role="tablist" aria-label="Folder">
          {folders.map((f) => <button key={f} role="tab" aria-selected={folder === f} className={`filter ${folder === f ? 'is-on' : ''}`} onClick={() => setFolder(f)}>{f[0].toUpperCase() + f.slice(1)}</button>)}
        </div>
        <div className="broll-grid">
          {!items && [0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="broll-item skeleton" />)}
          {shown.map((b) => (
            <button key={b.file} className={`broll-item ${sel === b.file ? 'is-on' : ''}`} onClick={() => setSel(sel === b.file ? null : b.file)}
              aria-pressed={sel === b.file} title={b.file}>
              {b.kind === 'video' && !b.url.startsWith('data:') ? <video src={`${b.url}#t=0.5`} muted preload="metadata" /> : <img src={b.url} alt="" />}
              <span className="broll-name">{b.file.split('/').pop()}</span>
            </button>
          ))}
        </div>
        {items?.length === 0 && <div className="empty">Drop files into data/broll, or upload one</div>}
        <button className="pill primary block" disabled={!sel} onClick={insert}>
          <Plus size={14} strokeWidth={1.75} /> Insert at playhead <span className="btn-meta">{fmt(time)}</span>
        </button>
      </div>

      <div className="sec">
        <div className="label">Find footage <span className="meta">Pexels, Mixkit, Commons</span></div>
        <div className="inline-form">
          <input className="input" placeholder="Pexels or Mixkit link, or a Commons File: page" value={ref} onChange={(e) => setRef(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addRef(ref)} aria-label="Clip link" />
          <button className="pill outline" onClick={() => addRef(ref)} disabled={busy || !ref.trim()}><Download size={14} strokeWidth={1.5} /> {busy ? 'working' : 'add'}</button>
        </div>
        <div className="inline-form">
          <input className="input" placeholder="Search pictures on Commons" value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && search()} aria-label="Picture search" />
          <button className="pill outline" onClick={search} disabled={busy || !q.trim()}><Search size={14} strokeWidth={1.5} /> search</button>
        </div>
        {hits && hits.length === 0 && <div className="empty">No pictures found</div>}
        <div className="broll-grid">
          {(hits ?? []).map((h) => (
            <button key={h.page} className="broll-item" onClick={() => addRef(h.page)} disabled={busy} title={`${h.title}, ${h.licence}`}>
              <img src={h.thumb} alt="" />
              <span className="broll-name">{h.licence}</span>
            </button>
          ))}
        </div>
      </div>

      {selected && (
        <div className="sec">
          <div className="label">What it shows {selected.licence && <span className="meta">{selected.licence}</span>}</div>
          {selected.full_screen_ok === false && <div className="meta">Too small for full screen, use it in a card</div>}
          <input className="input" key={selected.file} defaultValue={selected.desc ?? ''} placeholder="A few words, so keywords can find it"
            onBlur={(e) => e.target.value !== (selected.desc ?? '') && describe(selected.file, e.target.value)} aria-label="Description" />
        </div>
      )}

      <div className="sec">
        <div className="label">Upload</div>
        <div className="inline-form">
          <input className="input" placeholder="Folder" value={uploadFolder} onChange={(e) => setUploadFolder(e.target.value)} aria-label="Upload folder" list="broll-folders" />
          <datalist id="broll-folders">{folders.slice(1).map((f) => <option key={f} value={f} />)}</datalist>
          <button className="pill outline" onClick={() => file.current?.click()} disabled={uploading}><Upload size={14} strokeWidth={1.5} /> {uploading ? 'uploading' : 'choose file'}</button>
          <input ref={file} type="file" accept="image/*,video/*" hidden onChange={(e) => upload(e.target.files?.[0])} />
        </div>
      </div>

      {p.broll.length > 0 && (
        <div className="sec">
          <div className="label">In this reel <span className="meta">{p.broll.length}</span></div>
          <div className="list">
            {p.broll.map((b, i) => (
              <div key={i} className="row-item">
                <button className="row-main" onClick={() => seek(b.at)}>
                  <span className="meta">{fmt(b.at)}</span>
                  <span className="row-title">{b.file.split('/').pop()}</span>
                  <span className="meta">{b.dur}s</span>
                </button>
                <button className="ib xs" aria-label={`Remove ${b.file}`} onClick={() => removeAt(i)}><X size={14} strokeWidth={1.5} /></button>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  )
}
