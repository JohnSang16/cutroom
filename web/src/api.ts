import { mockBrollUrl, mockCaptions, mockCover, mockHandle, mockThumb, mockUpload } from './mock'

export type Status = 'idle' | 'processing' | 'rendering' | 'ready' | 'error'
export type Reason = 'unused' | 'filler' | 'retake' | 'false_start' | 'silence' | 'user' | 'outside short'
export interface Step { key: string; label: string; state?: 'done' | 'active' | 'todo' }
export interface Word { i: number; w: string; s: number; e: number; kept: boolean; reason: Reason | null }
export type ClipFit = 'fill' | 'fit'
/** clip transform (v3): x/y px offset from center, scale 1 = fill, rotation deg, opacity 0..1 */
export interface SeqSettings { w: number; h: number; fps: number; sample_rate: number; scale?: number; x?: number; y?: number; punch_ins?: boolean }
export interface Segment { s: number; e: number; zoom: number; layout?: 'full' | 'split'; title?: string; x?: number; y?: number; scale?: number; rotation?: number; opacity?: number; fit?: ClipFit; speed?: number; mute?: boolean; why?: string; saturation?: number; temperature?: number; effects?: Effect[] }
export const EFFECTS = ['blur', 'vignette', 'sharpen', 'bw', 'warm', 'cool', 'film'] as const
export type Effect = typeof EFFECTS[number]
export type CaptionAnim = 'none' | 'pop' | 'bounce' | 'fade' | 'karaoke' | 'typewriter' | 'squeeze' | 'stretch' | 'flicker' | 'rise' | 'blur'
export interface Title { at: number; dur: number; text: string; behind?: boolean; style?: 'plain' | 'outline' | 'label'; scale?: number; rotation?: number; x?: number; y?: number; animation?: CaptionAnim }
export interface Captions { enabled: boolean; max_words: number; scale?: number; x?: number; y?: number; rotation?: number; style: string; position: number; active_word?: boolean; highlight?: string; animation?: CaptionAnim; drop_fillers?: boolean }
export type CleanVoice = 'off' | 'light' | 'normal' | 'strong'
export interface Audio { clean_voice: CleanVoice; remove_music?: boolean }
/** a standalone clip found in a long take, times in SOURCE seconds */
export interface Short { start: number; end: number; i0: number; i1: number; title: string; hook: string; why: string; score: number }
export interface Music { track: string | null; volume: number; duck: boolean; start?: number; reference?: Track | null }
export interface SfxCue { at: number; name: string; gain_db: number }
export type SfxRole = 'whoosh' | 'impact' | 'riser' | 'ui' | 'reward' | 'meme'
export interface SfxItem { name: string; category: string; file: string; url: string; role?: SfxRole; lufs?: number }
export interface BrollClip { file: string; at: number; dur: number; in?: number; src?: number; focus?: number }  // src: own footage, from this source second
export interface Render { url: string; version: number; seconds: number; faces?: [number, number[] | null][]; baked?: Partial<Record<'x' | 'y' | 'scale' | 'rotation' | 'opacity', number>>[] }
export interface ChatTurn { role: 'user' | 'assistant'; text: string }
export type NoteTrack = 'video' | 'broll' | 'captions' | 'voice' | 'music' | 'sfx' | 'cover'
export interface Note { id: string; at: number; track: NoteTrack; text: string; status: 'open' | 'done'; reply: string; version: number | null }
export interface Variant {
  id: string; label: string; text: string; hook_words: [number, number]; seconds: number
  score: number | null; pattern: string | null; note: string; render: { url: string | null; version: number | null }
}
export type ExportStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled'
export type Fit = 'crop' | 'blur' | 'face'
export type Quality = 'high' | 'balanced' | 'small'
export interface ExportPreset { key: string; label: string; w: number | null; h: number | null; aspect: string | null; codec: string; fit: Fit | null; ext: string; est_mbps: number }
export interface ExportRecord {
  id: string; preset: string; label: string; status: ExportStatus; progress: number; url: string; file: string
  size_bytes: number; seconds: number; error: string | null; created: string; version: number
  settings: { fit: Fit | null; quality: Quality; fps: number; range: { s: number; e: number } | null; w: number | null; h: number | null; codec: string; sequence?: { id: string; name: string } }
}
export interface ExportBody { presets: string[]; fit?: Fit; quality?: Quality; fps?: number; range?: { s: number; e: number }; dir?: string; name?: string }
export interface Sequence { id: string; name: string; created: string; updated: string }
export interface QcCheck { id: string; measured: number; want: string; pass: boolean }
export interface Qc { version: number | null; loudness: { lufs: number; tp: number; lra: number; pass: boolean; checks: QcCheck[] } | null; captions: { at: number; code: string; msg: string }[]; file?: { pass: boolean; checks: { id: string; msg: string; pass: boolean }[]; silences: { at: number; dur: number }[] } | null; look_away?: [number, number, number][] | null }
export interface Marker { at: number; text: string }
export interface Keyword { at: number; word: string; matched: boolean | string | null }
export interface Project {
  id: string
  name: string
  created: string
  status: Status
  error: string | null
  steps: Step[]
  source: { file: string; duration: number; width: number; height: number; fps: number } | null
  words: Word[]
  segments: Segment[]
  titles?: Title[]
  captions: Captions
  music: Music
  audio?: Audio
  broll: BrollClip[]
  sfx?: SfxCue[]
  hook: string
  cover: { title: string; at: number }
  render: Render | null
  chat: ChatTurn[]
  keywords?: Keyword[]
  style_sheet?: string | null
  notes?: Note[]
  variants?: Variant[]
  approved_variant?: string | null
  exports?: ExportRecord[]
  render_progress?: number | null
  markers?: Marker[]
  sequences?: Sequence[]
  active_sequence?: string
  sequence_settings?: SeqSettings | null
  hidden?: string[]
  render_stale?: boolean
  edit_style?: 'daily-lc'
  clips?: Clip[]
  refs?: string[]
  remix?: { intent: string; gaps: string[] } | null
  remix_job?: { message: string } | null
  lc?: { date: string; problem: string | null }
  can_undo?: boolean
  can_redo?: boolean
  undo_label?: string | null
  shorts?: Short[]
  edit_type?: { type: EditType; source: 'claude' | 'heuristic' | 'user' } | null
}

