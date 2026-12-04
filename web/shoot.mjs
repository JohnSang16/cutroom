// headless screenshot via CDP with fixed desktop metrics: node shoot.mjs out.png url [w] [h]
import { spawn } from 'node:child_process'
import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
const [out, url, w = 1440, h = 900] = process.argv.slice(2)
const port = 9400 + Math.floor(Math.random() * 400)
const c = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${port}`, '--hide-scrollbars', '--force-prefers-reduced-motion', `--window-size=${w},${h}`, `--user-data-dir=${mkdtempSync(tmpdir() + '/shoot-')}`, 'about:blank'], { stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let tabs
for (let i = 0; i < 40 && !tabs; i++) { await sleep(150); tabs = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => null) }
const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl)
await new Promise((r) => (ws.onopen = r))
let id = 0; const pending = {}
ws.onmessage = (m) => { const d = JSON.parse(m.data); pending[d.id]?.(d.result) }
const send = (method, params = {}) => new Promise((r) => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params })) })
await send('Emulation.setDeviceMetricsOverride', { width: +w, height: +h, deviceScaleFactor: 1, mobile: false })
await send('Page.navigate', { url })
await sleep(3500)
const { data } = await send('Page.captureScreenshot', { format: 'png' })
writeFileSync(new URL(`./screenshots/${out}`, import.meta.url), Buffer.from(data, 'base64'))
c.kill(); process.exit(0)
