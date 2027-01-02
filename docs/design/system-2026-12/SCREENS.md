# Screens

Every screen of every mode. Board names match the canvas. For each: the file, the job, the hero and the one primary action, the layout from top to bottom, every state, and the inventory — what was on the screen on 3 Dec and where it went. Strings: reuse the keys in `src/copy.ts` where they exist; **new** strings are listed with Arabic and English and must be added to both catalogues (the design-check budget only goes down, so remove the strings a screen no longer shows in the same change).

Shared rules for every map screen: map full bleed (`SceneMap fill` / `RouteMap fill`); floating chrome per `COMPONENTS.md §2`; one `MapSheet`; map insets `{ top: topBar, bottom: peek }` where `peek` comes from `onPeek`.

---

## Personal

### P-Home · Home — `src/app/(customer)/index.tsx`
- **Job:** say where you are going. **Hero:** the question. **Primary:** none; the search pill is the way in.
- **Layout:** map (browse: me dot, nearby cars) · top start `ProfileChip` (name, dot when another profile needs you) · top end `MapChip` Roads · end corner locate (done) · closed sheet header: `QuickChips` (Home, Work and icon-only add) directly above `ServiceTiles` when Ride or Send has no live order · `SearchPill` (words follow the service) · open sheet: saved and recent places · tab bar Home · Orders · Account.
- **States:** first paint from cache with skeleton rows · location off → `Banner` neutral "Location is off · Turn on" at the top of the sheet, search and pin still work · offline → `Banner` neutral "No connection" · map failed → sunken ground with Retry in the free area, sheet unchanged · active orders → P-HomeActive · Shop selected → the pill reads "Deliver to <last address>" and opens P-ShopList.
- **Inventory:** greeting card ("Good morning, Laila") → removed, the `ProfileChip` names the person · Help icon in the top row → Account › Help, and the live order's Help chip · "Use my current location" pill → locate button (done) · segmented Ride/Send/Shop → `ServiceTiles` · "Other current orders (5)" → P-HomeActive's "N more" link · "Later" → Review (When) · Roads chip → kept.

### P-HomeActive · Home with live orders
- Same as P-Home, plus up to two `LiveStrip`s at the top of the peek, most urgent first (attention before live before waiting), then "N more current orders" (text link to Orders), then the tabs and pill. The map shows the live car of the first strip if it is a ride.
- **Inventory:** the large order card (route, service, amber sentence, date, code, price) → `LiveStrip`: state word + one number in the title, who · plate · where in one caption; the code and price live on the order screen.
- **Strings:** the link reuses `personalMoreActive` "Other current orders ({n})" / "طلبات جارية أخرى ({n})"; no new key.

### P-Search · Where to? — `src/trip-search.tsx`
- **Job:** pick the place. **Hero:** the focused field. **Primary:** none (a row is the action).
- **Layout:** white top block: back, route fields (ring = pickup "Current location", square = destination, focused, clear button) · results as `PlaceRow`s: name, one detail line from `placeDetail()` (category · hours · town), distance at the end · "Set on map" row · "Saved" section · "Suggest a missing place" row at the end.
- **States:** empty query → saved then recent · typing → results (debounced) · coordinates, map link or Plus Code typed → one row "Set this point on the map" (existing GEO-03) · no result → "Set on map" first, then "Suggest a missing place" · location denied → the pickup field says "Choose pickup" instead of "Current location".
- **Keyboard (web):** an empty pickup keeps its locate button while it has focus, so Tab reaches it before the destination.
- **Inventory:** the floating outline "Suggest a place" button over the list (`book.tsx` `missingPlaceOverlay`) → the last row of the list · tinted circles behind every row icon → plain icons.
- **Locality preview:** A gated locality preview shows the official governorate and reviewed label; pricing still uses the served city.

### P-Place · Place details (new, WP18 data)
- **Job:** check a place found by search or tapped on the map. **Hero:** the place name. **Primary:** Set as destination (text button: Set as pickup).
- **Layout:** map centred on the place (destination square + label) · back · sheet: name `h1`; category · open state · closing time; town · street · distance; small secondary buttons Call (first valid number only, finding M6) and Website (only if `placeWebsite()` returns one); text button "Suggest an edit" · footer primary.
- **States:** no phone/website → those buttons are not rendered · closed now → "Closed · opens 08:00" in the open-state slot · approved suggestion → same layout.
- **New strings:** `placeSetDestination` "Set as destination" / "اجعلها الوجهة"; `placeSetPickup` "Set as pickup" / "اجعلها نقطة الاستلام"; `placeSuggestEdit` "Suggest an edit" / "اقترح تعديلًا".

