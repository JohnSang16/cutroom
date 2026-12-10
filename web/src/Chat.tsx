import { useEffect, useRef, useState } from 'react'
import { ArrowUp, ChevronDown, Sparkles, Wand2 } from 'lucide-react'
import { api, type AutoStep, type Project, type StyleSheet } from './api'
import type { RunFn } from './Editor'
import { Gutter } from './Resize'
import { cap, fmtShort, seqName } from './edl'

// assistant panel layout (empty state, suggestion chips, composer with context pills) adapted from openreel-video (MIT, Augani)
const CHIPS: [string, string][] = [
  ['Add captions', 'Turn captions on and keep them easy to read'],
  ['Tighten pacing', 'Tighten the pacing: cut dead air and slow parts'],
  ['Balance audio', 'Balance the audio: voice clear, music under it'],
  ['Make a hook variant', 'Make a new hook variant for the first 3 seconds'],
]

const AUTO: [AutoStep, string][] = [['cut', 'Cut retakes and fillers'], ['captions', 'Add captions'], ['music', 'Pick music'], ['sfx', 'Add sound effects'],
  ['punch', 'Punch ins'], ['headlines', 'Headlines'], ['broll', 'B-roll'], ['voice', 'Remove background music']]

type Tab = 'looks' | 'steps' | 'versions'
interface Version { i: number; label: string; at: number | null; current: boolean }
const ago = (t: number | null) => {
  if (!t) return ''
  const m = Math.round((Date.now() / 1000 - t) / 60)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`
}

/** auto edit: whole looks, single steps and past versions, each change confirmed first, one undo step each */
function AutoEdit({ p, run }: { p: Project; run: RunFn }) {
  const [open, setOpen] = useState(localStorage.getItem('cutroom.autoedit') !== '0')
  const [tab, setTab] = useState<Tab>('looks')
  const [h, setH] = useState<number | undefined>(() => +(localStorage.getItem('cutroom.aeH') ?? '') || undefined)
  const size = (v?: number) => { setH(v); v ? localStorage.setItem('cutroom.aeH', String(v)) : localStorage.removeItem('cutroom.aeH') }
  const [sheets, setSheets] = useState<StyleSheet[]>([])
  const [vers, setVers] = useState<Version[]>([])
  const [look, setLook] = useState('')       // a creator look or a preset, picked but not applied
  const [steps, setSteps] = useState<AutoStep[]>([])
  const [ver, setVer] = useState<number | null>(null)
  const busy = p.status === 'processing'
  useEffect(() => { api.styles().then(setSheets, () => setSheets([])) }, [])
  useEffect(() => { if (tab === 'versions') api.versions(p.id).then(setVers, () => setVers([])) }, [tab, p.id, p.can_undo, p.undo_label])
  const toggle = (k: AutoStep) => setSteps((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]))
  const reset = () => { setLook(''); setSteps([]); setVer(null) }
  const PRESETS: Record<string, string> = { 'auto-reel': 'Every step: cut, captions, music, punch ins, headlines, sound effects', 'daily-lc': 'Sped up under a minute, muted, "day _ of solving" title' }

  let ask: { text: string; go: () => Promise<Project> } | null = null
  if (look && PRESETS[look]) ask = { text: `Run the ${look} preset? ${PRESETS[look]}.`, go: () => api.style(p.id, look as 'auto-reel' | 'daily-lc') }
  else if (look) ask = { text: `Switch this reel to the ${look} look?`, go: () => api.patch(p.id, { style_sheet: look }) }
  else if (steps.length) {
    const order = [...AUTO.map(([k]) => k), 'edit_type' as AutoStep].filter((k) => steps.includes(k))
    ask = { text: `Run ${order.length} step${order.length > 1 ? 's' : ''}: ${order.map((k) => AUTO.find(([x]) => x === k)?.[1].toLowerCase() ?? `apply ${p.edit_type?.type}`).join(', ')}.`, go: () => api.auto(p.id, order) }
  } else if (ver != null) {
    const v = vers.find((x) => x.i === ver)
    ask = { text: `Go back to "${v?.label}"? Your current edit stays in undo.`, go: () => api.restoreVersion(p.id, ver) }
  }

  return (
    <div className="autoedit">
      <div className="ae-head">
        <button className="autoedit-h" aria-expanded={open} onClick={() => { localStorage.setItem('cutroom.autoedit', open ? '0' : '1'); setOpen(!open) }}>
          <Wand2 size={13} strokeWidth={1.5} />Auto edit<ChevronDown size={13} strokeWidth={1.5} className="chev" />
        </button>
        {open && <div className="ae-tabs" role="tablist">
          {(['looks', 'steps', 'versions'] as Tab[]).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => { setTab(t); reset() }}>{cap(t)}</button>
          ))}
        </div>}
      </div>
      {open && (
        <div className="autoedit-b" style={h ? { ['--ae-h' as string]: `${h}px` } : undefined}>
          {tab === 'looks' && (
            <div className="ae-list">
              {sheets.map((s) => (
                <div key={s.name} role="button" tabIndex={0} className={`ae-item ${look === s.name ? 'sel' : ''}`} onClick={() => { reset(); setLook(look === s.name ? '' : s.name) }}>
                  <div className="ae-main"><b>{s.name}</b>{p.style_sheet === s.name && <span className="ae-tag">in use</span>}<span className="ae-sub">{s.type}</span></div>
                  <span className="ae-by">{(s.creators ?? []).map((h) => <a key={h} href={`https://www.instagram.com/${h}/`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>@{h}</a>)}</span>
                </div>
              ))}
              <div className="ae-sep">Presets</div>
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
                  <div className="ae-main"><b>{cap(v.label)}</b>{v.current && <span className="ae-tag">now</span>}<span className="ae-sub">{ago(v.at)}</span></div>
                </div>
              ))}
            </div>
          )}
          {ask && (
            <div className="ae-confirm">
              <span>{ask.text}</span>
              <div className="ae-btns">
                <button className="pill ghost sm" onClick={reset}>Cancel</button>
                <button className="pill primary sm" disabled={busy} onClick={() => { const g = ask!.go; reset(); run(g) }}>Apply</button>
              </div>
            </div>
          )}
        </div>
      )}
      {open && <Gutter axis="y" dir={1} target=".ae-list, .ae-row" min={80} max={() => window.innerHeight * 0.7} onChange={size} className="ae-gutter" label="Resize auto edit" />}
    </div>
  )
}

