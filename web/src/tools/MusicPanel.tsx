import { useEffect, useRef, useState } from 'react'
import { Check, Link2, Pause, Play } from 'lucide-react'
import { api, toast, type Track } from '../api'
import type { PanelProps } from '../Editor'
import { Switch } from './CaptionsPanel'

export default function MusicPanel({ p, patch }: PanelProps) {
  const [tracks, setTracks] = useState<Track[] | null>(null)
  const [mood, setMood] = useState('all')
  const [playingSlug, setPlayingSlug] = useState<string | null>(null)
  const [vol, setVol] = useState(p.music.volume)
  const [link, setLink] = useState('')
  const [adding, setAdding] = useState(false)
  const audio = useRef<HTMLAudioElement | null>(null)

  useEffect(() => { api.music().then(setTracks, (e) => { toast(e.message); setTracks([]) }) }, [])
  useEffect(() => setVol(p.music.volume), [p.music.volume])
  useEffect(() => () => audio.current?.pause(), [])

  const m = p.music
  const set = (part: Partial<typeof m>) => patch({ music: { ...m, ...part } })
  const commitVol = () => vol !== m.volume && set({ volume: vol })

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
    <div className="panel">
      <div className="panel-head"><h3>music</h3></div>
      <div className="chips chips-tight">
        {moods.map((x) => <button key={x} className={`chip ${mood === x ? 'is-on' : ''}`} onClick={() => setMood(x)}>{x}</button>)}
      </div>

      <div className="track-list">
        {!tracks && [0, 1, 2, 3].map((i) => <div key={i} className="track skeleton" />)}
        {tracks?.length === 0 && <div className="empty tight">no tracks yet. add one from a link below.</div>}
        <button className={`track ${!m.track ? 'is-on' : ''}`} onClick={() => set({ track: null })}>
          <span className="track-play ghost" />
          <span className="track-title">no music</span>
          {!m.track && <Check size={14} className="accent" />}
        </button>
        {shown.map((t) => (
          <div key={t.slug} className={`track ${m.track === t.slug ? 'is-on' : ''}`} role="button" tabIndex={0}
            onClick={() => set({ track: t.slug })} onKeyDown={(e) => e.key === 'Enter' && set({ track: t.slug })}>
            <button className={`track-play ${playingSlug === t.slug ? 'is-playing' : ''}`} aria-label={`preview ${t.title}`}
              onClick={(e) => { e.stopPropagation(); preview(t) }}>
              {playingSlug === t.slug ? <Pause size={11} fill="currentColor" /> : <Play size={11} fill="currentColor" />}
            </button>
            <span className="track-title">{t.title}</span>
            <span className="mood">{t.mood}</span>
            {m.track === t.slug && <Check size={14} className="accent" />}
          </div>
        ))}
      </div>

      <div className="divider" />
      <fieldset className={`fields ${m.track ? '' : 'is-off'}`} disabled={!m.track}>
        <div className="field-label">volume <span className="muted tnum">{Math.round(vol * 100)}%</span></div>
        <input type="range" className="range" min={0} max={0.5} step={0.01} value={vol} aria-label="music volume"
          onChange={(e) => setVol(+e.target.value)} onPointerUp={commitVol} onKeyUp={commitVol} />
        <label className="row-toggle">
          <span>duck under voice</span>
          <Switch on={m.duck} onChange={(duck) => set({ duck })} label="duck under voice" />
        </label>
      </fieldset>

      <div className="divider" />
      <div className="field-label">add from link</div>
      <form className="inline-form" onSubmit={addLink}>
        <div className="input-icon">
          <Link2 size={14} />
          <input className="input" placeholder="paste a link" value={link} onChange={(e) => setLink(e.target.value)} aria-label="music link" />
        </div>
        <button className="btn" disabled={!link.trim() || adding}>{adding ? 'adding…' : 'add'}</button>
      </form>
    </div>
  )
}
