-- Migration 48: WP12 paused-scope certificate re-issue.
-- A customer-approved or inspected scope revision on a paused declared order
-- (on_hold with scope_mismatch) must move the active capacity certificate in
-- the same transaction. Otherwise an enlarged load stays invisible to later
-- admission, and the next assignment on that vehicle fails the canonical
-- assignment guard because the reservation no longer equals its certificate.
--
-- Every other UPDATE or DELETE of an active certificate stays immutable,
-- exactly as wp08 enforced it, and its two stops and its declared scope are
-- now immutable too. The one permitted change:
--   * is requested transaction-locally for that exact order (wind.scope_resync,
--     set and cleared by wp12_resync_declared_certificate, which refuses every
--     order that is not a paused declared job before it locks or moves anything
--     else);
--   * applies only to a paused declared order (no measured certificate) of
--     the same driver and vehicle; only such an order may revise its declared
--     scope while active (same order and service, revision moved forward),
--     no non-searching order may insert or delete one, no terminal order may
--     insert a reservation, stop or measured certificate, no non-searching
--     reserved order may insert a measured certificate, and no non-searching
--     order may update or delete a measured certificate;
--   * changes nothing on the reservation but the load columns, the
--     requirements revision and the run revision, and nothing on the stops but
--     their load deltas; the reservation equals the canonical declared
--     certificate the wp05 assignment guard compares against, and each stop
--     equals the reservation (+ at pickup, - at dropoff);
--   * keeps the accepted schedule: the declared time terms still derive the
--     stop windows certified at acceptance, and planned_end is unchanged;
--   * moves the vehicle run revision, so open offers and approach evidence
--     for that vehicle go stale; and
--   * fits the vehicle beside every other active load (mass, volume, pieces,
--     seats, equipment, each fixed axis and fixed_axes_no_stacking length),
--     each other declared load still equal to its own declared certificate.
-- After acceptance a reservation and its stops are inserted only by the
-- one-time inspection of legacy custody, and only as that inspection writes
-- them: the measured certificate just recorded, on the captain's linked
-- vehicle at its live revisions, with totals that are its measured items' in
-- the service's terms; a measurement inserted on active custody commits only
-- with that reservation, even if the order ends the transaction terminal. A
-- certificate becomes mutable only while
-- its order is pre-assignment, so an order never returns there once its load is
-- in custody or settled: a release or a block requeue moves an assigned or
-- at_pickup order back to searching without its driver, a resolved pickup scope
-- mismatch (a pause that starts only at pickup) resumes at at_pickup, and every
-- other rewind is refused. Past pre-assignment such an order also keeps its
-- service, the one its certificate was issued for. A settled order (completed,
-- cancelled or returned) never leaves that state, and none settles as completed
-- or returned straight from pre-assignment. A pickup scope-mismatch pause
-- starts only at pickup with a fresh PICKUP_SCOPE_MISMATCH audit event and ends
-- only by its resolution (at_pickup with exception_reason cleared and a fresh
-- SCOPE_RESOLVED event, committing still at pickup even if deferred constraints
-- are flushed mid-transaction) or in a return, and a return only settles as
-- returned, so the certificate a pause found too small never travels. Both
-- scope-pause audit events are append-only and state-gated.
-- Deferred constraint triggers check at commit every non-searching order
-- (active or terminal) whose reservation, stops or declared scope changed in
-- the transaction, every inspected legacy reservation, and every order that
-- became active in the transaction: it has exactly its two stops carrying the
-- reserved load, its service time and a dropoff inside the pickup window (a
-- measured certificate also its measured windows and load), and a declared certificate still equals
-- its declared scope, keeps the accepted schedule and fits the vehicle
-- (including every other active load while the order is active). Terminal
-- reservations, stops and declared scopes stay immutable too. A caller that
-- sets the flag and moves the reservation without its stops, or revises a
-- paused declaration without re-issuing (or after re-issuing), cannot
-- commit—even by terminalizing the order in the same transaction.
--
-- Lock order, shared with acceptance, driver transitions and the scope API:
-- orders(O) -> users(D) -> vehicles(V) -> vehicle_runs(V) -> order_declared_scope(O)
-- -> capacity_reservations(O) -> capacity_stops(O) -> driver_run_resources(D).
-- PostgreSQL locks the target row before a BEFORE UPDATE or DELETE row trigger
-- runs, so a guard that then waited for orders(O) would reverse this order for
-- a direct SQL writer. The guards therefore take the order, driver, vehicle,
-- run and declared scope with NOWAIT. Every canonical caller already holds
-- them (a row lock held by the same transaction is granted at once), and a
-- direct writer racing a canonical transaction fails with 55P03 instead of
-- waiting, so no reversed wait edge exists. Other orders on the vehicle and
-- their drivers are only read, never locked.
--
-- Every statement is rerunnable (CREATE OR REPLACE, DROP ... IF EXISTS), and
-- the upgrade preflight at the end re-issues certificates left stale by a
-- paused declaration revised before this migration.

