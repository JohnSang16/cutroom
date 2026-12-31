// fake backend used with ?mock=1 or when the api is unreachable
import type { StyleSheet, BrollItem, ExportBody, ExportPreset, EditType, ExportRecord, FsEntry, ImportSettings, Keyword, Place, Project, ProjectSummary, Reason, Recipe, Segment, SfxItem, Short, Status, Step, Study, Track, Word } from './api'
import { buildCues, outSegments, outWords } from './edl'
import frame from './assets/frame.jpg'
import thumb2 from './assets/thumb2.jpg'
import thumb3 from './assets/thumb3.jpg'

export const MOCK_FRAME = frame
const PHOTOS = [frame, thumb2, thumb3]
const STYLE_SHEETS: StyleSheet[] = [
  { name: 'fast-vlog', knobs: { max_words: 1, style: 'punchy', position: 0.52 } },
  { name: 'pov', knobs: { max_words: 4, style: 'regular', position: 0.65 } },
  { name: 'cozy-build', knobs: { max_words: 2, style: 'pixel', position: 0.28 } },
]

const STEPS: Step[] = [
  { key: 'copy', label: 'copying your video' },
  { key: 'listen', label: 'listening to your video' },
  { key: 'takes', label: 'picking your best takes' },
  { key: 'captions', label: 'adding subtitles' },
  { key: 'music', label: 'adding music' },
  { key: 'broll', label: 'adding pictures' },
  { key: 'cover', label: 'making your cover' },
  { key: 'render', label: 'putting it all together' },
]

// [r ...] retake, [s ...] false start, um/uh are fillers, | is a long pause
const SCRIPT = `okay so um [r here's how i,] here's exactly how i edit every reel with ai. |
[r i used to spend like three hours,] uh, i used to spend three hours on a single sixty second video. |
cutting the ums, cutting the retakes, finding music, um, all of it. |
now i just drop the raw take in, the whole thing, retakes and all, |
and it listens, picks my best takes, and adds captions. |
[r so the first thing it does is,] uh, so the first thing it does is transcribe every word with timestamps. |
[s then it,] um, then it looks for phrases i said twice and keeps the later one, because the second take is almost always better. |
music gets picked by mood and ducked under my voice so you can actually hear me. |
and if something's off i just type a note, like music too loud at the start, and it re-renders. |
that's it. | follow for part two where [s i,] uh, where i show you the cover generator.`

function buildWords(): Word[] {
  const words: Word[] = []
  let t = 0.75
  let mode: Reason | null = null
  for (const raw of SCRIPT.split(/\s+/)) {
    if (raw === '|') { t += 1.3; continue }
    let tok = raw
    if (tok.startsWith('[r')) { mode = 'retake'; continue }
    if (tok.startsWith('[s')) { mode = 'false_start'; continue }
    const closes = tok.endsWith(']')
    if (closes) tok = tok.slice(0, -1)
    const clean = tok.replace(/[.,]/g, '')
    const filler = clean === 'um' || clean === 'uh'
    const dur = filler ? 0.42 : Math.min(0.5, 0.14 + clean.length * 0.04)
    const reason: Reason | null = filler ? 'filler' : mode
    words.push({ i: words.length, w: clean, s: +t.toFixed(2), e: +(t + dur).toFixed(2), kept: !reason, reason })
    t += dur + 0.07
    if (/,$/.test(tok)) t += 0.22
    if (/\.$/.test(tok)) t += 0.4
    if (closes) { mode = null; t += 0.55 }
  }
  return words
}

export function segmentsFrom(words: Word[]): Segment[] {
  const segs: Segment[] = []
  let cur: Segment | null = null
  let prevE = -1
  for (const w of words) {
    if (!w.kept) { if (cur) { segs.push(cur); cur = null } continue }
    if (cur && w.s - prevE <= 0.35) cur.e = +(w.e + 0.12).toFixed(2)
    else {
      if (cur) segs.push(cur)
      cur = { s: +Math.max(0, w.s - 0.05).toFixed(2), e: +(w.e + 0.12).toFixed(2), zoom: 1 }
    }
    prevE = w.e
  }
  if (cur) segs.push(cur)
  return segs.map((g, i) => ({ ...g, zoom: 1, layout: i % 4 === 3 ? 'split' : 'full' }))
}

const KEYWORD_LIST: [string, string | false][] = [
  ['hours', false], ['music', 'lifestyle/headphones.jpg'], ['captions', 'screen/editor-ui.png'],
  ['timestamps', 'screen/terminal.mov'], ['voice', false], ['note', false], ['cover', 'screen/cover-grid.png'],
]

function keywordsFor(p: Project): Keyword[] {
  const ow = outWords(p.words, outSegments(p.segments))
  return KEYWORD_LIST.flatMap(([word, matched]) => {
    const w = ow.find((x) => x.w === word)
    return w ? [{ at: +w.os.toFixed(2), word, matched }] : []
  })
}