export const EDIT_TYPES = ['story', 'explainer', 'rebuttal', 'build', 'receipts'] as const
export type EditType = typeof EDIT_TYPES[number]
export interface ProjectSummary {
  id: string; name: string; status: Status; created: string
  render: Render | null; cover_url: string | null
  duration?: number // not in contract, shown when the backend sends it
}
export interface StyleSheet { name: string; knobs: Pick<Captions, 'max_words' | 'style' | 'position'>; type?: string; creators?: string[] }
export interface Track { slug: string; title: string; mood: string; file?: string; url: string | null; artist?: string; ig_search?: string; source?: string; kind?: 'song' | 'stock' }
export interface BrollItem { file: string; folder: string; kind: 'image' | 'video'; url: string; desc?: string; beat?: string; best_in?: number | null; best_out?: number | null; licence?: string; frames?: string[]; full_screen_ok?: boolean }
export interface CommonsHit { title: string; page: string; thumb: string; w: number; h: number; licence: string; author: string }
/** import browser (v3), all paths inside the home dir */
export interface Place { name: string; path: string; group: 'favorites' | 'local' | 'cloud' }
export interface FsEntry { name: string; path: string; kind: 'dir' | 'video' | 'audio' | 'image'; size?: number; mtime?: number; duration?: number | null }
export interface FsList { path: string; entries: FsEntry[] }
/** what a reference reel measures (study v2), saved as data/study/<sid>/recipe.json */
export interface Recipe {
  cuts?: number[]; punch_ins?: { at: number; zoom?: number }[]
  sfx?: { at: number; role: SfxRole; level_db?: number }[]
  music?: { bpm?: number | null; level_db?: number | null } | null
  captions?: { max_words?: number; style?: string; case?: string; position?: number; animation?: CaptionAnim } | null
}
/** one file inside a joined source (server/remix.py), s and e in SOURCE seconds */
export interface Clip { n: number; name: string; path: string; kind: 'video' | 'image'; s: number; e: number; x: number; y: number; w: number; h: number; log?: { what: string } }
export type Accounts = Record<string, { since: string | null; state: string | null }>
export interface Study { handle?: string | null; thumb?: string | null; format?: string | null; id: string; url: string; created: string; status: 'running' | 'ready' | 'partial' | 'error'; step?: string | null; title?: string; creator?: string; duration?: number | null; hook?: string | null; topic?: string | null; error?: string | null; recipe?: Recipe | null }
export type AutoStep = 'cut' | 'broll' | 'captions' | 'music' | 'punch' | 'headlines' | 'sfx' | 'edit_type' | 'voice' | 'all'
export interface ImportSettings { mode?: 'raw' | 'auto' | 'remix'; cut: boolean; hooks: boolean; captions: boolean; clean_voice: CleanVoice; mood: string; language: string }

