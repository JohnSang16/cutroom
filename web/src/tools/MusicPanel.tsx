import { useEffect, useRef, useState } from 'react'
import { Check, Link2, Pause, Paperclip, Play, Plus, Search } from 'lucide-react'
import { api, toast, type Track } from '../api'
import type { PanelProps } from '../Editor'
import { Switch } from './CaptionsPanel'
import { Slider } from '../Inspector'
import { cap, fmtShort } from '../edl'

// music row layout (play, title, mood, duration, mini waveform, +) adapted from openreel-video (MIT, Augani)
const peakCache = new Map<string, Promise<{ peaks: number[]; duration: number } | null>>()
function Wave({ slug }: { slug: string }) {
  const [w, setW] = useState<{ peaks: number[]; duration: number } | null>(null)
  useEffect(() => {
    if (!peakCache.has(slug)) peakCache.set(slug, api.peaks(slug).catch(() => null))
    let live = true
    peakCache.get(slug)!.then((x) => live && setW(x))
    return () => { live = false }
  }, [slug])
  return (
    <>
      <span className="mwave" aria-hidden>{(w?.peaks ?? Array(48).fill(8)).map((h, i) => <i key={i} style={{ height: `${Math.max(8, h)}%` }} />)}</span>
      <span className="mdur tc">{w ? fmtShort(w.duration) : ''}</span>
    </>
  )
}

