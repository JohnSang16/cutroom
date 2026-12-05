import { useEffect, useMemo, useState } from 'react'
import { AudioLines, Copy, Download, FolderOpen, Trash2, X } from 'lucide-react'
import { api, captionsUrl, coverUrl, toast, type ExportPreset, type ExportRecord, type Fit, type Quality } from '../api'
import { fmt, seqName } from '../edl'
import type { PanelProps } from '../Editor'
import { Seg } from './CaptionsPanel'

const size = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`)

/** a frame in the preset's aspect ratio, 18px on the long side */
function Aspect({ w, h }: { w: number | null; h: number | null }) {
  if (!w || !h) return <span className="ar"><AudioLines size={14} strokeWidth={1.5} /></span>
  const k = 18 / Math.max(w, h)
  return <span className="ar"><i style={{ width: w * k, height: h * k }} /></span>
}

export default function ExportPanel({ p, run, segs }: PanelProps) {
  const [presets, setPresets] = useState<ExportPreset[] | null>(null)
  const [picked, setPicked] = useState<string[]>(['reels'])
  const [fit, setFit] = useState<Fit>('blur')
  const [quality, setQuality] = useState<Quality>('balanced')
  const [fps, setFps] = useState(30)
  useEffect(() => { api.presets().then(setPresets, (e) => { toast(e.message); setPresets([]) }) }, [])
  const files = useMemo(() => ({ srt: captionsUrl(p, 'srt'), vtt: captionsUrl(p, 'vtt') }), [p.id, p.words, p.captions.max_words])

  const r = p.render
  const length = segs.length ? segs[segs.length - 1].oe : 0
  const transcript = p.words.filter((w) => w.kept).map((w) => w.w).join(' ')
  const caption = p.hook || p.cover.title
  const copy = (text: string, what: string) => navigator.clipboard.writeText(text).then(() => toast(`${what} copied`), () => toast('Couldn’t copy'))
  const chosen = (presets ?? []).filter((x) => picked.includes(x.key))
  const canFit = chosen.some((x) => x.fit)
  const toggle = (k: string) => setPicked((ps) => (ps.includes(k) ? ps.filter((x) => x !== k) : [...ps, k]))
  const start = () => run(() => api.exportAdd(p.id, { presets: chosen.map((x) => x.key), quality, fps, ...(canFit ? { fit } : {}) }))

  if (!r?.url) return <div className="empty">Nothing to export yet. The first render is on its way.</div>
  if (p.variants?.length && !p.approved_variant) return <div className="empty">Approve a hook first. Compare the versions above the monitor.</div>
  return (
    <>
      {!!p.exports?.length && (
        <div className="sec">
          <span className="label">Exports</span>
          <div className="jobs">{p.exports.map((e) => <Job key={e.id} e={e} {...{ p, run }} />)}</div>
        </div>
      )}
      <div className="sec">
        <div className="sec-h"><span className="label">Formats</span><span className="meta-s">{picked.length} selected</span></div>
        <div className="preset-grid">
          {presets === null && Array.from({ length: 6 }, (_, i) => <div key={i} className="preset skeleton" />)}
          {presets?.map((x) => (
            <button key={x.key} className={`preset ${picked.includes(x.key) ? 'is-on' : ''}`} aria-pressed={picked.includes(x.key)} onClick={() => toggle(x.key)}
              title={`${x.w ? `${x.w} x ${x.h}` : 'Audio'}, ${x.codec}, .${x.ext}`}>
              <Aspect w={x.w} h={x.h} />
              <span className="preset-t">
                <span className="preset-name">{x.label}</span>
                <span className="preset-meta">{x.aspect ?? x.ext}, {size((x.est_mbps * 1e6) / 8 * length)}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="sec opts">
        {canFit && <div className="opt"><span className="label">Fit</span><Seg value={fit} options={['blur', 'crop', 'face'] as Fit[]} format={(v) => ({ blur: 'Blur fill', crop: 'Crop', face: 'Face' })[v]} label="Fit" onChange={setFit} /></div>}
        <div className="opt"><span className="label">Quality</span><Seg value={quality} options={['high', 'balanced', 'small'] as Quality[]} format={(v) => v[0].toUpperCase() + v.slice(1)} label="Quality" onChange={setQuality} /></div>
        <div className="opt"><span className="label">Frame rate</span><Seg value={fps} options={[24, 25, 30]} format={String} label="Frame rate" onChange={setFps} /></div>
      </div>
      <div className="sec">
        <button className="pill primary block lg" disabled={!chosen.length || p.status === 'processing'} onClick={start}>
          <Download size={15} strokeWidth={1.75} />{chosen.length ? `Export ${chosen.length}` : 'Pick a format'}
        </button>
        <span className="meta-s">From v{r.version}, {seqName(p)}, {fmt(length)}</span>
      </div>
      <div className="sec">
        <span className="label">Files</span>
        <div className="btn-row">
          <a className="pill outline sm" href={files.srt} download={`${p.name}.srt`}>Captions SRT</a>
          <a className="pill outline sm" href={files.vtt} download={`${p.name}.vtt`}>VTT</a>
          <a className="pill outline sm" href={coverUrl(p)} download={`${p.name}-cover.jpg`}>Cover JPG</a>
          <a className="pill outline sm" href={r.url} download={`${p.name}.mp4`}>Master MP4</a>
        </div>
      </div>
      {p.music.reference && (
        <div className="sec"><p className="ig-note">Exported without music. Add “{p.music.reference.ig_search || p.music.reference.title}” in Instagram when you post.</p></div>
      )}
      <div className="sec">
        <div className="label">Post caption</div>
        <div className="copy-box">{caption}</div>
        <div className="btn-row">
          <button className="pill outline" onClick={() => copy(caption, 'Caption')}><Copy size={14} strokeWidth={1.5} /> Copy caption</button>
          <button className="pill ghost" onClick={() => copy(transcript, 'Transcript')}>Copy transcript</button>
        </div>
      </div>
    </>
  )
}

function Job({ e, p, run }: { e: ExportRecord } & Pick<PanelProps, 'p' | 'run'>) {
  const live = e.status === 'queued' || e.status === 'running'
  const seq = e.settings.sequence
  const stale = e.status === 'done' && e.version < (p.render?.version ?? 0) && (!seq || seq.id === p.active_sequence)
  const remove = () => run(() => api.exportRemove(p.id, e.id))
  const meta = e.status === 'error' ? e.error || 'Export failed' : e.status === 'cancelled' ? 'Cancelled'
    : `${size(e.size_bytes)}, v${e.version}${seq && (p.sequences?.length ?? 0) > 1 ? `, ${seq.name}` : ''}`
  return (
    <div className={`job job-${e.status}`}>
      <Aspect w={e.settings.w} h={e.settings.h} />
      <div className="job-main">
        <div className="job-top"><span className="row-title">{e.label}</span>{stale && <span className="ref-tag" title="Made from an older render">Stale</span>}</div>
        {live ? (
          <div className="job-prog">
            <i className="bar"><i style={{ transform: `scaleX(${e.progress})` }} /></i>
            <span className="tc">{e.status === 'queued' ? 'Queued' : `${Math.round(e.progress * 100)}%`}</span>
          </div>
        ) : <span className={`job-meta ${e.status === 'error' ? 'neg' : ''}`}>{meta}</span>}
      </div>
      <div className="job-acts">
        {e.status === 'done' && <a className="ib xs" href={e.url} download={e.file} aria-label={`Download ${e.label}`} title="Download"><Download size={13} strokeWidth={1.5} /></a>}
        {e.status === 'done' && <button className="ib xs" aria-label="Show in Finder" title="Show in Finder" onClick={() => api.exportReveal(p.id, e.id).catch((x: Error) => toast(x.message))}><FolderOpen size={13} strokeWidth={1.5} /></button>}
        {live ? <button className="ib xs" aria-label={`Cancel ${e.label}`} title="Cancel" onClick={remove}><X size={13} strokeWidth={1.5} /></button>
          : <button className="ib xs" aria-label={`Delete ${e.label}`} title="Delete" onClick={remove}><Trash2 size={13} strokeWidth={1.5} /></button>}
      </div>
    </div>
  )
}
