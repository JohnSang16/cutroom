import { useEffect, useState } from 'react'
import Library from './Library'
import Editor from './Editor'
import Plan from './Plan'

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

  const id = hash.match(/^#\/p\/([\w-]+)/)?.[1]
  return (
    <>
      {id ? <Editor key={id} id={id} /> : hash.startsWith('#/plan') ? <Plan /> : <Library />}
      {msg && <div className="toast" role="status">{msg}</div>}
    </>
  )
}
