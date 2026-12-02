"""Event/path decisions and workflow wiring; no GitHub mutations."""
import contextlib
import io
import json
import sys
import textwrap
import importlib.util
from itertools import product
from pathlib import Path
import unittest
from collections import Counter
import os
import subprocess
import tempfile
import re
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('ci_policy',ROOT/'dev/ci/policy.py')
policy=importlib.util.module_from_spec(spec);spec.loader.exec_module(policy)

def configured_roots(source):
    roots=[]
    for pattern in (
        r'\broot(?:Font)?\s*:\s*(\d+)',
        r'\broot\s*={1,2}\s*(\d+)',
        r'\bROOT\s*=\s*(\d+)',
        r"documentElement\.style\.fontSize\s*=\s*['\"](\d+)px",
    ):
        roots.extend(int(value) for value in re.findall(pattern,source))
    for values in re.findall(r'\broot\s+of\s*\[([^\]]+)\]',source):
        roots.extend(int(value) for value in re.findall(r'\d+',values))
    return roots


class CIPolicyTests(unittest.TestCase):
    def test_test_roots_stop_at_16_and_still_allow_15(self):
        self.assertEqual([root for root in configured_roots('root:15; root:16; ROOT=16') if root>16],[])
        self.assertEqual([root for root in configured_roots('root:17; rootFont:24; root==32; ROOT=20; documentElement.style.fontSize="18px"; for(const root of [15,16,32])') if root>16],[17,24,32,20,18,32])

        # Narrow exceptions: one Me card 20px case and one isolated Progress 24px case.
        large_text_test='dev/tests/profile_card_ui.cjs'
        self.assertEqual([root for root in configured_roots((ROOT/large_text_test).read_text()) if root>16],[20],
                         'the Me UI keeps one deliberate 20px root accessibility check')
        progress_large_text_test='dev/tests/progress_large_text_ui.cjs'
        self.assertEqual([root for root in configured_roots((ROOT/progress_large_text_test).read_text()) if root>16],[24],
                         'the isolated Progress sticky-header case deliberately checks 24px text')
        labels_test='dev/tests/readable_labels_ui.cjs'
        self.assertEqual([root for root in configured_roots((ROOT/labels_test).read_text()) if root>16],[24],
                         'assigned sign-up/People label regression deliberately checks 24px text')
        offenders=[]
        for path in (ROOT/'dev/tests').rglob('*'):
            if not path.is_file() or path.suffix not in {'.cjs','.js','.py','.sh'}:continue
            relative=path.relative_to(ROOT).as_posix()
            if relative=='dev/tests/test_ci_policy.py':continue
            large=[root for root in configured_roots(path.read_text()) if root>16 and not ((relative==large_text_test and root==20) or (relative==progress_large_text_test and root==24) or (relative==labels_test and root==24))]
            if large:offenders.append((relative,large))
        self.assertEqual(offenders,[],'test roots above 16 are out of scope for this app')

    def test_ready_native_paths_and_draft_skip(self):
        for path in ('mobile/ios/App/App.swift','app/static/style.css','dev/tests/native-ui/run.py','app/asset_build.py','.github/workflows/ios.yml','dev/ci/policy.py','dev/demo/friends.cjs','dev/demo/activity_detail.cjs','dev/demo/track_session.cjs','dev/tests/fixtures/interval_presets.json'):
            self.assertTrue(policy.native_needed('pull_request',{'pull_request':{'draft':False}},[path]))
            self.assertFalse(policy.native_needed('pull_request',{'pull_request':{'draft':True}},[path]))
        for paths in (['app/api_food.py'],['docs/ios.md'],['site/assets/site.css'],['dev/tests/test_social.py'],[]):
            self.assertFalse(policy.native_needed('pull_request',{'pull_request':{'draft':False}},paths))
        for event in ('schedule','workflow_dispatch','push'):self.assertTrue(policy.native_needed(event,{},[]))
        self.assertTrue(policy.native_needed('pull_request',{'pull_request':{'draft':False}},['docs/demo.md']*400+['app/static/app.js']))

    def test_real_git_diff_includes_renamed_fixture(self):
        with tempfile.TemporaryDirectory() as temp:
            folder=Path(temp)
            def git(*args):return subprocess.run(['git','-C',temp,*args],check=True,capture_output=True).stdout.decode().strip()
            git('init','-b','main');git('config','user.name','Demo');git('config','user.email','demo@example.invalid')
            (folder/'old.txt').write_text('fictional');git('add','.');git('commit','-m','Base');base=git('rev-parse','HEAD')
            (folder/'dev/tests/native-ui').mkdir(parents=True);git('mv','old.txt','dev/tests/native-ui/fixture.txt');git('commit','-m','Move fixture');head=git('rev-parse','HEAD')
            original=os.getcwd()
            try:
                os.chdir(temp);paths=policy.changed_paths({'pull_request':{'base':{'sha':base},'head':{'sha':head}}})
            finally:os.chdir(original)
            self.assertEqual(set(paths),{'old.txt','dev/tests/native-ui/fixture.txt'})
            self.assertTrue(policy.native_needed('pull_request',{'pull_request':{'draft':False}},paths))

    def test_store_draft_preview_is_bounded(self):
        ios=(ROOT/'.github/workflows/ios.yml').read_text()
        script=textwrap.dedent(ios.split("python3 - <<'PYCODE' >> \"$GITHUB_OUTPUT\"",1)[1].split('PYCODE',1)[0])
        cases=[(True,['mobile/appstore/README.md'],True,True),
               (True,['dev/tests/native-ui/appstore.cjs'],True,True),
               (True,['app/static/food.js'],False,False),
               (False,['mobile/appstore/README.md'],True,False),
               (True,['.github/workflows/ios.yml'],False,False),
               (False,['.github/workflows/ios.yml'],True,False),
               (False,['app/static/food.js'],False,False),
               (None,[],False,False)]
        for draft,paths,enabled,preview in cases:
            with self.subTest(draft=draft,paths=paths),tempfile.TemporaryDirectory() as temp:
                event=Path(temp)/'event.json';event.write_text(json.dumps({'pull_request':{'draft':draft}} if draft is not None else {}))
                output=io.StringIO();old_path=sys.path[:]
                try:
                    with patch.dict(os.environ,{'GITHUB_EVENT_PATH':str(event)}),patch.dict(sys.modules,{'policy':policy}),patch.object(policy,'changed_paths',return_value=paths),contextlib.redirect_stdout(output):
                        exec(compile(script,'store-preview-step','exec'),{})
                finally:sys.path[:]=old_path
                self.assertEqual(output.getvalue().splitlines(),['enabled='+str(enabled).lower(),'preview='+str(preview).lower()])
        self.assertIn("github.event.pull_request.draft && '[\"pro\"]'",ios)
        self.assertIn("if: matrix.device == 'pro' && needs.changes.outputs.store == 'true'",ios)

    def test_store_selector_handles_non_pr_events_with_real_policy(self):
        ios=(ROOT/'.github/workflows/ios.yml').read_text()
        script=textwrap.dedent(ios.split("python3 - <<'PYCODE' >> \"$GITHUB_OUTPUT\"",1)[1].split('PYCODE',1)[0])
        events={'push':{'ref':'refs/heads/main','before':'0'*40,'after':'1'*40},
                'workflow_dispatch':{'ref':'refs/heads/main','inputs':{}},
                'schedule':{'schedule':'0 14 * * *'}}
        for name,payload in events.items():
            with self.subTest(event=name),tempfile.TemporaryDirectory() as temp:
                event=Path(temp)/'event.json';event.write_text(json.dumps(payload))
                # Execute the workflow itself in a fresh process: changed_paths is the real import.
                result=subprocess.run([sys.executable,'-c',script],cwd=ROOT,
                                      env={**os.environ,'GITHUB_EVENT_NAME':name,'GITHUB_EVENT_PATH':str(event)},
                                      capture_output=True,text=True)
                self.assertEqual(result.returncode,0,result.stderr)
                self.assertEqual(result.stdout.splitlines(),['enabled=false','preview=false'])
                self.assertEqual(result.stderr,'')

    def test_workflow_event_guards_and_release_boundaries(self):
        for name in ('tests.yml','ios.yml','screenshots.yml','admin-ui.yml'):
            text=(ROOT/'.github/workflows'/name).read_text()
            self.assertIn('ready_for_review',text);self.assertIn('synchronize',text);self.assertIn('converted_to_draft',text)
            self.assertIn('github.event.pull_request.draft == false',text)
        tests=(ROOT/'.github/workflows/tests.yml').read_text()
        self.assertIn('group: tests-${{ github.ref }}',tests)
        self.assertIn("cancel-in-progress: ${{ github.event_name == 'pull_request' }}",tests)
        quick=tests.split('\n  quick:\n',1)[1].split('\n  backend:\n',1)[0]
        self.assertIn('github.event.pull_request.draft == true',quick);self.assertIn('dev/tests/run.sh --quick',quick)
        self.assertIn('timeout-minutes: 25',quick)
        self.assertNotIn('paths:',tests) # required full-suite workflow must run for every ready PR
        gate=tests.split('\n  tests:\n',1)[1].split('\n  spacing:\n',1)[0]
        self.assertIn('name: tests',gate)
        self.assertIn('if: always()',gate)
        self.assertIn('needs: [quick, changed-screen-map, backend, browser_shards, reviewer_integration, spacing]',gate)
        self.assertIn('for result in "$QUICK_RESULT" "$CHANGED_SCREEN_MAP_RESULT" "$BACKEND_RESULT" "$SPACING_RESULT"; do',gate)
        self.assertIn('test "$result" = success',gate)
        self.assertIn('case "$QUICK_RESULT" in success|skipped)',gate)
        self.assertIn('case "$result" in success|skipped)',gate)
        ios=(ROOT/'.github/workflows/ios.yml').read_text()
        self.assertIn('group: ios-${{ github.ref }}-${{ (github.event_name == \'schedule\' || github.event_name == \'workflow_dispatch\') && \'release\' || \'check\' }}',ios)
        self.assertIn('cancel-in-progress: ${{ github.event_name != \'schedule\' && github.event_name != \'workflow_dispatch\' }}',ios)
        for name,next_name in (('build','native-ui'),('native-ui','store-ui'),('store-ui','testflight')):
            job=ios.split(f'\n  {name}:\n',1)[1].split(f'\n  {next_name}:\n',1)[0]
            if name in ('build','store-ui'):
                self.assertIn("needs.changes.outputs.store == 'true'",job)
            else:
                self.assertIn('github.event.pull_request.draft == false',job)
        self.assertIn("native: ${{ steps.paths.outputs.native == 'true' || steps.store.outputs.preview == 'true' }}",ios)
        self.assertIn('python3 dev/ci/policy.py',ios)
        self.assertEqual(ios.count('npm run sync'),2) # unsigned and signed builds share stamping
        self.assertIn('RUN python -m app.asset_build app/static app/static',(ROOT/'Dockerfile').read_text())

    def test_draft_store_preview_preserves_native_gate(self):
        ios=(ROOT/'.github/workflows/ios.yml').read_text()
        def condition(name):
            job=ios.split(f'\n  {name}:\n',1)[1].split('\n    runs-on:',1)[0]
            expression=re.search(r'\n    if: (.*?)(?=\n    [^ ])',job+'\n    end:',re.S).group(1)
            return ' '.join(expression.removeprefix('>-').split())
        conditions={name:condition(name) for name in ('build','native-ui','store-ui')}
        for event,draft,native,store,release in product(
                ('pull_request','workflow_dispatch','schedule'),(True,False),
                ('true','false'),('true','false'),('0','1')):
            values={'github.event_name':event,'github.event.pull_request.draft':draft,
                    'needs.changes.outputs.native':native,'needs.changes.outputs.store':store,
                    'needs.changes.outputs.release':release}
            expected={'build':native=='true' and (event!='pull_request' or not draft or store=='true')
                      and (event!='schedule' or release=='1'),
                      'native-ui':native=='true' and (event!='pull_request' or not draft),
                      'store-ui':native==store=='true'}
            for name,condition_text in conditions.items():
                expression=condition_text.replace(' == false',' == False')
                expression=re.sub(r'needs\.[\w.-]+|github\.[\w.]+',
                                  lambda match:repr(values[match.group()]),expression)
                expression=expression.replace('&&',' and ').replace('||',' or ')
                self.assertEqual(eval(expression,{'__builtins__':{}},{}),expected[name],
                                 (name,event,draft,native,store,release))

    def test_homepage_waits_for_its_uploaded_artifact_before_deploy(self):
        pages=(ROOT/'.github/workflows/pages.yml').read_text()
        upload=pages.index('actions/upload-pages-artifact@v3')
        wait=pages.index('Wait for the current Pages artifact to be visible')
        deploy=pages.index('actions/deploy-pages@v4')
        self.assertLess(upload,wait)
        self.assertLess(wait,deploy)
        self.assertIn('actions: read',pages)
        self.assertIn('actions/runs/${GITHUB_RUN_ID}/artifacts',pages)
        self.assertIn('name: github-pages-${{ github.run_attempt }}',pages)
        self.assertIn('PAGES_ARTIFACT_NAME: github-pages-${{ github.run_attempt }}',pages)
        self.assertIn('name=os.environ["PAGES_ARTIFACT_NAME"]',pages)
        self.assertIn('len(matches)==1',pages)
        self.assertIn('artifact_name: github-pages-${{ github.run_attempt }}',pages)
        self.assertIn('for attempt in {1..10}',pages)
        self.assertIn('sleep 5',pages)

    def test_signing_requires_release_main_and_successful_required_jobs(self):
        ios=(ROOT/'.github/workflows/ios.yml').read_text()
        job=ios.split('\n  testflight:\n',1)[1].split('\n    runs-on:',1)[0]
        self.assertIn('needs: [changes, build, native-ui, compact-retry-gate, compact-retry, store-ui]',job)
        condition=re.search(r'\$\{\{(.*?)\}\}',job,re.S).group(1)
        condition=' '.join(condition.split())
        self.assertIn('!cancelled()',condition) # explicitly handle the optional skipped dependency
        self.assertIn("needs.changes.outputs.release == '1'",condition)
        self.assertIn("github.ref == 'refs/heads/main'",condition)
        # Evaluate the actual workflow expression's boolean/equality subset, without GitHub calls.
        # Unknown output values fail closed; only a disabled, skipped Store job is optional.
        statuses=('success','failure','cancelled','skipped')
        retries=('true','false','')
        for changes,build,native,store,retry_result,retry_enabled,enabled,release,ref,cancelled in product(
                statuses,statuses,statuses,statuses,statuses,retries,('true','false',''),('0','1'),
                ('refs/heads/main','refs/heads/topic'),(False,True)):
            values={'needs.changes.result':changes,'needs.build.result':build,
                    'needs.native-ui.result':native,'needs.store-ui.result':store,
                    'needs.compact-retry.result':retry_result,
                    'needs.compact-retry-gate.outputs.retry_compact':retry_enabled,
                    'needs.changes.outputs.store':enabled,'needs.changes.outputs.release':release,
                    'github.ref':ref}
            expression=condition.replace('!cancelled()',repr(not cancelled))
            expression=re.sub(r'needs\.[\w.-]+|github\.ref',lambda match:repr(values[match.group()]),expression)
            expression=expression.replace('&&',' and ').replace('||',' or ')
            actual=eval(expression,{'__builtins__':{}},{})
            native_passes=(native=='success' or (retry_enabled=='true' and retry_result=='success'))
            expected=(not cancelled and release=='1' and ref=='refs/heads/main' and
                      changes==build=='success' and native_passes and
                      ((enabled=='true' and store=='success') or (enabled=='false' and store=='skipped')))
            self.assertEqual(actual,expected,(values,cancelled))

    def test_simulator_runs_retry_once_and_only_pr_failures_are_quarantined(self):
        ios=(ROOT/'.github/workflows/ios.yml').read_text()
        native=ios.split('\n  native-ui:\n',1)[1].split('\n  compact-retry-gate:\n',1)[0]
        store=ios.split('\n  store-ui:\n',1)[1].split('\n  testflight:\n',1)[0]
        for job in (native,store):
            self.assertIn("continue-on-error: ${{ github.event_name == 'pull_request' }}",job)
            self.assertIn('continue-on-error: true',job)
            self.assertEqual(job.count('Retry '),1)
            self.assertIn('outcome == \'failure\'',job)
            self.assertEqual(job.count('run.py'),2)
        gate=ios.split('\n  compact-retry-gate:\n',1)[1].split('\n  compact-retry:\n',1)[0]
        self.assertIn('python3 dev/ci/compact_retry.py',gate)
        retry=ios.split('\n  compact-retry:\n',1)[1].split('\n  store-ui:\n',1)[0]
        self.assertEqual(retry.count('run.py'),1)
        self.assertNotIn('Retry ',retry)
        self.assertIn('Owner: Basil; expires 2026-11-22.',native)
        testflight=ios.split('\n  testflight:\n',1)[1].split('\n    runs-on:',1)[0]
        self.assertIn('needs.native-ui.result == \'success\'',testflight)
        self.assertIn('needs.store-ui.result == \'success\'',testflight)

    def test_tester_delivery_survives_the_skipped_store_job(self):
        # A bare output check carries an implicit success(), which a skipped upstream Store job turns false:
        # builds 2723 and 2752 uploaded but never reached testers. The beta job must state its own status check.
        ios=(ROOT/'.github/workflows/ios.yml').read_text()
        job=ios.split('\n  beta:\n',1)[1].split('\n    runs-on:',1)[0]
        self.assertIn('needs: [changes, testflight]',job)
        condition=' '.join(re.search(r'\$\{\{(.*?)\}\}',job,re.S).group(1).split())
        self.assertIn('!cancelled()',condition)
        self.assertIn("needs.testflight.result == 'success'",condition)
        self.assertIn("needs.testflight.outputs.uploaded == '1'",condition)


    def test_browser_shards_cover_every_existing_command_once(self):
        workflow=(ROOT/'.github/workflows/tests.yml').read_text()
        script=(ROOT/'dev/tests/run_browser_shard.sh').read_text()
        matrix=re.search(r'shard: \[([^]]+)\]',workflow)
        self.assertIsNotNone(matrix)
        shards=[value.strip() for value in matrix.group(1).split(',')]
        self.assertEqual(shards,[str(i) for i in range(1,len(shards)+1)])
        self.assertIn('run_browser_shard.sh',workflow)
        self.assertIn('needs: [quick, changed-screen-map, backend, browser_shards, reviewer_integration, spacing]',workflow)
        self.assertIn('always()',workflow)
        self.assertIn('run: dev/tests/run.sh',workflow)
        self.assertIn('KINETTA_PROJECT: kt-ci-shard-${{ matrix.shard }}',workflow)
        self.assertIn('KINETTA_JOURNEY_SHOTS: /tmp/kt-ci-shard-${{ matrix.shard }}-journey-shots',workflow)
        self.assertIn('COMPOSE_FILE: ${{ github.workspace }}/docker-compose.yml:${{ github.workspace }}/dev/tests/journeys-compose.yml',workflow)

        expected='''interval_voice_ui.cjs navigation_ui.cjs asset_cache_ui.cjs explore_fixture.py lazy_route_ui.cjs
explore_hints_ui.cjs progress_ui.cjs fitness_ui.cjs heatmap_ui.cjs profile_card_ui.cjs nutrition_ui.cjs nutrition_readout_ui.cjs sheet_motion_ui.cjs
track_home_ui.cjs activity_upload_ui.cjs track_review_recovery_ui.cjs top_chips_ui.cjs track_ready_map_ui.cjs activity_home_ui.cjs activity_home_ui.cjs activity_map_card_ui.cjs food_entry_ui.cjs
food_removal_ui.cjs food_memory_fixture.py food_memory_ui.cjs plan_ui.cjs activity_detail_ui.cjs
notification_edit_ui.cjs media_routes_ui.cjs lift_compact_ui.cjs lift_ui.cjs lift_lazy_route_ui.cjs recipes_compact_ui.cjs friends_ui.cjs
back_navigation_ui.cjs personal_notifications_ui.cjs notification_settings_ui.cjs recaps_ui.cjs public_card_ui.cjs
insights_fixture.py insights_ui.cjs goals_ui.cjs weight_progress_fixture.py weight_progress_ui.cjs
weight_progress_actions.cjs weight_progress_journeys.cjs weight_undo_ui.cjs
inline_reactions_fixture.py inline_reactions_ui.cjs inline_reactions_actions.cjs comments_sheet_states_ui.cjs member_limits_ui.cjs shell_ui.cjs kit_chart_ui.cjs
password_visibility_ui.cjs password_retry_ui.cjs signup_uniqueness_fixture.py signup_uniqueness_ui.cjs first_run_welcome_ui.cjs welcome_polish_ui.cjs
community_ui.cjs admin_features_fixture.py admin_features_ui.cjs feature_collection_fixture.py
feature_collection_ui.cjs groups_ui.cjs journeys_prepare.py journeys.cjs journeys.cjs links.cjs'''.split()
        self.assertEqual(Counter(expected),Counter(re.findall(r'(?:node|python3) dev/tests/([A-Za-z0-9_.-]+)',script)))

        shard=None
        owners={}
        for line in script.splitlines():
            stripped=line.strip()
            if re.fullmatch(r'[1-9]\d*\)',stripped):
                shard=stripped[:-1]
            elif stripped == ';;':
                shard=None
            for prefix in ('node dev/tests/','python3 dev/tests/'):
                if prefix in line and shard:
                    name=line.split(prefix,1)[1].split()[0]
                    owners.setdefault(name,set()).add(shard)
        self.assertEqual(len(owners),len(Counter(expected)))
        self.assertTrue(all(len(shards)==1 for shards in owners.values()),owners)
        self.assertEqual(owners['progress_ui.cjs'],{'4'},'move the measured long Progress UI group off shard 1')
        for name in ('weight_progress_fixture.py','weight_progress_ui.cjs','weight_progress_actions.cjs','weight_progress_journeys.cjs','weight_undo_ui.cjs','inline_reactions_fixture.py','inline_reactions_ui.cjs','inline_reactions_actions.cjs'):
            self.assertEqual(owners[name],{'1'},f'{name} balances shard 1 and keeps its fixture with its tests')

    def test_exact_workflow_duplicates_are_removed_and_ci_caches_are_pinned(self):
        run=(ROOT/'dev/tests/run.sh').read_text()
        tests=(ROOT/'.github/workflows/tests.yml').read_text()
        screenshots=(ROOT/'.github/workflows/screenshots.yml').read_text()
        admin=(ROOT/'.github/workflows/admin-ui.yml').read_text()
        shard=(ROOT/'dev/tests/run_browser_shard.sh').read_text()
        cache_action=(ROOT/'.github/actions/build-test-image/action.yml').read_text()

        self.assertIn('node dev/tests/test_spacing_geometry.cjs',run)
        self.assertNotIn('node dev/tests/test_spacing_geometry.cjs',tests)
        for name in ('test_admin_logins.js','test_admin_tools.js','test_temporary_login.js'):
            self.assertIn(f'node dev/tests/{name}',run)
            self.assertNotIn(f'node dev/tests/{name}',admin)
        self.assertIn('node dev/tests/navigation_ui.cjs',shard)
        self.assertNotIn('dev/tests/navigation_ui.cjs',screenshots)
        self.assertIn('dev/screenshots/take.js',screenshots)
        self.assertNotIn('/tmp/shots-tool/node_modules',screenshots)

        for workflow in (tests,screenshots):
            self.assertIn('npm ci --prefix dev/tests/browser',workflow)
            self.assertNotIn('npm install playwright',workflow)
        self.assertNotIn('~/.cache/ms-playwright',tests)
        self.assertIn('~/.cache/ms-playwright',screenshots)
        self.assertIn("hashFiles('dev/tests/browser/package-lock.json')",screenshots)
        self.assertNotIn('playwright install --with-deps chromium',tests)
        self.assertIn('playwright install --with-deps chromium',screenshots)
        self.assertEqual(tests.count('dev/tests/with_playwright.sh'),5)
        self.assertIn('cache-from: type=gha,scope=kinetta-${{ inputs.scope }}',cache_action)
        self.assertIn('cache-to: type=gha,scope=kinetta-${{ inputs.scope }},mode=max,ignore-error=true',cache_action)
        self.assertIn('load: true',cache_action)
        self.assertNotIn('up -d --build',tests+screenshots)

    def test_browser_tests_use_pinned_preinstalled_playwright_container(self):
        workflow=(ROOT/'.github/workflows/tests.yml').read_text()
        wrapper=(ROOT/'dev/tests/with_playwright.sh').read_text()
        self.assertIn('dev/tests/with_playwright.sh bash dev/tests/run_browser_shard.sh',workflow)
        self.assertIn('mcr.microsoft.com/playwright:v1.63.0-noble',wrapper)
        self.assertIn('--network host',wrapper)
        self.assertIn('--volume "$WORKSPACE:$WORKSPACE:rw"',wrapper)
        self.assertIn('--volume /tmp:/tmp:rw',wrapper)
        self.assertIn('--volume /var/run/docker.sock:/var/run/docker.sock',wrapper)
        self.assertIn('/usr/lib/docker/cli-plugins/docker-compose',wrapper)
        self.assertIn('/usr/libexec/docker/cli-plugins/docker-compose',wrapper)
        self.assertIn('package_version',wrapper)
        self.assertIn('for command in node npm python3 git docker',wrapper)
        self.assertIn('command -v "$command"',wrapper)
        self.assertIn('COMPOSE_FILE FEATURE_UI_SESSION',wrapper)
        self.assertIn('--env PLAYWRIGHT_BROWSERS_PATH=/ms-playwright',wrapper)
        self.assertIn('git -C /tmp config --global --add safe.directory "$PWD"',wrapper)
        self.assertNotIn('env |',wrapper)

if __name__=='__main__':unittest.main()
