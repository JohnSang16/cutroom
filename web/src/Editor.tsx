import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { AlertCircle, ArrowUp, Home } from 'lucide-react'
import { api, MOCK, toast, type Project } from './api'
import { bestTakes, buildCues, cap, isBusy, keywordWords, outSegments, outWords, type OutSeg } from './edl'
import { StyleList, StyleSelect } from './tools/StylePicker'
import Player, { type Media } from './Player'
import Timeline from './Timeline'
import Transcript from './Transcript'
import Inspector from './Inspector'
import { Gutter, px, useLayout } from './Resize'
import CaptionsPanel from './tools/CaptionsPanel'
import MusicPanel from './tools/MusicPanel'
import BrollPanel from './tools/BrollPanel'
import SfxPanel from './tools/SfxPanel'

export type PatchFn = (body: Partial<Project>) => Promise<void>
export interface PanelProps { p: Project; patch: PatchFn; time: number; seek: (t: number) => void; segs: OutSeg[] }
export type Selection = { kind: 'segment' | 'broll' | 'cue' | 'music' | 'sfx'; i: number } | null

const LEFT_TABS = ['transcript', 'captions', 'b-roll', 'music', 'sfx'] as const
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
  const [lay, setLay] = useLayout()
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
      <div>{loadError === 'project not found' ? 'This project doesn’t exist' : 'Couldn’t load this project'}</div>
      <a className="pill outline" href="#/">Back to projects</a>
    </div>
  )
  if (!p) return <div className="center-state"><div className="muted">Opening project</div></div>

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
      <header className="titlebar">
        <nav className="seg" aria-label="Workspace">
          <a className="seg-btn" href="#/"><Home size={13} strokeWidth={1.5} />Home</a>
          {WORKSPACES.map((w) => (
            <button key={w.key} className={`seg-btn ${workspace === w.key ? 'on' : ''}`} aria-pressed={workspace === w.key} onClick={() => goWorkspace(w.key)}>{cap(w.key)}</button>
          ))}
        </nav>
        <div className="title">
          <NameField value={p.name} onCommit={(name) => patch({ name })} />
          <span>{statusLine(p)}{MOCK ? ', mock data' : ''}</span>
        </div>
        <div className="tb-right">
          <StyleSelect p={p} patch={patch} />
          <button className="pill primary" onClick={() => goWorkspace('export')} disabled={!p.render?.url}>
            Export<ArrowUp size={13} strokeWidth={1.5} />
          </button>
        </div>
      </header>

      <main className="work" style={{ '--lw': lay.lw && `${lay.lw}px`, '--rw': lay.rw && `${lay.rw}px`, '--th': lay.th && `${lay.th}px` } as CSSProperties}>
        <section className="panel left-panel" aria-label="Edit tools">
          <div className="ptabs" role="tablist">
            {LEFT_TABS.map((t) => (
              <button key={t} role="tab" aria-selected={left === t} className={left === t ? 'on' : ''} onClick={() => { setLeft(t); setExporting(false) }}>{t === 'sfx' ? 'SFX' : cap(t)}</button>
            ))}
          </div>
          <div className="panel-body" key={left}>
            {left === 'transcript' && <Transcript p={p} ow={ow} best={best} kw={kw} time={time} playing={playing} patch={patch} seek={seek} duration={duration} />}
            {left === 'captions' && <div className="scroll"><StyleList p={p} patch={patch} /><CaptionsPanel {...panelProps} /></div>}
            {left === 'b-roll' && <div className="scroll"><BrollPanel {...panelProps} /></div>}
            {left === 'music' && <div className="scroll"><MusicPanel {...panelProps} /></div>}
            {left === 'sfx' && <div className="scroll"><SfxPanel {...panelProps} /></div>}
          </div>
        </section>

        <section className="panel monitor-panel" aria-label="Program monitor">
          <Player p={p} media={media} time={time} playing={playing} duration={duration} segs={segs} cues={cues}
            onToggle={toggle} onSeek={seek} safe={safe} onSafe={() => setSafe((s) => !s)} patch={patch} />
        </section>

        <Inspector {...panelProps} sel={sel} setSel={setSel} exporting={exporting} cues={cues} send={sendChat} nh={lay.nh} setNh={(v) => setLay('nh', v)} />

        <Timeline {...panelProps} ow={ow} cues={cues} duration={duration} sel={sel} select={select} />

        <Gutter axis="x" dir={1} className="g-left" label="Resize tools panel" target=".left-panel" min={240}
          max={() => px('.work', 'x') - px('.right-panel', 'x') - 360} onChange={(v) => setLay('lw', v)} />
        <Gutter axis="x" dir={-1} className="g-right" label="Resize properties panel" target=".right-panel" min={240}
          max={() => px('.work', 'x') - px('.left-panel', 'x') - 360} onChange={(v) => setLay('rw', v)} />
        <Gutter axis="y" dir={-1} className="g-tl" label="Resize timeline" target=".tl" min={160}
          max={() => px('.work', 'y') - 260} onChange={(v) => setLay('th', v)} />
      </main>
    </div>
  )
}

function statusLine(p: Project) {
  const done = p.steps.filter((s) => s.state === 'done').length
  if (p.status === 'processing') return `Editing your take, step ${Math.min(done + 1, p.steps.length)} of ${p.steps.length}`
  if (p.status === 'rendering') return `Rendering v${(p.render?.version ?? 0) + 1}`
  if (p.status === 'error') return 'This edit stopped'
  if (p.render?.version) return `Edited, v${p.render.version} rendered${p.render.seconds ? ` in ${p.render.seconds.toFixed(1)}s` : ''}`
  return 'Not rendered yet'
}

function NameField({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  const commit = () => { const t = v.trim(); if (t && t !== value) onCommit(t); else setV(value) }
  return (
    <input className="name-field" value={v} aria-label="Project name" spellCheck={false}
      onChange={(e) => setV(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setV(value); e.currentTarget.blur() } }}
      size={Math.max(6, v.length)} />
  )
}
