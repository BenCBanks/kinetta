// Exercise the actual native client with a stand-in device and server. No real HealthKit data or network.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const DAY = 864e5, now = Date.now();
const workout = {id: '12345678-test-workout', workoutType: 'running', startDate: new Date(now - 20 * DAY).toISOString(),
  endDate: new Date(now - 20 * DAY + 1800000).toISOString(), duration: 1800, distance: 5000, calories: 300};
function device(background = null, push = null) {
  const saved = new Map(), queries = [], sent = [], events = {};
  const listen=(k,fn)=>{const previous=events[k];events[k]=(...args)=>{previous?.(...args);fn(...args);};};
  const ctx = {console, Date, Map, JSON, Error, Promise, URL, Event:class {}, setTimeout, clearTimeout,
    App: {me: {id: 1}, cache: new Map()}, route() {}, forgetKept() {}, discardRouteReads(unconfirm) { ctx.routeReadDiscards=(ctx.routeReadDiscards||0)+1;assert.equal(unconfirm,true); }, invalidate() {}, toast() {}, render() {},
    document: {documentElement: {}, addEventListener: listen},
    MutationObserver: class { observe() {} },
    json: (method, body) => ({method, body: JSON.stringify(body)}),
    window: {dispatchEvent(){}, addEventListener: listen, Capacitor: {isNativePlatform: () => true, Plugins: {
      Preferences: {get: async ({key}) => ({value: saved.get(key) ?? null}),
        set: async ({key, value}) => saved.set(key, value), remove: async ({key}) => saved.delete(key)},
      HealthPlugin: {isHealthAvailable: async () => ({available: true}), requestHealthPermissions: async () => {},
        queryWorkouts: async (q) => { queries.push(q); return ctx.query ? ctx.query(q) : {workouts: [workout]}; }},
      ...(push ? {KinettaPush: push} : {}),
      ...(background ? {KinettaHealthSync: background} : {}),
    }}},
    api: async (path, opts) => {
      if (path === '/api/login') return {token: 'new-login'};
      sent.push({who: ctx.App.me.id, ...JSON.parse(opts.body)});
      if (ctx.respond) return ctx.respond();
      return {added: 0, duplicates: 1, failed: 0, results: [{id: workout.id, result: 'duplicate'}]};
    },
  };
  ctx.readOwner=()=>JSON.stringify([ctx.client?.base,ctx.client?.token,ctx.App.me?.id]);
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('app/static/native.js', 'utf8') + '\nglobalThis.client = Native;', ctx);
  return {ctx, n: ctx.client, saved, queries, sent, events};
}
(async () => {
  await require('./native_push_consent.cjs')(device);
  const group='12345678-1234-4abc-8def-1234567890ab',challenge='abcdef01-2345-4abc-8def-1234567890ab';
  for(const [server,path,allowed] of [['https://example.test','/activity/42',true],['https://example.test','/activity/42?edit=1',true],['https://example.test','/activity/friends/42?edit=1',false],['https://example.test','/activity/42?edit=2',false],['https://example.test','/activity/42?edit=1&next=/me',false],['https://example.test','/activity/42?edit=1#other',false],['https://other.example.test','/activity/42?edit=1',false],['https://example.test','/routes/shared/42',false],['https://example.test','/add/fictional',true],['https://example.test','/track',true],['https://example.test','/notifications?summary=2026-11',true],['https://example.test','/notifications?year=2026',true],['https://example.test','/notifications?summary=2026',false],['https://example.test','/notifications?year=2026-11',false],['https://example.test','/notifications?summary=2026-13',false],['https://example.test','/notifications?year=0000',false],['https://example.test','/notifications?month=2026-11',false],['https://example.test','/notifications?summary=2026-11&year=2026',false],['https://example.test','/groups/invites/23',true],['https://example.test',`/groups/${group}`,true],['https://example.test',`/groups/${group}/challenges/${challenge}`,true],['https://example.test','/groups/invites/0',false],['https://example.test','/groups/not-a-uuid',false],['https://example.test',`/groups/${group}/challenges/not-a-uuid`,false],['https://other.example.test','/routes/shared/42',false],['https://example.test','//elsewhere.test',false]]) {
    const opened=[],messages=[],linkPush={takePending:async()=>({url:path,server}),status:async()=>({allowed:false}),addListener(){}};
    const link=device(null,linkPush);await link.n.ready;link.n.base='https://example.test';link.n.token='fictional-native-session';link.ctx.go=p=>opened.push(p);link.ctx.toast=m=>messages.push(m);
    link.n.syncPush();await link.n.pushNavigationReady;assert.equal(opened.length,allowed?1:0,'shared link path/server allowlist');if(allowed)assert.equal(opened[0],path);
  }
  // A tap while the app is already running arrives through notificationOpened, not takePending at launch.
  let pendingUrl=`/groups/${group}`;const runningEvents={},runningPush={takePending:async()=>({url:pendingUrl,server:'https://example.test'}),status:async()=>({allowed:false}),addListener:(name,fn)=>{runningEvents[name]=fn;}};
  const running=device(null,runningPush),runningOpened=[];await running.n.ready;running.n.base='https://example.test';running.n.token='fictional-native-session';running.ctx.go=p=>runningOpened.push(p);
  running.n.syncPush();await running.n.pushNavigationReady;assert.deepEqual(runningOpened,[pendingUrl],'cold start opens a pending group route');
  pendingUrl='/groups/invites/23';runningEvents.notificationOpened();await running.n.pushNavigationReady;
  assert.deepEqual(runningOpened,[`/groups/${group}`,pendingUrl],'running app opens a group invitation tap');
  const registrations = [], pushEvents = {};
  const push = {status: async () => ({allowed: true, denied: false}),
    register: async () => ({token: 'ab'.repeat(32), environment: 'production'}),
    unregister: async () => registrations.push('unregister'), takePending: async () => ({url: ''}),
    addListener: (name, fn) => {pushEvents[name] = fn;}};
  const pushDevice = device(null, push);await pushDevice.n.ready;
  pushDevice.n.base = 'https://example.test';pushDevice.n.token = 'native-session';
  pushDevice.ctx.api = async (path, opts) => {registrations.push({path, method: opts.method, body: opts.body});return {ok: true};};
  await pushDevice.n.enablePush();
  assert.equal(registrations[0].path, '/api/push/ios');
  assert.equal(JSON.parse(registrations[0].body).environment, 'production');
  assert.equal((await pushDevice.n.pushStatus()).enabled, true);
  pushDevice.ctx.App.me = {id: 2};
  assert.equal((await pushDevice.n.pushStatus()).enabled, false, 'device consent belongs to the selected account');
  await pushDevice.n.disconnectPush();
  assert.equal(registrations[1].method, 'DELETE');
  assert.equal(pushDevice.saved.has('push.owner'), false);
  assert.equal(registrations[2], 'unregister');
  let finishRegister;
  push.register = () => new Promise(resolve => { finishRegister = resolve; });
  const pendingPush = pushDevice.n.enablePush();
  while (!finishRegister) await new Promise(r => setTimeout(r, 0));
  pushDevice.ctx.App.me = {id: 3};
  finishRegister({token: 'ab'.repeat(32), environment: 'production'});
  await assert.rejects(pendingPush, /account changed/);
  assert.equal(registrations.length, 3, 'late registration cannot bind a device to a different account');
  // Logging out and back in to the same account turns alerts back on by itself; Turn off on purpose is remembered.
  const tick = () => new Promise(resolve => setTimeout(resolve, 20));
  push.register = async () => ({token: 'cd'.repeat(32), environment: 'production'});
  pushDevice.ctx.App.me = {id: 4};
  await pushDevice.n.enablePush();
  await pushDevice.n.disconnectPush({signedOut: true});
  assert.equal((await pushDevice.n.pushStatus()).enabled, false);
  pushDevice.n.syncPush(); await tick();
  assert.equal((await pushDevice.n.pushStatus()).enabled, true, 'same account after logging back in: alerts on again');
  await pushDevice.n.disconnectPush({forget: true});
  pushDevice.n.syncPush(); await tick();
  assert.equal((await pushDevice.n.pushStatus()).enabled, false, 'turned off on purpose stays off');
  pushDevice.ctx.App.me = {id: 5}; await pushDevice.n.enablePush(); await pushDevice.n.disconnectPush({signedOut: true});
  pushDevice.ctx.App.me = {id: 6}; pushDevice.n.syncPush(); await tick();
  assert.equal((await pushDevice.n.pushStatus()).enabled, false, 'a different account does not inherit alerts');
  // the app icon's number follows the unread count and clears at zero, without repeating the same number
  const badges = []; push.setBadge = async ({count}) => badges.push(count);
  pushDevice.n.setBadge(3); pushDevice.n.setBadge(3); pushDevice.n.setBadge(0);
  await tick(); assert.deepEqual(badges, [3, 0]);
  // The new invitation's device-local choice is scoped to server+account, never its token.
  const invitationOwner = JSON.stringify([pushDevice.n.base, 6]);
  await pushDevice.n.writePushInvitation({asks:1,lastAsked:123,done:false}, invitationOwner);
  assert.equal((await pushDevice.n.readPushInvitation()).asks,1);
  pushDevice.ctx.App.me={id:7};assert.equal(await pushDevice.n.readPushInvitation(),null);
  await assert.rejects(pushDevice.n.writePushInvitation({asks:2},invitationOwner),/Account changed/);
  pushDevice.ctx.App.me={id:6};assert.equal((await pushDevice.n.readPushInvitation()).asks,1);
  pushDevice.n.base='https://other.example.test';assert.equal(await pushDevice.n.readPushInvitation(),null);
  // Waiting for an automatic push check cannot turn an old Enable tap into a new account's permission prompt.
  let releaseStatus, permissionRequests=0;
  const racing=device(null,{status:()=>new Promise(r=>releaseStatus=r),register:async()=>{permissionRequests++;return {};},takePending:async()=>({url:''}),addListener(){},unregister:async()=>{}});
  await racing.n.ready;racing.n.base='https://example.test';racing.n.token='first-login';racing.n.syncPush();
  while (!releaseStatus) await new Promise(r => setTimeout(r, 0));
  const waitingEnable=racing.n.enablePush();racing.ctx.App.me={id:2};racing.n.token='second-login';releaseStatus({allowed:false});
  await assert.rejects(waitingEnable,/account changed/);assert.equal(permissionRequests,0,'old tap never prompts Apple for the new account');
  // APNs callbacks rebind a changed token immediately, once, without another Apple registration request.
  const changedEvents = {}, posts = [], order = [];
  let currentToken = 'fa'.repeat(32), appleCalls = 0, holdStatus = null;
  const changedPush = {status: async () => holdStatus ? new Promise(r => {holdStatus = r;}) : ({allowed:true}),
    register: async () => {appleCalls++;order.push('register');return {token:currentToken,environment:'production'};},
    takePending: async () => {order.push('open');return {url:''};}, unregister:async()=>{},
    addListener:(name, fn) => {changedEvents[name]=fn;}};
  const changedDevice=device(null,changedPush);await changedDevice.n.ready;
  const changed=changedDevice.n;changed.base='https://example.test';changed.token='fictional-login';changed.appBuild='801';
  changedDevice.saved.set('push.wanted',JSON.stringify([changed.base,1]));
  changedDevice.ctx.api=async(path,opts)=>{posts.push({path,method:opts.method,body:opts.body,who:changedDevice.ctx.App.me.id});return {};};
  changed.syncPush();await changed.pushNavigationReady;
  assert.equal(posts.length,1);assert.equal(appleCalls,1);assert.deepEqual(order,['register','open']);
  assert.equal(changedDevice.saved.get('push.build.'+encodeURIComponent(JSON.stringify([changed.base,1]))),'801');
  changed.syncPush();await changed.pushNavigationReady;assert.equal(appleCalls,1,'normal page opens remain throttled');
  currentToken='fb'.repeat(32);
  changedEvents.tokenChanged({token:currentToken,environment:'production'});
  changedEvents.tokenChanged({token:currentToken,environment:'production'});await tick();
  assert.equal(posts.length,2,'new token posts once inside the minute');assert.equal(appleCalls,1,'event uses the token directly');
  changed.appBuild='802';changed.syncPush();await changed.pushNavigationReady;
  assert.equal(appleCalls,2,'changed build bypasses the minute limit');assert.equal(posts.length,3);
  changedEvents.tokenChanged({token:currentToken,environment:'production'});await tick();assert.equal(posts.length,3);
  changedEvents.tokenChanged({token:'fc'.repeat(32),environment:'production',revision:2});
  changedEvents.tokenChanged({token:'fa'.repeat(32),environment:'production',revision:1});await tick();
  assert.equal(posts.length,4,'a retained old token cannot overwrite a newer callback');
  assert.equal(JSON.parse(posts.at(-1).body).token,'fc'.repeat(32));
  // Delayed permission callbacks, a new server/account and an explicit Turn off never inherit the old request.
  holdStatus=true;changedEvents.tokenChanged({token:'fc'.repeat(32),environment:'production'});
  while(typeof holdStatus!=='function')await tick();
  changedDevice.ctx.App.me={id:2};changed.token='other-login';holdStatus({allowed:true});holdStatus=null;await tick();
  assert.equal(posts.length,4,'late token callback cannot register another account');
  changedEvents.tokenChanged({token:'fd'.repeat(32),environment:'production'});await tick();assert.equal(posts.length,4);
  changedDevice.ctx.App.me={id:1};changed.token='fictional-login';changed.base='https://other.example.test';
  changedEvents.tokenChanged({token:'fd'.repeat(32),environment:'production'});await tick();assert.equal(posts.length,4);
  changed.base='https://example.test';await changed.disconnectPush({forget:true});const afterOff=posts.length;
  changedEvents.tokenChanged({token:'fe'.repeat(32),environment:'production'});await tick();assert.equal(posts.length,afterOff);
  const d = device(); await d.n.ready; d.n.base = 'https://example.test'; d.n.token = 'first';
  // Exercise setup against the actual account-bound native preferences, not a
  // fixture that only posts Health workouts to the API or stubs healthOn=false.
  Object.assign(d.ctx,{navigator:{userAgent:'iPhone'},matchMedia:()=>({matches:false}),svg:()=>'',esc:String,pendingEmail:()=>false,foodUser:()=>false});
  d.ctx.window.navigator={};
  const setupSource=fs.readFileSync('app/static/pages.js','utf8'),setupStart=setupSource.indexOf('function getStarted(');
  vm.runInContext(setupSource.slice(setupStart,setupSource.indexOf('\nroute(',setupStart)),d.ctx);
  const checklist=async()=>d.ctx.getStarted(await d.n.anyHealthOn(),true);
  assert.match(await checklist(),/href="\/track\/health"/,'unconnected account still gets the optional step');
  d.saved.set('health.on', '1');
  assert.equal(await d.n.healthOn(), false, 'legacy device consent is not inherited');
  await d.n.connectAppleHealth();
  assert.equal(await d.n.anyHealthOn(),true,'completed native setup persists for the current account');
  assert.match(await checklist(),/Connect to the Health app<span class="vh">, done/);
  assert.doesNotMatch(await checklist(),/href="\/track\/health"/,'completed setup is a non-actionable done row');
  d.ctx.respond = () => ({added: 0, duplicates: 0, failed: 1, results: [{id: workout.id, result: 'failed'}]});
  await assert.rejects(d.n.syncHealth({days: 365}), /retried/);
  assert.equal(d.saved.has('health.last'), false, 'partial failure does not advance cursor');
  const failedFrom = +d.saved.get('health.retryFrom');
  assert.ok(failedFrom < now - 364 * DAY, 'failed history stays queued');
  assert.match((await d.n.healthStatus()).error, /retried/);
  d.ctx.respond = () => { throw new Error('Offline test'); };
  await assert.rejects(d.n.syncHealth(), /Offline/);
  assert.equal(+d.saved.get('health.retryFrom'), failedFrom);
  assert.match((await d.n.healthStatus()).error, /Offline/);
  delete d.ctx.respond; d.queries.length = 0;
  await d.n.syncHealth();
  assert.equal(Date.parse(d.queries[0].startDate), failedFrom, 'automatic retry includes failed year import');
  assert.ok(+d.saved.get('health.last') >= now);
  assert.equal(d.saved.has('health.retryFrom'), false);
  assert.equal((await d.n.healthStatus()).error, undefined);
  assert.doesNotMatch(await checklist(),/href="\/track\/health"/,'successful workout import keeps setup complete');
  d.ctx.App.me={id:2};
  assert.match(await checklist(),/href="\/track\/health"/,'another account never inherits device setup');
  d.ctx.App.me={id:1};
  assert.doesNotMatch(await checklist(),/href="\/track\/health"/,'returning account reads its persistent setup');

  d.ctx.query = () => ({workouts: [workout], errors: {route: 'read failed'}});
  const cursor = d.saved.get('health.last'), uploads = d.sent.length;
  await assert.rejects(d.n.syncHealth(), /Some workout details couldn’t sync/);
  assert.equal(d.saved.get('health.last'), cursor);
  assert.equal(d.sent.length, uploads, 'partial plugin reads are retried before summary is stored');
  delete d.ctx.query;
  d.ctx.respond = () => ({added: 0, duplicates: 0, failed: 0, results: []});
  await assert.rejects(d.n.syncHealth(), /confirm every workout/);
  assert.equal(d.saved.get('health.last'), cursor);
  delete d.ctx.respond;

  await d.n.forget();
  assert.ok(d.ctx.routeReadDiscards,'native sign-out discards pending early reads');
  assert.equal(d.n.healthProgress, '', 'sign-out clears visible progress as well as stored account status');
  assert.equal(d.saved.get('health.on'),'1','sign-out preserves the account opt-in');
  assert.equal(await d.n.healthOn(),false,'sign-out pauses all uploaders');
  d.ctx.App.me = {id: 2}; d.n.token = 'second';
  assert.equal(await d.n.syncHealth(), null, 'new account cannot inherit consent');
  await d.n.connectHealth(); d.n.base = 'https://other.example.test';
  assert.equal(await d.n.healthOn(), false, 'another server cannot inherit consent');

  d.n.base = 'https://example.test';
  let release, started;
  const entered = new Promise((r) => { started = r; });
  d.ctx.query = () => { started(); return new Promise((r) => { release = r; }); };
  const pending = d.n.syncHealth(); await entered;
  const statusBeforeStop=d.saved.get('health.status');const stopped = d.n.forget(); release({workouts: [workout]});
  await assert.rejects(pending, /account changed/); await stopped;
  assert.equal(d.n.token, null);
  assert.equal(d.saved.get('health.status'),statusBeforeStop,'cancelled sync cannot overwrite retained prior status');

  const calls = [], bg = device({
    connect: async (opts) => calls.push(['connect', opts]),
    disconnect: async () => calls.push(['disconnect']),
    retry: async () => calls.push(['retry']),
    status: async (opts) => ({enabled: true, pending: 2, owner: opts.owner}),
  });
  await bg.n.ready; bg.n.base = 'https://example.test'; bg.n.token = 'native-token';
  await bg.n.connectHealth();
  await bg.n.enableBackground();
  assert.equal(calls[0][0], 'connect');
  assert.equal(calls[0][1].server, 'https://example.test');
  assert.equal(calls[0][1].token, 'native-token');
  assert.equal(calls[0][1].owner, JSON.stringify(['https://example.test', 1]));
  assert.equal((await bg.n.backgroundStatus()).pending, 2);
  await bg.n.syncHealth();
  assert.ok(calls.some((x) => x[0] === 'retry'), 'foreground sync also wakes the durable native queue');
  bg.ctx.App.me = {id: 2};
  assert.equal(await bg.n.backgroundStatus(), null, 'native queue status is not inherited by another account');
  bg.ctx.App.me = {id: 1};
  await bg.n.forget();
  assert.equal(calls.at(-1)[0], 'disconnect', 'logout cancels native queue before clearing login');
  assert.equal(bg.n.token, null);

  const unavailable = device({connect: async () => { throw new Error('Capability missing'); },
    disconnect: async () => {}, retry: async () => {}, status: async () => { throw new Error('Locked'); }});
  await unavailable.n.ready; unavailable.n.base = 'https://example.test'; unavailable.n.token = 'token';
  await unavailable.n.connectHealth();
  await unavailable.n.syncHealth();
  assert.ok(unavailable.sent.length, 'background setup failure leaves foreground import available');
  assert.equal((await unavailable.n.backgroundStatus()).enabled, false);

  const cannotStop = device({disconnect: async () => { throw new Error('Unlock required'); }});
  await cannotStop.n.ready; cannotStop.n.base = 'https://example.test'; cannotStop.n.token = 'first';
  await assert.rejects(cannotStop.n.login('https://second.example.test', 'test', 'password'), /Unlock|unlock/);
  assert.equal(cannotStop.ctx.routeReadDiscards,1,'native sign-in discards reads before even a failed disconnect');
  assert.equal(cannotStop.n.base, 'https://example.test', 'failed native disconnect prevents account/server replacement');
  assert.equal(cannotStop.n.token, 'first');
  const independent=device({disconnect:async()=>{throw Error('native stop failure');}});await independent.n.ready;
  independent.n.base='https://example.test';independent.n.token='token';await independent.n.connectHealth();
  independent.n.stopFoodHealth=async()=>{throw Error('food stop failure');};
  await independent.n.disconnectHealth();assert(!independent.saved.has('health.on'));assert(!independent.saved.has('health.owner'),'failed food stop cannot bypass workout key cleanup');
  const paused=device({disconnect:async()=>{}});await paused.n.ready;paused.n.base='https://example.test';paused.n.token='token';await paused.n.connectHealth();
  await paused.n.pauseHealth();assert.equal(paused.saved.get('health.on'),'1');assert.equal(await paused.n.healthOn(),false);paused.n.autoSync=()=>{};paused.n.resumeHealth();assert.equal(await paused.n.healthOn(),true,'failed account deletion resumes preserved setup');
  const refreshed = [], permissions = [];
  const rich = device({connect: async () => {}, disconnect: async () => {},
    requestPermissions: async () => permissions.push('explicit'),
    refresh: async (opts) => refreshed.push(opts)});
  await rich.n.ready; rich.n.base = 'https://example.test'; rich.n.token = 'rich';
  await rich.n.connectHealth();
  assert.equal(permissions.length, 1, 'additional Health permission is requested on explicit connect');
  rich.ctx.query = () => ({workouts: [{...workout, steps: 6000}]});
  rich.ctx.respond = () => ({added:0, duplicates:1, updated:1, failed:0, results:[{id:workout.id, result:'duplicate', details_updated:true}]});
  const details = await rich.n.syncHealth();
  assert.ok(details.updated > 0, 'detail updates survive legacy duplicate acknowledgements');
  assert.equal(refreshed.length, 1);
  assert.equal(refreshed[0].owner, JSON.stringify(['https://example.test', 1]));
  assert.equal(permissions.length, 1, 'automatic sync never prompts for permissions');
  assert.ok(rich.queries.every((q) => q.includeSteps && q.includeRoute && q.includeHeartRate));
  assert.equal(rich.sent[0].workouts[0].steps, 6000);
  rich.ctx.App.me = {id:2};
  assert.equal(await rich.n.syncHealth(), null);
  assert.equal(refreshed.length, 1, 'account without consent cannot refresh another account queue');
  // The presentation refresh must keep the legacy single-request category set and order intact.
  const legacyHealth=device();await legacyHealth.n.ready;legacyHealth.n.base='https://example.test';legacyHealth.n.token='legacy';
  const requested=[];legacyHealth.ctx.window.Capacitor.Plugins.HealthPlugin.requestHealthPermissions=async value=>requested.push(value);
  await legacyHealth.n.connectHealth();
  assert.deepEqual(JSON.parse(JSON.stringify(requested)),[{permissions:['READ_WORKOUTS','READ_HEART_RATE','READ_ROUTE','READ_DISTANCE','READ_ACTIVE_CALORIES','READ_STEPS']}],
    'one explicit HealthKit request keeps its existing categories and order');
  // Returning from Done must not await background delivery or the first import.
  let permissionCalls = 0, legacyCalls = 0, settingsCalls = 0;
  const stuck = device({requestPermissions: async (...args) => { permissionCalls++; assert.deepEqual(args,[],'the combined native permission request still receives no additional category arguments'); },
    connect: () => new Promise(() => {}), retry: async () => {}, status: async () => ({enabled:false}), disconnect: async () => {}});
  await stuck.n.ready; stuck.n.base = 'https://example.test'; stuck.n.token = 'test-token';
  stuck.n.healthBackgroundTimeout = 5; stuck.n.lastAuto = Date.now();
  stuck.ctx.window.Capacitor.Plugins.HealthPlugin.requestHealthPermissions = async () => { legacyCalls++; };
  stuck.ctx.window.Capacitor.Plugins.HealthPlugin.openAppleHealthSettings = async () => { settingsCalls++; };
  const firstConnect = stuck.n.connectHealth(), secondConnect = stuck.n.connectHealth();
  assert.equal(firstConnect, secondConnect, 'double tap joins one connection');
  await Promise.race([firstConnect, new Promise((_, reject) => setTimeout(() => reject(new Error('Connect waited for background callback')), 100))]);
  assert.equal(permissionCalls, 1, 'one combined permission request');
  assert.equal(legacyCalls, 0, 'no second Health sheet from legacy plugin');
  assert.equal(await stuck.n.healthOn(), true);
  assert.equal(stuck.n.lastAuto, 0, 'pre-connect auto-sync cannot delay first import');
  await stuck.n.openHealthSettings(); assert.equal(settingsCalls, 1); assert.equal(permissionCalls, 1, 'manage access does not re-request permissions');
  stuck.n.healthTimeout = 5;
  stuck.ctx.query = () => new Promise(() => {});
  await assert.rejects(stuck.n.syncHealth(), /taking too long/);
  assert.equal(stuck.n.syncing, null, 'timed out sync releases busy state');
  assert.equal(stuck.saved.has('health.last'), false, 'timeout cannot advance cursor');
  delete stuck.ctx.query;
  await stuck.n.syncHealth(); assert.ok(stuck.saved.has('health.last'), 'retry remains usable');
  let finishPermissions;
  const slow = device({requestPermissions: () => new Promise(r => { finishPermissions = r; })});
  await slow.n.ready; slow.n.base = 'https://example.test'; slow.n.token = 'slow-token'; slow.n.healthPermissionTimeout = 5;
  await assert.rejects(slow.n.connectHealth(), /has not finished/);
  finishPermissions(); await Promise.resolve(); await Promise.resolve();
  assert.equal(await slow.n.healthOn(), false, 'late permission callback cannot enable a timed-out connection');
  let finishAvailability;
  const changing = device(); await changing.n.ready;
  changing.n.base = 'https://example.test'; changing.n.token = 'first-account';
  changing.ctx.window.Capacitor.Plugins.HealthPlugin.isHealthAvailable = () => new Promise(r => { finishAvailability = r; });
  const connecting = changing.n.connectHealth();
  await changing.n.disconnectHealth(); changing.ctx.App.me = {id:2};
  finishAvailability({available:true});
  await assert.rejects(connecting, /account changed/);
  assert.equal(changing.n.healthProgress, '', 'late availability cannot repopulate another account’s progress');
  const throttled=device();await throttled.n.ready;throttled.n.base='https://example.test';throttled.n.token='token';await throttled.n.connectHealth();await throttled.n.syncHealth();const count=throttled.queries.length;throttled.n.autoSync({foreground:true});await Promise.resolve();assert.equal(throttled.queries.length,count,'a render after completed import cannot start another full sync');
  console.log('native sync: consent, history retry, offline, incomplete reads/acks and in-flight logout passed');
})().catch((e) => { console.error(e); process.exitCode = 1; });
