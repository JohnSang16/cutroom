import { Copy, Download } from 'lucide-react'
import { toast } from '../api'
import { fmt } from '../edl'
import type { PanelProps } from '../Editor'

export default function ExportPanel({ p, segs }: PanelProps) {
  const r = p.render
  const transcript = p.words.filter((w) => w.kept).map((w) => w.w).join(' ')
  const caption = p.hook || p.cover.title
  const copy = (text: string, what: string) => navigator.clipboard.writeText(text).then(() => toast(`${what} copied`), () => toast('could not copy'))

  if (!r) return (
    <div className="panel">
      <div className="panel-head"><h3>export</h3></div>
      <div className="empty tight">nothing to export yet. the first render is on its way.</div>
    </div>
  )
  return (
    <div className="panel">
      <div className="panel-head"><h3>export</h3></div>
      <a className="btn btn-primary btn-block btn-lg" href={r.url} download={`${p.name}.mp4`}><Download size={15} /> download mp4</a>
      <dl className="facts">
        <div><dt>version</dt><dd className="tnum">v{r.version}</dd></div>
        <div><dt>length</dt><dd className="tnum">{fmt(segs.length ? segs[segs.length - 1].oe : 0)}</dd></div>
        <div><dt>size</dt><dd className="tnum">1080 × 1920</dd></div>
        <div><dt>render</dt><dd className="tnum">rendered in {r.seconds.toFixed(1)}s</dd></div>
      </dl>
      <div className="divider" />
      <div className="field-label">post caption</div>
      <div className="copy-box">{caption}</div>
      <button className="btn btn-block" onClick={() => copy(caption, 'caption')}><Copy size={14} /> copy caption text</button>
      <button className="btn btn-ghost btn-block" onClick={() => copy(transcript, 'transcript')}><Copy size={14} /> copy full transcript</button>
    </div>
  )
}