const TRACKS: Track[] = [
  { slug: 'graze-the-roof', title: 'graze the roof', artist: 'plants vs zombies', mood: 'upbeat', file: 'graze-the-roof.mp3', url: '', kind: 'song' },
  { slug: 'sweater-weather', title: 'sweater weather', artist: 'the neighbourhood', mood: 'chill', url: null, ig_search: 'sweater weather the neighbourhood', source: 'reference', kind: 'song' },
  { slug: 'night-drive', title: 'night drive', mood: 'cinematic', file: 'night-drive.mp3', url: '', kind: 'song' },
  { slug: 'low-tide', title: 'low tide', mood: 'chill', file: 'low-tide.mp3', url: '', kind: 'stock' },
  { slug: 'paper-planes', title: 'paper planes', mood: 'inspiring', file: 'paper-planes.mp3', url: '', kind: 'stock' },
  { slug: 'glass-hours', title: 'glass hours', mood: 'cinematic', file: 'glass-hours.mp3', url: '', kind: 'stock' },
  { slug: 'small-wins', title: 'small wins', mood: 'upbeat', file: 'small-wins.mp3', url: '', kind: 'stock' },
  { slug: 'soft-focus', title: 'soft focus', mood: 'chill', file: 'soft-focus.mp3', url: '', kind: 'stock' },
]

const SFX: SfxItem[] = ([
  ['whoosh', 'transition', 'whoosh', -21], ['swipe', 'transition', 'whoosh', -22], ['boom', 'meme', 'meme', -12], ['bruh', 'meme', 'meme', -14],
  ['hit', 'popup', 'impact', -16], ['riser', 'suspense', 'riser', -20], ['click', 'popup', 'ui', -24], ['ding', 'reward', 'reward', -18], ['register', 'money', 'reward', -17],
] as const).map(([name, category, role, lufs]) => ({ name, category, role, lufs, file: `${category}/${name}.wav`, url: '' }))

// a fake home dir for the import browser
const HOME = '/Users/you'
const FS: Record<string, FsEntry[]> = {}
const dir = (path: string, names: string[]) => (FS[path] = names.map((n, i): FsEntry => {
  const isDir = !/\.\w+$/.test(n)
  const audio = /\.(mp3|m4a|wav)$/.test(n)
  return { name: n, path: `${path}/${n}`, kind: isDir ? 'dir' : audio ? 'audio' : 'video', size: isDir ? undefined : (40 + i * 37) * 1e6, mtime: Date.now() / 1000 - i * 86400, duration: isDir ? null : 60 * (8 + ((i * 13) % 50)) + i * 7 }
}))
dir(HOME, ['Desktop', 'Documents', 'Downloads', 'Movies', 'Music', 'Pictures'])
dir(`${HOME}/Downloads`, ['videos', 'recording 2026-11-30.mov', 'voice memo.m4a'])
dir(`${HOME}/Downloads/videos`, ['2026-10-02 16-33-08.mov', '2026-10-03 18-52-10.mov', '2026-10-04 21-09-07.mov', '2026-10-05 23-01-12.mov',
  '2026-10-07 01-23-42.mov', '2026-10-07 22-30-38.mov', '2026-10-08 04-43-12.mov', '2026-10-08 15-12-11.mov', '2026-10-09 09-02-55.mov', '2026-10-10 20-14-30.mov'])
dir(`${HOME}/Movies`, ['cutroom', 'day 41 raw.mov', 'day 40 raw.mov'])
dir(`${HOME}/Movies/cutroom`, [])
dir(`${HOME}/Desktop`, ['screen recording 2026-12-04.mov'])
for (const d of ['Documents', 'Music', 'Pictures']) dir(`${HOME}/${d}`, [])
const PLACES: Place[] = [
  ...['Home', 'Desktop', 'Documents', 'Downloads', 'Movies', 'Pictures'].map((n): Place => ({ name: n, path: n === 'Home' ? HOME : `${HOME}/${n}`, group: 'local' })),
  { name: 'Google Drive', path: `${HOME}/Library/CloudStorage/GoogleDrive`, group: 'cloud' },
  { name: 'OneDrive', path: `${HOME}/Library/CloudStorage/OneDrive`, group: 'cloud' },
]
dir(`${HOME}/Library/CloudStorage/GoogleDrive`, ['takes'])
dir(`${HOME}/Library/CloudStorage/GoogleDrive/takes`, ['hook test a.mov', 'hook test b.mov'])
dir(`${HOME}/Library/CloudStorage/OneDrive`, [])
export const mockThumb = (path: string) => PHOTOS[[...path].reduce((a, c) => a + c.charCodeAt(0), 0) % PHOTOS.length]

