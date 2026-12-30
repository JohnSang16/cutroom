import { useEffect, useState } from 'react'
import { ArrowUp } from 'lucide-react'
import { MOCK, studyApi, toast, type StudyDoc, type StudySummary } from './api'
import { Side, ago } from './Library'
import { AccountRow } from './Refs'

const STEPS: [string, string][] = [['download', 'Downloading'], ['transcribe', 'Transcribing'], ['frames', 'Reading frames'], ['blueprint', 'Measuring the edit'], ['note', 'Writing note']]
const STATUS: Record<string, string> = { running: 'Studying', ready: 'Ready', partial: 'Partial', error: 'Stopped' }
const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

export default function Study() {
  const id = location.hash.match(/^#\/study\/([0-9a-f]+)/)?.[1] ?? null
  const [url, setUrl] = useState('')
  const [list, setList] = useState<StudySummary[]>([])
  const [doc, setDoc] = useState<StudyDoc | null>(null)
  const [busy, setBusy] = useState(false)

  const loadList = () => !MOCK && studyApi.list().then(setList, () => {})
  useEffect(() => { loadList() }, [])

  // poll the open study while it runs
  useEffect(() => {
    setDoc(null)
    if (!id || MOCK) return
    let t = 0
    const tick = () => studyApi.get(id).then((d) => {
      setDoc(d)
      if (d.status === 'running') t = window.setTimeout(tick, 1500)
      else loadList()
    }, (e) => toast(e.message))
    tick()
    return () => clearTimeout(t)
  }, [id])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const u = url.trim()
    if (!u || busy) return
    setBusy(true)
    try {
      const s = await studyApi.start(u)
      setUrl('')
      location.hash = `#/study/${s.id}`
      loadList()
    } catch (err) { toast((err as Error).message) }
    setBusy(false)
  }

  return (
    <div className="home">
      <Side on="study" onNew={() => (location.hash = '#/import')} onOpen={() => (location.hash = '#/')} />
      <main className="main">
        <div className="hello"><div><h1>Study a reel</h1><span className="hello-sub">Paste an Instagram, TikTok or YouTube Shorts link, video or photos. Get how it’s edited, a name to reference it by, and a note in your vault.</span></div></div>
        <form className="plan-form" onSubmit={submit}>
          <input className="plan-input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.instagram.com/reel/…" aria-label="Link" autoFocus={!id} />
          <button className="pill primary lg" disabled={!url.trim() || busy}>Study<ArrowUp size={13} strokeWidth={1.5} /></button>
        </form>
        <AccountRow />
        {MOCK && <p className="plan-note">Studying needs the server. It isn’t connected.</p>}
        {doc && <Result d={doc} />}
        {list.length > 0 && (
          <section className="st-past">
            <h3>Past studies</h3>
            {list.map((s) => (
              <a key={s.id} className={`st-row${s.id === id ? ' on' : ''}`} href={`#/study/${s.id}`}>
                <span className="st-row-t">{s.topic || s.title || s.url}</span>
                <span className="muted">{s.handle ? `@${s.handle}` : s.creator}</span>
                <span className="status"><i className={`dot dot-${s.status === 'running' ? 'processing' : s.status === 'ready' ? 'ready' : 'error'}`} />{STATUS[s.status] ?? s.status}</span>
                <span className="muted">{ago(s.created)}</span>
              </a>
            ))}
          </section>
        )}
      </main>
    </div>
  )
}

