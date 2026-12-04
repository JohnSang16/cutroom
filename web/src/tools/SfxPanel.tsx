import { useEffect, useRef, useState } from 'react'
import { Pause, Play, Plus, Upload } from 'lucide-react'
import { api, toast, type SfxItem } from '../api'
import { cap, fmt } from '../edl'
import type { PanelProps } from '../Editor'

const CATS = ['transition', 'suspense', 'popup', 'meme', 'reward', 'money', 'wake']

export default function SfxPanel({ p, patch, time }: PanelProps) {
  const [items, setItems] = useState<SfxItem[] | null>(null)
  const [playing, setPlaying] = useState<string | null>(null)
  const [cat, setCat] = useState('meme')
  const [uploading, setUploading] = useState(false)
  const audio = useRef<HTMLAudioElement | null>(null)
  const file = useRef<HTMLInputElement>(null)

  useEffect(() => { api.sfx().then(setItems, (e) => { toast(e.message); setItems([]) }) }, [])
  useEffect(() => () => audio.current?.pause(), [])

  function preview(x: SfxItem) {
    audio.current?.pause()
    if (playing === x.file) return setPlaying(null)
    const a = new Audio(x.url)
    a.volume = 0.6
    a.onended = () => setPlaying(null)
    a.play().then(() => setPlaying(x.file), () => setPlaying(null))
    audio.current = a
  }

  async function upload(f?: File) {
    if (!f) return
    setUploading(true)
    try {
      const x = await api.addSfx(f, cat)
      setItems((xs) => [...(xs ?? []).filter((y) => y.file !== x.file), x])
    } catch (e) { toast((e as Error).message) } finally { setUploading(false) }
  }

  const insert = (x: SfxItem) => patch({ sfx: [...(p.sfx ?? []), { at: +time.toFixed(2), name: x.name, gain_db: -14 }].sort((a, b) => a.at - b.at) })

  return (
    <>
      {CATS.map((c) => {
        const xs = (items ?? []).filter((x) => x.category === c)
        if (items && !xs.length && c !== 'meme') return null
        return (
          <div key={c} className="sec">
            <div className="label">{cap(c)} <span className="meta">{xs.length}</span></div>
            <div className="list">
              {!items && <div className="row-item skeleton" />}
              {xs.map((x) => (
                <div key={x.file} className="row-item">
                  <button className={`row-icon play-mini ${playing === x.file ? 'is-playing' : ''}`} aria-label={`Preview ${x.name}`} onClick={() => preview(x)}>
                    {playing === x.file ? <Pause size={12} strokeWidth={1.75} /> : <Play size={12} strokeWidth={1.75} />}
                  </button>
                  <span className="row-title">{x.name}</span>
                  <button className="ib xs" aria-label={`Add ${x.name} at ${fmt(time)}`} title={`Add at playhead, ${fmt(time)}`} onClick={() => insert(x)}><Plus size={14} strokeWidth={1.5} /></button>
                </div>
              ))}
              {items && !xs.length && <div className="empty">Drop your own meme sounds here, vine boom, bruh, huh</div>}
            </div>
          </div>
        )
      })}

      <div className="sec">
        <div className="label">Upload</div>
        <div className="inline-form">
          <select className="input" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Sound category">
            {CATS.map((c) => <option key={c} value={c}>{cap(c)}</option>)}
          </select>
          <button className="pill outline" onClick={() => file.current?.click()} disabled={uploading}><Upload size={14} strokeWidth={1.5} /> {uploading ? 'Uploading' : 'Choose file'}</button>
          <input ref={file} type="file" accept="audio/*" hidden onChange={(e) => { upload(e.target.files?.[0]); e.target.value = '' }} />
        </div>
      </div>
    </>
  )
}