export default function MusicPanel({ p, patch }: PanelProps) {
  const [tracks, setTracks] = useState<Track[] | null>(null)
  const [mood, setMood] = useState('all')
  const [q, setQ] = useState('')
  const [playingSlug, setPlayingSlug] = useState<string | null>(null)
  const [link, setLink] = useState('')
  const [adding, setAdding] = useState(false)
  const audio = useRef<HTMLAudioElement | null>(null)
  const attachInput = useRef<HTMLInputElement>(null)
  const [attaching, setAttaching] = useState<Track | null>(null)
  const [songDur, setSongDur] = useState(240)

  useEffect(() => { api.music().then(setTracks, (e) => { toast(e.message); setTracks([]) }) }, [])
  useEffect(() => () => audio.current?.pause(), [])

  const m = p.music
  const set = (part: Partial<typeof m>) => patch({ music: { ...m, ...part } })
  const current = tracks?.find((t) => t.slug === m.track)

  // song length for the start scrubber
  useEffect(() => {
    if (!current?.url) return
    const a = new Audio(current.url)
    a.preload = 'metadata'
    a.onloadedmetadata = () => isFinite(a.duration) && setSongDur(Math.max(1, Math.floor(a.duration)))
  }, [current?.url])

  /** plays 10s of the picked track from music.start */
  function previewSection() {
    if (!current?.url) return
    audio.current?.pause()
    if (playingSlug === 'section') return setPlayingSlug(null)
    const a = new Audio(current.url)
    a.volume = 0.6
    a.currentTime = m.start ?? 0
    a.ontimeupdate = () => a.currentTime >= (m.start ?? 0) + 10 && (a.pause(), setPlayingSlug(null))
    a.play().then(() => setPlayingSlug('section'), () => setPlayingSlug(null))
    audio.current = a
  }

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

  async function attach(f?: File) {
    const ref = attaching
    if (!f || !ref) return
    try {
      const t = await api.attachMusic(f, ref.title)
      setTracks((x) => (x ?? []).map((y) => (y.slug === ref.slug ? t : y)))
      if (m.track === t.slug) set({ track: t.slug })  // re-render with the real file now
      toast(`Attached ${t.title}`)
    } catch (err) { toast((err as Error).message) } finally { setAttaching(null) }
  }

  const moods = ['all', ...new Set((tracks ?? []).map((t) => t.mood))]
  const shown = (tracks ?? []).filter((t) => (mood === 'all' || t.mood === mood) && `${t.title} ${t.artist ?? ''} ${t.mood}`.toLowerCase().includes(q.trim().toLowerCase()))
  const groups: [string, Track[]][] = [['Songs', shown.filter((t) => t.kind !== 'stock')], ['Free stock', shown.filter((t) => t.kind === 'stock')]]

  return (
    <>
      <div className="sec">
        <div className="msearch">
          <div className="search"><Search size={13} strokeWidth={1.5} /><input value={q} placeholder="Search music" aria-label="Search music" onChange={(e) => setQ(e.target.value)} /></div>
          <select className="input" value={mood} onChange={(e) => setMood(e.target.value)} aria-label="Mood">
            {moods.map((x) => <option key={x} value={x}>{x === 'all' ? 'All moods' : x[0].toUpperCase() + x.slice(1)}</option>)}
          </select>
        </div>
        <div className="list">
          {!tracks && [0, 1, 2, 3].map((i) => <div key={i} className="row-item skeleton" />)}
          <button className={`row-item ${!m.track ? 'is-on' : ''}`} onClick={() => set({ track: null })}>
            <span className="row-icon" />
            <span className="row-title">No music</span>
            {!m.track && <Check size={14} strokeWidth={1.75} className="accent" />}
          </button>
          {groups.map(([name, list]) => list.length > 0 && (
            <div key={name} className="list-group">
              <div className="label list-h">{name}</div>
          {list.map((t) => (
            <div key={t.slug} className={`mrow ${m.track === t.slug ? 'is-on' : ''}`}>
              {t.url ? (
                <button className={`row-icon play-mini ${playingSlug === t.slug ? 'is-playing' : ''}`} aria-label={`Preview ${t.title}`}
                  onClick={(e) => { e.stopPropagation(); preview(t) }}>
                  {playingSlug === t.slug ? <Pause size={12} strokeWidth={1.75} /> : <Play size={12} strokeWidth={1.75} />}
                </button>
              ) : <span className="row-icon" />}
              <span className="mbody">
                <b>{cap(t.title)}</b>
                <span className="meta">{cap(t.mood)}{t.artist && ` · ${t.artist}`}</span>
                {t.file && <Wave slug={t.slug} />}
                {!t.file && <span className="ref-line"><span className="ref-tag">Add in Instagram</span>{t.ig_search}</span>}
              </span>
              {!t.file && (
                <button className="ib xs" aria-label={`Attach an mp3 for ${t.title}`} title="Attach mp3"
                  onClick={(e) => { e.stopPropagation(); setAttaching(t); attachInput.current?.click() }}><Paperclip size={13} strokeWidth={1.5} /></button>
              )}
              {m.track === t.slug ? <Check size={14} strokeWidth={1.75} className="accent madd" aria-label="In use" />
                : <button className="ib xs madd" aria-label={`Use ${t.title}`} title="Use this track" onClick={() => set({ track: t.slug })}><Plus size={14} strokeWidth={1.5} /></button>}
            </div>
          ))}
            </div>
          ))}
          {tracks?.length === 0 && <div className="empty">No tracks yet. Add one from a link.</div>}
        </div>
      </div>

      <div className="sec">
        <fieldset className={`fields ${m.track ? '' : 'is-off'}`} disabled={!m.track}>
          <div className="label">Volume</div>
          <Slider value={m.volume} min={0} max={0.5} step={0.01} label="Music volume" format={(v) => `${Math.round(v * 100)}%`} onCommit={(volume) => set({ volume })} />
          {current?.url && (
            <>
              <div className="sec-h" style={{ marginTop: 8 }}>
                <span className="label">Start at</span>
                <button className={`pill ghost ${playingSlug === 'section' ? 'on' : ''}`} onClick={previewSection} aria-label="Preview 10 seconds from the start point">
                  {playingSlug === 'section' ? <Pause size={12} strokeWidth={1.75} /> : <Play size={12} strokeWidth={1.75} />} 10s preview
                </button>
              </div>
              <Slider value={Math.min(m.start ?? 0, songDur)} min={0} max={songDur} step={1} label="Song start" format={fmtShort} onCommit={(start) => set({ start })} />
            </>
          )}
          <label className="row-toggle">
            <span className="label-inline">Duck under voice</span>
            <Switch on={m.duck} onChange={(duck) => set({ duck })} label="Duck under voice" />
          </label>
        </fieldset>
      </div>

      <input ref={attachInput} type="file" accept="audio/mpeg,.mp3" hidden onChange={(e) => { attach(e.target.files?.[0]); e.target.value = '' }} />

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
