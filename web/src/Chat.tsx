import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Sparkles } from 'lucide-react'
import type { Project } from './api'
import { cap, fmtShort, seqName } from './edl'

// assistant panel layout (empty state, suggestion chips, composer with context pills) adapted from openreel-video (MIT, Augani)
const CHIPS: [string, string][] = [
  ['Add captions', 'Turn captions on and keep them easy to read'],
  ['Tighten pacing', 'Tighten the pacing: cut dead air and slow parts'],
  ['Balance audio', 'Balance the audio: voice clear, music under it'],
  ['Make a hook variant', 'Make a new hook variant for the first 3 seconds'],
]

export default function Chat({ p, send, sendNotes, seek }: {
  p: Project; send: (m: string) => Promise<void>; sendNotes: () => Promise<void>; seek: (t: number) => void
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
