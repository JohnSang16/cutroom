import { useEffect, useState } from 'react'
import Library from './Library'
import Editor from './Editor'
import Plan from './Plan'
import Study from './Study'
import ImportPage from './ImportPage'
import TopBar from './TopBar'

export default function App() {
  const [hash, setHash] = useState(location.hash)
  const [msg, setMsg] = useState<string | null>(null)

  useEffect(() => {
    const onHash = () => setHash(location.hash)
    let t = 0
    const onToast = (e: Event) => {
      setMsg((e as CustomEvent<string>).detail)
      clearTimeout(t)
      t = window.setTimeout(() => setMsg(null), 3200)
    }
    addEventListener('hashchange', onHash)
    addEventListener('toast', onToast)
    return () => { removeEventListener('hashchange', onHash); removeEventListener('toast', onToast) }
  }, [])

  const [, id, page] = hash.match(/^#\/p\/([\w-]+)(?:\/(import|export))?/) ?? []
  return (
    <>
      {id ? <Editor key={id} id={id} page={(page as 'import' | 'export') ?? 'edit'} />
        : hash.startsWith('#/import') ? <div className="editor"><TopBar page="import" go={() => {}} canEdit={false} center={<b className="name-field">New project</b>} /><ImportPage key={hash} remix={hash.startsWith('#/import/remix')} refId={hash.split('/')[3]} onCancel={() => (location.hash = '#/')} /></div>
        : hash.startsWith('#/plan') ? <Plan /> : hash.startsWith('#/study') ? <Study /> : <Library />}
      {msg && <div className="toast" role="status">{msg}</div>}
    </>
  )
}
