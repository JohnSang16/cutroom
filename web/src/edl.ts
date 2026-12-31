import type { BrollClip, Effect, Keyword, Project, SeqSettings, Segment, Word } from './api'

export interface OutSeg extends Segment { os: number; oe: number }
export interface OutWord extends Word { os: number; oe: number }
export interface Cue { s: number; e: number; text: string; at?: number[] }  // at: when each word is said

/** segment playback speed, 0.25..4 like the server's cuts.speed */
export const speedOf = (g: Segment) => Math.min(4, Math.max(0.25, g.speed || 1))

/** segments are source ranges in output order; lay them end to end (source length / speed each) */
export function outSegments(segs: Segment[]): OutSeg[] {
  let t = 0
  return segs.map((g) => {
    const os = t
    t += Math.max(0, g.e - g.s) / speedOf(g)
    return { ...g, os, oe: t }
  })
}

export function srcToOut(t: number, segs: OutSeg[]): number | null {
  for (const g of segs) if (t >= g.s && t <= g.e) return g.os + (t - g.s) / speedOf(g)
  return null
}

export function outToSrc(t: number, segs: OutSeg[]): number {
  for (const g of segs) if (t >= g.os && t <= g.oe) return g.s + (t - g.os) * speedOf(g)
  return segs.length ? segs[segs.length - 1].e : t
}

/** kept words that land inside a segment, with output times */
export function outWords(words: Word[], segs: OutSeg[]): OutWord[] {
  const out: OutWord[] = []
  for (const w of words) {
    if (!w.kept) continue
    const os = srcToOut(w.s, segs)
    if (os == null) continue
    const g = segs.find((x) => w.s >= x.s && w.s <= x.e)!
    out.push({ ...w, os, oe: os + (w.e - w.s) / speedOf(g) })
  }
  return out.sort((a, b) => a.os - b.os)  // a remix plays shots in another order than they were filmed
}

const PAUSE = 0.35, FILLERS = new Set(['um', 'uh', 'umm', 'uhh', 'er', 'erm', 'ah', 'hmm', 'mm'])  // cuts.py, caption_track.py

