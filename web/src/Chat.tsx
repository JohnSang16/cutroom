import { useEffect, useRef, useState } from 'react'
import { ArrowUp, AtSign, Sparkles, Wand2, X } from 'lucide-react'
import { api, type AutoStep, type Project, type Study, type StyleSheet } from './api'
import type { RunFn } from './Editor'
import { cap, fmtShort, isRemix, seqName } from './edl'
import { MAX_REFS, stepName, useStudies } from './Refs'

// assistant panel layout (empty state, suggestion chips, composer with context pills) adapted from openreel-video (MIT, Augani)
const CHIPS: [string, string][] = [
  ['Add captions', 'Turn captions on and keep them easy to read'],
  ['Tighten pacing', 'Tighten the pacing: cut dead air and slow parts'],
  ['Balance audio', 'Balance the audio: voice clear, music under it'],
  ['Make a hook variant', 'Make a new hook variant for the first 3 seconds'],
]

// a remix is prompted in terms of shots and the reference, so its starters are too
const REMIX_CHIPS: [string, string][] = [
  ['Closer to the reference', 'Recut it closer to the reference: same opening, same shot lengths, same text placement'],
  ['Make it faster', 'Make it faster: shorter shots, keep the best moments'],
  ['Another version', 'Make a different version with a new opening shot and a new order'],
  ['New on screen text', 'Write new on screen text, same placement and style'],
]

const AUTO: [AutoStep, string][] = [['cut', 'Cut retakes and fillers'], ['captions', 'Add captions'], ['music', 'Pick music'], ['sfx', 'Add sound effects'],
  ['punch', 'Punch ins'], ['headlines', 'Headlines'], ['broll', 'B-roll'], ['voice', 'Remove background music']]

