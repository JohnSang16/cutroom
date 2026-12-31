import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { AlertCircle, ArrowLeftRight, BookOpen, Bookmark, Check, FolderOpen, ChevronDown, Film, Image, Maximize2, MessageSquare, Music, PanelsTopLeft, Redo2, RotateCcw, Share, Smartphone, Sparkles, Type, Undo2, Wand2, Volume2, VolumeX, X } from 'lucide-react'
import { api, EDIT_TYPES, MOCK, toast, type EditType, type Project } from './api'
import { bestTakes, buildCues, extractRange, isBusy, keywordWords, outSegments, outWords, seqSettings, splitAt, type OutSeg } from './edl'
import { StyleList } from './tools/StylePicker'
import Player, { type Media } from './Player'
import Timeline from './Timeline'
import Transcript from './Transcript'
import Inspector, { KEYS } from './Inspector'
import Chat, { AutoEdit } from './Chat'
import TopBar, { type Page } from './TopBar'
import ImportPage from './ImportPage'
import ExportPage from './ExportPage'
import SeqSettingsDialog, { openSeqSettings } from './SeqSettings'
import { Gutter, px, useLayout, type Layout } from './Resize'
import CaptionsPanel from './tools/CaptionsPanel'
import MusicPanel from './tools/MusicPanel'
import BrollPanel from './tools/BrollPanel'
import SfxPanel from './tools/SfxPanel'
import ShortsPanel from './tools/ShortsPanel'
import TitlesPanel from './tools/TitlesPanel'
import StudyPanel from './tools/StudyPanel'
import { CleanVoicePanel } from './tools/EditPanel'
import EffectsPanel from './tools/EffectsPanel'
import MarkersPanel, { withMarker } from './tools/MarkersPanel'
import QcPanel from './tools/QcPanel'
import MediaPanel from './tools/MediaPanel'
import { SavedStyles, TextPresets } from './tools/TextPresets'

export type PatchFn = (body: Partial<Project>) => Promise<void>
export type RunFn = (f: () => Promise<Project>) => Promise<void>
export interface PanelProps { p: Project; patch: PatchFn; run: RunFn; time: number; seek: (t: number) => void; segs: OutSeg[] }
/** many: every selected clip index (segments only, includes i); Properties edits apply to all of them */
export type Selection = { kind: 'segment' | 'broll' | 'cue' | 'music' | 'sfx' | 'title' | 'voice'; i: number; many?: number[] } | null
export type InOut = { i: number | null; o: number | null }

const LEFT_TABS = ['assistant', 'auto', 'media', 'transcript', 'audio', 'text', 'effects', 'broll', 'markers', 'shorts', 'study'] as const
// vertical icon rail, after openreel-video (MIT, Augani)
const RAIL: Record<(typeof LEFT_TABS)[number], [string, typeof Film]> = {
  assistant: ['Assistant', MessageSquare], auto: ['Auto edit', Sparkles], media: ['Project media', FolderOpen], transcript: ['Transcript', Film], audio: ['Audio', Music], text: ['Text, captions and QC', Type], effects: ['Effects', Wand2], broll: ['B-roll', Image], markers: ['Markers', Bookmark], shorts: ['Shorts', Smartphone], study: ['Study', BookOpen],
}
type LeftTab = (typeof LEFT_TABS)[number]
type AudioTab = 'voice' | 'music' | 'sfx'
const TEXT_TABS = [['text', 'Text'], ['captions', 'Captions'], ['transcript', 'Transcript'], ['qc', 'QC'], ['saved', 'Saved styles']] as const
type TextTab = (typeof TEXT_TABS)[number][0]
const ic = { size: 16, strokeWidth: 1.5 }
const FILLERS = new Set(['um', 'uh', 'umm', 'uhh', 'er', 'erm', 'ah', 'hmm', 'mm'])  // same list as server/caption_track.py

