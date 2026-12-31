import type { BrollClip, Project, SfxCue } from './api'
import { speedOf, type OutSeg } from './edl'
import type { Media } from './Player'

/** what the live clock needs from the edit, refreshed by the Player on every render */
export interface LiveEdit {
  segs: OutSeg[]
  musicUrl: string | null
  music: Project['music']
  sfx: (SfxCue & { url?: string })[]
  muteVoice: boolean; muteMusic: boolean; muteSfx: boolean
}

const db = (d: number) => Math.min(1, Math.pow(10, d / 20))

/**
 * The edit played live from the original recording, like premiere: output time in, source time out.
 * The <video> plays the source and jumps over cut gaps; music and sfx are <audio> kept in step.
 * ponytail: one video element, so a jump between non-adjacent clips can show a frame of lag; a second
 * preloaded element if that ever bothers. Music ducking and loudness match are export only.
 */
export class LiveMedia implements Media {
  private i = 0
  private _paused = true
  private rate = 1
  private raf = 0
  private last = 0
  private song = new Audio()
  constructor(private v: HTMLVideoElement, public e: LiveEdit) { this.song.loop = true; this.song.preload = 'auto' }

  private get g() { return this.e.segs[Math.min(this.i, this.e.segs.length - 1)] }

  get currentTime() {
    const g = this.g
    if (!g) return 0
    return Math.min(g.oe, Math.max(g.os, g.os + (this.v.currentTime - g.s) / speedOf(g)))
  }
  set currentTime(t: number) {
    const segs = this.e.segs
    if (!segs.length) return
    let i = segs.findIndex((g) => t < g.oe)
    if (i < 0) i = segs.length - 1
    this.i = i
    const g = segs[i]
    this.v.currentTime = g.s + Math.max(0, t - g.os) * speedOf(g)
    this.last = t
    this.sync(true)
  }
  get paused() { return this._paused }
  get playbackRate() { return this.rate }
  set playbackRate(r: number) { this.rate = r; this.sync(false) }

  play() {
    if (!this._paused) return Promise.resolve()
    this._paused = false
    this.sync(true)
    const tick = () => {
      if (this._paused) return
      this.step()
      this.raf = requestAnimationFrame(tick)
    }
    this.raf = requestAnimationFrame(tick)
    return this.v.play().catch(() => {})
  }
  pause() {
    this._paused = true
    cancelAnimationFrame(this.raf)
    this.v.pause(); this.song.pause()
  }
  dispose() { this.pause(); this.song.src = '' }

  /** the clip ended: on to the next one (seek only across a real gap), or stop at the end */
  private step() {
    const g = this.g
    if (!g) return
    if (this.v.currentTime >= g.e - 0.03 || this.v.ended) {
      const n = this.e.segs[this.i + 1]
      if (!n) { this.pause(); return }
      this.i++
      if (Math.abs(n.s - this.v.currentTime) > 0.06) this.v.currentTime = n.s
      this.sync(false)
    }
    const t = this.currentTime
    if (!this.e.muteSfx && t > this.last && t - this.last < 0.5)
      for (const x of this.e.sfx) if (x.url && x.at > this.last && x.at <= t) { const a = new Audio(x.url); a.volume = db(x.gain_db ?? -14); a.play().catch(() => {}) }
    this.last = t
    if (this.e.musicUrl && Math.abs(this.songAt(t) - this.song.currentTime) > 0.3) this.song.currentTime = this.songAt(t)
  }

  private songAt(t: number) {
    const at = (this.e.music?.start ?? 0) + t, d = this.song.duration
    return d > 0 ? at % d : at
  }

  /** rate, mute and music follow the edit; hard = after a seek or play */
  private sync(hard: boolean) {
    const g = this.g
    if (g) this.v.playbackRate = speedOf(g) * this.rate
    this.v.muted = this.e.muteVoice || !!g?.mute
    const url = this.e.musicUrl
    if (!url) { this.song.pause(); return }
    if (!this.song.src.endsWith(url)) this.song.src = url
    this.song.volume = Math.min(1, this.e.music?.volume ?? 0.25)
    this.song.muted = this.e.muteMusic
    this.song.playbackRate = this.rate
    if (hard) this.song.currentTime = this.songAt(this.currentTime)
    if (this._paused) this.song.pause()
    else this.song.play().catch(() => {})
  }
  /** the edit changed (clips moved, music swapped): keep the playhead at the same output time */
  update(e: LiveEdit) {
    const t = this.currentTime, moved = e.segs !== this.e.segs
    this.e = e
    if (moved) this.currentTime = Math.min(t, e.segs.length ? e.segs[e.segs.length - 1].oe : 0)
    else this.sync(false)
  }
}

/** the b-roll clip on screen at output time t */
export const brollAt = (p: Project, t: number): BrollClip | undefined => (p.broll ?? []).find((b) => t >= b.at && t < b.at + (b.dur ?? 2))
