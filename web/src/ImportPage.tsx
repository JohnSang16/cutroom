import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, Cloud, Download, FileAudio, FileText, Film, Folder, FolderOpen, Home, Image, Info, LayoutGrid, List, Monitor, Search, Star } from 'lucide-react'
import RefPicker from './Refs'
import { api, thumbUrl, toast, type CleanVoice, type Project, type FsEntry, type FsList, type ImportSettings, type Place } from './api'
import { cap, fmtBytes, fmtShort } from './edl'
import { Seg, Switch } from './tools/CaptionsPanel'

const ic = { size: 15, strokeWidth: 1.5 }
const PLACE_ICON: Record<string, typeof Home> = { Home, Desktop: Monitor, Documents: FileText, Downloads: Download, Movies: Film, Pictures: Image }
const MOODS = ['auto', 'chill', 'hype', 'upbeat', 'cinematic', 'inspiring', 'educational', 'storytelling', 'funny', 'emotional']
const LANGS = ['English', 'Spanish', 'French', 'German', 'Portuguese', 'Hindi', 'Korean', 'Japanese', 'Chinese']
type Fav = { name: string; path: string }
const load = <T,>(k: string, d: T): T => { try { return JSON.parse(localStorage.getItem(k) ?? '') ?? d } catch { return d } }
const stem = (path: string) => path.split('/').pop()!.replace(/\.[^.]+$/, '')

