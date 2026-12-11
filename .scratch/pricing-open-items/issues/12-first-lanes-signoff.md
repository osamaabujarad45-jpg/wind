# 12 · First pricing lanes signed off

Status: ready-for-human
Type: dataset (owner approved the Tulkarm zone on 11 December 2026)

Pricing plan step 1: operations approve the stable area IDs, the polygon or locality membership, the accepted pin accuracy, the endpoint combinations, the direction-specific routes and the vehicle or courier scope for the Tulkarm pilot footprint.

**Owner decision, 11 December 2026:** the owner approved the proposed Tulkarm zone (plan.md, "Recommendations for the open decisions"). As proposed, Tulkarm city and its adjacent camps form one ₪10 same-town zone. Every other locality is its own zone, and a parcel between zones costs ₪20 (₪30 large). The first lanes are inside this Tulkarm zone and between it and its neighbouring localities.

**Remaining work:** build the zone membership from authoritative locality or PCBS IDs. `server/domain/locality-crosswalk.ts` is a recall list only, not a source of membership. Also set the accepted pin accuracy at an edge, where the customer confirms the area, and record the provenance.

**Done when:** an approved lane list with provenance is committed as dataset v2 input, and the `pendingLane` corpus cases in 10 (matched by `pendingLaneId`) have expected results.

## Comments

The proposed v2 input data merged in [PR #247](https://github.com/osamaabujarad45-jpg/wind/pull/247) (merge `5b77098c`). Waiting on the owner's sign-off on the open questions above (annexed villages, first-lane neighbours, checkpoint or barrier lanes) before any v2 price goes live.
