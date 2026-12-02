"""Upgrade the latest-main schema with challenge-linked bell notices."""
from contextlib import contextmanager
import unittest
import uuid
from unittest.mock import patch
import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo
from psycopg.rows import dict_row
from app import db


class GroupChallengeNoticeUpgrade(unittest.TestCase):
    def test_latest_main_schema_upgrades_with_existing_notice_guards(self):
        name='zz_test_group_notice_upgrade_'+uuid.uuid4().hex[:8]
        admin=db._conninfo('postgres',db.secret('POSTGRES_PASSWORD'))
        migrations=db.MIGRATIONS
        migration=len(migrations)-1
        self.assertTrue(migrations[migration].strip().startswith('ALTER TABLE notifications ADD COLUMN group_challenge_id uuid'))
        created_readers_role=False
        with psycopg.connect(admin,autocommit=True) as c:
            c.execute(sql.SQL('CREATE DATABASE {} OWNER fit_app').format(sql.Identifier(name)))
        try:
            with psycopg.connect(make_conninfo(admin,dbname=name),autocommit=True) as c:
                # Roles are initialized by the app, not by the migration history under test.
                if not c.execute("SELECT 1 FROM pg_roles WHERE rolname='fit_readers'").fetchone():
                    c.execute('CREATE ROLE fit_readers NOLOGIN')
                    c.execute('GRANT fit_readers TO fit_app WITH ADMIN OPTION')
                    created_readers_role=True
                c.execute('ALTER SCHEMA public OWNER TO fit_app')
                c.execute('REVOKE ALL ON SCHEMA public FROM PUBLIC')
                c.execute('GRANT USAGE ON SCHEMA public TO fit_readers')
                c.execute('CREATE EXTENSION postgis');c.execute('CREATE EXTENSION citext')
            @contextmanager
            def connect():
                with psycopg.connect(make_conninfo(db.CONNINFO,dbname=name),row_factory=dict_row) as c:yield c
            with patch.object(db,'connect',connect),patch.object(db,'bootstrap'):
                with patch.object(db,'MIGRATIONS',migrations[:migration]):db.migrate()
                with connect() as c:
                    self.assertEqual(c.execute('SELECT max(version) v FROM schema_version').fetchone()['v'],migration)
                db.migrate()
                db.migrate()
                with connect() as c:
                    self.assertEqual(c.execute('SELECT max(version) v FROM schema_version').fetchone()['v'],len(migrations))
                    self.assertTrue(c.execute("SELECT relrowsecurity FROM pg_class WHERE oid='notifications'::regclass").fetchone()['relrowsecurity'])
                    self.assertEqual(c.execute("SELECT count(*) n FROM pg_constraint WHERE conrelid='notifications'::regclass AND conname IN ('notifications_group_fields','notifications_kind_check')").fetchone()['n'],2)
                    self.assertTrue(c.execute("SELECT has_column_privilege('fit_readers','notifications','group_challenge_id','SELECT')").fetchone()['has_column_privilege'])
                    uid=c.execute("INSERT INTO users(login,name) VALUES(%s,'Fictional Member') RETURNING id",('zz_test_group_upgrade_'+uuid.uuid4().hex[:8],)).fetchone()['id']
                    kinds=('friend_request','friend_accepted','group_invite','cheer','comment','dish_shared',
                        'activity_ready','milestone','challenge_join','challenge_reminder','challenge_finished',
                        'monthly_summary','report','signup_admin','group_update','group_cheer','group_monday_recap',
                        'monthly_summary:month:2026-12','monthly_summary:year:2026','streak_reminder:2026-12-01')
                    for kind in kinds:c.execute("INSERT INTO notifications(user_id,actor_id,kind) VALUES(%s,%s,%s)",(uid,uid,kind))
                    with self.assertRaises(psycopg.errors.CheckViolation),c.transaction():
                        c.execute("INSERT INTO notifications(user_id,actor_id,kind) VALUES(%s,%s,'unsupported_notice')",(uid,uid))
        finally:
            with psycopg.connect(admin,autocommit=True) as c:
                c.execute(sql.SQL('DROP DATABASE {} WITH (FORCE)').format(sql.Identifier(name)))
                if created_readers_role:c.execute('DROP ROLE fit_readers')


unittest.main()
