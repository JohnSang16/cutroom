import { Copy, Download } from 'lucide-react'
import { toast } from '../api'
import { fmt } from '../edl'
import type { PanelProps } from '../Editor'

export default function ExportPanel({ p, segs }: PanelProps) {
  const r = p.render
  const transcript = p.words.filter((w) => w.kept).map((w) => w.w).join(' ')
  const caption = p.hook || p.cover.title
  const copy = (text: string, what: string) => navigator.clipboard.writeText(text).then(() => toast(`${what} copied`), () => toast('could not copy'))

  if (!r) return <div className="empty">nothing to export yet, the first render is on its way</div>
  return (
    <>
      <div className="section">
        <a className="btn btn-primary btn-block btn-lg" href={r.url} download={`${p.name}.mp4`}><Download size={16} strokeWidth={1.75} /> download mp4</a>
        <dl className="facts">
          <div><dt>version</dt><dd>v{r.version}</dd></div>
          <div><dt>length</dt><dd>{fmt(segs.length ? segs[segs.length - 1].oe : 0)}</dd></div>
          <div><dt>frame</dt><dd>1080 × 1920, h264</dd></div>
          <div><dt>render</dt><dd>rendered in {r.seconds.toFixed(1)}s</dd></div>
        </dl>
      </div>
      <div className="section">
        <div className="label">post caption</div>
        <div className="copy-box">{caption}</div>
        <div className="btn-row">
          <button className="btn" onClick={() => copy(caption, 'caption')}><Copy size={14} strokeWidth={1.5} /> copy caption text</button>
          <button className="btn btn-quiet" onClick={() => copy(transcript, 'transcript')}>copy transcript</button>
        </div>
      </div>
    </>
  )
}
