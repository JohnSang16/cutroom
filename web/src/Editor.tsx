import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { AlertCircle, ArrowLeftRight, ArrowUp, Home, PanelBottom, PanelLeft, PanelRight, Redo2, RotateCcw, Undo2, X } from 'lucide-react'
import { api, MOCK, toast, type Project } from './api'
import { bestTakes, buildCues, cap, isBusy, keywordWords, outSegments, outWords, type OutSeg } from './edl'
import { StyleList, StyleSelect } from './tools/StylePicker'
import Player, { type Media } from './Player'
import Timeline from './Timeline'
import Transcript from './Transcript'
import Inspector from './Inspector'
import { Gutter, px, useLayout, type Layout } from './Resize'
import CaptionsPanel from './tools/CaptionsPanel'
import MusicPanel from './tools/MusicPanel'
import BrollPanel from './tools/BrollPanel'
import SfxPanel from './tools/SfxPanel'
import ShortsPanel from './tools/ShortsPanel'

export type PatchFn = (body: Partial<Project>) => Promise<void>
export type RunFn = (f: () => Promise<Project>) => Promise<void>
export interface PanelProps { p: Project; patch: PatchFn; run: RunFn; time: number; seek: (t: number) => void; segs: OutSeg[] }
export type Selection = { kind: 'segment' | 'broll' | 'cue' | 'music' | 'sfx'; i: number } | null

