# Brag Plan: Tracely

## What is this app?
A Chrome side panel that takes a bug report and follows it through your repository to the exact lines behind it, using your own model (local Ollama or your own key), with no Tracely server.

## The angle
A single bug, solved on camera. The Web Store demo already tells a perfect story: *"Expired coupon SAVE10 still reduces the cart total at checkout."* We follow that report from a vague sentence to a cited line: `// TODO: check coupon.expiresAt before applying`. The punchline is sitting in the real demo data. The bug was a TODO the whole time. Tracely's own logo is a trace line from a hollow start dot to a blue end dot, and that shape carries the whole video.

## Hook (first 2-3 seconds)
The bug report types itself onto a dark canvas, in large type, as a ticket: `Expired coupon SAVE10 still reduces the cart total at checkout.` Everyone who's been on call knows this sentence.

## Key moments (the middle)
- The Tracely side panel slides in and the four real stages tick through: Updating repository → Selecting relevant files → Tracing the flow with the model → Checking the evidence.
- The inferred flow draws itself as the logo's trace line: checkout.tsx:88 → POST /api/cart/coupon → pricing.ts:3, with a blue dot travelling down it.
- The evidence: `pricing.ts` lines 1–4 with line 2, the TODO, lit in the "High" severity orange. The finding card reads "Expired coupons still reduce the total" and a "Checked twice" stamp lands.

## Outro / punchline
Three quiet claims (Ollama on your machine · Your own API key · No server, no telemetry), then the Tracely mark and the tagline "Trace a bug to the code behind it."

## User flow worth showing
Report a symptom → Tracely traces the flow (stages + inferred call path) → a finding with the exact lines cited. All three beats are shown, recreated from `StageList.tsx`, `FindingDetail`, and the store screenshots' demo data.

## Tone
- Preset: polished
- Creative direction: calm on-call detective film. The panel does the sleuthing and nobody raises their voice.
- Interpretation: 5 scenes with confident holds, soft slides and crossfades, restrained SFX. The humour is dry and comes only from the TODO reveal.

## Format: landscape — 1920x1080
## Duration: ~22s (set by the voiceover)

