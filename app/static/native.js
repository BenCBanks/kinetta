// Kinetta phone app — the iPhone app's extra parts (2026-10-11). In a browser this file does nothing.
// The iPhone app (mobile/) shows these same pages from inside the app, so they aren't on the server's address: every
// request goes to the server the person chose at login, with their login token in a header instead of a cookie.
// Apple Health: Me > Apple Health asks for permission, then workouts (with heart rate and route) are sent to the server
// when the app opens and whenever it comes back to the front. The server stores each one once (api_health.py).
'use strict';
const Native = (() => {
  const C = window.Capacitor, on = !!(C && C.isNativePlatform && C.isNativePlatform());
  if (on) document.documentElement?.classList?.add('native');   // CSS hook: status-bar strip in the iPhone app
  const P = on ? C.Plugins : {}, prefs = P.Preferences, health = P.HealthPlugin, background = P.KinettaHealthSync;
  const get = async (key) => (await prefs.get({key})).value;
  const put = (key, value) => (value == null ? prefs.remove({key}) : prefs.set({key, value: String(value)}));
  const N = {on, base: '', token: null, server: 'https://login.kinetta.app'};
  // Bound device callbacks too: a missing HealthKit callback must not leave the UI asking forever.
  N.healthTimeout = 45000;
  N.healthPermissionTimeout = 120000;
  N.healthBackgroundTimeout = 10000;
  N.healthCall = (promise, message, ms = N.healthTimeout) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    Promise.resolve(promise).then(resolve, reject).finally(() => clearTimeout(timer));
  });
  N.healthProgress = '';
  const progress = (text) => { N.healthProgress = text; if (N.onHealthProgress) N.onHealthProgress(text); N.onWorkoutStatus?.(); };
  // the server and login token live in the app's own settings (Capacitor Preferences), which iOS doesn't clear the way it
  // can clear a web view's storage when the phone runs low on space
  N.ready = on ? (async () => { N.base = (await get('server')) || ''; N.token = await get('token'); try {const info=await P.App?.getInfo?.();if(info?.version)N.appVersion=info.version+(info.build?' ('+info.build+')':'');N.appBuild=info?.build||'';}catch(_){/* Older builds can omit version metadata. */} })().catch(() => {}) : Promise.resolve();
  // no ↑ ↓ ✓ bar above the keyboard (2026-10-13, Ben): every text box here has its own send / save button. Only the app can
  // hide it (@capacitor/keyboard); Safari and the Home Screen version always show it.
  if (on && P.Keyboard) P.Keyboard.setAccessoryBarVisible({isVisible: false}).catch(() => {});
  // A light tap under the finger (2026-10-16, Ben: Cheers should buzz). The iPhone app uses the Taptic Engine
  // (NativeHaptics.swift); Android browsers vibrate briefly; Safari has neither, so nothing happens there.
  N.haptic = (kind = 'light') => {
    try {
      if (on && P.KinettaHaptics) P.KinettaHaptics.tap({kind}).catch(() => {});
      else if (navigator.vibrate) navigator.vibrate(kind === 'success' ? [12, 40, 12] : 10);
    } catch (x) { /* never let a buzz break a tap */ }
  };
  // A new achievement uses the existing UIKit success feedback. Keep this iPhone-only so a web visit never vibrates.
  N.achievementLevelUp = () => {
    try {
      if (!on || C.getPlatform?.() !== 'ios' || typeof P.KinettaHaptics?.tap !== 'function') return false;
      Promise.resolve(P.KinettaHaptics.tap({kind: 'success'})).catch(() => {});
      return true;
    } catch (x) { return false; }
  };
  // Signing in to Garmin inside the app (NativeWebSignIn.swift): Apple's sheet closes on a kinetta:// address and hands
  // it back here. Older app builds don't have it and fall back to Safari.
  N.signInSheet = on && !!P.KinettaWebSignIn;
  N.webSignIn = (url) => P.KinettaWebSignIn.open({url});
  N.activityShareSupported = on && !!P.KinettaActivityShare;
  N.shareActivityPicture = (image, destination, url = null, caption = null) => P.KinettaActivityShare.share({image, destination, ...(url ? {url} : {}), ...(caption ? {caption} : {})});
  N.copyActivityPicture = (image) => P.KinettaActivityShare.copyToClipboard({image});
  N.saveActivityPicture = (image) => P.KinettaActivityShare.saveToPhotos({image});
  N.keepScreenAwake = (enabled) => P.KinettaActivityShare?.keepAwake?.({enabled}) || Promise.resolve();
  N.stopActivityShare = () => P.KinettaActivityShare?.cancel?.() || Promise.resolve();
  N.headers = () => ({...(N.token?{Authorization:'Bearer '+N.token}:{}),...(on&&N.appVersion?{'X-Kinetta-Version':N.appVersion}:{})});
  N.address = (v) => { v = (v || '').trim().replace(/\/+$/, ''); return !v ? '' : /^https?:\/\//i.test(v) ? v : 'https://' + v; };
  // Logging in and creating an account (#232 E) both end the previous account's background work first, then keep the
  // new login token in the app's own settings.
  const signIn = async (server, path, body) => {
    discardRouteReads(true);
    await N.stopStravaImport();
    if (typeof Track !== 'undefined' && App.me) await Track.leave();
    await N.stopActivityShare();N.clearPictures();
    N.pauseFoodEntry?.();
    await N.disconnectPush();
    const stopped=await N.disconnectHealth({preserve:true});
    if(stopped.some(r=>r.status==='rejected'))throw new Error('Health uploads are still stopping. Unlock your phone and try logging in again.');
    N.base = N.address(server); if (!N.base) throw new Error("Enter your Kinetta server's address.");
    const r = await api(path, json('POST', {...body, app: true}));
    if(r.password_change_required){App.me=null;App.cache.clear();forgetKept();N.token=null;await put('token',null);await put('server',N.base);return r;}
    if (!r.token) throw new Error('Your account could not be created. Try again in a minute.');
    App.me = null; App.cache.clear(); forgetKept();
    N.token = r.token; N.healthPaused=false; await put('server', N.base); await put('token', N.token);
    N.enableStravaImport();
    return r;
  };
  N.login = (server, login, password) => signIn(server, '/api/login', {login, password});
  N.signup = (body) => signIn(N.base || N.server, '/api/signup', body);
  // before anyone has logged in on this phone, sign-up, the waitlist and Forgot password talk to the hosted server
  N.preLogin = () => { if (on && !N.base) N.base = N.server; };
  // photos (app.js pimg): private blobs belong to one server/login, including in-flight loads.
  const pics = new Map();let pictureOwner=null,pictureJobs=new WeakMap();
  N.clearPictures=()=>{
    for(const item of pics.values()){item.controller.abort();if(item.url)URL.revokeObjectURL(item.url);}
    pics.clear();pictureJobs=new WeakMap();pictureOwner=readOwner();
  };
  const picture=(path,owner)=>{
    let item=pics.get(path);
    if(!item){
      item={controller:new AbortController(),url:null};pics.set(path,item);
      item.promise=fetch(N.base+path,{credentials:'omit',cache:'no-store',headers:N.headers(),signal:item.controller.signal})
        .then(r=>r.ok?r.blob():Promise.reject(new Error(r.status)))
        .then(blob=>{if(owner!==readOwner()||pics.get(path)!==item||item.controller.signal.aborted)throw Error('Account changed');item.url=URL.createObjectURL(blob);return item.url;})
        .catch(error=>{if(pics.get(path)===item)pics.delete(path);throw error;});
    }
    return item.promise;
  };
  const fill = () => {
    const owner=readOwner();if(pictureOwner!==owner)N.clearPictures();
    for(const im of document.querySelectorAll('img[data-asrc]')){
      const path=im.dataset.asrc,stamp={};pictureJobs.set(im,stamp);im.removeAttribute('data-asrc');
      const current=()=>owner===readOwner()&&im.isConnected&&pictureJobs.get(im)===stamp;
      picture(path,owner).then(url=>{if(current())im.src=url;},()=>{if(current())im.dispatchEvent(new Event('error'));});
    }
  };
  if(on)new MutationObserver(fill).observe(document.documentElement,{childList:true,subtree:true});
  N.forget = async ({deleted=false}={}) => {
    discardRouteReads(true);
    // Disable binding synchronously before any cleanup yields. A native failure
    // must never retain the web token or abort the remaining local sign-out.
    const tasks=[N.stopStravaImport()];N.token=null;
    try { N.clearPictures(); } catch (_) { /* Continue revoking all local state. */ }
    if(typeof Track!=='undefined'&&App.me)tasks.push(Promise.resolve().then(()=>Track.leave()));
    if(on){
      for(const cleanup of [()=>N.stopActivityShare(),()=>N.stopFoodEntry({clear:true}),()=>N.disconnectPush({signedOut:true}),()=>N.disconnectHealth({preserve:!deleted,clearFoodState:deleted}),()=>put('token',null)])tasks.push(Promise.resolve().then(cleanup));
    }
    await Promise.allSettled(tasks.map(p=>N.healthCall(p,'Local sign-out cleanup is waiting.',1000)));
  };

  // Session plumbing only: no browser UI, archive bytes or file paths enter JS.
  const stravaImport=P.KinettaStravaImport;
  let stravaBinding=null,stravaTask=null,stravaEpoch=0,stravaDisabled=false,stravaStopTask=null;
  N.stopStravaImport=()=>{
    stravaDisabled=true;stravaEpoch++;stravaBinding=null;
    if(stravaStopTask)return stravaStopTask;
    const task=Promise.resolve().then(()=>stravaImport?.stop());
    return stravaStopTask=task.finally(()=>{stravaStopTask=null;});
  };
  // Only a completed explicit sign-in can re-enable the adapter. Auto-sync and
  // sessionNeeded callbacks cannot reopen a binding during/after sign-out.
  N.enableStravaImport=()=>{stravaDisabled=false;stravaEpoch++;stravaBinding=null;};
  N.bindStravaImport=()=>{
    if(stravaDisabled||!stravaImport||!App.me||!N.token)return Promise.resolve();
    const scope=JSON.stringify([N.base,App.me.id,N.token]),epoch=stravaEpoch;
    if(stravaBinding===scope)return stravaImport.resume();
    if(stravaTask)return stravaTask;
    const data={server:N.base,userID:App.me.id,login:App.me.login,token:N.token};
    return stravaTask=Promise.resolve(stravaImport.bind(data)).then(async()=>{
      if(stravaDisabled||epoch!==stravaEpoch||scope!==JSON.stringify([N.base,App.me?.id,N.token])){
        // The transition already owns cancellation; a stale callback must not
        // supersede its stop or cancel a newer account's successful bind.
        if(!stravaDisabled&&epoch===stravaEpoch)await N.stopStravaImport();
        throw new Error('The account changed.');
      }
      stravaBinding=scope;
    }).finally(()=>{stravaTask=null;});
  };
  N.pickStravaArchive=async()=>{if(stravaDisabled)throw new Error('Sign in again before choosing an archive.');if(!stravaImport)throw new Error('Install the latest Kinetta iPhone app.');await N.bindStravaImport();return stravaImport.pick();};
  N.reviewStravaArchive=async()=>{if(stravaDisabled)throw new Error('Sign in again before reviewing an archive.');await N.bindStravaImport();return stravaImport?.review();};
  N.stravaImportStatus=async()=>{if(stravaDisabled)throw new Error('Sign in again before viewing an archive.');await N.bindStravaImport();return stravaImport?.status();};
  if(stravaImport)stravaImport.addListener('sessionNeeded',()=>{stravaBinding=null;N.bindStravaImport().catch(()=>{});});

  // ---------- Native iPhone notifications ----------
  const push = P.KinettaPush;
  let pushTask = null, pushEnableTask = null, pushTokenTask = Promise.resolve(), pushStopping = false, pushPosted = null, pushPostedAt = 0, pushTokenRevision = 0, pushPostTask = Promise.resolve(), pushAccount = null, pushAt = 0, pushAllowed = null;
  const pushOwner = () => App.me && JSON.stringify([N.base, App.me.id]);
  N.pushSupported = !!push;
  N.pushEntryBlocked = false;
  N.pushNavigationReady = Promise.resolve();
  // Keep native taps on routes the server emits or the app supports. Group challenge pages use UUIDs.
  const PUSH_PATH = /^\/(activity\/[1-9]\d*\?edit=1|activity(?:\/(?:friends\/)?\d+)?|track|notifications\?(?:summary=(?!0000)[0-9]{4}-(?:0[1-9]|1[0-2])|year=(?!0000)[0-9]{4})|me\/(friends|people|milestones)|food\/cook\/\d+|add\/[\w-]{1,40}|card\/[A-Za-z0-9_-]{1,60}|challenge\/[A-Za-z0-9_-]{1,60}|me\/challenges(?:\/[A-Za-z0-9_-]{1,60})?|groups\/invites\/[1-9]\d*|groups\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}(?:\/challenges\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})?)$/;
  N.readPushInvitation = async () => {
    const account = pushOwner();
    if (!account) return null;
    const saved = await get('push.invitation.' + encodeURIComponent(account));
    if (account !== pushOwner()) return null;
    try { return JSON.parse(saved || 'null'); } catch { return null; }
  };
  N.writePushInvitation = async (choice, account) => {
    if (!account || account !== pushOwner()) throw new Error('Account changed.');
    await put('push.invitation.' + encodeURIComponent(account), JSON.stringify(choice));
  };
  N.openPushSettings = async ({enable = false} = {}) => {
    const account = pushOwner(), token = N.token;
    if (!push?.openSettings) throw new Error('Open iPhone Settings, then Kinetta → Notifications.');
    if (enable && account) await put('push.wanted', account);
    if (account !== pushOwner() || token !== N.token) throw new Error('Account changed.');
    pushAt = 0;
    await push.openSettings();
  };
  N.pushStatus = async () => {
    if (!push) return {supported: false};
    const status = await push.status();
    return {...status, supported: true, enabled: status.allowed && (await get('push.owner')) === pushOwner()};
  };
  const pushBuildKey = account => 'push.build.' + encodeURIComponent(account);
  const postPushDevice = (device, account, token, changed = false) => {
    pushTokenRevision = Math.max(pushTokenRevision, device.revision || 0);
    return pushPostTask = pushPostTask.catch(() => {}).then(async () => {
      if (device.revision && device.revision < pushTokenRevision) return;
      if (pushStopping || account !== pushOwner() || token !== N.token) throw new Error('Notification registration stopped because the account changed.');
      const stamp = JSON.stringify([account, token, device.token, device.environment, N.appBuild]);
      if (stamp === pushPosted && (changed || Date.now() - pushPostedAt < 60000)) return;
      await api('/api/push/ios', json('POST', {token:device.token, environment:device.environment}));
      if (account !== pushOwner() || token !== N.token) return;
      pushPosted = stamp; pushPostedAt = Date.now();
      await put('push.owner', account); await put('push.wanted', account);
      if (N.appBuild) await put(pushBuildKey(account), N.appBuild);
    });
  };
  N.registerPush = async (request = false) => {
    const account = pushOwner(), token = N.token;
    if (!push || !account || !token) throw new Error('Log in to the iPhone app to enable notifications.');
    const device = await N.healthCall(push.register({request}), 'Apple notification registration timed out.', request ? 120000 : 20000);
    await postPushDevice(device, account, token);
  };
  N.enablePush = () => pushEnableTask || (pushEnableTask = (async () => {
    const account = pushOwner(), token = N.token;
    if (pushTask) await pushTask;
    await pushTokenTask;
    if (!account || account !== pushOwner() || token !== N.token) throw new Error('Notification registration stopped because the account changed.');
    pushTask = N.registerPush(true);
    try { await pushTask; } finally { pushTask = null; }
  })().finally(() => { pushEnableTask = null; }));
  // forget: turned off on purpose. Logging out (or in again) keeps the wish, so the same account gets alerts back.
  N.disconnectPush = async ({signedOut = false, forget = false} = {}) => {
    if (!push) return;
    pushStopping = true;
    try {
      // Finish any registration before removing it, so a late response cannot re-register the old login.
      if (pushEnableTask) await pushEnableTask.catch(() => {});
      if (pushTask) await pushTask.catch(() => {});
      await pushTokenTask;
      if (N.token) {
        try { await api('/api/push/ios', {method: 'DELETE'}); }
        catch (e) { if (!signedOut && e.status !== 401) throw e; }
      }
      await put('push.owner', null); if (forget) await put('push.wanted', null); pushAccount = null; pushAt = 0;
      await push.unregister();
    } finally { pushStopping = false; pushPosted = null; pushPostedAt = 0; }
  };
  const openPush = async () => {
    if (!push || !App.me) return;
    const account = pushOwner();
    const {url, externalEntry, server} = await push.takePending();
    if (account !== pushOwner()) return;
    if (url || externalEntry) { N.pushEntryBlocked = true; window.dispatchEvent(new Event('kinetta:external-entry')); }
    if (server) {
      let same=false;try{same=new URL(server).origin===new URL(N.base).origin;}catch(_){}
      if(!same){toast('This link belongs to another Kinetta server. Sign in there to open it.');return;}
    }
    if (account === pushOwner() && PUSH_PATH.test(url)) {
      if(/^\/activity\/[1-9]\d*\?edit=1$/.test(url)&&typeof closeActivityEditor==='function'&&!closeActivityEditor(()=>{if(account===pushOwner())go(url);}))return;
      go(url);
    }
  };
  N.syncPush = () => {
    if (!push || !App.me || !N.token || pushStopping) return;
    const account = pushOwner(), token = N.token;
    if (pushTask) return;
    pushTask = (async () => {
      await N.ready;
      const changedBuild = N.appBuild && (await get(pushBuildKey(account))) !== N.appBuild;
      if (account !== pushOwner() || token !== N.token || pushStopping) return;
      const st = await N.pushStatus();
      if (account !== pushOwner() || token !== N.token || pushStopping) return;
      // A Settings permission change must be seen even within the registration throttle.
      const permissionChanged = st.allowed !== pushAllowed; pushAllowed = st.allowed;
      if (!changedBuild && !permissionChanged && pushAccount === account && Date.now() - pushAt < 60000) return;
      pushAccount = account; pushAt = Date.now();
      const wanted = st.enabled || (await get('push.wanted')) === account;
      if (account === pushOwner() && token === N.token && st.allowed && wanted) await N.registerPush();
    })().catch(() => { pushAt = 0; }).finally(() => { pushTask = null; });
    // First registration after an update precedes handling a notification or updating its badge.
    N.pushNavigationReady = pushTask.then(() => account === pushOwner() && token === N.token ? openPush() : null).catch(() => {});
  };
  // the number on the app icon: the unread count, so reading them under the bell clears it
  let badgeShown = null;
  N.setBadge = (n) => { if (!push || !push.setBadge || n === badgeShown) return; const account=pushOwner(), token=N.token; badgeShown = n; Promise.resolve(pushTask).then(() => { if(account===pushOwner() && token===N.token)return push.setBadge({count:n}); badgeShown=null; }).catch(() => { badgeShown = null; }); };
  if (push) {
    push.addListener('tokenChanged', device => {
      pushTokenRevision = Math.max(pushTokenRevision, device.revision || 0);
      const account = pushOwner(), token = N.token;
      if (!account || !token || pushStopping) return;
      // Unsolicited APNs changes bypass only the minute throttle, never account consent or an in-flight post.
      const busy = pushTask;
      pushTokenTask = pushTokenTask.then(async () => {
        if (busy) await busy;
        const wanted = await get('push.wanted');
        if (account !== pushOwner() || token !== N.token || wanted !== account || pushStopping) return;
        const st = await push.status();
        if (st.allowed) await postPushDevice(device, account, token, true);
      }).catch(() => { pushAt = 0; });
    });
    const external = () => { N.pushEntryBlocked = true; window.dispatchEvent(new Event('kinetta:external-entry')); };
    push.addListener('externalEntryOpened', external);
    push.addListener('notificationOpened', () => {
      external();
      if (pushTask) N.pushNavigationReady = pushTask.then(openPush).catch(() => {});
      else N.syncPush();
    });
    const back = () => { N.syncPush(); if (typeof Social !== 'undefined') { Social.at = 0; Social.refresh(); } };
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', () => { if (document.hidden) N.pushEntryBlocked = false; else back(); });
  }

  // ---------- Apple Health ----------
  const ASK = ['READ_WORKOUTS', 'READ_HEART_RATE', 'READ_ROUTE', 'READ_DISTANCE', 'READ_ACTIVE_CALORIES', 'READ_STEPS'];
  const DAY = 864e5, FIRST_DAYS = 30, OVERLAP_DAYS = 3;
  // Consent belongs to this account on this server. Old device-wide opt-ins need a fresh connection.
  const owner = () => App.me && JSON.stringify([N.base, App.me.id]);
  let generation = 0;
  // Resting Energy has its own explicit device/account opt-in; workout permissions remain unchanged.
  N.restingSupported = !!(on && background?.restingEnergy && background?.requestRestingPermissions);
  let restingGeneration = 0;
  N.restingOn = async () => N.restingSupported && !N.healthPaused && !!owner() && (await get('health.resting.owner')) === owner();
  N.connectRestingEnergy = () => N.restingConnecting || (N.restingConnecting = (async () => {
    if (!N.restingSupported) throw new Error('Install the latest Kinetta iPhone build to connect Resting Energy.');
    N.healthPaused=false;
    const account=owner(),token=N.token,version=restingGeneration;
    if (!account) throw new Error('Sign in before connecting Resting Energy.');
    await N.healthCall(background.requestRestingPermissions(), 'Finish the Health permission screen, then try again.', N.healthPermissionTimeout);
    if(account!==owner() || token!==N.token || version!==restingGeneration) throw new Error('Resting energy setup stopped because the account changed.');
    // Completion means the permission screen closed, not that Apple disclosed read permission.
    await put('health.resting.owner',account);
    if(account!==owner() || token!==N.token || version!==restingGeneration) { await put('health.resting.owner',null);throw new Error('The account changed.'); }
    N.lastResting=0;
  })().finally(()=>{N.restingConnecting=null;}));
  N.stopRestingEnergy = async () => {
    restingGeneration++;N.lastResting=0;
    await put('health.resting.owner',null);
    if(N.restingSyncing) await N.restingSyncing.catch(()=>{});
  };
  N.syncRestingEnergy = () => N.restingSyncing || (N.restingSyncing = (async () => {
    if(!App.me || App.me.resting_source!=='apple_health' || !(await N.restingOn())) return null;
    const account=owner(),token=N.token,version=restingGeneration,zone=App.me.tz;
    const guard=()=>{if(account!==owner() || token!==N.token || version!==restingGeneration || App.me?.resting_source!=='apple_health' || zone!==App.me?.tz) throw new Error('Resting energy sync stopped because the account or settings changed.');};
    const data=await N.healthCall(background.restingEnergy({tz:zone}), 'Resting energy did not respond. Unlock your phone and try again.');
    guard();
    if(data?.tz!==zone || !Array.isArray(data.days) || !data.observed_at) throw new Error('The Health app returned an incomplete resting-energy result.');
    const res=await N.healthCall(api('/api/health/resting',json('POST',data)), 'Resting energy could not be uploaded. Sync again when online.');
    guard();
    if(!res?.ok || res.received!==data.days.length || !Array.isArray(res.days) || !data.days.every(r=>res.days.includes(r.day))) throw new Error('Kinetta did not confirm the resting-energy sync. Try again.');
    invalidate('/api/food');invalidate('/api/health/resting');return {days:res.received};
  })().finally(()=>{N.restingSyncing=null;}));
  N.autoRestingEnergy = () => {
    if(!on || App.me?.resting_source!=='apple_health' || Date.now()-(N.lastResting||0)<600000) return;
    N.lastResting=Date.now();N.syncRestingEnergy().then(s=>{if(s?.days && location.pathname==='/food')render();}).catch(()=>{N.lastResting=0;});
  };
  N.anyHealthOn=async()=>N.on&&((await N.healthOn())||(await N.foodHealthOn('weight'))||(await N.foodHealthOn('nutrition'))||(await N.restingOn()));
  N.healthOn = async () => on && !N.healthPaused && !!owner() && (await get('health.owner')) === owner() && (await get('health.on')) === '1';
  N.healthStatus = async () => { try { return await N.healthOn() ? JSON.parse(await get('health.status')) : null; } catch (e) { return null; } };
  N.backgroundStatus = async () => {
    if (!background || !(await N.healthOn())) return null;
    try { return await N.healthCall(background.status({owner: owner()}), 'Health status is taking too long. Try again.', 10000); }
    catch (e) { return {enabled: false, error: 'Background sync status is unavailable. Open Kinetta to sync.'}; }
  };
  N.enableBackground = () => N.backgroundConnecting || (N.backgroundConnecting = (async () => {
    const account = owner(), token = N.token, base = N.base, version = generation;
    if (background && await N.healthOn()) {
      if (account !== owner() || token !== N.token || version !== generation) return;
      try { await N.healthCall(background.connect({server: base, owner: account, token}), 'Background sync did not respond. Foreground sync is still available.', N.healthBackgroundTimeout); }
      catch (e) { /* Native status retains the background error; keep foreground recovery available. */ }
    }
  })().finally(() => { N.backgroundConnecting = null; }));
  N.connectHealth = () => N.connecting || (N.connecting = (async () => {
    N.healthPaused=false;
    const account = owner(), version = generation;
    if (!(await N.healthCall(health.isHealthAvailable(), 'The Health app did not respond. Please try again.')).available) throw new Error("The Health app isn't available on this device.");
    if (!account || account !== owner() || version !== generation) throw new Error('Health connection stopped because the account changed.');
    progress('Choose what Kinetta can read in the Health app, then tap Done.');
    // Older shells retain their original permission API; new builds use one combined native request.
    await N.healthCall(background?.requestPermissions ? background.requestPermissions() : health.requestHealthPermissions({permissions: ASK}),
      'Health setup has not finished. Close the Health permission screen, then try Connect again.', N.healthPermissionTimeout);
    if (!account || account !== owner() || version !== generation) throw new Error('Log in before connecting to the Health app.');
    await put('health.owner', account);
    if (account !== owner() || version !== generation) throw new Error('Health connection stopped because the account changed.');
    await put('health.on', '1');
    N.lastAuto = 0; // A pre-connection auto-sync must not suppress the first import for ten minutes.
    progress('Health sync is enabled. Your first import runs separately.');
    if(typeof FeatureUsage!=='undefined')void FeatureUsage.event('health_setup');
    // Permission completion is independent of background delivery and a potentially large first import.
    N.enableBackground().catch(() => {});
  })().finally(() => { N.connecting = null; }));
  // One Connect for Apple Health (Ben, 2026-10-24: three permission rounds were clunky). Apple's single screen now lists
  // workouts, heart rate, routes, weight and resting energy together (HealthBackgroundSync.swift), so the weight step
  // that follows asks Apple nothing new. Weight reading is switched on with workouts; resting energy is only permitted
  // here and used once someone picks Apple Health resting calories in Nutrition. Writing food to Health stays separate.
  N.connectAppleHealth = async () => {
    await N.connectHealth();
    if (foodHealth && !(await N.foodHealthOn('weight'))) { try { await N.connectFoodHealth('weight'); } catch (e) { /* workouts are connected; weight can be retried on the Health page */ } }
  };
  N.pauseHealth = ({clearFoodState=false}={}) => {
    N.healthPaused=true;generation++;restingGeneration++;N.lastAuto=0;N.lastResting=0;
    // Each native stop starts even when another plugin rejects or never calls back.
    const jobs=[Promise.resolve().then(()=>N.stopFoodHealth({preserve:true,clear:clearFoodState}))];
    if(background)jobs.push(Promise.resolve().then(()=>background.disconnect()));
    return Promise.allSettled(jobs.map(p=>N.healthCall(p,'Health stop is waiting.',1000)));
  };
  N.pauseSession=()=>{N.pauseFoodEntry?.();return N.pauseHealth();};
  N.resumeHealth = () => {N.resumeFoodEntry?.();N.healthPaused=false;N.lastAuto=0;N.lastResting=0;N.lastFoodHealth=0;N.autoSync();};
  N.disconnectHealth = async ({preserve=false,clearFoodState=false}={}) => {
    const stopping=N.pauseHealth({clearFoodState});progress('');N.onHealthProgress=null;
    const tasks=[stopping];
    if(!preserve&&on){
      for(const key of ['health.on','health.owner','health.last','health.retryFrom','health.status','health.resting.owner','health.food.weight','health.food.nutrition'])tasks.push(Promise.resolve().then(()=>put(key,null)));
    }
    const result=await Promise.allSettled(tasks.map(p=>N.healthCall(p,'Health disconnect is waiting.',1000)));
    // Return individual native failures so account replacement can require a stop acknowledgement.
    return [...result,...(result[0]?.status==='fulfilled'?result[0].value:[])];
  };
  N.openHealthSettings = async () => {
    // Re-requesting decided read permissions cannot reopen Apple's switches.
    await N.healthCall(health.openAppleHealthSettings(), 'Settings did not open. Use Health → your profile → Apps → Kinetta.');
  };
  // The plugin's workout -> what POST /api/health/workouts takes
  const shape = (w) => ({id: w.id, type: w.workoutType || 'other', start: w.startDate, end: w.endDate, duration_s: w.duration,
    distance_m: w.distance || null, calories: w.calories || null, steps: w.steps ?? null, source: w.sourceName || null,
    route: (w.route || []).map((p) => ({t: p.timestamp, lat: p.lat, lng: p.lng, alt: p.alt ?? null})),
    heart_rate: (w.heartRate || []).filter((h) => h.bpm > 20 && h.bpm < 260).map((h) => ({t: h.timestamp, bpm: h.bpm}))});
  // Keep the entire attempted range until every workout is acknowledged. This also retries failed history imports.
  N.syncHealth = ({days} = {}) => N.syncing || (N.syncing = (async () => {
    if (!App.me || !(await N.healthOn())) return null;
    const account = owner(), token = N.token, version = generation;
    const guard = () => { if (version !== generation || account !== owner() || token !== N.token) throw new Error('Sync stopped because the account changed.'); };
    const last = +(await get('health.last')) || 0, retry = +(await get('health.retryFrom')) || 0, to = Date.now();
    const requested = days ? to - days * DAY : last ? last - OVERLAP_DAYS * DAY : to - FIRST_DAYS * DAY;
    const from = retry ? Math.min(retry, requested) : requested;
    const previous = await N.healthStatus();
    const sum = {added: 0, duplicates: 0, updated: 0, failed: 0};
    progress('Reading recent workouts from the Health app…');
    guard(); await put('health.retryFrom', from);
    try {
      if (background) {
        await N.enableBackground(); guard();
        if (background.refresh) await N.healthCall(background.refresh({owner: account, start: new Date(from).toISOString(), end: new Date(to).toISOString()}), 'Health detail refresh did not respond. Try Sync now again.');
        else await background.retry().catch(() => {});
        guard();
      }
      for (let a = from; a < to; a += 7 * DAY) {
        guard();
        progress(`Reading workouts: ${Math.min(Math.ceil((a - from) / DAY) + 7, Math.ceil((to - from) / DAY))} of ${Math.ceil((to - from) / DAY)} days…`);
        const r = await N.healthCall(health.queryWorkouts({startDate: new Date(a).toISOString(), endDate: new Date(Math.min(a + 7 * DAY, to)).toISOString(),
          includeHeartRate: true, includeRoute: true, includeSteps: true}), 'The Health app is taking too long to read workouts. Keep your phone unlocked and try Sync now.');
        guard();
        if (r.errors && Object.keys(r.errors).length) throw new Error('Some workout details couldn’t sync. Unlock your iPhone and try again.');
        const ws = (r.workouts || []).filter((w) => w.id && w.duration > 0).map(shape);
        for (let i = 0; i < ws.length; i += 10) {
          guard();
          progress(`Importing workouts… ${sum.added} new, ${sum.duplicates} already here.`);
          const res = await N.healthCall(api('/api/health/workouts', json('POST', {workouts: ws.slice(i, i + 10)})), 'The workout upload took too long. Sync now will safely retry it.');
          guard();
          // A missing or incomplete acknowledgement must never move the sync date forward.
          if (!res || !Array.isArray(res.results) || !ws.slice(i, i + 10).every((w) => res.results.some((x) => x.id === w.id && ['added', 'duplicate', 'failed'].includes(x.result))))
            throw new Error('Kinetta did not confirm every workout. Please try again.');
          for (const k in sum) sum[k] += res[k] || 0;
          if (res.results.some((x) => x.result === 'failed')) sum.failed = Math.max(1, sum.failed);
        }
      }
      guard();
      if (sum.failed) throw new Error(`${sum.failed} workout${sum.failed > 1 ? 's' : ''} could not be imported. They will be retried on the next sync.`);
      await put('health.last', to);
      await put('health.retryFrom', null);
      await put('health.status', JSON.stringify({...sum, at: new Date(to).toISOString(), last_success_at: new Date(to).toISOString()}));
      progress(sum.added || sum.updated ? 'Import complete.' : 'No new readable workouts. If you expected some, check Kinetta’s access in the Health app.');
      return sum;
    } catch (e) {
      if (version === generation && account === owner()) progress(e.message || 'Sync paused. Try again.');
      if (version === generation && account === owner() && token === N.token)
        await put('health.status', JSON.stringify({...sum, at: new Date(to).toISOString(), last_success_at: previous?.last_success_at || null, error: e.message || 'Sync failed. Please try again.'}));
      throw e;
    } finally {
      if(account===owner()&&token===N.token)N.lastAuto=Date.now();
      if ((sum.added || sum.updated) && account === owner() && token === N.token) invalidate('/api/');
    }
  })().finally(() => { N.syncing = null; N.onWorkoutStatus?.(); }));
  // ---------- Optional Health weight/nutrition, independent of workouts ----------
  const foodHealth = P.KinettaHealthFood;
  N.foodHealthSupported = !!foodHealth;
  let foodHealthGeneration=0,foodHealthTimer=null;
  const foodHealthKey=kind=>'health.food.'+kind;
  N.foodHealthOn=async kind=>!N.healthPaused&&!!owner()&&(await get(foodHealthKey(kind)))===owner();
  N.stopFoodHealth=async({clear=false,kind=null,preserve=false}={})=>{
    foodHealthGeneration++;clearTimeout(foodHealthTimer);N.lastFoodHealth=0;N.foodHealthResult=null;
    if(!on)return;
    const tasks=[];if(foodHealth)tasks.push(Promise.resolve().then(()=>N.healthCall(foodHealth.stop({clear}), 'Health is still finishing a save. Unlock your phone and try again.',1000)));
    if(!preserve)for(const k of kind?[kind]:['weight','nutrition'])tasks.push(Promise.resolve().then(()=>put(foodHealthKey(k),null)));
    await Promise.allSettled(tasks);
  };
  N.foodHealthContext=()=>{
    const account=owner(),token=N.token,version=foodHealthGeneration;
    return {account,guard:()=>{if(N.healthPaused||!account||account!==owner()||token!==N.token||version!==foodHealthGeneration)throw new Error('Health sharing stopped because the account or settings changed.');}};
  };
  N.bindFoodHealth=async context=>{context.guard();await N.healthCall(foodHealth.bind({owner:context.account}),'Unlock your phone and try Health sharing again.');context.guard();};
  N.connectFoodHealth=async (kind,{includeOlder=false}={})=>{
    N.healthSetup = (N.healthSetup || 0) + 1;
    try {
    N.healthPaused=false;
    if(!foodHealth||!['weight','nutrition'].includes(kind))throw new Error('Install the latest Kinetta iPhone build for Health weight and nutrition.');
    await N.flushHealthOff();
    const context=N.foodHealthContext();await N.bindFoodHealth(context);
    await N.healthCall(kind==='weight'?foodHealth.requestWeightPermission({owner:context.account}):foodHealth.requestNutritionPermission({owner:context.account}), 'Finish the Health permission screen, then try again.',N.healthPermissionTimeout);context.guard();
    const state=await api('/api/health/'+(kind==='weight'?'weights':'nutrition')+'/preferences',json('PUT',{enabled:true,confirmed:true,...(kind==='nutrition'?{include_older:includeOlder}:{})}));context.guard();
    await put(foodHealthKey(kind),context.account);context.guard();
    App.me[kind==='weight'?'health_weight_read':'health_nutrition_write']=state.enabled;
    if(kind==='weight')App.me.health_weight_ai_ok=state.health_weight_ai_ok;
    N.lastFoodHealth=0;if(N.foodHealthSyncing)await N.foodHealthSyncing.catch(()=>{});context.guard();return await N.syncFoodHealth();
    } finally { N.healthSetup--; }
  };
  N.rememberHealthOff=async kinds=>{
    const account=owner();if(!account)return;
    let old;try{old=JSON.parse(await get('health.pendingOff')||'null');}catch(e){}
    await put('health.pendingOff',JSON.stringify({account,kinds:[...new Set([...(old?.account===account?old.kinds:[]),...kinds])]}));
  };
  N.flushHealthOff=()=>N.healthOffSyncing||(N.healthOffSyncing=(async()=>{
    let pending;try{pending=JSON.parse(await get('health.pendingOff')||'null');}catch(e){return;}
    const account=owner(),token=N.token;if(!pending||pending.account!==account)return;
    for(const kind of pending.kinds){
      if(account!==owner()||token!==N.token)return;
      await api('/api/health/'+(kind==='weight'?'weights':'nutrition')+'/preferences',json('PUT',{enabled:false}));
    }
    if(account===owner()&&token===N.token)await put('health.pendingOff',null);
  })().finally(()=>{N.healthOffSyncing=null;}));
  N.disableFoodHealth=async kind=>{
    const account=owner(),token=N.token;
    await N.stopFoodHealth({kind});
    if(account!==owner()||token!==N.token)throw new Error('The account changed.');
    App.me[kind==='weight'?'health_weight_read':'health_nutrition_write']=false;
    if(kind==='weight')App.me.health_weight_ai_ok=false;
    await N.rememberHealthOff([kind]);
    try{await N.flushHealthOff();}catch(e){e.message='Stopped on this iPhone. The server setting will retry when online.';throw e;}
  };
  N.disconnectAllHealth=async()=>{
    const account=owner(),token=N.token;
    await N.disconnectHealth();
    if(account!==owner()||token!==N.token)return;
    App.me.health_weight_read=false;App.me.health_nutrition_write=false;App.me.health_weight_ai_ok=false;
    await N.rememberHealthOff(['weight','nutrition']);
    try{await N.flushHealthOff();}catch(e){throw new Error('Stopped on this iPhone. Server settings will retry when online.');}
  };
  const syncFoodPass=async({weight:includeWeight=true}={})=>{

    if(!foodHealth||!App.me)return null;
    if(!(await N.foodHealthOn('weight'))&&!(await N.foodHealthOn('nutrition')))return null;
    const context=N.foodHealthContext();await N.bindFoodHealth(context);
    const result={owner:context.account,at:new Date().toISOString()};
    if(includeWeight&&await N.foodHealthOn('weight')){
      try{
        const state=await api('/api/health/weights');context.guard();
        if(state.enabled){
          let count=0,deletedCount=0,more=false;
          for(let i=0;i<20;i++){
            context.guard();const batch=await N.healthCall(foodHealth.readWeight({owner:context.account,epoch:state.epoch}),'Unlock your phone and try reading Health weight again.');context.guard();
            if(!batch?.batch||!batch.observed_at||!Array.isArray(batch.samples)||!Array.isArray(batch.deleted))throw new Error('Health returned an incomplete weight result.');
            const receipt=await api('/api/health/weights',json('POST',{epoch:state.epoch,tz:state.tz,observed_at:batch.observed_at,samples:batch.samples,deleted:batch.deleted}));context.guard();
            if(!receipt?.ok||receipt.epoch!==state.epoch||receipt.received!==batch.samples.length||receipt.deleted!==batch.deleted.length||!batch.samples.every(s=>receipt.sample_ids?.some(id=>id.toLowerCase()===s.sample_id.toLowerCase()))||!batch.deleted.every(id=>receipt.deleted_ids?.some(received=>received.toLowerCase()===id.toLowerCase())))throw new Error('Kinetta did not confirm that weight batch. Sync again.');
            await N.healthCall(foodHealth.acknowledgeWeight({owner:context.account,batch:batch.batch}),'Weight upload was received; unlock your phone and sync again to confirm the cursor.');context.guard();
            count+=batch.samples.length;deletedCount+=batch.deleted.length;more=!!batch.more;if(!more)break;
          }
          if(count||deletedCount){const me=await api('/api/me');context.guard();refreshMe(me);}
          result.weight={count,pending:more};invalidate('/api/food',{health:false});
        }else result.weight={off:true};
      }catch(e){context.guard();result.weight={error:e.message||'Weight sync paused. Try again.'};}
    }
    if(await N.foodHealthOn('nutrition')){
      try{
        const state=await api('/api/health/nutrition');context.guard();
        if(state.enabled){
          const native=await N.healthCall(foodHealth.status({owner:context.account,epoch:state.epoch}),'Health nutrition status is unavailable.');context.guard();
          let cursor=native.cursor,count=0,more=false;
          if(!Number.isSafeInteger(cursor)||cursor<0||!Array.isArray(native.allowed)||!Array.isArray(native.blocked))throw new Error('Health returned an incomplete nutrition status.');
          for(let i=0;i<20;i++){
            const page=await api(`/api/health/nutrition/days?epoch=${encodeURIComponent(state.epoch)}&after=${cursor}&limit=50`);context.guard();
            if(page.epoch!==state.epoch||page.tz!==state.tz||!page.enabled||!Array.isArray(page.days)||!Number.isSafeInteger(page.next)||page.next<cursor)throw new Error('Nutrition sharing changed. Sync again.');
            await N.healthCall(foodHealth.writeNutrition({owner:context.account,account_id:page.account_id,epoch:page.epoch,tz:page.tz,next:page.next,days:page.days}),'Nutrition is still waiting for Health. Unlock your phone and sync again.');context.guard();
            count+=page.days.length;more=!!page.more;
            if(more&&page.next<=cursor)throw new Error('Nutrition sync made no progress. Try again.');
            cursor=page.next;if(!more)break;
          }
          result.nutrition={count,pending:more,allowed:native.allowed,blocked:native.blocked};
        }else result.nutrition={off:true};
      }catch(e){context.guard();result.nutrition={error:e.message||'Nutrition sync paused. Try again.'};}
    }
    context.guard();N.foodHealthResult={...(N.foodHealthResult?.owner===context.account?N.foodHealthResult:{}),...result};return N.foodHealthResult;
  };
  N.syncFoodHealth=(options={})=>{
    if(N.foodHealthSyncing){
      if(options.weight!==false&&!N.foodHealthActiveWeight){
        if(!N.foodHealthFollowup)N.foodHealthFollowup=N.foodHealthSyncing.catch(()=>{}).then(()=>N.syncFoodHealth(options)).finally(()=>{N.foodHealthFollowup=null;});
        return N.foodHealthFollowup;
      }
      return N.foodHealthSyncing;
    }
    N.foodHealthActiveWeight=options.weight!==false;
    return N.foodHealthSyncing=syncFoodPass(options).finally(()=>{N.foodHealthSyncing=null;});
  };
  N.autoFoodHealth=()=>{
    if(!on||!foodHealth||!App.me||Date.now()-(N.lastFoodHealth||0)<60000)return;
    N.lastFoodHealth=Date.now();N.syncFoodHealth().then(r=>{if(r?.weight?.error||r?.nutrition?.error||r?.weight?.pending||r?.nutrition?.pending)N.lastFoodHealth=0;}).catch(()=>{N.lastFoodHealth=0;});
  };
  N.queueNutritionSync=()=>{
    if(!on||!foodHealth||!App.me?.health_nutrition_write)return;
    const context=N.foodHealthContext();clearTimeout(foodHealthTimer);foodHealthTimer=setTimeout(async()=>{try{if(N.foodHealthSyncing)await N.foodHealthSyncing.catch(()=>{});context.guard();await N.syncFoodHealth({weight:false});}catch(e){/* Status/Retry retains failures; unsent days stay in the server journal. */}},1000);
  };
  // ---------- Native home-screen / Shortcuts food entry ----------
  const foodEntry=P.KinettaFoodEntry;
  let foodEntryGeneration=0,foodEntrySuspended=false;
  N.resumeFoodEntry=()=>{foodEntryGeneration++;foodEntrySuspended=false;if(N.foodEntryTask)N.foodEntryTask.finally(()=>N.autoFoodEntry()).catch(()=>{});};
  N.stopFoodEntry=async({clear=false}={})=>{
    foodEntryGeneration++;foodEntrySuspended=true;
    if(foodEntry)await N.healthCall(foodEntry.stop({clear}),'Food entry is still finishing. Unlock your phone and try again.',1000);
  };
  N.pauseFoodEntry=()=>{foodEntryGeneration++;foodEntrySuspended=true;};
  N.foodEntryPendingCount=async()=>{if(!foodEntry||!owner())return 0;const p=await N.healthCall(foodEntry.pending({owner:owner()}),'Could not check waiting Shortcut drafts.',1000);return p.entries?.length||0;};
  N.consumeFoodEntries=()=>N.foodEntryTask||(N.foodEntryTask=(async()=>{
    if(!foodEntry||!App.me||foodEntrySuspended)return;
    const account=owner(),token=N.token,version=foodEntryGeneration,view=location.pathname+(location.search||'');
    const guard=()=>{if(!account||account!==owner()||token!==N.token||version!==foodEntryGeneration)throw Object.assign(new Error('Food entry stopped because the account changed.'),{stale:true});};
    await N.healthCall(foodEntry.bind({owner:account}),'Unlock your phone to open food chat.');guard();
    const pending=await N.healthCall(foodEntry.pending({owner:account}),'Food entry could not be read. Unlock and try again.');guard();
    if(!Array.isArray(pending.entries)||pending.entries.length>5)throw new Error('Food entry was incomplete. Try opening Kinetta again.');
    if(!pending.entries.length)return;
    if(location.pathname!=='/food/describe'){if(location.pathname+(location.search||'')!==view)return;go('/food/describe');}
    if(typeof FoodThread==='undefined'&&typeof loadClassicScript==='function')await loadClassicScript(THREAD_ROUTE_ASSET);
    // Owner-bound local staging is safe offline; posting still requires server authentication.
    for(const entry of pending.entries){
      guard();if(typeof FoodThread==='undefined')throw new Error('Install the latest Kinetta app to open this food draft.');
      if(location.pathname!=='/food/describe')return;guard();
      const accepted=FoodThread.receiveNative(entry);if(!accepted)continue;guard();
      await N.healthCall(foodEntry.acknowledge({owner:account,id:entry.id}),'The draft is saved. Open Kinetta again to finish acknowledging the shortcut.');guard();
    }
  })().finally(()=>{N.foodEntryTask=null;}));
  N.autoFoodEntry=()=>{const account=owner(),version=foodEntryGeneration;return N.consumeFoodEntries().catch(error=>{if(App.me&&account===owner()&&version===foodEntryGeneration&&!error.stale)toast(error.message||'Food entry is waiting. Open Kinetta again to retry.');});};
  if(foodEntry)foodEntry.addListener('foodEntryReady',()=>N.autoFoodEntry());
  // quietly, when the app opens and comes back to the front (at most every 10 minutes)
  N.autoSync = ({foreground=false}={}) => {
    N.bindStravaImport().catch(()=>{});
    N.flushHealthOff?.().catch(()=>{});
    if(N.healthPaused)return;
    N.autoRestingEnergy();
    N.autoFoodHealth();
    N.autoFoodEntry();
    if (!on || !App.me || Date.now() - (N.lastAuto || 0) < (foreground?15000:600000)) return;
    N.lastAuto = Date.now();
    N.syncHealth().then((s) => { if (s && (s.added || s.updated)) { toast(s.added ? `${s.added} new workout${s.added > 1 ? 's' : ''} from the Health app` : 'Health app workout details updated'); render(); } }).catch(() => { N.lastAuto = 0; });
  };
  if (on) window.addEventListener('online', () => N.autoSync());
  if (on) document.addEventListener('visibilitychange', () => { if (!document.hidden) N.autoSync({foreground:true}); });
  return N;
})();

