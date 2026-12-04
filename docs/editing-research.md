# Editing research: evidence for cutroom's defaults

Researched 2026-12-04. Goal: replace guessed editing numbers with sourced ones, or mark them unsourced.

## How to read this

Confidence levels:

- **measured**: a dataset with a stated sample (even if vendor-owned)
- **expert consensus**: several independent practitioner sources agree, no dataset
- **anecdotal**: one creator, one tool vendor, or a tiny sample
- **unsourced**: no source found; the number is our own call

General caveats:

- Most public "retention data" for short-form comes from tool vendors (OpusClip, Fanpage Karma, ManyChat) who sell the thing they measure. Treat those as directional.
- Instagram does not publish benchmark retention, hold rate, or loudness specs. Several "official" claims below are secondhand reports of Mosseri statements.
- No source found measures meme sound frequency, SFX density, or SFX level. Those three stay unsourced.

---

## 1. Meme sounds

**Evidence.** No dataset or published style guide counts meme or punchline sounds per reel. Practitioner guidance is qualitative: land the sound on the exact frame the joke lands, keep a small set of well-timed sounds, lower the effect so it does not cover the voice (CapCut, Morphic, Epidemic Sound). The one breakdown of Hormozi's talking-head Shorts (Choppity, vendor, method not stated) reports no transition SFX at all, "the voice carries the energy". TikTok's Creative Codes says 77% of users like it when brands use trends and memes, but that is a survey about memes as content, not sound effects. Fanpage Karma (vendor, "hundreds" of reels) found reels driven by sound effects or natural sound got lower reach and interactions than music-backed ones. That covers SFX-heavy reels in general, not punchline sounds.

**Confidence.** unsourced (count); expert consensus (timing and restraint).

**Sources.**
- https://morphic.com/resources/sounds/meme-sound-effects
- https://www.capcut.com/features/meme-soundboard-nov03b-e1-a
- https://www.epidemicsound.com/youtube/meme-sound-effects/
- https://www.choppity.com/tools/recreate-video-editing-style/alex-hormozi/
- https://ads.tiktok.com/business/library/Creative_Codes_ENG.pdf
- https://blog.fanpagekarma.com/2023/01/12/how-to-get-746-percent-higher-engagement-on-your-reels-by-using-this-music-trick/

**Recommendation.** Make meme sounds content-type gated: **0 by default for educational or authority reels, at most 2 for comedy or storytelling reels**, and only on a real punchline frame (never on a plain cut). Keep "max 2" as the ceiling, labeled unsourced.

## 2. SFX density

**Evidence.** No dataset. Practitioner sources agree that "the same whoosh on every cut" is a common sign of noisy sound design. They say SFX should match a visible motion (swipe → short whoosh, zoom reveal → low pop or hit) and that fewer, purposeful effects beat many. Vendors who sell SFX libraries argue the other way ("a cut without a sound feels flat"). The Hormozi breakdown reports no transition SFX. OpusClip's 13.5M clip analysis does not report SFX usage at all.

**Confidence.** expert consensus (no whoosh on every cut); unsourced (any per-second number).

**Sources.**
- https://www.nemovideo.com/blog/ai-sound-effect-generator-short-videos
- https://sonilo.com/blog/guides/transition-effect-sound-video-edits
- https://sozai.app/transcript/three-sound-effects-tell-any-story/index.md
- https://www.choppity.com/tools/recreate-video-editing-style/alex-hormozi/
- https://www.opus.pro/blog/video-editing-tips

**Recommendation.** **No SFX on plain jump cuts or routine punch-ins.** SFX only on discrete visual events: b-roll entry, text slam, graphic pop, a major zoom. Keep a minimum gap of 2s between SFX and a soft budget of about **4 per 30s** (unsourced; lower than the current 6 because consensus leans toward restraint for talking heads).

## 3. SFX loudness, music under voice, and overall loudness