### P-Pin · Set on map — `src/app/book.tsx` (pin step) — **done**
- See `MAP.md §3`. Keep the address and Search at the top, locate and zoom at the edge, and Confirm with the applicable quote at the bottom. Parcel customers can also ask Wind to check the pin. Keep area comparisons in the booking review.

### P-Review · Review and request — `src/app/book.tsx` (trip step)
- **Job:** confirm the trip and its price. **Hero:** the selected option's price. **Primary:** "Request ride ₪ 34" (`controlLg`, price trailing in `onAction`).
- **Layout** — fit the route in the clear part of the map. The floating route card has Back, two editable single-line stops and Swap. Read each stop’s role and full name aloud. Keep the closed sheet within `MAP.md §1` (45%). Show the service and time in one row when space allows. Stack them at compact widths. When expanded, the schedule, price, payment terms and service choices scroll together. Repeat the route only for pending recovery. Pin only the primary action above the bottom safe area.
- **States:** quoting → price slot keeps its width with a skeleton, primary disabled "Calculating price" · quote failed → "—" and the primary becomes "Try again" · `price_changed` 409 → the new price in the button and a toast "The price changed to ₪ 36" · service unavailable → `Banner` neutral with Retry · pending booking (recovery) → card in the header with Retry / Edit / Discard (existing logic, restyled as a card: it is the decision object) · locked while sending → whole sheet disabled with the primary "Sending…".
- **Inventory:** the two big service blocks with tinted tiles → `OptionRow`s · "Request" + "Calculating price…" under it → the primary's own label · promo, schedule, recipient, notes, contact → P-ReviewMore · `swapNotice` sentence → a toast with Undo.
- **New strings:** `reviewPriceFor` "Price for {km} km · {min} min" / "السعر لمسافة {km} كم · {min} د"; `reviewSlowAdds` "{name} slow +{m} min" / "{name} بطيء +{m} د".

### P-ReviewMore · Review, expanded (full detent)
- Dim the map and keep the collapse control visible. The pickup time, fare, payment terms, service options, schedule, rider details, notes and promo share one scroll area. Pin the action with the final total above the safe area.
- Keep the contact phone field in the form and show a missing or invalid number beside the field.
- When the last required field is completed while typing, show “Review fare” first. Its tap dismisses the keyboard and reveals the fare, payer, payment time and change warning. Only a separate Request tap can create the order.

### P-SendDetails · Send: parcel details
- **Primary:** "Request delivery ₪ 17". Sizes as `OptionRow` (Small · Medium · Large load), what it is, recipient name and phone, who pays (Me at pickup / Recipient at delivery — the amount in the section title), and the prohibited-goods `Note` with "What can I send" (SRS). Large load opens the freight fields (`FreightScopeForm`) below the sizes.

### P-Searching · Finding a driver — `src/app/order/[id].tsx`
- **Job:** wait, or pick a captain's offer. **Hero:** the state line and, when there are offers, "2 captains offered a price". **Primary:** none until an offer exists; each offer has Accept (first is primary, others secondary).
- **Layout:** map: route, three rings from the pickup (`Radar`; one static ring with reduced motion) · back + Help chip · sheet: state (hourglass + "Finding a driver · 1 min") with the order code at the end; offers as rows: avatar, name ★, "Fair price ★ 4.6 · 312 trips · vehicle", price, Accept · footer: outline "Cancel request" and the caption "Free until you accept a captain. Others may still accept ₪ 34." Offers stay at peek only when the first Accept fits above the footer; otherwise (including reassigned higher-offer cards) the sheet opens once and scrolls as one so Accept is never cut by Cancel.
- In short portrait windows, the collapsed customer sheet without offers uses a `label` heading and 4 dp vertical footer padding. The wait time follows the heading in the scrollable area. Keep the 48 dp grip, Cancel target and bottom safe inset. The sheet stays within 45% so map recovery remains reachable. Under 440 dp of visible height, the heading is `caption` in semibold ink beside a bare 16 dp hourglass (no rings) and Cancel is the 48 dp `sm` button, so state, wait and Cancel fit at 200% text.
- **States:** no offers → "Asking drivers near you" `h1` + `JourneyRail` step 0 · offers expire → row disappears with a toast · search window passed → P-TripExceptions (No driver).
- **Inventory:** the centred car tile in rings in the sheet → rings on the map at the pickup · "Help with this order" outline button → Help chip in the top bar.

