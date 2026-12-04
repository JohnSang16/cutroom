import { X } from 'lucide-react'
import { fmt, fmtTC, type Cue } from './edl'
import type { PanelProps, Selection } from './Editor'
import EditPanel from './tools/EditPanel'
import CoverPanel from './tools/CoverPanel'
import ExportPanel from './tools/ExportPanel'
import CaptionsPanel, { Seg, Switch } from './tools/CaptionsPanel'
import Chat from './Chat'

interface Props extends PanelProps {
  sel: Selection
  setSel: (s: Selection) => void
  exporting: boolean
  cues: Cue[]
  send: (m: string) => Promise<void>
}

const ZOOMS = [1, 1.12, 1.25]

export default function Inspector(props: Props) {
  const { p, patch, sel, setSel, exporting, cues, segs, seek, send } = props
  const g = sel?.kind === 'segment' ? segs[sel.i] : null
  const b = sel?.kind === 'broll' ? p.broll[sel.i] : null
  const cue = sel?.kind === 'cue' ? cues[sel.i] : null
  const context = exporting ? 'export' : g ? `clip ${sel!.i + 1}` : b ? 'b-roll clip' : cue ? 'caption' : sel?.kind === 'music' ? 'music' : 'sequence'

  return (
    <aside className="panel right-panel" aria-label="properties and notes">
      <div className="panel-head">
        <span className="panel-title">properties</span>
        <span className="meta">{context}</span>
        <div className="spacer" />
        {sel && <button className="icon-btn sm" aria-label="clear selection" onClick={() => setSel(null)}><X size={14} strokeWidth={1.5} /></button>}
      </div>
      <div className="inspector" key={context + (sel?.i ?? '')}>
        {exporting && <ExportPanel {...props} />}

        {!exporting && g && sel && (
          <div className="section">
            <dl className="facts">
              <div><dt>source in</dt><dd>{fmtTC(g.s)}</dd></div>
              <div><dt>source out</dt><dd>{fmtTC(g.e)}</dd></div>
              <div><dt>length</dt><dd>{fmt(g.e - g.s)}</dd></div>
            </dl>
            <div className="label">punch in</div>
            <Seg value={g.zoom} options={ZOOMS} format={(z) => `${z}×`} label="clip zoom"
              onChange={(zoom) => patch({ segments: p.segments.map((s, i) => (i === sel.i ? { ...s, zoom } : s)) })} />
            <button className="btn btn-quiet btn-block" onClick={() => seek(g.os)}>go to clip start</button>
          </div>
        )}

        {!exporting && b && sel && (
          <div className="section">
            <dl className="facts">
              <div><dt>file</dt><dd className="ellipsis">{b.file}</dd></div>
              <div><dt>starts at</dt><dd>{fmtTC(b.at)}</dd></div>
            </dl>
            <div className="label">length</div>
            <Seg value={b.dur} options={[1.5, 2.5, 4]} format={(d) => `${d}s`} label="b-roll length"
              onChange={(dur) => patch({ broll: p.broll.map((x, i) => (i === sel.i ? { ...x, dur } : x)) })} />
            <button className="btn btn-quiet btn-block neg-text" onClick={() => { patch({ broll: p.broll.filter((_, i) => i !== sel.i) }); setSel(null) }}>remove from reel</button>
          </div>
        )}

        {!exporting && cue && (
          <>
            <div className="section">
              <div className="cue-preview">{cue.text}</div>
              <div className="meta">{fmtTC(cue.s)} to {fmtTC(cue.e)}</div>
            </div>
            <CaptionsPanel {...props} />
          </>
        )}

        {!exporting && sel?.kind === 'music' && (
          <div className="section">
            <dl className="facts"><div><dt>track</dt><dd>{p.music.track?.replace(/-/g, ' ') ?? 'none'}</dd></div></dl>
            <div className="label">volume <span className="meta">{Math.round(p.music.volume * 100)}%</span></div>
            <input type="range" className="range" min={0} max={0.5} step={0.01} defaultValue={p.music.volume} aria-label="music volume"
              onPointerUp={(e) => patch({ music: { ...p.music, volume: +e.currentTarget.value } })}
              onKeyUp={(e) => patch({ music: { ...p.music, volume: +e.currentTarget.value } })} />
            <label className="row-toggle"><span>duck under voice</span><Switch on={p.music.duck} onChange={(duck) => patch({ music: { ...p.music, duck } })} label="duck under voice" /></label>
          </div>
        )}

        {!exporting && !sel && (
          <>
            <EditPanel {...props} />
            <CoverPanel {...props} />
          </>
        )}
      </div>
      <Chat p={p} send={send} />
    </aside>
  )
}