**Evidence.**
- **Overall target.** Meta publishes no Reels LUFS spec. Meta engineering says Reels and Stories use xHE-AAC with loudness metadata, and that loudness is normalized on the playback client rather than burned in at encode. Third-party guides mostly say **-14 LUFS integrated, -1 dBTP true peak**; some say -16. AES TD1008 (streaming) uses -18 LUFS for speech and -16 for music, with -17 as a compromise. Ian Shepherd notes that most streaming services distribute at -14.
- **Music under voice.** Several editing guides put background music **18 to 25 dB below dialogue** (one says -18 to -22). Premiere's auto-ducking suggests -18 dB as a starting duck amount; Audacity's default is 12 dB. A Salford research paper says ducking best practice is not defined by handbooks or broadcasters, so these are rules of thumb.
- **SFX level.** No source gives a dB relationship between SFX and voice. Guidance is only "lower it so it doesn't cover the voice".

**Confidence.** expert consensus (-14 LUFS, -1 dBTP; music 18 to 25 dB under voice); unsourced (SFX offset).

**Sources.**
- https://engineering.fb.com/2023/04/11/video-engineering/high-quality-audio-xhe-aac-codec-meta/
- https://openclip.app/learn/audio-normalization
- https://opus.pro/blog/best-loudness-normalizers
- https://soundplate.com/why-music-sounds-quiet-on-instagram-reels/
- https://docs.telosalliance.com/docs/understanding-loudness-for-streaming-audio
- https://productionadvice.co.uk/td1008/
- https://descript.com/blog/article/how-to-set-the-perfect-audio-levels-for-video
- https://soundstripe.com/blogs/how-to-perfect-your-audio-levels
- https://vidpros.com/fix-background-music-too-loud-video/
- https://salford-repository.worktribe.com/OutputFile/1489990
- https://www.epidemicsound.com/youtube/meme-sound-effects/

**Recommendation.**
- Final master: **-14 LUFS integrated, -1 dBTP ceiling.**
- Music bed: **about 20 dB below the voice** (accept an 18 to 25 dB window) while speech is active. Measure it as the music stem's short-term LUFS against the voice stem's.
- SFX: keep **about 12 to 15 dB under voice peaks** (unsourced; the current 14 sits inside it). Leave it as a tunable knob.

## 4. Rehooks and drop-off curves

**Evidence.**
- Instagram's Reels Insights retention graph starts at 100% and always slopes down. Instagram publishes no benchmark curve. "Skip rate" is the share of viewers who leave within the first 3s (Metricool, Social Media Today). Practitioner guides describe three failure shapes: an early cliff (weak hook), a mid-video drop at one second (a pause, slow shot, or topic change), and a drop just before the CTA.
- Emplifi (brand Facebook Reels, sample size not stated) reports effects at 3s, 10s and 30s retention checkpoints. That implies the curve is still moving at 30s, but gives no dip timing.
- vidIQ long-form examples: retention falls from about 95% to about 65% by 30s, then flattens.
- The MrBeast production doc (long-form YouTube, leaked 2024) treats minute 1 as the key retention window and plans separate jobs for minutes 1 to 3 and 3 to 6, with a re-engagement after about 3 more minutes. That timescale does not carry over to 30 to 90s reels.
- No source gives a reel-specific rehook interval.

**Confidence.** anecdotal (curve shapes); unsourced (any interval).

**Sources.**
- https://metricool.com/instagram-reel-analytics/
- https://www.socialmediatoday.com/news/instagram-adds-retention-insights-reels/758464/
- https://creatorflow.so/blog/instagram-reels-retention-graph/
- https://emplifi.io/resources/facebook-reels-data/
- https://vidiq.com/blog/post/increase-audience-retention-youtube/
- https://www.alexanderjarvis.com/memo-how-to-succeed-in-mrbeast-production/
- https://omr.com/de/daily/mrbeast-doc-pdf-leak

**Recommendation.** Replace the fixed timer with **a rehook at each topic shift or after any pause or slow stretch**, with a floor of one rehook roughly every 20 to 30s in reels longer than 30s. Keep 25s as the fallback interval, labeled unsourced. The data says the biggest loss is in the first 3s, so the hook matters more than rehooks.