## Visual identity (from the project)
- Background: #15191E (dark theme `--bg`), with the icon-tile slate #1A222B → #2A3642 for depth
- Accent: #7FA6EE (dark `--accent`), #3B6FD8 (light-panel accent)
- Text: #E3E8ED on dark, #1F2933 inside the light panel
- Severity: high #D9783A, medium #D9A23A
- Display font: Inter (heavy, matching the marquee headline); Body: Inter; Code: JetBrains Mono (the project's `--mono`)
- Strongest visual element: the light "Quiet slate" side panel on a dark field (promo marquee), plus the trace-line logo

## Share copy (draft)
Tracely takes a bug report and traces it to the exact line behind it, using your own model with no server. In the demo, the line turns out to be a TODO.

## Audio direction
- Role: warm bed under narration, with sparse professional accents
- Music: happy-beats-business-moves-vol-12 (steady, clean, 110 BPM)
- Music treatment: fade in quickly, duck to ~0.13 under the voiceover, lift for the final logo, fade out over the last 0.6s
- Music cue guidance: preset `assets/music/cues/happy-beats-business-moves-vol-12-by-ende-dot-app.music-cues.json`. Strong cues: 13.11s (the flow's final node lands), 18.56s (outro lockup). Beat grid for flow nodes: 10.37 / 11.46 / 12.55 (every other beat, which is readable).
- Audio-reactive treatment: subtle. Music bass makes the background accent glow breathe, and the outro logo halo swells. No visualiser graphics.
- SFX posture: sparse and motion-matched
- Audio-coupled moments: typed hook (thinned key ticks), panel slide-in, stage ticks, flow nodes landing, TODO line highlight, "Checked twice" stamp, logo lockup
- Restraint rule: nothing competes with the voice, and no bright or glassy sounds repeat

## Voiceover script
(Kokoro `af_heart`, one clip per scene; the clip durations set the scene lengths)
1. "A bug report comes in. Expired coupons still discount the cart." (4.05s)
2. "Hand it to Tracely." (1.30s)
3. "It follows the flow through your repo. The checkout page, the coupon API, the pricing function." (5.99s)
4. "Then it points to the exact line. Evidence, not guesses." (3.35s)
5. "Your own model. No server. Tracely." (2.39s)

## Storyboard

### Scene 1 — The report — 0.0–4.9s
A ticket card on a dark field: label `BUG REPORT · shop-web`, then the report types out in large type: "Expired coupon SAVE10 still reduces the cart total at checkout." Ghost "SAVE10" drifts behind it. Metadata row: `Route /checkout · Reported just now`.
Sequential/interaction: yes. The report types character by character and holds fully typed for more than 1.5s.
Audio intent: curiosity, a quiet start.
Audio-coupled idea: thinned keypress ticks while typing.
Transition mood: soft → Scene 2

### Scene 2 — Hand it to Tracely — 4.9–7.6s
The ticket slides left and dims. The light Tracely side panel slides in from the right: shop-web header, chips (`main · a1b2c3d`, `qwen2.5-coder:latest`, `Local`), an INVESTIGATING card holding the report, and the four stages ticking done in sequence.
Sequential/interaction: yes. The stages tick one by one; each label is short and the list holds.
Audio intent: the product arrives confidently.
Audio-coupled idea: a soft slide/drop when the panel lands, and small clicks on the ticks.
Transition mood: clean → Scene 3

### Scene 3 — The flow — 7.6–14.2s
Full-frame: `FLOW · CHECKOUT › APPLY COUPON (INFERRED)`. Three step nodes connected by the logo's trace line, each with verbatim step copy and file:line:
1. Checkout page submits the coupon code — src/pages/checkout.tsx:88
2. POST /api/cart/coupon calls applyCoupon — src/api/cart.ts:41
3. applyCoupon subtracts the amount — src/cart/pricing.ts:3
A blue dot travels the line. The final node lands with an orange ring (beat-locked at 13.11s).
Sequential/interaction: yes. The nodes land on every other beat, synced to the narration, and all hold together.
Audio intent: momentum, with the detective closing in.
Audio-coupled idea: a soft card placement per node.
Transition mood: clean → Scene 4

### Scene 4 — Evidence — 14.2–18.4s
Left: "Evidence, not guesses." Right: the finding card (High · Medium confidence · "Expired coupons still reduce the total"), then a code card for `src/cart/pricing.ts:1–4`. Line 2 `// TODO: check coupon.expiresAt before applying` gets an orange highlight sweep. A "Checked twice" stamp pops.
Sequential/interaction: yes. The highlight sweeps, then the stamp lands.
Audio intent: the reveal, dry and satisfying.
Audio-coupled idea: a soft impact on the highlight, a light click on the stamp.
Transition mood: soft → Scene 5

### Scene 5 — Your model. Your machine. — 18.4–22.0s
Three chips slide in (Ollama on your machine · Your own API key · No server, no telemetry), then the Tracely mark (inline recreation of `icon.svg`), the wordmark, and "Trace a bug to the code behind it." The logo lands beat-locked at 18.56s, and its halo breathes with the bass.
Sequential/interaction: chips arrive in quick sequence, then hold with the logo.
Audio intent: resolution, as the music lifts after the last word.
Audio-coupled idea: one warm bell on the logo lockup.

**Music mood for this video:** steady, clean, quietly upbeat
**Audio summary:** A quiet bed ducks under a calm narrator, with small UI ticks while Tracely works, one soft hit on the TODO, and a warm bell as the music lifts for the logo.

Note: all on-screen data is the project's own fictional `shop-web` demo data from `store-assets/`. No real repositories, people, or credentials appear.