export default function Chat({ p, send, sendNotes, seek, run }: {
  p: Project; send: (m: string) => Promise<void>; sendNotes: () => Promise<void>; seek: (t: number) => void; run: RunFn
}) {
  const [text, setText] = useState('')
  const [waiting, setWaiting] = useState(false)
  const [sending, setSending] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const pins = [...(p.notes ?? [])].sort((a, b) => a.at - b.at)
  const open = pins.filter((n) => n.status === 'open').length
  const field = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (p.chat.length || waiting) list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' })
  }, [p.chat.length, waiting, pins.length, open])

  async function submit(msg = text) {
    const m = msg.trim()
    if (!m || waiting) return
    setText('')
    setWaiting(true)
    try { await send(m) } catch { setText(m) } finally { setWaiting(false); field.current?.focus() }
  }

  const empty = p.chat.length === 0 && pins.length === 0 && !waiting
  return (
    <div className="assist">
      <div className="notes-h"><span>Assistant</span><span className="meta-s">{open > 0 && `${open} open ${open === 1 ? 'note' : 'notes'}`}</span></div>
      <AutoEdit p={p} run={run} />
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
        {waiting && <div className="msg-wrap ed"><div className="msg ed wait">Working on it</div></div>}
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
        {CHIPS.map(([label, msg]) => <button key={label} className="chip" disabled={waiting} title={msg} onClick={() => submit(msg)}>{label}</button>)}
      </div>
      <form className="assist-box" onSubmit={(e) => { e.preventDefault(); submit() }}>
        <textarea ref={field} value={text} rows={2} placeholder="Describe an edit, like “music is too loud at the start”" aria-label="Describe an edit"
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() } }} />
        <div className="assist-row">
          <span className="ctx acc">@{seqName(p)}</span>
          <span className="ctx">Project context</span>
          <button type="submit" className="send" aria-label="Send" disabled={!text.trim() || waiting}><ArrowUp size={13} strokeWidth={1.75} /></button>
        </div>
      </form>
    </div>
  )
}
