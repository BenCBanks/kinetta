// Actual member app and route, fictional own-account responses; no external services.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
module.exports=async(browser,base,out='')=>{
 const gid='00000000-0000-4000-8000-000000000001',route='/groups/'+gid,endpoint='/api/groups/'+gid;
 for(const mode of ['web','bridge'])for(const theme of ['light','dark'])for(const width of [320,330,375,390,440,1280,1440]){
  if(mode==='bridge'&&width>440)continue;
  const c=await browser.newContext({viewport:{width,height:844},colorScheme:theme,serviceWorkers:'block',reducedMotion:'reduce',isMobile:width<600,hasTouch:width<600});
  try{
   await c.addInitScript(({base,mode})=>{
    if(mode==='bridge'){const values={server:base,token:'fictional-token'};window.Capacitor={isNativePlatform:()=>true,isPluginAvailable:n=>n==='Preferences',Plugins:{Preferences:{get:async({key})=>({value:values[key]??null}),set:async({key,value})=>values[key]=value,remove:async({key})=>delete values[key]}}};}
    else{const vv=Object.assign(new EventTarget(),{height:844,width:innerWidth,offsetTop:0,offsetLeft:0,scale:1});Object.defineProperty(window,'visualViewport',{value:vv});window.testViewport=vv;}
   },{base,mode});
   let fail=true,reloadFail=false,closed=false,rows=[],posts=[];
   await c.route('**/*',r=>{
    const u=new URL(r.request().url());if(u.origin!==base)return r.abort();if(!u.pathname.startsWith('/api/'))return r.continue();
    if(u.pathname==='/api/me')return r.fulfill({json:{id:999,login:'alex',name:'Alex Rivera',units:'metric',created:'2026-01-01T00:00:00Z',community_terms_version:1,needs_email_confirm:false}});
    if(u.pathname===endpoint&&reloadFail)return r.fulfill({status:503,json:{detail:'Fictional refresh unavailable'}});
    if(u.pathname===endpoint)return r.fulfill({json:{id:gid,title:'Saturday crew',member_count:1,members:[{username:'alex',organizer:true}],is_organizer:true,closed,updates:rows,sharing_level:'just_in'}});
    if(u.pathname===endpoint+'/challenges'||u.pathname==='/api/groups')return r.fulfill({json:[]});
    if(u.pathname===endpoint+'/updates'){
     const body=r.request().postDataJSON();posts.push(body);
     if(fail)return r.fulfill({status:503,json:{detail:'Please try again.'}});
     const row={id:7003,username:'alex',text:body.text,created:'2026-11-27T12:00:00Z',can_delete:true,reactions:{}};rows.unshift(row);return r.fulfill({json:row});
    }
    return r.fulfill({json:{}});
   });
   const p=await c.newPage(),errors=[];await p.clock.setFixedTime(new Date('2026-12-01T12:00:00Z'));p.on('pageerror',e=>errors.push(e.message));
   const visit=async()=>{await p.goto(base+route);await p.waitForFunction(()=>App.pageReady);await p.evaluate(()=>document.fonts.ready);};
   const shot=async state=>{if(out){fs.mkdirSync(out,{recursive:true});await p.screenshot({path:path.join(out,`${mode}-${theme}-${width}-${state}.png`),animations:'disabled'});}};
   await visit();const row=p.locator('[data-group-conversation]');
   assert.equal(await row.locator('.group-conversation-copy b').innerText(),'Conversation');assert.equal(await row.locator('.group-conversation-copy small').innerText(),'No comments yet.');
   assert.equal(await p.getByRole('button',{name:'Invite',exact:true}).count(),1);assert.equal(await p.locator('.group-updates-section').count(),0);
   const rowBox=await row.boundingBox(),contentWidth=await p.locator('#page').evaluate(el=>{const style=getComputedStyle(el);return el.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight);});assert(rowBox.height>=44&&rowBox.width>=contentWidth-1,'Conversation row fills the page content width and is an accessible target');
   await shot('entry-empty');await row.click();const field=p.locator('#group-thread-text'),send=p.getByRole('button',{name:'Post comment',exact:true});
   assert.equal(await p.locator('.sheet h2').last().innerText(),'Conversation');assert.equal(await p.locator('.group-conversation-close').innerText(),'Close');assert.equal(await p.locator('.sheet h2').last().evaluate(h=>getComputedStyle(h).textAlign),'left');assert.equal(await field.getAttribute('placeholder'),'Add a comment…');assert.equal(await field.evaluate(f=>f===document.activeElement),false,'opening the thread does not open the keyboard');
   assert.equal(await p.locator('.group-thread-empty').innerText(),'No comments yet.');assert.equal(await p.locator('[data-group-invite]').count(),0);
   const geometry=await p.evaluate(()=>{const f=document.querySelector('#group-thread-text').getBoundingClientRect(),a=document.querySelector('.group-thread-compose>.group-member-avatar').getBoundingClientRect(),b=document.querySelector('.group-thread-compose button').getBoundingClientRect(),composer=document.querySelector('.group-thread-form').getBoundingClientRect(),sheet=document.querySelector('.scrim:has(.group-conversation-sheet)>.sheet').getBoundingClientRect();return{field:f.height,button:b.height,buttonWidth:b.width,avatarCenter:Math.abs((f.top+f.bottom-a.top-a.bottom)/2),buttonBackground:getComputedStyle(document.querySelector('.group-thread-compose button')).backgroundColor,buttonRadius:getComputedStyle(document.querySelector('.group-thread-compose button')).borderRadius,leftInset:composer.left-sheet.left,rightInset:sheet.right-composer.right,sheet:sheet.height,composer:composer.height,overflow:document.documentElement.scrollWidth>innerWidth+1};});
   assert(geometry.field>=44&&geometry.field<=48&&geometry.button>=44&&geometry.buttonWidth>=44&&geometry.avatarCenter<=1&&geometry.buttonBackground==='rgba(0, 0, 0, 0)'&&geometry.buttonRadius==='0px'&&geometry.leftInset>=15&&geometry.rightInset>=15&&geometry.sheet>=240&&geometry.sheet<=744&&geometry.composer<geometry.sheet&&!geometry.overflow,JSON.stringify({mode,theme,width,geometry}));assert(await send.isDisabled());
   const minimums=await send.evaluate(b=>({width:parseFloat(getComputedStyle(b).minWidth),height:parseFloat(getComputedStyle(b).minHeight)}));
   assert(minimums.width>=44&&minimums.height>=44,'Post declares at least a44×44px minimum hit area: '+JSON.stringify(minimums));
   await shot('empty');await field.fill('Fictional saved draft.');await p.keyboard.press('Escape');await p.waitForFunction(()=>!document.querySelector('.scrim:has(.group-conversation-sheet)'));assert.equal(await p.evaluate(()=>document.activeElement?.matches('[data-group-conversation]')),true,'closing restores focus to the Conversation row');await row.click();assert.equal(await field.inputValue(),'Fictional saved draft.','the draft survives closing and reopening the thread');
   await field.fill('Fictional trail plans.\nMeet at the park.\nBring water.');assert((await field.boundingBox()).height>geometry.field,'composer grows with text');assert(await send.isEnabled());
   await send.click();await p.locator('.group-thread-status:not(:empty)').waitFor();await p.waitForFunction(()=>!document.querySelector('.group-thread-form button').disabled);
   assert.equal(await field.inputValue(),'Fictional trail plans.\nMeet at the park.\nBring water.','failed submit retains the whole draft');assert.match(await p.locator('.group-thread-status').innerText(),/couldn't confirm posting/i);
   if(width===390)await shot('error');
   fail=false;await p.locator('[data-thread-retry]').click();await p.locator('[data-group-update="7003"]').waitFor();assert.equal(posts.length,2);assert.equal(posts[0].text,posts[1].text);assert.match(posts[0].client_id,/^[0-9a-f-]{36}$/);assert.equal(posts[1].client_id,posts[0].client_id,'retry keeps the same admission key');assert.equal(await field.inputValue(),'');
   if(width===390){
    await shot('posted');reloadFail=true;await field.fill('Fictional second comment.');await send.click();
    await p.waitForFunction(()=>document.querySelector('.group-thread-status').textContent==="Comment posted. Couldn't refresh comments. Refresh");
    assert.equal(posts.length,3,'successful post with failed reload sends only one write');assert.notEqual(posts[2].client_id,posts[1].client_id,'a new comment gets a new admission key');assert.equal(await field.inputValue(),'','committed text is not offered for reposting');
    assert(await send.isDisabled());assert.equal(await field.evaluate(f=>f.readOnly),false,'composer remains available for a new comment');
    assert(!await p.getByText('Kinetta is having trouble right now. Please try again.',{exact:true}).count(),'failed read does not imply the post failed');
    await shot('posted-refresh-error');reloadFail=false;
   }
   if(width===390){rows=[
    {id:8103,username:'fictional_wanderer',text:'The riverside path is open again. I walked the longer loop this morning and added six miles. The last stretch is muddy, so I would take the hill route if it rains again before our next walk.',created:'2026-11-27T12:22:00Z',can_delete:false,can_report:true,reactions:{}},
    {id:8102,username:'fictional_member',text:'I can bring water for everyone.',created:'2026-11-27T12:10:00Z',can_delete:false,can_report:true,reactions:{}},
    {id:8101,username:'fictional_friend',text:'Saturday plans are coming together.',created:'2026-11-27T12:02:00Z',can_delete:false,can_report:true,reactions:{}}
   ];await visit();await p.locator('[data-group-conversation]').click();await p.waitForFunction(()=>document.querySelectorAll('.group-thread-list [data-group-update]').length===3);
    const controls=await p.locator('[data-group-update="8102"]').evaluate(article=>{const meta=article.querySelector('.group-update-meta'),menu=meta.querySelector('.group-update-options'),text=article.querySelector('.group-update-content>p'),actions=article.querySelector('.group-update-actions'),react=actions.querySelector('.reaction-more'),rect=el=>{const r=el.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};return{meta:rect(meta),menu:rect(menu),text:rect(text),actions:rect(actions),react:rect(react),menuInActions:actions.contains(menu),menuBackground:getComputedStyle(menu).backgroundColor,menuRadius:getComputedStyle(menu).borderRadius,menuShadow:getComputedStyle(menu).boxShadow};});
    assert.equal(controls.menuInActions,false,'comment menu stays in the author/time row');assert.equal(controls.menu.width,44);assert.equal(controls.menu.height,44);assert(Math.abs(controls.meta.right-controls.menu.right)<=1,'plain menu target ends at the right edge of the author/time row');assert(controls.menu.top>=controls.meta.top&&controls.menu.bottom<=controls.meta.bottom);assert.equal(controls.menuBackground,'rgba(0, 0, 0, 0)');assert.equal(controls.menuRadius,'0px');assert.equal(controls.menuShadow,'none');assert.equal(controls.actions.height,44,'React uses one 44px line');assert(controls.actions.top>=controls.text.bottom-1,'React stays below the comment text');assert(Math.abs(controls.react.left-controls.text.left)<=1,'React aligns under the comment text');
    await shot('thread-several-long');await p.keyboard.press('Escape');await p.waitForFunction(()=>!document.querySelector('.scrim:has(.group-conversation-sheet)'));}
   // A long thread can always scroll its final card above the floating tabs.
   rows=Array.from({length:8},(_,i)=>({id:8000+i,username:'alex',text:'Fictional Saturday plans '+i,created:'2026-11-27T12:00:00Z',can_delete:true,reactions:{}}));await visit();await p.locator('[data-group-conversation]').click();
   const thread=p.locator('.group-thread-list');await thread.evaluate(el=>el.scrollTop=el.scrollHeight);
   assert(await thread.evaluate(list=>{const last=list.querySelector('[data-group-update]:last-of-type')?.getBoundingClientRect(),compose=document.querySelector('.group-thread-form').getBoundingClientRect();return !!last&&last.bottom<=compose.top;}),'last message scrolls above the fixed composer');
   if(width===390)await shot('thread-end');
   if(width<600){
    await field.focus();
    if(mode==='bridge')await p.evaluate(()=>{for(const name of ['keyboardWillShow','keyboardDidShow']){const e=new Event(name);e.keyboardHeight=344;dispatchEvent(e);}});
    else{await p.setViewportSize({width,height:500});await p.evaluate(()=>{testViewport.height=500;testViewport.dispatchEvent(new Event('resize'));});}
    await p.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight));
    await p.waitForFunction(()=>document.documentElement.classList.contains('keyboard-open'));
    assert(!(await p.locator('nav.tabs').isVisible()),'software keyboard hides tabs');
    assert(await field.evaluate(f=>{const r=f.getBoundingClientRect();return r.top>=0&&r.bottom<=500;}),'focused field clears keyboard');assert(await send.evaluate(b=>b.getBoundingClientRect().bottom<=500),'Post clears keyboard');
    if(width===390)await shot('keyboard');
   }
   assert.deepEqual(errors,[],JSON.stringify({mode,theme,width,errors}));
   if(width===390){closed=true;rows=[];await visit();assert.equal(await p.locator('[data-group-conversation]').innerText().then(text=>text.includes('No comments yet.')),true,'closed empty group retains a readable entry');await p.locator('[data-group-conversation]').click();assert.equal(await p.locator('.group-thread-form').count(),0,'closed group has no composer');assert.equal(await p.locator('.group-thread-empty').innerText(),'No comments yet.');}
  }finally{await c.close();}
 }
 console.log('Group comments:24 web/bridge width/theme cases;44px minimum/grow/retry/post/refresh failure/scroll/keyboard/closed PASS');
};