const healthKitConsentOn=()=>!!App.me?.health_ai_ok&&(!(App.me?.health_weight_read||App.me?.weight_health_derived)||!!App.me?.health_weight_ai_ok);
function bindHealthKitConsent(page,valid){
  const controls=()=>$$('[data-health-kit-consent]',page);
  const saved=SocialData.confirmSetting(page,{path:'/api/me',mask:()=>controls().map(input=>input.closest('label')),
    cache:me=>{if(['health_ai_ok','health_weight_ai_ok'].some(k=>typeof me[k]!=='boolean'))throw Error();refreshMe(me);},paint:me=>{
      controls().forEach(control=>control.checked=healthKitConsentOn());},uncertain:()=>invalidate('/api/me')});
  controls().forEach(input=>input.onchange=()=>{if(valid())saved.save('/api/profile',json('PUT',{health_ai_ok:input.checked,health_weight_ai_ok:input.checked}));});
  saved.read();
}
const healthFromNutrition=()=>new URLSearchParams(location.search).get('from')==='nutrition';
const healthStatus=(value)=>`<small class="health-row-status${value==='Needs permission'?' needs-permission':''}" data-status="${esc(value)}">${esc(value)}</small>`;
const healthNeedsPermission=(message)=>/health permissions|permission was denied|not authorized/i.test(message||'');
const healthHowSyncs=`<details class="inset-nested-disclosure health-details health-how"><summary>How syncing works</summary>
  <p>Apple Health only shares categories you allow. Kinetta can import only data your recording app saved there. Workouts may include heart rate and outdoor routes when available and allowed.</p>
  <p>To sync resting calories, choose Health app · Resting Energy in Nutrition. Allow Resting Energy in the iPhone app, then sync; closing the permission screen does not confirm access.</p>
  <p>Missing values stay unknown; an empty read does not mean zero. Manual weight entries take priority over Health samples on the same day.</p>
  <p>Imported workouts and weight belong to your Kinetta account. Kinetta updates or deletes only nutrition samples it wrote for this account; samples written by other apps stay untouched. Samples already saved in Apple Health remain there if sharing stops.</p>
  <p>Sync catches up when Kinetta opens or resumes. iOS may delay background workout delivery; unlock your iPhone and open Kinetta to catch up.</p></details>`;
