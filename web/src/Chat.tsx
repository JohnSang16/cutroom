import { useEffect, useRef, useState } from 'react'
import { ArrowUp } from 'lucide-react'
import type { Project } from './api'

const EXAMPLES = ['music too loud at the start', 'cut the part where i ramble', 'captions 2 words at a time']

export default function Chat({ p, send }: { p: Project; send: (m: string) => Promise<void> }) {
  const [text, setText] = useState('')
  const [waiting, setWaiting] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const ta = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' })
  }, [p.chat.length, waiting])

  async function submit(msg = text) {
    const m = msg.trim()
    if (!m || waiting) return
    setText('')
    setWaiting(true)
    try { await send(m) } catch { setText(m) } finally { setWaiting(false); ta.current?.focus() }
  }

  return (
    <aside className="chat" aria-label="notes for your editor">
      <div className="panel-head">
        <h3>notes for your editor</h3>
      </div>
      <div className="chat-list" ref={list}>
        {p.chat.length === 0 && !waiting && (
          <div className="chat-empty">
            <p>tell it what to change, like you would a human editor. it edits and re-renders.</p>
          </div>
        )}
        {p.chat.map((m, i) => (
          <div key={i} className={`msg msg-${m.role}`}>{m.text}</div>
        ))}
        {waiting && <div className="msg msg-assistant typing" aria-label="editor is typing"><i /><i /><i /></div>}
      </div>
      {p.chat.length < 4 && !waiting && (
        <div className="chips chat-suggest">
          {EXAMPLES.filter((e) => !p.chat.some((m) => m.text === e)).map((e) => <button key={e} className="chip" onClick={() => submit(e)}>{e}</button>)}
        </div>
      )}
      <form className="composer" onSubmit={(e) => { e.preventDefault(); submit() }}>
        <textarea ref={ta} value={text} rows={1} placeholder="music too loud at 0:12…" aria-label="message"
          onChange={(e) => { setText(e.target.value); e.target.style.height = 'auto'; e.target.style.height = `${Math.min(140, e.target.scrollHeight)}px` }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit() } }} />
        <button type="submit" className="send" aria-label="send" disabled={!text.trim() || waiting}><ArrowUp size={15} strokeWidth={2.25} /></button>
      </form>
    </aside>
  )
}