/** the export's captions (caption_track.word_cues): a line ends at a pause, a sentence end, a cut or a jump to another shot */
export function buildCues(ow: OutWord[], maxWords: number, dropFillers = false): Cue[] {
  const lines: OutWord[][] = []
  ow.forEach((w, k) => {
    const b = ow[k - 1]
    if (!b || w.i !== b.i + 1 || w.s - b.e > PAUSE || w.os - b.oe > PAUSE || w.os - b.oe < -0.05 || /[.?!]\s*$/.test(b.w)) lines.push([])
    lines[lines.length - 1].push(w)
  })
  const cues: Cue[] = []
  for (const line of lines) for (let i = 0; i < line.length; i += maxWords) {
    const g = line.slice(i, i + maxWords).map((w) => ({ ...w, w: w.w.replace(/[^\p{L}\p{N}_'%$&-]/gu, '') }))
      .filter((w) => w.w && !(dropFillers && FILLERS.has(w.w.toLowerCase())))
    if (g.length) cues.push({ s: g[0].os, e: g[g.length - 1].oe, text: g.map((w) => w.w).join(' '), at: g.map((w) => w.os) })
  }
  cues.forEach((c, k) => { const n = cues[k + 1]; if (n && n.s - c.e < 0.3) c.e = n.s })
  return cues
}

/**
 * "best take" words: for every run of cut retake words, the next run of the
 * same length of kept words is the take that survived.
 */
export function bestTakes(words: Word[]): Set<number> {
  const best = new Set<number>()
  for (let i = 0; i < words.length; i++) {
    if (words[i].reason !== 'retake' || words[i - 1]?.reason === 'retake') continue
    let n = 0
    let j = i
    while (j < words.length && words[j].reason === 'retake') { n++; j++ }
    for (let k = j, got = 0; k < words.length && got < n; k++) {
      if (words[k].kept) { best.add(words[k].i); got++ }
      else if (got > 0) break
    }
  }
  return best
}

/** map each keyword to the kept word index closest to its output time */
export function keywordWords(kws: Keyword[] | undefined, ow: OutWord[]): Map<number, Keyword> {
  const m = new Map<number, Keyword>()
  if (!kws) return m
  for (const k of kws) {
    const target = k.word.toLowerCase().replace(/[^a-z0-9']/g, '')
    let bestW: OutWord | null = null
    for (const w of ow) {
      if (w.w.toLowerCase().replace(/[^a-z0-9']/g, '') !== target) continue
      if (!bestW || Math.abs(w.os - k.at) < Math.abs(bestW.os - k.at)) bestW = w
    }
    if (bestW) m.set(bestW.i, k)
  }
  return m
}

export function fmt(t: number) {
  if (!isFinite(t) || t < 0) t = 0
  const m = Math.floor(t / 60)
  const s = t - m * 60
  return `${String(m).padStart(2, '0')}:${s.toFixed(1).padStart(4, '0')}`
}

export function fmtShort(t: number) {
  const m = Math.floor(t / 60)
  return `${m}:${String(Math.floor(t % 60)).padStart(2, '0')}`
}

export const seqName = (p: Project) => p.sequences?.find((s) => s.id === p.active_sequence)?.name ?? 'Sequence 01'
/** made from clips and a prompt (server/remix.py), also while its first build is still joining them */
export const isRemix = (p: Project) => !!(p.clips || p.remix_job)
export const isBusy = (p: Project | null) => p?.status === 'processing' || p?.status === 'rendering'

export const REASONS: Record<string, string> = {
  unused: 'Not in this edit',
  filler: 'Filler',
  retake: 'Retake',
  false_start: 'False start',
  silence: 'Silence',
  user: 'Cut by you',
  'outside short': 'Outside short',
}

/** premiere-style timecode, 00:00:12:04 at the given fps */
export function fmtTC(t: number, fps = 30) {
  if (!isFinite(t) || t < 0) t = 0
  const f = Math.floor(t * fps + 1e-6)
  const ff = f % fps
  const s = Math.floor(f / fps)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}:${p(ff)}`
}

export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export const fmtBytes = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`)

export const SEQ_DEFAULT: Required<SeqSettings> = { w: 1080, h: 1920, fps: 30, sample_rate: 48000, scale: 1, x: 0, y: 0, punch_ins: true }
/** the active sequence's frame and rates, defaults when unset */
export const seqSettings = (p: Project): Required<SeqSettings> => ({ ...SEQ_DEFAULT, ...(p.sequence_settings ?? {}) })
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)
export const aspect = (w: number, h: number) => { const g = gcd(w, h) || 1; return `${w / g}:${h / g}` }

/** clips with clip i cut in two at output time t (same look, second half loses the headline), or null if t is within 0.1 s of an edge */
export function splitAt(segments: Segment[], segs: OutSeg[], i: number, t: number): Segment[] | null {
  const g = segs[i]
  if (!g) return null
  const src = g.s + (Math.min(g.oe, Math.max(g.os, t)) - g.os) * speedOf(g)
  if (src - g.s < 0.1 || g.e - src < 0.1) return null
  const at = +src.toFixed(3)
  return segments.flatMap((s, j) => (j === i ? [{ ...s, e: at }, { ...s, s: at, title: undefined }] : [s]))
}

/** rough css preview of segments[].effects (mock and live preview only; the render uses render.py EFFECTS) */
export const FX_CSS: Record<Effect, string> = {
  blur: 'blur(6px)', vignette: 'brightness(0.95)', sharpen: 'contrast(1.08)', bw: 'grayscale(1)',
  warm: 'sepia(0.25) saturate(1.1)', cool: 'hue-rotate(-12deg) saturate(0.9)', film: 'sepia(0.2) contrast(1.06) saturate(0.85)',
}

/** remove output range [a, b] from the sequence and close the gap (extract / ripple delete). null if nothing would be left */
export function extractRange(segments: Segment[], segs: OutSeg[], a: number, b: number): Segment[] | null {
  if (b - a < 0.01) return null
  const out = segs.flatMap((g, j) => {
    const sp = speedOf(g), s = segments[j]
    if (g.oe <= a || g.os >= b) return [s]
    const keep: Segment[] = []
    if (g.os < a) keep.push({ ...s, e: +(g.s + (a - g.os) * sp).toFixed(3) })
    if (g.oe > b) keep.push({ ...s, s: +(g.s + (b - g.os) * sp).toFixed(3), ...(g.os < a ? { title: undefined } : {}) })
    return keep.filter((k) => k.e - k.s >= 0.05)
  })
  return out.length ? out : null
}

/** simple takes (one untrimmed clip at 100%, nothing rendered on top but plain titles) preview live from the original
 * recording, placed like the render does (Player and the Export preview). cur: in-progress transform values. */
export function isDirect(p: Project) {
  const one = p.segments.length === 1 ? p.segments[0] : null
  return !!p.source && !!one && one.s === 0 && (one.speed ?? 1) === 1 && !p.captions.enabled && !(p.broll ?? []).length
    && !(p.sfx ?? []).length && !p.music?.track && (p.titles ?? []).every((t) => t.style === 'plain')
}
export function directStyle(p: Project, cur?: Partial<Segment>): React.CSSProperties | undefined {
  return isDirect(p) ? segStyle(p, p.segments[0], cur) : undefined
}
/** the source video placed in the frame like the render places clip g (live player). cur: in-progress transform values */
export function segStyle(p: Project, seg: Segment, cur?: Partial<Segment>): React.CSSProperties {
  const ss = seqSettings(p), g = { ...seg, ...(cur ?? {}) }, sw = p.source!.width, sh = p.source!.height
  const { x: px, y: py, w, h } = pictureBox(p, seg.s)  // joined clips share one canvas: place this clip's picture, clip the rest away
  const base = (g.fit === 'fit' ? Math.min : Math.max)(ss.w / w, ss.h / h) * (g.scale ?? 1) * (ss.punch_ins ? g.zoom ?? 1 : 1) * ss.scale
  return { position: 'absolute', width: `${(sw * base / ss.w) * 100}%`, height: `${(sh * base / ss.h) * 100}%`, maxWidth: 'none',
    left: `calc(50% + ${(((g.x ?? 0) + ss.x + (sw / 2 - px - w / 2) * base) / ss.w) * 100}%)`, top: `calc(50% + ${(((g.y ?? 0) + ss.y + (sh / 2 - py - h / 2) * base) / ss.h) * 100}%)`,
    ...(w === sw && h === sh ? {} : { clipPath: `inset(${(py / sh) * 100}% ${(1 - (px + w) / sw) * 100}% ${(1 - (py + h) / sh) * 100}% ${(px / sw) * 100}%)`, transformOrigin: `${((px + w / 2) / sw) * 100}% ${((py + h / 2) / sh) * 100}%` }),
    transform: `translate(-50%, -50%) rotate(${g.rotation ?? 0}deg)`, objectFit: 'fill', opacity: p.hidden?.includes('v1') ? 0 : g.opacity ?? 1,
    filter: `saturate(${g.saturation ?? 1}) sepia(${Math.max(0, g.temperature ?? 0) / 300}) ${(g.effects ?? []).map((e) => FX_CSS[e]).join(' ')}` }
}
export const directSrc = (p: Project) => `/media/${p.id}/${p.source!.file}`

/** where the picture sits in the source at second t: the clip's own spot when several share one joined source */
export const pictureBox = (p: Project, t: number) =>
  p.clips?.find((c) => t >= c.s && t < c.e) ?? { x: 0, y: 0, w: p.source!.width, h: p.source!.height }
/** the slice of the source an own footage cutaway shows (render.cutaway_box), as the style of a <video> filling the frame */
export function cutawayStyle(p: Project, b: BrollClip): React.CSSProperties {
  const ss = seqSettings(p), c = pictureBox(p, b.src! + b.dur / 2), sw = p.source!.width, sh = p.source!.height
  const w = Math.min(c.w, (c.h * ss.w) / ss.h), h = Math.min(c.h, (c.w * ss.h) / ss.w)
  const x = c.x + Math.min(c.w - w, Math.max(0, (b.focus ?? 0.5) * c.w - w / 2)), y = c.y + (c.h - h) / 2
  return { position: 'absolute', maxWidth: 'none', width: `${(sw / w) * 100}%`, height: `${(sh / h) * 100}%`, left: `${(-x / w) * 100}%`, top: `${(-y / h) * 100}%`, objectFit: 'fill' }
}