route(/^\/(?:me\/health|track\/health)$/, 'me', async () => go('/me/settings/connections/apple-health',{replace:true}));
route(/^\/me\/settings\/connections\/apple-health$/, () => healthFromNutrition()?'none':'me', async (el) => {
  const fromNutrition=healthFromNutrition();
  el.classList.add('health-page');
  el.innerHTML = `<div class="top subpage-header health-heading"><button class="back" data-back>${svg('back')}<span class="vh">Connections</span></button><h1>Apple Health</h1></div><p class="health-summary health-intro">Choose what Kinetta reads from and saves to Apple Health. You can change permissions at any time.</p><div id="h-body">${skel(1)}</div>`;
  wireBack(el, fromNutrition?'/food':'/me/settings/connections', destination=>fromNutrition?'Nutrition':destination.label);
  const box = $('#h-body', el);
  if (!Native.on) {
    box.innerHTML = `<section class="inset-section"><div class="inset-group health-readonly-list">${[['run','Import workouts'],['scale','Import weight'],['food','Export nutrition']].map(([icon,label])=>`<div class="inset-row health-readonly-row"><span class="inset-icon" aria-hidden="true">${svg(icon)}</span><span class="inset-label"><span>${label}</span>${healthStatus('Available in the iPhone app')}</span></div>`).join('')}</div></section>${healthHowSyncs}<a class="inset-row has-detail health-upload-link" href="/track/import"><span class="inset-icon" aria-hidden="true">${svg('upload')}</span><span class="inset-label has-detail"><span>Upload activities</span><small>Add original recordings from your browser.</small></span><span class="inset-value">Open</span></a>`;
    return;
  }
  const pageOwner=readOwner(),valid=()=>box.isConnected&&pageOwner===readOwner();
  const [isOn, st, bg] = await Promise.all([Native.healthOn(), Native.healthStatus(), Native.backgroundStatus()]);
  if(!valid())return;
  const ai = healthKitConsentOn();
  const workoutStatus=isOn?(healthNeedsPermission(st?.error)?'Needs permission':'Connected'):'Off';
  box.innerHTML = `<section class="inset-section health-sync-section"><div class="inset-group">
      <details class="health-connection-control"><summary class="inset-row has-detail"><span class="inset-icon" aria-hidden="true">${svg('run')}</span><span class="inset-label"><span>Import workouts</span>${healthStatus(workoutStatus)}</span><span class="inset-value health-row-chevron" aria-hidden="true">${svg('chev')}</span></summary><div class="health-connection-body">
      <p id="h-progress" class="health-progress" role="status">${esc(Native.healthProgress || '')}</p>
      <p class="health-summary">Import workout type, time, distance, calories and steps. Heart rate and outdoor routes are included when available and allowed.</p>
      ${isOn ? `<p class="inset-row health-sync-status">${st ? `Last ${st.error ? 'attempt' : 'sync'} ${esc(when(st.at))}: ${st.added} new, ${st.duplicates} already here${st.updated ? `, ${st.updated} with updated details` : ''}${st.failed ? `, ${st.failed} couldn't be read` : ''}.` : 'Not synced yet.'}</p>` : ''}
      <p class="err health-main-error" id="h-main-error" role="alert">${esc(st?.error || '')}</p>
      ${bg && (bg.enabled || bg.pending > 0) ? `<p class="small health-sync-status">Background: ${bg.pending ? `${bg.pending} workout${bg.pending > 1 ? 's' : ''} waiting` : 'No workouts waiting'}${bg.lastSuccess ? ` · last upload ${esc(when(bg.lastSuccess))}` : ''}.</p>` : ''}
      ${bg?.error ? `<p class="err" role="alert">${esc(bg.error)}</p>` : ''}
      ${isOn ? `<button class="ghost wide" id="h-sync">Sync now</button>
        <button class="ghost wide" id="h-year">Also bring in the past year</button>

        <button class="ghost wide danger" id="h-off">Disconnect all Health sync</button>`
      : '<button class="ghost wide" id="h-on">Connect to Health</button>'}<button class="ghost wide" id="h-settings">Manage Health permissions</button></div></details>
      <div id="h-food">${skel(1)}</div></div></section>${healthHowSyncs}<label class="inset-row switch-row health-kit-consent"><span class="inset-icon" aria-hidden="true">${svg('sparkle')}</span><span class="inset-label">Let Kit use my health data</span><input type="checkbox" data-health-kit-consent${ai ? ' checked' : ''}></label>`;
  bindHealthKitConsent(el,valid);
  healthFoodControls($('#h-food',box),valid);
  const err = $('#h-main-error', box);
  Native.onHealthProgress = (text) => { if (box.isConnected) $('#h-progress', box).textContent = text; };
  const busy = async (b, label, fn) => {
    if(!valid())return;const was = b.textContent; b.disabled = true; b.textContent = label; err.textContent = '';
    try { await fn(); } catch (x) { err.textContent = x.message || String(x); } finally { b.disabled = false; b.textContent = was; }
  };
  const done = (s) => { toast(s ? (s.added ? `${s.added} new workout${s.added > 1 ? 's' : ''} added` : s.updated ? `${s.updated} workout${s.updated > 1 ? 's' : ''} updated` : 'Up to date') : 'Nothing to sync'); render(); };
  const on = $('#h-on', box); if (on) on.onclick = () => busy(on, 'Opening Health…', async () => {
    await Native.connectAppleHealth();
    if (!box.isConnected) return;
    toast('Health sync enabled. Importing your recent workouts…');
    render(); Native.autoSync();
  });
  const sy = $('#h-sync', box); if (sy) sy.onclick = () => busy(sy, 'Syncing…', async () => done(await Native.syncHealth()));
  const yr = $('#h-year', box); if (yr) yr.onclick = () => busy(yr, 'Bringing in the past year…', async () => done(await Native.syncHealth({days: 365})));
  const settings = $('#h-settings', box); if(settings)settings.onclick=async()=>{if(!valid())return;try{await Native.openHealthSettings();}catch(e){if(valid())toast(e.message);}};
  const off = $('#h-off', box); if (off) off.onclick = async () => {
    if (!await confirmSheet('Disconnect Health?', {body: 'Health sync stops on this iPhone and weight and nutrition sharing turn off. Existing history stays. Change system permissions in the Health app.', action: 'Disconnect'}) || !valid()) return;
    return busy(off, 'Stopping…', async () => {await Native.disconnectAllHealth();if(valid())render();});
  };
});

// Each category keeps its existing independent sync controls; HealthKit grouping and requests live in Native.
async function healthFoodControls(box,parentValid=()=>true) {
  const account=readOwner(),valid=()=>box.isConnected&&account===readOwner()&&parentValid();
  const draw=async()=>{
    if(!valid())return;
    try{
      const [weight,nutrition,weightLocal,nutritionLocal]=await Promise.all([api('/api/health/weights'),api('/api/health/nutrition'),Native.foodHealthOn('weight'),Native.foodHealthOn('nutrition')]);
      if(!valid())return;
      App.me.health_weight_read=weight.enabled;App.me.health_nutrition_write=nutrition.enabled;App.me.health_weight_ai_ok=weight.health_weight_ai_ok;
      const page=box.closest('.health-page');$$('[data-health-kit-consent]',page).forEach(input=>input.checked=healthKitConsentOn());
      const result=Native.foodHealthResult?.owner===JSON.stringify([Native.base,App.me.id])?Native.foodHealthResult:null;
      const card=(kind,state,local,title,copy)=>{
        const r=result?.[kind],enabled=state.enabled&&local;
        const needsPermission=!!r?.blocked?.length||healthNeedsPermission(r?.error);
        const status=needsPermission?'Needs permission':local?'Connected':'Off';
        const label=kind==='weight'?'Import weight':'Export nutrition',icon=kind==='weight'?'scale':'food';
        return `<details class="health-connection-control health-food-card"><summary class="inset-row has-detail"><span class="inset-icon" aria-hidden="true">${svg(icon)}</span><span class="inset-label"><span>${label}</span>${healthStatus(status)}</span><span class="inset-value health-row-chevron" aria-hidden="true">${svg('chev')}</span></summary><div class="inset-group"><p class="health-summary">${copy}</p>${r?.error?`<p class="err" role="alert">${esc(r.error)}</p>`:''}
          ${Native.foodHealthSupported?`<button class="ghost wide" data-h-food="${kind}" data-h-action="${enabled?'sync':'connect'}">${enabled?'Sync now':state.enabled&&!local?'Set up on this iPhone':kind==='weight'?'Read weight from Health':'Share nutrition with Health'}</button>${kind==='nutrition'&&enabled&&!state.include_older?`<button class="ghost wide" data-h-food="nutrition" data-h-action="older">Also add older days</button>`:''}${state.enabled||local?`<button class="ghost wide" data-h-food="${kind}" data-h-action="off">Turn off ${kind==='weight'?'weight reading':'nutrition sharing'}</button>`:''}`:'<p class="small muted">Install the latest Kinetta iPhone build to set this up.</p>'}
          <p class="err h-food-error" role="alert"></p></div></details>`;
      };
      box.innerHTML=card('weight',weight,weightLocal,'Weight from Health','Bring smart-scale weight into your private log; manual weigh-ins take priority. This does not change your calorie budget or resting-calorie setting.')+
        card('nutrition',nutrition,nutritionLocal,'Nutrition to the Health app','Share daily nutrition totals from saved food, including reviewed estimates. Starts today.');
      $$('[data-h-food]',box).forEach(button=>button.onclick=async()=>{
        if(!valid())return;const kind=button.dataset.hFood,action=button.dataset.hAction,section=button.closest('.health-food-card'),error=$('.h-food-error',section),was=button.textContent;
        $$('button',box).forEach(b=>b.disabled=true);button.textContent=action==='connect'?'Opening Health…':action==='off'?'Stopping…':'Syncing…';error.textContent='';
        try{
          if(action==='older'){if(!await confirmSheet('Add older nutrition days?',{body:'Your older logged nutrition days are added to the Health app. This may take several syncs.',action:'Add older days',danger:false})){await draw();return;}await Native.connectFoodHealth(kind,{includeOlder:true});}
          else if(action==='connect')await Native.connectFoodHealth(kind);
          else if(action==='off')await Native.disableFoodHealth(kind);
          else await Native.syncFoodHealth({weight:kind==='weight'});
          if(!valid())return;Native.haptic('light');await draw();
        }catch(e){if(valid()){error.textContent=e.message||'Health sharing paused. Try again.';button.textContent=was;$$('button',box).forEach(b=>b.disabled=false);}}
      });
    }catch(e){if(valid()){box.innerHTML='<section class="inset-section"><div class="inset-group"><p class="err" role="alert">Health sharing status could not be loaded.</p><button class="ghost wide">Try again</button></div></section>';$('button',box).onclick=draw;}}
  };await draw();
}