### P-Matched · Driver heading to pickup
- **Hero:** minutes to pickup (`display`). **Primary:** none; Share trip (secondary) and Cancel (outline) in the footer.
- **Layout:** map follows the car to the pickup (ETA callout) · Recenter after a gesture · sheet: live badge "Driver heading to pickup", hero + "to <pickup>", `PersonRow` (plate LTR, vehicle, rating, message, call).
- **Inventory:** "Your driver" label → removed (the row says it) · "Captain approved by Wind" line → in the driver's profile sheet (tap the row).

### P-AtPickup · Driver at pickup
- **Hero:** "Ahmad is at the green gate" (`h1`). `Countdown` "Free waiting · 2:19 left" with the shipped outcome `rideGrace` ("No waiting fee applies"); at zero the captain may end the ride as a no-show, with no fare (`rideNoShowConfirm`). There is no waiting fee (SRS RIDE-06: a 5-minute grace only; A11Y-08). Footer secondary "I'm coming" (sends the quick message).
- **Parcel sender at pickup:** when the captain arrives at the sender's door, the top status card says the headline once (`pickupAtDoorTitle` or `pickupCodeGiveTitle`) with `JourneyRail`, the focus card (`SenderPickupCodeCard`) shows only the handoff rows (without code: Check the driver → cash line → delivery-code line; with code: description → large muted `CodeCells` → not-recipient warning → cash line; plus waiting countdown when active), and `CaptainCard` underneath owns Message and Call. Open-sheet management (`Details`, `Edit recipient`, `Tracking link`, `Custody`, quiet `Request return` row, `Cancel` danger row last) lives in one bottom `Plate`; the closed `Messages` row is hidden when `CaptainCard` / `DrivingTools` carries the message tool, and "Waiting for the driver's location" is hidden at `at_pickup` when no fix exists yet.

### P-OnTheWay · On the way
- **Hero:** minutes to destination; "Arrives 15:52" at the end of the badge row. Trip code with "Pay ₪ 34 cash, then give it" (required: who acts and what next). `PersonRow`. Footer: Share trip, Change destination (SPEC-change-destination). End corner: Safety (SPEC-safety-sos opens the SOS sheet).
- **Inventory:** the trip-code card leading the sheet → after the hero; its two-line explanation → one caption.

### P-Arrived · Arrived: pay and give the code
- Sheet ~56%: "You have arrived", "Pay Ahmad in cash", amount 44/64, divider, "Then give him this code", `CodeCells` lg, "The trip ends when he enters it." Footer quiet "The amount is wrong" → Help with the order.

### P-Receipt · Receipt and rating — `src/app/receipt/[id].tsx` + rating
- Full screen. "Trip completed" with check, amount "₪ 34 paid in cash", time · duration · distance, the route rail with times, "How was Ahmad?" five stars + compliment chips, "Was ₪ 34 fair?" five stars (SPEC-driver-offers §3), rows Receipt and "Report a problem — until 15:52 tomorrow · may end in account credit" (SRS TRK-09), footer Done (primary) and "Send something to this address" (quiet, FLOWS §4.2).
- **Not again** (21 Dec 2026): on a completed order, under the rating, a quiet button lets either person ask not to be matched with the other. It then says "Won't be matched again" with Undo. The other person is never told.

### P-ParcelLive · Parcel on the way
- Badge "On the way", "Small parcel" with the send glyph, hero minutes, "to Sami · Nablus, Rafidia St", delivery code with "Sami gives it to the driver at delivery", `PersonRow` for the captain, footer secondary "Send Sami the code and tracking" (share sheet: view-only link, code sent separately — S4).

