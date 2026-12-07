# Wind 4 — brand book (in the repo)

> Live versions: the design system https://claude.ai/artifact/5Q3TLhkcdmkCs86czjHbyY (tokens, components, logos) and the screens canvas https://claude.ai/artifact/9UnTGxknKpRWnBmLqQDnJD (first run, ride, safety and help, you and access, captain, release kit). `tokens.json` here is the same file `src/theme.ts` copies.

**The road between us** · الطريق بيننا.

Wind (ويند) is one app for moving between Palestinian towns: a **ride**, a **parcel** sent with a captain, or an order from a **local shop**. People book in Arabic first, often on mid-range Android phones, on roads that close and reopen without warning. Wind 4 is the brand for that life: calm on uncertain roads, honest about price, and warm.

The line means two things: the road that connects two towns, and the trust between rider and captain, "between us".

## Why Wind changed

| What we saw | What Wind 4 does |
| --- | --- |
| Wind's lime-on-forest read like inDrive's lime green; both are price-offer apps. Careem, Bolt and Grab are green too. | Leaves green. Wind 4 is **limestone, ink and clay**: no ride app in the region owns warm earth. |
| Uber's rebrand: black for the action (88% favourable), a wordmark people know, and *safety blue* kept for support and assurance moments only. | **Ink** is the one action colour. **Sky** blue appears only where safety lives: share trip, verified captain, help. |
| Careem stays local: Arabic and English designed together, one voice in both. | Arabic first in every board. Readex Pro draws both scripts as one family. |
| West Bank travel runs on shared yellow *servees* taxis and checkpoints between towns; 97% of households use public transport regularly. | The brand speaks about **towns and roads**, not "cities and destinations": road status is a first-class feature, not a footnote. |

## The mark

The Arabic letter **و** (waw), the first letter of ويند, written as a gust. Its head is a solid **clay ring**, the place you are going, with an ink hole. Its tail is a **limestone gust** that drops out of the head, turns and runs out as a road. It reads as و, as a pin at the end of a road, and as a sun over a road.

- **Tile:** ink `#1A1612`, corners 29% of the tile. The tile never changes colour, in Day or Night.
- **Geometry** (0–100 box, one source: `scripts/brand-mark.mjs`, drawn again with views in `src/ui.tsx` `logoMark`; `tests/brand-mark.test.mjs` keeps them equal): gust stroke 10.5; head centre (63.6, 43.4) r 18; hole r 6.5; turn centre (47.6, 43.4) r 26 from 6 o'clock to 3 o'clock (inside the head); gust's round end x 23.6.
- **Monochrome** (Android themed icon): one white silhouette with a real hole; the gust starts 22° into the turn so its tip stays inside the head and clear of the hole.
- **Clear space:** the hole's diameter on every side. **Minimum size:** 20px on screen (the hole must stay open).
- **Wordmark:** *Wind* and *ويند* set in Readex Pro 600, never outlined, never stretched. Lockup: mark, then the word at 0.5× the tile height, gap 0.28× the tile.
- **Don't:** recolour the head (it is always clay); put the tile on clay; add a shadow; rotate it; use the old lime gust.

Assets: `assets/Logos/` (tile, bare, monochrome, on paper).

## Colour

Four roles, in this order of frequency:

1. **Limestone and ink** carry the app. `paper` is the ground, `card` holds content, `ink` is text and **the action**. A screen has at most one filled ink button.
2. **Clay** is the brand and "where you're going": the logo head, the destination marker, the drawn pin. It is 3.2:1 on paper, so it is never text; text in clay is `clay-ink`.
3. **Ember** is clay's light and only ever sits on ink: the live state badge, the selected tab, the icon on the search pill. At night ember becomes the action.
4. **Lines and states** carry meaning, never alone: `sky` (ride and safety), `olive` (send, money in, online), `fig` (shop), `warn`, `error`. Every state is a word plus an icon; colour is the third signal.

Every text pair in both themes is AA (4.5:1) or better; control edges (`field`) are 3:1 or better. Checked in `tests/design-theme.test.mjs` on every build.

**Night** is for captains after sunset and for anyone who chooses it: a warm near-black ground, the route and the action in ember, the logo unchanged.

## Type

**Readex Pro**, one family for Arabic and Latin. It is the Arabic expansion of Lexend, made by Thomas Jockin and Nadine Chahine with Bonnie Shaver-Troup's reading-proficiency method: distinct letterforms and generous spacing for people who read with effort. That is Wind's riders and captains reading on the move, in sun, on a phone held in one hand.

- Eight styles: `display` 28/48 · `h1` 22/38 · `h2` 18/31 · `title` 16/28 · `body` 15/26 · `label` 14/24 · `caption` 13/23 · `micro` 12/22.
- Line height about 1.75×: Readex draws the dots under a final ي half an em below the baseline.
- **The number is the hero.** ETA minutes, the price and today's earnings are `display`, tabular. A screen leads with its number, not a sentence.
- Weight 600 is the strongest in text. 12px is the floor. Text scales to 200% (`maxScale`).