export default function Editor({ id, page }: { id: string; page: Page }) {
  const q = new URLSearchParams(location.search)
  const [p, setP] = useState<Project | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [left, setLeft] = useState<LeftTab>(LEFT_TABS.find((t) => t === (q.get('tab') ?? location.hash.split('tab=')[1])) ?? 'transcript')
  const [audioTab, setAudioTab] = useState<AudioTab>('music')
  const [textTab, setTextTab] = useState<TextTab>('text')
  const [sel, setSel] = useState<Selection>(null)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [safe, setSafe] = useState(q.has('safe'))
  const [help, setHelp] = useState(q.has('keys'))
  const [seqOpen, setSeqOpen] = useState(q.has('seqset'))
  useEffect(() => { const f = () => setSeqOpen(true); addEventListener('cutroom:seqsettings', f); return () => removeEventListener('cutroom:seqsettings', f) }, [])
  const [fs, setFs] = useState(q.has('fs'))  // fallback fullscreen overlay, the real one is the element api
  const [inOut, setInOut] = useState<InOut>({ i: null, o: null })
  const [lay, setLay, resetLay] = useLayout()
  const media = useRef<Media | null>(null)
  const onCmd = useRef<(c: string) => void>(() => {})
  useEffect(() => { const f = (e: Event) => onCmd.current((e as CustomEvent<string>).detail); addEventListener('cutroom:cmd', f); return () => removeEventListener('cutroom:cmd', f) }, [])
  const inflight = useRef(0)
  const pRef = useRef(p)
  pRef.current = p

  useEffect(() => {
    api.get(id).then(setP, (e) => setLoadError(e.message))
  }, [id])
  const busy = isBusy(p) || !!p?.exports?.some((e) => e.status === 'queued' || e.status === 'running')
  useEffect(() => {
    // fast while busy; idle still checks every 3s so work started elsewhere (a drop, a restart) shows up
    // ponytail: idle poll only swaps state in when the server went busy, an edit made elsewhere needs a reload
    const t = setInterval(() => {
      if (inflight.current) return
      api.get(id).then((x) => !inflight.current && (busy || isBusy(x)) && setP(x), () => {})
    }, busy ? 1000 : 3000)
    return () => clearInterval(t)
  }, [busy, id])

  const patch: PatchFn = useCallback(async (body) => {
    const prev = pRef.current
    if (!prev) return
    const onlyName = Object.keys(body).every((k) => k === 'name' || k === 'notes' || k === 'markers' || k === 'refs')  // none re-render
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
  const dropF = !!p?.captions.drop_fillers
  const cues = useMemo(() => buildCues(dropF ? ow.filter((w) => !FILLERS.has(w.w.toLowerCase().replace(/[^a-z]/g, ''))) : ow, p?.captions.max_words ?? 3),
    [ow, p?.captions.max_words, dropF])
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

  const go = useCallback((pg: Page) => { location.hash = `#/p/${id}${pg === 'edit' ? '' : `/${pg}`}` }, [id])
  /** the program video alone, edge to edge on black. element fullscreen, else a fixed overlay */
  const fullscreen = useCallback(() => {
    if (document.fullscreenElement || fs) { setFs(false); return void document.exitFullscreen?.().catch(() => {}) }
    const enter = () => {
      const el = document.querySelector<HTMLElement>('.stage')
      if (el?.requestFullscreen) el.requestFullscreen().catch(() => setFs(true))
      else setFs(true)
    }
    if (page !== 'edit') { go('edit'); setTimeout(enter, 80) } else enter()
  }, [fs, page, go])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, select, [contenteditable="true"]')) return
      const k = e.key.toLowerCase()
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && k === 'f') { e.preventDefault(); return fullscreen() }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.code === 'Digit9') { e.preventDefault(); return openSeqSettings() }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && k === 'k') { e.preventDefault(); return onCmd.current('add-edit') }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && k === 'z') { e.preventDefault(); return e.shiftKey ? redo() : undo() }
      if (e.metaKey || e.ctrlKey || e.altKey || page === 'import') return
      if (e.key === '?') return setHelp((h) => !h)
      if (k === 'escape') { setHelp(false); setSel(null); setFs(false) }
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
      else if (k === 'i') setInOut((x) => ({ ...x, i: m.currentTime }))
      else if (k === 'o') setInOut((x) => ({ ...x, o: m.currentTime }))
      else if (k === 'm') onCmd.current('marker')
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [seek, toggle, undo, redo, fullscreen, page])

  // editing keys (capcut / premiere): Cmd+K split, Q/W trim to the playhead, ' extract in-out, Delete removes the selection
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (page !== 'edit' || e.altKey || (e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return
      const q = pRef.current, m = media.current
      if (!q || !m) return
      const k = e.key.toLowerCase(), cmd = e.metaKey || e.ctrlKey, t = m.currentTime
      const os = outSegments(q.segments), cur = os.findIndex((g) => t >= g.os && t < g.oe)
      const cut = (a: number, b: number, to: number) => {
        const next = extractRange(q.segments, os, a, b)
        if (next) { patch({ segments: next }); seek(to) } else toast('That would remove the whole video')
      }
      if (cmd && !e.shiftKey && k === 'k') { e.preventDefault(); return onCmd.current('add-edit') }
      if (cmd) return
      if ((k === "'" || k === ';') && inOut.i != null && inOut.o != null) {
        e.preventDefault(); cut(Math.min(inOut.i, inOut.o), Math.max(inOut.i, inOut.o), Math.min(inOut.i, inOut.o)); setInOut({ i: null, o: null })
      } else if (k === 'q' && cur >= 0) cut(os[cur].os, t, os[cur].os)
      else if (k === 'w' && cur >= 0) cut(t, os[cur].oe, t)
      else if ((k === 'delete' || k === 'backspace') && sel && sel.kind !== 'sfx') {
        e.preventDefault()
        if (sel.kind === 'segment') {
          const drop = new Set(sel.many ?? [sel.i])
          const next = q.segments.filter((_, j) => !drop.has(j))
          if (!next.length) return toast('That would remove the whole video')
          patch({ segments: next })  // ripple: the clips after close the gap
        } else if (sel.kind === 'title') patch({ titles: (q.titles ?? []).filter((_, j) => j !== sel.i) })
        else if (sel.kind === 'broll') patch({ broll: q.broll.filter((_, j) => j !== sel.i) })
        else return
        setSel(null)
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })

  if (loadError) return (
    <div className="center-state">
      <AlertCircle size={16} strokeWidth={1.5} />
      <div>{loadError === 'project not found' ? 'This project doesn’t exist' : 'Couldn’t load this project'}</div>
      <a className="pill outline" href="#/">Back to projects</a>
    </div>
  )
  if (!p) return <div className="center-state"><div className="muted">Opening project</div></div>

  const panelProps = { p, patch, run, time, seek, segs }
  const select = (s: Selection) => {
    setSel(s)
    if (s?.kind === 'music') { setLeft('audio'); setAudioTab('music') }
    if (s?.kind === 'sfx') { setLeft('audio'); setAudioTab('sfx') }
    if (s?.kind === 'title') { setLeft('text'); setTextTab('text') }
    if (s?.kind === 'broll') setLeft('broll')
  }
  /** menu bar commands (MenuBar.tsx in a browser, the native menu in the desktop app, both from menus.json) */
  onCmd.current = (c) => {
    const m = media.current
    const tab = c.startsWith('tab-') && LEFT_TABS.find((t) => t === c.slice(4))
    if (tab) { setLeft(tab); setLay('hideL', false); if (page !== 'edit') go('edit'); return }
    const ss = seqSettings(p)
    const acts: Record<string, () => unknown> = {
      'new-project': () => { location.hash = '#/import' }, import: () => go('import'), export: () => p.render?.url && go('export'), home: () => { location.hash = '#/' },
      undo, redo, shortcuts: () => setHelp(true), marker: () => patch({ markers: withMarker(p.markers, time) }),
      'add-edit': () => { const i = segs.findIndex((g) => time >= g.os && time < g.oe); const next = splitAt(p.segments, segs, i, time); if (next) patch({ segments: next }); else toast('Move the playhead inside a clip, away from its edges') },
      'mark-in': () => m && setInOut((x) => ({ ...x, i: m.currentTime })), 'mark-out': () => m && setInOut((x) => ({ ...x, o: m.currentTime })),
      'seq-settings': () => setSeqOpen(true), 'seq-new': () => run(() => api.seqNew(id)), render: () => run(() => api.render(id)),
      'punch-ins': () => patch({ sequence_settings: { ...ss, punch_ins: !ss.punch_ins } }),
      safe: () => setSafe((x) => !x), fullscreen,
      'toggle-tools': () => setLay('hideL', !lay.hideL), 'toggle-props': () => setLay('hideR', !lay.hideR), 'toggle-timeline': () => setLay('hideT', !lay.hideT),
      swap: () => setLay('swap', !lay.swap), 'reset-layout': resetLay,
    }
    acts[c]?.()
  }
  const transcript = <Transcript p={p} ow={ow} best={best} kw={kw} time={time} playing={playing} patch={patch} seek={seek} duration={duration} />
  const openNotes = (p.notes ?? []).filter((n) => n.status === 'open').length

  const ai = left === 'assistant' && !lay.hideL
  const setAi = (on: boolean) => {
    if (on) { setLeft('assistant'); setLay('hideL', false) } else if (left === 'assistant') setLeft('transcript')
    if (page !== 'edit') go('edit')
  }
  const right = (
    <>
      <div className="seg" role="radiogroup" aria-label="Editing mode">
        <button role="radio" aria-checked={!ai} className={`seg-btn ${!ai ? 'on' : ''}`} onClick={() => setAi(false)}>Manual</button>
        <button role="radio" aria-checked={ai} className={`seg-btn badge-wrap ${ai ? 'on' : ''}`} onClick={() => setAi(true)} title="Edit by chatting with Claude">
          <Sparkles size={13} strokeWidth={1.5} />AI assist{openNotes > 0 && <i className="badge">{openNotes}</i>}
        </button>
      </div>
      <span className="tb-sep" />
      {page === 'edit' && (
        <label className="pop pop-select" title="Video type: sets captions, headlines, punch ins, sound effects and music">
          <select value={p.edit_type?.type ?? ''} aria-label="Video type" disabled={p.status === 'processing'}
            onChange={(e) => run(() => api.editType(id, e.target.value as EditType))}>
            {!p.edit_type && <option value="" disabled>type</option>}
            {EDIT_TYPES.map((t) => <option key={t} value={t}>{t}{p.edit_type?.type === t && p.edit_type.source !== 'user' ? ' (auto)' : ''}</option>)}
          </select>
          <ChevronDown size={13} strokeWidth={1.5} />
        </label>
      )}
      {page === 'edit' && <LayoutMenu lay={lay} setLay={setLay} reset={resetLay} />}
      <button className="ib" aria-label="Export" title="Export" disabled={!p.render?.url} onClick={() => go('export')}><Share {...ic} /></button>
      <span className="tb-sep" />
      <button className="ib" disabled={!p.can_undo} onClick={undo} aria-label="Undo" title={p.can_undo ? `Undo ${p.undo_label ?? 'last edit'} (⌘Z)` : 'Nothing to undo'}><Undo2 {...ic} /></button>
      <button className="ib" disabled={!p.can_redo} onClick={redo} aria-label="Redo" title={p.can_redo ? 'Redo (⇧⌘Z)' : 'Nothing to redo'}><Redo2 {...ic} /></button>
      <span className="tb-sep" />
      <VolumeMenu media={media} />
      <button className="ib" aria-label="Fullscreen" title="Fullscreen (⇧⌘F)" disabled={!p.render?.url && !MOCK} onClick={fullscreen}><Maximize2 {...ic} /></button>
    </>
  )

  return (
    <div className="editor">
      <TopBar page={page} go={go} canEdit menu center={(
        <>
          <NameField value={p.name} onCommit={(name) => patch({ name })} />
          <span className="title-st">
            {statusLine(p)}{MOCK ? ', mock data' : ''}
            {p.status === 'rendering' && <RenderBar p={p} run={run} />}
          </span>
        </>
      )} right={right} />

      {page === 'import' && <ImportPage into={p} onCancel={() => go('edit')} onAdded={(x) => { setP(x); go('edit') }} />}
      {page === 'export' && <ExportPage {...panelProps} media={media} playing={playing} toggle={toggle} duration={duration} inOut={inOut} setInOut={setInOut} />}

      {page === 'edit' && (
        <main className={`work${lay.hideT ? ' no-tl' : ''}`} style={gridStyle(lay)}>
          <section className="panel left-panel" aria-label="Edit tools" hidden={lay.hideL}>
            <nav className="rail" role="tablist" aria-orientation="vertical" aria-label="Tools">
              {LEFT_TABS.map((t) => {
                const [name, Icon] = RAIL[t]
                return (
                  <button key={t} role="tab" aria-selected={left === t} aria-label={name} data-tip={name} className={left === t ? 'on' : ''} onClick={() => setLeft(t)}>
                    <Icon size={18} strokeWidth={1.5} />
                  </button>
                )
              })}
            </nav>
            <div className="panel-body" key={left}>
              {left === 'assistant' && <Chat p={p} send={sendChat} setRefs={(refs) => patch({ refs })} sendNotes={sendNotes} seek={seek} run={run} />}
              {left === 'transcript' && transcript}
              {left === 'text' && (
                <div className={textTab === 'transcript' ? 'col' : 'scroll'}>
                  <div className="ptabs sub" role="tablist">
                    {TEXT_TABS.map(([t, name]) => <button key={t} role="tab" aria-selected={textTab === t} className={textTab === t ? 'on' : ''} onClick={() => setTextTab(t)}>{name}</button>)}
                  </div>
                  {textTab === 'text' && <><TextPresets {...panelProps} select={select} /><TitlesPanel {...panelProps} select={select} /></>}
                  {textTab === 'captions' && <><StyleList p={p} patch={patch} /><CaptionsPanel {...panelProps} /></>}
                  {textTab === 'transcript' && transcript}
                  {textTab === 'qc' && <QcPanel {...panelProps} />}
                  {textTab === 'saved' && <SavedStyles {...panelProps} />}
                </div>
              )}
              {left === 'media' && <div className="scroll"><MediaPanel {...panelProps} /></div>}
              {left === 'effects' && <div className="scroll"><EffectsPanel {...panelProps} sel={sel} /></div>}
              {left === 'broll' && <div className="scroll"><BrollPanel {...panelProps} /></div>}
              {left === 'audio' && (
                <div className="scroll">
                  <div className="ptabs sub" role="tablist">
                    {(['music', 'sfx', 'voice'] as AudioTab[]).map((t) => (
                      <button key={t} role="tab" aria-selected={audioTab === t} className={audioTab === t ? 'on' : ''} onClick={() => setAudioTab(t)}>{t === 'sfx' ? 'Sound FX' : t === 'voice' ? 'Clean voice' : 'Music'}</button>
                    ))}
                  </div>
                  {audioTab === 'music' && <MusicPanel {...panelProps} />}
                  {audioTab === 'sfx' && <SfxPanel {...panelProps} />}
                  {audioTab === 'voice' && <CleanVoicePanel {...panelProps} />}
                </div>
              )}
              {left === 'markers' && <div className="scroll"><MarkersPanel {...panelProps} /></div>}
              {left === 'auto' && <div className="scroll"><AutoEdit p={p} run={run} /></div>}
              {left === 'shorts' && <div className="scroll"><ShortsPanel {...panelProps} /></div>}
              {left === 'study' && <div className="scroll"><StudyPanel {...panelProps} /></div>}
            </div>
          </section>

          <section className="panel monitor-panel" aria-label="Program monitor">
            <Player p={p} media={media} time={time} playing={playing} duration={duration} segs={segs} cues={cues} fs={fs} inOut={inOut} setInOut={setInOut}
              sel={sel} select={select} onToggle={toggle} onSeek={seek} safe={safe} onSafe={() => setSafe((s) => !s)} patch={patch} run={run} />
          </section>

          <Inspector {...panelProps} sel={sel} setSel={setSel} cues={cues} hidden={!!lay.hideR} />

          <Timeline {...panelProps} hidden={lay.hideT} ow={ow} cues={cues} duration={duration} sel={sel} select={select} inOut={inOut} />


          {!lay.hideL && <Gutter axis="x" dir={lay.swap ? -1 : 1} className="g-side" style={lay.swap ? { right: 'var(--lw)' } : { left: 'var(--lw)' }}
            label="Resize tools panel" target=".left-panel" min={240}
            max={() => px('.work', 'x') - px('.right-panel', 'x') - 360} onChange={(v) => setLay('lw', v)} />}
          {!lay.hideR && <Gutter axis="x" dir={lay.swap ? 1 : -1} className="g-side" style={lay.swap ? { left: 'var(--rw)' } : { right: 'var(--rw)' }}
            label="Resize properties panel" target=".right-panel" min={240}
            max={() => px('.work', 'x') - px('.left-panel', 'x') - 360} onChange={(v) => setLay('rw', v)} />}
          {!lay.hideT && <Gutter axis="y" dir={-1} className="g-tl" label="Resize timeline" target=".tl" min={160}
            max={() => px('.work', 'y') - 260} onChange={(v) => setLay('th', v)} />}
        </main>
      )}
      {help && <Shortcuts onClose={() => setHelp(false)} />}
      {seqOpen && <SeqSettingsDialog p={p} patch={patch} onClose={() => setSeqOpen(false)} />}
    </div>
  )
}

