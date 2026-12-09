# Hyperframes Composition Brief: Tracely

## Objective
Create a short, polished launch-style brag video for Tracely, with narration.

## Output
- Composition directory: `brag-output/composition/`
- Rendered video: `brag-output/brag.mp4`
- Format: landscape — 1920x1080
- Duration: 22s (voiceover-driven)

## Source Material
- Project root: /Users/sharajrewoo/DemoReposQA/Tracely
- Primary files read: README.md, store-assets/LISTING.md, store-assets/screenshot-*.png, promo-marquee, extension/src/panel/theme.css, components/StageList.tsx, extension/icons/icon.svg
- Product name: Tracely
- Tagline: "Trace a bug to the code behind it"
- Key UI to recreate: the light side panel (header, chips, INVESTIGATING card, stage list), the inferred flow steps, the finding card + evidence excerpt
- Copy that must appear verbatim:
  - Expired coupon SAVE10 still reduces the cart total at checkout
  - Updating repository / Selecting relevant files / Tracing the flow with the model / Checking the evidence
  - Checkout page submits the coupon code · src/pages/checkout.tsx:88
  - POST /api/cart/coupon calls applyCoupon · src/api/cart.ts:41
  - applyCoupon subtracts the amount · src/cart/pricing.ts:3
  - Expired coupons still reduce the total
  - // TODO: check coupon.expiresAt before applying
  - Evidence, not guesses
  - Trace a bug to the code behind it

## Creative Direction
- Tone preset: polished
- Creative direction: calm on-call detective film
- Interpretation: confident holds, soft slides, restrained SFX; the humour is only the TODO reveal
- Angle: one bug solved on camera, from report to the cited line; the logo's trace line is the visual motif
- Hook: the bug report typing out in big type
- Outro: chips → Tracely mark + tagline
- Avoid: generic SaaS language, abstract filler, redesigning the product UI

## Visual Identity
- Background: #15191E; depth slate #1A222B/#2A3642
- Text: #E3E8ED (dark), #1F2933 (panel)
- Accent: #7FA6EE (dark), #3B6FD8 (panel)
- Severity high #D9783A, medium #D9A23A
- Fonts: Inter (UI fidelity; the product renders in system-ui/Inter), JetBrains Mono (project `--mono`)

## Storyboard
Creative contract: `brag-output/brag-plan.md`.
1. The report — 0–4.9s — typed ticket
2. Hand it to Tracely — 4.9–7.6s — side panel + stages
3. The flow — 7.6–14.2s — three nodes on the trace line
4. Evidence — 14.2–18.4s — finding + TODO highlight + Checked twice
5. Outro — 18.4–22.0s — chips + logo lockup

## Audio
- Voiceover: assets/vo/vo1–vo5.wav (Kokoro af_heart), starting at 0.5 / 5.1 / 7.8 / 14.4 / 18.7s
- Music: assets/music/happy-beats-business-moves-vol-12-by-ende-dot-app.mp3, ducked to 0.13 under the voice, lifted for the logo, faded at the end (volume automation lane)
- Music cue guidance: bundled preset; strong 13.11s, 18.56s; beat grid 10.37 / 11.46 / 12.55 for flow nodes
- Audio-reactive: subtle; bass drives the background glow and the logo halo
- SFX: chosen from brag's library after animation, low HF risk (sfx-analysis.md)
