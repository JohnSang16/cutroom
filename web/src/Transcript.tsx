import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { Copy, Search, X } from 'lucide-react'
import { toast, type Keyword, type Project, type Word } from './api'
import { REASONS, fmtShort, type OutWord } from './edl'
import type { PatchFn } from './Editor'

interface Props {
  p: Project
  ow: OutWord[]
  best: Set<number>
  kw: Map<number, Keyword>
  time: number
  playing: boolean
  duration: number
  patch: PatchFn
  seek: (t: number) => void
}

/** visual run a word belongs to, so tints and strikes run across spaces */
const group = (w: Word, best: Set<number>) => (best.has(w.i) ? 'best' : w.kept ? 'kept' : 'cut')
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9']/g, '')

export default function Transcript({ p, ow, best, kw, time, playing, duration, patch, seek }: Props) {
  const anchor = useRef<number | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const [q, setQ] = useState('')
  const outOf = useMemo(() => new Map(ow.map((w) => [w.i, w])), [ow])
  const active = ow.find((w) => time >= w.os && time < w.oe + 0.08)?.i
  const hits = useMemo(() => {
    const t = q.trim().split(/\s+/).map(norm).filter(Boolean)
    return new Set(t.length ? p.words.filter((w) => t.includes(norm(w.w))).map((w) => w.i) : [])
  }, [q, p.words])

  useEffect(() => {
    if (!playing || active == null) return
    box.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [active, playing])

  const cut = p.words.filter((w) => !w.kept).length
  const bestRuns = useMemo(() => p.words.filter((w, k) => best.has(w.i) && !best.has(p.words[k - 1]?.i)).length, [p.words, best])

  // paragraphs break on long pauses in the raw take, then runs of same-state words inside
  const paras = useMemo(() => {
    const out: Word[][][] = []
    let prev: Word | null = null
    for (const w of p.words) {
      if (!prev || w.s - prev.e > 1.0) out.push([])
      const para = out[out.length - 1]
      const run = para[para.length - 1]
      if (run && group(run[0], best) === group(w, best) && group(w, best) !== 'kept') run.push(w)
      else para.push([w])
      prev = w
    }
    return out
  }, [p.words, best])

  function click(e: React.MouseEvent, w: Word) {
    if (e.metaKey || e.ctrlKey) {
      const o = outOf.get(w.i)
      if (o) seek(o.os)
      return
    }
    const target = !w.kept
    const [a, b] = e.shiftKey && anchor.current != null ? [Math.min(anchor.current, w.i), Math.max(anchor.current, w.i)] : [w.i, w.i]
    anchor.current = w.i
    patch({ words: p.words.map((x) => (x.i >= a && x.i <= b ? { ...x, kept: target, reason: target ? null : 'user' } : x)) })
  }

  if (!p.words.length) {
    return <div className="empty">{p.status === 'processing' ? 'Listening to the take. Words show up here in a moment.' : 'No words in this take'}</div>
  }

  const raw = p.source?.duration ?? 0
  return (
    <>
      <div className="tools">
        <label className="search">
          <Search size={13} strokeWidth={1.5} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search transcript" aria-label="Search transcript" />
          {q && <button className="ib xs" aria-label="Clear search" onClick={() => setQ('')}><X size={12} strokeWidth={1.5} /></button>}
        </label>
        <button className="pill ghost" title="Copy the kept words (shift: the whole take)" onClick={(e) => {
          const text = p.words.filter((w) => e.shiftKey || w.kept).map((w) => w.w).join(' ')
          navigator.clipboard.writeText(text).then(() => toast('Transcript copied'), () => toast('Could not copy'))
        }}><Copy size={13} strokeWidth={1.5} />Copy</button>
      </div>
      <div className="legend">
        <span><b>{cut}</b>cuts</span>
        <span><b>{bestRuns}</b>{bestRuns === 1 ? 'best take' : 'best takes'}</span>
        <span><b>{p.broll.length}</b>b-roll</span>
        {q && <span><b>{hits.size}</b>{hits.size === 1 ? 'match' : 'matches'}</span>}
      </div>
      <div className="tx" ref={box}>
        {paras.map((para) => {
          const flat = para.flat()
          const firstKept = flat.find((w) => outOf.has(w.i))
          const s = firstKept ? outOf.get(firstKept.i)!.os : null
          const e = [...flat].reverse().find((w) => outOf.has(w.i))
          const on = s != null && e != null && time >= s && time < outOf.get(e.i)!.oe + 0.3
          return (
            <div key={para[0][0].i} className={`para ${on ? 'sel' : ''}`}>
              <span className="ts tc">{s != null ? fmtShort(s).padStart(5, '0') : '--:--'}</span>
              <div>
                {para.map((run) => {
                  const g = group(run[0], best)
                  return (
                    <Fragment key={run[0].i}>
                      <span className={g === 'best' ? 'best' : g === 'cut' ? 'cut' : undefined}>
                        {run.map((w, j) => {
                          const k = kw.get(w.i)
                          const tip = w.kept
                            ? k ? `B-roll word, ${k.matched ? 'matched' : 'needs a clip'}` : 'Click to cut'
                            : `${REASONS[w.reason ?? 'user']}, click to keep`
                          return (
                            <Fragment key={w.i}>
                              <button className={`tok ${k ? 'kw' : ''} ${w.i === active ? 'cur' : ''} ${hits.has(w.i) ? 'hit' : ''}`}
                                data-i={w.i} title={tip} aria-pressed={w.kept}
                                aria-label={`${w.w}, ${w.kept ? 'kept' : `cut, ${REASONS[w.reason ?? 'user']}`}`}
                                onMouseDown={(ev) => ev.preventDefault()} onClick={(ev) => click(ev, w)}>
                                {w.w}
                              </button>
                              {j < run.length - 1 && ' '}
                            </Fragment>
                          )
                        })}
                      </span>
                      {g === 'best' && <span className="tag">Best take</span>}{' '}
                    </Fragment>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
      <div className="tx-foot">
        <span><b>{duration.toFixed(1)}s</b> kept{raw ? ` of ${fmtShort(raw)}` : ''}</span>
        {raw > 0 && <span><b>{Math.max(0, raw - duration).toFixed(0)}s</b> removed</span>}
        <span className="tx-hint" title="Shift-click for a range, Command-click to seek">Click to cut</span>
      </div>
    </>
  )
}