-- Upgrade fence. Before any DDL, the migration takes every table it installs
-- triggers on, row-locks or writes, in the lock order above, in a bounded
-- retry. Each attempt waits at most 100 ms (lock_timeout) for each of the
-- nine tables, so readers and short writers queued behind it drain instead of
-- starving it. When a table is still busy, or a deadlock check fires first, the
-- attempt's subtransaction rolls back, releasing whatever it took, and the next
-- attempt starts 50 ms later. So the migration never holds one of these tables
-- while waiting more than 100 ms, and any lock cycle with a live transaction ends
-- there with the migration's side released. No attempt starts after 30 s of
-- clock time and one lasts at most 0.95 s, so the fence gives up with its own
-- message (55P03) well inside the 60 s statement timeout below. (CREATE TRIGGER alone takes a mode that
-- still admits row locks, so a preflight waiting on an order row could otherwise
-- deadlock with that row's holder.) Once all are held, no other transaction
-- holds or takes a row lock or write on them, so neither the trigger DDL nor the
-- preflight waits on one. Access exclusive covers the triggers this file replaces
-- (DROP TRIGGER takes it). The captain, vehicle and run tables are only
-- row-locked and written, so exclusive mode keeps them readable. The migration
-- first raises its own transaction's statement timeout to at least 60 s, so the
-- fence's clock bound, not a caller's shorter timeout, decides when it gives up.
SELECT set_config('statement_timeout', '60s', true) FROM pg_settings
  WHERE name='statement_timeout' AND setting::bigint BETWEEN 1 AND 59999;
DO $$
DECLARE deadline TIMESTAMPTZ := clock_timestamp() + interval '30 seconds'; caller_lock_timeout TEXT := current_setting('lock_timeout');
BEGIN
  LOOP
    IF clock_timestamp() >= deadline THEN
      RAISE EXCEPTION 'migration 48: could not take all the order and capacity tables at once within 30 s; live transactions kept at least one in use. Run the upgrade again when traffic is lower' USING ERRCODE='55P03';
    END IF;
    BEGIN
      PERFORM set_config('lock_timeout', '100ms', true);
      LOCK TABLE orders IN ACCESS EXCLUSIVE MODE;
      LOCK TABLE users, vehicles, vehicle_runs IN EXCLUSIVE MODE;
      LOCK TABLE order_declared_scope, capacity_reservations, capacity_stops, order_requirements, security_events IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout', caller_lock_timeout, true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.05);
    END;
  END LOOP;
END $$;

-- A declared certificate (the reservation of an order with a declared scope
-- and no measurement) as wp05_assignment_guard admits it: the declared load
-- and revision, equipment and access constraints fitted on the vehicle, each
-- fixed axis and the bounding volume, the stop windows certified at acceptance,
-- and (when check_shared is true, i.e. while the order is active) the shared
-- fit beside every other active load on the vehicle. Each other load passes the
-- assignment guard's prior-load checks first: a declared load equals its own
-- declared certificate, and a measured load's reservation equals its
-- measurement, whose totals are its items' (wp05_resources_valid), within the
-- vehicle's equipment and the service's seat and piece terms, so the sum never
-- counts an understated load. Read-only.
CREATE OR REPLACE FUNCTION wp12_assert_declared_certificate(r capacity_reservations, check_shared BOOLEAN DEFAULT true) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v vehicles%ROWTYPE; s order_declared_scope%ROWTYPE; q order_requirements%ROWTYPE;
  other_scope order_declared_scope%ROWTYPE; other_load record; item jsonb;
  e_grams numeric; e_cm3 numeric; e_pieces numeric; e_seats numeric;
  o_grams numeric; o_cm3 numeric; o_pieces numeric; o_seats numeric;
  total_grams numeric; total_volume numeric; total_pieces numeric; total_seats numeric; total_length numeric;
  order_service TEXT;
BEGIN
  SELECT * INTO s FROM order_declared_scope WHERE order_id=r.order_id;
  SELECT * INTO v FROM vehicles WHERE id=r.vehicle_id;
  SELECT service INTO order_service FROM orders WHERE id=r.order_id;
  IF s.order_id IS NULL OR v.id IS NULL THEN
    RAISE EXCEPTION 'declared certificate is not canonical' USING ERRCODE='23514';
  END IF;
  e_grams:=COALESCE(s.mass_grams,0); e_cm3:=COALESCE(s.volume_cm3,0); e_pieces:=COALESCE(s.item_count,1);
  e_seats:=CASE WHEN r.service='freight' THEN COALESCE(s.crew_count,1) ELSE 0 END;
  -- The certificate is the order's own: its service is the order's, as wp05_assignment_guard compares it at acceptance.
  IF s.service IS DISTINCT FROM r.service OR r.service IS DISTINCT FROM order_service OR r.service='ride'
    OR r.requirements_revision IS DISTINCT FROM s.revision
    OR (r.grams,r.cm3,r.pieces,r.seats) IS DISTINCT FROM (e_grams,e_cm3,e_pieces,e_seats)
    OR jsonb_typeof(s.equipment)<>'array' OR jsonb_typeof(s.access_constraints)<>'array' OR jsonb_typeof(v.equipment)<>'array'
    OR NOT s.equipment <@ v.equipment OR NOT s.access_constraints <@ v.equipment
    OR e_pieces<1 OR (r.service='parcel' AND e_seats<>0)
    OR (s.length_mm IS NOT NULL AND (e_cm3<>e_pieces*ceil(s.length_mm::numeric*s.width_mm::numeric*s.height_mm::numeric/1000)
      OR s.length_mm>v.length_mm OR s.width_mm>v.width_mm OR s.height_mm>v.height_mm)) THEN
    RAISE EXCEPTION 'declared certificate is not canonical' USING ERRCODE='23514';
  END IF;
  -- The accepted schedule: acceptance derived the stop windows from these declared time terms.
  IF NOT EXISTS(SELECT 1 FROM capacity_stops WHERE order_id=r.order_id AND position=0
      AND not_before=COALESCE(s.pickup_promised_after,s.loading_after,0)
      AND not_after=COALESCE(s.pickup_promised_before,s.loading_before,9007199254740991))
    OR NOT EXISTS(SELECT 1 FROM capacity_stops WHERE order_id=r.order_id AND position=1
      AND not_after=COALESCE(s.dropoff_promised_before,s.pickup_promised_before,s.loading_before,9007199254740991)) THEN
    RAISE EXCEPTION 'declared certificate changes the accepted schedule' USING ERRCODE='23514';
  END IF;
  total_grams:=e_grams; total_volume:=e_cm3; total_pieces:=e_pieces; total_seats:=e_seats;
  total_length:=CASE WHEN s.length_mm IS NULL THEN 0 ELSE e_pieces*s.length_mm END;
  IF check_shared THEN
    FOR other_load IN SELECT c.order_id,c.service,c.requirements_revision,c.grams,c.cm3,c.pieces,c.seats,
        u.service AS order_service,u.option AS booked_option
      FROM capacity_reservations c JOIN orders u ON u.id=c.order_id
      WHERE c.vehicle_id=v.id AND u.driver_id=c.driver_id AND u.id<>r.order_id
      AND u.status IN ('assigned','at_pickup','in_transit','on_hold','returning')
    LOOP
      total_grams:=total_grams+other_load.grams; total_volume:=total_volume+other_load.cm3;
      total_pieces:=total_pieces+other_load.pieces; total_seats:=total_seats+other_load.seats;
      SELECT * INTO q FROM order_requirements WHERE order_id=other_load.order_id;
      SELECT * INTO other_scope FROM order_declared_scope WHERE order_id=other_load.order_id;
      IF q.order_id IS NOT NULL THEN
        -- A measured load as wp05_assignment_guard rechecks every prior one (freight counts its declared crew).
        IF other_load.service='freight' THEN q.seats:=greatest(q.seats,COALESCE(other_scope.crew_count,0)); END IF;
        IF other_load.service IS DISTINCT FROM other_load.order_service OR other_load.requirements_revision IS DISTINCT FROM q.revision
          OR (other_load.grams,other_load.cm3,other_load.pieces,other_load.seats) IS DISTINCT FROM (q.grams,q.cm3,q.pieces,q.seats)
          OR NOT wp05_resources_valid(q) OR NOT q.equipment <@ v.equipment
          OR (other_load.service='ride' AND (q.seats<1 OR q.pieces<>0)) OR (other_load.service='parcel' AND (q.seats<>0 OR q.pieces<1))
          OR (other_load.service='freight' AND q.pieces<1) THEN
          RAISE EXCEPTION 'invalid physical scope or unknown prior load' USING ERRCODE='23514';
        END IF;
        IF other_load.service='ride' THEN
          IF other_load.booked_option!~'^[0-9]{1,3}$' THEN RAISE EXCEPTION 'invalid booked seats' USING ERRCODE='23514'; END IF;
          IF q.seats<other_load.booked_option::numeric THEN RAISE EXCEPTION 'booked seats understated' USING ERRCODE='23514'; END IF;
        END IF;
        FOR item IN SELECT value FROM jsonb_array_elements(q.items) LOOP
          IF (item->>'lengthMm')::numeric>v.length_mm OR (item->>'widthMm')::numeric>v.width_mm OR (item->>'heightMm')::numeric>v.height_mm THEN
            RAISE EXCEPTION 'fixed axis dimensions exceeded' USING ERRCODE='23514'; END IF;
          total_length:=total_length+(item->>'count')::numeric*(item->>'lengthMm')::numeric;
        END LOOP;
      ELSE
        -- A reserved load with neither a measured nor a canonical declared certificate is unknown size: fail closed,
        -- with wp05_assignment_guard's prior-load checks.
        IF other_scope.order_id IS NULL THEN
          RAISE EXCEPTION 'invalid physical scope or unknown prior load' USING ERRCODE='23514';
        END IF;
        o_grams:=COALESCE(other_scope.mass_grams,0); o_cm3:=COALESCE(other_scope.volume_cm3,0); o_pieces:=COALESCE(other_scope.item_count,1);
        o_seats:=CASE WHEN other_load.service='freight' THEN COALESCE(other_scope.crew_count,1) ELSE 0 END;
        IF other_scope.service IS DISTINCT FROM other_load.service OR other_load.service IS DISTINCT FROM other_load.order_service
          OR other_load.service='ride' OR other_load.requirements_revision IS DISTINCT FROM other_scope.revision
          OR (other_load.grams,other_load.cm3,other_load.pieces,other_load.seats) IS DISTINCT FROM (o_grams,o_cm3,o_pieces,o_seats)
          OR jsonb_typeof(other_scope.equipment)<>'array' OR jsonb_typeof(other_scope.access_constraints)<>'array'
          OR NOT other_scope.equipment <@ v.equipment OR NOT other_scope.access_constraints <@ v.equipment
          OR o_pieces<1 OR (other_load.service='parcel' AND o_seats<>0)
          OR (other_scope.length_mm IS NOT NULL
            AND o_cm3<>o_pieces*ceil(other_scope.length_mm::numeric*other_scope.width_mm::numeric*other_scope.height_mm::numeric/1000)) THEN
          RAISE EXCEPTION 'invalid physical scope or unknown prior load' USING ERRCODE='23514';
        END IF;
        IF other_scope.length_mm IS NOT NULL THEN
          IF other_scope.length_mm>v.length_mm OR other_scope.width_mm>v.width_mm OR other_scope.height_mm>v.height_mm THEN
            RAISE EXCEPTION 'fixed axis dimensions exceeded' USING ERRCODE='23514'; END IF;
          total_length:=total_length+other_load.pieces*other_scope.length_mm;
        END IF;
      END IF;
    END LOOP;
  END IF;
  IF total_grams>v.usable_grams OR total_volume>v.usable_cm3 OR total_pieces>least(200,v.max_pieces)
    OR total_seats>v.seats OR total_length>v.length_mm THEN
    RAISE EXCEPTION 'shared physical capacity exceeded' USING ERRCODE='23514';
  END IF;
END $$;

-- True only when a visible tuple's xmin belongs to the current transaction or
-- one of its non-rolled-back subtransactions (including after RELEASE SAVEPOINT).
-- MVCC hides other backends' uncommitted rows, so an in-progress xmin on a
-- visible row can only be our own.
CREATE OR REPLACE FUNCTION wp12_row_in_current_tx(row_xmin xid) RETURNS BOOLEAN LANGUAGE plpgsql AS $$
DECLARE cur BIGINT := pg_current_xact_id()::text::bigint; row_low BIGINT := row_xmin::text::bigint;
  cur_low BIGINT := cur & 4294967295; epoch BIGINT := cur >> 32; full_xid BIGINT;
BEGIN
  IF row_low < 3 THEN RETURN false; END IF;
  IF row_low - cur_low > 2147483647 THEN epoch := epoch - 1;
  ELSIF cur_low - row_low > 2147483647 THEN epoch := epoch + 1;
  END IF;
  IF epoch < 0 THEN RETURN false; END IF;
  full_xid := (epoch << 32) + row_low;
  RETURN pg_xact_status(full_xid::text::xid8) = 'in progress';
END $$;

-- A certificate is mutable only while its order is pre-assignment, so no order
-- holding one returns there (or to a pre-pickup state) from custody or a
-- terminal state. The canonical rewinds stay: a captain release or an admin
-- block requeue (assigned or at_pickup back to searching, without its driver),
-- and a resolved pickup scope mismatch (on_hold back to at_pickup). That resume
-- is a way back to pre-pickup, so the pause it resumes starts only at pickup:
-- no order in custody (or held for another reason) becomes a scope mismatch, and
-- custody can never reach at_pickup or searching by chaining the two. Getting
-- from searching back to an active state is an assignment, which
-- wp05_assignment_guard checks against the reservation and the commit-time
-- activation check below checks against the whole certificate.
-- The resume keeps its captain: an active order always has a driver (orders_custody_check), and a different one is an
-- assignment that wp05_assignment_guard checks against the certificate.
CREATE OR REPLACE FUNCTION wp12_order_rewind_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ((NEW.status IN ('requested','searching','assigned','at_pickup') AND OLD.status NOT IN ('requested','searching','assigned','at_pickup')
        AND NOT (OLD.status='on_hold' AND OLD.exception_reason IS NOT DISTINCT FROM 'scope_mismatch' AND NEW.status='at_pickup'
          AND NEW.driver_id IS NOT DISTINCT FROM OLD.driver_id))
      OR (NEW.status IN ('requested','searching') AND OLD.status IN ('assigned','at_pickup') AND NEW.driver_id IS NOT NULL))
    AND (EXISTS(SELECT 1 FROM capacity_reservations WHERE order_id=OLD.id) OR EXISTS(SELECT 1 FROM capacity_stops WHERE order_id=OLD.id)
      OR EXISTS(SELECT 1 FROM order_requirements WHERE order_id=OLD.id) OR EXISTS(SELECT 1 FROM order_declared_scope WHERE order_id=OLD.id)) THEN
    RAISE EXCEPTION 'an order holding a physical certificate cannot return to %', NEW.status USING ERRCODE='23514';
  END IF;
  -- A settled order stays settled, and only custody settles: an order holding a certificate never leaves completed,
  -- cancelled or returned, and never reaches completed or returned straight from pre-assignment. (Cancelling a search
  -- stays open; no server path does either of the others.) So no order turns active, or settles, around the checks.
  IF ((OLD.status IN ('completed','cancelled','returned') AND NEW.status IS DISTINCT FROM OLD.status)
      OR (OLD.status IN ('requested','searching') AND NEW.status IN ('completed','returned')))
    AND (EXISTS(SELECT 1 FROM capacity_reservations WHERE order_id=OLD.id) OR EXISTS(SELECT 1 FROM capacity_stops WHERE order_id=OLD.id)
      OR EXISTS(SELECT 1 FROM order_requirements WHERE order_id=OLD.id) OR EXISTS(SELECT 1 FROM order_declared_scope WHERE order_id=OLD.id)) THEN
    RAISE EXCEPTION 'an order holding a physical certificate cannot move from % to %', OLD.status, NEW.status USING ERRCODE='23514';
  END IF;
  IF NEW.status='on_hold' AND NEW.exception_reason IS NOT DISTINCT FROM 'scope_mismatch' AND OLD.status<>'at_pickup'
    AND NOT (OLD.status='on_hold' AND OLD.exception_reason IS NOT DISTINCT FROM 'scope_mismatch')
    AND (EXISTS(SELECT 1 FROM capacity_reservations WHERE order_id=OLD.id) OR EXISTS(SELECT 1 FROM capacity_stops WHERE order_id=OLD.id)
      OR EXISTS(SELECT 1 FROM order_requirements WHERE order_id=OLD.id) OR EXISTS(SELECT 1 FROM order_declared_scope WHERE order_id=OLD.id)) THEN
    RAISE EXCEPTION 'a scope mismatch pause starts only at pickup' USING ERRCODE='23514';
  END IF;
  -- The pause ends only by its resolution, back at pickup with its captain and exception_reason cleared (the first check
  -- above plus the deferred resume check below), or in the return a custody path starts (a captain block, a support
  -- return). It never resumes the trip, settles or turns into another hold, so the certificate it found too small never
  -- travels unresolved: support's resolution that keeps that certificate also resumes at pickup (resource-scope.ts
  -- resolveScope), and the general resolve refuses a reattempt here (server/main.ts). A returning order only ever settles
  -- as returned, so no chain through the return reaches the trip either.
  IF OLD.status='on_hold' AND OLD.exception_reason IS NOT DISTINCT FROM 'scope_mismatch'
    AND NOT ((NEW.status='at_pickup' AND NEW.exception_reason IS NULL)
      OR NEW.status='returning'
      OR (NEW.status='on_hold' AND NEW.exception_reason IS NOT DISTINCT FROM 'scope_mismatch'))
    AND (EXISTS(SELECT 1 FROM capacity_reservations WHERE order_id=OLD.id) OR EXISTS(SELECT 1 FROM capacity_stops WHERE order_id=OLD.id)
      OR EXISTS(SELECT 1 FROM order_requirements WHERE order_id=OLD.id) OR EXISTS(SELECT 1 FROM order_declared_scope WHERE order_id=OLD.id)) THEN
    RAISE EXCEPTION 'a scope mismatch pause cannot move to % (%)', NEW.status, coalesce(NEW.exception_reason, 'no reason') USING ERRCODE='23514';
  END IF;
  IF OLD.status='returning' AND NEW.status NOT IN ('returning','returned')
    AND (EXISTS(SELECT 1 FROM capacity_reservations WHERE order_id=OLD.id) OR EXISTS(SELECT 1 FROM capacity_stops WHERE order_id=OLD.id)
      OR EXISTS(SELECT 1 FROM order_requirements WHERE order_id=OLD.id) OR EXISTS(SELECT 1 FROM order_declared_scope WHERE order_id=OLD.id)) THEN
    RAISE EXCEPTION 'a returning order holding a physical certificate cannot move to %', NEW.status USING ERRCODE='23514';
  END IF;
  -- Even if a transaction flushes the deferred resume check early via SET CONSTRAINTS ALL IMMEDIATE after inserting
  -- SCOPE_RESOLVED at at_pickup, that row's xmin remains in progress until commit (whether top-level xid or a
  -- released savepoint subxid), so leaving at_pickup in the same transaction is still refused immediately.
  IF OLD.status='at_pickup' AND (NEW.status IS DISTINCT FROM 'at_pickup' OR NEW.exception_reason IS NOT NULL)
    AND (EXISTS(SELECT 1 FROM capacity_reservations WHERE order_id=OLD.id) OR EXISTS(SELECT 1 FROM capacity_stops WHERE order_id=OLD.id)
      OR EXISTS(SELECT 1 FROM order_requirements WHERE order_id=OLD.id) OR EXISTS(SELECT 1 FROM order_declared_scope WHERE order_id=OLD.id))
    AND EXISTS(SELECT 1 FROM security_events e
      WHERE e.order_id=OLD.id AND e.action='SCOPE_RESOLVED' AND wp12_row_in_current_tx(e.xmin)) THEN
    RAISE EXCEPTION 'a scope mismatch pause resumes only at pickup' USING ERRCODE='23514';
  END IF;
  -- The certificate is the order's own service (wp05_assignment_guard compares them at acceptance, and the re-issue
  -- does again), so once accepted an order holding one keeps its service: no server path relabels an order, and
  -- a relabelled order would carry a certificate for another service.
  IF NEW.service IS DISTINCT FROM OLD.service AND OLD.status NOT IN ('requested','searching')
    AND (EXISTS(SELECT 1 FROM capacity_reservations WHERE order_id=OLD.id) OR EXISTS(SELECT 1 FROM capacity_stops WHERE order_id=OLD.id)
      OR EXISTS(SELECT 1 FROM order_requirements WHERE order_id=OLD.id) OR EXISTS(SELECT 1 FROM order_declared_scope WHERE order_id=OLD.id)) THEN
    RAISE EXCEPTION 'an order holding a physical certificate cannot change its service' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS wp12_order_rewind_guard ON orders;
