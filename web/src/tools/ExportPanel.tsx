import { Copy, Download } from 'lucide-react'
import { toast } from '../api'
import { fmt } from '../edl'
import type { PanelProps } from '../Editor'

export default function ExportPanel({ p, segs }: PanelProps) {
  const r = p.render
  const transcript = p.words.filter((w) => w.kept).map((w) => w.w).join(' ')
  const caption = p.hook || p.cover.title
  const copy = (text: string, what: string) => navigator.clipboard.writeText(text).then(() => toast(`${what} copied`), () => toast('Couldn’t copy'))

  if (!r?.url) return <div className="empty">Nothing to export yet. The first render is on its way.</div>
  return (
    <>
      <div className="sec">
        <a className="pill primary block lg" href={r.url} download={`${p.name}.mp4`}><Download size={16} strokeWidth={1.75} /> Download MP4</a>
        <dl className="facts">
          <div><dt>Version</dt><dd>v{r.version}</dd></div>
          <div><dt>Length</dt><dd>{fmt(segs.length ? segs[segs.length - 1].oe : 0)}</dd></div>
          <div><dt>Frame</dt><dd>1080 × 1920, h264</dd></div>
          <div><dt>Render</dt><dd>{r.seconds ? `${r.seconds.toFixed(1)}s` : 'Done'}</dd></div>
        </dl>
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
