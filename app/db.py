"""PostgreSQL (+PostGIS) storage. Schema changes are numbered MIGRATIONS, applied in order and recorded in schema_version.

Privacy, two layers:
 - the app only ever reads/writes rows WHERE user_id = <the logged-in person> (see auth.current_user);
 - optional read-only SQL logins for people (`python -m app.users sql-login <login>`) are members of fit_readers, and
   every personal table has row-level security: they see only their own rows (fit_me()).
   A new personal table MUST: ENABLE ROW LEVEL SECURITY, add the `own_rows` policy, GRANT SELECT TO fit_readers.
"""
import os
from contextlib import contextmanager
from zoneinfo import ZoneInfo
from psycopg import sql
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool


def secret(name):
    """A setting from the environment, or from the file named by <name>_FILE (how docker-compose.yml passes the
    passwords it generates on first start)."""
    v = os.environ.get(name)
    if v: return v
    f = os.environ.get(name + '_FILE')
    if f and os.path.exists(f):
        with open(f) as fh: return fh.read().strip()
    return ''


def _tz(v):
    try: return ZoneInfo(v).key if v else None
    except Exception: return None


# Time zone for new people until their phone tells us theirs (set at sign-up, changeable under Me > Settings).
DEFAULT_TZ = _tz(os.environ.get('KINETTA_TZ')) or _tz(os.environ.get('TZ')) or 'UTC'
valid_tz = _tz

def _conninfo(user, password):
    from psycopg.conninfo import make_conninfo
    return make_conninfo(host=os.environ.get('FIT_DB_HOST', 'fit-db'), port=os.environ.get('FIT_DB_PORT', '5432'), dbname='fit',
                         user=user, password=password, application_name='kinetta')


CONNINFO = _conninfo('fit_app', secret('FIT_APP_PASSWORD'))
_pool = None

# The database's own logins. Docker installs (docker-compose.yml) let the app set these up on first start, using the
# superuser password from the secrets volume; older installs ran db-init/01-roles.sh instead (same SQL).
ROLES_SQL = """
CREATE ROLE fit_app LOGIN CREATEROLE PASSWORD {pw};
CREATE ROLE fit_readers NOLOGIN;
GRANT fit_readers TO fit_app WITH ADMIN OPTION;
ALTER DATABASE fit OWNER TO fit_app;
ALTER SCHEMA public OWNER TO fit_app;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO fit_readers;
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS citext;
"""


def bootstrap():
    """First start of a Docker install: create the app's database login if it doesn't exist yet."""
    su_pw = secret('POSTGRES_PASSWORD')
    if not su_pw: return
    import psycopg
    with psycopg.connect(_conninfo('postgres', su_pw), autocommit=True) as c:
        if c.execute("SELECT 1 FROM pg_roles WHERE rolname = 'fit_app'").fetchone(): return
        with c.transaction():
            c.execute(sql.SQL(ROLES_SQL).format(pw=sql.Literal(secret('FIT_APP_PASSWORD'))))
        print('database logins created')


def pool():
    global _pool
    if _pool is None:
        _pool = ConnectionPool(CONNINFO, min_size=1, max_size=8, kwargs={'row_factory': dict_row}, open=True)
    return _pool


@contextmanager
def connect():
    """One transaction: committed when the block ends, rolled back on error."""
    from . import privacy_save
    left = privacy_save.remaining()
    if left is None:
        with pool().connection() as c:
            yield c
        return
    # This applies to every matched setting request, including old/keyless clients.
    # PostgreSQL 17 kills an over-budget transaction even if the HTTP worker outlives
    # its request. A shared absolute deadline also prevents later transactions.
    with pool().connection(timeout=min(left, 1)) as c:
        ms = max(1, int(privacy_save.remaining() * 1000))
        c.execute("SELECT set_config('transaction_timeout', %s, true), "
                  "set_config('statement_timeout', %s, true), set_config('lock_timeout', %s, true)",
                  (str(ms), str(min(ms, privacy_save.STATEMENT_MS)), str(min(ms, privacy_save.LOCK_MS))))
        yield c
        privacy_save.remaining()  # Never commit after the request's deadline.
        c.commit()  # transaction_timeout remains active through COMMIT.


@contextmanager
def coach_scope(c, user_id):
    """Restrict deterministic reads on an existing transaction, including confirmation validation.

    A savepoint restores role/settings on failure. It also avoids borrowing a second pooled connection while
    holding a confirmation lock, which could otherwise exhaust the pool under concurrent retries.
    """
    if type(user_id) is not int or user_id <= 0: raise ValueError('Authenticated account required')
    with c.transaction():
        before = c.execute("SELECT current_user AS role, current_setting('kinetta.coach_user_id', true) AS uid").fetchone()
        c.execute('SET LOCAL ROLE fit_coach')
        c.execute("SELECT set_config('kinetta.coach_user_id', %s, true)", (str(user_id),))
        yield c
        c.execute(sql.SQL('SET LOCAL ROLE {}').format(sql.Identifier(before['role'])))
        c.execute("SELECT set_config('kinetta.coach_user_id', %s, true)", (before['uid'] or '',))


@contextmanager
def coach_connect(user_id):
    """Trusted application identity, never a model argument. Transaction-local role, RLS and read-only mode.

    The restricted role has no membership in the SQL admin/read-all role. LOCAL settings disappear before
    the pooled connection is reused; a tool cannot change identity, execute arbitrary SQL or write rows.
    """
    if type(user_id) is not int or user_id <= 0: raise ValueError('Authenticated account required')
    with pool().connection() as c:
        with c.transaction():
            c.execute('SET TRANSACTION READ ONLY')
            c.execute("SET LOCAL statement_timeout = '3s'")
            with coach_scope(c, user_id): yield c