CREATE TRIGGER wp12_order_rewind_guard BEFORE UPDATE OF status, exception_reason, service ON orders FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.exception_reason IS DISTINCT FROM NEW.exception_reason
    OR OLD.service IS DISTINCT FROM NEW.service)
  EXECUTE FUNCTION wp12_order_rewind_guard();

CREATE OR REPLACE FUNCTION wp12_reservation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o orders%ROWTYPE; live_run BIGINT; order_status TEXT; link driver_eligibility%ROWTYPE; q order_requirements%ROWTYPE;
  vehicle_rev BIGINT; policy_rev BIGINT;
BEGIN
  IF TG_OP='INSERT' THEN
    SELECT * INTO o FROM orders WHERE id=NEW.order_id FOR UPDATE NOWAIT;
    IF o.status IS NULL OR o.status IN ('requested','searching') THEN RETURN NEW; END IF;
    IF o.status NOT IN ('assigned','at_pickup','in_transit','on_hold','returning') THEN
      RAISE EXCEPTION 'active physical certificate is immutable' USING ERRCODE='23514';
    END IF;
    -- Only the one-time inspection of legacy custody inserts after acceptance, and only the certificate it measured in this
    -- transaction: the captain's linked vehicle at its live revisions, the measured load, revision and planned end.
    PERFORM id FROM users WHERE id=o.driver_id FOR UPDATE NOWAIT;
    SELECT * INTO link FROM driver_eligibility WHERE driver_id=o.driver_id;
    SELECT revision INTO vehicle_rev FROM vehicles WHERE id=link.vehicle_id FOR UPDATE NOWAIT;
    SELECT revision INTO live_run FROM vehicle_runs WHERE vehicle_id=link.vehicle_id FOR UPDATE NOWAIT;
    SELECT * INTO q FROM order_requirements WHERE order_id=NEW.order_id FOR SHARE NOWAIT;
    SELECT revision INTO policy_rev FROM eligibility_policy WHERE id=1;
    IF NEW.evidence_kind IS DISTINCT FROM 'legacy_inspection' OR o.driver_id IS NULL OR NEW.driver_id IS DISTINCT FROM o.driver_id
      OR link.driver_id IS NULL OR NEW.vehicle_id IS DISTINCT FROM link.vehicle_id OR NEW.driver_revision IS DISTINCT FROM link.revision
      OR vehicle_rev IS NULL OR NEW.vehicle_revision IS DISTINCT FROM vehicle_rev
      OR live_run IS NULL OR NEW.run_revision IS DISTINCT FROM live_run OR NEW.policy_revision IS DISTINCT FROM policy_rev
      OR q.order_id IS NULL OR NEW.requirements_revision IS DISTINCT FROM q.revision
      OR (NEW.grams,NEW.cm3,NEW.pieces,NEW.seats) IS DISTINCT FROM (q.grams,q.cm3,q.pieces,q.seats)
      OR NEW.service IS DISTINCT FROM o.service OR NEW.planned_end IS DISTINCT FROM q.dropoff_before THEN
      RAISE EXCEPTION 'active physical certificate is immutable' USING ERRCODE='23514';
    END IF;
    -- The measurement itself as the assessment route derives it and wp05_assignment_guard rechecks every prior measured
    -- load: totals that are its items' (wp05_resources_valid), in the service's seat and piece terms. An understated
    -- measurement would otherwise be counted at its stated size by every later fit on the vehicle.
    IF NOT wp05_resources_valid(q) OR (o.service='ride' AND (q.seats<1 OR q.pieces<>0))
      OR (o.service='parcel' AND (q.seats<>0 OR q.pieces<1))
      OR (o.service='freight' AND (q.pieces<1 OR q.seats<COALESCE((SELECT crew_count FROM order_declared_scope WHERE order_id=NEW.order_id),0))) THEN
      RAISE EXCEPTION 'active physical certificate is immutable' USING ERRCODE='23514';
    END IF;
    IF o.service='ride' THEN
      IF o.option!~'^[0-9]{1,3}$' THEN RAISE EXCEPTION 'active physical certificate is immutable' USING ERRCODE='23514'; END IF;
      IF q.seats<o.option::numeric THEN RAISE EXCEPTION 'active physical certificate is immutable' USING ERRCODE='23514'; END IF;
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO o FROM orders WHERE id=OLD.order_id FOR UPDATE NOWAIT;
  IF o.status IS NOT NULL AND o.status NOT IN ('requested','searching') THEN
    IF TG_OP<>'UPDATE' OR current_setting('wind.scope_resync', true) IS DISTINCT FROM OLD.order_id::text THEN
      RAISE EXCEPTION 'active physical certificate is immutable' USING ERRCODE='23514';
    END IF;
    IF o.status<>'on_hold' OR o.exception_reason IS DISTINCT FROM 'scope_mismatch' OR o.driver_id IS DISTINCT FROM OLD.driver_id
      OR (to_jsonb(NEW) - ARRAY['requirements_revision','run_revision','grams','cm3','pieces','seats']::text[])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['requirements_revision','run_revision','grams','cm3','pieces','seats']::text[])
      OR EXISTS(SELECT 1 FROM order_requirements WHERE order_id=OLD.order_id) THEN
      RAISE EXCEPTION 'active physical certificate is immutable' USING ERRCODE='23514';
    END IF;
    PERFORM id FROM users WHERE id=OLD.driver_id FOR UPDATE NOWAIT;
    PERFORM id FROM vehicles WHERE id=OLD.vehicle_id FOR UPDATE NOWAIT;
    SELECT revision INTO live_run FROM vehicle_runs WHERE vehicle_id=OLD.vehicle_id FOR UPDATE NOWAIT;
    PERFORM order_id FROM order_declared_scope WHERE order_id=OLD.order_id FOR SHARE NOWAIT;
    IF live_run IS NULL OR NEW.requirements_revision<=OLD.requirements_revision
      OR NEW.run_revision<>live_run OR NEW.run_revision<=OLD.run_revision THEN
      RAISE EXCEPTION 'declared certificate re-issue is not canonical' USING ERRCODE='23514';
    END IF;
    -- An active load on this vehicle without a canonical reservation is unknown size: nothing is certified around it.
    IF EXISTS(SELECT 1 FROM orders u JOIN driver_vehicles dv ON dv.driver_id=u.driver_id
      JOIN driver_eligibility sel ON sel.driver_id=dv.driver_id AND sel.vehicle_id=dv.vehicle_id
      LEFT JOIN capacity_reservations c ON c.order_id=u.id AND c.vehicle_id=dv.vehicle_id AND c.driver_id=u.driver_id
      WHERE dv.vehicle_id=OLD.vehicle_id AND u.status IN ('assigned','at_pickup','in_transit','on_hold','returning') AND c.order_id IS NULL) THEN
      RAISE EXCEPTION 'unknown load cannot join measured vehicle' USING ERRCODE='23514';
    END IF;
    -- The upgrade batch (wind.scope_resync_batch) re-issues every stale paused order on a vehicle before any is
    -- canonical, so it skips only the shared fit here; it checks the final combined state itself, and the deferred
    -- check below does again at commit, so the setting relaxes nothing that can commit.
    PERFORM wp12_assert_declared_certificate(NEW, current_setting('wind.scope_resync_batch', true) IS DISTINCT FROM 'on');
    RETURN NEW;
  END IF;
  IF TG_OP='UPDATE' AND NEW.order_id IS DISTINCT FROM OLD.order_id THEN
    SELECT status INTO order_status FROM orders WHERE id=NEW.order_id FOR UPDATE NOWAIT;
    IF order_status IS NOT NULL AND order_status NOT IN ('requested','searching') THEN
      RAISE EXCEPTION 'active physical certificate is immutable' USING ERRCODE='23514';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS wp08_reservation_guard ON capacity_reservations;