const LEFT_TABS = ['transcript', 'captions', 'b-roll', 'music', 'sfx', 'shorts'] as const
type LeftTab = (typeof LEFT_TABS)[number]
const WORKSPACES = [
  { key: 'edit', tab: 'transcript' },
  { key: 'captions', tab: 'captions' },
  { key: 'audio', tab: 'music' },
  { key: 'shorts', tab: 'shorts' },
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
  const [help, setHelp] = useState(q.has('keys'))
  const [lay, setLay, resetLay] = useLayout()
  const media = useRef<Media | null>(null)
  const inflight = useRef(0)
  const pRef = useRef(p)
  pRef.current = p

  useEffect(() => {
    api.get(id).then(setP, (e) => setLoadError(e.message))
  }, [id])
  const busy = isBusy(p) || !!p?.exports?.some((e) => e.status === 'queued' || e.status === 'running')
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
    const onlyName = Object.keys(body).every((k) => k === 'name' || k === 'notes')  // neither re-renders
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

  const run: RunFn = useCallback(async (f) => {
    inflight.current++
    try { setP(await f()) } catch (e) { toast((e as Error).message) } finally { inflight.current-- }
  }, [])
  const sendNotes = useCallback(() => run(() => api.sendNotes(id)), [id, run])
  const undo = useCallback(() => { if (pRef.current?.can_undo) run(() => api.undo(id)) }, [id, run])
  const redo = useCallback(() => { if (pRef.current?.can_redo) run(() => api.redo(id)) }, [id, run])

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
      if (t.closest('input, textarea, select, [contenteditable="true"]')) return
      const k = e.key.toLowerCase()
      if ((e.metaKey || e.ctrlKey) && !e.altKey && k === 'z') { e.preventDefault(); return e.shiftKey ? redo() : undo() }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === '?') return setHelp((h) => !h)
      if (k === 'escape') { setHelp(false); setSel(null) }
      const m = media.current
      if (!m) return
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
  }, [seek, toggle, undo, redo])

  if (loadError) return (
    <div className="center-state">
      <AlertCircle size={16} strokeWidth={1.5} />
      <div>{loadError === 'project not found' ? 'This project doesn’t exist' : 'Couldn’t load this project'}</div>
      <a className="pill outline" href="#/">Back to projects</a>
    </div>
  )
  if (!p) return <div className="center-state"><div className="muted">Opening project</div></div>

  const panelProps = { p, patch, run, time, seek, segs }
  const workspace = exporting ? 'export' : WORKSPACES.find((w) => w.tab === left)?.key ?? 'edit'
  const goWorkspace = (key: string) => {
    const w = WORKSPACES.find((x) => x.key === key)!
    if (w.tab) { setLeft(w.tab); setExporting(false); setLay('hideL', false) } else { setExporting(true); setSel(null); setLay('hideR', false) }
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
        <div className="hist" role="group" aria-label="History">
          <button className="ib" disabled={!p.can_undo} onClick={undo} aria-label="Undo" title={p.can_undo ? `Undo ${p.undo_label ?? 'last edit'} (⌘Z)` : 'Nothing to undo'}><Undo2 size={15} strokeWidth={1.5} /></button>
          <button className="ib" disabled={!p.can_redo} onClick={redo} aria-label="Redo" title={p.can_redo ? 'Redo (⇧⌘Z)' : 'Nothing to redo'}><Redo2 size={15} strokeWidth={1.5} /></button>
        </div>
        <div className="title">
          <NameField value={p.name} onCommit={(name) => patch({ name })} />
          <span className="title-st">
            {statusLine(p)}{MOCK ? ', mock data' : ''}
            {p.status === 'rendering' && <RenderBar p={p} run={run} />}
          </span>
        </div>
        <div className="tb-right">
          <div className="layout-btns" role="group" aria-label="Layout">
            {([['hideL', PanelLeft, 'tools panel'], ['hideT', PanelBottom, 'timeline'], ['hideR', PanelRight, 'properties panel']] as const).map(([k, Icon, name]) => (
              <button key={k} className={`ib ${lay[k] ? '' : 'lit'}`} aria-pressed={!lay[k]} title={`${lay[k] ? 'Show' : 'Hide'} ${name}`} aria-label={`Show ${name}`}
                onClick={() => setLay(k, !lay[k])}><Icon size={15} strokeWidth={1.5} /></button>
            ))}
            <button className="ib" title="Swap side panels" aria-label="Swap side panels" aria-pressed={!!lay.swap} onClick={() => setLay('swap', !lay.swap)}><ArrowLeftRight size={15} strokeWidth={1.5} /></button>
            <button className="ib" title="Reset layout" aria-label="Reset layout" onClick={resetLay}><RotateCcw size={14} strokeWidth={1.5} /></button>
          </div>
          <StyleSelect p={p} patch={patch} />
          <button className="pill primary" onClick={() => goWorkspace('export')} disabled={!p.render?.url}>
            Export<ArrowUp size={13} strokeWidth={1.5} />
          </button>
        </div>
      </header>

      <main className={`work${lay.hideT ? ' no-tl' : ''}`} style={gridStyle(lay)}>
        <section className="panel left-panel" aria-label="Edit tools" hidden={lay.hideL}>
          <div className="ptabs" role="tablist">
            {LEFT_TABS.filter((t) => t !== 'shorts').map((t) => (  // shorts opens from its workspace button, the tab row is full
              <button key={t} role="tab" aria-selected={left === t} className={left === t ? 'on' : ''} onClick={() => { setLeft(t); setExporting(false) }}>{t === 'sfx' ? 'SFX' : cap(t)}</button>
            ))}
          </div>
          <div className="panel-body" key={left}>
            {left === 'transcript' && <Transcript p={p} ow={ow} best={best} kw={kw} time={time} playing={playing} patch={patch} seek={seek} duration={duration} />}
            {left === 'captions' && <div className="scroll"><StyleList p={p} patch={patch} /><CaptionsPanel {...panelProps} /></div>}
            {left === 'b-roll' && <div className="scroll"><BrollPanel {...panelProps} /></div>}
            {left === 'music' && <div className="scroll"><MusicPanel {...panelProps} /></div>}
            {left === 'sfx' && <div className="scroll"><SfxPanel {...panelProps} /></div>}
            {left === 'shorts' && <div className="scroll"><ShortsPanel {...panelProps} /></div>}
          </div>
        </section>

        <section className="panel monitor-panel" aria-label="Program monitor">
          <Player p={p} media={media} time={time} playing={playing} duration={duration} segs={segs} cues={cues}
            onToggle={toggle} onSeek={seek} safe={safe} onSafe={() => setSafe((s) => !s)} patch={patch} run={run} />
        </section>

        <Inspector {...panelProps} sel={sel} setSel={setSel} exporting={exporting} cues={cues} send={sendChat} sendNotes={sendNotes} nh={lay.nh} setNh={(v) => setLay('nh', v)} hidden={!!lay.hideR}
          notesMin={!!lay.notesMin} toggleNotes={() => setLay('notesMin', !lay.notesMin)} />

        <Timeline {...panelProps} hidden={lay.hideT} ow={ow} cues={cues} duration={duration} sel={sel} select={select} />

        {!lay.hideL && <Gutter axis="x" dir={lay.swap ? -1 : 1} className="g-side" style={lay.swap ? { right: 'var(--lw)' } : { left: 'var(--lw)' }}
          label="Resize tools panel" target=".left-panel" min={240}
          max={() => px('.work', 'x') - px('.right-panel', 'x') - 360} onChange={(v) => setLay('lw', v)} />}
        {!lay.hideR && <Gutter axis="x" dir={lay.swap ? 1 : -1} className="g-side" style={lay.swap ? { left: 'var(--rw)' } : { right: 'var(--rw)' }}
          label="Resize properties panel" target=".right-panel" min={240}
          max={() => px('.work', 'x') - px('.left-panel', 'x') - 360} onChange={(v) => setLay('rw', v)} />}
        {!lay.hideT && <Gutter axis="y" dir={-1} className="g-tl" label="Resize timeline" target=".tl" min={160}
          max={() => px('.work', 'y') - 260} onChange={(v) => setLay('th', v)} />}
      </main>
      {help && <Shortcuts onClose={() => setHelp(false)} />}
    </div>
  )
}