export let MOCK = new URLSearchParams(location.search).has('mock')

/** falls back to mock data when the backend is not reachable */
export async function init() {
  if (MOCK) return
  try {
    const r = await fetch('/api/projects', { signal: AbortSignal.timeout(2000) })
    if (!r.ok || !(r.headers.get('content-type') || '').includes('json')) MOCK = true
  } catch {
    MOCK = true
  }
}

async function errorText(r: Response) {
  try {
    const j = await r.json()
    return typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail ?? j)
  } catch {
    return `${r.status} ${r.statusText}`.toLowerCase()
  }
}

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (MOCK) return mockHandle(method, path, body) as Promise<T>
  const form = body instanceof FormData
  const r = await fetch(path, {
    method,
    headers: body && !form ? { 'content-type': 'application/json' } : undefined,
    body: form ? body : body ? JSON.stringify(body) : undefined,
  })
  if (!r.ok) throw new Error(await errorText(r))
  return r.json()
}

const get = (id: string) => req<Project>('GET', `/api/projects/${id}`)

export const api = {
  list: () => req<ProjectSummary[]>('GET', '/api/projects'),
  get,
  patch: (id: string, body: Partial<Project>) => req<Project>('PATCH', `/api/projects/${id}`, body),
  remove: (id: string) => req<{ ok: boolean }>('DELETE', `/api/projects/${id}`),
  chat: (id: string, message: string) => req<Project>('POST', `/api/projects/${id}/chat`, { message }),
  render: (id: string) => req<Project>('POST', `/api/projects/${id}/render`),
  sendNotes: (id: string) => req<Project>('POST', `/api/projects/${id}/notes/send`),
  cancelRender: (id: string) => req<Project>('POST', `/api/projects/${id}/render/cancel`),
  findShorts: (id: string) => req<Project>('POST', `/api/projects/${id}/shorts`),
  shortSequence: (id: string, i: number) => req<Project>('POST', `/api/projects/${id}/shorts/${i}/sequence`),
  qc: (id: string) => req<Qc>('GET', `/api/projects/${id}/qc`),
  undo: (id: string) => req<Project>('POST', `/api/projects/${id}/undo`),
  editType: (id: string, type: EditType) => req<Project>('POST', `/api/projects/${id}/edit-type`, { type }),
  redo: (id: string) => req<Project>('POST', `/api/projects/${id}/redo`),
  presets: () => req<ExportPreset[]>('GET', '/api/export/presets'),
  exportAdd: (id: string, body: ExportBody) => req<Project>('POST', `/api/projects/${id}/exports`, body),
  exportRemove: (id: string, eid: string) => req('DELETE', `/api/projects/${id}/exports/${eid}`).then(() => get(id)),
  exportReveal: (id: string, eid: string) => req<{ ok: boolean }>('POST', `/api/projects/${id}/exports/${eid}/reveal`),
  seqNew: (id: string, body: { name?: string; from?: string } = {}) => req<Project>('POST', `/api/projects/${id}/sequences`, body),
  seqActivate: (id: string, sid: string) => req<Project>('POST', `/api/projects/${id}/sequences/${sid}/activate`),
  seqRename: (id: string, sid: string, name: string) => req('PATCH', `/api/projects/${id}/sequences/${sid}`, { name }).then(() => get(id)),
  seqRemove: (id: string, sid: string) => req('DELETE', `/api/projects/${id}/sequences/${sid}`).then(() => get(id)),
  styles: () => req<StyleSheet[]>('GET', '/api/styles'),
  versions: (id: string) => req<{ i: number; label: string; at: number | null; current: boolean; preview: string | null }[]>('GET', `/api/projects/${id}/versions`),
  restoreVersion: (id: string, k: number) => req<Project>('POST', `/api/projects/${id}/versions/${k}`),
  music: () => req<Track[]>('GET', '/api/music'),
  addMusic: (url: string) => req<Track>('POST', '/api/music', { url }),
  lcMeta: (id: string) => req<Project>('POST', `/api/projects/${id}/lc-meta`),
  style: (id: string, name: 'auto-reel' | 'daily-lc') => req<Project>('POST', `/api/projects/${id}/style`, { name }),
  auto: (id: string, steps: AutoStep[]) => req<Project>('POST', `/api/projects/${id}/auto`, { steps }),
  peaks: (slug: string) => req<{ peaks: number[]; duration: number }>('GET', `/api/music/${slug}/peaks`),
  attachMusic: (file: File, title: string) => {
    const f = new FormData()
    f.append('file', file)
    f.append('title', title)
    return req<Track>('POST', '/api/music', f)
  },
  sfx: () => req<SfxItem[]>('GET', '/api/sfx'),
  addSfx: (file: File, category: string) => {
    const f = new FormData()
    f.append('file', file)
    f.append('category', category)
    return req<SfxItem>('POST', '/api/sfx', f)
  },
  broll: () => req<BrollItem[]>('GET', '/api/broll'),
  fetchBroll: (ref: string) => req<BrollItem>('POST', '/api/broll/fetch', { ref }),
  searchBroll: (q: string) => req<CommonsHit[]>('GET', `/api/broll/search?q=${encodeURIComponent(q)}`),
  noteBroll: (file: string, note: { desc?: string; best_in?: number; best_out?: number }) => req<BrollItem>('PATCH', '/api/broll/note', { file, ...note }),
  places: () => req<Place[] | Record<string, Omit<Place, 'group'>[]>>('GET', '/api/fs/places').then(normPlaces),
  ls: (path = '') => req<FsList | FsEntry[]>('GET', `/api/fs/list?path=${encodeURIComponent(path)}`).then((r) => normList(r, path)),
  importFile: (path: string, name: string, settings: ImportSettings) =>
    req<Project>('POST', '/api/projects', { path, name, settings, ...(savedPlan() ? { script_slug: savedPlan()!.slug } : {}) }),
  studies: () => req<Study[]>('GET', '/api/studies'),
  study: (url: string) => req<{ id: string; status: string }>('POST', '/api/study', { url }),
  remix: (body: { paths: string[]; refs: string[]; prompt: string; name: string }) => req<Project>('POST', '/api/projects', body),
  addClips: (id: string, paths: string[], prompt: string) => req<Project>('POST', `/api/projects/${id}/clips`, { paths, prompt }),
  retry: (id: string) => req<Project>('POST', `/api/projects/${id}/reprocess`),
  accounts: () => req<Accounts>('GET', '/api/accounts'),
  connect: (site: string) => req<Accounts>('POST', `/api/accounts/${site}`),
  recipe: (sid: string) => req<{ recipe: Recipe } & Partial<Study>>('POST', `/api/study/${sid}/recipe`),
  applyRecipe: (id: string, study: string) => req<Project>('POST', `/api/projects/${id}/apply-recipe`, { study }),
  addBroll: (file: File, folder: string) => {
    const f = new FormData()
    f.append('file', file)
    f.append('folder', folder)
    return req<BrollItem>('POST', '/api/broll', f)
  },
  upload(file: File, onProgress: (frac: number) => void): Promise<Project> {
    if (MOCK) return mockUpload(file, onProgress)
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest()
      x.open('POST', '/api/projects')
      x.responseType = 'json'
      x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total)
      x.onload = () => (x.status < 300 ? resolve(x.response) : reject(new Error(x.response?.detail || `upload failed (${x.status})`)))
      x.onerror = () => reject(new Error('upload failed, is the server running?'))
      const f = new FormData()
      f.append('file', file)
      f.append('name', file.name.replace(/\.[^.]+$/, '').toLowerCase())
      const plan = savedPlan()
      if (plan) f.append('script_slug', plan.slug)
      x.send(f)
    })
  },
}