CREATE TRIGGER wp08_reservation_guard BEFORE INSERT OR UPDATE OR DELETE ON capacity_reservations FOR EACH ROW EXECUTE FUNCTION wp12_reservation_guard();

-- The stops of a certificate are part of it. Acceptance replaces them only
-- while the order is still searching, and a legacy inspection inserts them
-- after its reservation, carrying exactly that reservation and the windows it
-- measured; both are unaffected. No terminal order may insert stops, and after
-- acceptance only the flagged re-issue on a paused declared order may move the
-- load deltas, each to its (already re-issued) reservation: + at pickup, - at
-- dropoff.
CREATE OR REPLACE FUNCTION wp12_stops_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o orders%ROWTYPE; r capacity_reservations%ROWTYPE; q order_requirements%ROWTYPE; direction BIGINT; order_status TEXT;
BEGIN
  IF TG_OP='INSERT' THEN
    SELECT * INTO o FROM orders WHERE id=NEW.order_id FOR UPDATE NOWAIT;
    IF o.status IS NULL OR o.status IN ('requested','searching') THEN RETURN NEW; END IF;
    IF o.status NOT IN ('assigned','at_pickup','in_transit','on_hold','returning') THEN
      RAISE EXCEPTION 'active capacity stop is immutable' USING ERRCODE='23514';
    END IF;
    SELECT * INTO r FROM capacity_reservations WHERE order_id=NEW.order_id;
    SELECT * INTO q FROM order_requirements WHERE order_id=NEW.order_id;
    direction:=CASE WHEN NEW.position=0 THEN 1 ELSE -1 END;
    IF r.order_id IS NULL OR r.evidence_kind IS DISTINCT FROM 'legacy_inspection' OR q.order_id IS NULL
      OR r.requirements_revision IS DISTINCT FROM q.revision OR NEW.position NOT IN (0,1)
      OR NEW.kind IS DISTINCT FROM (CASE WHEN NEW.position=0 THEN 'pickup' ELSE 'dropoff' END)
      OR (NEW.grams_delta,NEW.cm3_delta,NEW.pieces_delta) IS DISTINCT FROM (direction*r.grams,direction*r.cm3,direction*r.pieces)
      OR NEW.not_before IS DISTINCT FROM q.pickup_after
      OR NEW.not_after IS DISTINCT FROM (CASE WHEN NEW.position=0 THEN q.pickup_before ELSE q.dropoff_before END)
      OR NEW.service_seconds IS DISTINCT FROM q.service_seconds THEN
      RAISE EXCEPTION 'active capacity stop is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO o FROM orders WHERE id=OLD.order_id FOR UPDATE NOWAIT;
  IF o.status IS NOT NULL AND o.status NOT IN ('requested','searching') THEN
    IF TG_OP<>'UPDATE' OR current_setting('wind.scope_resync', true) IS DISTINCT FROM OLD.order_id::text
      OR o.status<>'on_hold' OR o.exception_reason IS DISTINCT FROM 'scope_mismatch'
      OR (to_jsonb(NEW) - ARRAY['grams_delta','cm3_delta','pieces_delta']::text[])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['grams_delta','cm3_delta','pieces_delta']::text[]) THEN
      RAISE EXCEPTION 'active capacity stop is immutable' USING ERRCODE='23514';
    END IF;
    SELECT * INTO r FROM capacity_reservations WHERE order_id=OLD.order_id;
    direction:=CASE WHEN OLD.position=0 THEN 1 ELSE -1 END;
    IF r.order_id IS NULL OR (NEW.grams_delta,NEW.cm3_delta,NEW.pieces_delta) IS DISTINCT FROM (direction*r.grams,direction*r.cm3,direction*r.pieces) THEN
      RAISE EXCEPTION 'active capacity stop must equal its certificate' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP='UPDATE' AND NEW.order_id IS DISTINCT FROM OLD.order_id THEN
    SELECT status INTO order_status FROM orders WHERE id=NEW.order_id FOR UPDATE NOWAIT;
    IF order_status IS NOT NULL AND order_status NOT IN ('requested','searching') THEN
      RAISE EXCEPTION 'active capacity stop is immutable' USING ERRCODE='23514';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS wp12_stops_guard ON capacity_stops;
