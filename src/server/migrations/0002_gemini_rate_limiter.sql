-- =============================================================================
-- THE ORACLE — Stage 2B-2C Global Gemini Rate Limiter State
-- Migration 0002: Isolated `oracle_runtime` Schema & SECURITY DEFINER RPCs
--
-- Security & Ledger Separation Guarantees:
--   · Completely isolated from `oracle_ledger` — touches zero ledger tables,
--     triggers, sequences, or publication RPCs.
--   · Owned exclusively by `oracle_migrator` (`NOLOGIN`); `oracle_app` has zero
--     direct table privileges and executes only the two audited SECURITY DEFINER
--     coordination functions.
--   · Fully compatible with Official Publication Protocol v1.10 §2.5 catalog
--     security audit (`audit_v1_10.sql`) and `verifyRuntimeDatabaseRole()`.
--   · Safe under PgBouncer / Neon `-pooler` transaction pooling (single-statement
--     atomic RPC execution; no session-level locks held across HTTP waits).
-- =============================================================================

-- 1. Create isolated runtime coordination schema owned by oracle_migrator
CREATE SCHEMA IF NOT EXISTS oracle_runtime AUTHORIZATION oracle_migrator;
ALTER SCHEMA oracle_runtime OWNER TO oracle_migrator;

-- 2. Create sliding-window / pacing / cooldown state table owned by oracle_migrator
CREATE TABLE IF NOT EXISTS oracle_runtime.gemini_rate_limits (
  bucket_key        TEXT PRIMARY KEY,
  recent_timestamps TIMESTAMPTZ[] NOT NULL DEFAULT ARRAY[]::TIMESTAMPTZ[],
  next_allowed_at   TIMESTAMPTZ NULL,
  cooldown_until    TIMESTAMPTZ NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

-- 3. Atomic slot reservation / wait-calculation RPC (runs under oracle_migrator)
CREATE OR REPLACE FUNCTION oracle_runtime.acquire_gemini_rate_limit_slot(
  p_bucket_key      TEXT,
  p_max_rpm         INTEGER,
  p_min_interval_ms INTEGER,
  p_window_ms       INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_now               TIMESTAMPTZ;
  v_recent            TIMESTAMPTZ[];
  v_pruned            TIMESTAMPTZ[];
  v_next_allowed_at   TIMESTAMPTZ;
  v_cooldown_until    TIMESTAMPTZ;
  v_active_count      INTEGER;
  v_window_release_at TIMESTAMPTZ;
  v_earliest_allowed  TIMESTAMPTZ;
  v_wait_ms           INTEGER;
  v_reason            TEXT;
  v_updated           TIMESTAMPTZ[];
  v_new_next_allowed  TIMESTAMPTZ;
BEGIN
  IF p_bucket_key IS NULL
     OR pg_catalog.length(pg_catalog.btrim(p_bucket_key)) = 0
     OR pg_catalog.length(p_bucket_key) > 128
  THEN
    RAISE EXCEPTION 'p_bucket_key must be between 1 and 128 characters'
      USING ERRCODE = '22023';
  END IF;

  IF p_max_rpm IS NULL OR p_max_rpm < 1 OR p_max_rpm > 60 THEN
    RAISE EXCEPTION 'p_max_rpm must be between 1 and 60, got %', p_max_rpm
      USING ERRCODE = '22023';
  END IF;

  IF p_min_interval_ms IS NULL OR p_min_interval_ms < 0 OR p_min_interval_ms > 60000 THEN
    RAISE EXCEPTION 'p_min_interval_ms must be between 0 and 60000, got %', p_min_interval_ms
      USING ERRCODE = '22023';
  END IF;

  IF p_window_ms IS NULL OR p_window_ms < 1000 OR p_window_ms > 300000 THEN
    RAISE EXCEPTION 'p_window_ms must be between 1000 and 300000, got %', p_window_ms
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO oracle_runtime.gemini_rate_limits (bucket_key)
  VALUES (p_bucket_key)
  ON CONFLICT (bucket_key) DO NOTHING;

  SELECT grl.recent_timestamps, grl.next_allowed_at, grl.cooldown_until
    INTO v_recent, v_next_allowed_at, v_cooldown_until
    FROM oracle_runtime.gemini_rate_limits AS grl
   WHERE grl.bucket_key = p_bucket_key
     FOR UPDATE;

  -- Measure authoritative server time AFTER acquiring row lock so queued transactions
  -- observe fresh elapsed time rather than stale pre-lock timestamps.
  v_now := pg_catalog.clock_timestamp();

  SELECT COALESCE(pg_catalog.array_agg(ts ORDER BY ts ASC), ARRAY[]::TIMESTAMPTZ[])
    INTO v_pruned
    FROM pg_catalog.unnest(COALESCE(v_recent, ARRAY[]::TIMESTAMPTZ[])) AS ts
   WHERE ts > v_now - (p_window_ms * INTERVAL '1 millisecond');

  v_active_count := COALESCE(pg_catalog.cardinality(v_pruned), 0);

  IF v_active_count >= p_max_rpm THEN
    v_window_release_at :=
      v_pruned[1 + (v_active_count - p_max_rpm)] + (p_window_ms * INTERVAL '1 millisecond');
  ELSE
    v_window_release_at := NULL;
  END IF;

  v_earliest_allowed := GREATEST(
    v_now,
    COALESCE(v_cooldown_until, v_now),
    COALESCE(v_next_allowed_at, v_now),
    COALESCE(v_window_release_at, v_now)
  );

  IF v_earliest_allowed <= v_now THEN
    v_updated := pg_catalog.array_append(v_pruned, v_now);
    v_new_next_allowed := CASE
      WHEN p_min_interval_ms > 0 THEN v_now + (p_min_interval_ms * INTERVAL '1 millisecond')
      ELSE NULL
    END;

    UPDATE oracle_runtime.gemini_rate_limits
       SET recent_timestamps = v_updated,
           next_allowed_at = v_new_next_allowed,
           cooldown_until = CASE
             WHEN cooldown_until IS NOT NULL AND cooldown_until <= v_now THEN NULL
             ELSE cooldown_until
           END,
           updated_at = v_now
     WHERE bucket_key = p_bucket_key;

    RETURN pg_catalog.jsonb_build_object(
      'granted', true,
      'waitMs', 0,
      'activeInWindow', pg_catalog.cardinality(v_updated),
      'maxRpm', p_max_rpm,
      'reason', NULL
    );
  END IF;

  IF v_cooldown_until IS NOT NULL AND v_cooldown_until >= v_earliest_allowed THEN
    v_reason := 'upstream_cooldown_active';
  ELSIF v_window_release_at IS NOT NULL AND v_window_release_at >= v_earliest_allowed THEN
    v_reason := 'rpm_window_exhausted';
  ELSE
    v_reason := 'min_interval_exceeds_budget';
  END IF;

  v_wait_ms := GREATEST(
    1,
    pg_catalog.ceil(EXTRACT(EPOCH FROM (v_earliest_allowed - v_now)) * 1000.0)::integer
  );

  IF v_active_count <> COALESCE(pg_catalog.cardinality(v_recent), 0)
     OR (v_cooldown_until IS NOT NULL AND v_cooldown_until <= v_now)
  THEN
    UPDATE oracle_runtime.gemini_rate_limits
       SET recent_timestamps = v_pruned,
           cooldown_until = CASE
             WHEN cooldown_until IS NOT NULL AND cooldown_until <= v_now THEN NULL
             ELSE cooldown_until
           END,
           updated_at = v_now
     WHERE bucket_key = p_bucket_key;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'granted', false,
    'waitMs', v_wait_ms,
    'activeInWindow', v_active_count,
    'maxRpm', p_max_rpm,
    'reason', v_reason
  );
END;
$$;

-- 4. Shared upstream Retry-After cooldown recorder RPC
CREATE OR REPLACE FUNCTION oracle_runtime.record_gemini_rate_limit_cooldown(
  p_bucket_key  TEXT,
  p_cooldown_ms INTEGER
)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_now             TIMESTAMPTZ;
  v_clamped_ms      INTEGER;
  v_target_cooldown TIMESTAMPTZ;
  v_result_cooldown TIMESTAMPTZ;
BEGIN
  IF p_bucket_key IS NULL
     OR pg_catalog.length(pg_catalog.btrim(p_bucket_key)) = 0
     OR pg_catalog.length(p_bucket_key) > 128
  THEN
    RAISE EXCEPTION 'p_bucket_key must be between 1 and 128 characters'
      USING ERRCODE = '22023';
  END IF;

  IF p_cooldown_ms IS NULL OR p_cooldown_ms < 1 THEN
    RAISE EXCEPTION 'p_cooldown_ms must be >= 1, got %', p_cooldown_ms
      USING ERRCODE = '22023';
  END IF;

  v_clamped_ms := LEAST(300000, p_cooldown_ms);

  INSERT INTO oracle_runtime.gemini_rate_limits (bucket_key)
  VALUES (p_bucket_key)
  ON CONFLICT (bucket_key) DO NOTHING;

  SELECT grl.cooldown_until
    INTO v_result_cooldown
    FROM oracle_runtime.gemini_rate_limits AS grl
   WHERE grl.bucket_key = p_bucket_key
     FOR UPDATE;

  v_now := pg_catalog.clock_timestamp();
  v_target_cooldown := v_now + (v_clamped_ms * INTERVAL '1 millisecond');
  v_result_cooldown := GREATEST(COALESCE(v_result_cooldown, v_now), v_target_cooldown);

  UPDATE oracle_runtime.gemini_rate_limits
     SET cooldown_until = v_result_cooldown,
         updated_at = v_now
   WHERE bucket_key = p_bucket_key;

  RETURN v_result_cooldown;
END;
$$;

-- 5. Ownership & least-privilege hardening (oracle_migrator owner, oracle_app execute-only)
ALTER SCHEMA oracle_runtime OWNER TO oracle_migrator;
REVOKE ALL ON SCHEMA oracle_runtime FROM PUBLIC, oracle_app;
GRANT USAGE ON SCHEMA oracle_runtime TO oracle_app;

ALTER TABLE oracle_runtime.gemini_rate_limits OWNER TO oracle_migrator;
REVOKE ALL ON TABLE oracle_runtime.gemini_rate_limits FROM PUBLIC, oracle_app;

ALTER FUNCTION oracle_runtime.acquire_gemini_rate_limit_slot(TEXT, INTEGER, INTEGER, INTEGER)
  OWNER TO oracle_migrator;
ALTER FUNCTION oracle_runtime.record_gemini_rate_limit_cooldown(TEXT, INTEGER)
  OWNER TO oracle_migrator;

ALTER DEFAULT PRIVILEGES FOR ROLE oracle_migrator IN SCHEMA oracle_runtime
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA oracle_runtime FROM PUBLIC, oracle_app;

GRANT EXECUTE ON FUNCTION
  oracle_runtime.acquire_gemini_rate_limit_slot(TEXT, INTEGER, INTEGER, INTEGER),
  oracle_runtime.record_gemini_rate_limit_cooldown(TEXT, INTEGER)
TO oracle_app;
