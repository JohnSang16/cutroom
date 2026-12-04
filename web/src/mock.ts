// fake backend used with ?mock=1 or when the api is unreachable
import type { BrollItem, Keyword, Project, ProjectSummary, Reason, Segment, Status, Step, Track, Word } from './api'
import { outSegments, outWords } from './edl'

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
  return segs.map((g, i) => ({ ...g, zoom: i % 2 ? 1.12 : 1 }))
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
  { slug: 'graze-the-roof', title: 'graze the roof', mood: 'upbeat', file: 'graze-the-roof.mp3', url: '' },
  { slug: 'low-tide', title: 'low tide', mood: 'chill', file: 'low-tide.mp3', url: '' },
  { slug: 'paper-planes', title: 'paper planes', mood: 'hopeful', file: 'paper-planes.mp3', url: '' },
  { slug: 'night-drive', title: 'night drive', mood: 'moody', file: 'night-drive.mp3', url: '' },
  { slug: 'glass-hours', title: 'glass hours', mood: 'cinematic', file: 'glass-hours.mp3', url: '' },
  { slug: 'small-wins', title: 'small wins', mood: 'upbeat', file: 'small-wins.mp3', url: '' },
  { slug: 'soft-focus', title: 'soft focus', mood: 'chill', file: 'soft-focus.mp3', url: '' },
]

const BROLL_FILES: [string, number][] = [
  ['lifestyle/deadlift.mov', 18], ['lifestyle/coffee.jpg', 32], ['lifestyle/headphones.jpg', 200],
  ['screen/editor-ui.png', 220], ['screen/terminal.mov', 150], ['screen/cover-grid.png', 280],
  ['travel/tokyo-night.jpg', 330], ['travel/train.mov', 190],
]

function thumb(label: string, hue: number) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="200" viewBox="0 0 160 200">
<defs><radialGradient id="g" cx="35%" cy="30%" r="90%"><stop offset="0" stop-color="hsl(${hue},38%,34%)"/><stop offset="1" stop-color="hsl(${hue},30%,9%)"/></radialGradient></defs>
<rect width="160" height="200" fill="url(#g)"/><circle cx="112" cy="58" r="26" fill="hsla(${hue},60%,75%,.18)"/>
<path d="M0 160 L50 110 L90 140 L120 115 L160 150 L160 200 L0 200Z" fill="hsla(${hue},40%,4%,.55)"/>
<text x="12" y="188" font-family="-apple-system,Helvetica" font-size="11" fill="rgba(255,255,255,.55)">${label}</text></svg>`
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg)
}

const BROLL: BrollItem[] = BROLL_FILES.map(([file, hue]) => ({
  file, folder: file.split('/')[0], kind: /\.(mov|mp4)$/.test(file) ? 'video' : 'image',
  url: thumb(file.split('/')[1].replace(/\.\w+$/, ''), hue),
}))

export function mockCover(title: string, id: string) {
  const hue = [...id].reduce((a, c) => a + c.charCodeAt(0), 0) % 360
  const lines = title.toUpperCase().split(' ').reduce<string[]>((acc, w) => {
    const last = acc[acc.length - 1]
    if (last && (last + ' ' + w).length <= 13) acc[acc.length - 1] = last + ' ' + w
    else acc.push(w)
    return acc
  }, [])
  const text = lines.map((l, i) => `<text x="90" y="${232 + i * 23}" text-anchor="middle" font-family="-apple-system,Helvetica" font-weight="800" font-size="19" fill="#fff" stroke="#000" stroke-width="4" paint-order="stroke">${l.replace(/&/g, '&amp;')}</text>`).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="320" viewBox="0 0 180 320">
<defs><radialGradient id="g" cx="50%" cy="35%" r="75%"><stop offset="0" stop-color="hsl(${hue},28%,30%)"/><stop offset="1" stop-color="hsl(${hue},25%,7%)"/></radialGradient></defs>
<rect width="180" height="320" fill="url(#g)"/>
<ellipse cx="90" cy="120" rx="34" ry="42" fill="hsla(${hue},25%,62%,.35)"/>
<path d="M20 320 C25 200 155 200 160 320Z" fill="hsla(${hue},20%,40%,.35)"/>${text}</svg>`
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg)
}

type Mock = Project & { _t0?: number; _renderUntil?: number; _freeze?: boolean }
const store = new Map<string, Mock>()

function makeProject(id: string, name: string, status: Status, daysAgo: number): Mock {
  const words = buildWords()
  const p: Mock = {
    id, name, status, error: null,
    created: new Date(Date.now() - daysAgo * 86400e3).toISOString(),
    steps: STEPS.map((s) => ({ ...s, state: 'done' })),
    source: { file: 'raw.mov', duration: +(words[words.length - 1].e + 1.8).toFixed(1), width: 1080, height: 1920, fps: 30 },
    words, segments: segmentsFrom(words),
    captions: { enabled: true, max_words: 3, style: 'bold', position: 0.68 },
    music: { track: 'graze-the-roof', volume: 0.12, duck: true },
    broll: [{ file: 'lifestyle/headphones.jpg', at: 21.4, dur: 2.5 }, { file: 'screen/terminal.mov', at: 33.2, dur: 2.5 }],
    hook: "here's exactly how i edit every reel with ai.",
    cover: { title: 'how i edit reels with ai', at: 1.2 },
    render: { url: `/media/${id}/out.mp4?v=3`, version: 3, seconds: 41.2 },
    chat: [],
  }
  p.keywords = keywordsFor(p)
  if (status === 'processing') { setProgress(p, 3); p.render = null; p._freeze = true }
  if (status === 'error') { p.error = 'could not find any speech in this take. is the mic on?'; p.render = null; p.words = []; p.segments = []; p.keywords = []; p.broll = []; setProgress(p, 1) }
  return p
}