### P-Chat · Chat with the driver
- **As built (Wind 6 Monochrome):** on an active trip, tapping the Message tool opens a dedicated conversation layout inside the sheet (no collapsed accordion row in Manage when `CaptainCard`/`DrivingTools` already has a message button, while `<Chat>` stays mounted for draft, outbox and unread counts). Header: 48 dp row with 32 dp avatar, 1-line peer name, compact `<Check pill>` (`chatMessagesOnlyShort`, speaking `chatMessagesOnlySub`; wraps onto its own row under 400 dp or >1.35× text), and `×` close button (`c.close`). Below: `c.chatPrivacyNote` (wraps naturally at narrow widths and large text, never truncated), hairline divider, incoming `muted` / outgoing obsidian `forest` bubbles (role shown once per incoming run), hairline divider, single horizontal `Rail` (`role="region"`, labelled `c.chatQuickReplies`) of crisp white 48 dp quick-reply chips, and a `Field bare` 24-radius pill composer (minimum height scales with text size, 48 dp at 1×) beside a 48 dp circular monochrome Send button. Timed context (`pickupProposal`, `destinationChange`, `waitingClock`) and `mineUnsent` stay directly above the composer. Admin and finished-trip views keep the expandable `OrderSection` history. Note: moving Offers to a preselected list with a single footer Accept is scheduled for Slice 3.

### P-TripExceptions · No driver · On hold · Cancelled
- **No driver:** "No driver has accepted yet", one sentence of cause, footer: Keep looking (primary), Schedule for later (outline), Cancel request (danger text).
- **On hold — support deciding:** attention badge, the cause as `h1`, custody `Note` ("Your parcel stays with Yousef until support decides."), next step `Note` ("Support will call you by 16:10 to retry or return it."), footer Message support.
- **Cancelled:** problem badge, who cancelled and why, "You were not charged.", footer "Find another driver ₪ 34" (primary) and Get help.

### P-SystemStates · Location off · Offline · Map failed
- Location off: neutral `Banner` with Turn on; search works. Offline: inverse toast "No connection. Tracking paused at 15:31."; the car fades to 45%; hero greys; every action that needs the server reads "— waiting for connection" and is disabled; never invented movement (S10). Map failed: sunken ground, the route as text (`RoutePreview`) with "Retry map"; booking continues.

### P-DeadEnds · Saved places empty · Expired tracking link · Not found (16 December, V4)
- **Status: open (V4).** Target design; today `places.tsx:125` renders `Empty` with the screen title and no action, `track/[token].tsx:89` has no `back` and no action, and `src/app/+not-found.tsx` does not exist. Rule: no page is a dead end (`SYSTEM.md` §7.5). One `Empty` under the `Header`; the title states the state, the action is the next step or the way back.
- **Saved places** (`src/app/places.tsx`, empty): title \"No saved places yet\" (not the screen title); one primary action to Book, where Save place already lives (`book.tsx` `SavePlace`). No second creation flow on this screen.
- **Expired tracking link** (`src/app/track/[token].tsx`, `not_found`): keeps `trackEnded`; adds a labelled way back (Home when signed in, otherwise the Wind welcome). A guest's page with zero controls is a bug.
- **Not found** (`src/app/+not-found.tsx`, new): kit `Screen` with `Empty` icon `map-outline`, an Arabic-first title and one action \"Home\". Replaces Expo Router's English development 404. New strings: `notFoundTitle`, `notFoundHome` (Arabic first, in `copy.ts`).

### P-SuggestPlace · Suggest a missing place — `src/place-suggestion.tsx`, `src/app/place-suggest.tsx`
- **Flow:** the location comes first, from Set on map (full screen pin, title "Where is it?") — never a fixed point (finding L9). Then this form: Location set row with Change, Name in Arabic (required), Name in English, Kind of place (picker), Phone, Hours, consent check ("This is a shop or public place, not a private home. Wind may edit or hide it after review."), "Your suggestions · 1 in review" row (statuses pending / approved / hidden with the reason). Footer "Send for review".
- **Inventory:** the coordinates micro line → removed (the Location row) · the suggestions card at the top → the row at the end · the form card → fields on the ground.
- **New strings:** `placeSuggestWhere` "Where is it?" / "أين يقع؟"; `placeSuggestLocationSet` "Location set" / "تم تحديد الموقع"; `placeSuggestKind` "Kind of place" / "نوع المكان".

