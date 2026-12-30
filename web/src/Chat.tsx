import { useEffect, useRef, useState } from 'react'
import { ArrowUp, AtSign, ChevronDown, Sparkles, Wand2, X } from 'lucide-react'
import { api, type AutoStep, type Project, type Study } from './api'
import type { RunFn } from './Editor'
import { cap, fmtShort, seqName } from './edl'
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

/** one auto edit capability per button, each one undo step and a re-render (POST /auto) */
function AutoEdit({ p, run }: { p: Project; run: RunFn }) {
  const [open, setOpen] = useState(p.remix ? false : localStorage.getItem('cutroom.autoedit') !== '0')  // a remix is prompted, so the chat gets the room
  const busy = p.status === 'processing'  // a render in flight gets replaced by the new edit
  const go = (steps: AutoStep[]) => run(() => api.auto(p.id, steps))
  return (
    <div className="autoedit">
      <button className="autoedit-h" aria-expanded={open} onClick={() => { localStorage.setItem('cutroom.autoedit', open ? '0' : '1'); setOpen(!open) }}>
        <Wand2 size={13} strokeWidth={1.5} />Auto edit<ChevronDown size={13} strokeWidth={1.5} className="chev" />
      </button>
      {open && (
        <div className="autoedit-b">
          <span className="meta-s">Edit styles</span>
          <button className="chip" disabled={busy} title="Cut, captions, music, punch ins, headlines and sound effects" onClick={() => run(() => api.style(p.id, 'auto-reel'))}>auto-reel</button>
          <button className="chip" disabled={busy} title="1080x1920 60fps, sped up to under a minute, muted, day _ of solving caption" onClick={() => run(() => api.style(p.id, 'daily-lc'))}>daily-lc</button>
          <span className="meta-s">Steps</span>
          {AUTO.map(([k, label]) => <button key={k} className="chip" disabled={busy} onClick={() => go([k])}>{label}</button>)}
          {p.edit_type && <button className="chip" disabled={busy} onClick={() => go(['edit_type'])}>Apply {p.edit_type.type}</button>}
          <button className="pill primary sm" disabled={busy} onClick={() => go(['all'])}>Do everything</button>
        </div>
      )}
    </div>
  )
}

export default function Chat({ p, send, sendNotes, seek, run, setRefs }: {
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
        {(p.clips ? REMIX_CHIPS : CHIPS).map(([label, msg]) => <button key={label} className="chip" disabled={waiting || working} title={msg} onClick={() => submit(msg)}>{label}</button>)}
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
            <span key={s.id} className="ctx ref-pill" title={s.topic ?? s.url}>@{s.handle}
              <button type="button" aria-label={`Stop using @${s.handle}`} disabled={working} onClick={() => setRefs((p.refs ?? []).filter((x) => x !== s.id))}><X size={10} strokeWidth={2} /></button></span>
          ))}
          {refs.length < MAX_REFS && <button type="button" className="ctx ctx-add" onClick={openRefs} aria-label="Add a reference" title="Add a reference"><AtSign size={11} strokeWidth={1.75} />{!refs.length && 'Reference'}</button>}
          <button type="submit" className="send" aria-label="Send" disabled={!text.trim() || waiting || working}><ArrowUp size={13} strokeWidth={1.75} /></button>
        </div>
      </form>
    </div>
  )
}