const RECIPE: Recipe = {
  cuts: [1.2, 2.9, 4.1, 6.0, 7.4, 9.8, 11.1, 13.6, 15.0, 17.2, 19.9, 21.3],
  punch_ins: [{ at: 4.1, zoom: 1.15 }, { at: 9.8, zoom: 1.2 }, { at: 15.0, zoom: 1.15 }],
  sfx: [{ at: 4.13, role: 'whoosh', level_db: -12 }, { at: 9.83, role: 'impact', level_db: -8 }, { at: 15.03, role: 'ui', level_db: -14 }],
  music: { bpm: 118, level_db: -18 }, captions: { max_words: 2, style: 'bold', case: 'upper', animation: 'pop' },
}
const STUDIES: Study[] = [
  { id: 'st41a', url: 'https://www.instagram.com/reel/abc', created: new Date(Date.now() - 2 * 86400e3).toISOString(), status: 'ready', title: 'how i got 3 offers', creator: 'sajjaad', duration: 34, hook: 'nobody tells you this about internships', topic: 'career' },
  { id: 'st41b', url: 'https://www.tiktok.com/@x/video/1', created: new Date(Date.now() - 5 * 86400e3).toISOString(), status: 'partial', title: 'day in my life swe', creator: 'avani', duration: 52, hook: null, topic: 'vlog', error: 'claude is off, transcript and frames saved' },
]

export const mockBrollUrl = (file: string) => BROLL.find((b) => b.file === file)?.url ?? thumb2

const BROLL_FILES: [string, number][] = [
  ['lifestyle/deadlift.mov', 205], ['lifestyle/coffee.jpg', 28], ['lifestyle/headphones.jpg', 215],
  ['screen/editor-ui.png', 222], ['screen/terminal.mov', 190], ['screen/cover-grid.png', 230],
  ['travel/tokyo-night.jpg', 236], ['travel/train.mov', 200],
]


const BROLL: BrollItem[] = BROLL_FILES.map(([file], i) => ({
  file, folder: file.split('/')[0], kind: /\.(mov|mp4)$/.test(file) ? 'video' : 'image',
  url: PHOTOS[(i % 2) + 1],
}))

export function mockCover(_title: string, id: string) {
  if (id === 'demo') return frame
  return PHOTOS[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % PHOTOS.length]
}

type Snap = Partial<Project>
type Mock = Project & {
  _t0?: number; _renderStart?: number; _freeze?: boolean
  _undo: { label: string; snap: Snap }[]; _redo: { label: string; snap: Snap }[]; _snaps: Record<string, Snap>; _seqN: number
}
const store = new Map<string, Mock>()
const RENDER_MS = 3500

const EDL = ['words', 'segments', 'titles', 'captions', 'music', 'audio', 'sfx', 'broll', 'cover', 'hook', 'style_sheet', 'keywords', 'approved_variant', 'edit_type', 'sequence_settings'] as const
const LABELS: Record<string, string> = { audio: 'clean voice', words: 'cut words', segments: 'clips', captions: 'captions', music: 'music', sfx: 'sound effects', broll: 'b-roll', cover: 'cover', style_sheet: 'style', titles: 'titles', edit_type: 'edit type', sequence_settings: 'sequence settings' }
const snap = (p: Project, render = false): Snap =>
  JSON.parse(JSON.stringify(Object.fromEntries([...EDL, ...(render ? ['render'] : [])].map((k) => [k, p[k as keyof Project]]))))

function pushUndo(p: Mock, label: string) {
  p._undo.push({ label, snap: snap(p) })
  if (p._undo.length > 50) p._undo.shift()
  p._redo = []
}
function history(p: Mock, dir: 'undo' | 'redo') {
  const [from, to] = dir === 'undo' ? [p._undo, p._redo] : [p._redo, p._undo]
  const h = from.pop()
  if (!h) throw new Error(`Nothing to ${dir}`)
  to.push({ label: h.label, snap: snap(p) })
  Object.assign(p, h.snap)
  startRender(p)
}
function loadSeq(p: Mock, sid: string) {
  p._snaps[p.active_sequence!] = snap(p, true)
  Object.assign(p, p._snaps[sid])
  p.active_sequence = sid
  p._undo = []; p._redo = []
}

function newSeq(p: Mock, name?: string, from = p.active_sequence!) {
  const id = `s${++p._seqN}`
  const now = new Date().toISOString()
  p.sequences!.push({ id, name: name || `Sequence ${String(p._seqN).padStart(2, '0')}`, created: now, updated: now })
  p._snaps[p.active_sequence!] = snap(p, true)
  p._snaps[id] = JSON.parse(JSON.stringify(p._snaps[from]))
  loadSeq(p, id)
}

/** two clips from the demo script, snapped to word edges like the server does */
function mockShorts(p: Project): Short[] {
  const ws = p.words.filter((w) => w.kept || w.reason === 'outside short')
  if (ws.length < 20) return []
  const pick = (a: number, b: number, title: string, hook: string, why: string, score: number): Short => {
    const i0 = ws.findIndex((w) => w.s >= a)
    let i1 = ws.length - 1
    while (i1 > i0 && ws[i1].e > b) i1--
    return { start: ws[i0].s, end: ws[i1].e, i0: ws[i0].i, i1: ws[i1].i, title, hook, why, score }
  }
  const end = ws.at(-1)!.e
  return [
    pick(0, end * 0.5, 'How I edit with AI', "here's exactly how i edit every reel with ai", 'Opens on the claim and pays it off with the three hour comparison.', 8),
    pick(end * 0.5, end, 'It keeps my best take', 'so the first thing it does', 'Self contained walkthrough of the retake logic, ends on a clear result.', 6),
  ]
}