## 5. Visual pacing

**Evidence.**
- **Emplifi (measured, brand FB Reels):** "Pacing overall has minimal impact on retention." Slower-paced videos showed +7.8% 30s retention, and a slower start showed +7.7% 30s retention. Faster is not automatically better.
- **Hormozi breakdown (anecdotal, vendor estimate):** jump cuts every 1 to 3s, alternating a medium shot and a tighter close-up, with digital punch-ins of about 10 to 20%. The speaker fills at least 60% of the frame, with zero dead air.
- **OpusClip (opinion):** a cut or visual change every 1.5 to 3s; static shots over 4s are risky. Its 13.5M clip data shows b-roll in only 6% of clips.
- **Fanpage Karma (vendor):** cuts matched to the music's rhythm gave +53% reach and +746% engagement, but only for music-led reels.
- No academic study found measures shot length against reel performance. A Tartu thesis on TikTok editing pace exists but could not be retrieved.

**Confidence.** measured but weak (Emplifi: pacing barely matters); anecdotal (1 to 3s Hormozi style).

**Sources.**
- https://emplifi.io/resources/facebook-reels-data/
- https://www.choppity.com/tools/recreate-video-editing-style/alex-hormozi/
- https://www.opus.pro/blog/ideal-instagram-reels-length
- https://www.opus.pro/blog/video-editing-tips
- https://blog.fanpagekarma.com/2023/01/12/how-to-get-746-percent-higher-engagement-on-your-reels-by-using-this-music-trick/
- https://dspace.ut.ee/items/cb8dc46c-0841-4fed-91af-17db99f1b2d4/full

**Recommendation.**
- A visual change every **2 to 5s**, with **no static shot over 5s**.
- **Alternate** framing between wide and a **10 to 15% punch-in** on every other cut. Do not punch in on every cut: the Hormozi pattern alternates, and constant zooming creeps the framing.
- Silence removal handles most of the pacing. Do not add cuts just to hit a rate.

## 6. Hook length and the first 3 seconds

**Evidence.**
- **Instagram official:** the Instagram for Business Reels page says "open your reel with a strong hook in the first 5 seconds". The Creators site is reported (secondhand) as saying 3s. Instagram's skip-rate metric is defined at 3s.
- **TikTok Creative Codes (measured, ads, Kantar or Nielsen research cited):** 90% of ad recall impact and 80% of awareness impact are captured within 6s. Suspense early in a story gave +16% watch time.
- **Emplifi (measured, FB Reels):** speech starting in the first 3s vs music-only gave +11.7% 3s retention, +24.7% 10s retention and +6.6% 30s retention. A person on screen in the first 3s gave +3.6% 3s retention and +10.1% 10s retention. On-screen text gave +5.1% 3s retention overall, but in speech-driven videos it lowered 10s retention by 6%.
- **Hold-rate benchmarks:** none official. OpusClip claims reels with holds above 60% get 5 to 10x the reach of those under 40% (anecdotal, no method).
- **Word count:** no source measures hook word count.

**Confidence.** measured (speech and face early help; the first seconds carry most of the impact); unsourced (word count).

**Sources.**
- https://business.instagram.com/instagram-reels
- https://metricool.com/instagram-reel-analytics/
- https://ads.tiktok.com/business/library/Creative_Codes_ENG.pdf
- https://ads.tiktok.com/help/article/creative-best-practices
- https://emplifi.io/resources/facebook-reels-data/
- https://www.opus.pro/blog/instagram-reels-hook-formulas

**Recommendation.**
- **Speech starts within 0.5s** (trim all lead-in). **Face on screen from frame 1.**
- **Spoken hook lands by 3s.** Enforce this by duration, not word count. At a typical ~2.5 words/s (unsourced conversational rate), 3s is about **8 words**, so "under 12 words" can run 4 to 5s.
- Show the hook as a text title in the first frame, then hand off to normal captions. Emplifi's negative text effect in speech videos argues against stacking a second persistent text layer.