CREATE TRIGGER wp12_stops_guard BEFORE INSERT OR UPDATE OR DELETE ON capacity_stops FOR EACH ROW EXECUTE FUNCTION wp12_stops_guard();

-- The declared scope of an active order is part of its certificate too. An
-- active order never gains one and never loses one. INSERT ... ON CONFLICT on
-- an existing declaration fires the INSERT branch before the conflict is
-- found; that row then takes the guarded UPDATE branch, and a plain INSERT
-- fails on the primary key. Only a paused declared job (on_hold with
-- scope_mismatch, no measured certificate, a reservation of its driver) may
-- revise it, for the same order and service, and only by moving its revision
-- forward. The certificate must then be re-issued in the same transaction:
-- the commit-time check below refuses a declaration whose revision no longer
-- equals its active reservation. The revision takes the driver, vehicle and
-- run with NOWAIT, as the reservation guard does, so a direct writer that
-- revises the declaration first never waits behind an acceptance on that
-- vehicle (no AB-BA) and never revises beside a fit decision it cannot see.
CREATE OR REPLACE FUNCTION wp12_declared_scope_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o orders%ROWTYPE; r capacity_reservations%ROWTYPE; order_status TEXT;
BEGIN
  IF TG_OP='INSERT' THEN
    SELECT * INTO o FROM orders WHERE id=NEW.order_id FOR UPDATE NOWAIT;
    IF o.status IS NOT NULL AND o.status NOT IN ('requested','searching')
      AND NOT EXISTS(SELECT 1 FROM order_declared_scope WHERE order_id=NEW.order_id) THEN
      RAISE EXCEPTION 'active declared scope is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO o FROM orders WHERE id=OLD.order_id FOR UPDATE NOWAIT;
  IF o.status IS NOT NULL AND o.status NOT IN ('requested','searching') THEN
    IF TG_OP<>'UPDATE' OR o.status<>'on_hold' OR o.exception_reason IS DISTINCT FROM 'scope_mismatch'
      OR EXISTS(SELECT 1 FROM order_requirements WHERE order_id=OLD.order_id)
      OR NEW.order_id IS DISTINCT FROM OLD.order_id OR NEW.service IS DISTINCT FROM OLD.service
      OR NEW.revision<=OLD.revision THEN
      RAISE EXCEPTION 'active declared scope is immutable' USING ERRCODE='23514';
    END IF;
    SELECT * INTO r FROM capacity_reservations WHERE order_id=OLD.order_id;
    IF r.order_id IS NULL OR o.driver_id IS DISTINCT FROM r.driver_id THEN
      RAISE EXCEPTION 'active declared scope is immutable' USING ERRCODE='23514';
    END IF;
    PERFORM id FROM users WHERE id=r.driver_id FOR UPDATE NOWAIT;
    PERFORM id FROM vehicles WHERE id=r.vehicle_id FOR UPDATE NOWAIT;
    PERFORM revision FROM vehicle_runs WHERE vehicle_id=r.vehicle_id FOR UPDATE NOWAIT;
  END IF;
  IF TG_OP='UPDATE' AND NEW.order_id IS DISTINCT FROM OLD.order_id THEN
    SELECT status INTO order_status FROM orders WHERE id=NEW.order_id FOR UPDATE NOWAIT;
    IF order_status IS NOT NULL AND order_status NOT IN ('requested','searching') THEN
      RAISE EXCEPTION 'active declared scope is immutable' USING ERRCODE='23514';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS wp12_declared_scope_guard ON order_declared_scope;
