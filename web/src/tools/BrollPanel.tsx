import { useEffect, useRef, useState } from 'react'
import { Check, CircleDashed, Plus, Upload, X } from 'lucide-react'
import { api, toast, type BrollItem } from '../api'
import { fmt } from '../edl'
import type { PanelProps } from '../Editor'

export default function BrollPanel({ p, patch, time, seek }: PanelProps) {
  const [items, setItems] = useState<BrollItem[] | null>(null)
  const [folder, setFolder] = useState('all')
  const [sel, setSel] = useState<string | null>(null)
  const [uploadFolder, setUploadFolder] = useState('')
  const [uploading, setUploading] = useState(false)
  const file = useRef<HTMLInputElement>(null)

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

  const insert = () => sel && patch({ broll: [...p.broll, { file: sel, at: +time.toFixed(2), dur: 2.5 }].sort((a, b) => a.at - b.at) })
  const removeAt = (i: number) => patch({ broll: p.broll.filter((_, j) => j !== i) })

  return (
    <div className="panel">
      <div className="panel-head"><h3>b-roll</h3></div>

      {p.keywords && p.keywords.length > 0 && (
        <>
          <div className="field-label">keywords <span className="muted tnum">{p.keywords.filter((k) => k.matched).length}/{p.keywords.length} matched</span></div>
          <ul className="kw-list">
            {p.keywords.map((k, i) => (
              <li key={i}>
                <button className={`kw ${k.matched ? 'is-matched' : ''}`} onClick={() => seek(k.at)}>
                  {k.matched ? <Check size={12} strokeWidth={2.5} /> : <CircleDashed size={12} />}
                  <span className="kw-word">{k.word}</span>
                  <span className="muted tnum">{fmt(k.at)}</span>
                  <span className="kw-state">{typeof k.matched === 'string' ? k.matched.split('/').pop() : k.matched ? 'matched' : 'drop one in'}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="divider" />
        </>
      )}

      <div className="chips chips-tight">
        {folders.map((f) => <button key={f} className={`chip ${folder === f ? 'is-on' : ''}`} onClick={() => setFolder(f)}>{f}</button>)}
      </div>
      <div className="broll-grid">
        {!items && [0, 1, 2, 3].map((i) => <div key={i} className="broll-item skeleton" />)}
        {shown.map((b) => (
          <button key={b.file} className={`broll-item ${sel === b.file ? 'is-on' : ''}`} onClick={() => setSel(sel === b.file ? null : b.file)}
            aria-pressed={sel === b.file} title={b.file}>
            {b.kind === 'video' && !b.url.startsWith('data:') ? <video src={`${b.url}#t=0.5`} muted preload="metadata" /> : <img src={b.url} alt="" />}
            {b.kind === 'video' && <span className="broll-kind">video</span>}
            <span className="broll-name">{b.file.split('/').pop()}</span>
          </button>
        ))}
        {items?.length === 0 && <div className="empty tight">drop files into data/broll or upload one</div>}
      </div>

      <button className="btn btn-primary btn-block" disabled={!sel} onClick={insert}>
        <Plus size={14} /> insert at playhead <span className="tnum btn-sub">{fmt(time)}</span>
      </button>

      <div className="inline-form">
        <input className="input" placeholder="folder" value={uploadFolder} onChange={(e) => setUploadFolder(e.target.value)} aria-label="upload folder" list="broll-folders" />
        <datalist id="broll-folders">{folders.slice(1).map((f) => <option key={f} value={f} />)}</datalist>
        <button className="btn" onClick={() => file.current?.click()} disabled={uploading}><Upload size={14} /> {uploading ? 'uploading…' : 'upload'}</button>
        <input ref={file} type="file" accept="image/*,video/*" hidden onChange={(e) => upload(e.target.files?.[0])} />
      </div>

      {p.broll.length > 0 && (
        <>
          <div className="divider" />
          <div className="field-label">in this reel</div>
          <ul className="placed">
            {p.broll.map((b, i) => (
              <li key={i}>
                <button className="placed-main" onClick={() => seek(b.at)}>
                  <span className="tnum muted">{fmt(b.at)}</span>
                  <span className="placed-name">{b.file.split('/').pop()}</span>
                  <span className="tnum muted">{b.dur}s</span>
                </button>
                <button className="icon-btn sm" aria-label={`remove ${b.file}`} onClick={() => removeAt(i)}><X size={13} /></button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