/** Premiere's workspace menu: which panels show, swap sides, reset sizes */
function LayoutMenu({ lay, setLay, reset }: { lay: Layout; setLay: ReturnType<typeof useLayout>[1]; reset: () => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const off = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    addEventListener('pointerdown', off)
    return () => removeEventListener('pointerdown', off)
  }, [open])
  const rows = [['hideL', 'Tools panel'], ['hideR', 'Properties'], ['hideT', 'Timeline']] as const
  return (
    <div className="menu-wrap" ref={ref}>
      <button className={`ib ${open ? 'lit' : ''}`} aria-haspopup="menu" aria-expanded={open} aria-label="Layout" title="Layout" onClick={() => setOpen(!open)}><PanelsTopLeft {...ic} /></button>
      {open && (
        <div className="menu" role="menu" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
          <span className="menu-h">Panels</span>
          {rows.map(([k, name]) => (
            <button key={k} role="menuitemcheckbox" aria-checked={!lay[k]} onClick={() => setLay(k, !lay[k])}>
              <span className="mk">{!lay[k] && <Check size={13} strokeWidth={1.75} />}</span>{name}
            </button>
          ))}
          <i className="menu-sep" />
          <button role="menuitemcheckbox" aria-checked={!!lay.swap} onClick={() => setLay('swap', !lay.swap)}>
            <span className="mk">{lay.swap ? <Check size={13} strokeWidth={1.75} /> : <ArrowLeftRight size={13} strokeWidth={1.5} />}</span>Swap side panels
          </button>
          <button role="menuitem" onClick={() => { reset(); setOpen(false) }}><span className="mk"><RotateCcw size={13} strokeWidth={1.5} /></span>Reset layout</button>
          <i className="menu-sep" />
          <span className="menu-k">Click a panel, then ` to maximize it</span>
        </div>
      )}
    </div>
  )
}

/** playback volume for the monitor, only this window, not the render */
function VolumeMenu({ media }: { media: React.MutableRefObject<Media | null> }) {
  const [open, setOpen] = useState(false)
  const [v, setV] = useState(() => +(localStorage.getItem('cutroom.volume') ?? 1))
  useEffect(() => {
    localStorage.setItem('cutroom.volume', String(v))
    const m = media.current as (Media & { volume?: number }) | null
    if (m && 'volume' in m) m.volume = v
  })
  return (
    <div className="menu-wrap" onMouseLeave={() => setOpen(false)}>
      <button className="ib" aria-label="Monitor volume" title={`Monitor volume ${Math.round(v * 100)}%`} onClick={() => setOpen(!open)}
        onDoubleClick={() => setV(v ? 0 : 1)}>{v ? <Volume2 {...ic} /> : <VolumeX {...ic} />}</button>
      {open && (
        <div className="menu vol">
          <input type="range" className="slider" min={0} max={1} step={0.05} value={v} aria-label="Monitor volume" style={{ ['--p' as string]: `${v * 100}%` }} onChange={(e) => setV(+e.target.value)} />
          <span className="tc">{Math.round(v * 100)}</span>
        </div>
      )}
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
  if (p.status === 'processing') return `${p.clips ? 'Building your reel' : 'Editing your take'}, step ${Math.min(done + 1, p.steps.length)} of ${p.steps.length}`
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
