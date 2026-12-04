import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Captions, Download, Film, Image, Music2, Scissors, Sparkles, AlertCircle } from 'lucide-react'
import { api, MOCK, toast, type Project } from './api'
import { bestTakes, buildCues, isBusy, keywordWords, outSegments, outWords, type OutSeg } from './edl'
import { StatusPill } from './Library'
import Player, { type Media } from './Player'
import Timeline from './Timeline'
import Transcript from './Transcript'
import Chat from './Chat'
import EditPanel from './tools/EditPanel'
import CaptionsPanel from './tools/CaptionsPanel'
import MusicPanel from './tools/MusicPanel'
import BrollPanel from './tools/BrollPanel'
import CoverPanel from './tools/CoverPanel'
import ExportPanel from './tools/ExportPanel'

const TOOLS = [
  { key: 'edit', label: 'edit', icon: Scissors },
  { key: 'captions', label: 'captions', icon: Captions },
  { key: 'music', label: 'music', icon: Music2 },
  { key: 'broll', label: 'b-roll', icon: Film },
  { key: 'cover', label: 'cover', icon: Image },
  { key: 'export', label: 'export', icon: Download },
] as const
type Tool = (typeof TOOLS)[number]['key']

export type PatchFn = (body: Partial<Project>) => Promise<void>
export interface PanelProps { p: Project; patch: PatchFn; time: number; seek: (t: number) => void; segs: OutSeg[] }

