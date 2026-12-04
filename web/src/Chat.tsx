import { useEffect, useRef, useState } from 'react'
import { CornerDownLeft } from 'lucide-react'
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

  const suggestions = EXAMPLES.filter((e) => !p.chat.some((m) => m.text === e))
  return (
    <section className="notes" aria-label="notes for your editor">
      <div className="panel-head">
        <span className="panel-title">notes for your editor</span>
        {p.chat.length > 0 && <span className="meta">{p.chat.filter((m) => m.role === 'user').length}</span>}
      </div>
      <div className="note-list" ref={list}>
        {p.chat.length === 0 && !waiting && <p className="note-empty">write what to change the way you would tell an editor. it edits the cut and renders a new version.</p>}
        {p.chat.map((m, i) => (
          <div key={i} className={`note note-${m.role}`}>
            <span className="note-who">{m.role === 'user' ? 'you' : 'editor'}</span>
            <p>{m.text}</p>
          </div>
        ))}
        {waiting && <div className="note note-assistant"><span className="note-who">editor</span><p className="note-wait">working on it</p></div>}
      </div>
      {p.chat.length < 4 && !waiting && suggestions.length > 0 && (
        <div className="suggest">
          {suggestions.slice(0, p.chat.length ? 2 : 3).map((e) => <button key={e} className="suggest-item" onClick={() => submit(e)}>{e}</button>)}
        </div>
      )}
      <form className="composer" onSubmit={(e) => { e.preventDefault(); submit() }}>
        <textarea ref={ta} value={text} rows={1} placeholder="music too loud at 0:12" aria-label="note"
          onChange={(e) => { setText(e.target.value); e.target.style.height = 'auto'; e.target.style.height = `${Math.min(120, e.target.scrollHeight)}px` }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit() } }} />
        <button type="submit" className="send" aria-label="send note" disabled={!text.trim() || waiting}><CornerDownLeft size={14} strokeWidth={1.75} /></button>
      </form>
    </section>
  )
}