CREATE TRIGGER wp12_declared_scope_guard BEFORE INSERT OR UPDATE OR DELETE ON order_declared_scope FOR EACH ROW EXECUTE FUNCTION wp12_declared_scope_guard();

-- A measured certificate is immutable after acceptance (active or terminal),
-- and is never inserted on a terminal order or on an active order that already
-- has a reservation: a declared certificate stays declared, so inserting a
-- measurement cannot switch off the commit-time declared check below. The
-- first legacy inspection inserts its measurement before its reservation while
-- active, and a searching order is not active; both are unaffected.
CREATE OR REPLACE FUNCTION wp12_requirements_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o orders%ROWTYPE; order_status TEXT;
BEGIN
  IF TG_OP='INSERT' THEN
    SELECT * INTO o FROM orders WHERE id=NEW.order_id FOR UPDATE NOWAIT;
    IF o.status IS NOT NULL AND (
      o.status NOT IN ('requested','searching','assigned','at_pickup','in_transit','on_hold','returning')
      OR (o.status IN ('assigned','at_pickup','in_transit','on_hold','returning')
        AND (o.driver_id IS NULL OR EXISTS(SELECT 1 FROM capacity_reservations WHERE order_id=NEW.order_id)))
    ) THEN
      RAISE EXCEPTION 'active physical certificate is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO o FROM orders WHERE id=OLD.order_id FOR UPDATE NOWAIT;
  IF o.status IS NOT NULL AND o.status NOT IN ('requested','searching') THEN
    RAISE EXCEPTION 'active physical certificate is immutable' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' AND NEW.order_id IS DISTINCT FROM OLD.order_id THEN
    SELECT status INTO order_status FROM orders WHERE id=NEW.order_id FOR UPDATE NOWAIT;
    IF order_status IS NOT NULL AND order_status NOT IN ('requested','searching') THEN
      RAISE EXCEPTION 'active physical certificate is immutable' USING ERRCODE='23514';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS wp08_requirements_guard ON order_requirements;
CREATE TRIGGER wp08_requirements_guard BEFORE INSERT OR UPDATE OR DELETE ON order_requirements FOR EACH ROW EXECUTE FUNCTION wp12_requirements_guard();

-- The certificate in full, as acceptance or the legacy inspection writes it:
-- exactly a pickup at position 0 and a dropoff at position 1, carrying the
-- reserved load (+ at pickup, - at dropoff) with the service time it was
-- accepted with (the measurement's; none for a declaration), and a dropoff that
-- opens inside the pickup window (acceptance opens it at the planned pickup, an
-- inspection at the measured window's start). A measured certificate also keeps
-- the measured windows and equals its measurement (freight counting its declared
-- crew), as wp05_assignment_guard admits it. A declared certificate is checked
-- against its declaration. Read-only.
CREATE OR REPLACE FUNCTION wp12_assert_certificate(r capacity_reservations, is_active BOOLEAN) RETURNS void LANGUAGE plpgsql AS $$
DECLARE q order_requirements%ROWTYPE; p capacity_stops%ROWTYPE; d capacity_stops%ROWTYPE; crew BIGINT;
BEGIN
  SELECT * INTO q FROM order_requirements WHERE order_id=r.order_id;
  SELECT * INTO p FROM capacity_stops WHERE order_id=r.order_id AND position=0;
  SELECT * INTO d FROM capacity_stops WHERE order_id=r.order_id AND position=1;
  IF (SELECT count(*) FROM capacity_stops WHERE order_id=r.order_id)<>2 OR p.order_id IS NULL OR d.order_id IS NULL
    OR p.kind IS DISTINCT FROM 'pickup' OR d.kind IS DISTINCT FROM 'dropoff'
    OR (p.grams_delta,p.cm3_delta,p.pieces_delta) IS DISTINCT FROM (r.grams,r.cm3,r.pieces)
    OR (d.grams_delta,d.cm3_delta,d.pieces_delta) IS DISTINCT FROM (-r.grams,-r.cm3,-r.pieces)
    OR p.service_seconds IS DISTINCT FROM COALESCE(q.service_seconds,0) OR d.service_seconds IS DISTINCT FROM COALESCE(q.service_seconds,0)
    OR d.not_before IS NULL OR d.not_after IS NULL OR p.not_before IS NULL OR p.not_after IS NULL
    OR d.not_before<p.not_before OR d.not_before>p.not_after OR d.not_before>d.not_after THEN
    RAISE EXCEPTION 'active capacity certificate and its stops diverged' USING ERRCODE='23514';
  END IF;
  IF q.order_id IS NULL THEN
    PERFORM wp12_assert_declared_certificate(r, is_active);
    RETURN;
  END IF;
  SELECT crew_count INTO crew FROM order_declared_scope WHERE order_id=r.order_id;
  IF (p.not_before,p.not_after,d.not_after) IS DISTINCT FROM (q.pickup_after,q.pickup_before,q.dropoff_before)
    OR r.requirements_revision IS DISTINCT FROM q.revision
    OR (r.grams,r.cm3,r.pieces,r.seats) IS DISTINCT FROM
      (q.grams,q.cm3,q.pieces,CASE WHEN r.service='freight' THEN greatest(q.seats,COALESCE(crew,0)) ELSE q.seats END) THEN
    RAISE EXCEPTION 'active capacity certificate and its stops diverged' USING ERRCODE='23514';
  END IF;
END $$;

-- Commit-time certificate consistency: whenever a reservation, a stop row or
-- a declared scope changed in the transaction (or an inspection inserted a
-- legacy reservation) and its order is no longer pre-assignment (active or
-- terminal) at commit, the order has the certificate wp12_assert_certificate
-- checks: its two stops in full, and a declared certificate (no measurement) still equals its
-- declared scope, keeps the accepted schedule and fits the vehicle (plus shared
-- active-load fit while active). Pre-assignment orders (requested/searching)
-- are not checked, so acceptance (which replaces the stops while searching)
-- and a scope revision while searching are unaffected; normal terminal
-- transitions never update these three tables, while a direct caller that
-- revises a paused scope or reservation and terminalizes in the same
-- transaction is still caught at commit.
CREATE OR REPLACE FUNCTION wp12_certificate_stops_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE order_status TEXT; r capacity_reservations%ROWTYPE;
BEGIN
  SELECT status INTO order_status FROM orders WHERE id=NEW.order_id;
  IF order_status IS NULL OR order_status IN ('requested','searching') THEN RETURN NULL; END IF;
  SELECT * INTO r FROM capacity_reservations WHERE order_id=NEW.order_id;
  IF r.order_id IS NULL THEN RETURN NULL; END IF;
  PERFORM wp12_assert_certificate(r, order_status IN ('assigned','at_pickup','in_transit','on_hold','returning'));
  RETURN NULL;
END $$;

-- An order becomes active only with its certificate in full. Acceptance
-- writes the reservation and its stops while the order is still searching
-- (where both stay mutable). wp05_assignment_guard admits the reservation as the
-- order turns active, but never reads the stops. So an order that leaves
-- pre-assignment for an active state in the transaction commits only with the
-- certificate above, whatever was staged while it was searching. That holds
-- even if the same transaction then cancels the order or clears its captain.
-- NEW is the row as this activation wrote it, so the check compares the
-- reservation with the captain the order was activated with, not the final one.
-- A reservation of another captain (left by a release) certifies nothing for that
-- assignment and is not checked. wp05_assignment_guard refuses such an order
-- for an enrolled captain, and no fit counts that reservation. A search
-- cancelled without an activation never fires this check.
CREATE OR REPLACE FUNCTION wp12_order_activation_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o orders%ROWTYPE; r capacity_reservations%ROWTYPE;
BEGIN
  SELECT * INTO o FROM orders WHERE id=NEW.id;
  IF o.id IS NULL OR o.status IN ('requested','searching') THEN RETURN NULL; END IF;
  SELECT * INTO r FROM capacity_reservations WHERE order_id=NEW.id;
  IF r.order_id IS NULL OR r.driver_id IS DISTINCT FROM NEW.driver_id THEN RETURN NULL; END IF;
  PERFORM wp12_assert_certificate(r, o.status IN ('assigned','at_pickup','in_transit','on_hold','returning'));
  RETURN NULL;
END $$;
-- It fires on every activation wp05_assignment_guard checks: an order entering an active state, or taking another
-- captain while active.
DROP TRIGGER IF EXISTS wp12_order_activation_consistent ON orders;
CREATE CONSTRAINT TRIGGER wp12_order_activation_consistent AFTER UPDATE OF status, driver_id ON orders
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.status IN ('assigned','at_pickup','in_transit','on_hold','returning')
    AND (OLD.status NOT IN ('assigned','at_pickup','in_transit','on_hold','returning') OR OLD.driver_id IS DISTINCT FROM NEW.driver_id))
  EXECUTE FUNCTION wp12_order_activation_check();
-- Scope-pause audit events (PICKUP_SCOPE_MISMATCH and SCOPE_RESOLVED) are
-- append-only, state-gated, and monotonically paired: a mismatch event can be
-- recorded only while the order is paused on scope_mismatch with an id after
-- any prior resolution, and a resolution event only once the order has resumed
-- at pickup with exception_reason cleared to close an unresolved mismatch with
-- an id after it. This prevents pre-seeding or forging a resolution event,
-- backdating event ids, or deleting a mismatch event to resurrect an earlier
-- resolution.
CREATE OR REPLACE FUNCTION wp12_scope_events_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o orders%ROWTYPE; latest_mismatch BIGINT; latest_resolved BIGINT;
BEGIN
  IF TG_OP IN ('UPDATE','DELETE') THEN
    IF OLD.action IN ('PICKUP_SCOPE_MISMATCH','SCOPE_RESOLVED')
      OR (TG_OP='UPDATE' AND NEW.action IN ('PICKUP_SCOPE_MISMATCH','SCOPE_RESOLVED')) THEN
      RAISE EXCEPTION 'scope pause audit events are append-only' USING ERRCODE='23514';
    END IF;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF NEW.action NOT IN ('PICKUP_SCOPE_MISMATCH','SCOPE_RESOLVED') THEN RETURN NEW; END IF;
  SELECT * INTO o FROM orders WHERE id=NEW.order_id FOR UPDATE NOWAIT;
  SELECT COALESCE(max(id), 0) INTO latest_mismatch FROM security_events WHERE order_id=NEW.order_id AND action='PICKUP_SCOPE_MISMATCH';
  SELECT COALESCE(max(id), 0) INTO latest_resolved FROM security_events WHERE order_id=NEW.order_id AND action='SCOPE_RESOLVED';
  IF NEW.action='PICKUP_SCOPE_MISMATCH' THEN
    IF o.id IS NULL OR o.status IS DISTINCT FROM 'on_hold' OR o.exception_reason IS DISTINCT FROM 'scope_mismatch'
      OR NEW.id IS NULL OR NEW.id<=latest_resolved THEN
      RAISE EXCEPTION 'a scope mismatch event requires a paused scope mismatch order' USING ERRCODE='23514';
    END IF;
  ELSIF o.id IS NULL OR o.status IS DISTINCT FROM 'at_pickup' OR o.exception_reason IS NOT NULL
    OR latest_mismatch<=latest_resolved OR NEW.id IS NULL OR NEW.id<=latest_mismatch THEN
    RAISE EXCEPTION 'a scope resolution event requires an order resumed at pickup' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS wp12_scope_events_guard ON security_events;
CREATE TRIGGER wp12_scope_events_guard BEFORE INSERT OR UPDATE OR DELETE ON security_events FOR EACH ROW
  EXECUTE FUNCTION wp12_scope_events_guard();

-- Entering a pickup scope-mismatch pause requires a fresh PICKUP_SCOPE_MISMATCH
-- audit event strictly newer than any earlier SCOPE_RESOLVED event, so an older
-- resolution marker can never unlock a repeat pause.
CREATE OR REPLACE FUNCTION wp12_scope_pause_enter_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o orders%ROWTYPE; latest_resolved BIGINT;
BEGIN
  SELECT * INTO o FROM orders WHERE id=NEW.id;
  IF o.id IS NULL THEN RETURN NULL; END IF;
  IF NOT (EXISTS(SELECT 1 FROM capacity_reservations WHERE order_id=o.id) OR EXISTS(SELECT 1 FROM capacity_stops WHERE order_id=o.id)
      OR EXISTS(SELECT 1 FROM order_requirements WHERE order_id=o.id) OR EXISTS(SELECT 1 FROM order_declared_scope WHERE order_id=o.id)) THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(max(id), 0) INTO latest_resolved FROM security_events WHERE order_id=o.id AND action='SCOPE_RESOLVED';
  IF NOT EXISTS(SELECT 1 FROM security_events WHERE order_id=o.id AND action='PICKUP_SCOPE_MISMATCH' AND id>latest_resolved) THEN
    RAISE EXCEPTION 'a scope mismatch pause requires a pickup mismatch event' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS wp12_scope_pause_enter_consistent ON orders;
CREATE CONSTRAINT TRIGGER wp12_scope_pause_enter_consistent AFTER UPDATE OF status, exception_reason ON orders
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.status='on_hold' AND NEW.exception_reason IS NOT DISTINCT FROM 'scope_mismatch'
    AND (OLD.status IS DISTINCT FROM 'on_hold' OR OLD.exception_reason IS DISTINCT FROM 'scope_mismatch'))
  EXECUTE FUNCTION wp12_scope_pause_enter_check();

