import { useState } from 'react'
import { ArrowUp } from 'lucide-react'
import { MOCK, setSavedPlan } from './api'
import { Side, useUpload } from './Library'

type Script = Record<string, unknown>
const SECTIONS: [string, string][] = [['hook_options', 'Hooks'], ['outline', 'Outline'], ['rehooks', 'Rehooks'], ['cta', 'Call to action']]

// ponytail: POST /api/script is still being added on the backend, so anything but a 2xx reads as "not available yet"
export default function Plan() {
  const [topic, setTopic] = useState('')
  const [state, setState] = useState<'idle' | 'busy' | 'off' | 'error'>('idle')
  const [out, setOut] = useState<Script | null>(null)
  const { el } = useUpload()

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const t = topic.trim()
    if (!t || state === 'busy') return
    setState('busy')
    if (MOCK) { setOut(null); setState('off'); return }
    try {
      const r = await fetch('/api/script', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ topic: t }) })
      if (!r.ok || !(r.headers.get('content-type') || '').includes('json')) { setState(r.status >= 500 ? 'error' : 'off'); return }
      const doc = await r.json()
      setOut(doc)
      if (doc.slug) setSavedPlan({ slug: doc.slug, topic: doc.topic || t })  // the next upload is linked to this plan
      setState('idle')
    } catch { setState('off') }
  }

  return (
    <div className="home">
      <Side on="plan" onNew={() => (location.hash = '#/import')} onOpen={() => (location.hash = '#/')} />
      {el}
      <main className="main">
        <div className="hello"><div><h1>Plan a video</h1><span className="hello-sub">Give it a topic. Get hooks, an outline, rehooks and a call to action.</span></div></div>
        <form className="plan-form" onSubmit={submit}>
          <input className="plan-input" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="What’s the video about?" aria-label="Topic" autoFocus />
          <button className="pill primary lg" disabled={!topic.trim() || state === 'busy'}>{state === 'busy' ? 'Thinking' : 'Plan it'}<ArrowUp size={13} strokeWidth={1.5} /></button>
        </form>
        {state === 'off' && <p className="plan-note">Not available yet. The script coach is still being added to the server.</p>}
        {state === 'error' && <p className="plan-note">The script coach hit an error. Try again in a moment.</p>}
        {out && (
          <div className="plan-out">
            {SECTIONS.filter(([k]) => out[k] != null).map(([k, label]) => {
              const v = out[k]
              return (
                <section key={k} className="plan-sec">
                  <h3>{label}</h3>
                  {Array.isArray(v) ? <ol>{v.map((x, i) => <li key={i}>{typeof x === 'string' ? x : JSON.stringify(x)}</li>)}</ol> : <p>{String(v)}</p>}
                </section>
              )
            })}
          </div>
        )}
      </main>
    </div>
  )
}