/** Premiere's Import page: places, a media grid of the folder, import settings, Cancel / Import */
/** remix: open on "one reel from these clips", refId: with that reference picked. into: the open project, clips can join it */
export default function ImportPage({ onCancel, remix = false, refId, into, onAdded }: {
  onCancel: () => void; remix?: boolean; refId?: string; into?: Project; onAdded?: (p: Project) => void
}) {
  const [places, setPlaces] = useState<Place[]>([])
  const [favs, setFavs] = useState<Fav[]>(() => load('cutroom.importFavs', []))
  const [path, setPath] = useState<string>(() => new URLSearchParams(location.search).get('dir') ?? localStorage.getItem('cutroom.importDir') ?? '')
  const [list, setList] = useState<FsList | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const pending = useRef('')
  const [picked, setPicked] = useState<string[]>([])
  const [anchor, setAnchor] = useState<number | null>(null)
  const [view, setView] = useState<'grid' | 'list'>(() => (localStorage.getItem('cutroom.importView') === 'list' ? 'list' : 'grid'))
  const [size, setSize] = useState(() => +(localStorage.getItem('cutroom.importSize') ?? 190))
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState('')
  const [seqName, setSeqName] = useState('Sequence 01')
  const [refs, setRefs] = useState<string[]>(refId ? [refId] : [])
  const [ask, setAsk] = useState('')
  const [saved, setSet] = useState<ImportSettings>(() => load('cutroom.importSettings', { cut: true, hooks: true, captions: true, clean_voice: 'off', mood: 'auto', language: 'English' }))

  // the hash (a Remix link) or an open remix wins over the remembered mode, without overwriting it
  const [forced, setForced] = useState<ImportSettings['mode'] | null>(remix || into?.clips ? 'remix' : null)
  const mode = forced ?? saved.mode ?? 'raw', set = { ...saved, mode }, one = mode === 'remix', adding = one && !!into?.clips

  useEffect(() => { api.places().then(setPlaces, () => setPlaces([])) }, [])
  const home = places.find((x) => x.name === 'Home')?.path ?? places.find((x) => x.group === 'local')?.path.replace(/\/[^/]+$/, '') ?? ''
  useEffect(() => {
    setFailed(null)
    api.ls(path).then((r) => {
      setList(r)
      if (!path) setPath(r.path)
    }, (e) => { setFailed((e as Error).message); setList(null) })
    setPicked(pending.current ? [pending.current] : []); pending.current = ''; setAnchor(null)
    if (path) localStorage.setItem('cutroom.importDir', path)
  }, [path])
  useEffect(() => { localStorage.setItem('cutroom.importSettings', JSON.stringify(saved)) }, [saved])
  useEffect(() => { localStorage.setItem('cutroom.importFavs', JSON.stringify(favs)) }, [favs])

  const shown = useMemo(() => (list?.entries ?? [])
    .filter((e) => one || e.kind !== 'image')  // photos only make sense as clips of a reel
    .filter((e) => !one || e.kind !== 'audio')
    .filter((e) => {  // every word must match the name or the type, so "video", "mov" or "videos 10-05" all work
      const hay = `${e.name} ${e.kind} ${e.kind}s`.toLowerCase()
      return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w))
    })
    .sort((a, b) => Number(b.kind === 'dir') - Number(a.kind === 'dir') || a.name.localeCompare(b.name)), [list, q, one])
  const files = shown.filter((e) => e.kind !== 'dir')
  const fav = favs.some((f) => f.path === path)
  useEffect(() => { setName(picked.length ? stem(picked[0]).toLowerCase() : '') }, [picked])

  const click = (e: React.MouseEvent, x: FsEntry) => {
    if (x.kind === 'dir') return
    const i = files.indexOf(x)
    if (e.shiftKey && anchor != null) {
      const [a, b] = [Math.min(anchor, i), Math.max(anchor, i)]
      setPicked(files.slice(a, b + 1).map((f) => f.path))
    } else if (e.metaKey || e.ctrlKey || one) {  // building one reel: every click adds a clip
      setPicked((ps) => (ps.includes(x.path) ? ps.filter((p) => p !== x.path) : [...ps, x.path]))
      setAnchor(i)
    } else { setPicked([x.path]); setAnchor(i) }
  }
  async function start(paths = picked) {
    if (!paths.length || busy) return
    setBusy(true)
    try {
      if (adding) return onAdded?.(await api.addClips(into!.id, paths, ask.trim()))
      if (one) {
        location.hash = `#/p/${(await api.remix({ paths, refs, prompt: ask.trim(), name: name.trim() })).id}?tab=assistant`
        return
      }
      let last = ''
      for (const p of paths) last = (await api.importFile(p, paths.length > 1 ? stem(p).toLowerCase() : name.trim() || stem(p).toLowerCase(), set)).id
      location.hash = `#/p/${last}`
    } catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }

  // breadcrumb from the home dir down
  const crumbs: Fav[] = []
  if (list) {
    const base = home && list.path.startsWith(home) ? home : ''
    const parts = list.path.slice(base.length).split('/').filter(Boolean)
    if (base) crumbs.push({ name: base.split('/').pop()!, path: base })
    parts.forEach((n, i) => crumbs.push({ name: n, path: `${base}/${parts.slice(0, i + 1).join('/')}` }))
  }

  // a file dropped from Finder: the desktop shell hands over its real path, so jump to that folder and select it.
  // In a plain browser there is no path, so the clip is uploaded instead (same as the library's drop box).
  async function drop(e: React.DragEvent) {
    e.preventDefault()
    const f = e.dataTransfer.files[0] as (File & { pywebviewFullPath?: string }) | undefined
    if (!f) return
    if (f.pywebviewFullPath) {
      const dir = f.pywebviewFullPath.replace(/\/[^/]+$/, '')
      if (dir === path) setPicked([f.pywebviewFullPath])
      else { pending.current = f.pywebviewFullPath; setPath(dir) }  // changing folder clears the pick, so it is applied after
    } else if (/\.(mov|mp4|m4v|webm|mkv)$/i.test(f.name)) {
      try { location.hash = `#/p/${(await api.upload(f, () => {})).id}` } catch (err) { toast((err as Error).message) }
    } else toast('That isn’t a video file')
  }
  return (
    <div className="page imp" onDragOver={(e) => e.preventDefault()} onDrop={drop}>
      <aside className="panel imp-side" aria-label="Places">
        <PlaceGroup name="Favorites">
          {favs.length ? favs.map((f) => <PlaceBtn key={f.path} icon={<Star {...ic} />} name={f.name} on={path === f.path} onClick={() => setPath(f.path)} />)
            : <span className="meta-s imp-hint">Star a folder to pin it here</span>}
        </PlaceGroup>
        <PlaceGroup name="Local">
          {places.filter((x) => x.group === 'local').map((x) => {
            const I = PLACE_ICON[x.name] ?? Folder
            return <PlaceBtn key={x.path} icon={<I {...ic} />} name={x.name} on={path === x.path} onClick={() => setPath(x.path)} />
          })}
        </PlaceGroup>
        {places.some((x) => x.group === 'cloud') && (
          <PlaceGroup name="Cloud">
            {places.filter((x) => x.group === 'cloud').map((x) => <PlaceBtn key={x.path} icon={<Cloud {...ic} />} name={x.name} on={path === x.path} onClick={() => setPath(x.path)} />)}
          </PlaceGroup>
        )}
      </aside>

      <section className="panel imp-main" aria-label="Media">
        <div className="imp-tools">
          <nav className="crumbs" aria-label="Folder">
            <FolderOpen {...ic} className="muted" />
            {crumbs.map((c, i) => (
              <span key={c.path} className="crumb">
                {i > 0 && <ChevronRight size={13} strokeWidth={1.5} className="muted" />}
                <button className={i === crumbs.length - 1 ? 'on' : ''} onClick={() => setPath(c.path)}>{c.name}</button>
              </span>
            ))}
            {list && <button className={`ib ${fav ? 'lit' : ''}`} aria-pressed={fav} aria-label={fav ? 'Remove from favorites' : 'Add to favorites'} title="Favorite"
              onClick={() => setFavs((fs) => (fav ? fs.filter((f) => f.path !== path) : [...fs, { name: crumbs.at(-1)?.name ?? path, path }]))}>
              <Star size={15} strokeWidth={1.5} fill={fav ? 'currentColor' : 'none'} /></button>}
          </nav>
          <span className="sp" />
          {view === 'grid' && <input type="range" className="slider imp-size" min={140} max={320} step={10} value={size} aria-label="Thumbnail size"
            style={{ ['--p' as string]: `${((size - 140) / 180) * 100}%` }} onChange={(e) => { setSize(+e.target.value); localStorage.setItem('cutroom.importSize', e.target.value) }} />}
          <div className="segc" role="radiogroup" aria-label="View">
            {(['grid', 'list'] as const).map((v) => (
              <button key={v} role="radio" aria-checked={view === v} aria-label={`${cap(v)} view`} className={view === v ? 'is-on' : ''}
                onClick={() => { setView(v); localStorage.setItem('cutroom.importView', v) }}>{v === 'grid' ? <LayoutGrid size={14} strokeWidth={1.5} /> : <List size={14} strokeWidth={1.5} />}</button>
            ))}
          </div>
          <div className="search imp-search"><Search size={14} strokeWidth={1.5} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search this folder" aria-label="Search" /></div>
        </div>

        <div className="imp-body" onClick={(e) => e.target === e.currentTarget && setPicked([])}>
          {failed && <div className="empty">{failed}</div>}
          {!list && !failed && <div className="imp-grid" style={{ ['--tile' as string]: `${size}px` }}>{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="tile skeleton" />)}</div>}
          {list && !shown.length && <div className="empty">{q ? <>Nothing matches "{q}" <button className="pill ghost" onClick={() => setQ('')}>Clear search</button></> : 'No videos in this folder'}</div>}
          {list && view === 'grid' && (
            <div className="imp-grid" style={{ ['--tile' as string]: `${size}px` }} onClick={(e) => e.target === e.currentTarget && setPicked([])}>
              {shown.map((x) => (
                <button key={x.path} className={`tile ${picked.includes(x.path) ? 'is-on' : ''}`} aria-pressed={picked.includes(x.path)}
                  onClick={(e) => click(e, x)} onDoubleClick={() => (x.kind === 'dir' ? setPath(x.path) : !one && start([x.path]))}>
                  <span className="tile-th">
                    {x.kind === 'dir' ? <Folder size={34} strokeWidth={1.25} /> : x.kind === 'audio' ? <FileAudio size={30} strokeWidth={1.25} /> : <img src={thumbUrl(x.path)} alt="" loading="lazy" />}
                  </span>
                  {one && picked.includes(x.path) && <span className="tile-k">{picked.indexOf(x.path) + 1}</span>}
                  <span className="tile-n">{x.kind === 'dir' ? x.name : stem(x.name)}</span>
                  <span className="tile-m">{x.kind === 'dir' ? 'Folder' : `${ext(x)}${x.duration ? `, ${fmtShort(x.duration)}` : ''}`}</span>
                </button>
              ))}
            </div>
          )}
          {list && view === 'list' && shown.length > 0 && (
            <table className="recent imp-list">
              <thead><tr><th>Name</th><th>Kind</th><th className="num">Length</th><th className="num">Size</th><th>Modified</th></tr></thead>
              <tbody>
                {shown.map((x) => (
                  <tr key={x.path} className={picked.includes(x.path) ? 'is-on' : ''} onClick={(e) => click(e, x)} onDoubleClick={() => (x.kind === 'dir' ? setPath(x.path) : !one && start([x.path]))}>
                    <td><span className="name-cell">{x.kind === 'dir' ? <Folder {...ic} /> : <span className="mini"><img src={thumbUrl(x.path)} alt="" /></span>}<span className="nm">{x.name}</span></span></td>
                    <td className="t2">{x.kind === 'dir' ? 'Folder' : ext(x)}</td>
                    <td className="num tc">{x.duration ? fmtShort(x.duration) : ''}</td>
                    <td className="num t2">{x.size ? fmtBytes(x.size) : ''}</td>
                    <td className="t2">{x.mtime ? new Date(x.mtime * 1000).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      <aside className="panel imp-set" aria-label="Import settings">
        <div className="ptabs"><button className="on">Import settings</button></div>
        <div className="props">
          {!adding && <Section name="New project">
            <span className="label">Name</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={picked.length > 1 && !one ? 'One project per clip' : 'Pick a clip'} disabled={picked.length > 1 && !one} aria-label="Project name" />
            <span className="label">Sequence</span>
            <input className="input" value={seqName} onChange={(e) => setSeqName(e.target.value)} aria-label="Sequence name" disabled title="Every new project starts with Sequence 01" />
          </Section>}
          {!one && <Section name="Automatic transcription">
            <span className="label">Language</span>
            <select className="input" value={set.language} onChange={(e) => setSet({ ...set, language: e.target.value })} aria-label="Language">
              <option value="auto">Detect automatically</option>
              {LANGS.map((l) => <option key={l}>{l}</option>)}
            </select>
          </Section>}
          <Section name="Edit">
            <Seg value={mode} options={['raw', 'auto', 'remix'] as ('raw' | 'auto' | 'remix')[]} format={(v) => (v === 'raw' ? 'Raw' : v === 'auto' ? 'Auto edit' : 'Remix')} label="Import mode" onChange={(m) => { setForced(null); setPicked([]); setSet({ ...saved, mode: m }) }} />
            <span className="meta-s">{adding ? 'The clips join this reel’s footage, then your prompt runs.' : one ? 'One reel from every clip and photo you pick, edited like the reference.' : mode === 'raw' ? 'Transcribe only, the plain take at 100%. Run auto edit steps from the Assistant.' : 'Cut, captions, music, punch ins, headlines and sound effects right away.'}</span>
          </Section>
          {one && !adding && <Section name="Reference"><RefPicker picked={refs} onChange={setRefs} /></Section>}
          {one && <Section name="Prompt">
            <textarea className="input area" rows={5} value={ask} onChange={(e) => setAsk(e.target.value)} aria-label="Prompt"
              placeholder={adding ? 'Work the best of these into the edit' : 'What it’s about and how long. Like “20 seconds, day in my life, open on the desk shot”'} />
          </Section>}
          {set.mode === 'auto' && <Section name="Auto edit">
            <Toggle name="Cut retakes and fillers" on={set.cut} onChange={(cut) => setSet({ ...set, cut })} />
            <Toggle name="Hook variants" on={set.hooks} onChange={(hooks) => setSet({ ...set, hooks })} />
            <Toggle name="Captions" on={set.captions} onChange={(captions) => setSet({ ...set, captions })} />
            <span className="label">Clean voice</span>
            <Seg value={set.clean_voice} options={['off', 'light', 'normal', 'strong'] as CleanVoice[]} format={cap} label="Clean voice" onChange={(clean_voice) => setSet({ ...set, clean_voice })} />
            <span className="label">Music mood</span>
            <select className="input" value={set.mood} onChange={(e) => setSet({ ...set, mood: e.target.value })} aria-label="Music mood">
              {MOODS.map((m) => <option key={m} value={m}>{m === 'auto' ? 'Pick for me' : cap(m)}</option>)}
            </select>
          </Section>}
        </div>
      </aside>

      <footer className="imp-bar">
        {picked.length ? <span className="imp-count">{picked.length} {picked.length === 1 ? 'clip' : 'clips'} selected{one ? `, ${adding ? 'added to this reel' : 'one reel'}` : picked.length > 1 ? ', one project each' : ''}</span>
          : <span className="imp-tip"><Info size={14} strokeWidth={1.5} />{one ? 'Pick every clip for this reel' : 'Select media to import'}</span>}
        <div className="imp-acts">
          <button className="pill outline" onClick={onCancel}>Cancel</button>
          <button className="pill primary" disabled={!picked.length || busy} onClick={() => start()}>{one ? (busy ? 'Starting' : adding ? 'Add clips' : 'Build reel') : busy ? 'Importing' : 'Import'}</button>
        </div>
      </footer>
    </div>
  )
}

const ext = (x: FsEntry) => (x.name.split('.').pop() ?? '').toUpperCase()

function PlaceGroup({ name, children }: { name: string; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  return (
    <div className="pl-g">
      <button className="pl-h" aria-expanded={open} onClick={() => setOpen(!open)}><ChevronDown size={13} strokeWidth={1.5} className="chev" />{name}</button>
      {open && children}
    </div>
  )
}
const PlaceBtn = ({ icon, name, on, onClick }: { icon: ReactNode; name: string; on: boolean; onClick: () => void }) =>
  <button className={`pl ${on ? 'on' : ''}`} onClick={onClick}>{icon}<span>{name}</span></button>

function Section({ name, children }: { name: string; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  return (
    <div className="pgrp">
      <div className="pgrp-h"><button aria-expanded={open} onClick={() => setOpen(!open)}><ChevronDown size={13} strokeWidth={1.5} className="chev" />{name}</button></div>
      {open && <div className="pgrp-b">{children}</div>}
    </div>
  )
}
const Toggle = ({ name, on, onChange }: { name: string; on: boolean; onChange: (v: boolean) => void }) =>
  <label className="row-toggle"><span className="label-inline">{name}</span><Switch on={on} onChange={onChange} label={name} /></label>
