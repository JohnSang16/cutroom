import { Fragment, useEffect, useMemo, useRef } from 'react'
import type { Keyword, Project, Word } from './api'
import { REASONS, fmtShort, type Cue, type OutWord } from './edl'
import type { PatchFn } from './Editor'

interface Props {
  p: Project
  ow: OutWord[]
  best: Set<number>
  kw: Map<number, Keyword>
  cues: Cue[]
  time: number
  playing: boolean
  patch: PatchFn
  seek: (t: number) => void
}

/** visual run a word belongs to, so tints and strikes run across spaces */
const group = (w: Word, best: Set<number>) => (best.has(w.i) ? 'best' : w.kept ? 'kept' : `cut:${w.reason}`)

export default function Transcript({ p, ow, best, kw, cues, time, playing, patch, seek }: Props) {
  const anchor = useRef<number | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const outOf = useMemo(() => new Map(ow.map((w) => [w.i, w])), [ow])
  const active = ow.find((w) => time >= w.os && time < w.oe + 0.08)?.i

  // words of the caption on screen right now get the same chip as the c1 track
  const liveCue = cues.findIndex((c) => time >= c.s && time < c.e)
  const live = useMemo(() => {
    const m = p.captions.max_words
    return new Set(liveCue < 0 ? [] : ow.slice(liveCue * m, liveCue * m + m).map((w) => w.i))
  }, [ow, liveCue, p.captions.max_words])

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
    return <div className="empty">{p.status === 'processing' ? 'listening to the take, words show up here in a moment' : 'no words in this take'}</div>
  }

  return (
    <div className="transcript">
      <div className="tx-summary">
        <span className="meta">{p.words.length - cut} kept, {cut} cut</span>
        <span className="tx-legend">
          {Object.entries(counts).map(([r, n]) => <span key={r} className={`lg r-${r}`}><i />{REASONS[r]} <b>{n}</b></span>)}
          {best.size > 0 && <span className="lg r-best"><i />best take</span>}
          {kw.size > 0 && <span className="lg r-kw"><i />b-roll word</span>}
        </span>
      </div>
      <div className="words" ref={box}>
        {paras.map((para) => {
          const firstKept = para.flat().find((w) => outOf.has(w.i))
          return (
            <div key={para[0][0].i} className="para">
              <span className="para-time">{firstKept ? fmtShort(outOf.get(firstKept.i)!.os) : '--:--'}</span>
              <p>
                {para.map((run) => {
                  const g = group(run[0], best)
                  const cls = g === 'best' ? 'run run-best' : g === 'kept' ? 'run' : `run run-cut r-${run[0].reason ?? 'user'}`
                  return (
                    <Fragment key={run[0].i}>
                      {g === 'best' && <span className="best-chip">best take kept</span>}
                      <span className={cls}>
                        {run.map((w, j) => {
                          const k = kw.get(w.i)
                          const tip = w.kept
                            ? k ? `b-roll word, ${k.matched ? 'matched' : 'needs b-roll'}` : undefined
                            : `${REASONS[w.reason ?? 'user']}, click to keep`
                          return (
                            <Fragment key={w.i}>
                              <button className={`tok ${w.kept ? 'is-kept' : 'is-cut'} ${k ? 'is-kw' : ''} ${live.has(w.i) ? 'is-live' : ''} ${w.i === active ? 'is-now' : ''}`}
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
              </p>
            </div>
          )
        })}
      </div>
      <div className="tx-foot">
        <span><kbd>click</kbd> cut or keep</span>
        <span><kbd>⇧</kbd> range</span>
        <span><kbd>⌘</kbd> seek</span>
      </div>
    </div>
  )
}
