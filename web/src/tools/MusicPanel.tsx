import { useEffect, useRef, useState } from 'react'
import { Check, Link2, Pause, Play } from 'lucide-react'
import { api, toast, type Track } from '../api'
import type { PanelProps } from '../Editor'
import { Switch } from './CaptionsPanel'
import { Slider } from '../Inspector'

export default function MusicPanel({ p, patch }: PanelProps) {
  const [tracks, setTracks] = useState<Track[] | null>(null)
  const [mood, setMood] = useState('all')
  const [playingSlug, setPlayingSlug] = useState<string | null>(null)
  const [link, setLink] = useState('')
  const [adding, setAdding] = useState(false)
  const audio = useRef<HTMLAudioElement | null>(null)

  useEffect(() => { api.music().then(setTracks, (e) => { toast(e.message); setTracks([]) }) }, [])
  useEffect(() => () => audio.current?.pause(), [])

  const m = p.music
  const set = (part: Partial<typeof m>) => patch({ music: { ...m, ...part } })

  function preview(t: Track) {
    audio.current?.pause()
    if (playingSlug === t.slug) return setPlayingSlug(null)
    setPlayingSlug(t.slug)
    if (!t.url) return void setTimeout(() => setPlayingSlug((s) => (s === t.slug ? null : s)), 4000)
    const a = new Audio(t.url)
    a.volume = 0.6
    a.onended = () => setPlayingSlug(null)
    a.play().catch(() => setPlayingSlug(null))
    audio.current = a
  }

  async function addLink(e: React.FormEvent) {
    e.preventDefault()
    if (!link.trim()) return
    setAdding(true)
    try {
      const t = await api.addMusic(link.trim())
      setTracks((x) => [...(x ?? []), t])
      setLink('')
      set({ track: t.slug })
    } catch (err) { toast((err as Error).message) } finally { setAdding(false) }
  }

  const moods = ['all', ...new Set((tracks ?? []).map((t) => t.mood))]
  const shown = (tracks ?? []).filter((t) => mood === 'all' || t.mood === mood)

  return (
    <>
      <div className="sec">
        <div className="filter-row" role="tablist" aria-label="Mood">
          {moods.map((x) => <button key={x} role="tab" aria-selected={mood === x} className={`filter ${mood === x ? 'is-on' : ''}`} onClick={() => setMood(x)}>{x[0].toUpperCase() + x.slice(1)}</button>)}
        </div>
        <div className="list">
          {!tracks && [0, 1, 2, 3].map((i) => <div key={i} className="row-item skeleton" />)}
          <button className={`row-item ${!m.track ? 'is-on' : ''}`} onClick={() => set({ track: null })}>
            <span className="row-icon" />
            <span className="row-title">No music</span>
            {!m.track && <Check size={14} strokeWidth={1.75} className="accent" />}
          </button>
          {shown.map((t) => (
            <div key={t.slug} className={`row-item ${m.track === t.slug ? 'is-on' : ''}`} role="button" tabIndex={0} aria-pressed={m.track === t.slug}
              onClick={() => set({ track: t.slug })} onKeyDown={(e) => e.key === 'Enter' && set({ track: t.slug })}>
              <button className={`row-icon play-mini ${playingSlug === t.slug ? 'is-playing' : ''}`} aria-label={`Preview ${t.title}`}
                onClick={(e) => { e.stopPropagation(); preview(t) }}>
                {playingSlug === t.slug ? <Pause size={12} strokeWidth={1.75} /> : <Play size={12} strokeWidth={1.75} />}
              </button>
              <span className="row-title">{t.title}</span>
              <span className="meta">{t.mood[0].toUpperCase() + t.mood.slice(1)}</span>
              {m.track === t.slug && <Check size={14} strokeWidth={1.75} className="accent" />}
            </div>
          ))}
          {tracks?.length === 0 && <div className="empty">No tracks yet. Add one from a link.</div>}
        </div>
      </div>

      <div className="sec">
        <fieldset className={`fields ${m.track ? '' : 'is-off'}`} disabled={!m.track}>
          <div className="label">Volume</div>
          <Slider value={m.volume} min={0} max={0.5} step={0.01} label="Music volume" format={(v) => `${Math.round(v * 100)}%`} onCommit={(volume) => set({ volume })} />
          <label className="row-toggle">
            <span className="label-inline">Duck under voice</span>
            <Switch on={m.duck} onChange={(duck) => set({ duck })} label="Duck under voice" />
          </label>
        </fieldset>
      </div>

      <div className="sec">
        <div className="label">Add from a link</div>
        <form className="inline-form" onSubmit={addLink}>
          <div className="input-icon">
            <Link2 size={14} strokeWidth={1.5} />
            <input className="input" placeholder="YouTube or SoundCloud link" value={link} onChange={(e) => setLink(e.target.value)} aria-label="Music link" />
          </div>
          <button className="pill outline" disabled={!link.trim() || adding}>{adding ? 'Adding' : 'Add'}</button>
        </form>
      </div>
    </>
  )
}