/** the script planned on the Plan page, sent with the next upload as script_slug */
export type SavedPlan = { slug: string; topic: string }
export function savedPlan(): SavedPlan | null {
  try { const v = JSON.parse(localStorage.getItem('cutroom.plan') || 'null'); return v?.slug ? v : null } catch { return null }
}
export const setSavedPlan = (v: SavedPlan | null) => (v ? localStorage.setItem('cutroom.plan', JSON.stringify(v)) : localStorage.removeItem('cutroom.plan'))

export const coverUrl = (p: Project) =>
  MOCK ? mockCover(p.cover.title || p.name, p.id) : `/media/${p.id}/cover.jpg?v=${p.render?.version ?? 0}`

export const captionsUrl = (p: Project, ext: 'srt' | 'vtt') => (MOCK ? mockCaptions(p, ext) : `/api/projects/${p.id}/captions.${ext}`)

export const thumbUrl = (path: string) => (MOCK ? mockThumb(path) : `/api/fs/thumb?path=${encodeURIComponent(path)}`)

// the fs routes are new, so accept either a flat list or a grouped object, and `type` or `kind`
function normPlaces(r: Place[] | Record<string, Omit<Place, 'group'>[]>): Place[] {
  type Raw = Partial<Place> & { label?: string; kind?: Place['group'] }
  const flat: Raw[] = Array.isArray(r) ? r : Object.entries(r).flatMap(([g, xs]) => (xs ?? []).map((x) => ({ ...x, group: g as Place['group'] })))
  return flat.map((x) => ({ name: x.name ?? x.label ?? x.path!.split('/').pop()!, path: x.path!, group: x.group ?? x.kind ?? 'local' }))
}
function normList(r: FsList | FsEntry[] | { items?: FsEntry[] }, path: string): FsList {
  const raw = (Array.isArray(r) ? r : (r as FsList).entries ?? (r as { items?: FsEntry[] }).items ?? []) as (FsEntry & { type?: string; is_dir?: boolean })[]
  const entries = raw.map((e) => ({ ...e, kind: (e.is_dir || e.type === 'dir' ? 'dir' : e.kind ?? e.type ?? 'video') as FsEntry['kind'] }))
  return { path: Array.isArray(r) ? path : (r as FsList).path ?? path, entries }
}

