import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, ArrowLeft, Download } from 'lucide-react'
import { api, MOCK, toast, type Project } from './api'
import { bestTakes, buildCues, isBusy, keywordWords, outSegments, outWords, type OutSeg } from './edl'
import { StatusText } from './Library'
import Player, { type Media } from './Player'
import Timeline from './Timeline'
import Transcript from './Transcript'
import Inspector from './Inspector'
import CaptionsPanel from './tools/CaptionsPanel'
import MusicPanel from './tools/MusicPanel'
import BrollPanel from './tools/BrollPanel'

export type PatchFn = (body: Partial<Project>) => Promise<void>
export interface PanelProps { p: Project; patch: PatchFn; time: number; seek: (t: number) => void; segs: OutSeg[] }
export type Selection = { kind: 'segment' | 'broll' | 'cue' | 'music'; i: number } | null

const LEFT_TABS = ['transcript', 'captions', 'b-roll', 'music'] as const
type LeftTab = (typeof LEFT_TABS)[number]
const WORKSPACES = [
  { key: 'edit', tab: 'transcript' },
  { key: 'captions', tab: 'captions' },
  { key: 'audio', tab: 'music' },
  { key: 'export', tab: null },
] as const

export default function Editor({ id }: { id: string }) {
  const q = new URLSearchParams(location.search)
  const [p, setP] = useState<Project | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [left, setLeft] = useState<LeftTab>(LEFT_TABS.find((t) => t === q.get('tab')) ?? 'transcript')
  const [exporting, setExporting] = useState(q.get('tab') === 'export')
  const [sel, setSel] = useState<Selection>(null)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [safe, setSafe] = useState(q.has('safe'))
  const media = useRef<Media | null>(null)
  const inflight = useRef(0)
  const pRef = useRef(p)
  pRef.current = p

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
      setP(await api.patch(id, body))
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

  const segs = useMemo(() => outSegments(p?.segments ?? []), [p?.segments])
  const ow = useMemo(() => outWords(p?.words ?? [], segs), [p?.words, segs])
  const cues = useMemo(() => buildCues(ow, p?.captions.max_words ?? 3), [ow, p?.captions.max_words])
  const best = useMemo(() => bestTakes(p?.words ?? []), [p?.words])
  const kw = useMemo(() => keywordWords(p?.keywords, ow), [p?.keywords, ow])
  const duration = segs.length ? segs[segs.length - 1].oe : 0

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
      else if (k === 'escape') setSel(null)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [seek, toggle])

  if (loadError) return (
    <div className="center-state">
      <AlertCircle size={16} strokeWidth={1.5} />
      <div>{loadError === 'project not found' ? 'this project does not exist' : 'could not load this project'}</div>
      <a className="btn" href="#/">back to projects</a>
    </div>
  )
  if (!p) return <div className="center-state"><div className="loading-line" /><div className="muted">opening project</div></div>

  const panelProps = { p, patch, time, seek, segs }
  const workspace = exporting ? 'export' : WORKSPACES.find((w) => w.tab === left)?.key ?? 'edit'
  const goWorkspace = (key: string) => {
    const w = WORKSPACES.find((x) => x.key === key)!
    if (w.tab) { setLeft(w.tab); setExporting(false) } else { setExporting(true); setSel(null) }
  }
  const select = (s: Selection) => {
    setSel(s)
    setExporting(false)
    if (s?.kind === 'music') setLeft('music')
  }

  return (
    <div className="editor">
      <header className="topbar">
        <div className="topbar-left">
          <a className="icon-btn" href="#/" aria-label="back to projects"><ArrowLeft size={16} strokeWidth={1.5} /></a>
          <span className="wordmark">cutroom</span>
          <nav className="workspaces" aria-label="workspace">
            {WORKSPACES.map((w) => (
              <button key={w.key} className={`ws-tab ${workspace === w.key ? 'is-on' : ''}`} aria-pressed={workspace === w.key} onClick={() => goWorkspace(w.key)}>{w.key}</button>
            ))}
          </nav>
        </div>
        <NameField value={p.name} onCommit={(name) => patch({ name })} />
        <div className="topbar-right">
          {MOCK && <span className="meta">mock data</span>}
          <span className="meta">{p.render ? `v${p.render.version}` : 'v0'}</span>
          <StatusText status={p.status} />
          <button className="btn btn-primary" onClick={() => goWorkspace('export')} disabled={!p.render}>
            <Download size={14} strokeWidth={1.75} /> export
          </button>
        </div>
      </header>

      <section className="panel left-panel" aria-label="edit tools">
        <div className="panel-tabs" role="tablist">
          {LEFT_TABS.map((t) => (
            <button key={t} role="tab" aria-selected={left === t} className={`panel-tab ${left === t ? 'is-on' : ''}`} onClick={() => { setLeft(t); setExporting(false) }}>{t}</button>
          ))}
        </div>
        <div className="panel-body" key={left}>
          {left === 'transcript' && <Transcript p={p} ow={ow} best={best} kw={kw} cues={cues} time={time} playing={playing} patch={patch} seek={seek} />}
          {left === 'captions' && <CaptionsPanel {...panelProps} />}
          {left === 'b-roll' && <BrollPanel {...panelProps} />}
          {left === 'music' && <MusicPanel {...panelProps} />}
        </div>
      </section>

      <section className="panel monitor-panel" aria-label="program monitor">
        <Player p={p} media={media} time={time} playing={playing} duration={duration} segs={segs} cues={cues}
          onToggle={toggle} onSeek={seek} safe={safe} onSafe={() => setSafe((s) => !s)} patch={patch} />
      </section>

      <Inspector {...panelProps} sel={sel} setSel={setSel} exporting={exporting} cues={cues} send={sendChat} />

      <Timeline p={p} segs={segs} ow={ow} cues={cues} time={time} duration={duration} seek={seek} sel={sel} select={select} patch={patch} />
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
      style={{ width: `${Math.max(6, v.length + 2)}ch` }} />
  )
}