export default function Editor({ id }: { id: string }) {
  const [p, setP] = useState<Project | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const q = new URLSearchParams(location.search)
  const [tool, setTool] = useState<Tool>(TOOLS.find((t) => t.key === q.get('tool'))?.key ?? 'edit')
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [safe, setSafe] = useState(q.has('safe'))
  const media = useRef<Media | null>(null)
  const inflight = useRef(0)
  const pRef = useRef(p)
  pRef.current = p

  // initial load + poll while the backend is working
  useEffect(() => {
    api.get(id).then(setP, (e) => setLoadError(e.message))
  }, [id])
  const busy = isBusy(p)
  useEffect(() => {
    if (!busy) return
    const t = setInterval(() => {
      if (inflight.current) return
      api.get(id).then((x) => !inflight.current && setP(x), () => {})
    }, 1000)
    return () => clearInterval(t)
  }, [busy, id])

  const patch: PatchFn = useCallback(async (body) => {
    const prev = pRef.current
    if (!prev) return
    const onlyName = Object.keys(body).every((k) => k === 'name')
    setP({ ...prev, ...body, status: onlyName ? prev.status : 'rendering' })
    inflight.current++
    try {
      const next = await api.patch(id, body)
      setP(next)
    } catch (e) {
      setP(prev)
      toast((e as Error).message)
    } finally {
      inflight.current--
    }
  }, [id])

  const sendChat = useCallback(async (message: string) => {
    const prev = pRef.current
    if (!prev) return
    setP({ ...prev, chat: [...prev.chat, { role: 'user', text: message }] })
    inflight.current++
    try {
      setP(await api.chat(id, message))
    } catch (e) {
      setP(prev)
      toast((e as Error).message)
      throw e
    } finally {
      inflight.current--
    }
  }, [id])

  // derived timing, all output-time based
  const segs = useMemo(() => outSegments(p?.segments ?? []), [p?.segments])
  const ow = useMemo(() => outWords(p?.words ?? [], segs), [p?.words, segs])
  const cues = useMemo(() => buildCues(ow, p?.captions.max_words ?? 3), [ow, p?.captions.max_words])
  const best = useMemo(() => bestTakes(p?.words ?? []), [p?.words])
  const kw = useMemo(() => keywordWords(p?.keywords, ow), [p?.keywords, ow])
  const duration = segs.length ? segs[segs.length - 1].oe : 0

  // mirror media clock into state every frame
  useEffect(() => {
    let raf = 0
    const loop = () => {
      const m = media.current
      if (m) { setTime(m.currentTime); setPlaying(!m.paused) }
      raf = requestAnimationFrame(loop)
    }
    loop()
    return () => cancelAnimationFrame(raf)
  }, [])

  const seek = useCallback((t: number) => {
    const m = media.current
    if (m) m.currentTime = Math.max(0, Math.min(duration, t))
  }, [duration])
  const toggle = useCallback(() => {
    const m = media.current
    if (!m) return
    if (m.paused) { if (m.currentTime >= duration - 0.05) m.currentTime = 0; m.playbackRate = 1; m.play()?.catch(() => {}) }
    else m.pause()
  }, [duration])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, select, [contenteditable="true"]') || e.metaKey || e.ctrlKey || e.altKey) return
      const m = media.current
      if (!m) return
      const k = e.key.toLowerCase()
      if (k === ' ') { e.preventDefault(); toggle() }
      else if (k === 'k') m.pause()
      else if (k === 'j') seek(m.currentTime - 5)
      else if (k === 'l') {
        if (m.paused) { m.playbackRate = 1; m.play()?.catch(() => {}) } else m.playbackRate = Math.min(4, m.playbackRate * 2)
      } else if (k === 'arrowleft') { e.preventDefault(); seek(m.currentTime - (e.shiftKey ? 1 : 1 / 30)) }
      else if (k === 'arrowright') { e.preventDefault(); seek(m.currentTime + (e.shiftKey ? 1 : 1 / 30)) }
      else if (k === 'g') setSafe((s) => !s)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [seek, toggle])

  if (loadError) return (
    <div className="center-state">
      <AlertCircle size={18} />
      <div>{loadError === 'project not found' ? 'this project does not exist' : 'could not load this project'}</div>
      <a className="btn" href="#/">back to library</a>
    </div>
  )
  if (!p) return <div className="center-state"><div className="loading-bar" /><div className="muted">opening project…</div></div>

  const panelProps = { p, patch, time, seek, segs }
  return (
    <div className="editor">
      <header className="topbar">
        <a className="icon-btn" href="#/" aria-label="back to library"><ArrowLeft size={16} /></a>
        <div className="brand brand-sm"><span className="brand-mark" aria-hidden /></div>
        <NameField value={p.name} onCommit={(name) => patch({ name })} />
        {p.render && <span className="badge tnum">v{p.render.version}</span>}
        <StatusPill status={p.status} />
        {MOCK && <span className="pill pill-mock">mock data</span>}
        <div className="spacer" />
        <button className="btn btn-ghost" onClick={() => setTool('edit')}><Sparkles size={14} /> what i did</button>
        <button className="btn btn-primary" onClick={() => setTool('export')} disabled={!p.render}>
          <Download size={14} /> export
        </button>
      </header>

      <nav className="rail" aria-label="tools">
        {TOOLS.map((t) => (
          <button key={t.key} className={`rail-btn ${tool === t.key ? 'is-active' : ''}`} onClick={() => setTool(t.key)}
            aria-label={t.label} aria-pressed={tool === t.key} title={t.label}>
            <t.icon size={18} strokeWidth={1.75} />
            <span>{t.label}</span>
          </button>
        ))}
      </nav>

      <aside className="tool-panel" key={tool}>
        {tool === 'edit' && <EditPanel {...panelProps} />}
        {tool === 'captions' && <CaptionsPanel {...panelProps} />}
        {tool === 'music' && <MusicPanel {...panelProps} />}
        {tool === 'broll' && <BrollPanel {...panelProps} />}
        {tool === 'cover' && <CoverPanel {...panelProps} />}
        {tool === 'export' && <ExportPanel {...panelProps} />}
      </aside>

      <main className="stage">
        <Player p={p} media={media} time={time} playing={playing} duration={duration} segs={segs} cues={cues}
          onToggle={toggle} onSeek={seek} safe={safe} onSafe={() => setSafe((s) => !s)} />
        <Transcript p={p} ow={ow} best={best} kw={kw} time={time} playing={playing} patch={patch} seek={seek} />
      </main>

      <Chat p={p} send={sendChat} />

      <Timeline p={p} segs={segs} cues={cues} time={time} duration={duration} seek={seek} />
    </div>
  )
}

function NameField({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  const commit = () => { const t = v.trim(); if (t && t !== value) onCommit(t); else setV(value) }
  return (
    <input className="name-field" value={v} aria-label="project name" spellCheck={false}
      onChange={(e) => setV(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setV(value); e.currentTarget.blur() } }}
      style={{ width: `${Math.max(8, v.length + 1)}ch` }} />
  )
}
