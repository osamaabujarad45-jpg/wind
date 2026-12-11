# 08b · NTF-01 (server): store the channel set and name the channel only when the phone has it

Status: ready-for-agent
Blocked by: 08a, 01a
Gap: G-U-32 + G-H-13 (catalogue.md)
Size: S · Gates: persistence (writes 08a's column) → two reviews

## Acceptance criteria

- [ ] `POST /api/push/native/register` (`server/domain/native-push.ts:166`) accepts `channels: 1` and stores it in
      `channel_set`; a register without it stores NULL (old builds).
- [ ] One shared module, `src/push-channels.ts`, holds the channel list and the kind-to-channel table below. The server
      (`server/push.ts`) and the app (08c) both import it, so they cannot diverge.
- [ ] The payload (`server/push.ts:90-92`) names the per-event channel only for tokens with `channel_set >= 1`; every
      other token keeps `channelId: 'default'`. This is the old-build fallback.

## Kind-to-channel table (NTF-01)

Channel ids carry a version, so a later importance change ships as a new id.

| Channel id | Importance | Kinds (`PUSH_KINDS`, `server/domain/native-push.ts:13-16`, plus delivered rewrites) |
|---|---|---|
| `jobs.v1` | high | `job`, `offer`, `offer_accepted`, `decided`, `approved`, `admin_assigned`, `admin_unassigned`, `destination_request`, `captain_offline`, `captain_idle` |
| `status.v1` | default | `assigned`, `at_pickup`, `in_transit`, `completed`, `released`, `cancelled`, `on_hold`, `returning`, `returned`, `destination_accepted`, `destination_declined`, `dispatch_assigned`, `office`, `shop_consent`, `shop_update`, `unaccepted` (01a), `account_update`, `profile_update`, `captain_profile_update`, `shop_profile_update` |
| `cash.v1` | default | `cash`, `plan` |
| `attention.v1` | high | `attention`, `safety` |
| `chat.v1` | high | `message`, `support`, `support_reply` |
| `merchant_orders.v1` | high | `merchant_order` |

Channel importance only decides how Android shows a push. Wake-up priority stays with `URGENT_KINDS`, unchanged.

## Verification

- Test on SQLite and PG: old and new registrations; an old token's payload names `default`, a new one its channel;
  every `PUSH_KINDS` entry and every delivered rewrite kind has exactly one channel. Two reviews from two routes,
  neither the writer (persistence).

## Files likely touched (4)

src/push-channels.ts (new), server/domain/native-push.ts, server/push.ts, tests/native-push-channels.test.mjs
