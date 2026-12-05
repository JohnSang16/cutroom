import { useSyncExternalStore } from 'react'
import type { Segment } from './api'

/** Live preview of a clip transform while a Properties number is being dragged.
 * base = the segment values the current render was made from, cur = the dragged values.
 * The Player shows the difference as a css transform until the next render arrives. */
export type LiveKey = 'x' | 'y' | 'scale' | 'rotation' | 'opacity' | 'speed' | 'saturation' | 'temperature'
export interface Live { i: number; base: Partial<Record<LiveKey, number>>; cur: Partial<Record<LiveKey, number>> }

let live: Live | null = null
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())

export function setLive(i: number, key: LiveKey, base: number, v: number) {
  if (!live || live.i !== i) live = { i, base: {}, cur: {} }
  live = { i, base: { [key]: base, ...live.base }, cur: { ...live.cur, [key]: v } }
  emit()
}
export function clearLive() { if (live) { live = null; emit() } }
export const useLive = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => live)

/** css for the rendered <video> that previews `l` on segment g (a delta on top of what's baked in) */
export function liveStyle(l: Live, g: Segment, [W, H] = [1080, 1920]): React.CSSProperties {
  const d = (k: LiveKey, def: number) => [l.base[k] ?? (g[k] as number | undefined) ?? def, l.cur[k] ?? l.base[k] ?? (g[k] as number | undefined) ?? def]
  const [x0, x1] = d('x', 0), [y0, y1] = d('y', 0), [s0, s1] = d('scale', 1), [r0, r1] = d('rotation', 0), [o0, o1] = d('opacity', 1), [c0, c1] = d('saturation', 1)
  return {
    filter: c1 !== c0 ? `saturate(${c0 ? c1 / c0 : c1})` : undefined,  // ponytail: temperature has no css preview, the render shows it
    transform: `translate(${((x1 - x0) / W) * 100}%, ${((y1 - y0) / H) * 100}%) rotate(${r1 - r0}deg) scale(${s1 / (s0 || 1)})`,
    opacity: o0 ? Math.min(1, o1 / o0) : o1,
  }
}
