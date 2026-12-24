# Components

Boards: **Foundations**, **Components** (page "System"). New components live in `src/wind-kit.tsx` (added 3 Dec, type-checked; `LiveStrip` (Home) and `CodeCells` (order codes) are in use since 1.1.14; `ServiceTiles` (23 Dec, replacing `ServiceTabs`), `SearchPill`, `ProfileChip` and `MapChip` on Home and `OptionRow` on Book since 6 Dec; the rest wait for their slices). Existing primitives stay in `src/ui.tsx` and `src/parts.tsx`.

## 1. Token additions (`src/theme.ts`)

Everything else is unchanged. Add:

```ts
export const sizes = { touchMin: 48, control: 48, controlLg: 56, controlSm: 40, row: 56, rowTall: 64, tabbar: 64,
  sheetPeek: 176, pinPanel: 188, adminRail: 248, contentMax: 640 } as const;      // controlLg, rowTall, pinPanel are new
export const sheet = { peekMax: 0.45, full: 0.92, radius: 24, grip: { width: 36, height: 4, area: 48 }, dim: 'rgba(14,31,25,0.18)' } as const;
export const motion = {
  press: { scale: 0.97, ms: 120 }, choice: 160, appear: { ms: 240, stagger: 40 },
  sheetSpring: { damping: 30, stiffness: 300, mass: 0.9, overshootClamping: true },
  padding: 240, pinLift: { px: 14, ms: 160 }, cameraFit: 600, livePulse: 900, searchRings: 2400,
  ease: [0.23, 1, 0.32, 1] as const,
} as const;
/** Paint order over the map. Anything floating is pointerEvents="box-none" outside its own hit area. */
export const layers = { map: 0, mapOverlay: 1, pin: 2, controls: 3, topBar: 4, sheet: 5, dock: 6, modal: 7, toast: 8 } as const;
```

`map-sheet.tsx` already exports `PEEK_MAX` and `FULL_RATIO`; when `sheet` lands in `theme.ts`, read them from there.

## 2. Composition rules

