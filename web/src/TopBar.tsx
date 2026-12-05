import type { ReactNode } from 'react'
import { Home } from 'lucide-react'
import MenuBar from './MenuBar'

export type Page = 'import' | 'edit' | 'export'
const PAGES: Page[] = ['import', 'edit', 'export']

/** Premiere's header: home, the three pages as text tabs, the project in the middle, icon cluster on the right */
export default function TopBar({ page, go, canEdit, center, right, menu }: {
  page: Page; go: (p: Page) => void; canEdit: boolean; center: ReactNode; right?: ReactNode; menu?: boolean
}) {
  return (
    <header className="titlebar">
      <nav className="pages" aria-label="Pages">
        <a className="ib" href="#/" aria-label="Home" title="Home, all projects"><Home size={16} strokeWidth={1.5} /></a>
        {menu && <MenuBar />}
        {PAGES.map((x) => (
          <button key={x} className={page === x ? 'on' : ''} aria-current={page === x ? 'page' : undefined}
            disabled={x !== 'import' && !canEdit} onClick={() => go(x)}>{x[0].toUpperCase() + x.slice(1)}</button>
        ))}
      </nav>
      <div className="title">{center}</div>
      <div className="tb-right">{right}</div>
    </header>
  )
}