-- A pickup scope-mismatch pause resumes at pickup only with a durable
-- SCOPE_RESOLVED record written after its latest PICKUP_SCOPE_MISMATCH event,
-- and commits still at pickup with exception_reason cleared. So no direct SQL
-- transaction can chain on_hold/scope_mismatch -> at_pickup -> in_transit (or
-- settle) in one transaction, nor resume at pickup without the resolution marker.
CREATE OR REPLACE FUNCTION wp12_scope_pause_resume_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o orders%ROWTYPE; latest_mismatch BIGINT;
BEGIN
  SELECT * INTO o FROM orders WHERE id=NEW.id;
  IF o.id IS NULL THEN RETURN NULL; END IF;
  IF NOT (EXISTS(SELECT 1 FROM capacity_reservations WHERE order_id=o.id) OR EXISTS(SELECT 1 FROM capacity_stops WHERE order_id=o.id)
      OR EXISTS(SELECT 1 FROM order_requirements WHERE order_id=o.id) OR EXISTS(SELECT 1 FROM order_declared_scope WHERE order_id=o.id)) THEN
    RETURN NULL;
  END IF;
  IF o.status IS DISTINCT FROM 'at_pickup' OR o.exception_reason IS NOT NULL THEN
    RAISE EXCEPTION 'a scope mismatch pause resumes only at pickup' USING ERRCODE='23514';
  END IF;
  SELECT COALESCE(max(id), 0) INTO latest_mismatch FROM security_events WHERE order_id=o.id AND action='PICKUP_SCOPE_MISMATCH';
  IF NOT EXISTS(SELECT 1 FROM security_events WHERE order_id=o.id AND action='SCOPE_RESOLVED' AND id>latest_mismatch) THEN
    RAISE EXCEPTION 'a scope mismatch pause resumes only after a scope resolution' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS wp12_scope_pause_resume_consistent ON orders;
CREATE CONSTRAINT TRIGGER wp12_scope_pause_resume_consistent AFTER UPDATE OF status, exception_reason ON orders
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD.status='on_hold' AND OLD.exception_reason IS NOT DISTINCT FROM 'scope_mismatch' AND NEW.status='at_pickup')
  EXECUTE FUNCTION wp12_scope_pause_resume_check();