function setProgress(p: Project, active: number) {
  p.steps = STEPS.map((s, i) => ({ ...s, state: i < active ? 'done' : i === active ? 'active' : 'todo' }))
}

function seed() {
  if (store.size) return
  const state = (new URLSearchParams(location.search).get('state') || 'ready') as Status
  const demo = makeProject('demo', 'day 1 hook test', state === 'processing' || state === 'error' ? state : 'ready', 0)
  if (state === 'rendering') { demo.status = 'rendering'; setProgress(demo, 7); demo._freeze = true }
  if (state === 'ready') demo.chat = [
    { role: 'user', text: 'music too loud at the start' },
    { role: 'assistant', text: 'dropped the music to 8% for the first 6 seconds and kept the duck on, so your hook reads clean. re-rendered as v3.' },
  ]
  store.set('demo', demo)
  const others: [string, string, Status, number, string][] = [
    ['k3d9fa', 'gym vlog cold open', 'ready', 1, 'leg day, no excuses'], ['p0q7ze', 'q&a retakes', 'processing', 1, ''],
    ['m2x8lc', 'product teaser v2', 'ready', 3, 'it edits for you'], ['t5r1ab', 'morning routine', 'ready', 6, '5am, honestly'],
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
  if (p._freeze) return
  if (p.status === 'processing' && p._t0) {
    const i = Math.floor((Date.now() - p._t0) / 1600)
    if (i >= STEPS.length) {
      p.status = 'ready'; setProgress(p, STEPS.length)
      p.render = { url: `/media/${p.id}/out.mp4?v=1`, version: 1, seconds: 38.7 }
    } else setProgress(p, i)
  }
  if (p.status === 'rendering' && p._renderUntil && Date.now() > p._renderUntil) {
    p.status = 'ready'; setProgress(p, STEPS.length)
    const v = (p.render?.version ?? 0) + 1
    p.render = { url: `/media/${p.id}/out.mp4?v=${v}`, version: v, seconds: +(36 + Math.random() * 10).toFixed(1) }
  }
}

function startRender(p: Mock) {
  p.status = 'rendering'; p._freeze = false; p._renderUntil = Date.now() + 2200
  p.steps = STEPS.map((s) => ({ ...s, state: s.key === 'render' ? 'active' : 'done' }))
}

const clone = <T,>(x: T): T => {
  const { _t0, _renderUntil, _freeze, ...rest } = x as Mock
  void _t0; void _renderUntil; void _freeze
  return JSON.parse(JSON.stringify(rest))
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

function chatReply(p: Mock, msg: string): string {
  const m = msg.toLowerCase()
  if (m.includes('music') && /loud|quiet|lower|down/.test(m)) {
    p.music.volume = +Math.max(0.04, p.music.volume - 0.04).toFixed(2)
    return `turned the music down to ${Math.round(p.music.volume * 100)}% and kept it ducked under your voice.`
  }
  const n = m.match(/(\d)\s*words?/)
  if (m.includes('caption') && n) {
    p.captions.max_words = Math.min(4, Math.max(1, +n[1]))
    return `captions now show ${p.captions.max_words} word${p.captions.max_words > 1 ? 's' : ''} at a time.`
  }
  if (m.includes('ramble') || m.includes('cut')) {
    const start = p.words.findIndex((w) => w.w === 'because')
    let n = 0
    for (let i = start; i >= 0 && i < p.words.length && n < 7; i++, n++) Object.assign(p.words[i], { kept: false, reason: 'user' })
    p.segments = segmentsFrom(p.words)
    return 'cut "because the second take is almost always better", the point lands without it. saved about 2.4s.'
  }
  return 'got it. i tightened the pacing a touch and re-rendered.'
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
        duration: x.render ? outSegments(x.segments).at(-1)?.oe : undefined,
      }
    })
  }
  if (method === 'GET' && path === '/api/music') return TRACKS
  if (method === 'GET' && path === '/api/broll') return BROLL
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

  if (method === 'GET') { tick(p); return clone(p) }
  if (method === 'DELETE') { store.delete(p.id); return { ok: true } }
  if (method === 'PATCH') {
    const b = body as Partial<Project>
    Object.assign(p, b)
    if (b.words) { p.segments = segmentsFrom(p.words); p.keywords = keywordsFor(p) }
    if (Object.keys(b).some((k) => k !== 'name')) startRender(p)
    return clone(p)
  }
  if (method === 'POST' && path.endsWith('/chat')) {
    const msg = (body as { message: string }).message
    await wait(1400)
    const reply = chatReply(p, msg)
    p.chat.push({ role: 'user', text: msg }, { role: 'assistant', text: reply })
    startRender(p)
    return clone(p)
  }
  if (method === 'POST' && path.endsWith('/render')) { startRender(p); return clone(p) }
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
