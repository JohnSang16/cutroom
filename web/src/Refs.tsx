import { useCallback, useEffect, useState } from 'react'
import { Check, Link2 } from 'lucide-react'
import { api, MOCK, toast, type Accounts, type Study } from './api'
import { cap } from './edl'

export const MAX_REFS = 3
export const isLink = (s: string) => /^https?:\/\/\S+$/.test(s.trim())
const STEP: Record<string, string> = { download: 'Downloading', login: 'Log in, a window is open', transcribe: 'Transcribing', frames: 'Reading frames', blueprint: 'Measuring the edit', note: 'Writing note' }
export const stepName = (s: Pick<Study, 'step'>) => STEP[s.step ?? ''] ?? 'Studying'

/** every studied reel, polled only while one is still running */
export function useStudies() {
  const [list, setList] = useState<Study[] | null>(null)
  const load = useCallback(() => api.studies().then(setList, (e) => { toast((e as Error).message); setList((l) => l ?? []) }), [])
  const running = !!list?.some((s) => s.status === 'running')
  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (!running) return
    const t = setInterval(load, 1500)
    return () => clearInterval(t)
  }, [running, load])
  return { list, load }
}

/** paste a link or pick studied reels. picked: study ids, the first one leads */
export default function RefPicker({ picked, onChange }: { picked: string[]; onChange: (ids: string[]) => void }) {
  const { list, load } = useStudies()
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const toggle = (id: string) => onChange(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id].slice(-MAX_REFS))
  const add = async (link: string) => {
    if (!isLink(link) || busy) return
    setBusy(true)
    try {
      const { id } = await api.study(link.trim())
      setUrl('')
      if (!picked.includes(id)) toggle(id)
      await load()
    } catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <>
      <form className="inline-form" onSubmit={(e) => { e.preventDefault(); add(url) }}>
        <div className="input-icon"><Link2 size={14} strokeWidth={1.5} />
          <input className="input" placeholder="Instagram or TikTok link" value={url} aria-label="Reference link" onChange={(e) => setUrl(e.target.value)}
            onPaste={(e) => { const t = e.clipboardData.getData('text'); if (!url && isLink(t)) { e.preventDefault(); setUrl(t.trim()); add(t) } }} />
        </div>
        <button className="pill outline" disabled={!isLink(url) || busy}>{busy ? 'Adding' : 'Add'}</button>
      </form>
      <div className="refs" role="group" aria-label="References">
        {!list && [0, 1].map((i) => <div key={i} className="ref skeleton" />)}
        {list?.filter((s) => s.status !== 'error' || picked.includes(s.id)).map((s) => {
          const on = picked.includes(s.id), bad = s.status === 'error'
          return (
            <button key={s.id} type="button" className={`ref ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={() => toggle(s.id)} title={bad ? s.error ?? '' : s.topic || s.url}>
              <span className="ref-th">{s.thumb && <img src={s.thumb} alt="" loading="lazy" />}</span>
              <span className="ref-b">
                <b>{s.handle ? `@${s.handle}` : 'New reference'}</b>
                <span className={bad ? 'neg-text' : s.step === 'login' ? 'ref-login' : ''}>{bad ? s.error || 'Couldn’t load it' : s.status === 'running' ? stepName(s) : s.topic || cap(s.format ?? s.title ?? '')}</span>
              </span>
              <span className="ref-ck">{on && <Check size={13} strokeWidth={2} />}</span>
            </button>
          )
        })}
        {list?.length === 0 && <span className="meta-s">Paste a reel or photo post you want yours to look like.</span>}
      </div>
    </>
  )
}

/** the saved Instagram and TikTok logins (server/browser.py), used only for photo and private posts */
export function AccountRow() {
  const [acc, setAcc] = useState<Accounts | null>(null)
  const open = !!acc && Object.values(acc).some((a) => a.state === 'open')
  const load = () => api.accounts().then(setAcc, () => {})
  useEffect(() => { if (!MOCK) load() }, [])
  useEffect(() => {
    if (!open) return
    const t = setInterval(load, 1500)
    return () => clearInterval(t)
  }, [open])
  if (!acc) return null
  return (
    <div className="accts">
      {Object.entries(acc).map(([k, a]) => (
        <span key={k} className="acct">
          <i className={`dot ${a.since ? 'dot-ready' : 'dot-off'}`} />{k === 'tiktok' ? 'TikTok' : 'Instagram'}
          {a.since ? <span className="muted">connected</span>
            : <button className="acct-b" disabled={a.state === 'open'} onClick={() => api.connect(k).then(setAcc, (e) => toast((e as Error).message))}>{a.state === 'open' ? 'Log in, a window is open' : 'Connect'}</button>}
          {a.state && a.state !== 'open' && <span className="neg-text">{a.state}</span>}
        </span>
      ))}
      <span className="muted">Only needed for private posts, or when a site asks. The login stays on this Mac.</span>
    </div>
  )
}