export const PRESETS: ExportPreset[] = ([
  ['reels', 'Instagram Reels', 1080, 1920, '9:16', 'h264', null, 'mp4', 10],
  ['tiktok', 'TikTok', 1080, 1920, '9:16', 'h264', null, 'mp4', 10],
  ['shorts', 'YouTube Shorts', 1080, 1920, '9:16', 'h264', null, 'mp4', 10],
  ['feed', 'Feed post 4:5', 1080, 1350, '4:5', 'h264', 'blur', 'mp4', 8],
  ['square', 'Square 1:1', 1080, 1080, '1:1', 'h264', 'blur', 'mp4', 7],
  ['landscape', 'Landscape 16:9', 1920, 1080, '16:9', 'h264', 'blur', 'mp4', 10],
  ['uhd', '4K vertical', 2160, 3840, '9:16', 'hevc', null, 'mp4', 30],
  ['small', 'Small share', 720, 1280, '9:16', 'h264', null, 'mp4', 1.1],
  ['master', 'Master ProRes', 1080, 1920, '9:16', 'prores', null, 'mov', 145],
  ['audio', 'Audio only', null, null, null, 'aac', null, 'm4a', 0.19],
] as const).map(([key, label, w, h, aspect, codec, fit, ext, est_mbps]) => ({ key, label, w, h, aspect, codec, fit, ext, est_mbps }))
const exStart = new Map<string, number>()
const reelLength = (p: Project) => outSegments(p.segments).at(-1)?.oe ?? 0

function tickExports(p: Mock) {
  const q = p.exports ?? []
  let cur = q.find((e) => e.status === 'running')
  if (!cur) {
    cur = [...q].reverse().find((e) => e.status === 'queued')
    if (!cur) return
    cur.status = 'running'
    exStart.set(cur.id, Date.now())
  }
  const pr = PRESETS.find((x) => x.key === cur.preset)!
  const ms = Math.min(7000, 2500 + pr.est_mbps * 100)
  const f = (Date.now() - exStart.get(cur.id)!) / ms
  if (f < 1) { cur.progress = +f.toFixed(2); return }
  const r = cur.settings.range
  Object.assign(cur, { status: 'done', progress: 1, seconds: +(ms / 1000).toFixed(1), size_bytes: Math.round((pr.est_mbps * 1e6) / 8 * (r ? r.e - r.s : reelLength(p))) })
  tickExports(p)
}

export function mockCaptions(p: Project, ext: 'srt' | 'vtt') {
  const t = (s: number) => new Date(s * 1000).toISOString().slice(11, 23).replace('.', ext === 'srt' ? ',' : '.')
  const body = buildCues(outWords(p.words, outSegments(p.segments)), p.captions.max_words).map((c, i) => `${i + 1}\n${t(c.s)} --> ${t(c.e)}\n${c.text}\n`).join('\n')
  return URL.createObjectURL(new Blob([ext === 'vtt' ? `WEBVTT\n\n${body}` : body], { type: 'text/plain' }))
}

function makeProject(id: string, name: string, status: Status, daysAgo: number): Mock {
  const words = buildWords()
  const p: Mock = {
    id, name, status, error: null,
    created: new Date(Date.now() - daysAgo * 86400e3).toISOString(),
    steps: STEPS.map((s) => ({ ...s, state: 'done' })),
    source: { file: 'raw.mov', duration: +(words[words.length - 1].e + 1.8).toFixed(1), width: 1080, height: 1920, fps: 30 },
    words, segments: segmentsFrom(words),
    titles: [{ at: 0.4, dur: 3.2, text: 'How I edit with AI' }, { at: 24, dur: 3, text: 'The tactical method of writing rehooks' }, { at: 38, dur: 2.4, text: 'RETAKES', behind: true, animation: 'pop' }],
    captions: { enabled: true, max_words: 3, style: 'bold', position: 0.68, active_word: true, highlight: '#ffd400', animation: 'pop' },
    music: { track: 'graze-the-roof', volume: 0.12, duck: true },
    audio: { clean_voice: 'off' },
    broll: [{ file: 'lifestyle/headphones.jpg', at: 21.4, dur: 2.5 }, { file: 'screen/terminal.mov', at: 33.2, dur: 2.5 }],
    sfx: [{ at: 0.43, name: 'whoosh', gain_db: -12 }, { at: 24.03, name: 'hit', gain_db: -8 }, { at: 37.9, name: 'riser', gain_db: -14 }, { at: 46.2, name: 'ding', gain_db: -14 }],
    hook: "here's exactly how i edit every reel with ai.",
    cover: { title: 'how i edit reels with ai', at: 1.2 },
    render: { url: `/media/${id}/out.mp4?v=3`, version: 3, seconds: 41.2 },
    chat: [],
    exports: [], render_progress: null,
    sequences: [{ id: 's1', name: 'Sequence 01', created: new Date().toISOString(), updated: new Date().toISOString() }], active_sequence: 's1',
    _undo: [], _redo: [], _snaps: {}, _seqN: 1,
  }
  p.keywords = keywordsFor(p)
  if (status === 'processing') { setProgress(p, 3); p.render = null; p._freeze = true }
  if (status === 'error') { p.error = 'Couldn’t find any speech in this take. Is the mic on?'; p.render = null; p.words = []; p.segments = []; p.keywords = []; p.broll = []; setProgress(p, 1) }
  return p
}

