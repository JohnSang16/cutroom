import { useEffect, useRef, useState } from 'react'
import { ArrowUp, ChevronDown, Sparkles } from 'lucide-react'
import type { Project } from './api'
import { cap, fmtShort } from './edl'

const EXAMPLES = ['Music is too loud at the start', 'Cut the part where I ramble', 'Captions two words at a time']

export default function Chat({ p, send, sendNotes, seek, collapsed, onToggle }: {
  p: Project; send: (m: string) => Promise<void>; sendNotes: () => Promise<void>; seek: (t: number) => void; collapsed: boolean; onToggle: () => void
}) {
  const [text, setText] = useState('')
  const [waiting, setWaiting] = useState(false)
  const [sending, setSending] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const pins = [...(p.notes ?? [])].sort((a, b) => a.at - b.at)
  const open = pins.filter((n) => n.status === 'open').length
  const field = useRef<HTMLInputElement>(null)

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

  const notes = p.chat.filter((m) => m.role === 'user').length + pins.length
  const suggestions = EXAMPLES.filter((e) => !p.chat.some((m) => m.text === e))
  return (
    <section className="notes-wrap" aria-label="Notes for your editor">
      <button className="notes-h" aria-expanded={!collapsed} title={collapsed ? 'Show notes' : 'Hide notes'} onClick={onToggle}>
        <span>Notes for your editor</span>
        <span className="meta-s">{notes > 0 && `${notes} ${notes === 1 ? 'note' : 'notes'}`}<ChevronDown size={14} strokeWidth={1.5} className="chev" /></span>
      </button>
      <div className="notes" ref={list}>
        {p.chat.length === 0 && pins.length === 0 && !waiting && (
          <>
            <p className="notes-empty">Tell it what to change, like you’d tell an editor. Alt-click the timeline to pin a note to a moment.</p>
            <div className="suggest">
              {suggestions.slice(0, 2).map((e) => <button key={e} className="chip" onClick={() => submit(e)}>{e}</button>)}
            </div>
          </>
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
      <form className="composer" onSubmit={(e) => { e.preventDefault(); submit() }}>
        <input ref={field} value={text} placeholder="Leave a note" aria-label="Note" onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="send" aria-label="Send note" disabled={!text.trim() || waiting}><ArrowUp size={13} strokeWidth={1.75} /></button>
      </form>
    </section>
  )
}