### P-ShopList · Shops — `src/app/shop/index.tsx`
- "Deliver to Home · Shuweika" row (changes the address), `KindRail`, "Order again" row, sections Open now / Closed. Each shop is a card led by its `ShopCover` (23 Dec 2026): name, "Bakery · 20–30 min · delivery ₪ 7"; closed shops dimmed with "Opens 07:00". Search finds shops and items: an item result shows its `ItemPicture`, price and shop, and opens that shop with the item's sheet up.

### P-Store · A shop — `src/app/shop/[id].tsx`
- `ShopCover` across the top (its `Awning` is the shop's state), name `h1`, open state with today's hours, then prep time, delivery and minimum with their icons. Search appears from 12 items. A shop with more than one section keeps its section chips pinned while the list scrolls. Items as rows led by their `ItemPicture` (name, price, "From ₪ 6" when choices add to it) with an add button or a `Stepper` when in the cart; sold out dimmed. An item with choices opens `ShopItemSheet` and its row shows how many are in the cart. Footer "View cart · 3 items ₪ 17".

### P-Cart · Cart and checkout — `src/app/shop/cart.tsx`
- Header names the shop once. Items are rows with quantity, price and the per-item out-of-stock choice. Weighed carts open `If it weighs more` to choose the limit, with the goods maximum shown only when positive.
- Deliver to is one plate with the last-address action, landmark field and a closed Contact number disclosure. The contact field stays open while it is being edited.
- The receipt shows goods, delivery, service, cash at the door and the exact-cash rule once. The footer keeps the pinned recovery and Place order actions.

### P-Consent · The shop asks about a change — `src/shop-ui.tsx`
- Modal sheet over the order with a scrim. A batched question lists each missing item → replacement with its price difference and an explicit keep or leave-out choice, then one send action shows the resulting goods and cash totals. A result below minimum says the order is cancelled at no charge before sending. A single change keeps the quick card and server-clock timer (finding §7.1).

### P-SignIn · Sign in — `src/app/auth.tsx`
- Pair the mark and wordmark with the language switch, then show a crop of the Welcome hills above the Sign in heading. Omit the illustration on short screens or at large text sizes. Keep the form centered at up to 448 dp on tablets.
- Email or mobile number, password with a show/hide control, then password help. Keep Sign in and Create an account together in the scroll, followed by phone recovery or its availability message. Keep Help and privacy with browser installation. Contact lives in Help and stays prominent on blocked accounts and closed registration.
- Standalone registration opens with Back to sign in. Keep optional recovery email, role and vehicle controls where the server requires them, consent and both legal links. Clear passwords, proof and consent on form changes. Server policy controls which registration and reset paths are offered.

### P-SignUp · Sign up at request (S1)
- Sheet over the review map: "Create your account", "Your ride to Al-Manara is saved. One step to request it.", name, phone, password, consent check; primary blocked as "Agree to the terms to continue" until checked; "I have an account". On success the draft resumes and the request is sent.
- **Inventory:** role, vehicle and plate at sign-up → Become a captain (C-Apply) · email → optional, asked after the first order (FLOWS S1/§0.6).

### P-Orders · Orders — `src/app/(customer)/orders.tsx`
- Title, `Choices` Current · Past (with count), service `FilterChips`, `OrderRow`s (line glyph, route, one caption with time or what's needed, money over the state word). The first Current row is the one hero row with the tier-2 edge. Other Current rows use tier 1, while Past rows stay on the ground. A truly empty Current or Past view uses `EmptyScene` with the parcel. A filtered empty keeps the search glyph. Past grouped by day.

### P-Account · Account — `parts.tsx AccountScreen`
- Profile header is the tier-2 identity plate (name, phone LTR, Personal and Switch button) → P-Switcher. Wind Plus, Wallet (balance when credits exist) and Invite friends sit in their own tier-1 group. Settings: Saved places, Language (the one in use, no chevron; the tap switches in place), Appearance, Notifications (blocked → "Off · Turn on" in amber), Email (Verify), Password; Help: Help and support, Privacy; Sign out. Delete account under Privacy.
- **Inventory:** the Wind Plus card, invite card with code, appearance segmented card, notification explanation paragraph → rows that open their own screens · "My shop" row → the switcher · "Handover by your code" → Help (it is a how-to) · Roads → Home map chip.

### P-Wallet · Wallet — `src/app/wallet.tsx`
- **Job:** see the credit available to spend and what expires next. **Hero:** the available balance in the wallet's own currency. **Primary:** none; read-only.
- **Layout:** back header · hero `Card` (available label, display balance, next-expiry caption when one exists) · Credits `Section`: one `MoneyLine` per credit (referral, goodwill or promo) with a single caption line (code LTR · expiry) · empty credits: `Empty` "No credits", no action.
- **States:** first load `SkeletonList rows={3}` · failed load `Loading` with Retry · empty ledger · any mix of the three credit kinds.
- **Inventory:** no top-up, redeem, upsell or nudge control; the ledger is read-only.

### P-Switcher · Switch profile — `src/app/profiles.tsx`
- Modal sheet: one row per profile with live state (Personal · 1 order on the way ✓; Captain · Offline; Shop · Open · 3 new orders with count). Add a profile rows only for profiles you don't have. Caption: "Switching keeps your drafts. You can't switch during a job." (FLOWS §2.3 rules).

### P-Roads · Roads — `src/app/roads.tsx`
- Intercity corridors summary (`GET /api/corridors/reliability`, synced to the active city chip, disrupted corridors first with delay minutes) above crowd-reported checkpoints. With no checkpoints, a decorative `EmptyScene` with the pin stays above the admin body text. Four checkpoint states are Open, Light traffic, Heavy traffic and Closed, with a muted Unconfirmed state for stale or uncertain reports. Active people get a shared direction chip, one-tap reports, and Still / Changed confirmation buttons. A silent on-device nearby fix may show a `Plate` with the nearest pinned checkpoint within 2 km. The corridor board treats stale or uncertain Open checkpoints as unknown so it agrees with the cards. Operator placement controls stay available to admins.

### P-Help · Help — `src/app/help.tsx`, `support.tsx`
- Context first: the current order row, then Emergency (danger, SOS), then the topics for that order, then "Anything else" topics. Footer "Message support" with the hours caption.

---

## Captain

### C-Offline · Jobs: offline — `src/app/driver/index.tsx`
- **Primary:** Go online (`controlLg`). Top: `ProfileChip` with the wait dot and "Offline", Roads chip. End corner: locate. Open sheet body: a decorative `EmptyScene` with the car, then "You're offline" `h1`, Heading to row and Today row (₪ · trips). The scene never appears in the peek.
- **States:** location permission missing or GPS off → the primary becomes "Turn on location" (way through), and after it is granted, Go online · background location (optional) → asked once, after the first Go online, as a sheet with Allow / Not now · application under review → P-Home in Personal with the status (not this screen) · paused (cash cap, papers) → primary "Pay Wind ₪ 37.40" or "Renew licence", with the reason as one line · own ride due → "You have a ride booked for 14:30. You can go online after it ends." (FLOWS §2.3).
- **Inventory:** the presence card (Offline title, explanation, Go online) → the sheet's title + primary · "Location details for support" card → Account › Help › Location diagnostics · "Your current order" outline → the Jobs tab opens the job when one is in hand · amber GPS card → the primary's label · Background location card → asked after Go online · exact-cash sentence → C-Online only, once.

### C-Online · Jobs: online (Night after sunset)
- Map with job pickups as price labels · `ProfileChip` "Online" with the live dot · sheet: "3 jobs near you" + applied heading as a chip with ×, the exact-cash `Note` once, job rows (line glyph, route, "4 min away · 9 km · 1 rider · ★ 4.8", pay over "collect ₪ 16"), footer outline Go offline.
- **States:** no jobs → `Empty` "No jobs near you yet" with "Heading to" as the action · a job taken by someone else → the row leaves with a toast · paging (existing cursors) → "Show more" row.
- Tap guard on every accept (finding L23).

### C-Offer · A new job
- Full sheet, Night. Line + riders, countdown in the top end, hero pay (`display`), "You get · customer pays ₪ 84 in cash", route rail with distances, meter + "If time runs out, it goes to another captain." Footer: "Accept ₪ 71.40" (primary), Offer your price (outline), Skip (quiet).

### C-Counter · Offer your price (SPEC-driver-offers)
- Modal sheet: recommended price in the caption, price 44/64 with − and + (44 round), "You get ₪ 78.20", chips (recommended, +4, +8, +16), the range "Between ₪ 42 and ₪ 168" and how offers work in one caption. Primary "Send offer ₪ 92". Out-of-range values are impossible (stepper clamps).

### C-Heading · Heading to
- Modal sheet: radio rows (Anywhere and the towns), one caption on the corridor rule (D-9), "Jobs I take" toggles per line (only approved lines), primary "Show jobs".

### C-ToPickup · To pickup
- Top chip "To pickup", Report and Help at the end. Sheet: hero minutes + distance and line, the pickup landmark, "Collect ₪ 84 cash at drop-off", `PersonRow` for the rider. Footer: Navigate (secondary, opens Google Maps or Waze), "I've arrived" (primary) with the caption "Starts Nour's free waiting time" (SRS RIDE-06).

### C-AtPickup · At pickup
- "Waiting for Nour" with the clock, meter, "Free until 5:00" (no waiting fee, SRS RIDE-06), landmark, `PersonRow`. Footer: Start trip (primary); No-show disabled with its time "No-show from 5:00". Parcels: the pickup code `CodeField` replaces Start trip until 4 digits.

### C-InTrip · On the way
- Hero minutes, km left, destination, "Collect ₪ 84 cash, then ask Nour for the trip code". Footer: Navigate, "At destination".

### C-Complete · Collect and complete
- Full screen: "1 · Collect from Nour" amount 44/64, "Cash you received" field prefilled (variance typed if different, S12), "2 · Ask Nour for the trip code" `CodeField`, "Nour can't find the code" → Help. Primary blocked as "Enter all 4 digits", caption "Ending the trip records ₪ 84 cash held by you."

### C-Report · Report the road
- Modal sheet: the nearest checkpoint (change), option rows Open / Slow / Closed, `Note` "Report only when you have stopped safely." Primary Send report.

### C-Trips · Trips
- "Now · in this order": the run sheet as numbered rows (current step filled), then today's history rows with pay.

### C-Earnings · Earnings — `src/app/driver/earnings.tsx`
- A tier-2 SignPanel contains Today, 7 days and All time tabs, the take-home figure and one caption with the trip count and Wind's cut. Settlement plates use tier 1 and the settlement amount is `h2`.
- Cash settlement has the hand-in amount and pending handovers. The cash-limit warning moves into this card near the limit. Details opens period earnings, cash lines, the low-limit meter and the tips note in that order. Pending handover radio rows and the docked confirm/dispute footer remain available.

### C-Apply · Become a captain (S6) — `src/app/captain-apply.tsx`
- **Now (owner, 22 Dec 2026):** no papers. Steps You · Car · Review; the car step's primary is "Send for review" and shows a send error above it.
- **When papers become a rule** (`CAPTAIN_PAPERS_AT_SIGNUP`): `JourneyRail` + "Step 3 of 4 · Papers"; licence, ID, insurance numbers with expiry; `Note` on bringing originals (no photos stored); Done rows for earlier steps with Edit; primary names what is missing; "Saved as you go. Your Personal profile keeps working."

---

## Shop mode

### S-Orders · Shop orders — `src/app/merchant/index.tsx`
- Header: shop tile, name, open state with the live dot, "Pause new" (outline sm). Underline tabs New · Preparing · Ready with counts. New rows, the clock that ends first on top: code, items, total, "Accept within 0:58" in `title` (amber, red under a minute). One caption: "An order you don't accept in time is cancelled with no charge to the customer."
- **Busy now** (21 Dec 2026): one row under the shop's name. It opens the extra minutes (10 to 45) that every new order gets for the next hour, and then says how long the rush lasts. The customer's preparation time and the accept form already include it.
- **Inventory:** "New orders awaiting acceptance: 3" banner → the tab count and the Orders tab badge · "Open orders 5" card → tab counts · the pause explanation → the Pause confirm sheet · Items and prices row → Catalogue tab · Opening hours form → Shop tab › Opening hours · Balance owed card → Shop tab › Money.

### S-NewOrder · A new order — `src/app/merchant/order/[id].tsx`
- Code, amber "Accept within 0:58" badge, time and distance, items, note, goods total with the settlement sentence, "Ready in" chips (10/15/20/30). For multiple ask-first lines, collect replacement choices into one reviewable question with exact price differences and remove controls before sending. A single ask-first line stays one-tap; weights, removals and no-question substitutions keep their immediate path. The request wrapper uses the parent spacing when the short item list leads the Accept decision. Preparing rows say "Out of stock?" for count items and keep the weight editor for weighed items. The packing caption is omitted.

### S-Catalogue · Catalogue — `src/app/merchant/catalogue.tsx`
- "Add item", search, category tabs, item rows with price and an availability toggle (a real switch with its name). Editing an item opens its form (keyed, finding F-H1). "Choices" in the form holds up to the server's limit of groups (size, extras): name, one or several, required, and per choice a name, an extra price and in stock (21 Dec 2026).
- **States:** a filter miss in a populated catalogue shows "No matching items" / "لا أصناف مطابقة", announced only while the list is focused; a truly empty catalogue keeps "No items yet" / "لا أصناف بعد" and the Add item action. Search and stock controls remain available below four items while a search or stock filter is active.

### S-Settings · Shop — `src/app/merchant/shop.tsx`
- A tier-2 SignPanel states the shop status once as the `h1` hero. The header keeps only the isolated shop name. One plate holds closed disclosures for Opening hours, Days off, Minutes to prepare and Shop photo, each showing its saved value.
- Opening hours opens a two-column preset choice, Opens and Closes fields, a next-day warning when needed and Save hours. Days off keeps the next 14 checkboxes. Minutes to prepare keeps its stepper and save action. Shop photo keeps add, change and remove.
- A second plate shows Balance owed and Statement when entries exist. The pinned footer contains only Pause new orders, with its hint shown in the non-pinned layout.

### S-Open · Open a shop (S7)
- `JourneyRail` + step; names, kind chips, pickup point (full-screen pin), phone; primary names what is missing; caption on what comes next.

---

## Wind Control

### A-Dashboard · Dashboard — `src/app/admin/index.tsx`
- Desktop: start rail 248 (collapses to 72 under 1280), top bar with global search (Ctrl K). Runtime booking intake pause/resume control (`GET/POST /api/admin/intake`), failed-push outbox review queue with dismiss (`GET /api/admin/outbox/review`, `POST /api/admin/outbox/:id/dismiss`, shown only when non-empty), KPIs row (4), "Needs you" queue panel (support, captain applications, place suggestions, plans) with counts, "Orders now" state line.
- **Inventory:** notification permission card → top bar bell · three amber queue cards → the Needs you panel · six KPI cards → four (the two promo/subscription figures move to Cash) · the 14-day chart → Cash page · Users role chips → Users page.

### A-Orders · Orders and a decision — `src/app/admin/orders.tsx`
- Split: list (filters with counts; rows: code, line glyph, route, state, age, money) and the selected order: state badge, route and money, custody `Note`, timeline, note to customer and captain, decision buttons beside the evidence (Reattempt, Return to sender, Cancel).

### A-Approvals · Approvals — `src/app/admin/approvals.tsx`, `places.tsx`
- Tabs Captains · Shops · Places · Plans. Places: Waiting / Approved / Hidden (finding H1: approved places can be hidden), detail with fields, duplicate warning, map with the suggestion and nearby places, reject reason, Approve / Edit then approve / Reject.

### A-Cash · Cash — `src/app/admin/cash.tsx`
- KPIs (due, overdue, received today); collapsed captain rows with phone, balance, status and chevron. Expanding a row reveals the last handover, Record cash handover, Pay driver, Record adjustment, the form and correction history while preserving any draft. Finance staff also see a compact money-by-line block with 7/30/90-day chips, finished orders, value moved and Wind income. Bars and the Total block appear with two or more lines. Download CSV follows the lines at the bottom. Staff without finance duty receive no block.

### A-Phone · Wind Control on the phone
- Five tabs (Dashboard, Orders, Approvals, Support, More). Dashboard = Needs you rows, Orders now, Today.

---

## Arabic (AR-*)
Five boards show the mirroring: `ProfileChip` and Roads swap ends; the locate and safety controls move to the left (the end in RTL); back arrows point right; route arrows in text use "←"; numbers, prices, plates and codes stay LTR; Night for the captain. Every screen above ships Arabic first; captures in both languages are opened and read before a slice is done.
