# Components

Boards: **Foundations**, **Components** (page "System"). New components live in `src/wind-kit.tsx` (added 3 Dec, type-checked; `LiveStrip` (Home) and `CodeCells` (order codes) are in use since 1.1.14; `ServiceTiles` (23 Dec, replacing `ServiceTabs`), `SearchPill`, `ProfileChip`, `MapChip` and `QuickChips` on Home, and `OptionRow` on Book. `CaptainBadge` lives with `CaptainCard`, and `EmptyScene` with `Art`.) Existing primitives stay in `src/ui.tsx` and `src/parts.tsx`.

## 1. Token additions (`src/theme.ts`)

Everything else is unchanged. Add:

```ts
export const sizes = { touchMin: 48, control: 48, controlLg: 56, controlSm: 40, row: 56, rowTall: 64, tabbar: 64,
  sheetPeek: 176, pinPanel: 196, adminRail: 248, contentMax: 640 } as const;
export const sheet = { full: 0.92, peekMax: 0.45, radius: 24, grip: { width: 40, height: 5, area: 48, touch: 48 }, side: 340 } as const;
export const motion = {
  press: { scale: 0.97, ms: 120 }, choice: 160, appear: { ms: 240, stagger: 40 },
  sheetSpring: { damping: 26, stiffness: 240, mass: 0.9 },
  padding: 240, pinLift: { px: 14, ms: 160 }, cameraFit: 600, livePulse: 900, searchRings: 2400,
  ease: [0.23, 1, 0.32, 1] as const,
} as const;
/** Paint order over the map. Anything floating is pointerEvents="box-none" outside its own hit area. */
export const layers = { map: 0, mapOverlay: 1, pin: 2, controls: 3, topBar: 4, sheet: 5, dock: 6, modal: 7, toast: 8 } as const;
```

`map-sheet.tsx` already exports `PEEK_MAX` and `FULL_RATIO`; when `sheet` lands in `theme.ts`, read them from there.

## 2. Composition rules

