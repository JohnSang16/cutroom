import { useEffect, useRef, useState } from 'react'
import { ArrowUp, ChevronDown, Sparkles, Wand2 } from 'lucide-react'
import { api, type AutoStep, type Project, type StyleSheet } from './api'
import type { RunFn } from './Editor'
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

/** one auto edit capability per button, each one undo step and a re-render (POST /auto) */
function AutoEdit({ p, run }: { p: Project; run: RunFn }) {
  const [open, setOpen] = useState(localStorage.getItem('cutroom.autoedit') !== '0')
  const busy = p.status === 'processing'  // a render in flight gets replaced by the new edit
  const go = (steps: AutoStep[]) => run(() => api.auto(p.id, steps))
  const [sheets, setSheets] = useState<StyleSheet[]>([])
  const [pickLook, setPickLook] = useState('')
  const [pickSteps, setPickSteps] = useState<AutoStep[]>([])
  const toggle = (k: AutoStep) => setPickSteps((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]))
  useEffect(() => { api.styles().then(setSheets, () => setSheets([])) }, [])
  return (
    <div className="autoedit">
      <button className="autoedit-h" aria-expanded={open} onClick={() => { localStorage.setItem('cutroom.autoedit', open ? '0' : '1'); setOpen(!open) }}>
        <Wand2 size={13} strokeWidth={1.5} />Auto edit<ChevronDown size={13} strokeWidth={1.5} className="chev" />
      </button>
      {open && (
        <div className="autoedit-b">
          <button className="pill primary sm ae-all" disabled={busy} title="Every step below, in order" onClick={() => go(['all'])}>Do everything</button>
          <div className="ae-label">Presets</div>
          <div className="ae-row">
            <button className="chip" disabled={busy} title="Cut, captions, music, punch ins, headlines and sound effects" onClick={() => run(() => api.style(p.id, 'auto-reel'))}>auto-reel</button>
            <button className="chip" disabled={busy} title="1080x1920 60fps, sped up to under a minute, muted, day _ of solving caption" onClick={() => run(() => api.style(p.id, 'daily-lc'))}>daily-lc</button>
          </div>
          {sheets.length > 0 && (
            <>
              <div className="ae-label">Creator looks <span className="meta-s">pick one, captions and pacing follow it</span></div>
              <div className="ae-styles">
                {sheets.map((s) => (
                  <div key={s.name} className={`ae-style ${pickLook === s.name ? 'sel' : ''} ${p.style_sheet === s.name ? 'on' : ''}`}>
                    <button className="ae-pick" onClick={() => setPickLook(pickLook === s.name ? '' : s.name)}>
                      <b>{s.name}</b><span>{s.type}</span>
                    </button>
                    <span className="ae-by">{(s.creators ?? []).map((h) => <a key={h} href={`https://www.instagram.com/${h}/`} target="_blank" rel="noreferrer">@{h}</a>)}</span>
                  </div>
                ))}
              </div>
              {pickLook && pickLook !== p.style_sheet && (
                <div className="ae-confirm">
                  <span>Use <b>{pickLook}</b> on this reel? Captions and pacing change, undo brings it back.</span>
                  <button className="pill primary sm" disabled={busy} onClick={() => { const n = pickLook; setPickLook(''); run(() => api.patch(p.id, { style_sheet: n })) }}>Apply</button>
                  <button className="pill ghost sm" onClick={() => setPickLook('')}>Cancel</button>
                </div>
              )}
            </>
          )}
          <details className="ae-steps">
            <summary>Pick steps to run</summary>
            <div className="ae-row">
              {AUTO.map(([k, label]) => <button key={k} className={`chip ${pickSteps.includes(k) ? 'sel' : ''}`} aria-pressed={pickSteps.includes(k)} onClick={() => toggle(k)}>{label}</button>)}
              {p.edit_type && <button className={`chip ${pickSteps.includes('edit_type') ? 'sel' : ''}`} aria-pressed={pickSteps.includes('edit_type')} onClick={() => toggle('edit_type')}>Apply {p.edit_type.type}</button>}
            </div>
            {pickSteps.length > 0 && (
              <div className="ae-confirm">
                <span>Run {pickSteps.length} step{pickSteps.length > 1 ? 's' : ''}, in the order listed above.</span>
                <button className="pill primary sm" disabled={busy} onClick={() => { const s = AUTO.map(([k]) => k).concat(['edit_type']).filter((k) => pickSteps.includes(k as AutoStep)) as AutoStep[]; setPickSteps([]); go(s) }}>Run</button>
                <button className="pill ghost sm" onClick={() => setPickSteps([])}>Clear</button>
              </div>
            )}
          </details>
        </div>
      )}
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