export const brollUrl = (file: string) => (MOCK ? mockBrollUrl(file) : `/media/broll/${file}`)

export function toast(msg: string) {
  window.dispatchEvent(new CustomEvent('toast', { detail: msg }))
}

/** study a reel (POST /api/study), see server/study.py */
export interface StudyBeat { at: string; kind: string; text: string }
export interface StudyLesson { at: string; type: 'said' | 'observed'; text: string }
export interface StudyResult {
  topic?: string
  hook?: { words: string; pattern: string; why: string }
  structure?: StudyBeat[]
  lessons?: StudyLesson[]
  editing?: Record<string, string>
  cta?: string
  takeaways_for_john?: string[]
  new_patterns?: { name: string; template: string; example: string }[]
}
export interface StudySummary {
  handle?: string | null
  id: string; url: string; created: string; status: 'running' | 'ready' | 'partial' | 'error'; step: string | null
  title: string; creator: string; duration: number | null; kind: 'video' | 'carousel' | null; note_path: string | null; error: string | null
  hook?: string | null; topic?: string | null
}
export interface Blueprint { format: string; intent: string; rules: string[]; shots: { i: number; s: number; e: number; role: string; what: string; text: string }[] }
export interface StudyDoc extends StudySummary { blueprint?: Blueprint | null; slides?: string[]; result: StudyResult | null; transcript: { s: number; e: number; text: string }[]; sheets: string[] }
export const studyApi = {
  start: (url: string) => req<{ id: string; status: string }>('POST', '/api/study', { url }),
  list: () => req<StudySummary[]>('GET', '/api/studies'),
  get: (id: string) => req<StudyDoc>('GET', `/api/studies/${id}`),
  rename: (id: string, handle: string) => req<StudySummary>('PATCH', `/api/studies/${id}`, { handle }),
}