type Tab = 'looks' | 'steps' | 'versions'
interface Version { i: number; label: string; at: number | null; current: boolean; preview: string | null }
const clock = (t: number | null) => (t ? new Date(t * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')
const ago = (t: number | null) => {
  if (!t) return ''
  const m = Math.round((Date.now() / 1000 - t) / 60)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`
}

/** auto edit: whole looks, single steps and past versions, each change confirmed first, one undo step each */
export function AutoEdit({ p, run }: { p: Project; run: RunFn }) {
  const open = true
  const [tab, setTab] = useState<Tab>('looks')
  const [sheets, setSheets] = useState<StyleSheet[]>([])
  const [vers, setVers] = useState<Version[]>([])
  const [look, setLook] = useState('')       // a creator look or a preset, picked but not applied
  const [steps, setSteps] = useState<AutoStep[]>([])
  const [full, setFull] = useState(true)  // a look also runs every edit step (what auto-reel did)
  const [ver, setVer] = useState<number | null>(null)
  const busy = p.status === 'processing'
  useEffect(() => { api.styles().then(setSheets, () => setSheets([])) }, [])
  useEffect(() => { if (tab === 'versions') api.versions(p.id).then(setVers, () => setVers([])) }, [tab, p.id, p.can_undo, p.undo_label])
  const toggle = (k: AutoStep) => setSteps((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]))
  const reset = () => { setLook(''); setSteps([]); setVer(null) }
  const PRESETS: Record<string, string> = { 'daily-lc': 'Sped up under a minute, muted, "day _ of solving" title' }

  let ask: { text: string; go: () => Promise<Project> } | null = null
  if (look && PRESETS[look]) ask = { text: `Run the ${look} preset? ${PRESETS[look]}.`, go: () => api.style(p.id, look as 'auto-reel' | 'daily-lc') }
  else if (look) ask = { text: full ? `Style this reel like ${look}, then cut, add captions, music, punch ins, headlines and sound effects.` : `Switch only the captions and style rules to ${look}.`,
    go: async () => { const r = await api.patch(p.id, { style_sheet: look }); return full ? api.style(p.id, 'auto-reel') : r } }
  else if (steps.length) {
    const order = [...AUTO.map(([k]) => k), 'edit_type' as AutoStep].filter((k) => steps.includes(k))
    ask = { text: `Run ${order.length} step${order.length > 1 ? 's' : ''}: ${order.map((k) => AUTO.find(([x]) => x === k)?.[1].toLowerCase() ?? `apply ${p.edit_type?.type}`).join(', ')}.`, go: () => api.auto(p.id, order) }
  } else if (ver != null) {
    const v = vers.find((x) => x.i === ver)
    ask = { text: v?.preview ? `Switch to "${v.label}"? It is saved, so it swaps in instantly. Your current edit stays in undo.` : `Switch to "${v?.label}"? No saved render for this one, so it re-renders. Your current edit stays in undo.`, go: () => api.restoreVersion(p.id, ver) }
  }

  return (
    <div className="autoedit">
      <div className="ae-head">
        <span className="autoedit-h"><Wand2 size={13} strokeWidth={1.5} />Auto edit</span>
        {open && <div className="ae-tabs" role="tablist">
          {(['looks', 'steps', 'versions'] as Tab[]).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => { setTab(t); reset() }}>{cap(t)}</button>
          ))}
        </div>}
      </div>
      {open && (
        <div className="autoedit-b">
          {tab === 'looks' && (
            <div className="ae-list">
              {sheets.map((s) => (
                <div key={s.name} role="button" tabIndex={0} className={`ae-item ${look === s.name ? 'sel' : ''}`} onClick={() => { reset(); setLook(look === s.name ? '' : s.name) }}>
                  <div className="ae-main"><b>{s.name}</b>{p.style_sheet === s.name && <span className="ae-tag">in use</span>}<span className="ae-sub">{s.type}</span></div>
                  <span className="ae-by">{(s.creators ?? []).map((h) => <a key={h} href={`https://www.instagram.com/${h}/`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>@{h}</a>)}</span>
                </div>
              ))}
              <div className="ae-sep">Special</div>
              {Object.entries(PRESETS).map(([k, d]) => (
                <div key={k} role="button" tabIndex={0} className={`ae-item ${look === k ? 'sel' : ''}`} onClick={() => { reset(); setLook(look === k ? '' : k) }}>
                  <div className="ae-main"><b>{k}</b><span className="ae-sub">{d}</span></div>
                </div>
              ))}
            </div>
          )}
          {tab === 'steps' && (
            <div className="ae-row">
              <button className={`chip ${steps.length === AUTO.length ? 'sel' : ''}`} onClick={() => setSteps(steps.length === AUTO.length ? [] : AUTO.map(([k]) => k))}>All</button>
              {AUTO.map(([k, label]) => <button key={k} className={`chip ${steps.includes(k) ? 'sel' : ''}`} aria-pressed={steps.includes(k)} onClick={() => toggle(k)}>{label}</button>)}
              {p.edit_type && <button className={`chip ${steps.includes('edit_type') ? 'sel' : ''}`} onClick={() => toggle('edit_type')}>Apply {p.edit_type.type}</button>}
            </div>
          )}
          {tab === 'versions' && (
            <div className="ae-list">
              {!vers.length && <div className="ae-sub">No big edits yet. Each look, preset or auto step you run shows up here.</div>}
              {[...vers].reverse().map((v) => (
                <div key={v.i} role="button" tabIndex={0} className={`ae-item ${ver === v.i ? 'sel' : ''}`} onClick={() => { if (!v.current) { reset(); setVer(ver === v.i ? null : v.i) } }}>
                  <div className="ae-main"><b>{cap(v.label)}</b>{v.current && <span className="ae-tag">now</span>}<span className="ae-sub">{clock(v.at)}{v.at ? ` · ${ago(v.at)}` : ''}</span></div>{v.preview && <span className="ae-tag ghost">saved</span>}
                </div>
              ))}
            </div>
          )}
          {tab === 'versions' && ver != null && (() => {
            const v = vers.find((x) => x.i === ver)
            return v?.preview ? <video key={v.preview} className="ae-preview" src={v.preview} controls autoPlay muted playsInline /> : null
          })()}
          {ask && (
            <div className="ae-confirm">
              <span>{ask.text}</span>
              {look && !PRESETS[look] && <label className="ae-check"><input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} />Also do every edit (cut, music, effects)</label>}
              <div className="ae-btns">
                <button className="pill ghost sm" onClick={reset}>Cancel</button>
                <button className="pill primary sm" disabled={busy} onClick={() => { const g = ask!.go; reset(); run(g) }}>Apply</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export default function Chat({ p, send, sendNotes, seek, setRefs }: {
  setRefs: (ids: string[]) => void; p: Project; send: (m: string) => Promise<void>; sendNotes: () => Promise<void>; seek: (t: number) => void; run: RunFn
}) {
  const [text, setText] = useState('')
  const [waiting, setWaiting] = useState(false)
  const [sending, setSending] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const pins = [...(p.notes ?? [])].sort((a, b) => a.at - b.at)
  const open = pins.filter((n) => n.status === 'open').length
  const field = useRef<HTMLTextAreaElement>(null)
  const working = p.status === 'processing'

  // @ references: the word under the caret opens the list, picking one completes it
  const { list: studies, load } = useStudies()
  const [at, setAt] = useState<{ from: number; q: string } | null>(null)
  const [hi, setHi] = useState(0)
  const refs = (p.refs ?? []).map((id) => studies?.find((s) => s.id === id)).filter((s): s is Study => !!s)
  const hits = at ? (studies ?? []).filter((s) => s.handle && s.status !== 'error' && `${s.handle} ${s.topic ?? ''}`.toLowerCase().includes(at.q)).slice(0, 6) : []
  const refKey = (p.refs ?? []).join()
  useEffect(() => { load() }, [refKey, load])  // a pasted link just made a new one
  const track = () => {
    const el = field.current
    const m = el && el.value.slice(0, el.selectionStart).match(/(?:^|\s)@([\w]*)$/)
    setAt(m ? { from: el!.selectionStart - m[1].length, q: m[1].toLowerCase() } : null)
    setHi(0)
  }
  const complete = (s: Study) => {
    const el = field.current!, end = at!.from + at!.q.length, head = text.slice(0, at!.from) + s.handle + ' '
    setText(head + text.slice(end).replace(/^ /, ''))
    setAt(null)
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(head.length, head.length) })
  }
  const openRefs = () => {
    const el = field.current!, pad = text && !/\s$/.test(text) ? `${text} @` : `${text}@`
    setText(pad)
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(pad.length, pad.length); track() })
  }

  useEffect(() => {
    if (p.chat.length || waiting) list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' })
  }, [p.chat.length, waiting, pins.length, open])

  async function submit(msg = text) {
    const m = msg.trim()
    if (!m || waiting || working) return
    setText('')
    setAt(null)
    setWaiting(true)
    try { await send(m) } catch { setText(m) } finally { setWaiting(false); field.current?.focus() }
  }

  const empty = p.chat.length === 0 && pins.length === 0 && !waiting
  return (
    <div className="assist">
      <div className="notes-h"><span>Assistant</span><span className="meta-s">{open > 0 && `${open} open ${open === 1 ? 'note' : 'notes'}`}</span></div>
      <div className="notes" ref={list}>
        {empty && (
          <div className="assist-empty">
            <span className="assist-ic"><Sparkles size={18} strokeWidth={1.5} /></span>
            <b>Edit by chatting</b>
            <span>Describe an edit in plain language, like you’d tell an editor. Alt-click the timeline to pin a note to a moment.</span>
          </div>
        )}
        {p.chat.map((m, i) => m.role === 'user' ? (
          <div key={i} className="msg-wrap me"><div className="msg me">{m.text}</div><div className="meta-s">You</div></div>
        ) : (
          <div key={i} className="msg-wrap ed"><div className="msg ed">{m.text}</div><div className="meta-s"><Sparkles size={13} strokeWidth={1.5} />Editor</div></div>
        ))}
        {(waiting || working) && <div className="msg-wrap ed"><div className="msg ed wait" role="status">{working ? cap(p.steps.find((s) => s.state === 'active')?.label ?? 'Working on it') : 'Working on it'}</div></div>}
        {!working && !!p.remix?.gaps.length && <div className="gaps"><b>Film next time</b>{p.remix.gaps.map((g) => <span key={g}>{g}</span>)}</div>}
        {pins.length > 0 && (
          <div className="pins">
            {pins.map((n) => (
              <button key={n.id} className={`pin-row ${n.status}`} onClick={() => seek(n.at)} title="Go to this moment">
                <span className="pin-meta"><i className="dot" /><span className="tc">{fmtShort(n.at)}</span>{cap(n.track === 'broll' ? 'b-roll' : n.track === 'sfx' ? 'SFX' : n.track)}{n.status === 'done' && n.version ? `, fixed in v${n.version}` : ''}</span>
                <span className="pin-text">{n.text}</span>
                {n.reply && <span className="pin-reply">{n.reply}</span>}
              </button>
            ))}
          </div>
        )}
      </div>
      {open > 0 && (
        <button className="pill primary send-notes" disabled={sending} onClick={async () => { setSending(true); try { await sendNotes() } finally { setSending(false) } }}>
          {sending ? 'Sending notes' : `Send ${open} ${open === 1 ? 'note' : 'notes'}`}
        </button>
      )}
      <div className="suggest assist-chips">
        {(isRemix(p) ? REMIX_CHIPS : CHIPS).map(([label, msg]) => <button key={label} className="chip" disabled={waiting || working} title={msg} onClick={() => submit(msg)}>{label}</button>)}
      </div>
      <form className="assist-box" onSubmit={(e) => { e.preventDefault(); submit() }}>
        {hits.length > 0 && (
          <div className="at-list" role="listbox" id="at-list" aria-label="References">
            {hits.map((s, i) => (
              <button key={s.id} id={`at-${s.id}`} type="button" role="option" aria-selected={i === hi} className={i === hi ? 'on' : ''} onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); complete(s) }}>
                <span className="ref-th">{s.thumb && <img src={s.thumb} alt="" />}</span><b>@{s.handle}</b><span>{s.status === 'running' ? stepName(s) : s.topic || s.format}</span>
              </button>
            ))}
          </div>
        )}
        <textarea ref={field} value={text} rows={2} placeholder="Describe an edit. @ a reference or paste a link." aria-label="Describe an edit"
          aria-autocomplete="list" aria-controls={hits.length ? 'at-list' : undefined} aria-activedescendant={hits.length ? `at-${hits[hi]?.id}` : undefined}
          onChange={(e) => { setText(e.target.value); requestAnimationFrame(track) }} onClick={track} onBlur={() => setAt(null)}
          onKeyDown={(e) => {
            if (hits.length) {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); return setHi((hi + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length) }
              if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return complete(hits[hi]) }
              if (e.key === 'Escape') { e.stopPropagation(); return setAt(null) }
            }
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() } }} />
        <div className="assist-row">
          <span className="ctx acc">@{seqName(p)}</span>
          {refs.map((s) => (
            <span key={s.id} className="ctx ref-pill" title={s.topic ?? s.url}>{s.handle ? `@${s.handle}` : 'New reference'}
              <button type="button" aria-label={`Stop using @${s.handle}`} disabled={working} onClick={() => setRefs((p.refs ?? []).filter((x) => x !== s.id))}><X size={10} strokeWidth={2} /></button></span>
          ))}
          {refs.length < MAX_REFS && <button type="button" className="ctx ctx-add" onClick={openRefs} aria-label="Add a reference" title="Add a reference"><AtSign size={11} strokeWidth={1.75} />{!refs.length && 'Reference'}</button>}
          <button type="submit" className="send" aria-label="Send" disabled={!text.trim() || waiting || working}><ArrowUp size={13} strokeWidth={1.75} /></button>
        </div>
      </form>
    </div>
  )
}