/** the @name used in prompts, click to change it */
function Handle({ d }: { d: StudyDoc }) {
  const [v, setV] = useState(d.handle ?? '')
  const save = () => { if (v && v !== d.handle) studyApi.rename(d.id, v).then((s) => { d.handle = s.handle; setV(s.handle ?? v) }, (e) => { toast(e.message); setV(d.handle ?? '') }); else setV(d.handle ?? '') }
  return (
    <label className="st-handle" title="Type this in any prompt">@<input value={v} size={Math.max(4, v.length)} spellCheck={false} aria-label="Reference name" onChange={(e) => setV(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
      onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} /></label>
  )
}

function Result({ d }: { d: StudyDoc }) {
  const r = d.result, bp = d.blueprint
  if (d.status === 'running') {
    const at = d.step === 'login' ? 0 : STEPS.findIndex(([k]) => k === d.step)
    return (
      <><ol className="st-steps">
        {STEPS.map(([k, l], i) => <li key={k} className={i < at ? 'done' : i === at ? 'active' : ''}><i />{l}</li>)}
      </ol>
      {d.step === 'login' && <p className="st-login" role="status">This post needs a login. Sign in to the window that just opened, it closes by itself and cutroom remembers you.</p>}</>
    )
  }
  const said = (r?.lessons ?? []).filter((x) => x.type === 'said')
  const seen = (r?.lessons ?? []).filter((x) => x.type !== 'said')
  return (
    <div className="st-out">
      <div className="st-meta">
        <a href={d.url} target="_blank" rel="noreferrer">{d.creator || 'Source'}</a>
        <span className="muted">{d.kind === 'carousel' ? 'Carousel' : d.duration ? mmss(d.duration) : ''}</span>
        {d.error && <span className="neg-text">{d.error}</span>}
        {d.handle && d.status !== 'error' && <><Handle key={d.id} d={d} /><a className="pill primary" href={`#/import/remix/${d.id}`}>Edit clips like this</a></>}
      </div>
      {!!d.slides?.length && <div className="st-slides">{d.slides.map((s, i) => <img key={s} src={s} alt={`Slide ${i + 1}`} loading="lazy" />)}</div>}
      {bp && (
        <section className="plan-sec">
          <h3>How it’s edited <span className="st-tag">{bp.format}</span></h3>
          <p>{bp.intent}</p>
          <ul className="st-rules">{bp.rules.map((x) => <li key={x}>{x}</li>)}</ul>
          <details className="st-shots">
            <summary>{bp.shots.length} {d.kind === 'carousel' ? 'slides' : 'shots'}</summary>
            <ol className="st-beats">
              {bp.shots.map((x) => <li key={x.i}><span className="tc">{d.kind === 'carousel' ? x.i : `${(x.e - x.s).toFixed(1)}s`}</span><span className="st-kind">{x.role}</span><span>{x.what}{x.text && <span className="muted"> “{x.text}”</span>}</span></li>)}
            </ol>
          </details>
        </section>
      )}
      {r?.hook && (
        <section className="plan-sec st-hook">
          <h3>Hook <span className="st-tag">{r.hook.pattern}</span></h3>
          <p className="st-quote">“{r.hook.words}”</p>
          <p className="muted">{r.hook.why}</p>
        </section>
      )}
      {!!r?.structure?.length && (
        <section className="plan-sec">
          <h3>Beats</h3>
          <ol className="st-beats">
            {r.structure.map((b, i) => <li key={i}><span className="tc">{b.at}</span><span className={`st-kind k-${b.kind}`}>{b.kind}</span><span>{b.text}</span></li>)}
          </ol>
        </section>
      )}
      {!!r?.lessons?.length && (
        <section className="plan-sec">
          <h3>Lessons</h3>
          <ul className="st-lessons">
            {said.map((x, i) => <li key={`s${i}`}><span className="tc">{x.at}</span><span className="st-quote">“{x.text.replace(/^"|"$/g, '')}”</span></li>)}
            {seen.map((x, i) => <li key={`o${i}`}><span className="tc">{x.at}</span><span><span className="st-tag">observed</span> {x.text}</span></li>)}
          </ul>
        </section>
      )}
      {!!r?.takeaways_for_john?.length && (
        <section className="plan-sec">
          <h3>Takeaways for you</h3>
          <ol>{r.takeaways_for_john.slice(0, 3).map((t, i) => <li key={i}>{t}</li>)}</ol>
        </section>
      )}
      {d.transcript.length > 0 && (
        <details className="plan-sec st-tr">
          <summary>Transcript</summary>
          {d.transcript.map((x, i) => <p key={i}><span className="tc">{mmss(x.s)}</span>{x.text}</p>)}
        </details>
      )}
      {d.note_path && <p className="st-saved">Saved to vault: <span className="tc">{d.note_path.replace(/^.*\/vault\//, 'vault/')}</span></p>}
    </div>
  )
}