/** thin render progress with percent and a cancel button, used in the titlebar and over the monitor */
export function RenderBar({ p, run }: { p: Project; run: RunFn }) {
  const f = p.render_progress ?? 0
  return (
    <span className="rbar">
      <i className="bar"><i style={{ transform: `scaleX(${f})` }} /></i>
      <span className="tc">{Math.round(f * 100)}%</span>
      <button className="ib xs" aria-label="Cancel render" title="Cancel render" onClick={() => run(() => api.cancelRender(p.id))}><X size={12} strokeWidth={1.5} /></button>
    </span>
  )
}

const KEYS: [string, [string, string[]][]][] = [
  ['Playback', [['Play or pause', ['Space']], ['Pause', ['K']], ['Back 5 seconds', ['J']], ['Play, press again to speed up', ['L']],
    ['Step one frame', ['←', '→']], ['Step one second', ['⇧', '← →']], ['Safe zones', ['G']]]],
  ['Edit', [['Undo', ['⌘', 'Z']], ['Redo', ['⇧', '⌘', 'Z']], ['Cut or keep a word', ['Click']], ['Cut a range of words', ['⇧', 'Click']],
    ['Seek to a word', ['⌘', 'Click']], ['Remove selected sound effect', ['Delete']], ['Clear selection', ['Esc']]]],
  ['Timeline', [['Pin a note at the playhead', ['N']], ['Pin a note on a track', ['⌥', 'Click']], ['Zoom', ['⌘', 'Scroll']]]],
  ['Help', [['Show shortcuts', ['?']]]],
]

function Shortcuts({ onClose }: { onClose: () => void }) {
  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal aria-label="Keyboard shortcuts" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-h"><b>Keyboard shortcuts</b><button className="ib" aria-label="Close" onClick={onClose}><X size={14} strokeWidth={1.5} /></button></div>
        {KEYS.map(([group, rows]) => (
          <div key={group} className="sheet-g">
            <span className="label">{group}</span>
            {rows.map(([what, keys]) => (
              <div key={what} className="sheet-r"><span>{what}</span><span className="keys">{keys.map((k) => <kbd key={k}>{k}</kbd>)}</span></div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

/** grid columns/areas from the visible panels; hidden ones get display:none via [hidden] */
function gridStyle(lay: Layout): CSSProperties {
  const cols = (lay.swap ? ['r', 'm', 'l'] : ['l', 'm', 'r']).filter((a) => !(a === 'l' && lay.hideL) && !(a === 'r' && lay.hideR))
  const width = { l: 'var(--lw)', m: 'minmax(0, 1fr)', r: 'var(--rw)' } as Record<string, string>
  return {
    '--lw': lay.lw && `${lay.lw}px`, '--rw': lay.rw && `${lay.rw}px`, '--th': lay.th && `${lay.th}px`,
    gridTemplateColumns: cols.map((a) => width[a]).join(' '),
    gridTemplateRows: lay.hideT ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) var(--th)',
    gridTemplateAreas: `"${cols.join(' ')}"` + (lay.hideT ? '' : ` "${cols.map(() => 't').join(' ')}"`),
  } as CSSProperties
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