DROP TRIGGER IF EXISTS wp12_reservation_stops_consistent ON capacity_reservations;
CREATE CONSTRAINT TRIGGER wp12_reservation_stops_consistent AFTER UPDATE ON capacity_reservations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION wp12_certificate_stops_check();
DROP TRIGGER IF EXISTS wp12_inspected_reservation_consistent ON capacity_reservations;
CREATE CONSTRAINT TRIGGER wp12_inspected_reservation_consistent AFTER INSERT ON capacity_reservations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.evidence_kind='legacy_inspection') EXECUTE FUNCTION wp12_certificate_stops_check();
-- A measured certificate inserted on an active order is the legacy inspection's, and commits only with the
-- reservation the inspection derives from it (whose stops the trigger above checks). A measurement left alone on
-- active custody could never be replaced (an active measured certificate is immutable), so it would block the real
-- inspection for good. The same holds when the order ends the transaction terminal: a measurement can only be
-- inserted while the order is pre-assignment or active, so a terminal one at commit was inserted on active custody,
-- and it commits only beside its inspected reservation (an inspection followed by a cancellation keeps both).
-- The check cannot see the status at insertion, so a measurement taken while pre-assignment commits on its own, as
-- the assessment route commits it: measuring and then accepting or cancelling in one transaction fails closed.
CREATE OR REPLACE FUNCTION wp12_inspected_requirements_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE order_status TEXT; r capacity_reservations%ROWTYPE; q order_requirements%ROWTYPE;
BEGIN
  SELECT status INTO order_status FROM orders WHERE id=NEW.order_id;
  IF order_status IS NULL OR order_status IN ('requested','searching') THEN RETURN NULL; END IF;
  SELECT * INTO q FROM order_requirements WHERE order_id=NEW.order_id;
  SELECT * INTO r FROM capacity_reservations WHERE order_id=NEW.order_id;
  IF q.order_id IS NULL OR r.order_id IS NULL OR r.evidence_kind IS DISTINCT FROM 'legacy_inspection'
    OR r.requirements_revision IS DISTINCT FROM q.revision
    OR (r.grams,r.cm3,r.pieces,r.seats) IS DISTINCT FROM (q.grams,q.cm3,q.pieces,q.seats) THEN
    RAISE EXCEPTION 'a measured certificate inserted on custody commits only with its inspected reservation' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS wp12_inspected_requirements_consistent ON order_requirements;
CREATE CONSTRAINT TRIGGER wp12_inspected_requirements_consistent AFTER INSERT ON order_requirements
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION wp12_inspected_requirements_check();
DROP TRIGGER IF EXISTS wp12_stops_reservation_consistent ON capacity_stops;
CREATE CONSTRAINT TRIGGER wp12_stops_reservation_consistent AFTER UPDATE ON capacity_stops
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION wp12_certificate_stops_check();
DROP TRIGGER IF EXISTS wp12_declared_scope_consistent ON order_declared_scope;
CREATE CONSTRAINT TRIGGER wp12_declared_scope_consistent AFTER UPDATE ON order_declared_scope
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION wp12_certificate_stops_check();

-- The only writer of the permitted re-issue. Load values come from the
-- declared certificate itself, never from the caller. Any order that is not a
-- paused declared job is refused before the driver, vehicle or run is locked
-- and before the run revision moves. The flag covers the reservation and both
-- stop deltas, then is cleared.
-- Privilege boundary: the function runs as its caller (SECURITY INVOKER), so it
-- grants nothing: a role must already hold UPDATE on the reservation, its stops
-- and the vehicle run to call it, and the guards accept only the canonical
-- certificate whoever sets the flag. Execution is revoked from PUBLIC (only the
-- owning server role keeps it), and the search_path is pinned to the schema
-- that created it, so a caller cannot shadow the tables it writes.
CREATE OR REPLACE FUNCTION wp12_resync_declared_certificate(target_order BIGINT) RETURNS BIGINT LANGUAGE plpgsql
  SET search_path FROM CURRENT AS $$
DECLARE o orders%ROWTYPE; r capacity_reservations%ROWTYPE; s order_declared_scope%ROWTYPE; next_run BIGINT;
  e_grams BIGINT; e_cm3 BIGINT; e_pieces BIGINT; e_seats BIGINT;
BEGIN
  SELECT * INTO o FROM orders WHERE id=target_order FOR UPDATE;
  IF o.id IS NULL OR o.status IS DISTINCT FROM 'on_hold' OR o.exception_reason IS DISTINCT FROM 'scope_mismatch' THEN
    RAISE EXCEPTION 'declared certificate re-issue requires a paused scope mismatch order' USING ERRCODE='23514';
  END IF;
  IF EXISTS(SELECT 1 FROM order_requirements WHERE order_id=target_order) THEN
    RAISE EXCEPTION 'declared certificate re-issue requires a declared order' USING ERRCODE='23514';
  END IF;
  SELECT * INTO r FROM capacity_reservations WHERE order_id=target_order;
  IF r.order_id IS NULL THEN
    RAISE EXCEPTION 'declared certificate re-issue requires an active reservation' USING ERRCODE='23514';
  END IF;
  PERFORM id FROM users WHERE id=r.driver_id FOR UPDATE;
  PERFORM id FROM vehicles WHERE id=r.vehicle_id FOR UPDATE;
  PERFORM vehicle_id FROM vehicle_runs WHERE vehicle_id=r.vehicle_id FOR UPDATE;
  SELECT * INTO s FROM order_declared_scope WHERE order_id=target_order FOR SHARE;
  IF s.order_id IS NULL THEN
    RAISE EXCEPTION 'declared certificate re-issue is not canonical' USING ERRCODE='23514';
  END IF;
  UPDATE vehicle_runs SET revision=revision+1 WHERE vehicle_id=r.vehicle_id RETURNING revision INTO next_run;
  IF next_run IS NULL THEN
    RAISE EXCEPTION 'declared certificate re-issue is not canonical' USING ERRCODE='23514';
  END IF;
  e_grams:=COALESCE(s.mass_grams,0); e_cm3:=COALESCE(s.volume_cm3,0); e_pieces:=COALESCE(s.item_count,1);
  e_seats:=CASE WHEN r.service='freight' THEN COALESCE(s.crew_count,1) ELSE 0 END;
  PERFORM set_config('wind.scope_resync', target_order::text, true);
  UPDATE capacity_reservations SET requirements_revision=s.revision, run_revision=next_run,
    grams=e_grams, cm3=e_cm3, pieces=e_pieces, seats=e_seats WHERE order_id=target_order;
  UPDATE capacity_stops SET grams_delta=CASE WHEN position=0 THEN e_grams ELSE -e_grams END,
    cm3_delta=CASE WHEN position=0 THEN e_cm3 ELSE -e_cm3 END,
    pieces_delta=CASE WHEN position=0 THEN e_pieces ELSE -e_pieces END WHERE order_id=target_order;
  PERFORM set_config('wind.scope_resync', '', true);
  RETURN next_run;
END $$;
REVOKE ALL ON FUNCTION wp12_resync_declared_certificate(BIGINT) FROM PUBLIC;

-- Upgrade preflight: before this migration a paused declared order could
-- revise its declaration without moving its certificate. Re-issue each such
-- certificate now, through the same function and guards. Several paused orders
-- on one vehicle may all be stale, and none is canonical until all are
-- re-issued, so the batch re-issues them all (each checked on its own), then
-- checks every re-issued certificate beside the final state of its vehicle; the
-- deferred checks repeat that at commit. One that no longer fits fails the
-- migration and names the order, so the upgrade never leaves a certificate that
-- the next acceptance on that vehicle would trip over.
DO $$
DECLARE stale RECORD; reissued BIGINT[] := '{}'; target BIGINT; r capacity_reservations%ROWTYPE;
BEGIN
  PERFORM set_config('wind.scope_resync_batch', 'on', true);
  FOR stale IN SELECT o.id FROM orders o
    JOIN capacity_reservations c ON c.order_id=o.id AND c.driver_id=o.driver_id
    JOIN order_declared_scope s ON s.order_id=o.id
    WHERE o.status='on_hold' AND o.exception_reason='scope_mismatch'
      AND NOT EXISTS(SELECT 1 FROM order_requirements q WHERE q.order_id=o.id)
      AND c.requirements_revision<s.revision
    ORDER BY o.id
  LOOP
    BEGIN
      PERFORM wp12_resync_declared_certificate(stale.id);
    EXCEPTION WHEN check_violation THEN
      RAISE EXCEPTION 'migration 48: paused order % cannot re-issue its declared certificate (%); resolve its scope mismatch, then restart',
        stale.id, SQLERRM USING ERRCODE='23514';
    END;
    reissued := reissued || stale.id;
  END LOOP;
  PERFORM set_config('wind.scope_resync_batch', '', true);
  FOREACH target IN ARRAY reissued LOOP
    SELECT * INTO r FROM capacity_reservations WHERE order_id=target;
    BEGIN
      PERFORM wp12_assert_declared_certificate(r, true);
    EXCEPTION WHEN check_violation THEN
      RAISE EXCEPTION 'migration 48: paused order % cannot re-issue its declared certificate (%); resolve its scope mismatch, then restart',
        target, SQLERRM USING ERRCODE='23514';
    END;
  END LOOP;
END $$;