## 7. Captions

**Evidence.**
- **Usage (measured, OpusClip 13.5M clips, vendor):** 80.2% of analyzed clips use captions and 78.6% use animated (word-by-word or pop-on) captions. OpusClip's lift claims (+23 to 40% watch time, +15% completion) have no published method.
- **Chunk size:** sources disagree. OpusClip's editing tips say 1 to 2 words per beat, the Hormozi breakdown 2 to 4 visible, another guide 1 to 3, and OpusClip's TikTok and Shorts guides 3 to 7 and 5 to 7.
- **Position:** Instagram publishes no official pixel safe zone. Third-party guides for 1080x1920 put the bottom UI at about 250 to 320px (one checker says 670px to clear long captions and the audio label), the right rail at about 84 to 120px and the top at about 108 to 270px. OpusClip says lower third, clear of the bottom ~15%. The Hormozi breakdown says lower third.
- **Style:** the Hormozi breakdown describes bold all-caps sans (close to Montserrat Black) with a thick black outline, white base text and the active word in yellow, popping in with a small bounce. The Captions app docs recommend a highlight color that contrasts with both the text and the background (yellow on dark, white on a colored box). Practitioner rule: highlight no more than 1 to 3 words per beat, because "if everything is highlighted, nothing is". OpusClip says all caps only for 1 or 2 emphasis words (it conflicts with Hormozi's all-caps).
- The 80% "more likely to finish with captions" figure is a 2019 Verizon Media / Publicis survey (n=5,616, self-reported).

**Confidence.** measured (captions are near universal among performing clips); expert consensus (lower third clear of UI, one highlighted word); anecdotal (exact chunk size and colors).

**Sources.**
- https://www.opus.pro/blog/video-editing-tips
- https://www.opus.pro/blog/best-caption-presets-styles-boost-retention
- https://dev.to/clamper_ai/how-ai-caption-styles-affect-watch-time-and-engagement-409i
- https://www.choppity.com/tools/recreate-video-editing-style/alex-hormozi/
- https://captions.ai/help/guides/engagement/highlight-keywords
- https://www.opus.pro/blog/tiktok-caption-subtitle-best-practices
- https://www.trymypost.com/blog/instagram-reels-safe-zones-text-placement-2026
- https://www.revid.ai/instagram-reels-safe-zone
- https://reap.video/blog/short-form-video-safe-zones
- https://www.opus.pro/blog/why-viral-tiktoks-use-captions

**Recommendation.**
- **Chunk size: 1 to 3 words, typically 2** (keep the current range).
- **Position: caption center at about 65 to 72% of frame height** (y ≈ 1250 to 1380 on 1920). Keep the bottom 320px and the right 120px clear, and never go below y ≈ 1600.
- **Style:** white bold sans with a thick dark outline. Mark the **active word with one high-contrast color (yellow default)**, and give at most **one keyword per chunk** an extra emphasis color or scale.
- Burn captions in from frame 1.

## 8. Reel length

**Evidence.**
- **Socialinsider (measured, 9.77M brand Reels, Jan to Jun 2026, organic, engagement measured per follower):** engagement rate peaks at **45 to 60s (0.35%)** with the highest median views (10,374). 30s to 3min stays roughly flat (0.30 to 0.33%, 8,000 to 9,790 views). **Under 30s gets 0.28% and about 45% of peak views. Over 3min collapses (0.15%, 4,428 views).**
- **Instagram official (Jan 2025):** reels up to 3 minutes are eligible for recommendation to non-followers. Before that the limit was 90s.
- **Mosseri (secondhand):** ranking looks at both percent watched and raw seconds watched, so long reels are not penalized for a lower percentage alone.
- **OpusClip (opinion, no data):** 15 to 30s for educational reels. This contradicts Socialinsider's measured data.
- Measured data on completion rates came only from vendor claims without methods, so it is not used.

**Confidence.** measured.

**Sources.**
- https://www.socialinsider.io/blog/instagram-reels-length/
- https://www.socialinsider.io/blog/video-engagement-statistics/
- https://creators.instagram.com/blog/the-latest-with-instagram
- https://www.socialmediatoday.com/news/instagram-officially-expands-reels-length-3-minutes/737766/
- https://www.hypebot.com/how-instagram-reels-algorithm-works.md
- https://www.opus.pro/blog/ideal-instagram-reels-length

**Recommendation.** **Target 45 to 60s** for educational and talking-head reels. Allow 30 to 90s. **Hard cap 180s.** Warn below 30s unless the reel is meant to loop.

## 9. CTA

**Evidence.**
- **Instagram (official, reported by Social Media Today, June 2024):** content that "explicitly asks for engagement" such as "comment with a specific word, number, or emoji" **won't be recommended**. Instagram says third-party services such as ManyChat are still fine. An Instagram creator event slide lists engagement bait as something that hurts reach.
- **Mosseri (Jan 2025):** the top ranking signals are watch time, likes and sends. **Sends weigh more for reaching non-followers**, likes more for followers.
- **ManyChat case studies (vendor):** individual creators report large view counts and sales from comment-keyword reels. These are not controlled, so there is no evidence the CTA itself raised reach. ManyChat's trigger only fires on a user's first comment.
- **Buffer (measured, 700K+ posts):** replying to comments lifts engagement about 21%. No study compares a comment-keyword CTA against a follow CTA. CreatorFlow's "4 to 6x vs link in bio" claim has no method.
- **Placement:** Metricool flags "a drop near the end, before the CTA" as a common curve shape. Viewers leave before a late CTA.

**Confidence.** measured or official (engagement-bait comment asks can lose recommendation; sends matter for unconnected reach); anecdotal (ManyChat conversion).

**Sources.**
- https://www.socialmediatoday.com/news/instagram-clarifies-advice-single-word-ctas-longer-reels/718151/
- https://www.socialmediatoday.com/news/instagram-shares-algorithm-2025/738034/
- https://manychat.com/blog/success-stories/monty-lans/
- https://www.blotato.com/blog/manychat-examples
- https://help.manychat.com/hc/en-us/articles/14281316989724
- https://buffer.com/resources/instagram-comments-engagement/
- https://creatorflow.so/blog/instagram-reels-to-dm-automation-strategy
- https://metricool.com/instagram-reel-analytics/

**Recommendation.**
- One CTA, **in the last 3 to 5s, after the payoff**, never before it.
- The **default CTA type is a send or share prompt** ("send this to someone who...") or a plain follow. It matches the signal Mosseri says drives non-follower reach.
- **Comment-keyword (ManyChat) is opt-in**, only when a real lead magnet exists, with a warning that Instagram has said explicit comment-word asks may not be recommended to non-followers. Treat it as a conversion tool, not a reach tool.

## 10. Music

**Evidence.**
- **Fanpage Karma (vendor, "hundreds" of reels, 2023):** music-backed reels got about 7x the interactions and +55% reach vs reels with only SFX or natural sound. The same post says music did not raise reach vs silent reels but raised interactions about 200%. Popular songs (used in 100K+ reels) gave +17% reach and +180% interactions vs less-used songs. The numbers are internally inconsistent and the method is thin.
- **Hootsuite (n=6, anecdotal):** trending-audio reels averaged 20.5K views vs 9.5K for original audio.
- **Emplifi (measured, FB Reels):** speech-first videos beat music-only on 3s, 10s and 30s retention. Music-only got about 12% more replays.
- **OpusClip (measured, 13.5M clips):** music appears in under 2% of analyzed clips. Those are mostly talking-head and podcast clips, so performing talking-head clips mostly run without music.
- **Hormozi breakdown:** subtle, low-energy background music.
- **Mosseri (secondhand, Kontentino):** using popular audio is not penalized. Instagram's audio layering lets a creator add a track under original audio.

**Confidence.** anecdotal for trending-audio reach (vendor or tiny samples); measured that talking-head clips commonly run without music.

**Sources.**
- https://blog.fanpagekarma.com/2023/01/12/how-to-get-746-percent-higher-engagement-on-your-reels-by-using-this-music-trick/
- https://blog.hootsuite.com/instagram-reels-experiment/
- https://emplifi.io/resources/facebook-reels-data/
- https://www.opus.pro/blog/video-editing-tips
- https://www.choppity.com/tools/recreate-video-editing-style/alex-hormozi/
- https://www.kontentino.com/q-and-a/trending-audio-instagram-reach/
- https://creators.instagram.com/blog/the-latest-with-instagram

**Recommendation.** **Music optional, on by default as a low instrumental bed** ducked about 20 dB under the voice (see 3). Nothing with lyrics under speech (unsourced, intelligibility). Trending audio is not baked in: Instagram's in-app audio layering is where a trending track gets added, so cutroom should export a clean voice mix and note the option. Only snap cuts to the beat when a reel is music-led, not talking-head.

---

## Summary table

| # | Current guess | Recommended value | Reason |
|---|---|---|---|
| 1 | Max 2 meme sounds per reel | 0 for educational reels, max 2 for comedy or story, punchline frames only | No data on frequency (unsourced); Hormozi-style talking heads use no transition SFX; consensus says time each sound to the joke |
| 2 | Max 1 SFX per 2s, ~6 per 30s | No SFX on plain cuts or punch-ins; min 2s gap; ~4 per 30s, only on visual events | Consensus: a whoosh on every cut reads as noise; no density data exists, so the numbers are unsourced |
| 3 | SFX ~14 dB under voice | SFX 12 to 15 dB under voice peaks (unsourced, keep 14); music ~20 dB under voice (18 to 25 window); master -14 LUFS, -1 dBTP | Music offset and -14 LUFS are consensus; Meta normalizes on playback and publishes no spec; no source for the SFX offset |
| 4 | Rehook every ~25s | Rehook at each topic shift or after slow stretches; ~25s fallback floor for reels over 30s | No reel drop-off curve data; documented mid-video dips come from pauses and topic changes, not elapsed time |
| 5 | Visual change every 3 to 6s, punch-in on every cut | Change every 2 to 5s, no static shot over 5s; 10 to 15% punch-in on alternating cuts | Emplifi data says pacing barely affects retention; the Hormozi pattern alternates wide and tight; zooming on every cut creeps the framing |
| 6 | Hook under 12 words, lands under 3s | Speech within 0.5s, face on frame 1, spoken hook done by 3s (about 8 words); enforce by duration | Emplifi: early speech +11.7% 3s and +24.7% 10s retention; TikTok: 80 to 90% of impact within 6s; 12 words takes about 4.8s |
| 7a | 1 to 3 words per caption chunk | Keep 1 to 3, default 2 | Sources range 1 to 7; short-form leaders (Hormozi, OpusClip tips) sit at 1 to 4 |
| 7b | Lower third, clear of IG UI | Caption center at 65 to 72% height; clear bottom 320px and right 120px | Third-party safe zones agree on 250 to 320px bottom and ~120px right; no official spec |
| 7c | (style unspecified) | White bold outlined sans, active word yellow, max 1 extra-emphasis keyword per chunk | 78.6% of performing clips use animated captions (OpusClip); consensus that over-highlighting kills emphasis |
| 8 | (length unspecified) | Target 45 to 60s, allow 30 to 90s, hard cap 180s | Socialinsider 9.77M reels: 45 to 60s peaks in engagement and views; over 3 min halves both |
| 9 | (CTA unspecified) | One CTA in the last 3 to 5s; default a send or follow ask; comment-keyword opt-in only | Instagram said explicit comment-word asks won't be recommended; sends drive non-follower reach; ManyChat evidence is vendor case studies |
| 10 | Music ducked under voice | Optional low instrumental bed ~20 dB under voice; no lyrics; trending audio added in-app | Talking-head clips mostly run without music (OpusClip under 2%); trending-audio reach lift rests on vendor data and n=6 |
