import { useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react'
import { AudioLines, ChevronDown, Copy, Download, FolderOpen, Pause, Play, StepBack, StepForward, Trash2, X } from 'lucide-react'
import { api, captionsUrl, coverUrl, MOCK, toast, type ExportPreset, type ExportRecord, type Fit, type Quality } from './api'
import { cap, directSrc, directStyle, fmtBytes, fmtTC, isDirect, seqName, seqSettings } from './edl'
import PlainTitle from './PlainTitle'
import type { InOut, PanelProps } from './Editor'
import type { Media } from './Player'
import { Scrub } from './Player'
import { MOCK_FRAME } from './mock'
import { Seg, Switch } from './tools/CaptionsPanel'

interface Props extends PanelProps {
  media: MutableRefObject<Media | null>; playing: boolean; toggle: () => void; duration: number; inOut: InOut; setInOut: (v: InOut) => void
}

const PUBLISH = ['reels', 'tiktok', 'shorts']
const FORMATS: Record<string, string> = { h264: 'H.264', hevc: 'HEVC (H.265)', prores: 'Apple ProRes 422', aac: 'AAC audio' }
const FORMAT_PRESET: Record<string, string> = { h264: 'reels', hevc: 'uhd', prores: 'master', aac: 'audio' }
const QF: Record<Quality, number> = { high: 1.75, balanced: 1, small: 0.5 }
const SCALING: Record<Fit, string> = { blur: 'Scale to fit, blurred fill', crop: 'Scale to fill', face: 'Follow the face' }
const ic = { size: 15, strokeWidth: 1.5 }
const DEFAULT_DIR = '~/Movies/cutroom'

/** a frame in the preset's aspect ratio, 18px on the long side */
function Aspect({ w, h }: { w: number | null; h: number | null }) {
  if (!w || !h) return <span className="ar"><AudioLines size={14} strokeWidth={1.5} /></span>
  const k = 18 / Math.max(w, h)
  return <span className="ar"><i style={{ width: w * k, height: h * k }} /></span>
}

/** Premiere's Export page: destinations, settings, preview with source vs output, Export + queue */
export default function ExportPage(props: Props) {
  const { p, run, segs, time, seek, media, playing, toggle, duration, inOut, setInOut } = props
  const [presets, setPresets] = useState<ExportPreset[] | null>(null)
  const [main, setMain] = useState(true)
  const [mainKey, setMainKey] = useState('reels')
  const [extra, setExtra] = useState<string[]>([])
  const [fit, setFit] = useState<Fit>('blur')
  const [quality, setQuality] = useState<Quality>('high')  // 17 Mbps h.264 at 1080x1920
  const [fps, setFps] = useState(() => seqSettings(p).fps)  // default: the sequence's own rate (60 for daily-lc)
  const [range, setRange] = useState<'all' | 'inout'>(inOut.i != null || inOut.o != null ? 'inout' : 'all')
  const [dir, setDir] = useState(() => localStorage.getItem('cutroom.exportDir') || DEFAULT_DIR)
  const slug = (p.cover.title || p.name).replace(/[^\w ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase()
  // file name follows the "day N" title on screen (day46), falls back to the slug
  const dayTitle = (p.titles ?? []).map((t) => /day\s+(\d+)/i.exec(t.text)?.[1]).find(Boolean)
  const [file, setFile] = useState(dayTitle ? `day${dayTitle}` : slug)
  useEffect(() => { if (dayTitle) setFile(`day${dayTitle}`) }, [dayTitle])
  const [srt, setSrt] = useState(false)
  const [vtt, setVtt] = useState(false)
  const vid = useRef<HTMLVideoElement>(null)
  useEffect(() => { api.presets().then(setPresets, (e) => { toast(e.message); setPresets([]) }) }, [])
  useEffect(() => { if (!MOCK && vid.current) media.current = vid.current }, [media])

  const r = p.render
  const length = segs.at(-1)?.oe ?? 0
  const rs = range === 'inout' ? { s: inOut.i ?? 0, e: inOut.o ?? duration } : null
  const span = rs ? rs.e - rs.s : length
  const byKey = (k: string) => presets?.find((x) => x.key === k)
  const mp = byKey(mainKey)
  // simple takes preview live like Edit (premiere style), the render happens on Export. Anything else plays the render:
  // edits only previewed live in Edit get rendered now so it matches
  const frameRef = useRef<HTMLDivElement>(null)
  const ssq = seqSettings(p)
  const livePrev = !MOCK && isDirect(p) && (!mp?.w || !mp.h || mp.w * ssq.h === mp.h * ssq.w)
  useEffect(() => { if (!livePrev && p.render_stale && p.status === 'ready') run(() => api.render(p.id)) }, [livePrev, p.render_stale, p.status])
  const keys = [...new Set([...(main ? [mainKey] : []), ...extra])]
  const chosen = keys.map(byKey).filter(Boolean) as ExportPreset[]
  const canFit = chosen.some((x) => x.fit)
  const est = chosen.reduce((a, x) => a + (x.est_mbps * 1e6) / 8 * span * (x.codec === 'prores' || x.codec === 'aac' ? 1 : QF[quality]), 0)
  const live = (p.exports ?? []).filter((e) => e.status === 'queued' || e.status === 'running').length
  const toggleExtra = (k: string) => setExtra((xs) => (xs.includes(k) ? xs.filter((x) => x !== k) : [...xs, k]))
  // daily-lc: "day N of solving leetcode until i get a job", blank line, recording date, problem name (read off the video)
  const daily = p.edit_style === 'daily-lc'
  const dayN = dayTitle
  useEffect(() => { if (daily && !p.lc && !MOCK) run(() => api.lcMeta(p.id)) }, [daily, p.id])
  const caption = daily
    ? [`day ${dayN ?? '_'} of solving leetcode until i get a job`, '', p.lc?.date ?? '', p.lc?.problem ?? ''].join('\n').trimEnd()
    : p.hook || p.cover.title
  const files = useMemo(() => ({ srt: captionsUrl(p, 'srt'), vtt: captionsUrl(p, 'vtt') }), [p.id, p.words, p.captions.max_words])

  const start = async () => {
    localStorage.setItem('cutroom.exportDir', dir.trim() || DEFAULT_DIR)
    await run(() => api.exportAdd(p.id, { presets: chosen.map((x) => x.key), quality, fps, dir: dir.trim() || DEFAULT_DIR, name: file.trim() || slug, ...(canFit ? { fit } : {}), ...(rs ? { range: rs } : {}) }))
    for (const [on, ext] of [[srt, 'srt'], [vtt, 'vtt']] as const) {
      if (!on) continue
      const a = document.createElement('a')
      a.href = files[ext]; a.download = `${file.trim() || slug}.${ext}`; a.click()
    }
  }

  if (!r?.url) return <div className="page"><div className="center-state">Nothing to export yet. The first render is on its way.</div></div>
  const gated = !!p.variants?.length && !p.approved_variant
  const blurFill = !!mp?.w && mp.aspect !== '9:16' && fit === 'blur'
  const Dest = ({ k, icon }: { k: string; icon?: ReactNode }) => {
    const x = byKey(k)
    if (!x) return null
    return (
      <label className="dest">
        {icon ?? <Aspect w={x.w} h={x.h} />}
        <span className="dest-t">{x.label}<span className="meta-s">{x.aspect ?? x.ext}{x.codec === 'hevc' ? ', HEVC' : x.codec === 'prores' ? ', ProRes' : ''}</span></span>
        <Switch on={extra.includes(k)} onChange={() => toggleExtra(k)} label={x.label} />
      </label>
    )
  }

  return (
    <div className="page exp">
      <aside className="panel exp-dest" aria-label="Destinations">
        <div className="exp-src"><span className="label">Source</span><b>{seqName(p)}</b></div>
        <div className="sec">
          <span className="label">Destinations</span>
          <label className={`dest is-main ${main ? 'is-on' : ''}`}>
            <span className="ar"><Download size={15} strokeWidth={1.5} /></span>
            <span className="dest-t">Media file<span className="meta-s">{mp ? `${mp.label}, ${FORMATS[mp.codec]}` : ''}</span></span>
            <Switch on={main} onChange={setMain} label="Media file" />
          </label>
        </div>
        <Grp name="Publish">{PUBLISH.map((k) => <Dest key={k} k={k} />)}</Grp>
        <Grp name="Formats">{(presets ?? []).filter((x) => !PUBLISH.includes(x.key)).map((x) => <Dest key={x.key} k={x.key} />)}</Grp>
      </aside>

      <section className="panel exp-set" aria-label="Settings">
        <div className="ptabs"><button className="on">Settings</button><span className="meta-s">Media file</span></div>
        <div className="props">
          <div className="sec form">
            <label className="frow"><span>File name</span><input className="input" value={file} onChange={(e) => setFile(e.target.value)} aria-label="File name" /><span className="meta-s">.{mp?.ext ?? 'mp4'}</span></label>
            <div className="frow"><span>Location</span>
              <span className="loc-row">
                <input className="input loc" value={dir} onChange={(e) => setDir(e.target.value)} onBlur={() => localStorage.setItem('cutroom.exportDir', dir.trim() || DEFAULT_DIR)} aria-label="Location" spellCheck={false} />
                {'pywebview' in window && <button className="pill outline sm" title="Choose a folder" onClick={async () => {
                  const api = (window as unknown as { pywebview: { api: { pick_folder: (s: string) => Promise<string | null> } } }).pywebview.api
                  const d = await api.pick_folder(dir)
                  if (d) { setDir(d); localStorage.setItem('cutroom.exportDir', d) }
                }}>Choose</button>}
              </span>
            </div>
            <label className="frow"><span>Preset</span>
              <Select value={mainKey} onChange={setMainKey} label="Preset">{(presets ?? []).map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</Select>
            </label>
            <label className="frow"><span>Format</span>
              <Select value={mp?.codec ?? 'h264'} onChange={(c) => setMainKey(mp?.codec === c ? mainKey : FORMAT_PRESET[c])} label="Format">
                {Object.entries(FORMATS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </label>
          </div>
          <Grp name="Video" right={<span className="meta-s">{mp?.w ? `${mp.w} x ${mp.h}` : 'none'}</span>}>
            <div className="frow"><span>Frame size</span><span className="pv-t">{mp?.w ? `${mp.w} x ${mp.h}, ${mp.aspect}` : 'Audio only'}</span></div>
            <div className="frow"><span>Frame rate</span><Seg value={fps} options={[...new Set([24, 25, 30, 60, seqSettings(p).fps])].sort((a, b) => a - b)} format={String} label="Frame rate" onChange={setFps} /></div>
            <div className="frow"><span>Quality</span><Seg value={quality} options={['high', 'balanced', 'small'] as Quality[]} format={cap} label="Quality" onChange={setQuality} /></div>
            {canFit && <div className="frow"><span>Fit</span><Seg value={fit} options={['blur', 'crop', 'face'] as Fit[]} format={(v) => ({ blur: 'Blur fill', crop: 'Crop', face: 'Face' })[v]} label="Fit" onChange={setFit} /></div>}
          </Grp>
          <Grp name="Audio" right={<span className="meta-s">AAC</span>}>
            <div className="frow"><span>Codec</span><span className="pv-t">AAC, 48 kHz, stereo</span></div>
            <div className="frow"><span>Bitrate</span><span className="pv-t">{mainKey === 'small' ? '96 kbps' : '192 kbps'}</span></div>
            {p.music.reference && <p className="ig-note">Exported without music. Add “{p.music.reference.ig_search || p.music.reference.title}” in Instagram when you post.</p>}
          </Grp>
          <Grp name="Captions">
            <label className="check"><input type="checkbox" checked={srt} onChange={(e) => setSrt(e.target.checked)} />Also save an SRT captions file</label>
            <label className="check"><input type="checkbox" checked={vtt} onChange={(e) => setVtt(e.target.checked)} />Also save a VTT captions file</label>
          </Grp>
          <Grp name="Post">
            <div className="copy-box" style={{ whiteSpace: 'pre-line' }}>{caption}{daily && !p.lc && <span className="meta-s">{'\n'}Reading the date and problem from your recording…</span>}</div>
            <div className="btn-row">
              <button className="pill outline sm" onClick={() => navigator.clipboard.writeText(caption).then(() => toast('Caption copied'), () => toast('Couldn’t copy'))}><Copy size={12} strokeWidth={1.5} />Copy caption</button>
              <a className="pill outline sm" href={coverUrl(p)} download={`${slug}-cover.jpg`}>Cover JPG</a>
            </div>
          </Grp>
        </div>
      </section>

      <section className="panel exp-prev" aria-label="Preview">
        <div className="ptabs"><button className="on">Preview</button></div>
        <div className="exp-stage">
          <div ref={frameRef} className={`exp-frame ${mp?.w && mp.h && mp.w > mp.h ? 'wide' : ''}`} style={{ aspectRatio: mp?.w && mp.h ? `${mp.w} / ${mp.h}` : '9 / 16' }}>
            {MOCK && blurFill && <img src={MOCK_FRAME} alt="" className="bgblur" />}
            {MOCK ? <img src={MOCK_FRAME} alt="" style={{ objectFit: blurFill ? 'contain' : 'cover' }} />
              : <video ref={vid} src={livePrev ? directSrc(p) : r.url} playsInline preload="auto" muted={livePrev && !!p.hidden?.includes('a1')}
                style={livePrev ? directStyle(p) : { objectFit: blurFill ? 'contain' : 'cover' }} />}
            {livePrev && !p.hidden?.includes('v2') && (p.titles ?? []).map((t, i) => time >= t.at && time < t.at + t.dur && (
              <div key={i} className="still"><PlainTitle t={t} frame={frameRef} size={[ssq.w, ssq.h]} show onCommit={() => {}} /></div>
            ))}
          </div>
        </div>
        <div className="mon-bar"><span className="tc tc-now">{fmtTC(time)}</span><span style={{ flex: 1 }} /><span className="tc tc-total">{fmtTC(span)}</span></div>
        <Scrub time={time} duration={duration} onSeek={seek} inOut={range === 'inout' ? inOut : undefined} />
        <div className="exp-ctl">
          <label className="frow"><span>Range</span>
            <Select value={range} onChange={(v) => setRange(v as 'all' | 'inout')} label="Range">
              <option value="all">Entire sequence</option>
              <option value="inout" disabled={inOut.i == null && inOut.o == null}>In to out</option>
            </Select>
          </label>
          <div className="exp-tr">
            <button className="ib glyph" onClick={() => setInOut({ ...inOut, i: time })} aria-label="Mark in" title="Mark in (I)">{'{'}</button>
            <button className="ib" onClick={() => seek(time - 1 / 30)} aria-label="Step back"><StepBack {...ic} /></button>
            <button className="ib play" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>{playing ? <Pause size={15} strokeWidth={1.5} fill="currentColor" /> : <Play size={15} strokeWidth={1.5} fill="currentColor" />}</button>
            <button className="ib" onClick={() => seek(time + 1 / 30)} aria-label="Step forward"><StepForward {...ic} /></button>
            <button className="ib glyph" onClick={() => { setInOut({ ...inOut, o: time }); setRange('inout') }} aria-label="Mark out" title="Mark out (O)">{'}'}</button>
          </div>
          <label className="frow"><span>Scaling</span>
            <Select value={fit} onChange={(v) => setFit(v as Fit)} label="Scaling" disabled={!canFit}>
              {(Object.keys(SCALING) as Fit[]).map((k) => <option key={k} value={k}>{SCALING[k]}</option>)}
            </Select>
          </label>
        </div>
        <div className="exp-sum">
          <dl>
            <dt>Source</dt>
            <dd><b>{seqName(p)}</b>{seqSettings(p).w} x {seqSettings(p).h}, {seqSettings(p).fps} fps, {fmtTC(length)}, v{r.version}<br />AAC, {seqSettings(p).sample_rate / 1000} kHz, stereo</dd>
          </dl>
          <dl>
            <dt>Output</dt>
            <dd>{chosen.length ? <>
              <b>{chosen.length === 1 ? chosen[0].label : `${chosen.length} files`}</b>
              {chosen.map((x) => `${FORMATS[x.codec]}${x.w ? `, ${x.w} x ${x.h}` : ''}`).filter((v, i, a) => a.indexOf(v) === i).join(' | ')}, {fps} fps, {fmtTC(span)}
              <br />Estimated size <b className="est">{fmtBytes(est)}</b></> : 'Nothing picked'}</dd>
          </dl>
        </div>
        {!!p.exports?.length && (
          <div className="exp-q">
            <div className="sec-h"><span className="label">Queue</span><span className="meta-s">{live ? `${live} running` : `${p.exports.length} done`}</span></div>
            <div className="jobs">{p.exports.map((e) => <Job key={e.id} e={e} {...{ p, run }} />)}</div>
          </div>
        )}
      </section>

      <footer className="imp-bar exp-bar">
        <span className="meta-s">{gated ? 'Approve a hook first, compare the versions on the Edit page' : `Saves to ${dir || DEFAULT_DIR}`}</span>
        <div className="imp-acts">
          <button className="pill primary lg" disabled={!chosen.length || gated || p.status === 'processing'} onClick={start}>
            Export{chosen.length > 1 ? ` ${chosen.length}` : ''}
          </button>
        </div>
      </footer>
    </div>
  )
}

function Select({ value, onChange, label, children, disabled }: { value: string | number; onChange: (v: string) => void; label: string; children: ReactNode; disabled?: boolean }) {
  return (
    <span className="dropdown">
      <select value={value} aria-label={label} disabled={disabled} onChange={(e) => onChange(e.target.value)}>{children}</select>
      <ChevronDown size={13} strokeWidth={1.5} />
    </span>
  )
}

function Grp({ name, children, right }: { name: string; children: ReactNode; right?: ReactNode }) {
  const [open, setOpen] = useState(true)
  return (
    <div className="pgrp">
      <div className="pgrp-h"><button aria-expanded={open} onClick={() => setOpen(!open)}><ChevronDown size={13} strokeWidth={1.5} className="chev" />{name}</button>{right}</div>
      {open && <div className="pgrp-b">{children}</div>}
    </div>
  )
}

function Job({ e, p, run }: { e: ExportRecord } & Pick<PanelProps, 'p' | 'run'>) {
  const live = e.status === 'queued' || e.status === 'running'
  const seq = e.settings.sequence
  const stale = e.status === 'done' && e.version < (p.render?.version ?? 0) && (!seq || seq.id === p.active_sequence)
  const remove = () => run(() => api.exportRemove(p.id, e.id))
  const meta = e.status === 'error' ? e.error || 'Export failed' : e.status === 'cancelled' ? 'Cancelled'
    : `${fmtBytes(e.size_bytes)}, ${e.file ?? ''}`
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
