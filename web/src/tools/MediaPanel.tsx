import { useEffect, useRef, useState } from 'react'
import { Film, Image as ImageIcon, Music, Plus, Upload } from 'lucide-react'
import { api, coverUrl, toast, type BrollItem, type Track } from '../api'
import { fmt } from '../edl'
import { MOCK_FRAME } from '../mock'
import type { PanelProps } from '../Editor'

type Kind = 'all' | 'video' | 'audio' | 'image'
type Item = { key: string; name: string; kind: Exclude<Kind, 'all'>; thumb?: string; meta: string; use?: () => void; useLabel?: string }

/** project media bin with All, Video, Audio, Images chips, adapted from openreel-video (MIT, Augani), its AssetsPanel. holds the take, b-roll and music */
export default function MediaPanel({ p, patch, time }: PanelProps) {
  const [broll, setBroll] = useState<BrollItem[] | null>(null)
  const [music, setMusic] = useState<Track[]>([])
  const [kind, setKind] = useState<Kind>('all')
  const [sel, setSel] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  useEffect(() => {
    api.broll().then(setBroll, (e) => { toast(e.message); setBroll([]) })
    api.music().then(setMusic, () => {})
  }, [])

  async function add(f?: File) {
    if (!f) return
    setBusy(true)
    try {
      if (f.type.startsWith('audio/')) { const t = await api.attachMusic(f, f.name.replace(/\.[^.]+$/, '')); setMusic((m) => [...m, t]); setSel(`m:${t.slug}`) }
      else { const b = await api.addBroll(f, 'uploads'); setBroll((x) => [...(x ?? []), b]); setSel(`b:${b.file}`) }
    } catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }

  const items: Item[] = [
    ...(p.source ? [{ key: 'take', name: p.source.file.split('/').pop()!, kind: 'video' as const, thumb: p.render ? coverUrl(p) : MOCK_FRAME,
      meta: `Take, ${fmt(p.source.duration)}, ${p.source.width}x${p.source.height}` }] : []),
    ...(broll ?? []).map((b): Item => ({ key: `b:${b.file}`, name: b.file.split('/').pop()!, kind: b.kind, thumb: b.url, meta: `B-roll, ${b.folder}`,
      useLabel: 'Insert at playhead', use: () => patch({ broll: [...p.broll, { file: b.file, at: +time.toFixed(2), dur: 2.5 }].sort((a, c) => a.at - c.at) }) })),
    ...music.map((t): Item => ({ key: `m:${t.slug}`, name: t.title, kind: 'audio', meta: t.slug === p.music.track ? 'Music, in this reel' : `Music, ${t.mood}`,
      useLabel: 'Use as music', use: () => patch({ music: { ...p.music, track: t.slug } }) })),
  ]
  const shown = items.filter((i) => kind === 'all' || i.kind === kind)
  const picked = items.find((i) => i.key === sel)
  const count = (k: Kind) => items.filter((i) => k === 'all' || i.kind === k).length

  return (
    <div className="sec">
      <div className="filter-row" role="tablist" aria-label="Media type">
        {(['all', 'video', 'audio', 'image'] as Kind[]).map((k) => (
          <button key={k} role="tab" aria-selected={kind === k} className={`filter ${kind === k ? 'is-on' : ''}`} onClick={() => setKind(k)}>
            {k === 'image' ? 'Images' : k[0].toUpperCase() + k.slice(1)} <span className="meta-s">{count(k)}</span>
          </button>
        ))}
      </div>
      <div className="list">
        {!broll && <div className="empty">Loading media</div>}
        {shown.map((i) => (
          <button key={i.key} className={`row-item media-row ${sel === i.key ? 'is-on' : ''}`} aria-pressed={sel === i.key} onClick={() => setSel(sel === i.key ? null : i.key)} title={i.name}>
            <span className="media-th">
              {i.kind === 'audio' ? <Music size={14} strokeWidth={1.5} /> : i.kind === 'video' && i.thumb && !i.thumb.startsWith('data:') && i.key !== 'take'
                ? <video src={`${i.thumb}#t=0.5`} muted preload="metadata" /> : i.thumb ? <img src={i.thumb} alt="" /> : i.kind === 'video' ? <Film size={14} strokeWidth={1.5} /> : <ImageIcon size={14} strokeWidth={1.5} />}
            </span>
            <span className="row-title">{i.name}</span>
            <span className="meta">{i.meta}</span>
          </button>
        ))}
        {broll && !shown.length && <div className="empty">Nothing here yet. Add media below.</div>}
      </div>
      {picked?.use && <button className="pill primary block" onClick={picked.use}><Plus size={14} strokeWidth={1.75} />{picked.useLabel}{picked.kind !== 'audio' && <span className="btn-meta">{fmt(time)}</span>}</button>}
      <button className="pill outline block" onClick={() => file.current?.click()} disabled={busy}><Upload size={14} strokeWidth={1.5} />{busy ? 'Adding' : 'Add media'}</button>
      <input ref={file} type="file" accept="image/*,video/*,audio/*" hidden onChange={(e) => add(e.target.files?.[0])} />
    </div>
  )
}