## Shape, space and depth

- Controls are **pills** (`radius-pill`); cards are `radius-lg`; the sheet's top corners are `radius-xl`.
- 48px is the smallest touch target (`space-12`); visual size may be 36–44 inside it.
- Depth is one soft card shadow by day and a 1px hair edge by night. The bottom sheet casts the only big shadow, over the map.

## Iconography

Ionicons outline, 2px strokes, rounded ends, 18–22px in rows and 24px in the bar. Wind-specific glyphs follow the same grid:

- **Checkpoint** (a gate: two posts and a bar), **servees** (the shared van), **parcel** (cube), **shop** (bag), **olive** (the shop line's empty state), **shield** (safety, always sky).
- An icon never carries meaning alone: it sits beside a word, or has an accessibility label.

## Illustration

**Dusk over the hills.** Flat cut-paper shapes: terraced limestone hills, olive trees, a town with a dome, a stone road that winds up to a clay dot, and the clay ring-sun of the mark. Warm earth only: ink, umber, limestone, olive, clay, ember. No people's faces, no flags, no politics. Used on first run, empty states and the quiet moments (no network: "the road is quiet").

Source: `assets/Illustrations/welcome-hills.svg` (artboard 390 × 460; exported @3x for the app as `assets/welcome-hills.jpg`).

## Motion and haptics

- **The gust:** 240 ms, ease-out cubic `1 − (1 − t)³`. Sheets settle, map padding eases, the pin follows. Nothing moves under a finger.
- **The route draws** from pickup to destination once, 600 ms, when a trip is first shown.
- **The pin lifts** 12px while the map moves and drops when it rests.
- Haptics: a light tap on choice, success on confirm, a warning buzz only for a real problem.
- **Reduced motion:** nothing moves; every state still reads.

## The map

The map is the product. The basemap is limestone (`map-land`), roads are white, water is a cool blue, parks are pale olive. The route is **ink** with a white casing by day and **ember** by night. Pickup is an ink ring; destination is a clay square; you are a sky dot. The four map rules: padding is the sheet's resting peek; nothing moves under a finger; the pin panel has one height; one owner moves the camera at a time (`docs/design/system-2026-12/MAP.md`).

## Voice

Wind talks like a neighbour who drives: warm, short, exact.

| Do | Don't |
| --- | --- |
| Say the next step: "Ahmad is 4 min away" / "أحمد بعد ٤ دقائق" | Describe the system: "Your request is being processed" |
| Numbers over adjectives: "₪ 34, cash at the end" | "Great price!" |
| Name the town and the road: "Huwwara road is closed. We'll go by Za'tara." | "Route adjusted" |
| Own the problem: "We couldn't reach the captain. Pick another?" | Blame: "Captain unavailable" |
| One exclamation mark per week, at most | Emoji in the interface |

Arabic is written first and in plain Palestinian-friendly MSA; English is a translation of the same sentence, not a separate voice. Buttons are verbs: *Request*, *Confirm pickup*, *Let's go* / يلّا نمشي.

## Accessibility

- AA contrast in both themes, 200% text, RTL mirrored by default.
- Every state is a word plus an icon; colour is never alone.
- Screen readers hear the place and the pin's coordinates; buttons say why they wait.
- **Hearing:** a captain or rider can say they are deaf or hard of hearing. Calls turn into messages, requests flash and vibrate, and the destination is asked for in writing (Uber's pattern, adopted).
- **Vision and mobility:** riders can tell the captain they are blind or low-vision, travel with a wheelchair, or need time to get in.
- **Reduced motion** is honoured everywhere.

## Product moments the brand owns

- **First run:** one screen. Dusk illustration, the line, one sentence, the three services, *Let's go*. No carousel, no permission wall.
- **Permissions at the moment of need:** location when a pickup is set ("so the captain finds you, not your town"), notifications after the first booking ("so you hear when your captain arrives").
- **Safety centre:** the sky shield on every live trip. Share the trip, trusted contacts, the trip code, call 101 (Red Crescent) or 100 (police), report quietly.
- **Help that starts from the trip:** the last trip first, then "something went wrong", lost item, fare question, captain behaviour, then topics; every report has a status.
- **Roads:** live closures and checkpoints, shown on the map and said in words.

## Using this system

Tokens map one-to-one to `src/theme.ts` (feat/wind-brand-4): `paper`→`palette.paper`, `ink`→`palette.ink`, `action`→`palette.forest` (v1 key name kept), `ember`→`palette.lime` (v1 key), `clay`, `clay-ink`→`palette.clayInk`, `sky`→`palette.blue`, `olive`, `fig`→`palette.shop`. The screens' layouts are in the Wind design canvas; the build rules are in `.agents/skills/wind-design/SKILL.md`.