MIGRATIONS = [
    # 1: accounts, login sessions, per-person settings; the fit_me() helper used by row-level security
    """
    CREATE TABLE users (
      id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      login     citext NOT NULL UNIQUE,
      name      text NOT NULL,
      pw_hash   text,
      sql_role  text UNIQUE,
      created   timestamptz NOT NULL DEFAULT now());
    CREATE TABLE sessions (
      token_hash text PRIMARY KEY,
      user_id    bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created    timestamptz NOT NULL DEFAULT now(),
      last_seen  timestamptz NOT NULL DEFAULT now(),
      agent      text);
    CREATE TABLE profile (
      user_id bigint PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      units   text NOT NULL DEFAULT 'imperial' CHECK (units IN ('imperial', 'metric')),
      tz      text NOT NULL DEFAULT 'America/New_York');

    -- the person behind the current SQL login (NULL for the app itself)
    CREATE FUNCTION fit_me() RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
      AS $$ SELECT id FROM users WHERE sql_role = current_user $$;
    GRANT EXECUTE ON FUNCTION fit_me() TO fit_readers;

    GRANT SELECT (id, login, name, created) ON users TO fit_readers;
    ALTER TABLE profile ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON profile FOR SELECT TO fit_readers USING (user_id = fit_me());
    GRANT SELECT ON profile TO fit_readers;
    """,
    # 2: fit_me() runs as its owner, so it must look at session_user (the person who logged in), not current_user
    """
    CREATE OR REPLACE FUNCTION fit_me() RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
      AS $$ SELECT id FROM users WHERE sql_role = session_user $$;
    """,
    # 3: activities (runs, rides, walks...), their recorded streams, best efforts, matched routes, gear, import jobs
    """
    ALTER TABLE profile ADD COLUMN max_hr int, ADD COLUMN rest_hr int, ADD COLUMN sex text, ADD COLUMN birth_year int,
      ADD COLUMN weight_kg real;

    CREATE TABLE gear (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind text NOT NULL DEFAULT 'shoe' CHECK (kind IN ('shoe', 'bike', 'other')),
      name text NOT NULL, brand text, model text, notes text,
      start_distance_m real NOT NULL DEFAULT 0, alert_distance_m real,
      retired boolean NOT NULL DEFAULT false, is_default boolean NOT NULL DEFAULT false,
      created timestamptz NOT NULL DEFAULT now(), UNIQUE (user_id, name));

    CREATE TABLE routes (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sport text NOT NULL, name text NOT NULL, renamed boolean NOT NULL DEFAULT false,
      created timestamptz NOT NULL DEFAULT now());

    CREATE TABLE activities (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sport text NOT NULL, sub_sport text, name text NOT NULL, auto_name boolean NOT NULL DEFAULT true,
      description text, private_note text, commute boolean NOT NULL DEFAULT false,
      start_time timestamptz NOT NULL, tz text NOT NULL DEFAULT 'America/New_York',
      elapsed_s real, moving_s real, distance_m real, ascent_m real, descent_m real,
      avg_hr real, max_hr real, avg_cad real, avg_power real, max_power real, max_speed real, avg_temp real, calories real,
      avg_vo real, avg_gct real, avg_stride real,
      gap_s_per_km real, effort real, decoupling real, vo2max real,
      zones jsonb, laps jsonb, splits_km jsonb, splits_mi jsonb, power_curve jsonb, chart jsonb,
      device text, source text NOT NULL, source_id text, file_sha256 text, file_path text, strava_id bigint,
      gear_id bigint REFERENCES gear(id) ON DELETE SET NULL,
      route_id bigint REFERENCES routes(id) ON DELETE SET NULL,
      geom geometry(LineString, 4326), start_pt geography(Point, 4326), end_pt geography(Point, 4326),
      ai_note text, ai_note_at timestamptz,
      created timestamptz NOT NULL DEFAULT now(), updated timestamptz NOT NULL DEFAULT now(),
      UNIQUE (user_id, file_sha256));
    CREATE INDEX activities_user_time ON activities (user_id, start_time DESC);
    CREATE INDEX activities_start_pt ON activities USING gist (start_pt);
    CREATE INDEX activities_route ON activities (route_id);

    CREATE TABLE activity_streams (
      activity_id bigint PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      t float8[], lat float8[], lon float8[], alt float8[], dist float8[], hr float8[], cad float8[], power float8[],
      speed float8[], temp float8[], vo float8[], gct float8[], stride float8[]);

    CREATE TABLE best_efforts (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      activity_id bigint NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      sport text NOT NULL, distance_m real NOT NULL, label text NOT NULL,
      elapsed_s real NOT NULL, start_s real, start_time timestamptz NOT NULL);
    CREATE INDEX best_efforts_lookup ON best_efforts (user_id, sport, distance_m, elapsed_s);

    CREATE TABLE imports (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      label text NOT NULL, status text NOT NULL DEFAULT 'queued',
      total int NOT NULL DEFAULT 0, done int NOT NULL DEFAULT 0, added int NOT NULL DEFAULT 0,
      duplicates int NOT NULL DEFAULT 0, failed int NOT NULL DEFAULT 0, messages jsonb NOT NULL DEFAULT '[]',
      created timestamptz NOT NULL DEFAULT now(), finished timestamptz);

    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['gear', 'routes', 'activities', 'activity_streams', 'best_efforts', 'imports'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY own_rows ON %I FOR SELECT TO fit_readers USING (user_id = fit_me())', t);
        EXECUTE format('GRANT SELECT ON %I TO fit_readers', t);
      END LOOP; END $$;
    """,
    # 4: sport-specific numbers (rides, hikes, walks, swims) + goals
    """
    ALTER TABLE activities ADD COLUMN sport_label text, ADD COLUMN max_alt real, ADD COLUMN min_alt real,
      ADD COLUMN vam real, ADD COLUMN norm_power real, ADD COLUMN steps real,
      ADD COLUMN pool_length_m real, ADD COLUMN lengths int, ADD COLUMN strokes real, ADD COLUMN swolf real;
    CREATE TABLE goals (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sport text, period text NOT NULL CHECK (period IN ('week', 'month', 'year')),
      metric text NOT NULL CHECK (metric IN ('distance', 'time', 'elevation', 'count')),
      target real NOT NULL CHECK (target > 0), created timestamptz NOT NULL DEFAULT now());
    ALTER TABLE goals ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON goals FOR SELECT TO fit_readers USING (user_id = fit_me());
    GRANT SELECT ON goals TO fit_readers;
    """,
    # 5: food log (entries, own foods, saved meals), weight, nutrition targets; shared cache of public food data
    """
    ALTER TABLE profile ADD COLUMN kcal_target real, ADD COLUMN protein_target real, ADD COLUMN carbs_target real,
      ADD COLUMN fat_target real, ADD COLUMN fiber_target real;
    CREATE TABLE food_entries (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day date NOT NULL, meal text NOT NULL DEFAULT 'snacks' CHECK (meal IN ('breakfast', 'lunch', 'dinner', 'snacks')),
      name text NOT NULL, brand text, amount real NOT NULL DEFAULT 1, unit text NOT NULL DEFAULT 'serving',
      kcal real NOT NULL DEFAULT 0, protein_g real NOT NULL DEFAULT 0, carbs_g real NOT NULL DEFAULT 0, fat_g real NOT NULL DEFAULT 0,
      fiber_g real, source text NOT NULL DEFAULT 'quick', ref jsonb, position real NOT NULL DEFAULT 0,
      created timestamptz NOT NULL DEFAULT now(), updated timestamptz NOT NULL DEFAULT now());
    CREATE INDEX food_entries_day ON food_entries (user_id, day);
    CREATE TABLE custom_foods (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name text NOT NULL, brand text, barcode text, serving_label text NOT NULL DEFAULT '1 serving', serving_g real,
      kcal real NOT NULL DEFAULT 0, protein_g real NOT NULL DEFAULT 0, carbs_g real NOT NULL DEFAULT 0, fat_g real NOT NULL DEFAULT 0,
      fiber_g real, favorite boolean NOT NULL DEFAULT false, created timestamptz NOT NULL DEFAULT now());
    CREATE TABLE saved_meals (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name text NOT NULL, items jsonb NOT NULL, created timestamptz NOT NULL DEFAULT now());
    CREATE TABLE weights (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day date NOT NULL, kg real NOT NULL CHECK (kg BETWEEN 20 AND 400), note text, PRIMARY KEY (user_id, day));
    CREATE TABLE food_cache (key text PRIMARY KEY, data jsonb NOT NULL, fetched timestamptz NOT NULL DEFAULT now());
    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['food_entries', 'custom_foods', 'saved_meals', 'weights'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY own_rows ON %I FOR SELECT TO fit_readers USING (user_id = fit_me())', t);
        EXECUTE format('GRANT SELECT ON %I TO fit_readers', t);
      END LOOP; END $$;
    """,
    # 6: automatic connections (Apple Health Auto Export push, intervals.icu pull). Holds secrets: NOT granted to fit_readers.
    """
    CREATE TABLE connections (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind text NOT NULL CHECK (kind IN ('apple', 'intervals')),
      token_hash text UNIQUE, settings jsonb NOT NULL DEFAULT '{}', status text, last_sync timestamptz, last_count int,
      created timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, kind));
    ALTER TABLE connections ENABLE ROW LEVEL SECURITY;
    """,
    # 7: friendly SQL views for the per-person SQL logins (security_invoker: row-level security still applies)
    """
    CREATE VIEW v_activities WITH (security_invoker = true) AS
      SELECT a.id, (a.start_time AT TIME ZONE a.tz) AS start_local, a.sport, a.sport_label, a.name,
        round((a.distance_m / 1609.344)::numeric, 2) AS miles, round((a.distance_m / 1000)::numeric, 2) AS km,
        round((a.moving_s / 60)::numeric, 1) AS moving_min,
        CASE WHEN a.sport IN ('run', 'walk', 'hike') AND a.distance_m > 0 THEN round((a.moving_s / 60 / (a.distance_m / 1609.344))::numeric, 2) END AS pace_min_per_mi,
        CASE WHEN a.sport IN ('run', 'walk', 'hike') AND a.gap_s_per_km > 0 THEN round((a.gap_s_per_km * 1.609344 / 60)::numeric, 2) END AS gap_min_per_mi,
        CASE WHEN a.moving_s > 0 AND a.distance_m > 0 THEN round((a.distance_m / a.moving_s * 2.23694)::numeric, 1) END AS mph,
        round(a.ascent_m * 3.28084) AS climb_ft, round(a.avg_hr) AS avg_hr, round(a.max_hr) AS max_hr, round(a.effort) AS effort,
        a.decoupling AS hr_drift_pct, a.vo2max, round(a.avg_power) AS avg_watts, round(a.calories) AS calories,
        r.name AS route, g.name AS gear, a.commute, a.source
      FROM activities a LEFT JOIN routes r ON r.id = a.route_id LEFT JOIN gear g ON g.id = a.gear_id;
    CREATE VIEW v_weekly WITH (security_invoker = true) AS
      SELECT date_trunc('week', start_time AT TIME ZONE tz)::date AS week, sport, count(*) AS activities,
        round((sum(distance_m) / 1609.344)::numeric, 1) AS miles, round((sum(moving_s) / 3600)::numeric, 1) AS hours,
        round(sum(ascent_m) * 3.28084) AS climb_ft, round(sum(effort)) AS effort
      FROM activities GROUP BY 1, 2;
    CREATE VIEW v_best_efforts WITH (security_invoker = true) AS
      SELECT b.sport, b.label, make_interval(secs => b.elapsed_s) AS time, (b.start_time AT TIME ZONE a.tz)::date AS day, a.name AS activity,
        rank() OVER (PARTITION BY b.sport, b.distance_m ORDER BY b.elapsed_s) AS all_time_rank, b.distance_m
      FROM best_efforts b JOIN activities a ON a.id = b.activity_id;
    CREATE VIEW v_food_days WITH (security_invoker = true) AS
      SELECT day, count(*) AS entries, round(sum(kcal)) AS kcal, round(sum(protein_g)) AS protein_g, round(sum(carbs_g)) AS carbs_g,
        round(sum(fat_g)) AS fat_g, round(sum(coalesce(fiber_g, 0))) AS fiber_g FROM food_entries GROUP BY day;
    CREATE VIEW v_weights WITH (security_invoker = true) AS
      SELECT day, round(kg::numeric, 1) AS kg, round((kg * 2.20462)::numeric, 1) AS lb, note FROM weights;
    GRANT SELECT ON v_activities, v_weekly, v_best_efforts, v_food_days, v_weights TO fit_readers;
    """,
    # 8: whole seconds in v_best_efforts
    """
    CREATE OR REPLACE VIEW v_best_efforts WITH (security_invoker = true) AS
      SELECT b.sport, b.label, make_interval(secs => round(b.elapsed_s)) AS time, (b.start_time AT TIME ZONE a.tz)::date AS day, a.name AS activity,
        rank() OVER (PARTITION BY b.sport, b.distance_m ORDER BY b.elapsed_s) AS all_time_rank, b.distance_m
      FROM best_efforts b JOIN activities a ON a.id = b.activity_id;
    """,
    # 9: weekly AI reviews
    """
    CREATE TABLE coach_notes (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind text NOT NULL DEFAULT 'week', period_start date NOT NULL, text text NOT NULL,
      created timestamptz NOT NULL DEFAULT now(), UNIQUE (user_id, kind, period_start));
    ALTER TABLE coach_notes ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON coach_notes FOR SELECT TO fit_readers USING (user_id = fit_me());
    GRANT SELECT ON coach_notes TO fit_readers;
    """,
    # 10: admin flag - an admin can add and invite people in the app (the first account is the admin)
    """
    ALTER TABLE users ADD COLUMN is_admin boolean NOT NULL DEFAULT false;
    UPDATE users SET is_admin = true WHERE id = (SELECT min(id) FROM users);
    """,
    # 11: optional SQL logins that read EVERYONE's rows. fit_all_readers = members see all rows (all_rows policy on
    #     every personal table); only `python -m app.users sql-login <admin> --all-people` grants it, and only to admins.
    #     Views gain a `person` column and group per person so totals never mix people.
    """
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fit_all_readers') THEN CREATE ROLE fit_all_readers NOLOGIN; END IF;
    END $$;
    GRANT fit_readers TO fit_all_readers;
    DO $$ DECLARE t text; BEGIN
      FOR t IN SELECT c.relname FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid WHERE p.polname = 'own_rows' LOOP
        EXECUTE format('CREATE POLICY all_rows ON %I FOR SELECT TO fit_all_readers USING (true)', t);
      END LOOP;
    END $$;
    DROP VIEW v_activities, v_weekly, v_best_efforts, v_food_days, v_weights;
    CREATE VIEW v_activities WITH (security_invoker = true) AS
      SELECT a.id, u.login::text AS person, (a.start_time AT TIME ZONE a.tz) AS start_local, a.sport, a.sport_label, a.name,
        round((a.distance_m / 1609.344)::numeric, 2) AS miles, round((a.distance_m / 1000)::numeric, 2) AS km,
        round((a.moving_s / 60)::numeric, 1) AS moving_min,
        CASE WHEN a.sport IN ('run', 'walk', 'hike') AND a.distance_m > 0 THEN round((a.moving_s / 60 / (a.distance_m / 1609.344))::numeric, 2) END AS pace_min_per_mi,
        CASE WHEN a.sport IN ('run', 'walk', 'hike') AND a.gap_s_per_km > 0 THEN round((a.gap_s_per_km * 1.609344 / 60)::numeric, 2) END AS gap_min_per_mi,
        CASE WHEN a.moving_s > 0 AND a.distance_m > 0 THEN round((a.distance_m / a.moving_s * 2.23694)::numeric, 1) END AS mph,
        round(a.ascent_m * 3.28084) AS climb_ft, round(a.avg_hr) AS avg_hr, round(a.max_hr) AS max_hr, round(a.effort) AS effort,
        a.decoupling AS hr_drift_pct, a.vo2max, round(a.avg_power) AS avg_watts, round(a.calories) AS calories,
        r.name AS route, g.name AS gear, a.commute, a.source
      FROM activities a JOIN users u ON u.id = a.user_id LEFT JOIN routes r ON r.id = a.route_id LEFT JOIN gear g ON g.id = a.gear_id;
    CREATE VIEW v_weekly WITH (security_invoker = true) AS
      SELECT u.login::text AS person, date_trunc('week', a.start_time AT TIME ZONE a.tz)::date AS week, a.sport, count(*) AS activities,
        round((sum(a.distance_m) / 1609.344)::numeric, 1) AS miles, round((sum(a.moving_s) / 3600)::numeric, 1) AS hours,
        round(sum(a.ascent_m) * 3.28084) AS climb_ft, round(sum(a.effort)) AS effort
      FROM activities a JOIN users u ON u.id = a.user_id GROUP BY 1, 2, 3;
    CREATE VIEW v_best_efforts WITH (security_invoker = true) AS
      SELECT u.login::text AS person, b.sport, b.label, make_interval(secs => round(b.elapsed_s)) AS time, (b.start_time AT TIME ZONE a.tz)::date AS day,
        a.name AS activity, rank() OVER (PARTITION BY b.user_id, b.sport, b.distance_m ORDER BY b.elapsed_s) AS all_time_rank, b.distance_m
      FROM best_efforts b JOIN activities a ON a.id = b.activity_id JOIN users u ON u.id = b.user_id;
    CREATE VIEW v_food_days WITH (security_invoker = true) AS
      SELECT u.login::text AS person, f.day, count(*) AS entries, round(sum(f.kcal)) AS kcal, round(sum(f.protein_g)) AS protein_g,
        round(sum(f.carbs_g)) AS carbs_g, round(sum(f.fat_g)) AS fat_g, round(sum(coalesce(f.fiber_g, 0))) AS fiber_g
      FROM food_entries f JOIN users u ON u.id = f.user_id GROUP BY 1, 2;
    CREATE VIEW v_weights WITH (security_invoker = true) AS
      SELECT u.login::text AS person, w.day, round(w.kg::numeric, 1) AS kg, round((w.kg * 2.20462)::numeric, 1) AS lb, w.note
      FROM weights w JOIN users u ON u.id = w.user_id;
    GRANT SELECT ON v_activities, v_weekly, v_best_efforts, v_food_days, v_weights TO fit_readers;
    """,
    # 12: where the running calorie-deficit total starts (Food > Trends); NULL = first day with food logged
    """
    ALTER TABLE profile ADD COLUMN deficit_start date;
    """,
    # 13: a calorie goal for one specific day (overrides the daily target + training extra); height for BMR
    """
    CREATE TABLE day_goals (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day date NOT NULL, kcal real NOT NULL CHECK (kcal BETWEEN 0 AND 10000),
      PRIMARY KEY (user_id, day));
    ALTER TABLE day_goals ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON day_goals FOR SELECT TO fit_readers USING (user_id = fit_me());
    CREATE POLICY all_rows ON day_goals FOR SELECT TO fit_all_readers USING (true);
    GRANT SELECT ON day_goals TO fit_readers;
    ALTER TABLE profile ADD COLUMN height_cm real;
    """,
    # 14: imported history - calories burned for a day from another app (used instead of the estimate for that day)
    """
    CREATE TABLE day_energy (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day date NOT NULL, burned_kcal real NOT NULL CHECK (burned_kcal BETWEEN 0 AND 20000),
      source text NOT NULL DEFAULT 'import',
      PRIMARY KEY (user_id, day));
    ALTER TABLE day_energy ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON day_energy FOR SELECT TO fit_readers USING (user_id = fit_me());
    CREATE POLICY all_rows ON day_energy FOR SELECT TO fit_all_readers USING (true);
    GRANT SELECT ON day_energy TO fit_readers;
    ALTER TABLE weights ADD COLUMN source text;
    """,
    # 15: everyday activity outside workouts (BMR multiplier for daily needs; workouts are added only on the day)
    """
    ALTER TABLE profile ADD COLUMN activity_factor real NOT NULL DEFAULT 1.2 CHECK (activity_factor BETWEEN 1.1 AND 1.7);
    """,
    # 16 (2026-10-10): training plans (only the settings; weeks are rebuilt by plans.py) + offline-safe food logging
    # (client_id: a phone that logged food offline can resend without making duplicates)
    """
    CREATE TABLE training_plans (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      race text NOT NULL CHECK (race IN ('5k', '10k', 'half', 'marathon')),
      level text NOT NULL CHECK (level IN ('first', 'beginner', 'intermediate', 'advanced')),
      weeks int NOT NULL, runs int NOT NULL, long_day int NOT NULL, start_day date NOT NULL, race_day date NOT NULL,
      goal_s real, unit text NOT NULL DEFAULT 'mi', start_vol real,
      active boolean NOT NULL DEFAULT true, created timestamptz NOT NULL DEFAULT now(), ended timestamptz);
    CREATE UNIQUE INDEX training_plans_active ON training_plans (user_id) WHERE active;
    ALTER TABLE training_plans ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON training_plans FOR SELECT TO fit_readers USING (user_id = fit_me());
    CREATE POLICY all_rows ON training_plans FOR SELECT TO fit_all_readers USING (true);
    GRANT SELECT ON training_plans TO fit_readers;
    ALTER TABLE food_entries ADD COLUMN client_id text;
    CREATE UNIQUE INDEX food_entries_client ON food_entries (user_id, client_id) WHERE client_id IS NOT NULL;
    """,
    # 17: invite links - an admin creates a one-time link (7 days); the person opens it and picks their own password.
    #     Not personal data and no SQL-login access (no grant to fit_readers).
    """
    CREATE TABLE invites (
      id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      token_hash text NOT NULL UNIQUE,
      created_by bigint REFERENCES users(id) ON DELETE CASCADE,
      note       text,
      created    timestamptz NOT NULL DEFAULT now(),
      expires    timestamptz NOT NULL,
      used_by    bigint REFERENCES users(id) ON DELETE SET NULL,
      used_at    timestamptz);
    """,
    # 18: beta waitlist - people ask to join from the public /beta page (only when KINETTA_BETA_SIGNUP=1); an admin
    #     turns a request into an invite link. Contact details of strangers: admin-only, no grant to fit_readers.
    """
    CREATE TABLE beta_requests (
      id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      name      text NOT NULL,
      email     text NOT NULL,
      phone     text NOT NULL,
      watch     text,
      note      text,
      created   timestamptz NOT NULL DEFAULT now(),
      status    text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'invited', 'dismissed')),
      invite_id bigint REFERENCES invites(id) ON DELETE SET NULL);
    CREATE UNIQUE INDEX beta_requests_email ON beta_requests (lower(email));
    """,
    # 19: AI consent per person - coach notes, weekly reviews and food photos send that person's data to the AI service,
    #     so they only run once the person turns "AI features" on (NULL = never asked = off). Accounts that already
    #     existed when this shipped keep the coach they had.
    """
    ALTER TABLE profile ADD COLUMN ai_ok boolean;
    UPDATE profile SET ai_ok = true;
    """,
    # 20 (2026-10-11): workouts sent by the Kinetta iPhone app from Apple Health (api_health.py). source_id holds HealthKit's
    #     own id for the workout, so one sent twice (a retry, a second phone) is stored once, even when both arrive at the
    #     same moment. health_ai_ok: the person said yes to the AI coach reading their Apple Health workouts (off until then).
    """
    CREATE UNIQUE INDEX activities_healthkit ON activities (user_id, source_id) WHERE source = 'healthkit';
    ALTER TABLE profile ADD COLUMN health_ai_ok boolean NOT NULL DEFAULT false;
    """,
    # 21 (2026-10-11): friends, sharing and comments (api_social.py).
    #   friendships: one row per pair of people (either direction); 'pending' until the other person approves.
    #   Each activity is 'me' (only me, the default), 'friends' or 'everyone' on this server. share_details: which details
    #   others see ({} = the defaults in api_social.DETAILS); on an activity, NULL = follow the person's own setting.
    #   share_trim_m: shared maps leave out this many metres at the start and the end of the route.
    #   cheers + comments: a SQL login sees the ones it gave and the ones on its own activities.
    """
    ALTER TABLE profile ADD COLUMN share_default text NOT NULL DEFAULT 'me' CHECK (share_default IN ('me', 'friends', 'everyone')),
      ADD COLUMN share_details jsonb NOT NULL DEFAULT '{}',
      ADD COLUMN share_trim_m int NOT NULL DEFAULT 400 CHECK (share_trim_m IN (0, 200, 400, 800));
    ALTER TABLE activities ADD COLUMN visibility text NOT NULL DEFAULT 'me' CHECK (visibility IN ('me', 'friends', 'everyone')),
      ADD COLUMN share_details jsonb;
    CREATE INDEX activities_shared ON activities (user_id, start_time DESC) WHERE visibility <> 'me';

    CREATE TABLE friendships (
      requester bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      addressee bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status    text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted')),
      created   timestamptz NOT NULL DEFAULT now(),
      accepted  timestamptz,
      PRIMARY KEY (requester, addressee), CHECK (requester <> addressee));
    CREATE UNIQUE INDEX friendships_pair ON friendships (least(requester, addressee), greatest(requester, addressee));
    CREATE INDEX friendships_addressee ON friendships (addressee);
    CREATE TABLE cheers (
      activity_id bigint NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      user_id     bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created     timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (activity_id, user_id));
    CREATE TABLE comments (
      id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      activity_id bigint NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      user_id     bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      text        text NOT NULL CHECK (length(text) BETWEEN 1 AND 500),
      created     timestamptz NOT NULL DEFAULT now());
    CREATE INDEX comments_activity ON comments (activity_id, created);

    ALTER TABLE friendships ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON friendships FOR SELECT TO fit_readers USING (fit_me() IN (requester, addressee));
    CREATE POLICY all_rows ON friendships FOR SELECT TO fit_all_readers USING (true);
    GRANT SELECT ON friendships TO fit_readers;
    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['cheers', 'comments'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY own_rows ON %I FOR SELECT TO fit_readers USING (user_id = fit_me()
                          OR activity_id IN (SELECT id FROM activities WHERE user_id = fit_me()))', t);
        EXECUTE format('CREATE POLICY all_rows ON %I FOR SELECT TO fit_all_readers USING (true)', t);
        EXECUTE format('GRANT SELECT ON %I TO fit_readers', t);
      END LOOP; END $$;
    """,
    # 22 (2026-10-11): cooking mode (api_dishes.py). A dish collects ingredients while it cooks (items: a jsonb list, each
    #   with its own per-100 g values so its amount can change later). known_*: a dish total typed in from a recipe, used
    #   instead of the ingredients' sum. cooked_g: the finished dish without the pan. Each portion logged from it is an
    #   ordinary food_entries row (source 'dish') and adds to eaten_g, so the leftovers are cooked_g - eaten_g.
    #   pans: the person's empty pans, so a dish can be weighed in its pan.
    """
    CREATE TABLE dishes (
      id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id   bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name      text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
      items     jsonb NOT NULL DEFAULT '[]',
      known_kcal real, known_protein_g real, known_carbs_g real, known_fat_g real,
      cooked_g  real CHECK (cooked_g > 0),
      eaten_g   real NOT NULL DEFAULT 0 CHECK (eaten_g >= 0),
      created   timestamptz NOT NULL DEFAULT now(),
      updated   timestamptz NOT NULL DEFAULT now(),
      done_at   timestamptz);
    CREATE INDEX dishes_user ON dishes (user_id, created DESC);
    CREATE TABLE pans (
      id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id   bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name      text NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
      grams     real NOT NULL CHECK (grams > 0),
      created   timestamptz NOT NULL DEFAULT now());
    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['dishes', 'pans'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY own_rows ON %I FOR SELECT TO fit_readers USING (user_id = fit_me())', t);
        EXECUTE format('CREATE POLICY all_rows ON %I FOR SELECT TO fit_all_readers USING (true)', t);
        EXECUTE format('GRANT SELECT ON %I TO fit_readers', t);
      END LOOP; END $$;
    """,    # 23 (2026-10-11): profile.findable - false keeps you out of friend search (people can still add you by your exact
    #   username). dish_shares: a dish its cook shares with friends, who can see it and log their own portion from it.
    #   A SQL login sees the shares it made and the ones made to it.
    """
    ALTER TABLE profile ADD COLUMN findable boolean NOT NULL DEFAULT true;
    CREATE TABLE dish_shares (
      dish_id   bigint NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
      user_id   bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created   timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (dish_id, user_id));
    CREATE INDEX dish_shares_user ON dish_shares (user_id);
    ALTER TABLE dish_shares ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON dish_shares FOR SELECT TO fit_readers
      USING (user_id = fit_me() OR dish_id IN (SELECT id FROM dishes WHERE user_id = fit_me()));
    CREATE POLICY all_rows ON dish_shares FOR SELECT TO fit_all_readers USING (true);
    GRANT SELECT ON dish_shares TO fit_readers;
    """,    # 24 (2026-10-11): AI feedback on a recipe (food_coach.py), kept on the dish as JSON; the diet review uses coach_notes
    #   (kind 'diet').
    """
    ALTER TABLE dishes ADD COLUMN ai_note text, ADD COLUMN ai_note_at timestamptz;
    """,    # 25 (2026-10-11): AI feedback on a saved meal too (food_coach.py), kept on the meal like a dish's.
    """
    ALTER TABLE saved_meals ADD COLUMN ai_note text, ADD COLUMN ai_note_at timestamptz;
    """,
    # 26 (2026-10-11): ai_requests - one row per AI food review asked for, so the daily limit counts requests (a review
    #   that is asked for again overwrites its note, so notes alone can't be counted). dishes.recipe_updated: when the
    #   recipe itself last changed (ingredients, typed totals, weight) - logging a portion doesn't make feedback stale.
    """
    CREATE TABLE ai_requests (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind    text NOT NULL,
      created timestamptz NOT NULL DEFAULT now());
    CREATE INDEX ai_requests_user ON ai_requests (user_id, created);
    ALTER TABLE ai_requests ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON ai_requests FOR SELECT TO fit_readers USING (user_id = fit_me());
    CREATE POLICY all_rows ON ai_requests FOR SELECT TO fit_all_readers USING (true);
    GRANT SELECT ON ai_requests TO fit_readers;
    ALTER TABLE dishes ADD COLUMN recipe_updated timestamptz NOT NULL DEFAULT now();
    UPDATE dishes SET recipe_updated = updated;
    """,
    # 27 (2026-10-11): notifications (notify.py) - who did what to which of your things (the words are made when read;
    #   deleting the activity, dish, comment or person deletes the notification). push_subscriptions: phones and browsers
    #   that asked for phone notifications (Web Push). profile.notify: which kinds to push ({} = all).
    #   server_keys: this server's own keys (the Web Push key pair) - no SQL login may read it.
    """
    CREATE TABLE notifications (
      id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id     bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind        text NOT NULL,
      actor_id    bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      activity_id bigint REFERENCES activities(id) ON DELETE CASCADE,
      dish_id     bigint REFERENCES dishes(id) ON DELETE CASCADE,
      comment_id  bigint REFERENCES comments(id) ON DELETE CASCADE,
      created     timestamptz NOT NULL DEFAULT now(),
      read_at     timestamptz);
    CREATE INDEX notifications_user ON notifications (user_id, created DESC);
    CREATE TABLE push_subscriptions (
      id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id  bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint text NOT NULL UNIQUE,
      p256dh   text NOT NULL,
      auth     text NOT NULL,
      created  timestamptz NOT NULL DEFAULT now());
    CREATE INDEX push_subscriptions_user ON push_subscriptions (user_id);
    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['notifications', 'push_subscriptions'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY own_rows ON %I FOR SELECT TO fit_readers USING (user_id = fit_me())', t);
        EXECUTE format('CREATE POLICY all_rows ON %I FOR SELECT TO fit_all_readers USING (true)', t);
        EXECUTE format('GRANT SELECT ON %I TO fit_readers', t);
      END LOOP; END $$;
    ALTER TABLE profile ADD COLUMN notify jsonb NOT NULL DEFAULT '{}';
    CREATE TABLE server_keys (name text PRIMARY KEY, value text NOT NULL, created timestamptz NOT NULL DEFAULT now());
    ALTER TABLE server_keys ENABLE ROW LEVEL SECURITY;
    """,
    # 28 (2026-10-11): blocking and reporting (api_social.py) - Apple requires both in apps where people see each other's
    #     posts. blocks = whom each person blocked (theirs, RLS like other personal tables). reports = what was reported
    #     to the admins, with a copy of the words at the time: admin-only, no grant to fit_readers.
    """
    CREATE TABLE blocks (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      blocked bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, blocked), CHECK (user_id <> blocked));
    CREATE INDEX blocks_blocked ON blocks (blocked);
    ALTER TABLE blocks ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON blocks FOR SELECT TO fit_readers USING (user_id = fit_me());
    CREATE POLICY all_rows ON blocks FOR SELECT TO fit_all_readers USING (true);
    GRANT SELECT ON blocks TO fit_readers;
    CREATE TABLE reports (
      id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      reporter    bigint REFERENCES users(id) ON DELETE SET NULL,
      person      bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      activity_id bigint REFERENCES activities(id) ON DELETE SET NULL,
      comment_id  bigint REFERENCES comments(id) ON DELETE SET NULL,
      what        text NOT NULL,
      reason      text NOT NULL CHECK (reason IN ('spam', 'abuse', 'inappropriate', 'other')),
      note        text,
      created     timestamptz NOT NULL DEFAULT now(),
      status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')));
    CREATE INDEX reports_open ON reports (created) WHERE status = 'open';
    ALTER TABLE reports ENABLE ROW LEVEL SECURITY;
    """,
    # 29 (2026-10-12): plan workouts ticked off by hand (plans.py: done without a recorded run, e.g. on a treadmill
    # with no watch), and calorie-burn goals, including daily ones
    """
    CREATE TABLE plan_marks (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan_id bigint NOT NULL REFERENCES training_plans(id) ON DELETE CASCADE,
      day date NOT NULL,
      created timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (plan_id, day));
    CREATE INDEX plan_marks_user ON plan_marks (user_id);
    ALTER TABLE plan_marks ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON plan_marks FOR SELECT TO fit_readers USING (user_id = fit_me());
    CREATE POLICY all_rows ON plan_marks FOR SELECT TO fit_all_readers USING (true);
    GRANT SELECT ON plan_marks TO fit_readers;
    ALTER TABLE goals DROP CONSTRAINT goals_period_check, DROP CONSTRAINT goals_metric_check;
    ALTER TABLE goals ADD CONSTRAINT goals_period_check CHECK (period IN ('day', 'week', 'month', 'year')),
      ADD CONSTRAINT goals_metric_check CHECK (metric IN ('distance', 'time', 'elevation', 'count', 'calories'));
    """,
    # 30 (2026-10-12): a tick by hand can also say "not done" (overrides a run that would tick the workout off)
    """
    ALTER TABLE plan_marks ADD COLUMN done boolean NOT NULL DEFAULT true;
    """,
    # 31 (2026-10-12): cooking, round two (api_dishes.py). recipes: dishes the person chose to save, to cook again (a dish
    #   isn't kept otherwise: once finished, or its leftovers are 5 days old, it's deleted; the food log keeps the portions).
    #   dishes.meal: the meal it's cooked for. dishes.recipe_id: the saved recipe it came from or was saved as (changes to
    #   the dish update it). dishes.eaten_share: portions logged as a share of a dish that has no weight (a typed-in total).
    """
    CREATE TABLE recipes (
      id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id   bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name      text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
      items     jsonb NOT NULL DEFAULT '[]',
      known_kcal real, known_protein_g real, known_carbs_g real, known_fat_g real,
      ai_note   text, ai_note_at timestamptz,
      created   timestamptz NOT NULL DEFAULT now(),
      updated   timestamptz NOT NULL DEFAULT now(),
      cooked    timestamptz);
    CREATE INDEX recipes_user ON recipes (user_id, updated DESC);
    ALTER TABLE recipes ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON recipes FOR SELECT TO fit_readers USING (user_id = fit_me());
    CREATE POLICY all_rows ON recipes FOR SELECT TO fit_all_readers USING (true);
    GRANT SELECT ON recipes TO fit_readers;
    ALTER TABLE dishes ADD COLUMN meal text NOT NULL DEFAULT 'dinner' CHECK (meal IN ('breakfast', 'lunch', 'dinner', 'snacks')),
      ADD COLUMN recipe_id bigint REFERENCES recipes(id) ON DELETE SET NULL,
      ADD COLUMN eaten_share real NOT NULL DEFAULT 0 CHECK (eaten_share >= 0);
    UPDATE dishes SET meal = CASE name WHEN 'Breakfast' THEN 'breakfast' WHEN 'Lunch' THEN 'lunch' ELSE 'dinner' END;
    """,
    # 32 (2026-10-12): dishes, round three (api_dishes.py). A dish is simply saved: no cooking / leftovers / finished, no
    #   pans in the app (the table stays). serving: 'one' (a smoothie: logged as whole servings) or 'portion' (grams or
    #   "1 of N"; servings remembers N). Each saved recipe that no dish still points at becomes a dish; dishes cooked from
    #   the same recipe keep only one (a shared one first, then the newest). The recipes table stays (nothing reads it any more).
    """
    ALTER TABLE dishes ADD COLUMN serving text NOT NULL DEFAULT 'portion' CHECK (serving IN ('one', 'portion')),
      ADD COLUMN servings smallint CHECK (servings BETWEEN 1 AND 50);
    INSERT INTO dishes (user_id, name, items, known_kcal, known_protein_g, known_carbs_g, known_fat_g, ai_note, ai_note_at, recipe_updated, created, updated)
      SELECT r.user_id, r.name, r.items, r.known_kcal, r.known_protein_g, r.known_carbs_g, r.known_fat_g, r.ai_note, r.ai_note_at,
             coalesce(r.ai_note_at, r.updated), r.created, r.updated
      FROM recipes r WHERE NOT EXISTS (SELECT 1 FROM dishes d WHERE d.recipe_id = r.id);
    DELETE FROM dishes d USING dishes n
      WHERE d.recipe_id IS NOT NULL AND n.recipe_id = d.recipe_id
        AND (EXISTS (SELECT 1 FROM dish_shares s WHERE s.dish_id = n.id), n.updated, n.id)
          > (EXISTS (SELECT 1 FROM dish_shares s WHERE s.dish_id = d.id), d.updated, d.id);
    UPDATE dishes SET done_at = NULL, eaten_g = 0, eaten_share = 0;
    """,
    # 33 (2026-10-12): by servings now means the whole dish is one serving (Ben). A dish saved in the day before that as
    #   "by servings, makes N" (N > 1) would log N times too much, so it's switched to by weight (log grams; a dish with
    #   no weight asks for one before it can be logged, rather than logging the wrong amount).
    """
    UPDATE dishes SET serving = 'portion' WHERE serving = 'one' AND servings > 1;
    UPDATE dishes SET servings = 1 WHERE serving = 'one';
    """,
    # 34 (2026-10-12): photos (api_photos.py). A profile photo per person (users.photo_v changes with each new photo, so
    #   phones fetch the new one) and photos on activities, seen by whoever may see the activity. Every photo is a JPEG
    #   the server made itself (nothing from the original file: no location, no phone details). thumb: small, for lists.
    """
    ALTER TABLE users ADD COLUMN photo_v text;
    CREATE TABLE profile_photos (
      user_id bigint PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      img     bytea NOT NULL,
      created timestamptz NOT NULL DEFAULT now());
    CREATE TABLE activity_photos (
      id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      activity_id bigint NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      user_id     bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      img         bytea NOT NULL,
      thumb       bytea NOT NULL,
      w           int NOT NULL,
      h           int NOT NULL,
      created     timestamptz NOT NULL DEFAULT now());
    CREATE INDEX activity_photos_activity ON activity_photos (activity_id, id);
    CREATE INDEX activity_photos_user ON activity_photos (user_id);
    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['profile_photos', 'activity_photos'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY own_rows ON %I FOR SELECT TO fit_readers USING (user_id = fit_me())', t);
        EXECUTE format('CREATE POLICY all_rows ON %I FOR SELECT TO fit_all_readers USING (true)', t);
        EXECUTE format('GRANT SELECT ON %I TO fit_readers', t);
      END LOOP; END $$;
    """,
    # 35 (2026-10-13): lifting (api_lifts.py). exercises: each person's own list - the common ones are added the first
    #   time they're used, so every set points at a row that can be renamed without losing its history. note: something
    #   to remember for next time ("seat on 4"). kind: 'weight' (reps x weight), 'body' (reps, weight added optional),
    #   'time' (seconds). lift_sets: one row per set, in the order done: pos = the exercise's place in the session, n =
    #   the set's number within it. done = ticked off; sets copied from last time stay planned (not done) until ticked
    #   and never count in history. activities.lift_open: a session being logged right now (its time keeps running).
    """
    CREATE TABLE exercises (
      id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name    citext NOT NULL,
      kind    text NOT NULL DEFAULT 'weight' CHECK (kind IN ('weight', 'body', 'time')),
      muscle  text,
      note    text,
      created timestamptz NOT NULL DEFAULT now(),
      UNIQUE (user_id, name));
    CREATE TABLE lift_sets (
      id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id     bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      activity_id bigint NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      exercise_id bigint NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
      pos         smallint NOT NULL,
      n           smallint NOT NULL,
      reps        smallint CHECK (reps BETWEEN 0 AND 1000),
      kg          real CHECK (kg BETWEEN 0 AND 1000),
      secs        int CHECK (secs BETWEEN 0 AND 86400),
      warmup      boolean NOT NULL DEFAULT false,
      done        boolean NOT NULL DEFAULT true);
    CREATE INDEX lift_sets_activity ON lift_sets (activity_id, pos, n);
    CREATE INDEX lift_sets_exercise ON lift_sets (user_id, exercise_id);
    ALTER TABLE activities ADD COLUMN lift_open boolean NOT NULL DEFAULT false;
    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['exercises', 'lift_sets'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY own_rows ON %I FOR SELECT TO fit_readers USING (user_id = fit_me())', t);
        EXECUTE format('CREATE POLICY all_rows ON %I FOR SELECT TO fit_all_readers USING (true)', t);
        EXECUTE format('GRANT SELECT ON %I TO fit_readers', t);
      END LOOP; END $$;
    CREATE VIEW v_lift_sets WITH (security_invoker = true) AS
      SELECT u.login::text AS person, (a.start_time AT TIME ZONE a.tz)::date AS day, a.name AS session, e.name::text AS exercise,
        s.n AS set_no, s.reps, round(s.kg::numeric, 1) AS kg, round((s.kg * 2.20462)::numeric, 1) AS lb, s.secs, s.warmup,
        CASE WHEN s.reps BETWEEN 1 AND 12 AND s.kg > 0 THEN round((s.kg * (1 + s.reps / 30.0))::numeric, 1) END AS est_1rm_kg,
        a.id AS activity_id
      FROM lift_sets s JOIN exercises e ON e.id = s.exercise_id JOIN activities a ON a.id = s.activity_id JOIN users u ON u.id = s.user_id
      WHERE s.done;
    GRANT SELECT ON v_lift_sets TO fit_readers;
    """,
    # 36: narrow read-only coach context, explicit-confirmation proposals and constrained plan overrides.
    """
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fit_coach') THEN CREATE ROLE fit_coach NOLOGIN; END IF;
    END $$;
    GRANT fit_coach TO fit_app;
    GRANT USAGE ON SCHEMA public TO fit_coach;
    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['profile', 'activities', 'best_efforts', 'routes', 'food_entries', 'weights',
                               'dishes', 'day_goals', 'day_energy', 'training_plans', 'plan_marks', 'exercises', 'lift_sets'] LOOP
        EXECUTE format('GRANT SELECT ON %I TO fit_coach', t);
        EXECUTE format('CREATE POLICY coach_own_rows ON %I FOR SELECT TO fit_coach USING
          (user_id = nullif(current_setting(''kinetta.coach_user_id'', true), '''')::bigint)', t);
      END LOOP;
    END $$;
    CREATE TABLE coach_proposals (
      id uuid PRIMARY KEY,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind text NOT NULL CHECK (kind IN ('plan', 'food')),
      payload jsonb NOT NULL,
      baseline text NOT NULL,
      status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'applied', 'dismissed')),
      created timestamptz NOT NULL DEFAULT now(),
      expires timestamptz NOT NULL DEFAULT now() + interval '1 day');
    CREATE INDEX coach_proposals_user ON coach_proposals (user_id, created DESC);
    CREATE TABLE plan_adjustments (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan_id bigint NOT NULL REFERENCES training_plans(id) ON DELETE CASCADE,
      day date NOT NULL,
      workout jsonb NOT NULL,
      created timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (plan_id, day));
    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['coach_proposals', 'plan_adjustments'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY own_rows ON %I FOR SELECT TO fit_readers USING (user_id = fit_me())', t);
        EXECUTE format('CREATE POLICY all_rows ON %I FOR SELECT TO fit_all_readers USING (true)', t);
        EXECUTE format('GRANT SELECT ON %I TO fit_readers', t);
      END LOOP;
    END $$;
    GRANT SELECT ON plan_adjustments TO fit_coach;
    CREATE POLICY coach_own_rows ON plan_adjustments FOR SELECT TO fit_coach USING
      (user_id = nullif(current_setting('kinetta.coach_user_id', true), '')::bigint);
    """,
    # 37: retain Health provenance when richer details enrich an existing import.
    """
    ALTER TABLE activities ADD COLUMN healthkit_id text;
    ALTER TABLE activities ADD COLUMN health_details jsonb;
    UPDATE activities SET healthkit_id = source_id WHERE source = 'healthkit'
      OR (source = 'lift' AND source_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
    CREATE UNIQUE INDEX activities_healthkit_identity ON activities (user_id, healthkit_id) WHERE healthkit_id IS NOT NULL;
    """,
    # 38: a short, public profile bio; existing profile RLS remains in force.
    """
    ALTER TABLE profile ADD COLUMN bio text NOT NULL DEFAULT '' CHECK (char_length(bio) <= 280);
    """,
    # 39: product access is independent of AI consent; only trusted server code writes it.
    """
    CREATE TABLE ai_entitlements (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      feature text NOT NULL CHECK (feature IN ('food', 'coach')),
      enabled boolean NOT NULL DEFAULT true,
      expires_at timestamptz,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, feature));
    ALTER TABLE ai_entitlements ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON ai_entitlements FOR SELECT TO fit_readers USING (user_id = fit_me());
    CREATE POLICY all_rows ON ai_entitlements FOR SELECT TO fit_all_readers USING (true);
    GRANT SELECT ON ai_entitlements TO fit_readers;
    """,
    # 40: native iPhone push devices; logout/expired-session cleanup revokes delivery with the session.
    """
    CREATE TABLE native_push_devices (
      token text NOT NULL CHECK (token ~ '^[0-9a-f]{64,200}$'),
      environment text NOT NULL CHECK (environment IN ('production', 'sandbox')),
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      session_hash text NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
      created timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (token, environment));
    CREATE INDEX native_push_user ON native_push_devices (user_id);
    ALTER TABLE native_push_devices ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON native_push_devices FOR SELECT TO fit_readers USING (user_id = fit_me());
    CREATE POLICY all_rows ON native_push_devices FOR SELECT TO fit_all_readers USING (true);
    GRANT SELECT ON native_push_devices TO fit_readers;
    """,

    # 41: isolated administrator credentials/sessions, audit and beta response outbox. No reader grants.
    """
    ALTER TABLE beta_requests DROP CONSTRAINT beta_requests_status_check;
    ALTER TABLE beta_requests ADD CONSTRAINT beta_requests_status_check CHECK (status IN ('new','invited','dismissed','waitlisted','declined'));
    CREATE TABLE admin_attempts (key text NOT NULL,created timestamptz NOT NULL DEFAULT now());
    CREATE INDEX admin_attempt_key ON admin_attempts(key,created);
    CREATE TABLE admin_mfa (user_id bigint PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, secret text NOT NULL, last_counter bigint NOT NULL DEFAULT -1);
    CREATE TABLE admin_challenges (token_hash text PRIMARY KEY,user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,seed text,expires timestamptz NOT NULL);
    CREATE TABLE admin_sessions (token_hash text PRIMARY KEY,user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires timestamptz NOT NULL);
    CREATE TABLE admin_recovery (user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,code_hash text PRIMARY KEY);
    CREATE TABLE admin_audit (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,actor_id bigint REFERENCES users(id) ON DELETE SET NULL,action text NOT NULL,target text,created timestamptz NOT NULL DEFAULT now());
    CREATE TABLE beta_responses (id uuid PRIMARY KEY,request_id bigint NOT NULL REFERENCES beta_requests(id) ON DELETE CASCADE,actor_id bigint REFERENCES users(id) ON DELETE SET NULL,kind text NOT NULL,fingerprint text NOT NULL,recipient text NOT NULL,subject text NOT NULL,body text NOT NULL,invite_id bigint REFERENCES invites(id) ON DELETE SET NULL,state text NOT NULL DEFAULT 'queued',provider_id text UNIQUE,created timestamptz NOT NULL DEFAULT now(),first_attempt timestamptz,attempted timestamptz,error text);
    CREATE TABLE admin_mail_events (id text PRIMARY KEY,provider_id text NOT NULL,state text,created timestamptz NOT NULL DEFAULT now());
    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['admin_attempts','admin_mfa','admin_challenges','admin_sessions','admin_recovery','admin_audit','beta_responses','admin_mail_events'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('REVOKE ALL ON %I FROM PUBLIC, fit_readers, fit_all_readers',t);
      END LOOP;
    END $$;
    CREATE INDEX admin_session_expiry ON admin_sessions(expires);
    CREATE INDEX beta_responses_request ON beta_responses(request_id,created DESC);
    """,

    # 42: corrections are separate from the imported recording and latest original summary.
    """ALTER TABLE activities ADD COLUMN summary_overrides jsonb NOT NULL DEFAULT '{}';
       ALTER TABLE activities ADD COLUMN summary_original jsonb NOT NULL DEFAULT '{}';""",

    # 43: optional Apple Health resting energy; food targets and workout calories stay independent.
    """
    ALTER TABLE profile ADD COLUMN resting_source text NOT NULL DEFAULT 'formula'
      CHECK (resting_source IN ('formula', 'apple_health'));
    CREATE TABLE health_resting (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tz text NOT NULL, day date NOT NULL,
      resting_kcal double precision NOT NULL CHECK (resting_kcal > 0 AND resting_kcal <= 10000),
      observed_at timestamptz NOT NULL, synced_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, tz, day));
    ALTER TABLE health_resting ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON health_resting FOR SELECT TO fit_readers USING (user_id = fit_me());
    CREATE POLICY all_rows ON health_resting FOR SELECT TO fit_all_readers USING (true);
    GRANT SELECT ON health_resting TO fit_readers;
    """,

    # 44: optional goal-first setup; existing targets, body settings and Health choices stay unchanged.
    """ALTER TABLE profile ADD COLUMN nutrition_goal text
         CHECK (nutrition_goal IN ('lose_weight','maintain','build_muscle','eat_healthier','fuel_training'));
       ALTER TABLE profile ADD COLUMN goal_pace_percent double precision
         CHECK (goal_pace_percent >= 0 AND goal_pace_percent <= 1);""",
    # 45: private food conversation text and owner-bound links; images are not retained.
    """
    ALTER TABLE profile ADD COLUMN food_chat_auto_log boolean NOT NULL DEFAULT true;
    ALTER TABLE profile ADD COLUMN food_chat_tone text NOT NULL DEFAULT 'supportive'
      CHECK (food_chat_tone IN ('supportive','numbers'));
    CREATE TABLE food_chat_messages (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id uuid NOT NULL,
      kind text NOT NULL CHECK (kind IN ('user','reply')),
      body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
      captured_at timestamptz NOT NULL,
      created timestamptz NOT NULL DEFAULT now(),
      local_day date NOT NULL,
      state text NOT NULL CHECK (state IN ('pending','answered','cancelled')),
      reply_to bigint,
      result jsonb,
      CHECK ((kind = 'reply') = (reply_to IS NOT NULL)),
      UNIQUE (user_id,client_id), UNIQUE (user_id,id), UNIQUE (user_id,reply_to),
      FOREIGN KEY (user_id,reply_to) REFERENCES food_chat_messages(user_id,id) ON DELETE CASCADE);
    CREATE INDEX food_chat_history ON food_chat_messages(user_id,coalesce(reply_to,id),id);
    CREATE UNIQUE INDEX food_entries_user_identity ON food_entries(user_id,id);
    CREATE TABLE food_chat_entries (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message_id bigint NOT NULL,
      entry_id bigint NOT NULL,
      PRIMARY KEY (message_id,entry_id),
      FOREIGN KEY (user_id,message_id) REFERENCES food_chat_messages(user_id,id) ON DELETE CASCADE,
      FOREIGN KEY (user_id,entry_id) REFERENCES food_entries(user_id,id) ON DELETE CASCADE);
    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['food_chat_messages','food_chat_entries'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('CREATE POLICY own_rows ON %I FOR SELECT TO fit_readers USING (user_id = fit_me())',t);
        EXECUTE format('CREATE POLICY all_rows ON %I FOR SELECT TO fit_all_readers USING (true)',t);
        EXECUTE format('GRANT SELECT ON %I TO fit_readers',t);
      END LOOP;
    END $$;
    """,

    # 46: durable AI request caps, service food-estimator reservations and token-only audit.
    """
    CREATE TABLE ai_daily_usage (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day date NOT NULL, kind text NOT NULL, requests int NOT NULL CHECK (requests > 0),
      PRIMARY KEY(user_id,day,kind));
    CREATE TABLE ai_service_budget (
      day date PRIMARY KEY, charged_micros bigint NOT NULL DEFAULT 0 CHECK (charged_micros >= 0));
    CREATE TABLE ai_food_attempts (
      id uuid PRIMARY KEY, user_id bigint REFERENCES users(id) ON DELETE SET NULL,
      day date NOT NULL REFERENCES ai_service_budget(day), model text NOT NULL, kind text NOT NULL,
      created timestamptz NOT NULL DEFAULT now(), state text NOT NULL DEFAULT 'reserved'
        CHECK (state IN ('reserved','measured')),
      reserved_micros bigint NOT NULL CHECK (reserved_micros >= 0),
      charged_micros bigint NOT NULL CHECK (charged_micros >= 0),
      input_tokens bigint CHECK (input_tokens >= 0), output_tokens bigint CHECK (output_tokens >= 0),
      thinking_tokens bigint CHECK (thinking_tokens >= 0));
    CREATE INDEX ai_food_attempts_owner ON ai_food_attempts(user_id,created DESC);
    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['ai_daily_usage','ai_food_attempts'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('CREATE POLICY own_rows ON %I FOR SELECT TO fit_readers USING (user_id = fit_me())',t);
        EXECUTE format('CREATE POLICY all_rows ON %I FOR SELECT TO fit_all_readers USING (true)',t);
        EXECUTE format('GRANT SELECT ON %I TO fit_readers',t);
      END LOOP;
    END $$;
    ALTER TABLE ai_service_budget ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON ai_service_budget FROM PUBLIC,fit_readers,fit_all_readers;
    """,

    # 47: all-provider attempt leases; failures retain cost but release concurrency.
    """ALTER TABLE ai_food_attempts DROP CONSTRAINT ai_food_attempts_state_check;
       ALTER TABLE ai_food_attempts ADD CONSTRAINT ai_food_attempts_state_check
         CHECK (state IN ('reserved','measured','failed'));
       ALTER TABLE ai_food_attempts ADD COLUMN lease_until timestamptz;
       ALTER TABLE ai_food_attempts ADD COLUMN finished_at timestamptz;
       ALTER TABLE ai_food_attempts ADD COLUMN request_id uuid;
       ALTER TABLE ai_service_budget ADD COLUMN warned_at timestamptz;
       CREATE INDEX ai_attempts_request ON ai_food_attempts(user_id,request_id);
       CREATE INDEX ai_attempts_inflight ON ai_food_attempts(lease_until) WHERE state='reserved';
       CREATE INDEX ai_attempts_day ON ai_food_attempts(day);
       CREATE INDEX ai_attempts_owner_day ON ai_food_attempts(user_id,day);""",

    # 48: learn-once private foods and short-lived thread processing leases; no images.
    """ALTER TABLE custom_foods ADD COLUMN origin text NOT NULL DEFAULT 'manual'
          CHECK (origin IN ('manual','ai','catalog','label'));
       ALTER TABLE custom_foods ADD COLUMN origin_notes text;
       ALTER TABLE custom_foods ADD COLUMN origin_model text;
       ALTER TABLE custom_foods ADD COLUMN origin_edited boolean NOT NULL DEFAULT false;
       ALTER TABLE custom_foods ADD COLUMN origin_ref jsonb;
       CREATE TABLE food_chat_aliases (
         user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
         key text NOT NULL,
         templates jsonb NOT NULL, created timestamptz NOT NULL DEFAULT now(),
         PRIMARY KEY(user_id,key));
       CREATE TABLE food_chat_cancellations (
         user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
         client_id uuid NOT NULL, created timestamptz NOT NULL DEFAULT now(),
         PRIMARY KEY(user_id,client_id));
       CREATE TABLE food_chat_jobs (
         user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
         message_id bigint NOT NULL, lease uuid NOT NULL, expires timestamptz NOT NULL,
         state text NOT NULL CHECK (state IN ('running','done','failed','cancelled')),
         input_hash text, created timestamptz NOT NULL DEFAULT now(),
         PRIMARY KEY(user_id,message_id),
         FOREIGN KEY(user_id,message_id) REFERENCES food_chat_messages(user_id,id) ON DELETE CASCADE);
       DO $$ DECLARE t text; BEGIN
         FOREACH t IN ARRAY ARRAY['food_chat_aliases','food_chat_jobs','food_chat_cancellations'] LOOP
           EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
           EXECUTE format('CREATE POLICY own_rows ON %I FOR SELECT TO fit_readers USING (user_id = fit_me())',t);
           EXECUTE format('CREATE POLICY all_rows ON %I FOR SELECT TO fit_all_readers USING (true)',t);
           EXECUTE format('GRANT SELECT ON %I TO fit_readers',t);
         END LOOP;
       END $$;
       UPDATE ai_food_attempts SET request_id=NULL WHERE user_id IS NULL;
       CREATE FUNCTION clear_ai_request_reference() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN
         UPDATE ai_food_attempts SET request_id=NULL WHERE user_id=OLD.id;
         RETURN OLD;
       END $$;
       CREATE TRIGGER clear_ai_request_reference BEFORE DELETE ON users
         FOR EACH ROW EXECUTE FUNCTION clear_ai_request_reference();""",

    # 49: optional food-chat end-of-day note; off until explicitly selected.
    """ALTER TABLE profile ADD COLUMN food_chat_daily_note text NOT NULL DEFAULT 'off'
         CHECK (food_chat_daily_note IN ('off','code','ai'));""",

    # 50: private weekly target suggestions and explicit decisions; no automatic target changes.
    """CREATE TABLE nutrition_checkins (
         id uuid PRIMARY KEY,user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
         week date NOT NULL,state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','accepted','deferred')),
         data jsonb NOT NULL,baseline text NOT NULL,created timestamptz NOT NULL DEFAULT now(),
         updated timestamptz NOT NULL DEFAULT now(),acted_at timestamptz,UNIQUE(user_id,week));
       ALTER TABLE nutrition_checkins ENABLE ROW LEVEL SECURITY;
       CREATE POLICY own_rows ON nutrition_checkins FOR SELECT TO fit_readers USING(user_id=fit_me());
       CREATE POLICY all_rows ON nutrition_checkins FOR SELECT TO fit_all_readers USING(true);
       GRANT SELECT ON nutrition_checkins TO fit_readers;""",

    # 51: explicit recipe-link reads; parsed data only, private replay/cancellation identities.
    """CREATE TABLE recipe_link_drafts (
         user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,id uuid NOT NULL,
         url text NOT NULL,state text NOT NULL DEFAULT 'pending'
           CHECK(state IN ('pending','ready','failed','cancelled','saved')),
         data jsonb NOT NULL DEFAULT '{}'::jsonb,error_code text,error_message text,
         created timestamptz NOT NULL DEFAULT now(),expires timestamptz NOT NULL DEFAULT now()+interval '24 hours',
         saved_dish_id bigint REFERENCES dishes(id) ON DELETE SET NULL,PRIMARY KEY(user_id,id));
       CREATE INDEX recipe_link_owner_day ON recipe_link_drafts(user_id,created DESC);
       ALTER TABLE recipe_link_drafts ENABLE ROW LEVEL SECURITY;
       CREATE POLICY own_rows ON recipe_link_drafts FOR SELECT TO fit_readers USING(user_id=fit_me());
       CREATE POLICY all_rows ON recipe_link_drafts FOR SELECT TO fit_all_readers USING(true);
       GRANT SELECT ON recipe_link_drafts TO fit_readers;""",

    # 52: imported-recipe source and nullable known fiber; old recipes retain whole-meal servings.
    """ALTER TABLE dishes ADD COLUMN known_fiber_g real,
         ADD COLUMN recipe_source jsonb NOT NULL DEFAULT '{}'::jsonb;""",

    # 53: provided extra nutrients and opt-in limits; old rows remain unknown, not zero.
    """ALTER TABLE food_entries ADD COLUMN sodium_mg real CHECK(sodium_mg BETWEEN 0 AND 1000000),
         ADD COLUMN sugar_g real CHECK(sugar_g BETWEEN 0 AND 2000),ADD COLUMN saturated_fat_g real CHECK(saturated_fat_g BETWEEN 0 AND 2000);
       ALTER TABLE custom_foods ADD COLUMN sodium_mg real CHECK(sodium_mg BETWEEN 0 AND 1000000),
         ADD COLUMN sugar_g real CHECK(sugar_g BETWEEN 0 AND 2000),ADD COLUMN saturated_fat_g real CHECK(saturated_fat_g BETWEEN 0 AND 2000);
       ALTER TABLE dishes ADD COLUMN known_sodium_mg real CHECK(known_sodium_mg BETWEEN 0 AND 10000000),
         ADD COLUMN known_sugar_g real CHECK(known_sugar_g BETWEEN 0 AND 5000),ADD COLUMN known_saturated_fat_g real CHECK(known_saturated_fat_g BETWEEN 0 AND 5000);
       ALTER TABLE profile ADD COLUMN sodium_target_mg real CHECK(sodium_target_mg BETWEEN 0 AND 100000),
         ADD COLUMN sugar_target_g real CHECK(sugar_target_g BETWEEN 0 AND 2000),ADD COLUMN saturated_fat_target_g real CHECK(saturated_fat_target_g BETWEEN 0 AND 1000);""",

    # 54: explicit Health weight read, private UUID candidates and manual-deletion fences.
    """    ALTER TABLE profile ADD COLUMN health_weight_read boolean NOT NULL DEFAULT false,
      ADD COLUMN health_weight_epoch uuid NOT NULL DEFAULT gen_random_uuid(),
      ADD COLUMN health_weight_last_synced timestamptz,
      ADD COLUMN health_weight_ai_ok boolean NOT NULL DEFAULT false,
      ADD COLUMN weight_health_derived boolean NOT NULL DEFAULT false;
    CREATE TABLE health_weight_samples (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sample_id uuid NOT NULL, sampled_at timestamptz, kg real CHECK(kg BETWEEN 20 AND 400),
      source_name text, source_bundle text, deleted boolean NOT NULL DEFAULT false,
      observed_at timestamptz NOT NULL, PRIMARY KEY(user_id,sample_id),
      CHECK(deleted OR (sampled_at IS NOT NULL AND kg IS NOT NULL)));
    CREATE INDEX health_weight_sample_dates ON health_weight_samples(user_id,sampled_at DESC);
    CREATE TABLE health_weight_exclusions (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day date NOT NULL, before_time timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(user_id,day));
    ALTER TABLE weights ADD COLUMN health_sample_id uuid,
      ADD COLUMN source_name text,
      ADD CONSTRAINT weight_health_sample_owner FOREIGN KEY(user_id,health_sample_id)
        REFERENCES health_weight_samples(user_id,sample_id) ON DELETE CASCADE;
    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['health_weight_samples','health_weight_exclusions'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('CREATE POLICY own_rows ON %I FOR SELECT TO fit_readers USING (user_id = fit_me())',t);
        EXECUTE format('CREATE POLICY all_rows ON %I FOR SELECT TO fit_all_readers USING (true)',t);
        EXECUTE format('GRANT SELECT ON %I TO fit_readers',t);
      END LOOP;
    END $$;
    UPDATE profile p SET weight_health_derived=true WHERE EXISTS (
      SELECT 1 FROM weights w WHERE w.user_id=p.user_id AND w.source='healthkit'
      AND w.day=(SELECT max(day) FROM weights WHERE user_id=p.user_id));
""",

    # 55: an explicitly removed Health sample stays excluded across calendar changes.
    """ALTER TABLE health_weight_samples ADD COLUMN excluded boolean NOT NULL DEFAULT false;""",
    # 56: optional Health nutrition output journal, including edits and deletion tombstones.
    """    ALTER TABLE profile ADD COLUMN health_nutrition_write boolean NOT NULL DEFAULT false,
      ADD COLUMN health_nutrition_epoch uuid NOT NULL DEFAULT gen_random_uuid();
    CREATE SEQUENCE health_nutrition_revision;
    CREATE TABLE health_nutrition_days (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day date NOT NULL, revision bigint NOT NULL DEFAULT nextval('health_nutrition_revision'),
      changed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(user_id,day));
    CREATE INDEX health_nutrition_pending ON health_nutrition_days(user_id,revision);
    ALTER TABLE health_nutrition_days ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON health_nutrition_days FOR SELECT TO fit_readers USING(user_id=fit_me());
    CREATE POLICY all_rows ON health_nutrition_days FOR SELECT TO fit_all_readers USING(true);
    GRANT SELECT ON health_nutrition_days TO fit_readers;
    CREATE FUNCTION health_nutrition_touch(who bigint,which date) RETURNS void LANGUAGE plpgsql AS $$
    BEGIN
      PERFORM pg_advisory_xact_lock(155::integer,who::integer);
      IF EXISTS(SELECT 1 FROM profile WHERE user_id=who AND health_nutrition_write) THEN
        INSERT INTO health_nutrition_days(user_id,day) VALUES(who,which)
        ON CONFLICT(user_id,day) DO UPDATE SET revision=nextval('health_nutrition_revision'),changed_at=now();
      END IF;
    END $$;
    CREATE FUNCTION health_nutrition_changed() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP <> 'INSERT' THEN PERFORM health_nutrition_touch(OLD.user_id,OLD.day); END IF;
      IF TG_OP <> 'DELETE' AND (TG_OP='INSERT' OR (NEW.user_id,NEW.day) IS DISTINCT FROM (OLD.user_id,OLD.day)) THEN
        PERFORM health_nutrition_touch(NEW.user_id,NEW.day);
      END IF;
      RETURN NULL;
    END $$;
    CREATE TRIGGER health_nutrition_change AFTER INSERT OR UPDATE OR DELETE ON food_entries
      FOR EACH ROW EXECUTE FUNCTION health_nutrition_changed();
""",

    # 57: explicit nutrition history scope and stable opaque Health account identity.
    """ALTER TABLE profile ADD COLUMN health_nutrition_since date,
      ADD COLUMN health_nutrition_older boolean NOT NULL DEFAULT false,
      ADD COLUMN health_account_id uuid NOT NULL DEFAULT gen_random_uuid();
    UPDATE profile SET health_nutrition_since=(now() AT TIME ZONE coalesce(tz,'America/New_York'))::date WHERE health_nutrition_write;
    CREATE OR REPLACE FUNCTION health_nutrition_touch(who bigint,which date) RETURNS void LANGUAGE plpgsql AS $$
    BEGIN
      -- Keep commit ordering across concurrent enablement and direct SQL writes.
      PERFORM pg_advisory_xact_lock(155::integer,who::integer);
      IF EXISTS(SELECT 1 FROM profile WHERE user_id=who AND health_nutrition_write
        AND (health_nutrition_older OR which>=health_nutrition_since)) THEN
        INSERT INTO health_nutrition_days(user_id,day) VALUES(who,which)
        ON CONFLICT(user_id,day) DO UPDATE SET revision=nextval('health_nutrition_revision'),changed_at=now();
      END IF;
    END $$;""",
    # 58: optional private logging reminders; each local meal/day attempted at most once.
    """ALTER TABLE profile ADD COLUMN food_reminders boolean NOT NULL DEFAULT false;
    CREATE TABLE meal_reminder_attempts (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day date NOT NULL,meal text NOT NULL CHECK(meal IN ('breakfast','lunch','dinner')),
      attempted_at timestamptz NOT NULL DEFAULT now(),delivered integer NOT NULL DEFAULT 0,
      PRIMARY KEY(user_id,day,meal));
    ALTER TABLE meal_reminder_attempts ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON meal_reminder_attempts FOR SELECT TO fit_readers USING(user_id=fit_me());
    CREATE POLICY all_rows ON meal_reminder_attempts FOR SELECT TO fit_all_readers USING(true);
    GRANT SELECT ON meal_reminder_attempts TO fit_readers;""",

    # 59: optional training-day target override; NULL follows the owner-approved goal/plan default.
    """ALTER TABLE profile ADD COLUMN training_day_targets boolean;
    ALTER TABLE profile ADD COLUMN training_food_adult_confirmed boolean NOT NULL DEFAULT false;
    ALTER TABLE profile ADD COLUMN training_target_average real CHECK(training_target_average BETWEEN 0 AND 20000);
    ALTER TABLE profile ADD COLUMN training_target_kcal real CHECK(training_target_kcal BETWEEN 0 AND 10000);
    UPDATE profile p SET training_target_average=(x.data->>'avg_exercise')::real,training_target_kcal=p.kcal_target
    FROM (SELECT DISTINCT ON(user_id) user_id,data FROM nutrition_checkins WHERE state='accepted'
          ORDER BY user_id,acted_at DESC,id DESC) x
    WHERE p.user_id=x.user_id AND jsonb_typeof(x.data->'avg_exercise')='number'
      AND jsonb_typeof(x.data->'suggested_kcal')='number'
      AND (x.data->>'suggested_kcal')::real=p.kcal_target
      AND (x.data->>'avg_exercise')::real BETWEEN 0 AND 20000;""",

    # 60: private operator login events and daily account-presence counts.
    """CREATE TABLE admin_login_events (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id bigint REFERENCES users(id) ON DELETE CASCADE,
      channel text NOT NULL CHECK(channel IN ('web','app','admin')),
      outcome text NOT NULL CHECK(outcome IN ('success','failure','limited','challenge')),
      stage text NOT NULL CHECK(stage IN ('password','verification','session')),
      created timestamptz NOT NULL DEFAULT now());
    CREATE INDEX admin_login_events_time ON admin_login_events(created DESC,id DESC);
    CREATE INDEX admin_login_events_user ON admin_login_events(user_id,id DESC);
    ALTER TABLE admin_login_events ENABLE ROW LEVEL SECURITY;
    CREATE TABLE admin_account_days (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day date NOT NULL, PRIMARY KEY(user_id,day));
    CREATE INDEX admin_account_days_day ON admin_account_days(day,user_id);
    ALTER TABLE admin_account_days ENABLE ROW LEVEL SECURITY;
    CREATE TABLE admin_metrics_state (
      singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
      started_at timestamptz NOT NULL DEFAULT now());
    INSERT INTO admin_metrics_state(singleton) VALUES (true);
    ALTER TABLE admin_metrics_state ENABLE ROW LEVEL SECURITY;
    """,

    # 61: one typed reaction per person/activity; cancelled notices retain the retry throttle.
    """ALTER TABLE cheers ADD COLUMN kind text NOT NULL DEFAULT 'cheer' CHECK(kind IN ('cheer','strong','applause'));
    ALTER TABLE notifications ADD COLUMN reaction_kind text CHECK(reaction_kind IN ('cheer','strong','applause'));
    ALTER TABLE notifications ADD COLUMN cancelled boolean NOT NULL DEFAULT false;
    UPDATE notifications SET reaction_kind='cheer' WHERE kind='cheer';""",

    # 62: explicit recipe yield; legacy remembered share counts retain their original meaning.
    """
    ALTER TABLE dishes ADD COLUMN yield_servings double precision
      CHECK (yield_servings > 0 AND yield_servings <= 50);
    """,

    # 63: one private Kit conversation; generation fences cleared and in-flight turns.
    """CREATE TABLE kit_conversations (
      user_id bigint PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      generation uuid NOT NULL, created timestamptz NOT NULL DEFAULT now());
    CREATE TABLE kit_turns (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id uuid NOT NULL, generation uuid NOT NULL,
      question text NOT NULL CHECK(length(question) BETWEEN 1 AND 1500),
      context jsonb NOT NULL DEFAULT '{}',
      state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','running','answered','failed')),
      lease uuid, expires timestamptz, answer jsonb, error text,
      created timestamptz NOT NULL DEFAULT now(), UNIQUE(user_id,client_id));
    CREATE INDEX kit_turns_history ON kit_turns(user_id,id DESC);
    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['kit_conversations','kit_turns'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('CREATE POLICY own_rows ON %I FOR SELECT TO fit_readers USING(user_id=fit_me())',t);
        EXECUTE format('CREATE POLICY all_rows ON %I FOR SELECT TO fit_all_readers USING(true)',t);
        EXECUTE format('GRANT SELECT ON %I TO fit_readers',t);
      END LOOP;
      FOREACH t IN ARRAY ARRAY['goals','gear','health_resting','custom_foods','saved_meals'] LOOP
        EXECUTE format('GRANT SELECT ON %I TO fit_coach',t);
        EXECUTE format('CREATE POLICY coach_own_rows ON %I FOR SELECT TO fit_coach USING
          (user_id=nullif(current_setting(''kinetta.coach_user_id'',true),'''')::bigint)',t);
      END LOOP;
    END $$;
    UPDATE profile SET food_chat_daily_note='off';
    """,
    # 64: new-account sharing defaults; existing choices and activities remain untouched.
    # Kit visits are separate; only bounded, inspectable user statements carry across visits.
    """ALTER TABLE profile ALTER COLUMN share_default SET DEFAULT 'everyone';
    ALTER TABLE kit_conversations ADD COLUMN memory_enabled boolean NOT NULL DEFAULT true,
      ADD COLUMN memory_version bigint NOT NULL DEFAULT 0;
    CREATE TABLE kit_visits (
      id uuid PRIMARY KEY, user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created timestamptz NOT NULL DEFAULT now(), ended timestamptz);
    CREATE INDEX kit_visits_owner ON kit_visits(user_id,created);
    ALTER TABLE kit_turns ADD COLUMN visit_id uuid REFERENCES kit_visits(id) ON DELETE CASCADE;
    CREATE INDEX kit_turns_visit ON kit_turns(user_id,visit_id,id DESC);
    CREATE TABLE kit_memories (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      text text NOT NULL CHECK(length(text) BETWEEN 1 AND 400),
      health_included boolean NOT NULL DEFAULT false,
      created timestamptz NOT NULL DEFAULT now(), updated timestamptz NOT NULL DEFAULT now(),
      UNIQUE(user_id,text));
    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['kit_visits','kit_memories'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('CREATE POLICY own_rows ON %I FOR SELECT TO fit_readers USING(user_id=fit_me())',t);
        EXECUTE format('CREATE POLICY all_rows ON %I FOR SELECT TO fit_all_readers USING(true)',t);
        EXECUTE format('GRANT SELECT ON %I TO fit_readers',t);
      END LOOP;
    END $$;
    """,

    # 65 (2026-10-23): Garmin Connect directly, with a person's own Garmin Personal API key (api_connections.py).
    """ALTER TABLE connections DROP CONSTRAINT connections_kind_check;
    ALTER TABLE connections ADD CONSTRAINT connections_kind_check CHECK (kind IN ('apple', 'intervals', 'garmin'));
    """,

    # 66 (2026-10-23): Garmin Connect through Garmin's developer program (garmin_connect.py). One Kinetta account per Garmin
    # account; garmin_ai_ok: the person said yes to the AI coach reading their Garmin activities (off until then).
    """ALTER TABLE connections DROP CONSTRAINT connections_kind_check;
    ALTER TABLE connections ADD CONSTRAINT connections_kind_check CHECK (kind IN ('apple', 'intervals', 'garmin', 'garmin_connect'));
    CREATE UNIQUE INDEX connections_garmin_user ON connections ((settings->>'garmin_user_id')) WHERE kind = 'garmin_connect';
    ALTER TABLE profile ADD COLUMN garmin_ai_ok boolean NOT NULL DEFAULT false;
    """,
    # 67 (2026-10-24): an email address on each account, so people can reset a forgotten password (#232). The address is
    # used only after its owner opens the link sent to it. SQL readers keep their column grants (id, login, name, created),
    # so no one's email reaches them. One-time link tokens and sign-in attempt counts are server-only: RLS, no grants.
    """ALTER TABLE users ADD COLUMN email citext UNIQUE, ADD COLUMN email_verified_at timestamptz;
    CREATE TABLE account_tokens (token_hash text PRIMARY KEY, user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind text NOT NULL CHECK (kind IN ('verify_email', 'reset_password')), email citext,
      created timestamptz NOT NULL DEFAULT now(), expires timestamptz NOT NULL, used_at timestamptz);
    CREATE INDEX account_tokens_user ON account_tokens (user_id, kind);
    CREATE TABLE auth_attempts (key text NOT NULL, created timestamptz NOT NULL DEFAULT now());
    CREATE INDEX auth_attempts_key ON auth_attempts (key, created);
    ALTER TABLE account_tokens ENABLE ROW LEVEL SECURITY;
    ALTER TABLE auth_attempts ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON account_tokens, auth_attempts FROM PUBLIC, fit_readers, fit_all_readers;
    """,
    # 68 (2026-10-24): accounts made through open signup (#232 D) stay out of other people's sight until their email is
    # confirmed (api_social.unconfirmed). Invited and existing accounts are unaffected (false).
    """ALTER TABLE users ADD COLUMN needs_email_confirm boolean NOT NULL DEFAULT false;
    """,
    # 69 (2026-10-24): an administrator can suspend an account while looking into a report (#233). A suspended person
    # can't log in and is hidden from others like an unconfirmed signup; their data is kept until restored or removed.
    """ALTER TABLE users ADD COLUMN suspended_at timestamptz, ADD COLUMN suspended_reason text;
    """,
    # 70 (2026-10-24): one row per API call for the server owner (request_log.py): no contents, values or IP addresses,
    # kept 90 days. The owner's all-people SQL role (fit_all_readers) also reads sign-in history, active days and the admin
    # history, and two views over accounts and sessions that leave out password and token hashes. Members' own SQL logins
    # (fit_readers) still see none of these.
    """CREATE TABLE api_requests (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, created timestamptz NOT NULL DEFAULT now(),
      user_id bigint REFERENCES users(id) ON DELETE CASCADE, method text NOT NULL, route text NOT NULL, status smallint NOT NULL,
      duration_ms integer NOT NULL, channel text NOT NULL, request_id uuid NOT NULL);
    CREATE INDEX api_requests_user ON api_requests (user_id, created);
    CREATE INDEX api_requests_created ON api_requests (created);
    ALTER TABLE api_requests ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON api_requests FROM PUBLIC, fit_readers;
    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['api_requests', 'admin_login_events', 'admin_account_days', 'admin_audit'] LOOP
        EXECUTE format('GRANT SELECT ON %I TO fit_all_readers', t);
        EXECUTE format('CREATE POLICY all_rows ON %I FOR SELECT TO fit_all_readers USING (true)', t);
      END LOOP;
    END $$;
    CREATE VIEW owner_people AS SELECT id AS user_id, login::text AS login, name, email::text AS email, email_verified_at, is_admin,
      created, needs_email_confirm, suspended_at FROM users;
    CREATE VIEW owner_app_sessions AS SELECT user_id, created, last_seen, agent FROM sessions;
    REVOKE ALL ON owner_people, owner_app_sessions FROM PUBLIC;
    GRANT SELECT ON owner_people, owner_app_sessions TO fit_all_readers;
    """,
    # 71 (2026-10-24, #232 I): the devices each person has signed in from (a rough name like "iPhone app" or "Mac · Safari",
    # never an IP address), so a sign-in from a new one can send an email. On by default; off in Settings. The first device
    # an account is seen on (including everyone's next sign-in after this change) is only remembered, never emailed about.
    """ALTER TABLE profile ADD COLUMN signin_email boolean NOT NULL DEFAULT true;
    CREATE TABLE known_devices (user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE, device text NOT NULL,
      first_seen timestamptz NOT NULL DEFAULT now(), last_seen timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, device));
    ALTER TABLE known_devices ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON known_devices FOR SELECT TO fit_readers USING (user_id = fit_me());
    CREATE POLICY all_rows ON known_devices FOR SELECT TO fit_all_readers USING (true);
    GRANT SELECT ON known_devices TO fit_readers;
    """,
    # 72 (2026-10-24): operator evidence/receipts/request metadata and restricted temporary-password changes.
    # These are admin/auth tables, with no ordinary or all-person SQL reader grants. No private content in receipts.
    """ALTER TABLE users ADD COLUMN password_change_expires timestamptz;
    ALTER TABLE sessions ADD COLUMN app_version text CHECK(length(app_version)<=64);
    ALTER TABLE reports ADD COLUMN kind text NOT NULL DEFAULT 'person' CHECK(kind IN ('comment','activity','person'));
    UPDATE reports SET kind=CASE WHEN comment_id IS NOT NULL OR what LIKE 'Comment: %' THEN 'comment'
      WHEN activity_id IS NOT NULL OR what LIKE 'Activity: %' THEN 'activity' ELSE 'person' END;
    ALTER TABLE admin_audit ADD COLUMN outcome text NOT NULL DEFAULT 'success' CHECK(outcome IN ('success','rejected','uncertain'));
    CREATE TABLE admin_readiness(check_key text PRIMARY KEY,passed boolean NOT NULL,observed_at timestamptz NOT NULL,
      recorded_at timestamptz NOT NULL DEFAULT now(),actor_id bigint REFERENCES users(id) ON DELETE SET NULL);
    CREATE TABLE admin_action_receipts(request_key uuid PRIMARY KEY,actor_id bigint REFERENCES users(id) ON DELETE CASCADE,
      action text NOT NULL,target text NOT NULL,fingerprint text NOT NULL,result jsonb NOT NULL,created timestamptz NOT NULL DEFAULT now());
    CREATE INDEX admin_receipts_created ON admin_action_receipts(created);
    CREATE TABLE account_password_changes(token_hash text PRIMARY KEY,user_id bigint NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      expires timestamptz NOT NULL,created timestamptz NOT NULL DEFAULT now());
    CREATE TABLE admin_data_requests(id uuid PRIMARY KEY,user_id bigint REFERENCES users(id) ON DELETE SET NULL,
      kind text NOT NULL CHECK(kind IN ('export','deletion','correction','other')),
      status text NOT NULL DEFAULT 'received' CHECK(status IN ('received','verified','completed','declined')),
      received timestamptz NOT NULL DEFAULT now(),verified_at timestamptz,completed_at timestamptz,
      method text CHECK(method IN ('signed_in','confirmed_email','identity_checked')),
      actor_id bigint REFERENCES users(id) ON DELETE SET NULL,completed_by bigint REFERENCES users(id) ON DELETE SET NULL);
    CREATE INDEX admin_requests_state ON admin_data_requests(status,received);
    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['admin_readiness','admin_action_receipts','account_password_changes','admin_data_requests'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('REVOKE ALL ON %I FROM PUBLIC,fit_readers,fit_all_readers',t);
      END LOOP;
    END $$;
    """,

    # 73 (2026-10-25): an invite link of your own to text a friend (Ben: finding friends was too hard). Opening it while
    # signed in makes you friends at once; a new account signed up through it becomes friends once its email is confirmed.
    # One live link per person; making a new one retires the old. friend_link holds a signup's link until that confirmation.
    """CREATE TABLE friend_links (user_id bigint PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, code text NOT NULL UNIQUE,
      created timestamptz NOT NULL DEFAULT now(), expires timestamptz NOT NULL);
    ALTER TABLE friend_links ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON friend_links FOR SELECT TO fit_readers USING (user_id = fit_me());
    CREATE POLICY all_rows ON friend_links FOR SELECT TO fit_all_readers USING (true);
    GRANT SELECT ON friend_links TO fit_readers;
    ALTER TABLE profile ADD COLUMN friend_link text;
    """,

    # 74 (2026-10-26): planned routes (#276), named segments (#278), segment leaderboards (#285) and their integrity
    # tools (#286).
    #  - planned_routes: a route drawn on the map, imported or copied from an activity. Editable; each save is a new row in
    #    planned_route_versions so Track keeps the exact version it loaded. route_drafts: the editor's autosave.
    #  - segments: a named, directional course. Its definition (name, description, path, sport, distance...) is frozen at
    #    creation by the segments_frozen trigger, for every database login the app or a person uses (a superuser can
    #    switch triggers off; that is the documented limit). Only the operational state may change: Only me -> Everyone
    #    (one way), retirement, takedown (which wipes the definition and leaves a tombstone row whose ID is never reused).
    #  - segment_efforts: personal times found in the owner's own recordings, private to them. Public leaderboards are a
    #    read-time query over these (api_segments.py ELIGIBLE), so leaving, an activity going private, a block or a
    #    moderator's hold takes effect on the next page load with no cached copy to go stale.
    #  - segment_jobs: matching work (new GPS activities via a trigger, backfill for new segments). Admin-only.
    #  - segment_reports and segment_appeals: reports go to admins only; an appeal is the effort owner's own row.
    """
    CREATE TABLE planned_routes (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id uuid NOT NULL,
      name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
      description text CHECK (description IS NULL OR length(description) <= 2000),
      sport text NOT NULL CHECK (sport IN ('run', 'walk', 'hike', 'ride')),
      source text NOT NULL DEFAULT 'drawn' CHECK (source IN ('drawn', 'gpx', 'activity', 'copy')),
      version int NOT NULL DEFAULT 1,
      created timestamptz NOT NULL DEFAULT now(), updated timestamptz NOT NULL DEFAULT now(),
      UNIQUE (user_id, client_id));
    CREATE INDEX planned_routes_user ON planned_routes (user_id, updated DESC);
    CREATE TABLE planned_route_versions (
      route_id bigint NOT NULL REFERENCES planned_routes(id) ON DELETE CASCADE,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      version int NOT NULL,
      waypoints jsonb NOT NULL, legs jsonb NOT NULL,
      geom geometry(LineString, 4326) NOT NULL,
      distance_m real NOT NULL, ascent_m real, descent_m real, elevation jsonb, warnings jsonb NOT NULL DEFAULT '[]',
      created timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (route_id, version));
    CREATE TABLE route_drafts (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      draft_key text NOT NULL CHECK (draft_key ~ '^[a-z0-9:-]{1,80}$'),
      data jsonb NOT NULL, updated timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, draft_key));

    CREATE TABLE segments (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      creator_id bigint REFERENCES users(id) ON DELETE SET NULL,
      client_id uuid NOT NULL,
      name text CHECK (name IS NULL OR length(name) BETWEEN 1 AND 120),
      description text CHECK (description IS NULL OR length(description) <= 500),
      sport text NOT NULL CHECK (sport IN ('run', 'walk', 'hike', 'ride')),
      geom geometry(LineString, 4326),
      distance_m real NOT NULL, ascent_m real, elevation_source text,
      source text NOT NULL CHECK (source IN ('map', 'route', 'activity')),
      fingerprint text NOT NULL,
      matcher int NOT NULL DEFAULT 1,
      created timestamptz NOT NULL DEFAULT now(),
      audience text NOT NULL CHECK (audience IN ('me', 'everyone')),
      published timestamptz,
      status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired', 'removed')),
      status_reason text, status_changed timestamptz, replaced_by bigint REFERENCES segments(id) ON DELETE SET NULL,
      UNIQUE (creator_id, client_id));
    CREATE INDEX segments_geom ON segments USING gist (geom);
    CREATE INDEX segments_fingerprint ON segments (fingerprint);

    CREATE FUNCTION segments_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN
        IF OLD.audience = 'everyone' AND OLD.status <> 'removed' THEN
          RAISE EXCEPTION 'Segment % is public: it is retired or taken down, never deleted', OLD.id USING ERRCODE = 'check_violation';
        END IF;
        RETURN OLD;
      END IF;
      IF OLD.status = 'removed' THEN
        RAISE EXCEPTION 'Segment % was taken down', OLD.id USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.id IS DISTINCT FROM OLD.id OR NEW.client_id IS DISTINCT FROM OLD.client_id OR NEW.sport IS DISTINCT FROM OLD.sport
         OR NEW.distance_m IS DISTINCT FROM OLD.distance_m OR NEW.ascent_m IS DISTINCT FROM OLD.ascent_m
         OR NEW.elevation_source IS DISTINCT FROM OLD.elevation_source OR NEW.source IS DISTINCT FROM OLD.source
         OR NEW.fingerprint IS DISTINCT FROM OLD.fingerprint OR NEW.matcher IS DISTINCT FROM OLD.matcher
         OR NEW.created IS DISTINCT FROM OLD.created OR (NEW.published IS DISTINCT FROM OLD.published AND OLD.published IS NOT NULL) THEN
        RAISE EXCEPTION 'Segment % is fixed: its definition can''t be changed', OLD.id USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.status = 'removed' THEN     -- a takedown removes the name, description, path and creator, nothing else
        IF NEW.name IS NOT NULL OR NEW.description IS NOT NULL OR NEW.geom IS NOT NULL OR NEW.creator_id IS NOT NULL THEN
          RAISE EXCEPTION 'A takedown removes the name, description, path and creator together' USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END IF;
      IF NEW.name IS DISTINCT FROM OLD.name OR NEW.description IS DISTINCT FROM OLD.description
         OR ST_AsBinary(NEW.geom) IS DISTINCT FROM ST_AsBinary(OLD.geom) THEN
        RAISE EXCEPTION 'Segment % is fixed: its definition can''t be changed', OLD.id USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.creator_id IS DISTINCT FROM OLD.creator_id AND NEW.creator_id IS NOT NULL THEN
        RAISE EXCEPTION 'A segment''s creator can''t be changed' USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.audience <> OLD.audience AND NOT (OLD.audience = 'me' AND NEW.audience = 'everyone') THEN
        RAISE EXCEPTION 'A published segment stays published; it can only be retired or taken down' USING ERRCODE = 'check_violation';
      END IF;
      IF OLD.status = 'retired' AND NEW.status <> 'retired' THEN
        RAISE EXCEPTION 'A retired segment is never reopened' USING ERRCODE = 'check_violation';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER segments_frozen BEFORE UPDATE OR DELETE ON segments FOR EACH ROW EXECUTE FUNCTION segments_frozen();

    CREATE TABLE segment_drafts (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      data jsonb NOT NULL, updated timestamptz NOT NULL DEFAULT now());
    CREATE TABLE segment_bookmarks (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      segment_id bigint NOT NULL REFERENCES segments(id) ON DELETE CASCADE,
      created timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, segment_id));
    CREATE TABLE segment_efforts (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      segment_id bigint NOT NULL REFERENCES segments(id) ON DELETE CASCADE,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      activity_id bigint NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      start_i int NOT NULL, end_i int NOT NULL,
      started timestamptz NOT NULL, elapsed_raw real NOT NULL CHECK (elapsed_raw > 0), elapsed_s int NOT NULL CHECK (elapsed_s > 0),
      on_line boolean NOT NULL DEFAULT false, start_m real, end_m real, line_m real,
      matcher int NOT NULL,
      state text NOT NULL CHECK (state IN ('ok', 'held', 'excluded')), reason text,
      moderation text CHECK (moderation IN ('held', 'excluded')), moderation_reason text,
      rev int NOT NULL DEFAULT 1, created timestamptz NOT NULL DEFAULT now(),
      UNIQUE (segment_id, activity_id, start_i));
    CREATE INDEX segment_efforts_board ON segment_efforts (segment_id, elapsed_s);
    CREATE INDEX segment_efforts_user ON segment_efforts (user_id, segment_id);
    CREATE INDEX segment_efforts_activity ON segment_efforts (activity_id);
    CREATE TABLE segment_scans (
      segment_id bigint NOT NULL REFERENCES segments(id) ON DELETE CASCADE,
      activity_id bigint NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      matcher int NOT NULL, outcome text NOT NULL CHECK (outcome IN ('match', 'none', 'ineligible')), reason text,
      scanned timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (segment_id, activity_id));
    CREATE INDEX segment_scans_user ON segment_scans (user_id, segment_id);
    CREATE TABLE segment_jobs (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      kind text NOT NULL CHECK (kind IN ('activity', 'segment')), ref bigint NOT NULL,
      cursor bigint NOT NULL DEFAULT 0, attempts int NOT NULL DEFAULT 0, last_error text,
      created timestamptz NOT NULL DEFAULT now(), UNIQUE (kind, ref));
    CREATE FUNCTION segment_activity_job() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.geom IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.geom IS DISTINCT FROM OLD.geom) THEN
        INSERT INTO segment_jobs (kind, ref) VALUES ('activity', NEW.id) ON CONFLICT (kind, ref) DO NOTHING;
      END IF;
      RETURN NULL;
    END $$;
    CREATE TRIGGER segment_activity_job AFTER INSERT OR UPDATE OF geom ON activities FOR EACH ROW EXECUTE FUNCTION segment_activity_job();

    ALTER TABLE profile ADD COLUMN segment_boards boolean NOT NULL DEFAULT false;
    ALTER TABLE activities ADD COLUMN leaderboard_excluded boolean NOT NULL DEFAULT false;

    CREATE TABLE segment_reports (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      reporter bigint REFERENCES users(id) ON DELETE SET NULL,
      segment_id bigint NOT NULL REFERENCES segments(id) ON DELETE CASCADE,
      person bigint REFERENCES users(id) ON DELETE CASCADE,
      reason text NOT NULL CHECK (reason IN ('gps', 'wrong_sport', 'duplicate', 'unsafe', 'abusive', 'privacy', 'creator_request')),
      note text CHECK (note IS NULL OR length(note) <= 500),
      status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'actioned')),
      decided_by bigint REFERENCES users(id) ON DELETE SET NULL, decided timestamptz, outcome text,
      created timestamptz NOT NULL DEFAULT now());
    CREATE UNIQUE INDEX segment_reports_once ON segment_reports (reporter, segment_id, coalesce(person, 0)) WHERE status = 'open';
    CREATE TABLE segment_appeals (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      effort_id bigint NOT NULL REFERENCES segment_efforts(id) ON DELETE CASCADE,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      note text NOT NULL CHECK (length(note) BETWEEN 1 AND 1000),
      status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'restored', 'upheld')),
      decided timestamptz, outcome text, created timestamptz NOT NULL DEFAULT now());
    CREATE UNIQUE INDEX segment_appeals_open ON segment_appeals (effort_id) WHERE status = 'open';
    CREATE TABLE feature_switches (name text PRIMARY KEY, enabled boolean NOT NULL,
      changed timestamptz NOT NULL DEFAULT now(), actor_id bigint REFERENCES users(id) ON DELETE SET NULL);
    -- Minimal moderation receipts, separate from immutable definitions and member workout data.
    CREATE TABLE segment_decisions (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      actor_id bigint REFERENCES users(id) ON DELETE SET NULL,
      target_kind text NOT NULL, target_id bigint NOT NULL, action text NOT NULL,
      reviewed_rev int, reason text NOT NULL CHECK (length(reason) BETWEEN 3 AND 300),
      created timestamptz NOT NULL DEFAULT now());

    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['planned_routes', 'planned_route_versions', 'route_drafts', 'segment_drafts', 'segment_bookmarks',
                               'segment_efforts', 'segment_scans', 'segment_appeals'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY own_rows ON %I FOR SELECT TO fit_readers USING (user_id = fit_me())', t);
        EXECUTE format('CREATE POLICY all_rows ON %I FOR SELECT TO fit_all_readers USING (true)', t);
        EXECUTE format('GRANT SELECT ON %I TO fit_readers', t);
      END LOOP;
      FOREACH t IN ARRAY ARRAY['segment_jobs', 'segment_reports', 'segment_decisions', 'feature_switches'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON %I FROM PUBLIC, fit_readers, fit_all_readers', t);
      END LOOP;
    END $$;
    -- segments: a person's SQL login sees their own and published definitions (never another person's private one)
    ALTER TABLE segments ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON segments FOR SELECT TO fit_readers USING (creator_id = fit_me() OR (audience = 'everyone' AND status <> 'removed'));
    CREATE POLICY all_rows ON segments FOR SELECT TO fit_all_readers USING (true);
    GRANT SELECT ON segments TO fit_readers;
    """,
    # 75. Deliberate route sharing. Published data is a reviewed, protected projection, never the private route row.
    """
    ALTER TABLE planned_routes ADD COLUMN share_audience text NOT NULL DEFAULT 'me' CHECK (share_audience IN ('me','friends','everyone'));
    ALTER TABLE planned_routes ADD COLUMN share_revision int NOT NULL DEFAULT 0;
    ALTER TABLE planned_routes ADD COLUMN share_disabled boolean NOT NULL DEFAULT false;
    ALTER TABLE planned_routes ADD COLUMN source_route_id bigint REFERENCES planned_routes(id) ON DELETE SET NULL;
    ALTER TABLE planned_routes ADD CONSTRAINT planned_routes_owner UNIQUE(id,user_id);
    CREATE TABLE route_publications (
      route_id bigint PRIMARY KEY,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      revision int NOT NULL, source_version int NOT NULL,
      data jsonb NOT NULL, geom geometry(LineString,4326) NOT NULL,
      hidden_start_m double precision NOT NULL, hidden_end_m double precision NOT NULL,
      created timestamptz NOT NULL DEFAULT now(),
      FOREIGN KEY(route_id,user_id) REFERENCES planned_routes(id,user_id) ON DELETE CASCADE);
    CREATE INDEX route_publications_map ON route_publications USING gist((geom::geography));
    CREATE TABLE route_share_previews (
      id uuid PRIMARY KEY, user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      route_id bigint NOT NULL,
      source_version int NOT NULL, route_updated timestamptz NOT NULL, share_revision int NOT NULL,
      policy_trim int NOT NULL, audience text NOT NULL CHECK (audience IN ('friends','everyone')),
      data jsonb NOT NULL, hidden_start_m double precision NOT NULL, hidden_end_m double precision NOT NULL,
      consumed_revision int, created timestamptz NOT NULL DEFAULT now(),
      expires timestamptz NOT NULL DEFAULT now()+interval '15 minutes',
      FOREIGN KEY(route_id,user_id) REFERENCES planned_routes(id,user_id) ON DELETE CASCADE);
    CREATE INDEX route_share_previews_owner ON route_share_previews(user_id,expires);
    CREATE TABLE route_copy_receipts (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE, client_id uuid NOT NULL,
      source_route_id bigint REFERENCES planned_routes(id) ON DELETE SET NULL,
      destination_id bigint,
      snapshot_key text NOT NULL, created timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(user_id,client_id),
      FOREIGN KEY(destination_id,user_id) REFERENCES planned_routes(id,user_id) ON DELETE SET NULL(destination_id));
    CREATE TABLE route_reports (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      reporter bigint REFERENCES users(id) ON DELETE SET NULL,
      route_id bigint NOT NULL REFERENCES planned_routes(id) ON DELETE CASCADE,
      reason text NOT NULL CHECK (reason IN ('unsafe','privacy','inaccurate','abusive')),
      note text CHECK (length(note)<=500), created timestamptz NOT NULL DEFAULT now(),
      status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','dismissed','removed')),
      decided_by bigint REFERENCES users(id) ON DELETE SET NULL, decided timestamptz, outcome text);
    CREATE UNIQUE INDEX route_reports_open ON route_reports(reporter,route_id) WHERE status='open';
    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['route_publications','route_share_previews','route_copy_receipts'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('CREATE POLICY own_rows ON %I FOR SELECT TO fit_readers USING (user_id=fit_me())',t);
        EXECUTE format('CREATE POLICY all_rows ON %I FOR SELECT TO fit_all_readers USING (true)',t);
        EXECUTE format('GRANT SELECT ON %I TO fit_readers',t);
      END LOOP;
    END $$;
    ALTER TABLE route_reports ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON route_reports FROM PUBLIC,fit_readers,fit_all_readers;
    """,
    # 76. Explicit assistance declarations and fenced, staged segment recalculation.
    """
    ALTER TABLE activities ADD COLUMN segment_assistance text CHECK (segment_assistance IN ('unassisted','assisted','virtual'));
    ALTER TABLE activities ADD COLUMN segment_assistance_rev int NOT NULL DEFAULT 0;
    ALTER TABLE activities ADD COLUMN segment_revision bigint NOT NULL DEFAULT 1;
    ALTER TABLE activities ADD CONSTRAINT activities_segment_owner UNIQUE(id,user_id);
    ALTER TABLE segment_efforts ADD COLUMN generation bigint NOT NULL DEFAULT 1;
    ALTER TABLE segment_efforts ADD COLUMN source_revision bigint NOT NULL DEFAULT 1;
    ALTER TABLE segment_scans ADD COLUMN generation bigint NOT NULL DEFAULT 1;
    ALTER TABLE segment_scans ADD COLUMN source_revision bigint NOT NULL DEFAULT 1;
    CREATE TABLE segment_match_state (
      segment_id bigint PRIMARY KEY REFERENCES segments(id) ON DELETE CASCADE,
      active bigint NOT NULL DEFAULT 1, active_matcher int NOT NULL DEFAULT 1,
      pending bigint, pending_matcher int, next_epoch bigint NOT NULL DEFAULT 2,
      processed bigint NOT NULL DEFAULT 0, cursor bigint NOT NULL DEFAULT 0, swept boolean NOT NULL DEFAULT false,
      started timestamptz, activated timestamptz,
      CHECK ((pending IS NULL) = (pending_matcher IS NULL)));
    INSERT INTO segment_match_state(segment_id,active_matcher) SELECT id,matcher FROM segments WHERE status <> 'removed';
    CREATE TABLE segment_stage_scans (
      segment_id bigint NOT NULL REFERENCES segments(id) ON DELETE CASCADE,
      epoch bigint NOT NULL, activity_id bigint NOT NULL,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      source_revision bigint NOT NULL, matcher int NOT NULL,
      result jsonb NOT NULL, outcome text NOT NULL, reason text,
      PRIMARY KEY(segment_id,epoch,activity_id),
      FOREIGN KEY(activity_id,user_id) REFERENCES activities(id,user_id) ON DELETE CASCADE);
    ALTER TABLE segment_stage_scans ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON segment_stage_scans FOR SELECT TO fit_readers USING(user_id=fit_me());
    CREATE POLICY all_rows ON segment_stage_scans FOR SELECT TO fit_all_readers USING(true);
    GRANT SELECT ON segment_stage_scans TO fit_readers;
    ALTER TABLE segment_match_state ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON segment_match_state FROM PUBLIC,fit_readers,fit_all_readers;
    ALTER TABLE segment_jobs DROP CONSTRAINT segment_jobs_kind_check;
    ALTER TABLE segment_jobs ADD CHECK(kind IN ('activity','segment','rebuild'));
    ALTER TABLE segment_jobs ADD COLUMN epoch bigint NOT NULL DEFAULT 0;
    ALTER TABLE segment_jobs DROP CONSTRAINT segment_jobs_kind_ref_key;
    ALTER TABLE segment_jobs ADD UNIQUE(kind,ref,epoch);
    CREATE OR REPLACE FUNCTION segment_activity_job() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP='INSERT' OR NEW.segment_revision IS DISTINCT FROM OLD.segment_revision THEN
        -- A source update must not wait on the old worker's locked job while holding the activity row.
        INSERT INTO segment_jobs(kind,ref,epoch) VALUES('activity',NEW.id,NEW.segment_revision) ON CONFLICT(kind,ref,epoch) DO NOTHING;
      END IF;
      RETURN NULL;
    END $$;
    DROP TRIGGER segment_activity_job ON activities;
    CREATE TRIGGER segment_activity_job AFTER INSERT OR UPDATE OF segment_revision ON activities FOR EACH ROW EXECUTE FUNCTION segment_activity_job();
    CREATE FUNCTION segment_source_changed() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF ST_AsEWKB(NEW.geom) IS DISTINCT FROM ST_AsEWKB(OLD.geom) OR NEW.sport IS DISTINCT FROM OLD.sport
         OR NEW.sport_label IS DISTINCT FROM OLD.sport_label OR NEW.start_time IS DISTINCT FROM OLD.start_time THEN
        NEW.segment_revision=OLD.segment_revision+1;
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER segment_source_changed BEFORE UPDATE ON activities FOR EACH ROW EXECUTE FUNCTION segment_source_changed();
    CREATE FUNCTION segment_stream_changed() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP IN ('INSERT','DELETE') THEN
        UPDATE activities SET segment_revision=segment_revision+1 WHERE id=CASE WHEN TG_OP='DELETE' THEN OLD.activity_id ELSE NEW.activity_id END;
      ELSIF NEW.t IS DISTINCT FROM OLD.t OR NEW.lat IS DISTINCT FROM OLD.lat OR NEW.lon IS DISTINCT FROM OLD.lon THEN
        UPDATE activities SET segment_revision=segment_revision+1 WHERE id=NEW.activity_id;
      END IF;
      IF TG_OP='UPDATE' AND NEW.activity_id IS DISTINCT FROM OLD.activity_id THEN
        UPDATE activities SET segment_revision=segment_revision+1 WHERE id=OLD.activity_id;
        UPDATE activities SET segment_revision=segment_revision+1 WHERE id=NEW.activity_id;
      END IF;
      RETURN NULL;
    END $$;
    CREATE TRIGGER segment_stream_changed AFTER INSERT OR UPDATE OR DELETE ON activity_streams FOR EACH ROW EXECUTE FUNCTION segment_stream_changed();
    """,
    # 77. Private plan identity used during a recording; it is never a source for activity totals or public ranks.
    """
    CREATE TABLE activity_route_plans (
      activity_id bigint PRIMARY KEY, user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      source_kind text NOT NULL CHECK(source_kind IN ('owned','shared')), route_id bigint NOT NULL,
      version int NOT NULL CHECK(version>0), snapshot_key text,
      name text NOT NULL CHECK(length(name) BETWEEN 1 AND 120), distance_m real NOT NULL CHECK(distance_m>0 AND distance_m<=500000),
      FOREIGN KEY(activity_id,user_id) REFERENCES activities(id,user_id) ON DELETE CASCADE);
    ALTER TABLE activity_route_plans ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON activity_route_plans FOR SELECT TO fit_readers USING(user_id=fit_me());
    CREATE POLICY all_rows ON activity_route_plans FOR SELECT TO fit_all_readers USING(true);
    GRANT SELECT ON activity_route_plans TO fit_readers;
    CREATE TABLE track_recording_receipts (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id text NOT NULL CHECK(length(client_id)=36), activity_id bigint,
      created timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(user_id,client_id),
      FOREIGN KEY(activity_id,user_id) REFERENCES activities(id,user_id) ON DELETE SET NULL(activity_id));
    ALTER TABLE track_recording_receipts ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON track_recording_receipts FOR SELECT TO fit_readers USING(user_id=fit_me());
    CREATE POLICY all_rows ON track_recording_receipts FOR SELECT TO fit_all_readers USING(true);
    GRANT SELECT ON track_recording_receipts TO fit_readers;
    """,
    # 78: private finite interval presets and retry receipts. Deleted IDs remain tombstones so a delayed save cannot recreate them.
    """CREATE TABLE interval_presets(id uuid PRIMARY KEY,user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      definition jsonb,version integer NOT NULL DEFAULT 1 CHECK(version>0),updated timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz,UNIQUE(id,user_id),CHECK((definition IS NOT NULL)=(deleted_at IS NULL)));
    CREATE INDEX interval_presets_owner ON interval_presets(user_id,updated DESC);
    CREATE TABLE activity_intervals(user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recording_id uuid NOT NULL,activity_id bigint NOT NULL,payload jsonb NOT NULL,request_hash text NOT NULL,
      PRIMARY KEY(user_id,recording_id),FOREIGN KEY(activity_id,user_id) REFERENCES activities(id,user_id) ON DELETE CASCADE);
    CREATE INDEX activity_intervals_activity ON activity_intervals(user_id,activity_id);

    CREATE TABLE interval_preset_receipts(user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,mutation_id uuid NOT NULL,
      preset_id uuid NOT NULL,request_hash text NOT NULL,version integer NOT NULL,PRIMARY KEY(user_id,mutation_id),
      FOREIGN KEY(preset_id,user_id) REFERENCES interval_presets(id,user_id) ON DELETE CASCADE);
    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['interval_presets','interval_preset_receipts','activity_intervals'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('CREATE POLICY own_rows ON %I FOR SELECT TO fit_readers USING(user_id=fit_me())',t);
        EXECUTE format('CREATE POLICY all_rows ON %I FOR SELECT TO fit_all_readers USING(true)',t);
        EXECUTE format('GRANT SELECT ON %I TO fit_readers',t);
      END LOOP;
    END $$;
    """,

    # 79. Kit (the AI features) is for people 18 or older (Gemini API terms; owner decision 28 October 2026). Sign-up
    # stays 16+; turning Kit on records this separate confirmation, and no AI call runs without it. Existing Kit users are
    # asked once, the next time they use it.
    """
    ALTER TABLE profile ADD COLUMN ai_adult_at timestamptz;
    """,

    # 80. Who made the Kit 18+ confirmation: the person ('self', the checkbox) or the server operator vouching for people
    # already using Kit when the rule arrived ('operator'). An operator's word is never recorded as the person's own.
    """
    ALTER TABLE profile ADD COLUMN ai_adult_by text CHECK (ai_adult_by IN ('self', 'operator'));
    UPDATE profile SET ai_adult_by = 'self' WHERE ai_adult_at IS NOT NULL;
    """,

    # 81. Revocable public cards: codes and signup intents have no SQL-reader grant.
    """ALTER TABLE beta_requests ADD COLUMN card_code text;
    ALTER TABLE beta_requests ADD COLUMN card_request boolean NOT NULL DEFAULT false;
    CREATE TABLE public_cards(user_id bigint PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      code text NOT NULL UNIQUE,enabled boolean NOT NULL DEFAULT false,photo boolean NOT NULL DEFAULT false,
      sports boolean NOT NULL DEFAULT true,stats jsonb NOT NULL DEFAULT '[]',allow_requests boolean NOT NULL DEFAULT true,
      created timestamptz NOT NULL DEFAULT now(),updated timestamptz NOT NULL DEFAULT now());
    ALTER TABLE public_cards ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON public_cards FOR SELECT TO fit_readers USING(user_id=fit_me());
    CREATE TABLE card_connections(user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      member_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,joined boolean NOT NULL DEFAULT false,
      created timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(user_id,member_id));
    ALTER TABLE card_connections ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON card_connections FOR SELECT TO fit_readers USING(user_id=fit_me());
    GRANT SELECT ON card_connections TO fit_readers;
    CREATE TABLE signup_join_intents(user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind text NOT NULL CHECK(kind IN ('card','challenge')),code text NOT NULL,want_request boolean NOT NULL DEFAULT true,
      created timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(user_id,kind));
    ALTER TABLE signup_join_intents ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON signup_join_intents FOR SELECT TO fit_readers USING(user_id=fit_me());
    """,

    # 82. Private once-only milestones and cheap coalesced import/edit work.
    """CREATE TABLE milestone_state(user_id bigint PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      generation bigint NOT NULL DEFAULT 1,processed bigint NOT NULL DEFAULT 0,fresh boolean NOT NULL DEFAULT false,
      baseline_at timestamptz NOT NULL DEFAULT now(),changed timestamptz NOT NULL DEFAULT now(),
      next_check timestamptz NOT NULL DEFAULT now(),last_push_day date);
    CREATE TABLE milestones(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code text NOT NULL,kind text NOT NULL,title text NOT NULL,rank integer NOT NULL,activity_id bigint,day date NOT NULL,
      occurred timestamptz NOT NULL,details jsonb NOT NULL,garmin_source text,silent boolean NOT NULL DEFAULT false,
      valid boolean NOT NULL DEFAULT true,seen_at timestamptz,shared_at timestamptz,created timestamptz NOT NULL DEFAULT now(),UNIQUE(user_id,code));
    CREATE INDEX milestones_recent ON milestones(user_id,occurred DESC) WHERE valid AND NOT silent AND seen_at IS NULL;
    ALTER TABLE milestone_state ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON milestone_state FOR SELECT TO fit_readers USING(user_id=fit_me());
    GRANT SELECT ON milestone_state TO fit_readers;
    ALTER TABLE milestones ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON milestones FOR SELECT TO fit_readers USING(user_id=fit_me());
    GRANT SELECT ON milestones TO fit_readers;
    ALTER TABLE notifications ADD COLUMN milestone_id uuid REFERENCES milestones(id) ON DELETE CASCADE;
    INSERT INTO milestone_state(user_id) SELECT id FROM users;
    CREATE FUNCTION milestone_dirty() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE uid bigint; recent boolean := false; at_time timestamptz; food_day date; zone text; local_day date;
    BEGIN
      uid := CASE WHEN TG_OP='DELETE' THEN OLD.user_id ELSE NEW.user_id END;
      IF NOT EXISTS(SELECT 1 FROM users WHERE id=uid) THEN RETURN NULL; END IF;
      IF TG_OP<>'DELETE' THEN
        IF TG_TABLE_NAME='activities' THEN at_time:=NEW.start_time;
        ELSIF TG_TABLE_NAME='best_efforts' THEN SELECT start_time INTO at_time FROM activities WHERE id=NEW.activity_id AND user_id=uid;
        ELSIF TG_TABLE_NAME='food_entries' THEN food_day:=NEW.day;
        END IF;
        recent := coalesce(at_time BETWEEN now()-interval '7 days' AND now(),false);
        IF food_day IS NOT NULL THEN
          SELECT coalesce(tz,'UTC') INTO zone FROM profile WHERE user_id=uid;
          BEGIN local_day:=(now() AT TIME ZONE coalesce(zone,'UTC'))::date;
          EXCEPTION WHEN invalid_parameter_value THEN local_day:=(now() AT TIME ZONE 'UTC')::date; END;
          recent:=food_day BETWEEN local_day-7 AND local_day;
        END IF;
      END IF;
      INSERT INTO milestone_state(user_id,fresh) VALUES(uid,recent)
      ON CONFLICT(user_id) DO UPDATE SET generation=milestone_state.generation+1,fresh=milestone_state.fresh OR excluded.fresh,changed=now();
      RETURN NULL;
    END $$;
    CREATE TRIGGER milestone_activity AFTER INSERT OR UPDATE OR DELETE ON activities FOR EACH ROW EXECUTE FUNCTION milestone_dirty();
    CREATE TRIGGER milestone_best AFTER INSERT OR UPDATE OR DELETE ON best_efforts FOR EACH ROW EXECUTE FUNCTION milestone_dirty();
    CREATE TRIGGER milestone_food AFTER INSERT OR UPDATE OR DELETE ON food_entries FOR EACH ROW EXECUTE FUNCTION milestone_dirty();
    CREATE TRIGGER milestone_profile AFTER UPDATE OF tz,units ON profile FOR EACH ROW EXECUTE FUNCTION milestone_dirty();
    """,

    # 83. Explicit small-group challenges; membership never grants raw activity/food access.
    """CREATE TABLE challenges(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code text NOT NULL UNIQUE,kind text NOT NULL CHECK(kind IN ('distance','active_days','activities','food_days','protein_days')),
      sports jsonb NOT NULL,target double precision NOT NULL CHECK(target>0 AND target<=100000),unit text NOT NULL,
      start_day date NOT NULL,end_day date NOT NULL,zone text NOT NULL,ended_at timestamptz,
      request_id text NOT NULL,request_body jsonb NOT NULL,created timestamptz NOT NULL DEFAULT now(),
      checked_at timestamptz NOT NULL DEFAULT 'epoch',UNIQUE(user_id,request_id),CHECK(end_day>=start_day));
    CREATE TABLE challenge_members(challenge_id uuid NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','left','removed')),
      joined timestamptz NOT NULL DEFAULT now(),three_notice boolean NOT NULL DEFAULT false,finished_notice boolean NOT NULL DEFAULT false,
      PRIMARY KEY(challenge_id,user_id));
    CREATE INDEX challenge_members_owner ON challenge_members(user_id,status);
    CREATE INDEX challenges_worker ON challenges(checked_at);
    ALTER TABLE challenges ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON challenges FOR SELECT TO fit_readers USING(user_id=fit_me());
    GRANT SELECT(id,user_id,kind,sports,target,unit,start_day,end_day,zone,ended_at,created) ON challenges TO fit_readers;
    ALTER TABLE challenge_members ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON challenge_members FOR SELECT TO fit_readers USING(user_id=fit_me());
    GRANT SELECT ON challenge_members TO fit_readers;
    ALTER TABLE notifications ADD COLUMN challenge_id uuid REFERENCES challenges(id) ON DELETE CASCADE;
    ALTER TABLE beta_requests ADD COLUMN challenge_code text;
    ALTER TABLE beta_requests ADD COLUMN challenge_join boolean NOT NULL DEFAULT false;
    """,

    # 84. SQL readers may inspect their own non-secret card/intent metadata, never invitation codes.
    """GRANT SELECT(user_id,enabled,photo,sports,stats,allow_requests,created,updated) ON public_cards TO fit_readers;
    GRANT SELECT(user_id,kind,want_request,created) ON signup_join_intents TO fit_readers;
    """,

    # 85. Operator Kit permission is separate from personal consent and product entitlements.
    """ALTER TABLE profile ADD COLUMN ai_access_allowed boolean NOT NULL DEFAULT true;""",

    # 86. Home guidance and shared-profile presentation, separate from sharing permissions.
    """ALTER TABLE profile ADD COLUMN setup_hidden boolean NOT NULL DEFAULT false;
    ALTER TABLE profile ADD COLUMN profile_layout jsonb NOT NULL DEFAULT
      '{"sections":["recent","mileage","totals","sports","activities"],"stats":["activities","distance","time"],"sports":[]}'::jsonb;
    ALTER TABLE profile ADD CONSTRAINT profile_layout_object CHECK(jsonb_typeof(profile_layout)='object');""",

    # 87. Once-only, private opt-in plan and weekly-summary alert attempts; no message payloads.
    """CREATE TABLE personal_notification_attempts (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind text NOT NULL CHECK(kind IN ('plan','weekly')), period date NOT NULL,
      attempted_at timestamptz NOT NULL DEFAULT now(), delivered int NOT NULL DEFAULT 0 CHECK(delivered>=0),
      PRIMARY KEY(user_id,kind,period));
    CREATE INDEX personal_notification_retention ON personal_notification_attempts(attempted_at);
    ALTER TABLE personal_notification_attempts ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON personal_notification_attempts FOR SELECT TO fit_readers USING(user_id=fit_me());
    CREATE POLICY all_rows ON personal_notification_attempts FOR SELECT TO fit_all_readers USING(true);
    GRANT SELECT ON personal_notification_attempts TO fit_readers;""",

    # 88. Owner-requested card defaults for everyone, once; later personal edits remain authoritative.
    """ALTER TABLE public_cards ALTER COLUMN enabled SET DEFAULT true;
    ALTER TABLE public_cards ALTER COLUMN photo SET DEFAULT true;
    ALTER TABLE public_cards ALTER COLUMN stats SET DEFAULT '["distance_year","activity_weeks"]'::jsonb;
    UPDATE public_cards SET enabled=true,photo=true,sports=true,
      stats='["distance_year","activity_weeks"]'::jsonb,allow_requests=true,updated=now();""",

    # 89. Setup steps a person chose to skip (owner, 30 October 2026: not everyone wants Apple Health); cleared on restore.
    """ALTER TABLE profile ADD COLUMN setup_skipped text[] NOT NULL DEFAULT '{}';
    ALTER TABLE profile ADD CONSTRAINT setup_skipped_known
      CHECK(setup_skipped <@ ARRAY['email','health','iphone','photo','nutrition','friends']::text[]);""",
    # 90. Bounded social catch-up only after every device token was retired; no saved message payload.
    """ALTER TABLE notifications ADD COLUMN push_pending boolean NOT NULL DEFAULT false;
    CREATE INDEX notifications_pending_push ON notifications(user_id) WHERE push_pending;""",

    # 91. Service-terms acceptance is private account metadata; profile already has own_rows RLS and reader grants.
    """ALTER TABLE profile ADD COLUMN terms_version text;
    ALTER TABLE profile ADD COLUMN terms_accepted_at timestamptz;
    ALTER TABLE profile ADD CONSTRAINT terms_acceptance_pair
      CHECK ((terms_version IS NULL) = (terms_accepted_at IS NULL));
    ALTER TABLE reports DROP CONSTRAINT reports_kind_check;
    ALTER TABLE reports ADD CONSTRAINT reports_kind_check CHECK(kind IN ('person','activity','comment','dish','challenge'));
    ALTER TABLE reports ADD COLUMN dish_id bigint REFERENCES dishes(id) ON DELETE SET NULL;
    ALTER TABLE reports ADD COLUMN challenge_id uuid REFERENCES challenges(id) ON DELETE SET NULL;""",
    # 92. Indexed, owner-only food retrieval after service-terms migration91.
    """CREATE EXTENSION IF NOT EXISTS pg_trgm;
    CREATE INDEX food_entries_name_trgm ON food_entries USING gin(lower(name||' '||coalesce(brand,'')) gin_trgm_ops);
    CREATE INDEX dishes_name_trgm ON dishes USING gin(lower(name) gin_trgm_ops);
    CREATE INDEX custom_foods_name_trgm ON custom_foods USING gin(lower(name||' '||coalesce(brand,'')) gin_trgm_ops);
    CREATE INDEX saved_meals_name_trgm ON saved_meals USING gin(lower(name) gin_trgm_ops);
    CREATE INDEX custom_foods_user ON custom_foods(user_id);
    CREATE INDEX saved_meals_user ON saved_meals(user_id);
    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['food_chat_messages','kit_memories','kit_conversations'] LOOP
        EXECUTE format('GRANT SELECT ON %I TO fit_coach',t);
        EXECUTE format('CREATE POLICY coach_own_rows ON %I FOR SELECT TO fit_coach USING
          (user_id=nullif(current_setting(''kinetta.coach_user_id'',true),'''')::bigint)',t);
      END LOOP;
    END $$;""",
    # 93. Optional aggregate feature metrics; daily unlinkable keys expire at rotation.
    """CREATE TABLE admin_feature_counts(feature text NOT NULL,day date NOT NULL,
      people bigint NOT NULL CHECK(people>=0),opens bigint NOT NULL CHECK(opens>=people),PRIMARY KEY(feature,day));
    CREATE INDEX admin_feature_counts_retention ON admin_feature_counts(day);
    CREATE TABLE admin_feature_salts(day date PRIMARY KEY,secret bytea NOT NULL);
    CREATE TABLE admin_feature_keys(day date NOT NULL,feature text NOT NULL,digest bytea NOT NULL,
      opened timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(day,feature,digest));
    CREATE TABLE admin_feature_state(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),started date NOT NULL);
    ALTER TABLE admin_feature_counts ENABLE ROW LEVEL SECURITY;
    ALTER TABLE admin_feature_salts ENABLE ROW LEVEL SECURITY;
    ALTER TABLE admin_feature_keys ENABLE ROW LEVEL SECURITY;
    ALTER TABLE admin_feature_state ENABLE ROW LEVEL SECURITY;
    ALTER TABLE profile ADD COLUMN welcome_completed_day date,ADD COLUMN health_setup_day date;
    ALTER TABLE food_entries ADD COLUMN entry_method text CHECK(entry_method IN
      ('describe','search','barcode','photo','recipe','copy_yesterday','copy_other','manual','mixed','other','unknown'));
    CREATE INDEX activities_feature_created ON activities(created,user_id);
    CREATE INDEX food_feature_created ON food_entries(created,user_id);
    CREATE INDEX users_feature_created ON users(created,id);
    CREATE INDEX friendships_feature_accepted ON friendships(accepted) WHERE status='accepted';
    """,

    # 94. Prospective new-account social budgets; existing accounts keep their original access.
    """ALTER TABLE users ADD COLUMN signup_guard boolean NOT NULL DEFAULT false,
      ADD COLUMN signup_confirmed_at timestamptz;""",

    # 95. A blank custom-food macro is unknown; keep existing zeros and legacy defaults.
    """ALTER TABLE custom_foods ALTER COLUMN protein_g DROP NOT NULL,
      ALTER COLUMN carbs_g DROP NOT NULL, ALTER COLUMN fat_g DROP NOT NULL;""",

    # 96. Curated emoji reactions; preserve the existing row, time and notification retry state.
    """ALTER TABLE cheers DROP CONSTRAINT cheers_kind_check;
    ALTER TABLE notifications DROP CONSTRAINT notifications_reaction_kind_check;
    UPDATE cheers SET kind=CASE kind WHEN 'cheer' THEN 'clap' WHEN 'strong' THEN 'muscle' WHEN 'applause' THEN 'fire' ELSE kind END;
    UPDATE notifications SET reaction_kind=CASE reaction_kind WHEN 'cheer' THEN 'clap' WHEN 'strong' THEN 'muscle' WHEN 'applause' THEN 'fire' ELSE reaction_kind END;
    ALTER TABLE cheers ALTER COLUMN kind SET DEFAULT 'clap';
    -- The server catalog owns allowed choices; these constraints bound stable storage keys.
    ALTER TABLE cheers ADD CONSTRAINT cheers_kind_check CHECK(kind ~ '^[a-z_]{1,24}$');
    ALTER TABLE notifications ADD CONSTRAINT notifications_reaction_kind_check CHECK(reaction_kind ~ '^[a-z_]{1,24}$');""",

    # 97. Removed laughter from the reaction catalog; keep old rows and notices as claps.
    """UPDATE cheers SET kind='clap' WHERE kind='laugh';
    UPDATE notifications SET reaction_kind='clap' WHERE reaction_kind='laugh';""",

    # 98. Achievement moments are opt-in; reactions belong to the weekly moment, not a workout.
    """ALTER TABLE profile ADD COLUMN share_achievements boolean NOT NULL DEFAULT false,
      ADD COLUMN share_achievements_since timestamptz;
    CREATE TABLE achievement_moment_reactions (
      owner_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      week_start date NOT NULL,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind text NOT NULL CHECK(kind ~ '^[a-z_]{1,24}$'),
      created timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(owner_id,week_start,user_id), CHECK(owner_id<>user_id));
    CREATE INDEX achievement_moment_reactions_week ON achievement_moment_reactions(week_start,owner_id);
    ALTER TABLE achievement_moment_reactions ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON achievement_moment_reactions FOR SELECT TO fit_readers
      USING(owner_id=fit_me() OR user_id=fit_me());
    CREATE POLICY all_rows ON achievement_moment_reactions FOR SELECT TO fit_all_readers USING(true);
    GRANT SELECT ON achievement_moment_reactions TO fit_readers;""",

    # 99. Optional contact discovery. Phone numbers are private account data; readers keep their existing users-column grants.
    """ALTER TABLE users ADD COLUMN phone_e164 text CHECK(phone_e164 IS NULL OR phone_e164 ~ '^[+][1-9][0-9]{7,14}$');
    CREATE INDEX users_phone_e164 ON users(phone_e164) WHERE phone_e164 IS NOT NULL;
    ALTER TABLE profile ADD COLUMN find_by_email boolean NOT NULL DEFAULT true,
      ADD COLUMN find_by_phone boolean NOT NULL DEFAULT true;""",

    # 100. Private event Groups. Invite secrets are one-way hashes; memberships never expose activity rows.
    """CREATE TABLE event_groups (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organizer_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 80),
      event_date date NOT NULL,
      time_zone text NOT NULL,
      note text NOT NULL DEFAULT '' CHECK(length(note)<=280),
      goal_type text NOT NULL CHECK(goal_type IN ('distance','elevation','long_outings','sessions')),
      goal_target double precision NOT NULL CHECK(goal_target>0 AND goal_target<'Infinity'::double precision AND goal_target<=1000000),
      goal_unit text NOT NULL,
      invite_generation integer NOT NULL DEFAULT 0 CHECK(invite_generation>=0),
      joining_closed boolean NOT NULL DEFAULT false,
      closed_at timestamptz,
      created timestamptz NOT NULL DEFAULT now(),
      CHECK((goal_type='distance' AND goal_unit IN ('km','mi')) OR
            (goal_type='elevation' AND goal_unit IN ('m','ft')) OR
            (goal_type='long_outings' AND goal_unit='outings') OR
            (goal_type='sessions' AND goal_unit='sessions')));
    CREATE INDEX event_groups_organizer ON event_groups(organizer_id,created DESC);
    CREATE TABLE group_members (
      group_id uuid NOT NULL REFERENCES event_groups(id) ON DELETE CASCADE,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','left','removed')),
      joined_at timestamptz NOT NULL DEFAULT now(),
      removed_invite_generation integer,
      PRIMARY KEY(group_id,user_id),
      CHECK((status='removed')=(removed_invite_generation IS NOT NULL)));
    CREATE INDEX group_members_user ON group_members(user_id,status,joined_at);
    CREATE TABLE group_invites (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      group_id uuid NOT NULL REFERENCES event_groups(id) ON DELETE CASCADE,
      generation integer NOT NULL CHECK(generation>0),
      token_hash bytea NOT NULL UNIQUE CHECK(octet_length(token_hash)=32),
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      revoked_at timestamptz,
      UNIQUE(group_id,generation));
    CREATE INDEX group_invites_live ON group_invites(group_id,expires_at) WHERE revoked_at IS NULL;
    ALTER TABLE event_groups ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_event_groups ON event_groups FOR SELECT TO fit_readers USING(
      EXISTS(SELECT 1 FROM group_members m
        WHERE m.group_id=event_groups.id AND m.user_id=fit_me() AND m.status='active'));
    GRANT SELECT ON event_groups TO fit_readers;
    ALTER TABLE group_members ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_group_membership ON group_members FOR SELECT TO fit_readers USING(user_id=fit_me());
    GRANT SELECT ON group_members TO fit_readers;
    ALTER TABLE group_invites ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON group_invites FROM PUBLIC,fit_readers,fit_all_readers;
    REVOKE ALL ON event_groups,group_members FROM PUBLIC,fit_all_readers;
    REVOKE INSERT,UPDATE,DELETE ON event_groups,group_members FROM fit_readers;
    ALTER TABLE reports ADD COLUMN group_id uuid REFERENCES event_groups(id) ON DELETE SET NULL;
    ALTER TABLE reports DROP CONSTRAINT reports_kind_check;
    ALTER TABLE reports ADD CONSTRAINT reports_kind_check CHECK(kind IN ('person','activity','comment','dish','challenge','group'));""",

    # 101. Ordered Showcase pins live with each owner's already row-secured profile.
    """ALTER TABLE profile ADD COLUMN showcase_pins text[] NOT NULL DEFAULT '{}'::text[]
      CHECK(cardinality(showcase_pins)<=3 AND array_position(showcase_pins,NULL) IS NULL);""",
    # 102. Per-account preference for the Activity Groups strip. The existing profile RLS policy remains in force.
    """ALTER TABLE profile ADD COLUMN group_strip_muted boolean NOT NULL DEFAULT false;""",

    # 103. Member-only Group updates and cheers; recap names and in-app notices are opt-in and group-scoped.
    """ALTER TABLE group_members ADD COLUMN recap_consent boolean NOT NULL DEFAULT false,
      ADD COLUMN notifications_muted boolean NOT NULL DEFAULT false;
    CREATE TABLE group_updates (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      group_id uuid NOT NULL REFERENCES event_groups(id) ON DELETE CASCADE,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      text text NOT NULL CHECK(length(btrim(text)) BETWEEN 1 AND 200),
      created timestamptz NOT NULL DEFAULT now());
    CREATE INDEX group_updates_newest ON group_updates(group_id,created DESC,id DESC);
    CREATE TABLE group_update_reactions (
      update_id bigint NOT NULL REFERENCES group_updates(id) ON DELETE CASCADE,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind text NOT NULL CHECK(kind ~ '^[a-z_]{1,24}$'),
      created timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(update_id,user_id));
    CREATE TABLE group_weekly_reactions (
      group_id uuid NOT NULL REFERENCES event_groups(id) ON DELETE CASCADE,
      week_start date NOT NULL,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind text NOT NULL CHECK(kind ~ '^[a-z_]{1,24}$'),
      created timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(group_id,week_start,user_id));
    CREATE FUNCTION fit_group_blocked(target bigint) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public
      AS $$ SELECT EXISTS(SELECT 1 FROM blocks WHERE (user_id=fit_me() AND blocked=target) OR
        (user_id=target AND blocked=fit_me())) $$;
    REVOKE ALL ON FUNCTION fit_group_blocked(bigint) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION fit_group_blocked(bigint) TO fit_readers;
    ALTER TABLE group_updates ENABLE ROW LEVEL SECURITY;
    CREATE POLICY active_group_updates ON group_updates FOR SELECT TO fit_readers USING(
      EXISTS(SELECT 1 FROM group_members m WHERE m.group_id=group_updates.group_id
        AND m.user_id=fit_me() AND m.status='active') AND NOT fit_group_blocked(group_updates.user_id));
    ALTER TABLE group_update_reactions ENABLE ROW LEVEL SECURITY;
    CREATE POLICY active_group_update_reactions ON group_update_reactions FOR SELECT TO fit_readers USING(
      EXISTS(SELECT 1 FROM group_updates u JOIN group_members m ON m.group_id=u.group_id
        WHERE u.id=group_update_reactions.update_id AND m.user_id=fit_me() AND m.status='active')
      AND NOT fit_group_blocked(group_update_reactions.user_id));
    ALTER TABLE group_weekly_reactions ENABLE ROW LEVEL SECURITY;
    CREATE POLICY active_group_weekly_reactions ON group_weekly_reactions FOR SELECT TO fit_readers USING(
      EXISTS(SELECT 1 FROM group_members m WHERE m.group_id=group_weekly_reactions.group_id
        AND m.user_id=fit_me() AND m.status='active') AND NOT fit_group_blocked(group_weekly_reactions.user_id));
    REVOKE ALL ON group_updates,group_update_reactions,group_weekly_reactions FROM PUBLIC,fit_readers,fit_all_readers;
    GRANT SELECT ON group_updates,group_update_reactions,group_weekly_reactions TO fit_readers;
    ALTER TABLE notifications ADD COLUMN group_id uuid REFERENCES event_groups(id) ON DELETE CASCADE,
      ADD COLUMN group_update_id bigint REFERENCES group_updates(id) ON DELETE CASCADE,
      ADD COLUMN group_week_start date,
      ADD CONSTRAINT notifications_group_fields CHECK(
        (group_id IS NULL AND group_update_id IS NULL AND group_week_start IS NULL) OR
        (group_id IS NOT NULL AND ((kind='group_update' AND group_update_id IS NOT NULL AND group_week_start IS NULL) OR
          (kind='group_cheer' AND (group_update_id IS NOT NULL)<>(group_week_start IS NOT NULL)))));
    CREATE UNIQUE INDEX notifications_group_latest ON notifications(user_id,group_id)
      WHERE group_id IS NOT NULL AND kind IN ('group_update','group_cheer');""",

    # 104. Replace the non-emoji hiking and barbell keys across every stored reaction surface.
    """UPDATE cheers SET kind=CASE kind WHEN 'hike' THEN 'mountain' WHEN 'lift' THEN 'muscle' END
       WHERE kind IN ('hike','lift');
    UPDATE notifications SET reaction_kind=CASE reaction_kind WHEN 'hike' THEN 'mountain' WHEN 'lift' THEN 'muscle' END
       WHERE reaction_kind IN ('hike','lift');
    UPDATE achievement_moment_reactions SET kind=CASE kind WHEN 'hike' THEN 'mountain' WHEN 'lift' THEN 'muscle' END
       WHERE kind IN ('hike','lift');
    UPDATE group_update_reactions SET kind=CASE kind WHEN 'hike' THEN 'mountain' WHEN 'lift' THEN 'muscle' END
       WHERE kind IN ('hike','lift');
    UPDATE group_weekly_reactions SET kind=CASE kind WHEN 'hike' THEN 'mountain' WHEN 'lift' THEN 'muscle' END
       WHERE kind IN ('hike','lift');""",

    # 105. Ongoing groups have no fixed event date.
    """ALTER TABLE event_groups ALTER COLUMN event_date DROP NOT NULL;""",

    # 106. Allow four featured achievements; leave each owner's existing ordered pins unchanged.
    """ALTER TABLE profile DROP CONSTRAINT IF EXISTS profile_showcase_pins_check;
    ALTER TABLE profile ADD CONSTRAINT profile_showcase_pins_check
      CHECK(cardinality(showcase_pins)<=4 AND array_position(showcase_pins,NULL) IS NULL);""",

    # 107. New profiles share achievements and heart rate by default; preserve existing profiles' effective heart-rate choice.
    """UPDATE profile SET share_details = COALESCE(share_details, '{}'::jsonb) || '{"heart_rate": false}'::jsonb
      WHERE share_details IS NULL OR NOT COALESCE(share_details ? 'heart_rate', false)
         OR share_details->'heart_rate' = 'null'::jsonb;
    ALTER TABLE profile ALTER COLUMN share_details SET DEFAULT '{"heart_rate": true}'::jsonb,
      ALTER COLUMN share_achievements SET DEFAULT true,
      ALTER COLUMN share_achievements_since SET DEFAULT now();""",

    # 108. Keep the optional Progress views available for a later server-side re-enable; both start hidden.
    """INSERT INTO feature_switches (name, enabled)
       VALUES ('progress_calendar', false), ('progress_segments', false)
       ON CONFLICT (name) DO NOTHING;""",

    # 109. Track at most two confirmation reminders for new accounts and their provider bounce status.
    """ALTER TABLE users ADD COLUMN email_confirmation_reminder_count smallint NOT NULL DEFAULT 0
       CHECK (email_confirmation_reminder_count BETWEEN 0 AND 2);
    ALTER TABLE users ADD COLUMN email_confirmation_reminder_at timestamptz;
    UPDATE users SET email_confirmation_reminder_count=2 WHERE needs_email_confirm AND email_verified_at IS NULL;
    ALTER TABLE account_tokens ADD COLUMN resend_id text, ADD COLUMN bounced_at timestamptz;
    CREATE INDEX account_tokens_resend_id ON account_tokens (resend_id) WHERE resend_id IS NOT NULL;""",

    # 110. Food-day last-meal lookups match the owner's meal while finding the most recent day.
    """CREATE INDEX food_entries_user_meal_day ON food_entries (user_id, meal, day DESC);""",

    # 111. Group progress sharing is a per-membership opt-in and starts private for existing and new members.
    """ALTER TABLE group_members ADD COLUMN sharing_level text NOT NULL DEFAULT 'just_in'
       CHECK(sharing_level IN ('total_shared','just_in'));""",

    # 112. Group goals can be scoped to sports and a local start date, with a descriptive goal line.
    """ALTER TABLE event_groups
         ADD COLUMN goal_sports text[] NOT NULL DEFAULT ARRAY['run','ride','walk','hike','swim','row','ski','workout','other']::text[],
         ADD COLUMN goal_start_date date,
         ADD COLUMN training_for text NOT NULL DEFAULT '';
       UPDATE event_groups SET goal_start_date=(created AT TIME ZONE time_zone)::date;
       ALTER TABLE event_groups ALTER COLUMN goal_start_date SET NOT NULL;
       ALTER TABLE event_groups ADD CONSTRAINT event_groups_goal_sports_check
         CHECK(cardinality(goal_sports)>0 AND array_position(goal_sports,NULL) IS NULL AND
               goal_sports <@ ARRAY['run','ride','walk','hike','swim','row','ski','workout','other']::text[]);
       ALTER TABLE event_groups ADD CONSTRAINT event_groups_training_for_check CHECK(length(training_for)<=80);""",

    # 113. Group Monday recaps are individually opt-in and claimed once per group/week.
    """ALTER TABLE group_members ADD COLUMN monday_recap_enabled boolean NOT NULL DEFAULT false;
    CREATE TABLE group_monday_recaps (
      group_id uuid NOT NULL REFERENCES event_groups(id) ON DELETE CASCADE,
      week_start date NOT NULL,
      created timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(group_id,week_start));
    REVOKE ALL ON group_monday_recaps FROM PUBLIC,fit_readers,fit_all_readers;
    ALTER TABLE notifications DROP CONSTRAINT notifications_group_fields;
    ALTER TABLE notifications ADD CONSTRAINT notifications_group_fields CHECK(
      (group_id IS NULL AND group_update_id IS NULL AND group_week_start IS NULL) OR
      (group_id IS NOT NULL AND ((kind='group_update' AND group_update_id IS NOT NULL AND group_week_start IS NULL) OR
        (kind='group_cheer' AND (group_update_id IS NOT NULL)<>(group_week_start IS NOT NULL)) OR
        (kind='group_monday_recap' AND group_update_id IS NULL AND group_week_start IS NOT NULL))));
    CREATE UNIQUE INDEX notifications_group_monday_recap ON notifications(user_id,group_id,group_week_start)
      WHERE group_id IS NOT NULL AND kind='group_monday_recap';""",

    # 114. Replace the mountain reaction with thumbs-up without dropping any stored reaction.
    #     These are in-place updates so the one-reaction-per-target keys remain intact.
    """UPDATE cheers SET kind='thumbsup' WHERE kind IN ('mountain','hike','🥾','⛰️');
    UPDATE notifications SET reaction_kind='thumbsup' WHERE reaction_kind IN ('mountain','hike','🥾','⛰️');
    UPDATE achievement_moment_reactions SET kind='thumbsup' WHERE kind IN ('mountain','hike','🥾','⛰️');
    UPDATE group_update_reactions SET kind='thumbsup' WHERE kind IN ('mountain','hike','🥾','⛰️');
    UPDATE group_weekly_reactions SET kind='thumbsup' WHERE kind IN ('mountain','hike','🥾','⛰️');""",

    # 115. Member-scoped friend invitations. A declined invitation still reserves the
    # group/person pair until its original expiry, but is never visible to the inviter.
    """CREATE TABLE group_friend_invites (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      group_id uuid NOT NULL REFERENCES event_groups(id) ON DELETE CASCADE,
      inviter_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      invitee_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status text NOT NULL DEFAULT 'pending'
        CHECK(status IN ('pending','accepted','declined','revoked','expired')),
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      responded_at timestamptz,
      CHECK(inviter_id<>invitee_id),
      CHECK(expires_at>created_at),
      CHECK((status IN ('accepted','declined'))=(responded_at IS NOT NULL)),
      UNIQUE(id,group_id));
    CREATE UNIQUE INDEX group_friend_invites_hold ON group_friend_invites(group_id,invitee_id)
      WHERE status IN ('pending','declined');
    CREATE INDEX group_friend_invites_invitee ON group_friend_invites(invitee_id,status,expires_at);
    CREATE INDEX group_friend_invites_inviter ON group_friend_invites(inviter_id,created_at DESC);
    ALTER TABLE group_friend_invites ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_invitee_rows ON group_friend_invites FOR SELECT TO fit_readers USING(invitee_id=fit_me());
    REVOKE ALL ON group_friend_invites FROM PUBLIC,fit_readers,fit_all_readers;
    GRANT SELECT ON group_friend_invites TO fit_readers;

    ALTER TABLE notifications
      ADD COLUMN group_friend_invite_id bigint,
      ADD CONSTRAINT notifications_group_friend_invite_fk
        FOREIGN KEY(group_friend_invite_id,group_id)
        REFERENCES group_friend_invites(id,group_id) ON DELETE CASCADE;
    ALTER TABLE notifications DROP CONSTRAINT notifications_group_fields;
    ALTER TABLE notifications ADD CONSTRAINT notifications_group_fields CHECK(
      (group_id IS NULL AND group_update_id IS NULL AND group_week_start IS NULL AND group_friend_invite_id IS NULL) OR
      (group_id IS NOT NULL AND (
        (kind='group_update' AND group_update_id IS NOT NULL AND group_week_start IS NULL AND group_friend_invite_id IS NULL) OR
        (kind='group_cheer' AND (group_update_id IS NOT NULL)<>(group_week_start IS NOT NULL) AND group_friend_invite_id IS NULL) OR
        (kind='group_monday_recap' AND group_update_id IS NULL AND group_week_start IS NOT NULL AND group_friend_invite_id IS NULL) OR
        (kind='group_invite' AND group_update_id IS NULL AND group_week_start IS NULL AND group_friend_invite_id IS NOT NULL))));
    CREATE UNIQUE INDEX notifications_group_friend_invite
      ON notifications(user_id,group_friend_invite_id) WHERE kind='group_invite';""",

    # 116. Claim the final unconfirmed-account warning once before attempting delivery.
    """ALTER TABLE users ADD COLUMN unconfirmed_final_warning_at timestamptz;
    ALTER TABLE users ADD COLUMN unconfirmed_final_warning_sent_at timestamptz;""",

    # 117. Store first and last name separately; legacy one-word names keep a null surname.
    """ALTER TABLE users ADD COLUMN first_name text;
    ALTER TABLE users ADD COLUMN last_name text;
    UPDATE users SET first_name=split_part(btrim(name),' ',1),
      last_name=nullif(regexp_replace(btrim(name),'^\\S+\\s*',''),'');
    UPDATE users SET first_name='Member' WHERE first_name IS NULL OR first_name='';
    CREATE OR REPLACE FUNCTION fit_split_legacy_user_name() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF (TG_OP='UPDATE' AND NEW.name IS DISTINCT FROM OLD.name
          AND NEW.first_name IS NOT DISTINCT FROM OLD.first_name
          AND NEW.last_name IS NOT DISTINCT FROM OLD.last_name)
         OR NEW.first_name IS NULL OR NEW.first_name='' THEN
        NEW.first_name=split_part(btrim(NEW.name),' ',1);
        NEW.last_name=nullif(regexp_replace(btrim(NEW.name),'^\\S+\\s*',''),'');
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER users_split_legacy_name BEFORE INSERT OR UPDATE OF name ON users
      FOR EACH ROW EXECUTE FUNCTION fit_split_legacy_user_name();
    ALTER TABLE users ALTER COLUMN first_name SET NOT NULL;
    REVOKE SELECT(name) ON users FROM fit_readers;
    GRANT SELECT(first_name) ON users TO fit_readers;
    GRANT SELECT(name,first_name,last_name) ON users TO fit_all_readers;
    CREATE VIEW public_people WITH (security_invoker=true) AS
      SELECT id AS user_id,login::text AS login,first_name,created FROM users;
    REVOKE ALL ON public_people FROM PUBLIC;
    GRANT SELECT ON public_people TO fit_readers;""",

    # 118. Limit the public directory to available accounts and synchronize both name write formats.
    """CREATE OR REPLACE VIEW public_people WITH (security_invoker=false,security_barrier=true) AS
      SELECT id AS user_id,login::text AS login,first_name,created FROM users
      WHERE NOT needs_email_confirm AND suspended_at IS NULL;
    CREATE OR REPLACE FUNCTION fit_split_legacy_user_name() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP='UPDATE' AND (NEW.first_name IS DISTINCT FROM OLD.first_name
                            OR NEW.last_name IS DISTINCT FROM OLD.last_name) THEN
        NEW.name=concat_ws(' ',NEW.first_name,nullif(NEW.last_name,''));
      ELSIF NEW.first_name IS NULL OR NEW.first_name=''
            OR (TG_OP='UPDATE' AND NEW.name IS DISTINCT FROM OLD.name) THEN
        NEW.first_name=split_part(btrim(NEW.name),' ',1);
        NEW.last_name=nullif(regexp_replace(btrim(NEW.name),'^\\S+\\s*',''),'');
      ELSE
        NEW.name=concat_ws(' ',NEW.first_name,nullif(NEW.last_name,''));
      END IF;
      RETURN NEW;
    END $$;
    DROP TRIGGER users_split_legacy_name ON users;
    CREATE TRIGGER users_split_legacy_name BEFORE INSERT OR UPDATE OF name,first_name,last_name ON users
      FOR EACH ROW EXECUTE FUNCTION fit_split_legacy_user_name();""",

    # 119. Durable private Kit threads; temporary visit cleanup must not erase saved conversations.
    """CREATE TABLE kit_threads (
      id uuid PRIMARY KEY, user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created timestamptz NOT NULL DEFAULT now(), updated timestamptz NOT NULL DEFAULT now(),
      UNIQUE(id,user_id));
    CREATE INDEX kit_threads_owner_updated ON kit_threads(user_id,updated DESC,id DESC);
    ALTER TABLE kit_threads ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON kit_threads FOR SELECT TO fit_readers USING(user_id=fit_me());
    GRANT SELECT ON kit_threads TO fit_readers;
    ALTER TABLE kit_visits ADD COLUMN conversation_id uuid,
      ADD CONSTRAINT kit_visits_thread_owner FOREIGN KEY(conversation_id,user_id)
        REFERENCES kit_threads(id,user_id) ON DELETE SET NULL(conversation_id);
    ALTER TABLE kit_turns ADD COLUMN conversation_id uuid,
      ADD CONSTRAINT kit_turns_thread_owner FOREIGN KEY(conversation_id,user_id)
        REFERENCES kit_threads(id,user_id) ON DELETE CASCADE;
    CREATE INDEX kit_turns_thread_history ON kit_turns(user_id,conversation_id,id DESC);
    CREATE INDEX kit_visits_thread ON kit_visits(user_id,conversation_id);
    ALTER TABLE kit_visits ADD COLUMN draft_conversation_id uuid;
    ALTER TABLE kit_turns ADD COLUMN invalidated_at timestamptz,
      ADD COLUMN replay_blocked_at timestamptz;
    ALTER TABLE kit_conversations ADD COLUMN opens_at timestamptz,
      ADD COLUMN opens_count integer NOT NULL DEFAULT 0;
    -- Owner reporting logins inherit fit_readers: a restrictive policy denies even
    -- their own chat text. Application/table-owner access remains necessary for APIs.
    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['kit_threads','kit_turns','kit_visits','kit_conversations','kit_memories'] LOOP
        EXECUTE format('DROP POLICY IF EXISTS all_rows ON %I',t);
        EXECUTE format('CREATE POLICY no_owner_chat ON %I AS RESTRICTIVE FOR SELECT TO fit_readers USING(NOT pg_has_role(session_user,''fit_all_readers'',''member''))',t);
      END LOOP;
    END $$;
    CREATE FUNCTION fit_invalidate_kit(uid bigint, revoke_memories boolean DEFAULT false) RETURNS void LANGUAGE plpgsql AS $$
    BEGIN
      -- Cancel leases as well as saved answers: revoke/regrant during a provider
      -- request must never save its late result. Unknown old provenance is sensitive.
      UPDATE kit_conversations SET memory_version=memory_version+1 WHERE user_id=uid;
      UPDATE kit_turns SET invalidated_at=now(),answer=NULL,lease=NULL,expires=NULL,
        state='answered',error=NULL WHERE user_id=uid AND invalidated_at IS NULL
        AND (state IN ('pending','running') OR answer IS NOT NULL
             AND answer->'health_included' IS DISTINCT FROM 'false'::jsonb);
      IF revoke_memories THEN
        DELETE FROM kit_memories WHERE user_id=uid AND health_included;
      END IF;
    END $$;
    REVOKE ALL ON FUNCTION fit_invalidate_kit(bigint,boolean) FROM PUBLIC;
    CREATE FUNCTION fit_kit_invalidation_sticks() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.invalidated_at IS NOT NULL THEN NEW.invalidated_at=OLD.invalidated_at; END IF;
      IF OLD.replay_blocked_at IS NOT NULL THEN NEW.replay_blocked_at=OLD.replay_blocked_at; END IF;
      IF NEW.invalidated_at IS NOT NULL THEN
        NEW.answer=NULL; NEW.lease=NULL; NEW.expires=NULL; NEW.state='answered'; NEW.error=NULL;
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER kit_invalidation_sticks BEFORE UPDATE ON kit_turns
      FOR EACH ROW EXECUTE FUNCTION fit_kit_invalidation_sticks();
    CREATE FUNCTION fit_kit_source_removed() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE oldrow jsonb; newrow jsonb; k text; invalidate boolean=false; revoked boolean=false;
    BEGIN
      IF TG_OP<>'INSERT' THEN oldrow=to_jsonb(OLD); END IF;
      IF TG_OP<>'DELETE' THEN newrow=to_jsonb(NEW); END IF;
      IF TG_TABLE_NAME='profile' THEN
        FOREACH k IN ARRAY ARRAY['ai_ok','health_ai_ok','health_weight_ai_ok','garmin_ai_ok','health_weight_read'] LOOP
          revoked=revoked OR (oldrow->k='true'::jsonb AND newrow->k IS DISTINCT FROM 'true'::jsonb);
        END LOOP;
        invalidate=revoked OR (OLD.weight_kg IS NOT NULL AND NEW.weight_kg IS NULL);
      ELSIF TG_TABLE_NAME='connections' THEN
        invalidate=oldrow->>'kind'='garmin_connect';
      ELSIF TG_TABLE_NAME='activities' THEN
        invalidate=(oldrow->>'source' IN ('healthkit','garmin_connect')
          OR oldrow->>'healthkit_id' IS NOT NULL) AND
          TG_OP='DELETE';
      ELSIF TG_TABLE_NAME='weights' THEN
        -- A Health daily weight is a projection: rebuilding it must not erase Kit
        -- while its original, permitted sample is still present.
        invalidate=TG_OP='DELETE' AND NOT (oldrow->>'source' IS NOT DISTINCT FROM 'healthkit'
          AND EXISTS(SELECT 1 FROM health_weight_samples s
            WHERE s.user_id=(oldrow->>'user_id')::bigint
              AND s.sample_id=(oldrow->>'health_sample_id')::uuid AND NOT s.deleted AND NOT s.excluded));
      ELSIF TG_TABLE_NAME='health_weight_samples' AND TG_OP='UPDATE' THEN
        invalidate=(newrow->>'deleted'='true' AND oldrow->>'deleted'<>'true')
          OR (newrow->>'excluded'='true' AND oldrow->>'excluded'<>'true');
      ELSE
        -- Routine sync/upsert updates (including corrected values) are not erasure.
        invalidate=TG_OP='DELETE' OR TG_TABLE_NAME='health_weight_exclusions';
      END IF;
      IF invalidate THEN
        PERFORM fit_invalidate_kit(coalesce((oldrow->>'user_id')::bigint,(newrow->>'user_id')::bigint),
          revoked);
      END IF;
      RETURN NULL;
    END $$;
    REVOKE ALL ON FUNCTION fit_kit_source_removed(),fit_kit_invalidation_sticks() FROM PUBLIC;
    -- Old answers have no reliable source lineage: retain them for own-data SQL/export,
    -- but never expose them in history or send them back to the model. Absence of a
    -- source is not proof it was deleted, so do not erase on that inference.
    UPDATE kit_turns SET replay_blocked_at=now() WHERE answer IS NOT NULL
      AND answer->'health_included' IS DISTINCT FROM 'false'::jsonb;
    -- Upgrade erasure is restricted to an actually disabled applicable permission,
    -- matching Kit's source-aware Health gate. Unrelated unused-source toggles do
    -- not destroy a person's preference notes or retained answers.
    SELECT fit_invalidate_kit(p.user_id,true) FROM profile p WHERE NOT p.ai_ok
      OR (NOT p.health_ai_ok AND (EXISTS(SELECT 1 FROM activities a WHERE a.user_id=p.user_id
            AND (a.source='healthkit' OR a.healthkit_id IS NOT NULL))
          OR EXISTS(SELECT 1 FROM health_resting h WHERE h.user_id=p.user_id AND p.resting_source='apple_health')))
      OR ((NOT p.health_ai_ok OR NOT p.health_weight_ai_ok OR NOT p.health_weight_read)
          AND (p.weight_health_derived OR EXISTS(SELECT 1 FROM weights w WHERE w.user_id=p.user_id AND w.source='healthkit')))
      OR (NOT p.garmin_ai_ok AND EXISTS(SELECT 1 FROM activities a WHERE a.user_id=p.user_id AND a.source='garmin_connect'));
    CREATE TRIGGER kit_profile_revoked AFTER UPDATE ON profile
      FOR EACH ROW EXECUTE FUNCTION fit_kit_source_removed();
    CREATE TRIGGER kit_workout_removed AFTER DELETE ON activities
      FOR EACH ROW EXECUTE FUNCTION fit_kit_source_removed();
    CREATE TRIGGER kit_garmin_disconnected AFTER DELETE ON connections
      FOR EACH ROW EXECUTE FUNCTION fit_kit_source_removed();
    CREATE TRIGGER kit_sample_removed AFTER DELETE OR UPDATE ON health_weight_samples
      FOR EACH ROW EXECUTE FUNCTION fit_kit_source_removed();
    CREATE TRIGGER kit_weight_excluded AFTER INSERT ON health_weight_exclusions
      FOR EACH ROW EXECUTE FUNCTION fit_kit_source_removed();
    DO $$ DECLARE t text; BEGIN
      FOREACH t IN ARRAY ARRAY['weights','health_resting','day_energy','activity_streams'] LOOP
        EXECUTE format('CREATE TRIGGER kit_source_removed AFTER DELETE ON %I FOR EACH ROW EXECUTE FUNCTION fit_kit_source_removed()',t);
      END LOOP;
    END $$;

    """,

    """
    -- 120: retain the batch's Garmin-only answer sensitivity after storage119 merged.
    CREATE OR REPLACE FUNCTION fit_invalidate_kit(uid bigint, revoke_memories boolean DEFAULT false) RETURNS void LANGUAGE plpgsql AS $$
    BEGIN
      -- Cancel leases as well as saved answers: revoke/regrant during a provider
      -- request must never save its late result. Unknown old provenance is sensitive.
      UPDATE kit_conversations SET memory_version=memory_version+1 WHERE user_id=uid;
      UPDATE kit_turns SET invalidated_at=now(),answer=NULL,lease=NULL,expires=NULL,
        state='answered',error=NULL WHERE user_id=uid AND invalidated_at IS NULL
        AND (state IN ('pending','running') OR answer IS NOT NULL
             AND (answer->'health_included' IS DISTINCT FROM 'false'::jsonb OR answer->'garmin_included'='true'::jsonb));
      IF revoke_memories THEN
        DELETE FROM kit_memories WHERE user_id=uid AND health_included;
      END IF;
    END $$;
    UPDATE kit_turns SET replay_blocked_at=now() WHERE replay_blocked_at IS NULL
      AND answer->'garmin_included'='true'::jsonb;
    -- Re-check disabled applicable sources with the corrected invalidation function;
    --119 could not erase Garmin-only answers carrying health_included=false.
    SELECT fit_invalidate_kit(p.user_id,true) FROM profile p WHERE NOT p.ai_ok
      OR (NOT p.health_ai_ok AND (EXISTS(SELECT 1 FROM activities a WHERE a.user_id=p.user_id
            AND (a.source='healthkit' OR a.healthkit_id IS NOT NULL))
          OR EXISTS(SELECT 1 FROM health_resting h WHERE h.user_id=p.user_id AND p.resting_source='apple_health')))
      OR ((NOT p.health_ai_ok OR NOT p.health_weight_ai_ok OR NOT p.health_weight_read)
          AND (p.weight_health_derived OR EXISTS(SELECT 1 FROM weights w WHERE w.user_id=p.user_id AND w.source='healthkit')))
      OR (NOT p.garmin_ai_ok AND EXISTS(SELECT 1 FROM activities a WHERE a.user_id=p.user_id AND a.source='garmin_connect'));

    """,
    """
    -- 121: additive people-first Groups foundation; legacy API/UI remain authoritative until cutover.
    -- One startup transaction holds schema_version and FK/backfill locks until commit;
    -- concurrent group writes can wait during this bounded, unsplit backfill.
    CREATE TABLE group_challenges (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      group_id uuid NOT NULL REFERENCES event_groups(id) ON DELETE CASCADE,
      creator_id bigint REFERENCES users(id) ON DELETE CASCADE,
      legacy_group_id uuid UNIQUE REFERENCES event_groups(id) ON DELETE CASCADE,
      title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 80),
      metric text NOT NULL CHECK(metric IN ('distance','elevation','long_outings','sessions')),
      target double precision NOT NULL CHECK(target>0 AND target<'Infinity'::double precision AND target<=1000000),
      unit text NOT NULL,
      sports text[] NOT NULL CHECK(cardinality(sports)>0 AND array_position(sports,NULL) IS NULL AND
        sports <@ ARRAY['run','ride','walk','hike','swim','row','ski','workout','other']::text[]),
      start_date date NOT NULL, end_date date, time_zone text NOT NULL,
      note text NOT NULL DEFAULT '' CHECK(length(note)<=280),
      training_for text NOT NULL DEFAULT '' CHECK(length(training_for)<=80),
      ended_at timestamptz, created timestamptz NOT NULL DEFAULT now(),
      UNIQUE(id,group_id),
      CHECK(legacy_group_id IS NULL OR legacy_group_id=group_id),
      -- Preserve even historically inverted legacy dates without silently rewriting either date.
      CHECK(legacy_group_id IS NOT NULL OR end_date IS NULL OR end_date>=start_date),
      CHECK((metric='distance' AND unit IN ('km','mi')) OR (metric='elevation' AND unit IN ('m','ft')) OR
        (metric='long_outings' AND unit='outings') OR (metric='sessions' AND unit='sessions')));
    CREATE INDEX group_challenges_group_created ON group_challenges(group_id,created,id);
    CREATE TABLE group_challenge_members (
      challenge_id uuid NOT NULL, group_id uuid NOT NULL, user_id bigint NOT NULL,
      share_total boolean NOT NULL DEFAULT true,
      joined_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(challenge_id,user_id),
      FOREIGN KEY(challenge_id,group_id) REFERENCES group_challenges(id,group_id) ON DELETE CASCADE,
      FOREIGN KEY(group_id,user_id) REFERENCES group_members(group_id,user_id) ON DELETE CASCADE);
    CREATE INDEX group_challenge_members_owner ON group_challenge_members(user_id,challenge_id);
    -- SQL logins cannot read private account-state columns directly.
    CREATE FUNCTION fit_group_challenge_access(target_group uuid, creator bigint) RETURNS boolean
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
      SELECT EXISTS(SELECT 1 FROM group_members m JOIN users u ON u.id=m.user_id
        WHERE m.group_id=target_group AND m.user_id=fit_me() AND m.status='active'
          AND NOT u.needs_email_confirm AND u.suspended_at IS NULL AND u.password_change_expires IS NULL
          AND (creator IS NULL OR EXISTS(SELECT 1 FROM users a WHERE a.id=creator
            AND NOT a.needs_email_confirm AND a.suspended_at IS NULL AND a.password_change_expires IS NULL
            AND NOT fit_group_blocked(a.id)))) $$;
    REVOKE ALL ON FUNCTION fit_group_challenge_access(uuid,bigint) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION fit_group_challenge_access(uuid,bigint) TO fit_readers;
    ALTER TABLE group_challenges ENABLE ROW LEVEL SECURITY;
    CREATE POLICY active_group_challenges ON group_challenges FOR SELECT TO fit_readers USING(
      fit_group_challenge_access(group_id,creator_id));
    ALTER TABLE group_challenge_members ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_group_challenge_members ON group_challenge_members FOR SELECT TO fit_readers USING(
      user_id=fit_me() AND EXISTS(SELECT 1 FROM group_challenges q
        WHERE q.id=group_challenge_members.challenge_id));
    REVOKE ALL ON group_challenges,group_challenge_members FROM PUBLIC,fit_all_readers;
    GRANT SELECT ON group_challenges,group_challenge_members TO fit_readers;
    -- Snapshot only: no triggers, existing-row changes, notices or new application read path.
    -- PR2 must reconcile legacy edits/new groups before switching authority to these tables.
    INSERT INTO group_challenges(group_id,creator_id,legacy_group_id,title,metric,target,unit,sports,
      start_date,end_date,time_zone,note,training_for,ended_at,created)
      SELECT id,organizer_id,id,title,goal_type,goal_target,goal_unit,goal_sports,
        goal_start_date,event_date,time_zone,note,training_for,closed_at,created FROM event_groups
      ON CONFLICT(legacy_group_id) DO NOTHING;
    INSERT INTO group_challenge_members(challenge_id,group_id,user_id,share_total,joined_at)
      SELECT q.id,m.group_id,m.user_id,m.sharing_level='total_shared',m.joined_at
      FROM group_challenges q JOIN group_members m ON m.group_id=q.legacy_group_id
      ON CONFLICT(challenge_id,user_id) DO NOTHING;
    """,

    # 122. Inspectable, user-correctable Kit memory; existing statements keep their original dates.
    """ALTER TABLE kit_memories ADD COLUMN kind text NOT NULL DEFAULT 'preference'
      CHECK(kind IN ('goal','preference','routine')),
      ADD COLUMN source text NOT NULL DEFAULT 'chat'
      CHECK(source IN ('chat','user','edit'));
    UPDATE kit_memories SET kind=CASE
      WHEN text ~* '^(my (goal|aim)|i (want|need))' THEN 'goal'
      WHEN text ~* '^(my (schedule|routine|available days)|i (train|run|ride|walk|work))' THEN 'routine'
      ELSE 'preference' END;""",


    """
    -- 123: typed, explicitly confirmed own activity-goal target proposals.
    ALTER TABLE coach_proposals DROP CONSTRAINT coach_proposals_kind_check;
    ALTER TABLE coach_proposals ADD CONSTRAINT coach_proposals_kind_check CHECK (kind IN ('plan','food','goal'));
    """,

    # 124. One-time snapshot reconciliation before the legacy write adapters become active.
    # Schemas 121-123 expose no per-challenge writes (SQL readers have SELECT only), so legacy
    # sharing_level is the only user-made choice. Lifespan migrates before workers/requests;
    # new adapters and challenge APIs cannot write a choice before this reconciliation.
    # Never replay this SQL after cutover: the versioned runner preserves later choices.
    """INSERT INTO group_challenges(group_id,creator_id,legacy_group_id,title,metric,target,unit,sports,
        start_date,end_date,time_zone,note,training_for,ended_at,created)
      SELECT id,organizer_id,id,title,goal_type,goal_target,goal_unit,goal_sports,
        goal_start_date,event_date,time_zone,note,training_for,closed_at,created FROM event_groups
      ON CONFLICT(legacy_group_id) DO UPDATE SET
        title=EXCLUDED.title,metric=EXCLUDED.metric,target=EXCLUDED.target,unit=EXCLUDED.unit,sports=EXCLUDED.sports,
        start_date=EXCLUDED.start_date,end_date=EXCLUDED.end_date,time_zone=EXCLUDED.time_zone,note=EXCLUDED.note,
        training_for=EXCLUDED.training_for,ended_at=EXCLUDED.ended_at;
      INSERT INTO group_challenge_members(challenge_id,group_id,user_id,share_total,joined_at)
        SELECT q.id,m.group_id,m.user_id,m.sharing_level='total_shared',m.joined_at
        FROM group_challenges q JOIN group_members m ON m.group_id=q.legacy_group_id
        ON CONFLICT(challenge_id,user_id) DO UPDATE
        SET share_total=EXCLUDED.share_total,joined_at=EXCLUDED.joined_at;
    """,

    # 125. A group's original goal belongs to the group: when the person who first set it deletes their
    # account (after handing the group to someone else), keep the goal and forget who created it.
    # Challenges a person added later are still removed with their account.
    """CREATE OR REPLACE FUNCTION fit_keep_group_goal() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
    BEGIN
      UPDATE public.group_challenges SET creator_id=NULL WHERE creator_id=OLD.id AND legacy_group_id IS NOT NULL;
      RETURN OLD;
    END $$;
    REVOKE ALL ON FUNCTION fit_keep_group_goal() FROM PUBLIC;
    DROP TRIGGER IF EXISTS users_keep_group_goal ON users;
    CREATE TRIGGER users_keep_group_goal BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION fit_keep_group_goal();""",

    # 126. Resolve database privacy helpers through their canonical schema without changing their grants or policies.
    """CREATE OR REPLACE FUNCTION public.fit_me() RETURNS bigint
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp
      AS $$ SELECT id FROM public.users WHERE sql_role=session_user $$;
    CREATE OR REPLACE FUNCTION public.fit_group_blocked(target bigint) RETURNS boolean
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp
      AS $$ SELECT EXISTS(SELECT 1 FROM public.blocks
        WHERE (user_id=public.fit_me() AND blocked=target) OR
          (user_id=target AND blocked=public.fit_me())) $$;
    CREATE OR REPLACE FUNCTION public.fit_group_challenge_access(target_group uuid, creator bigint) RETURNS boolean
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
      SELECT EXISTS(SELECT 1 FROM public.group_members m JOIN public.users u ON u.id=m.user_id
        WHERE m.group_id=target_group AND m.user_id=public.fit_me() AND m.status='active'
          AND NOT u.needs_email_confirm AND u.suspended_at IS NULL AND u.password_change_expires IS NULL
          AND (creator IS NULL OR EXISTS(SELECT 1 FROM public.users a WHERE a.id=creator
            AND NOT a.needs_email_confirm AND a.suspended_at IS NULL AND a.password_change_expires IS NULL
            AND NOT public.fit_group_blocked(a.id)))) $$;""",

    """
    -- 127: freeze new training prescriptions; existing schedules intentionally stay legacy.
    ALTER TABLE training_plans ADD COLUMN IF NOT EXISTS prescription jsonb
      CHECK(prescription IS NULL OR coalesce((jsonb_typeof(prescription)='object'
        AND prescription->>'version'='2' AND jsonb_typeof(prescription->'weeks')='array'
        AND jsonb_typeof(prescription->'paces')='object' AND jsonb_typeof(prescription->'history')='object'),false));
    """,

    # 128: account-bound resumable Strava history staging and durable work; no activity defaults change.
    """
    CREATE TABLE IF NOT EXISTS strava_uploads (
      id uuid PRIMARY KEY, user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      size bigint NOT NULL CHECK(size>0 AND size<=2147483648), sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
      received bigint NOT NULL DEFAULT 0 CHECK(received>=0 AND received<=size),
      state text NOT NULL DEFAULT 'uploading' CHECK(state IN ('uploading','preview_queued','review','importing','done','failed','cancelled')),
      audience text CHECK(audience IN ('me','friends','everyone')), cursor integer NOT NULL DEFAULT 0,
      preview jsonb NOT NULL DEFAULT '{}', result jsonb NOT NULL DEFAULT '{"added":0,"already_here":0,"unreadable":0}',
      error_code text, created timestamptz NOT NULL DEFAULT now(), updated timestamptz NOT NULL DEFAULT now(),
      expires timestamptz NOT NULL DEFAULT now()+interval '7 days');
    CREATE INDEX IF NOT EXISTS strava_uploads_queue ON strava_uploads(state,created);
    CREATE TABLE IF NOT EXISTS strava_import_stage (
      user_id bigint PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      state text NOT NULL DEFAULT 'requested' CHECK(state IN ('requested','done','cancelled')),
      upload_id uuid,
      reminder_opt_in boolean NOT NULL DEFAULT false, reminder_due timestamptz,
      reminder_attempted timestamptz, reminder_sent boolean NOT NULL DEFAULT false,
      stop_hash text, updated timestamptz NOT NULL DEFAULT now(),
      expires timestamptz NOT NULL DEFAULT now()+interval '90 days');
    CREATE UNIQUE INDEX IF NOT EXISTS strava_upload_owner ON strava_uploads(user_id,id);
    ALTER TABLE strava_import_stage DROP CONSTRAINT IF EXISTS strava_import_stage_upload_id_fkey;
    ALTER TABLE strava_import_stage DROP CONSTRAINT IF EXISTS strava_import_stage_upload_owner;
    ALTER TABLE strava_import_stage ADD CONSTRAINT strava_import_stage_upload_owner
      FOREIGN KEY(user_id,upload_id) REFERENCES strava_uploads(user_id,id) ON DELETE SET NULL(upload_id);
    CREATE INDEX IF NOT EXISTS strava_reminder_due ON strava_import_stage(reminder_due) WHERE reminder_opt_in AND reminder_attempted IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS strava_reminder_stop ON strava_import_stage(stop_hash) WHERE stop_hash IS NOT NULL;
    ALTER TABLE strava_uploads ENABLE ROW LEVEL SECURITY;
    ALTER TABLE strava_import_stage ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS own_rows ON strava_uploads;
    CREATE POLICY own_rows ON strava_uploads FOR SELECT TO fit_readers USING(user_id=public.fit_me());
    DROP POLICY IF EXISTS own_rows ON strava_import_stage;
    CREATE POLICY own_rows ON strava_import_stage FOR SELECT TO fit_readers USING(user_id=public.fit_me());
    GRANT SELECT ON strava_uploads,strava_import_stage TO fit_readers;
    """,

    # 129. Bind new update reports to exactly one item; older reports remain untargeted.
    """ALTER TABLE reports ADD COLUMN IF NOT EXISTS group_update_id bigint REFERENCES group_updates(id) ON DELETE SET NULL;
    CREATE INDEX IF NOT EXISTS reports_group_update ON reports(group_update_id) WHERE group_update_id IS NOT NULL;""",

    # 130: expire public enrollment counters across sources, without scanning unrelated limits.
    """
    CREATE INDEX IF NOT EXISTS auth_attempts_enrollment_expiry ON auth_attempts(created)
      WHERE key LIKE 'enrollment-source:%';
    """,
    # 131: account-scoped comment retries, after report target129 and enrollment expiry130.
    """
    ALTER TABLE comments ADD COLUMN IF NOT EXISTS client_id uuid;
    CREATE UNIQUE INDEX IF NOT EXISTS comments_request ON comments(user_id,client_id) WHERE client_id IS NOT NULL;
    """,

    # 132: receipts survive comment removal; seven-day replay window (same as device drafts).
    """
    CREATE TABLE IF NOT EXISTS comment_receipts (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id uuid NOT NULL,
      activity_id bigint NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      text_hash text NOT NULL CHECK(text_hash ~ '^[0-9a-f]{64}$'),
      created timestamptz NOT NULL DEFAULT now(),
      expires timestamptz NOT NULL DEFAULT now()+interval '7 days',
      PRIMARY KEY(user_id,client_id));
    INSERT INTO comment_receipts(user_id,client_id,activity_id,text_hash,created,expires)
      SELECT user_id,client_id,activity_id,encode(sha256(convert_to(text,'UTF8')),'hex'),created,created+interval '7 days'
      FROM comments WHERE client_id IS NOT NULL AND created>now()-interval '7 days'
      ON CONFLICT DO NOTHING;
    ALTER TABLE comment_receipts ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS own_rows ON comment_receipts;
    CREATE POLICY own_rows ON comment_receipts FOR SELECT TO fit_readers USING(user_id=public.fit_me());
    GRANT SELECT ON comment_receipts TO fit_readers;
    """,

    # 133: account-scoped photo retry receipts; preserve deletion tombstones for seven days.
    """
    CREATE TABLE photo_upload_receipts (
     user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     client_id uuid NOT NULL,
     activity_id bigint REFERENCES activities(id) ON DELETE SET NULL,
     photo_id bigint REFERENCES activity_photos(id) ON DELETE SET NULL,
     request_hash text NOT NULL CHECK(request_hash ~ '^[0-9a-f]{64}$'),
     created timestamptz NOT NULL DEFAULT now(),
     expires timestamptz NOT NULL DEFAULT now()+interval '7 days',
     CHECK(expires>created AND expires<=created+interval '7 days'),
     PRIMARY KEY(user_id,client_id));
    CREATE INDEX photo_upload_receipts_expiry ON photo_upload_receipts(expires);
    ALTER TABLE photo_upload_receipts ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_rows ON photo_upload_receipts FOR SELECT TO fit_readers USING(user_id=public.fit_me());
    GRANT SELECT ON photo_upload_receipts TO fit_readers;
    """,

    # 134: durable member action budgets and seven-day retry metadata.
    """
    CREATE TABLE IF NOT EXISTS member_action_events (
      id bigserial PRIMARY KEY,
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind text NOT NULL CHECK(kind IN ('comment','comment_delivery','friend','invite','group','group_challenge',
          'reaction','reaction_notice','search','report')),
      target_hash text NOT NULL CHECK(target_hash ~ '^[0-9a-f]{64}$'),
      payload_hash text NOT NULL CHECK(payload_hash ~ '^[0-9a-f]{64}$'),
      recipient_id bigint REFERENCES users(id) ON DELETE SET NULL,
      result text,
      created timestamptz NOT NULL DEFAULT now());
    CREATE INDEX IF NOT EXISTS member_action_owner ON member_action_events(user_id,kind,created);
    CREATE INDEX IF NOT EXISTS member_action_pair ON member_action_events(user_id,kind,recipient_id,created);
    CREATE INDEX IF NOT EXISTS member_action_expiry ON member_action_events(created);
    CREATE TABLE IF NOT EXISTS member_action_receipts (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id uuid NOT NULL,
      fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
      result text,
      created timestamptz NOT NULL DEFAULT now(),
      expires timestamptz NOT NULL DEFAULT now()+interval '7 days',
      CHECK(expires>created AND expires<=created+interval '7 days'),
      PRIMARY KEY(user_id,client_id));
    CREATE INDEX IF NOT EXISTS member_receipt_expiry ON member_action_receipts(expires);
    CREATE TABLE IF NOT EXISTS member_pair_cooldowns (
      user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires timestamptz NOT NULL,
      PRIMARY KEY(user_id,recipient_id));
    CREATE INDEX IF NOT EXISTS member_cooldown_expiry ON member_pair_cooldowns(expires);
    ALTER TABLE member_action_events ENABLE ROW LEVEL SECURITY;
    ALTER TABLE member_action_receipts ENABLE ROW LEVEL SECURITY;
    ALTER TABLE member_pair_cooldowns ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS own_rows ON member_action_events;
    -- Own action history is readable; private delivery counters are not actor data.
    CREATE POLICY own_rows ON member_action_events FOR SELECT TO fit_readers
      USING(user_id=public.fit_me() AND kind NOT IN ('reaction_notice','comment_delivery'));
    REVOKE ALL ON member_action_events FROM PUBLIC;
    GRANT SELECT ON member_action_events TO fit_readers;
    DROP POLICY IF EXISTS own_rows ON member_action_receipts;
    CREATE POLICY own_rows ON member_action_receipts FOR SELECT TO fit_readers USING(user_id=public.fit_me());
    DROP POLICY IF EXISTS own_rows ON member_pair_cooldowns;
    -- A recipient's decline changes this row: ordinary readers must not infer it.
    REVOKE ALL ON member_pair_cooldowns FROM PUBLIC,fit_readers;
    GRANT SELECT ON member_pair_cooldowns TO fit_all_readers;
    GRANT SELECT ON member_action_receipts TO fit_readers;
    DROP POLICY IF EXISTS all_rows ON member_action_events;
    CREATE POLICY all_rows ON member_action_events FOR SELECT TO fit_all_readers USING(true);
    DROP POLICY IF EXISTS all_rows ON member_action_receipts;
    CREATE POLICY all_rows ON member_action_receipts FOR SELECT TO fit_all_readers USING(true);
    DROP POLICY IF EXISTS all_rows ON member_pair_cooldowns;
    CREATE POLICY all_rows ON member_pair_cooldowns FOR SELECT TO fit_all_readers USING(true);
    """,

    # 135: index photo receipt references for activity/photo deletion and lookup.
    """
    CREATE INDEX IF NOT EXISTS photo_upload_receipts_activity ON photo_upload_receipts(activity_id);
    CREATE INDEX IF NOT EXISTS photo_upload_receipts_photo ON photo_upload_receipts(photo_id);
    """,

    # 136: challenge-created notices link directly to their challenge, without a feed post.
    """
    ALTER TABLE notifications ADD COLUMN group_challenge_id uuid
      REFERENCES group_challenges(id) ON DELETE CASCADE;
    ALTER TABLE notifications DROP CONSTRAINT notifications_group_fields;
    ALTER TABLE notifications ADD CONSTRAINT notifications_group_fields CHECK(
      (group_id IS NULL AND group_update_id IS NULL AND group_week_start IS NULL
        AND group_friend_invite_id IS NULL AND group_challenge_id IS NULL) OR
      (group_id IS NOT NULL AND (
        (kind='group_update' AND group_update_id IS NOT NULL AND group_week_start IS NULL
          AND group_friend_invite_id IS NULL AND group_challenge_id IS NULL) OR
        (kind='group_cheer' AND (group_update_id IS NOT NULL)<>(group_week_start IS NOT NULL)
          AND group_friend_invite_id IS NULL AND group_challenge_id IS NULL) OR
        (kind='group_monday_recap' AND group_update_id IS NULL AND group_week_start IS NOT NULL
          AND group_friend_invite_id IS NULL AND group_challenge_id IS NULL) OR
        (kind='group_invite' AND group_update_id IS NULL AND group_week_start IS NULL
          AND group_friend_invite_id IS NOT NULL AND group_challenge_id IS NULL) OR
        (kind='group_challenge' AND group_update_id IS NULL AND group_week_start IS NULL
          AND group_friend_invite_id IS NULL AND group_challenge_id IS NOT NULL))));
    ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK(
      kind IN ('friend_request','friend_accepted','group_invite','cheer','comment','dish_shared',
        'activity_ready','milestone','challenge_join','challenge_reminder','challenge_finished',
        'monthly_summary','report','signup_admin','group_update','group_cheer','group_monday_recap',
        'group_challenge') OR kind ~ '^monthly_summary:(month|year):[0-9]{4}(-[0-9]{2})?$'
        OR kind ~ '^streak_reminder:[0-9]{4}-[0-9]{2}-[0-9]{2}$') NOT VALID;
    CREATE UNIQUE INDEX notifications_group_challenge
      ON notifications(user_id,group_challenge_id) WHERE kind='group_challenge';
    """,

]


def migrate():
    bootstrap()
    with connect() as c:
        c.execute('CREATE TABLE IF NOT EXISTS schema_version (version int PRIMARY KEY, applied timestamptz NOT NULL DEFAULT now())')
        c.execute('LOCK TABLE schema_version')
        v = c.execute('SELECT coalesce(max(version), 0) AS v FROM schema_version').fetchone()['v']
        for i, stmt in enumerate(MIGRATIONS[v:], start=v + 1):
            c.execute(stmt)
            c.execute('INSERT INTO schema_version (version) VALUES (%s)', (i,))
        # new people and hand-entered activities default to this server's time zone (KINETTA_TZ / TZ)
        for table in ('profile', 'activities'):
            cur = c.execute("SELECT column_default FROM information_schema.columns WHERE table_name = %s AND column_name = 'tz'", (table,)).fetchone()
            if cur and cur['column_default'] and cur['column_default'].startswith(f"'{DEFAULT_TZ}'"): continue
            c.execute(sql.SQL('ALTER TABLE {} ALTER COLUMN tz SET DEFAULT {}').format(sql.Identifier(table), sql.Literal(DEFAULT_TZ)))
