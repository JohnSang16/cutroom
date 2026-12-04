# sound effects rubric

loaded by chat (and the structure pass for ding/puff). edit freely, it is read fresh on every call.
files live in `data/sfx/<category>/<name>.wav`. names below are the starter set from `server/sfx_seed.py`.

## from a creator reel (verbatim)
- "Use whoosh to zoom in or out."
- "Use riser to build tension."
- "Use click and an impact for pop-ups."
- "Use ding for correct answer."
- "Use register when talking about money."
- "Use camera shutter for transitions."
- "Use puff to wake up the audience."

## categories (from another creator reel)
- meme: vine boom, bruh, huh. user drop-ins only, put them in `data/sfx/meme/`.
- transition: riser swoosh, whoosh cinematic, glitch, flashback, camera shutter, camera flash.
- suspense: whoosh bright, riser hit, riser hole, riser impact, cinematic riser, metallic riser.

starter names per category: transition = whoosh, shutter. suspense = riser. popup = click, impact.
reward = ding. money = register. wake = puff.

## density (from docs/editing-research.md: consensus, not measured)
- at least 2s apart, about 4 per 30s. fewer is better than more.
- no sound on a plain cut or zoom. whoosh only on a layout switch or a real transition.
- never over speech peaks: land on cuts, pauses and headline starts, not on top of the loudest word.
- a creator's real review note: "This boom hits a little too hard under the hook", fixed with a 4 dB cut. keep hook sfx soft.
- sit 12 to 15 dB under the voice (`gain_db` -14 is the default). music sits about 20 dB under. the final mix is normalized to -14 LUFS, -1 dBTP.
- a before and after reveal is a real transition: land the impact (or the music's beat drop) exactly on the cut to the after state. creator template: "Sync the cut to a beat drop, trending sound, or snap/clap."
- a riser ends exactly on its beat (a rehook start), so it starts its length earlier.
- auto placement priority when two compete: impact > riser > register > whoosh.

## meme sounds (ours)
drop real clips into `data/sfx/meme/<name>.wav`. the seed never writes there and never overwrites a file.
- vine-boom: right after a punchline or a bold or shocking line, landing on the pause. pair it with a punch-in zoom.
- bruh: after an obvious fail or dumb mistake.
- huh: confusion, or a weird or surprising fact.
- roblox-oof: a small failure, or a self-own.
- bonk: a self-correction or "stop it" moment.
- taco-bell: an absurd dramatic reveal (the same job as vine-boom, sillier).
- ahh: panic or shock.
- core: unknown, so only use it when the user asks.

rules:
- none on educational, emotional, deep or storytelling reels (top educational creators use zero).
- comedy or casual reels: at most 2, only on a punchline.
- place it in the 0.1s gap after the line, never over speech.
- never auto placed by the deterministic pass. only claude (structure pass or chat) or the user adds them.