- **One hero** per screen (ETA, fare, the decision or the question), `display` 28/48 or larger on a decision screen (44/64 for the cash to collect and the price to offer).
- **One primary** per screen. On a map screen it sits in the sheet's footer (`controlLg` 56, full width, price as a trailing figure in lime). Second choices are `secondary` (soft fill) or `outline`; destructive ones are text in the danger colour, never filled.
- **Rows, not cards.** A list is rows on the ground with hairlines. A card is only the live object (Home's live strip) or the decision (an offer, a consent request). Never a card in a card, never a grey panel on a grey ground.
- **Shape means something.** Pill: primary buttons and anything floating on the map. 12: fields and selectable options. Underline: switching a view. A tinted tile only behind a service-line glyph.
- **State is a mark and the fixed word** (`StateMark` + the vocabulary in the design-system README). A filled badge only for live and problem.
- **Floating on the map:** 44 px, `surface`, `shadow-float`. Top start: identity or back; top end: Roads, Help or Report; end corner above the peek: locate, zoom, Recenter, Safety.

## 3. Catalogue

| Component | File | Status | Used on boards |
| --- | --- | --- | --- |
| `MapSheet` (detents, resting-peek padding, dim) | `map-sheet.tsx` | **changed** (done) | every map screen |
| Pin panel (fixed height) | `app/book.tsx` | **changed** (done) | P-Pin, MapPin |
| `MapControls` | `wind-kit.tsx` | new | all map screens |
| `MapChip` | `wind-kit.tsx` | **used** on Home (Roads; the name when profiles are off) | P-Home (Roads), C-* (Report), step titles |
| `ProfileChip` | `wind-kit.tsx` | **used** on Home | P-Home, C-Offline, C-Online |
| `ServiceTiles` | `wind-kit.tsx` | **used** — replaced `ServiceTabs` on Home (23 Dec) | P-Home, P-HomeActive |
| `Art`, `ArtScene` | `art.tsx`, `art-scene.tsx` | **used** — the 3D object set | Home, Book, Shop, Welcome, empty states, done moment, profile switch |
| `ShopCover`, `ItemPicture`, `KindRail`, `KindGrid` | `shop-pictures.tsx` | **used** — replaced `ShopFront` | P-ShopList, P-Store, S-Items |
| `PhotoField` | `photo-field.tsx` | **used** | S-Items, S-Settings |
| `StarterShelf`, `StarterRail` | `merchant-starters.tsx` | **used** | S-Items |
| `ProfileDock` | `profile-dock.tsx` | **used** | every tab bar |
| `SearchPill` | `wind-kit.tsx` | **used** on Home | P-Home |
| `LiveStrip` + `StateMark` | `wind-kit.tsx` | **used** — replaced Home's order card | P-HomeActive |
| `OptionRow` | `wind-kit.tsx` | **used** — replaced the service `Press` blocks in `book.tsx` | P-Review, P-SendDetails |
| `PersonRow` | `wind-kit.tsx` | new | P-Matched … P-OnTheWay, C-ToPickup … C-InTrip |
| `JourneyRail` | `wind-kit.tsx` | new | P-Searching, C-Apply, S-Open |
| `Countdown` | `wind-kit.tsx` | new — the outcome sentence is required | P-AtPickup, P-Consent, C-Offer, C-AtPickup |
| `Banner` | `wind-kit.tsx` | new — the blocker and its fix in one line | P-SystemStates, C-Offline (GPS off) |
| `Note` | `wind-kit.tsx` | new — cash, custody, safety facts in flow | P-Review, P-Cart, P-TripExceptions |
| `Skeleton` | `wind-kit.tsx` | new | P-Pin, every loading list |
| `CodeCells` | `wind-kit.tsx` | **used** (read-only); typing stays `CodeField` | P-OnTheWay, P-Arrived, P-ParcelLive |
| `Button` `variant="secondary"`, `size="lg"` | `ui.tsx` | **added** (PR14) | everywhere |
| `Txt`, `IconButton`, `Press`, `ListRow`, `Badge`, `Pulse`, `Radar`, `Empty`, `CodeField`, `Choices`, `FilterChips`, `Stepper`, `TabBar`, `Field`, `Check` | `ui.tsx` | keep | — |
| `RouteLine` | `parts.tsx` | keep, restyle as the floating route card (board P-Review): ring/square marks, 36 px lines, swap at the end | P-Review |
| `OrderRow` | `parts.tsx` | keep; trailing column = money over the state word | P-Orders, C-Trips |

### Password visibility (`src/ui.tsx`)

Password fields with `revealable` start masked. The trailing 44 dp eye announces Show password or Hide password in the current language. Locking the field, navigating away or leaving the app masks it again. The keyboard and browser keep the same field and autofill purpose.

### `Button` additions (`src/ui.tsx`)

```ts
// variant: add 'secondary' — the soft second choice that is clearly enabled (action-soft fill, on-action-soft label, 7:1).
secondary: { bg: palette.olivePale, fg: colors[name].onActionSoft },
// size: add 'lg' — the one docked primary on a map screen.
const large = s === 'lg';   // style: { minHeight: sizes.controlLg, borderRadius: 28 }, label 16 semibold
```
Keep `soft` as the outline it is today (the 17 Nov review), so existing screens do not change until their slice.

## 4. Component specs

**MapSheet** — props `header`, `footer`, `children`, `open`, `onOpenChange`, `onPeek`, `onPeekSpace`, `scrollHeader`, `compactFooter`, `safeBottom`, `expandedRatio`, `topClearance`, `onRefresh`. Peek = grip 48 + header + footer; capped at 45% (header scrolls past that, and `footer` container caps at the remaining peek budget). Full = 92%, capped at `(room - max(insets.top, topClearance))` so expanded sheets stop below top map chrome. A drag never reports padding; release reports once. Open: the map gets an 18% dim that collapses the sheet on tap, and portrait floating map controls hide while open. Landscape under 520 high: 340 side sheet on the reading end, no dim. Back (Android) collapses an open sheet first.

**Pin panel** — one height (`PIN_PANEL` 188 + text-size growth + safe area). Row 1: ring (pickup) or clay square (destination) + the step's word. Row 2: address `h2` one line + area caption one line, or two skeletons; a 44 px search button at the end. Row 3: the primary (Confirm / Search when outside or map failed). No field, no coordinates text, no second button.

**MapControls** sit 16 from the end edge and 16 above the sheet’s resting peek. On the right, leave room for the 44-point map credits button plus an 8-point gap. Use 44-point buttons with 8 between them. In landscape add the side sheet’s width. Children are `IconButton`s (locate, zoom in, zoom out, Recenter, Safety).

**ServiceTiles** — three equal tiles, each with its own 3D object (car, parcel, bag) over its name. The chosen tile takes the line's tint and an ink edge; its object grows from 0.94 to 1.1, lifts 5 px and makes its own short entrance (the car drives in, the parcel drops, the bag swings; 460 ms). With an order in progress, or above `wrapAbove`, the tiles are flat: a 34 px object beside the word. Only enabled lines appear (ONE-13). The choice is remembered. Above `wrapAbove` text size the tiles take the width their words need and wrap. A radio group named by its `label` prop (Home: "Service"); each tile is a radio with `checked`, because picking one changes the question and the map, not a panel below it.

**Art** (`src/art.tsx`) — Wind's own 3D objects, rendered from code in `scripts/art` (three.js, offline) to transparent WebP: one light, soft edges, limestone, clay and ink with honest food colours. No text, no brand marks, no people. `Art` is always decorative: it is hidden from screen readers and the words next to it carry the meaning. Use it where a thing is being chosen or celebrated (a service, a vehicle, a kind of shop, an item without a photo, an empty list, a finished order). Never on a row of settings, in a warning, or beside money. `ArtScene` lets one object enter and settle; under reduced motion it is simply there. To add one, add its model and run `node scripts/art/render.mjs <name>` in the sandbox.

**SearchPill** — 52 tall, sunken fill, search icon, the question in `title` with 10 vertical padding so Arabic marks above and below are not clipped. `clamp` caps a long Shop address (Home: 2 lines). When the visible question isolates user text, `accessibilityLabel` gives the spoken form without bidi marks. Its words follow the service: "Where to?", "Where are you sending it?", "Deliver to …".

**LiveStrip** — card, 64 min height: state mark, title (state word + the one number: "On the way · 12 min"), one caption line (who · plate · where), chevron. At most two on Home, then "N more current orders" as a text link. Attention states colour the title amber.

**OptionRow** — 72 min with a caption, 56 without one, radius 12, 1 px `field` edge (3:1 on paper), 2 px forest edge when selected (the padding gives back the extra pixel, so content does not move), a line tile (or a muted tile for an `icon` without a line), title, one caption, price at the end, read left to right. Above `wrapAbove` text size the price goes under the title. Radio semantics; the spoken name is title, caption and price. Rows stack with 8 between inside a `radiogroup`. On Book the chosen row shows no price: the footer carries it.

**PersonRow** — 64: avatar (forest with lime initial), name and rating, plate (LTR, outlined) and vehicle, message and call as 44 round buttons on the sunken fill.

**JourneyRail** — the trip drawn as a road, 24 tall, shared by Ride, Send and Shop (`booked`, `matched`, `on the way`, `arrived`, `done`; updated 21 Dec 2026). Behind the order: the ink pickup ring and a solid 4 px ink line. Ahead: lane dashes in `field`, then the clay destination square. The order itself is a 24 ink disc with a clay centre (Night: limestone disc, same centre), which moves along the road when the step changes (600 ms; at once under reduced motion). When `live` is true on an active, non-held order the centre is a `Pulse`. Done: the disc is on the destination, clay with a dark check in both themes. It is one progress bar to a screen reader.

**Route marks** — one drawing of a route everywhere (route line, search fields, road rail): pickup is a 12 ink ring, destination a 12 clay square (radius 3), and a 4 px ink line joins them. Green is the Send line and money, never a route mark, a tab or a focus edge.

**Awning** — the Shop line's own mark. Open: scallops in the Shop colour and tint. Closed: rolled up to a plain bar. It is hidden from screen readers, because the Open/Closed `Badge` always says the state in words.

**ShopCover, ItemPicture** (`src/shop-pictures.tsx`, 23 Dec 2026) — a shop leads with its cover photo, or, without one, its kind's 3D object on the Shop tint under the `Awning`. A closed shop's cover is dimmed and its `Badge` says so. An item shows the shop's photo, or the object its name matches (`src/shop-art.ts`), or its kind's object: never a grey box. Photos fade in over the object and fall back to it when they fail, so a slow or broken download never leaves a hole.

**KindRail, KindGrid** — the kinds of shop as objects with names. The rail filters the shop list (radio group, "All" first). The grid is the shop owner's first question: what do you sell?

**PhotoField** (`src/photo-field.tsx`) — one square: the photo or a dashed place for it, with Take a photo and Choose a photo, progress while it uploads, and Remove. The picture is turned upright and shrunk on the phone before it is sent. A failed upload keeps the old photo.

**StarterShelf, StarterRail** (`src/merchant-starters.tsx`) — ready items for the shop's kind, each with its object and an empty price. The owner types prices and adds the ones with a price in one tap. Items already in the shop are not offered again.

**ShopItemSheet** (`src/shop-item-sheet.tsx`) — a shop item with choices opens this sheet instead of going into the cart. Each group is a radio group (one choice) or checkboxes ("Up to N", "2 to 3", or "Choose 2" when the number is fixed), with its extra price at the end of the row. A choice is made for the customer only when there is nothing else to pick. The one primary names the group still missing, then carries the exact price it adds. Items without choices keep the inline quantity control.

**Parcel pin** — the applicable fare lives on Confirm. The price comparison belongs in the review and the missing-pin card. Avoid a second price on the street map.

**PaymentMethodSelector** (`src/payment-method-selector.tsx`) — multi-rail checkout selector rendered via kit `Choices` + `Txt` (`c.paymentMethod`) from `useCopy().paymentMethods`. Returns `null` when fewer than 2 active rails exist (Palestine today: no change on screen), and fails closed to `effectivePaymentRail()` if a selected rail becomes unavailable. Mounted end to end in booking (`src/app/book.tsx`, inside the review sheet after the ride/parcel review) and Shop checkout (`src/app/shop/cart.tsx`, above the total). The chosen rail is saved in the command (`PendingBooking.payload.paymentMethod`, `ShopDelivery.paymentMethod`; absent is cash), validated by `POST /api/orders` (`validateOrderPaymentRail`: unknown 400 `invalid_payment_method`, inactive 409 `payment_method_unavailable`) and stored as `orders.payment_method`. Disclosure follows the rail: cash keeps the cash-only button and terms verbatim (`parcelRequestCash`, `rideRequestCash`, `bookingCashTerms`, parcel cash terms, `shopCashAtDoor`, `shopCashOnly`, `noChangeBook`); a non-cash rail shows `parcelRequestPay` / `rideRequestPay`, `payByRail`, `rideRuleRail` (the ride rule without its cash terms) and the `total` title, and hides the parcel cash who-pays choice.

**Countdown** — label and mm:ss (a multi-day hold, such as the office hold: minutes, then hours) in the state's colour, a 6 px meter, and the outcome sentence: what happens at zero ("If time runs out, it goes to another captain."). Server clock (`serverOffset()`), never the device clock (finding §7.1).

**Banner** — 48 min, radius 12: icon, one line, the fix as a text action. Attention (amber) for things the person can fix now; neutral for information; problem (solid red) only for a real failure.

**Note** — icon and one sentence in flow, no box. For required facts: cash and change, custody, prohibited goods, what a confirm starts.

**CodeCells** — 40×48 (in a sheet) or 52×60 (the arrival screen), sunken fill, `display` digits, LTR, read as separate digits.

**ProfileChip** — 44 pill: avatar 32 (with the red dot when another profile needs you), the first name or, for a captain, the state in its place (dot + Online/Offline; the two do not fit beside the Roads chip on a 360 phone), chevron. Opens Switch profile. The avatar is the shared `Avatar`, whose letter does not scale, so it stays inside the disc at 200%. The name stays on one line and shrinks before the chevron is pushed off. The chip shrinks in its row. The spoken name is the plain first name and how many updates wait in other profiles. `MapChip` and `ProfileChip` use the float shadow and 4 vertical padding.

**ProfileDock** (`src/profile-dock.tsx`, state in `src/profile-dock-state.ts`; rewritten 23 Dec 2026) — hold the account tab for 260 ms, slide up without lifting, let go on a profile. One finger, one movement. The rows (Shop, Captain, Personal, with the nearest to the thumb last) rise from the tab over a scrim; the row under the finger grows and takes ink, and a haptic tick marks each change. Letting go on a row switches with a full-screen moment: the profile's object and name, then its Home. Letting go on empty space leaves the rows open for a normal tap; sliding back to the tab and letting go closes them. A switch that needs a yes (a captain online, an unsaved draft) asks in the same place with one sentence and two actions. A plain tap still opens Account, and Account keeps its Switch row, so nobody has to know the gesture. Screen readers get "Switch profile" as an action on the tab, which opens the list screen. The dock closes on outside press, Android Back and web Escape. Reduced motion: the rows and the moment appear without movement.

**Screen** (`ui.tsx`) **target; V1 open** (`ui.tsx:193-194` still sets `overflow: 'hidden'` on both containers) — the frame every non-map page uses: `KeyboardAvoidingView` > `ScrollView` + optional pinned `footer` and `onRefresh`. Neither container sets `overflow: 'hidden'` (`SYSTEM.md` §7.5, V1): clip paint on a child, never the scroll. The footer (`BoundedFooter`) stays reachable with the keyboard open; a focused field scrolls into view above it.

**Empty** (`ui.tsx`) — `icon`, `title`, optional `body`, optional `action`. The title states the state (\"No saved places yet\"), never repeats the screen's own title. Give it an `action` whenever a next step exists (a labelled button into the flow that fills the list); an error page's `action` is the way back or home. One `Empty` per page, centred in the free area, under the `Header`.

**ListRow** (`ui.tsx`) — `label` names the field it controls (\"Pickup time\"), `value` holds the current choice. A service or screen name is never a row label.

## 5. Accessibility, every component

- Touch targets 44 minimum with 8 between; text 4.5:1 in Day and Night; focus ring 2 px `focus` with 2 px offset on web.
- Icon-only buttons have an `accessibilityLabel`; decorative icons are hidden.
- Live regions announce state changes once (the order screen's announcer pattern).
- Reduced motion: no pulse, no rings (one static ring), no pin lift; padding and camera changes are instant.
- Arabic: layout mirrors through `row`/`rtl` from `useCopy()`; directional icons flip; numbers, codes, plates and phones stay LTR; user-written names go through `isolate()` on screen, and every spoken label through `aloud()` (the shared components do it; a raw primitive or an announcement does it itself).

## Wind 5 pieces (24 December 2026)

- **`SignPanel`** (`src/wind-kit.tsx`): the one cobalt plate of a screen, with the fact that matters now (arrival, money, a new shop order, a pickup code). One a screen. Text on it is `colors.onSign` or `colors.onSignSoft`; yellow on it is `palette.clay`.
- **`Plate` and `PlateRow`** (`src/order-plates.tsx`): every other list or group of facts. Rows are split by a one pixel gap, never by lines a screen draws itself. `pad` for text rows, `paddingHorizontal: 16` around a `ListRow`.
- **`LightFilter`** (`src/light-filter.tsx`): filters over a list. `FilterChips` stays for choosing a value in a form.
- **`AdminLine`** (`src/admin-layout.tsx`): one surface per row of an operator's list, two pixels apart. A count that waits for the operator stands on yellow.
- **`Field inline`** (`src/ui.tsx`): a short number beside its label, for a long settings form. Large text puts the label back on top.
- **`Loading failed error={error}`** (`src/ui.tsx`): nothing arrived. It says why and offers Retry on one plate; a screen shows no second message. `ErrorText` is for something the person must correct, or a refresh that failed over data still on screen.
- **`Card tone="warn"`**: a decision that waits on the person, a plate with a warn edge.
- **Rows that wrap**: for the growing child use `flex: 1` with a `minWidth`. On a phone, Yoga ignores `flexBasis` when a wrapping row has exactly one child that both grows and shrinks, so the row never wraps and the text falls to one letter a line. A short figure (a clock, an order code) takes `flexGrow: 1, flexShrink: 0`.
- **Large text**: decide with `useTextScale() > wrapAbove`, which also sees text enlarged in a browser; `useWindowDimensions().fontScale` does not.