function setProgress(p: Project, active: number) {
  p.steps = STEPS.map((s, i) => ({ ...s, state: i < active ? 'done' : i === active ? 'active' : 'todo' }))
}

function seed() {
  if (store.size) return
  const state = (new URLSearchParams(location.search).get('state') || 'ready') as Status
  const demo = makeProject('demo', 'day 41 of solving leetcode', state === 'processing' || state === 'error' ? state : 'ready', 0)
  if (state === 'rendering') { demo.status = 'rendering'; setProgress(demo, 7); demo.render_progress = 0.42; demo._freeze = true }
  if (state === 'ready') demo.chat = [
    { role: 'user', text: 'Music is too loud at the start' },
    { role: 'assistant', text: 'Dropped the music to 8% for the first 6 seconds and kept the duck on. Re-rendered as v3.' },
  ]
  store.set('demo', demo)
  const others: [string, string, Status, number, string][] = [
    ['p0q7ze', 'how i study for system design', 'processing', 0.2, ''], ['k3d9fa', 'day 40 of solving leetcode', 'ready', 1, 'day 40'],
    ['m2x8lc', 'three things i wish i knew as a freshman', 'ready', 3, 'freshman me'],
    ['e9w4nv', 'mic test take', 'error', 9, ''],
  ]
  for (const [id, name, st, d, title] of others) {
    const p = makeProject(id, name, st, d)
    if (title) p.cover.title = title
    if (st === 'processing') { p._freeze = false; p._t0 = Date.now() - 4000 }
    store.set(id, p)
  }
}

function tick(p: Mock) {
  tickExports(p)
  if (p._freeze) return
  if (p.status === 'processing' && p._t0) {
    const i = Math.floor((Date.now() - p._t0) / 1600)
    if (i >= STEPS.length) {
      p.status = 'ready'; setProgress(p, STEPS.length)
      p.render = { url: `/media/${p.id}/out.mp4?v=1`, version: 1, seconds: 38.7 }
    } else setProgress(p, i)
  }
  if (p.status === 'rendering' && p._renderStart) p.render_progress = Math.min(0.99, +((Date.now() - p._renderStart) / RENDER_MS).toFixed(2))
  if (p.status === 'rendering' && p._renderStart && Date.now() > p._renderStart + RENDER_MS) {
    p.status = 'ready'; setProgress(p, STEPS.length); p.render_progress = null; p._renderStart = undefined
    const v = (p.render?.version ?? 0) + 1
    p.render = { url: `/media/${p.id}/out.mp4?v=${v}`, version: v, seconds: +(36 + Math.random() * 10).toFixed(1) }
  }
}

function startRender(p: Mock) {
  p.status = 'rendering'; p._freeze = false; p._renderStart = Date.now(); p.render_progress = 0
  p.steps = STEPS.map((s) => ({ ...s, state: s.key === 'render' ? 'active' : 'done' }))
}

const clone = (p: Mock): Project => JSON.parse(JSON.stringify(
  { ...p, can_undo: !!p._undo.length, can_redo: !!p._redo.length, undo_label: p._undo.at(-1)?.label ?? null },
  (k, v) => (k.startsWith('_') ? undefined : v)))
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

function chatReply(p: Mock, msg: string): string {
  const m = msg.toLowerCase()
  if (m.includes('music') && /loud|quiet|lower|down/.test(m)) {
    p.music.volume = +Math.max(0.04, p.music.volume - 0.04).toFixed(2)
    return `Turned the music down to ${Math.round(p.music.volume * 100)}% and kept it ducked under your voice.`
  }
  const n = m.match(/(\d)\s*words?/)
  if (m.includes('caption') && n) {
    p.captions.max_words = Math.min(4, Math.max(1, +n[1]))
    return `Captions now show ${p.captions.max_words} word${p.captions.max_words > 1 ? 's' : ''} at a time.`
  }
  if (m.includes('ramble') || m.includes('cut')) {
    const start = p.words.findIndex((w) => w.w === 'because')
    let n = 0
    for (let i = start; i >= 0 && i < p.words.length && n < 7; i++, n++) Object.assign(p.words[i], { kept: false, reason: 'user' })
    p.segments = segmentsFrom(p.words)
    return 'Cut "because the second take is almost always better". The point lands without it, and it saves about 2.4s.'
  }
  return 'Got it. I tightened the pacing a touch and re-rendered.'
}

