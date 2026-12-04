import { Fragment, useEffect, useMemo, useRef } from 'react'
import type { Keyword, Project, Word } from './api'
import { REASONS, type OutWord } from './edl'
import type { PatchFn } from './Editor'

interface Props {
  p: Project
  ow: OutWord[]
  best: Set<number>
  kw: Map<number, Keyword>
  time: number
  playing: boolean
  patch: PatchFn
  seek: (t: number) => void
}

/** visual run a word belongs to, so tints and strikes run across spaces */
const group = (w: Word, best: Set<number>) => (best.has(w.i) ? 'best' : w.kept ? 'kept' : `cut:${w.reason}`)

export default function Transcript({ p, ow, best, kw, time, playing, patch, seek }: Props) {
  const anchor = useRef<number | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const outOf = useMemo(() => new Map(ow.map((w) => [w.i, w])), [ow])
  const active = ow.find((w) => time >= w.os && time < w.oe + 0.08)?.i

  useEffect(() => {
    if (!playing || active == null) return
    box.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [active, playing])

  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const w of p.words) if (!w.kept && w.reason) c[w.reason] = (c[w.reason] ?? 0) + 1
    return c
  }, [p.words])
  const cut = p.words.filter((w) => !w.kept).length
  const runs = useMemo(() => {
    const out: Word[][] = []
    for (const w of p.words) {
      const last = out[out.length - 1]
      const g = group(w, best)
      if (last && group(last[0], best) === g && g !== 'kept') last.push(w)
      else out.push([w])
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
    return (
      <section className="transcript">
        <div className="panel-head"><h3>transcript</h3></div>
        <div className="empty tight">{p.status === 'processing' ? 'listening… words show up here in a moment' : 'no words found in this take'}</div>
      </section>
    )
  }

  return (
    <section className="transcript" aria-label="transcript">
      <div className="panel-head">
        <h3>transcript</h3>
        <span className="muted tnum">{p.words.length - cut} kept · {cut} cut</span>
      </div>
      <div className="legend">
        {Object.entries(counts).map(([r, n]) => (
          <span key={r} className={`legend-item r-${r}`}><i />{REASONS[r]} <b className="tnum">{n}</b></span>
        ))}
        {best.size > 0 && <span className="legend-item r-best"><i />best take</span>}
        {kw.size > 0 && <span className="legend-item r-kw"><i />b-roll keyword</span>}
      </div>
      <div className="words" ref={box}>
        {runs.map((run) => {
          const g = group(run[0], best)
          const runCls = g === 'best' ? 'run run-best' : g === 'kept' ? 'run' : `run run-cut r-${run[0].reason ?? 'user'}`
          return (
            <Fragment key={run[0].i}>
              {g === 'best' && <span className="best-chip">best take: kept</span>}
              <span className={runCls}>
                {run.map((w, j) => {
                  const k = kw.get(w.i)
                  const tip = w.kept
                    ? k ? `b-roll keyword · ${k.matched ? 'matched' : 'needs b-roll'}` : undefined
                    : `${REASONS[w.reason ?? 'user']} · click to keep`
                  return (
                    <Fragment key={w.i}>
                      <button className={`tok ${w.kept ? 'is-kept' : 'is-cut'} ${k ? 'is-kw' : ''} ${w.i === active ? 'is-now' : ''}`}
                        data-i={w.i} data-tip={tip} aria-pressed={w.kept}
                        aria-label={`${w.w}, ${w.kept ? 'kept' : `cut, ${REASONS[w.reason ?? 'user']}`}`}
                        onMouseDown={(e) => e.preventDefault()} onClick={(e) => click(e, w)}>
                        {w.w}
                      </button>
                      {j < run.length - 1 && ' '}
                    </Fragment>
                  )
                })}
              </span>{' '}
            </Fragment>
          )
        })}
      </div>
      <div className="transcript-foot muted">click to cut or keep · shift-click a range · ⌘-click to seek</div>
    </section>
  )
}