- **One hero** per screen (ETA, fare, the decision or the question), `display` 28/48 or larger on a decision screen (44/64 for the cash to collect and the price to offer).
- **One primary** per screen. On a map screen it sits in the sheet's footer (`controlLg` 56, full width, obsidian `action` fill with `onAction` text and trailing price in `onAction`). Second choices are `secondary` (soft fill) or `outline`; destructive ones are text in the danger colour, never filled.
- **Rows, not cards.** A list is rows on the ground with hairlines or grouped inside a Wind 5 `Plate`. A card is only the live object (Home's live strip) or the decision (an offer, a consent request). Never a card in a card, never a grey panel on a grey ground.
- **Shape means something.** Rounded-12 (`radius.md`) for buttons, fields and chips; rounded-16 (`radius.lg`) for plates over the map, option rows, lists and `SignPanel`; rounded-20 (`radius.xl`) for cards; rounded-24 (`sheet.radius`) for sheets. Pill only for switches and progress marks. A tinted tile only behind a service-line glyph.
- **State is a mark and the fixed word** (`StateMark` + the vocabulary in the design-system README). A filled badge only for live and problem.
- **Floating on the map:** 48 px controls joined in a `ControlStrip` (`surface`, `shadow-float`; 44 px minimum for MapLibre's compact web credits). Top start: identity or back; top end: Roads, Help or Report; end corner above the peek: locate, zoom, Recenter, Safety.

## 3. Catalogue

| Component | File | Status | Used on boards |
| --- | --- | --- | --- |
| `MapSheet` (detents, resting-peek padding, dim) | `map-sheet.tsx` | **changed** (done) | every map screen |
| Pin panel (fixed height) | `app/book.tsx` | **changed** (done) | P-Pin, MapPin |
| `MapControls` | `wind-kit.tsx` | new | all map screens |
| `MapChip` | `wind-kit.tsx` | **used** on Home (Roads; the name when profiles are off) | P-Home (Roads), C-* (Report), step titles |
| `ProfileChip` | `wind-kit.tsx` | **used** on Home | P-Home, C-Offline, C-Online |
| `ServiceTiles` | `wind-kit.tsx` | **used** — `tall`, `medium` and `flat` geometries replace `compact`; flat geometric hero objects | P-Home, P-HomeActive |
| `QuickChips` | `wind-kit.tsx` | **used** — 48 dp Home and Work slots plus icon-only add | P-Home |
| `Art`, `ArtScene` | `art.tsx`, `art-scene.tsx` | **used** — one flat geometric family, with 480 px hero objects and Day/Night hills | Home, Book, Shop, Welcome, empty states, done moment, profile switch |
| `EmptyScene` | `art-scene.tsx` | **used** — still 128 dp decorative hills with a 72 dp object | empty Orders, Roads and driver idle |
| `CaptainBadge` | `order-plates.tsx` | **used** — 48 dp muted person badge and approval corner mark | CaptainCard |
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

Password fields with `revealable` start masked. The trailing 48 dp eye announces Show password or Hide password in the current language. Locking the field, navigating away or leaving the app masks it again. The keyboard and browser keep the same field and autofill purpose.

### `Button` additions (`src/ui.tsx`)

```ts
// variant: add 'secondary' — the soft second choice that is clearly enabled (action-soft fill, on-action-soft label, 7:1).
secondary: { bg: palette.olivePale, fg: colors[name].onActionSoft },
// size: add 'lg' — the one docked primary on a map screen.
const large = s === 'lg';   // style: { minHeight: sizes.controlLg, borderRadius: radius.lg }, label 16 semibold
```
Keep `soft` as the outline it is today (the 17 Nov review), so existing screens do not change until their slice.

## 4. Component specs

**MapSheet** — props `header`, `notices`, `footer`, `children`, `open`, `onOpenChange`, `onPeek`, `onPeekSpace`, `scrollHeader`, `openHeaderScrolls`, `compactFooter`, `safeBottom`, `expandedRatio`, `topClearance`, `onRefresh`. Peek = grip 48 + header + footer; capped at 45% (header scrolls past that, and `footer` container caps at the remaining peek budget). Full = 92%, capped at `(room - max(insets.top, topClearance))` so expanded sheets stop below top map chrome. With `openHeaderScrolls` (portrait), opening the sheet moves `header` to the top of the scrolling body so the whole sheet scrolls as one while `notices` stay pinned above it. A drag never reports padding; release reports once. Open: the map gets a dim scrim (`sheetDepth.dim`, 24% day) that collapses the sheet on tap, and portrait floating map controls hide while open. Landscape under 520 high: 340 side sheet on the reading end, no dim. Back (Android) collapses an open sheet first.

**Pin panel** — one unmeasured height (`src/pin-layout.ts`: `ADDRESS` 54 × scale, `SLOT` 48 × scale, `confirm` ≥ 52, plus safe area). Top bar: joined `ControlStrip` with Back, `StopMark` + step title, and Search (hidden on `mapFailed`). Vertical `ControlStrip` above the panel: locate, zoom, aerial toggle, plus mapped-place phone/website actions so the 320 dp panel stays uncrowded. Bottom fixed-height panel: address `title` 1 line + caption 1 line (or kit `Skeleton`), postcode/coach slot (`48 dp` minimum), and one primary Confirm (or Search when `mapFailed`). No field, no coordinates text, no second button.

**MapControls** sit 16 from the end edge and 16 above the sheet’s resting peek. On the right, leave room for the 44-point map credits button plus an 8-point gap. Use 48-point buttons (44-point compact web credits) joined in `ControlStrip`. In landscape add the side sheet’s width. Children are `IconButton`s (locate, zoom in, zoom out, Recenter, Safety).

**ServiceTiles** — show enabled lines only (ONE-13). Each tile is a radio in a named group. Off: white surface with a 1 px `line` border. Selected: `actionSoft` fill with a 2 px `forest` ink border, ink label, and 1 px padding compensation so nothing shifts. `tall` is 96 dp with a 76 dp hero object, `medium` is 68 dp with 8 dp top and a 44 dp object stacked above the label, and `flat` is a 48 dp row with a 36 dp object and no selection scaling. The medium object sits 12 dp higher. The taxi follows reading direction, the parcel drops and the bag swings. Reduced motion shows the selected state immediately. Live orders, short rooms and text above `wrapAbove` use flat.

**Art** (`src/art.tsx`) — all service and empty-state objects come from the flat geometric WebP family. Use `hero` for objects above 52 dp and for matching completed orders where a hero exists. Only vehicles turn in Arabic. `EmptyScene` is a 128 dp still, decorative scene with a Day/Night hills strip and a 72 dp object. Pictures are hidden from screen readers and visible labels carry the meaning. `ArtScene` enters once and settles. Reduced motion shows a still picture.

**QuickChips** — one 48 dp row with 8 dp gaps, `card` fill, `field` edge and radius 12. Home and Work show their 20 dp icons and labels, book a saved place immediately, or announce Save to my places and open `/places?add=home|work`. The trailing add control is 48×48 and icon-only and opens `/places?add=other`.

**CaptainBadge** — a 48 dp muted square with radius 12, a 1 px line edge and a 26 dp person glyph. An approved captain gets an 18 dp card disc with the shield in the corner. `CaptainCard` orders name and rating first, then the complete LTR plate and vehicle. A missing non-bicycle plate says `Plate number: —` in attention ink.

**EmptyScene** — a full-width, 128 dp, radius-20 decorative scene. Day and Night hills are quiet grey ridges with a stone town and road, no van and no yellow. The 72 dp hero object stands on the strip and never animates.

**SearchPill** — 52 tall, sunken fill, search icon, the question in `title` with 10 vertical padding so Arabic marks above and below are not clipped. `clamp` caps a long Shop address (Home: 2 lines). When the visible question isolates user text, `accessibilityLabel` gives the spoken form without bidi marks. Its words follow the service: "Where to?", "Where are you sending it?", "Deliver to …".

**LiveStrip** — card, 64 min height (in the closed peek `liveStripForm` picks the largest form that fits: the card, a one-line title with its caption, or one 48 line with the state alone. Below the full card a long state ends in "…" after its first words, because a shortened order beats a hidden one; the tap opens it and the spoken label says it whole): state mark, title (state word + the one number: "On the way · 12 min"), one caption line (who · plate · where), chevron. At most two on Home, then "N more current orders" as a text link. Attention states colour the title amber.

**OptionRow** — 72 min with a caption, 56 without one, radius 12, 1 px `field` edge (3:1 on paper), 2 px forest edge when selected (the padding gives back the extra pixel, so content does not move), a line tile (or a muted tile for an `icon` without a line), title, one caption, price at the end, read left to right. Above `wrapAbove` text size the price goes under the title. Radio semantics; the spoken name is title, caption and price. Rows stack with 8 between inside a `radiogroup`. On Book the chosen row shows no price: the footer carries it.

**PersonRow** — 64: neutral `Avatar` (`muted` fill with `ink` initial), name and rating (amber-gold `#8A4600` star by day for ≥ 6:1 contrast, `#FFC72C` yellow by night), plate (LTR, outlined) and vehicle, message and call as 48 dp buttons on the sunken fill.

**JourneyRail** — the trip drawn as a road, 28 tall, shared by Ride, Send and Shop (`booked`, `matched`, `on the way`, `arrived`, `done`). Behind the order: the ink pickup ring (`StopMark`) and a solid 5 px ink line. Ahead: lane dashes in `line`, then the solid ink destination pin. The order itself is a 28 taxi-yellow rounded square (`radius.sm`) with an ink car (`live`) or ink dot, which moves along the road when the step changes (600 ms; at once under reduced motion). Done: the marker turns to ink (`forest`) with a crisp check in `ground` in both themes. It is one progress bar to a screen reader.

**Route marks** — one drawing of a route everywhere (`StopMark` in route line, search fields, road rail and map): pickup is an open ink ring, destination is a solid ink pin, and an ink line joins them. Green is the Send line and money, never a route mark, a tab or a focus edge.

**Awning** — the Shop line's own mark. Open: scallops in the Shop colour and tint. Closed: rolled up to a plain bar. It is hidden from screen readers, because the Open/Closed `Badge` always says the state in words.

**ShopCover, ItemPicture** (`src/shop-pictures.tsx`, 23 Dec 2026) — a shop leads with its cover photo, or, without one, its kind's flat object on the Shop tint under the `Awning`. A closed shop's cover is dimmed and its `Badge` says so. An item shows the shop's photo, or the object its name matches (`src/shop-art.ts`), or its kind's object: never a grey box. Photos fade in over the object and fall back to it when they fail, so a slow or broken download never leaves a hole.

**KindRail, KindGrid** — the kinds of shop as objects with names. The rail filters the shop list (radio group, "All" first). The grid is the shop owner's first question: what do you sell?

**PhotoField** (`src/photo-field.tsx`) — one square: the photo or a dashed place for it, with Take a photo and Choose a photo, progress while it uploads, and Remove. The picture is turned upright and shrunk on the phone before it is sent. A failed upload keeps the old photo.

**StarterShelf, StarterRail** (`src/merchant-starters.tsx`) — ready items for the shop's kind, each with its object and an empty price. The owner types prices and adds the ones with a price in one tap. Items already in the shop are not offered again.

**ShopItemSheet** (`src/shop-item-sheet.tsx`) — a shop item with choices opens this sheet instead of going into the cart. Each group is a radio group (one choice) or checkboxes ("Up to N", "2 to 3", or "Choose 2" when the number is fixed), with its extra price at the end of the row. A choice is made for the customer only when there is nothing else to pick. The one primary names the group still missing, then carries the exact price it adds. Items without choices keep the inline quantity control.

**Parcel pin** — the applicable fare lives on Confirm. The price comparison belongs in the review and the missing-pin card. Avoid a second price on the street map.

**PaymentMethodSelector** (`src/payment-method-selector.tsx`) — multi-rail checkout selector rendered via kit `Choices` + `Txt` (`c.paymentMethod`) from `useCopy().paymentMethods`. Returns `null` when fewer than 2 active rails exist (Palestine today: no change on screen), and fails closed to `effectivePaymentRail()` if a selected rail becomes unavailable. Mounted end to end in booking (`src/app/book.tsx`, inside the review sheet after the ride/parcel review) and Shop checkout (`src/app/shop/cart.tsx`, above the total). The chosen rail is saved in the command (`PendingBooking.payload.paymentMethod`, `ShopDelivery.paymentMethod`; absent is cash), validated by `POST /api/orders` (`validateOrderPaymentRail`: unknown 400 `invalid_payment_method`, inactive 409 `payment_method_unavailable`) and stored as `orders.payment_method`. Disclosure follows the rail: cash keeps the cash-only button and terms verbatim (`parcelRequestCash`, `rideRequestCash`, `bookingCashTerms`, parcel cash terms, `shopCashAtDoor`, `noChangeBook`); a non-cash rail shows `parcelRequestPay` / `rideRequestPay`, `payByRail`, `rideRuleRail` (the ride rule without its cash terms) and the `total` title, and hides the parcel cash who-pays choice.

**Countdown** — label and mm:ss (a multi-day hold, such as the office hold: minutes, then hours) in the state's colour, a 6 px meter, and the outcome sentence: what happens at zero ("If time runs out, it goes to another captain."). Server clock (`serverOffset()`), never the device clock (finding §7.1).

**Banner** — 48 min, radius 12: icon, one line, the fix as a text action. Attention (amber) for things the person can fix now; neutral for information; problem (solid red) only for a real failure.

**Note** — icon and one sentence in flow, no box. For required facts: cash and change, custody, prohibited goods, what a confirm starts.

**CodeCells** — 40×48 (in a sheet) or 52×60 (the arrival screen), sunken fill, `display` digits, LTR, read as separate digits.

**ProfileChip** — 48 dp control (`sizes.control`): avatar 32 (with the red dot when another profile needs you), the first name or, for a captain, the state in its place (dot + Online/Offline; the two do not fit beside the Roads chip on a 360 phone), chevron. Opens Switch profile. The avatar is the shared `Avatar`, whose letter does not scale, so it stays inside the disc at 200%. The name stays on one line and shrinks before the chevron is pushed off. The chip shrinks in its row. The spoken name is the plain first name and how many updates wait in other profiles. `MapChip` and `ProfileChip` use the float shadow and 4 vertical padding.

**ProfileDock** (`src/profile-dock.tsx`, state in `src/profile-dock-state.ts`; rewritten 23 Dec 2026) — hold the account tab for 260 ms, slide up without lifting, let go on a profile. One finger, one movement. The rows (Shop, Captain, Personal, with the nearest to the thumb last) rise from the tab over a scrim; the row under the finger grows and takes ink, and a haptic tick marks each change. Letting go on a row switches with a full-screen moment: the profile's object and name, then its Home. Letting go on empty space leaves the rows open for a normal tap; sliding back to the tab and letting go closes them. A switch that needs a yes (a captain online, an unsaved draft) asks in the same place with one sentence and two actions. A plain tap still opens Account, and Account keeps its Switch row, so nobody has to know the gesture. Screen readers get "Switch profile" as an action on the tab, which opens the list screen. The dock closes on outside press, Android Back and web Escape. Reduced motion: the rows and the moment appear without movement.

**Screen** (`ui.tsx`, V1 fixed in code) — the frame every non-map page uses: `KeyboardAvoidingView` (`overflow: 'visible'`) > `ScrollView` (`screenScrollStyle` `overflow: 'scroll'` on web) + optional pinned `footer` and `onRefresh`. Neither container sets `overflow: 'hidden'` (`SYSTEM.md` §7.5, V1): clip paint on a child, never the scroll. The footer (`BoundedFooter`) stays reachable with the keyboard open; a focused field scrolls into view above it.

**Empty** (`ui.tsx`) — `icon`, `title`, optional `body`, optional `action`. The title states the state (\"No saved places yet\"), never repeats the screen's own title. Give it an `action` whenever a next step exists (a labelled button into the flow that fills the list); an error page's `action` is the way back or home. One `Empty` per page, centred in the free area, under the `Header`.

**ListRow** (`ui.tsx`) — `label` names the field it controls (\"Pickup time\"), `value` holds the current choice. A service or screen name is never a row label.

## 5. Accessibility, every component

- Touch targets 48 minimum with 8 between (44 minimum for compact web map credits); text 4.5:1 in Day and Night; non-text marks ≥ 3:1; focus ring 2 px `focus` with 2 px offset on web.
- Icon-only buttons have an `accessibilityLabel`; decorative icons are hidden.
- Live regions announce state changes once (the order screen's announcer pattern).
- Reduced motion: no pulse, no rings (one static ring), no pin lift; padding and camera changes are instant.
- Arabic: layout mirrors through `row`/`rtl` from `useCopy()`; directional icons flip; numbers, codes, plates and phones stay LTR; user-written names go through `isolate()` on screen, and every spoken label through `aloud()` (the shared components do it; a raw primitive or an announcement does it itself).

## Wind 5 pieces (24 December 2026)

- **`SignPanel`** (`src/wind-kit.tsx`): the white hero card of a screen (`colors.sign` = `#FFFFFF` Day with `shadow`, `#16191F` Night with 1 px hairline), with the fact that matters now (arrival, money, a new shop order, a pickup code). One a screen; never a filled colour block. Text on it is `colors.onSign` (`#111318` / `#F4F6FA`) or `colors.onSignSoft`; warnings use `palette.warn` and urgent clocks use `palette.error`. Turn-by-turn driving navigation uses `colors.banner` / `colors.onBanner` (`#111318` / `#FFFFFF`, Night `#23272F` / `#F4F6FA`) with the yellow maneuver glyph.
- **`Plate` and `PlateRow`** (`src/order-plates.tsx`): every other list or group of facts. Rows are split by a one pixel gap, never by lines a screen draws itself. `pad` for text rows, `paddingHorizontal: 16` around a `ListRow`.
- **`LightFilter`** (`src/light-filter.tsx`): filters over a list. `FilterChips` stays for choosing a value in a form.
- **`AdminLine`** (`src/admin-layout.tsx`): one surface per row of an operator's list, two pixels apart. A count that waits for the operator stands on yellow.
- **`Field inline` and `Field bare`** (`src/ui.tsx`): `inline` puts a short number beside its label for settings forms (large text puts the label back on top); `bare` hides the visible label while keeping `accessibilityLabel` and draws a 24-radius single-to-multi-line (48–112 dp) pill composer for Chat.
- **`Check pill`** (`src/ui.tsx`): compact 48 dp pill toggle with `role="checkbox"` and optional separate `accessibilityLabel` (used for Chat's `Messages only` control).
- **`Loading failed error={error}`** (`src/ui.tsx`): nothing arrived. It says why and offers Retry on one plate; a screen shows no second message. `ErrorText` is for something the person must correct, or a refresh that failed over data still on screen.
- **`Card tone="warn"`**: a decision that waits on the person, a plate with a warn edge.
- **Rows that wrap**: for the growing child use `flex: 1` with a `minWidth`. On a phone, Yoga ignores `flexBasis` when a wrapping row has exactly one child that both grows and shrinks, so the row never wraps and the text falls to one letter a line. A short figure (a clock, an order code) takes `flexGrow: 1, flexShrink: 0`.
- **Large text**: decide with `useTextScale() > wrapAbove`, which also sees text enlarged in a browser; `useWindowDimensions().fontScale` does not.