export async function mockHandle(method: string, path: string, body: unknown): Promise<unknown> {
  seed()
  await wait(method === 'GET' ? 120 : 260)
  const id = path.match(/^\/api\/projects\/(\w+)/)?.[1]
  const p = id ? store.get(id) : undefined
  if (id && !p) throw new Error('project not found')

  if (method === 'GET' && path === '/api/projects') {
    return [...store.values()].map((x): ProjectSummary => {
      tick(x)
      return {
        id: x.id, name: x.name, status: x.status, created: x.created, render: x.render,
        cover_url: x.render ? mockCover(x.cover.title || x.name, x.id) : null,
        duration: x.render ? (outSegments(x.segments).at(-1)?.oe ?? 0) * (x.id === 'demo' ? 1 : 0.55 + ([...x.id].reduce((a, c) => a + c.charCodeAt(0), 0) % 50) / 100) : undefined,
      }
    })
  }
  if (method === 'GET' && path === '/api/styles') return STYLE_SHEETS
  if (method === 'GET' && path === '/api/music') return TRACKS
  if (method === 'GET' && /^\/api\/music\/[^/]+\/peaks$/.test(path)) {
    const seed = [...path].reduce((a, c) => a + c.charCodeAt(0), 0)
    return { peaks: Array.from({ length: 48 }, (_, i) => Math.round(35 + 55 * Math.abs(Math.sin(seed + i * 0.7) * Math.cos(i * 0.23)))), duration: 60 + (seed % 120) }
  }
  if (method === 'GET' && path === '/api/broll') return BROLL
  if (method === 'GET' && path === '/api/sfx') return SFX
  const [route, qs] = path.split('?')
  const qp = new URLSearchParams(qs ?? '').get('path') || HOME
  if (method === 'GET' && route === '/api/fs/places') return PLACES
  if (method === 'GET' && route === '/api/fs/list') {
    if (!qp.startsWith(HOME)) throw new Error('outside your home folder')
    if (!FS[qp]) throw new Error('folder not found')
    return { path: qp, entries: FS[qp] }
  }
  if (method === 'POST' && path === '/api/projects') {
    const b = body as { path: string; name?: string; settings?: ImportSettings }
    if (!b.path?.startsWith(HOME)) throw new Error('outside your home folder')
    await wait(500)
    const id = Math.random().toString(36).slice(2, 8)
    const np = makeProject(id, b.name || b.path.split('/').pop()!.replace(/\.[^.]+$/, ''), 'processing', 0)
    if (b.settings) { np.captions.enabled = b.settings.captions; np.audio = { clean_voice: b.settings.clean_voice } }
    if (b.settings?.mode !== 'auto') {  // raw: the plain take
      for (const w of np.words) { w.kept = true; w.reason = null }
      np.segments = [{ s: 0, e: np.words.at(-1)?.e ?? 10, zoom: 1 }]
      np.captions.enabled = false; np.music.track = null; np.sfx = []; np.broll = []; np.titles = []; np.variants = []
    }
    np._freeze = false; np._t0 = Date.now(); setProgress(np, 0)
    store.set(id, np)
    return clone(np)
  }
  if (method === 'GET' && path === '/api/studies') return STUDIES
  if (method === 'POST' && path === '/api/study') {
    const st: Study = { id: Math.random().toString(36).slice(2, 8), url: (body as { url: string }).url, created: new Date().toISOString(), status: 'ready', title: 'reel from link', creator: '', duration: 28 }
    await wait(900)
    STUDIES.unshift(st)
    return { id: st.id, status: 'running' }
  }
  const rec = path.match(/^\/api\/study\/(\w+)\/recipe$/)
  if (rec && method === 'POST') {
    const st = STUDIES.find((x) => x.id === rec[1])
    if (!st) throw new Error('study not found')
    await wait(1200)
    st.recipe = RECIPE
    return { ...st, recipe: RECIPE }
  }
  if (method === 'GET' && path === '/api/export/presets') return PRESETS
  if (method === 'POST' && path === '/api/music') {
    const url = (body as { url: string }).url
    const t: Track = { slug: 'from-link-' + TRACKS.length, title: 'track from link', mood: 'custom', file: 'link.mp3', url: '' }
    if (!/^https?:\/\//.test(url)) throw new Error('that does not look like a link')
    await wait(900)
    TRACKS.push(t)
    return t
  }
  if (method === 'POST' && path === '/api/broll') {
    const f = body as FormData
    const file = f.get('file') as File
    const item: BrollItem = { file: `${f.get('folder')}/${file.name}`, folder: String(f.get('folder')), kind: file.type.startsWith('video') ? 'video' : 'image', url: URL.createObjectURL(file) }
    BROLL.push(item)
    return item
  }
  if (!p) throw new Error(`mock: no route for ${method} ${path}`)

  const sub = path.match(/^\/api\/projects\/\w+\/(exports|sequences)(?:\/(\w+))?(?:\/(\w+))?$/)
  if (sub?.[1] === 'exports') {
    const eid = sub[2]
    if (method === 'DELETE') { p.exports = (p.exports ?? []).filter((e) => e.id !== eid); return { ok: true } }
    if (sub[3] === 'reveal') return { ok: true }
    if (!p.render || p.status === 'processing') throw new Error('Nothing to export yet, wait for the first render')
    const b = body as ExportBody
    const seq = p.sequences!.find((s) => s.id === p.active_sequence)!
    const slug = (p.cover.title || p.name).replace(/\W+/g, '-').toLowerCase()
    const add = b.presets.map((key): ExportRecord => {
      const pr = PRESETS.find((x) => x.key === key)!
      const file = b.name ? `${b.name.replace(/\.\w+$/, '')}${b.presets.length > 1 ? `-${key}` : ''}.${pr.ext}` : `${slug}-${key}-v${p.render!.version}.${pr.ext}`
      return {
        id: Math.random().toString(36).slice(2, 8), preset: key, label: pr.label, status: 'queued', progress: 0, url: `/media/${p.id}/exports/${file}`, file,
        size_bytes: 0, seconds: 0, error: null, created: new Date().toISOString(), version: p.render!.version,
        settings: { fit: pr.fit && (b.fit ?? pr.fit), quality: b.quality ?? 'balanced', fps: b.fps ?? 30, range: b.range ?? null, w: pr.w, h: pr.h, codec: pr.codec, sequence: { id: seq.id, name: seq.name } },
      }
    })
    p.exports = [...add.reverse(), ...(p.exports ?? [])]
    tickExports(p)
    return clone(p)
  }
  const shortsRoute = path.match(/^\/api\/projects\/\w+\/shorts(?:\/(\d+)\/sequence)?$/)
  if (shortsRoute && method === 'POST') {
    if (shortsRoute[1] === undefined) {
      await wait(1800)
      p.shorts = mockShorts(p)
      return clone(p)
    }
    const c = p.shorts?.[+shortsRoute[1]]
    if (!c) throw new Error('not found')
    if (p.status === 'rendering' || p.status === 'processing') throw new Error('wait for the render to finish')
    newSeq(p, c.title)
    pushUndo(p, 'short')
    for (const w of p.words) {
      if (w.reason === 'outside short') Object.assign(w, { kept: true, reason: null })
      if (w.kept && (w.e <= c.start || w.s >= c.end)) Object.assign(w, { kept: false, reason: 'outside short' })
    }
    p.segments = segmentsFrom(p.words); p.keywords = keywordsFor(p); p.hook = c.hook; p.cover = { ...p.cover, title: c.title.toLowerCase() }
    startRender(p)
    return clone(p)
  }
  if (sub?.[1] === 'sequences') {
    const seqs = p.sequences!
    const sid = sub[2]
    if (!sid) {
      newSeq(p, (body as { name?: string }).name, (body as { from?: string }).from)
      return clone(p)
    }
    if (!seqs.some((s) => s.id === sid)) throw new Error('sequence not found')
    if (method === 'PATCH') { seqs.find((s) => s.id === sid)!.name = (body as { name: string }).name; return clone(p) }
    if (method === 'DELETE') {
      if (seqs.length === 1) throw new Error('Can’t delete the last sequence')
      if (sid === p.active_sequence) loadSeq(p, seqs.find((s) => s.id !== sid)!.id)
      p.sequences = seqs.filter((s) => s.id !== sid)
      delete p._snaps[sid]
      return clone(p)
    }
    if (sid !== p.active_sequence) loadSeq(p, sid)
    return clone(p)
  }

  if (method === 'GET' && path.endsWith('/qc')) return {
    version: p.render?.version ?? null, captions: [{ at: 6.1, code: 'cps', msg: 'cue 4 reads at 24 chars/s (limit 20)' }],
    loudness: p.render ? { lufs: -14.3, tp: -0.8, lra: 5.1, pass: false, checks: [{ id: 'loudness', measured: -14.3, want: '-14 ±1 LUFS', pass: true }, { id: 'true_peak', measured: -0.8, want: '<= -1 dBTP', pass: false }] } : null,
  }
  if (method === 'GET') { tick(p); return clone(p) }
  if (method === 'DELETE') { store.delete(p.id); return { ok: true } }
  if (method === 'PATCH') {
    const keys = Object.keys(body as object).filter((k) => k !== 'name' && k !== 'notes' && k !== 'markers')
    if (keys.length) pushUndo(p, LABELS[keys[0]] ?? keys[0])
    const { style_sheet, ...b } = body as Partial<Project>
    const sheet = STYLE_SHEETS.find((s) => s.name === style_sheet)
    if (sheet) { p.style_sheet = sheet.name; p.captions = { ...p.captions, ...sheet.knobs } }
    Object.assign(p, b)
    if (b.words) { p.segments = segmentsFrom(p.words); p.keywords = keywordsFor(p) }
    if (b.segments) p.segments = p.segments.map(({ effects, ...g }) => (effects?.length ? { ...g, effects } : g))
    if (b.sequence_settings?.punch_ins === false) p.segments = p.segments.map((g) => ({ ...g, zoom: 1 }))
    if (sheet || Object.keys(b).some((k) => k !== 'name' && k !== 'notes' && k !== 'markers')) startRender(p)
    return clone(p)
  }
  if (method === 'POST' && path.endsWith('/auto')) {
    const steps = (body as { steps: string[] }).steps
    const all = steps.includes('all')
    pushUndo(p, steps.length > 1 || all ? 'auto edit' : steps[0])
    await wait(600)
    if (all || steps.includes('cut')) { p.words = buildWords(); p.segments = segmentsFrom(p.words) }
    if (all || steps.includes('captions')) p.captions.enabled = true
    if (all || steps.includes('music')) p.music.track = 'graze-the-roof'
    if (all || steps.includes('punch')) p.segments = p.segments.map((g, i) => ({ ...g, zoom: i % 3 === 2 ? 1.12 : g.zoom }))
    if (all || steps.includes('sfx')) p.sfx = [{ at: 0.4, name: 'whoosh', gain_db: -14 }, { at: 6.2, name: 'hit', gain_db: -12 }]
    startRender(p)
    return clone(p)
  }
  if (method === 'POST' && path.endsWith('/chat')) {
    const msg = (body as { message: string }).message
    await wait(1400)
    pushUndo(p, 'chat edit')
    const reply = chatReply(p, msg)
    p.chat.push({ role: 'user', text: msg }, { role: 'assistant', text: reply })
    startRender(p)
    return clone(p)
  }
  if (method === 'POST' && path.endsWith('/edit-type')) {
    if (p.status === 'processing') throw new Error('project is still processing')
    const type = (body as { type: EditType }).type
    pushUndo(p, 'edit type')
    p.edit_type = { type, source: 'user' }
    p.captions = { ...p.captions, ...(type === 'story' ? { style: 'clean', animation: 'fade', highlight: '#ffffff' } : { style: 'bold', animation: type === 'rebuttal' ? 'bounce' : 'pop' }) }
    startRender(p)
    return clone(p)
  }
  if (method === 'POST' && path.endsWith('/apply-recipe')) {
    const st = STUDIES.find((x) => x.id === (body as { study: string }).study)
    if (!st?.recipe) throw new Error('measure the reference first')
    pushUndo(p, 'recipe')
    const c = st.recipe.captions
    if (c) p.captions = { ...p.captions, ...(c.max_words ? { max_words: c.max_words } : {}), ...(c.style ? { style: c.style } : {}), ...(c.animation ? { animation: c.animation } : {}) }
    p.sfx = outSegments(p.segments).filter((_, i) => i % 3 === 1).map((g, i) => ({ at: +(g.os + 1 / 30).toFixed(3), name: ['whoosh', 'hit', 'click'][i % 3], gain_db: -14 }))
    startRender(p)
    return clone(p)
  }
  if (method === 'POST' && path.endsWith('/render')) { startRender(p); return clone(p) }
  if (method === 'POST' && path.endsWith('/render/cancel')) {
    if (p.status !== 'rendering') throw new Error('Nothing is rendering')
    Object.assign(p, { status: p.render ? 'ready' : 'error', error: p.render ? null : 'Render cancelled', render_progress: null, _renderStart: undefined })
    setProgress(p, STEPS.length)
    return clone(p)
  }
  if (method === 'POST' && (path.endsWith('/undo') || path.endsWith('/redo'))) {
    history(p, path.endsWith('/undo') ? 'undo' : 'redo')
    return clone(p)
  }
  if (method === 'POST' && path.endsWith('/notes/send')) {
    await wait(1400)
    const v = (p.render?.version ?? 0) + 1
    p.notes = (p.notes ?? []).map((n) => (n.status === 'open' ? { ...n, status: 'done', reply: 'Done, have a look in the new version.', version: v } : n))
    startRender(p)
    return clone(p)
  }
  throw new Error(`mock: no route for ${method} ${path}`)
}

export async function mockUpload(file: File, onProgress: (f: number) => void): Promise<Project> {
  seed()
  for (let f = 0; f <= 1; f += 0.05) { onProgress(f); await wait(60) }
  const id = Math.random().toString(36).slice(2, 8)
  const p = makeProject(id, file.name.replace(/\.[^.]+$/, '').toLowerCase(), 'processing', 0)
  p._freeze = false
  p._t0 = Date.now()
  setProgress(p, 0)
  store.set(id, p)
  return clone(p)
}
