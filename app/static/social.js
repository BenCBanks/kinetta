// Kinetta phone app — Part 5: friends and sharing (2026-10-11). Friends (found by name or username, approved by the
// other person), who sees each activity, which details they see, the Feed, read-only pages for friends' activities,
// cheers and comments. The server decides what anyone else gets (app/api_social.py); these pages only show it.
'use strict';

// The quick appreciation button. Its name lives only here, so it can be renamed in one place.
const CHEER = {verb: 'Cheers', done: 'Cheers sent', many: 'cheers', title: 'Cheers'};   // 'Cheers' everywhere (2026-10-12)
// The authenticated server catalog is shared by every footer and picker.
// Kept accounts can render offline before /api/me refreshes. A parity test keeps this bundle current.
const REACTION_FALLBACK=[
  ['clap','clapping hands','👏'],['muscle','flexed biceps','💪'],['fire','fire','🔥'],['heart','heart','❤️'],
  ['party','celebration','🎉'],['hands','raised hands','🙌'],['wow','surprise','😮'],['bolt','fast','⚡'],
  ['gold','gold medal','🥇'],['hundred','hundred points','💯'],['run','running','🏃'],['ride','cycling','🚴'],
  ['swim','swimming','🏊'],['starstruck','star-struck','🤩'],['mindblown','mind blown','🤯'],['thumbsup','thumbs up','👍'],
];
const REACTIONS=()=>App.me?.reaction_choices||REACTION_FALLBACK;
let closeReactionPicker = null;
const reactionKind=k=>({cheer:'clap',strong:'muscle',applause:'fire',laugh:'clap',hike:'thumbsup',lift:'muscle','🥾':'thumbsup',mountain:'thumbsup','⛰️':'thumbsup'})[k]||k;
const reactionMark=kind=>'<span class="reaction-emoji" data-type="glyph" aria-hidden="true">'+esc(REACTIONS().find(([k])=>k===reactionKind(kind))?.[2]||'👏')+'</span>';
const reactionClapIcon=()=>'<svg class="reaction-clap-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><g transform="translate(-3.6 -3.6) scale(1.3)"><path vector-effect="non-scaling-stroke" d="m3.5 19.6 2.1-2.8 1.1-4.1-.2-3.6c-.1-1.3 1.8-1.5 2-.2l.5 3.8.1-4.2c0-1.3 2-1.4 2.1-.1l.2 5.2c0 1.5-.4 2.7-1.2 3.9l-1.8 2.9c-.7 1-1.8 1.1-2.7.4l-2.2-1.2Z"/><path vector-effect="non-scaling-stroke" d="m20.5 19.6-2.1-2.8-1.1-4.1.2-3.6c.1-1.3-1.8-1.5-2-.2l-.5 3.8-.1-4.2c0-1.3-2-1.4-2.1-.1l-.2 5.2c0 1.5.4 2.7 1.2 3.9l1.8 2.9c.7 1 1.8 1.1 2.7.4l2.2-1.2Z"/><path vector-effect="non-scaling-stroke" d="m4.2 5.4 1.6 1.1m6-3.3v1.9m7.2.3-1.4 1.1"/></g></svg>';
const reactionThumbIcon=()=>'<svg class="reaction-thumb-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 10v12M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H6.5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2H8a2 2 0 0 0 1.8-1.1l2.4-4.8A2 2 0 0 1 15 5.88Z"/></svg>';
const reactionAddIcon=()=>'<svg class="reaction-add-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="13" r="7.5"/><path d="M6.5 14.5c.7 1 1.6 1.5 2.5 1.5s1.8-.5 2.5-1.5"/><path d="M6.5 10h.01 M11.5 10h.01"/><path d="M18.5 3.5v6 M15.5 6.5h6"/></svg>';
const reactionCompact=new Intl.NumberFormat('en',{notation:'compact',maximumSignificantDigits:2});
const reactionNumber=n=>n>=1000?reactionCompact.format(n).replace('K','k'):String(n);
const commentActionLabel=count=>count?`${reactionNumber(count)} ${count===1?'comment':'comments'}`:'Comment';
const commentCountFromButton=button=>{const node=button?.querySelector('.num');if(!node||node.hidden)return 0;const match=node.textContent.trim().match(/([\d,.]+)\s*([km])?/i);return match?Math.round(parseFloat(match[1].replace(/,/g,''))*({k:1000,m:1000000}[(match[2]||'').toLowerCase()]||1)):0;};
const reactionCounts=s=>{const counts={};for(const[k,n]of Object.entries(s.reactions||{clap:Array.isArray(s.cheers)?s.cheers.length:s.cheers||0})){const kind=reactionKind(k);counts[kind]=(counts[kind]||0)+(+n||0);}return counts;};
function reactionOrder(s){
  const source=Array.isArray(s?.reaction_order)?s.reaction_order:Array.isArray(s?.cheers)?s.cheers.map(person=>person.kind||'clap'):[];
  return [...new Set(source.map(reactionKind).filter(kind=>REACTIONS().some(([key])=>key===kind)))];
}
function orderedReactionKinds(state){
  const first=new Map(reactionOrder(state).map((kind,index)=>[kind,index]));
  return REACTIONS().filter(([kind])=>state.reactions[kind]>0).sort((a,b)=>(state.reactions[b[0]]-state.reactions[a[0]])||((first.get(a[0])??Infinity)-(first.get(b[0])??Infinity)));
}
function reactionSummary(state,feedFooter=false,omitKind=null){
  const all=orderedReactionKinds(state),visibleKinds=omitKind?all.filter(([kind])=>kind!==omitKind):all,total=all.reduce((sum,[kind])=>sum+(+state.reactions[kind]||0),0),visibleTotal=visibleKinds.reduce((sum,[kind])=>sum+(+state.reactions[kind]||0),0);
  const shown=visibleKinds.slice(0,3),extra=visibleKinds.length-shown.length;
  if(feedFooter){
    const compactExtra=visibleKinds.length>2?visibleKinds.length-2:0;
    const html=shown.map(([kind])=>'<span class="reaction-summary-emoji" data-summary-kind="'+esc(kind)+'">'+reactionMark(kind)+'<span class="reaction-summary-count">'+reactionNumber(state.reactions[kind])+'</span></span>').join('')+(extra?'<span class="reaction-summary-more">+'+extra+'</span>':'')+(compactExtra?'<span class="reaction-summary-compact-more">+'+compactExtra+'</span>':'');
    const visible=shown.map(([kind,name,emoji])=>`${emoji} ${reactionNumber(state.reactions[kind])} (${name})`).join(', ')+(extra?`${shown.length?', ':''}+${extra}`:'');
    const label=total?`${visible}; ${reactionNumber(total)} reaction${total===1?'':'s'}, see who reacted`:'See who reacted';
    return{used:visibleKinds,html,label,total,visibleTotal};
  }
  const html=shown.map(([kind,label])=>'<span class="reaction-summary-emoji" data-summary-kind="'+esc(kind)+'">'+reactionMark(kind)+'<span class="reaction-summary-count">'+reactionNumber(state.reactions[kind])+'</span></span>').join('')+(extra?'<span class="reaction-summary-more">+'+extra+'</span>':'');
  const visible=shown.map(([kind,,emoji])=>emoji+reactionNumber(state.reactions[kind])).join('')+(extra?'+'+extra:'');
  const names=visibleKinds.map(([kind,name])=>name+' '+reactionNumber(state.reactions[kind])).join(', ');
  const label=visibleKinds.length?'See who reacted: '+visible+' ('+names+')':'See who reacted';
  return{used:visibleKinds,html,label,total,visibleTotal};
}
function reactionButtons(aid,s,detail=false,compact=false,moment=null,groupTarget=null){
  const feedFooter=!detail&&!compact&&!moment&&!groupTarget,clapTrigger=feedFooter||detail||(compact&&!moment&&!groupTarget),selected=reactionKind(s.my_reaction??(s.cheered?'clap':null)),counts=reactionCounts(s),summary=reactionSummary({...s,my_reaction:selected,reactions:counts},feedFooter,clapTrigger?selected:null);
  const choice=REACTIONS().find(([k])=>k===selected),emoji=choice?.[2]||'👏',triggerLabel=selected?(feedFooter&&selected==='heart'?'Remove your heart reaction':`Remove your ${emoji} reaction`):'React',triggerContent=selected?reactionMark(selected):feedFooter?reactionThumbIcon():clapTrigger?reactionClapIcon():reactionAddIcon()+'<span>React</span>';
  const attrs=REACTIONS().map(([k])=>'data-count-'+k+'="'+(counts[k]||0)+'"').join(' ');
  const choices=REACTIONS().map(([kind,label])=>'<button type="button" role="menuitemradio" aria-label="React with '+esc(label)+'" aria-checked="'+(selected===kind)+'" data-react="'+kind+'" tabindex="-1">'+reactionMark(kind)+'</button>').join('');
  const target=groupTarget?'data-group-reaction-group data-group-id="'+esc(groupTarget.id)+'" '+(groupTarget.updateId?'data-group-update-id="'+esc(groupTarget.updateId)+'"':'data-group-week="1"'):moment?'data-moment-reaction-group data-moment-owner="'+esc(moment.owner)+'" data-moment-week="'+esc(moment.week)+'"':'data-reaction-group data-aid="'+aid+'"';
  return '<div class="activity-reactions emoji-reactions'+(compact?' compact-reactions':'')+'" role="group" aria-label="Reactions" '+target+(feedFooter?' data-feed-footer="true"':'')+(detail?' data-detail-reactions="true"':'')+(clapTrigger?' data-clap-trigger="true"':'')+' data-mine="'+(selected||'')+'" data-reaction-order="'+reactionOrder(s).join(',')+'" '+attrs+'>'+
    '<div class="reaction-action"><button type="button" class="pf reaction-more" aria-label="'+esc(triggerLabel)+'" aria-pressed="'+!!selected+'" aria-haspopup="menu" aria-expanded="false">'+triggerContent+'</button></div>'+
    '<button type="button" class="pf reaction-count" aria-label="'+esc(summary.label)+'" aria-haspopup="dialog"'+(summary.visibleTotal?'':' hidden')+'><span class="reaction-summary" aria-hidden="true">'+summary.html+'</span></button>'+
    '<div class="reaction-picker" role="menu" aria-label="Choose a reaction" hidden><div class="reaction-options">'+choices+'</div></div></div>';
}

function wireReactionGroup(group,aid,changed){
  if(!group||group.dataset.bound)return;group.dataset.bound='1';
  const momentOwner=group.dataset.momentOwner,momentWeek=group.dataset.momentWeek,isMoment=!!(momentOwner&&momentWeek),groupId=group.dataset.groupId,groupUpdateId=group.dataset.groupUpdateId,isGroup=!!groupId,feedFooter=group.dataset.feedFooter==='true'||(!isMoment&&!isGroup&&!!group.closest('.activity-home .post-ft'));
  if(feedFooter)group.dataset.feedFooter='true';
  const footer=feedFooter?group.closest('.post-ft'):null,commentButton=footer?.querySelector('.activity-comments'),shareButton=footer?.querySelector('.activity-share');
  if(commentButton)commentButton.setAttribute('aria-label',commentActionLabel(commentCountFromButton(commentButton)));
  if(shareButton)shareButton.setAttribute('aria-label','Share activity');
  const showPeople=()=>{close();const removeMine=()=>choose(null);if(isMoment)achievementMomentCheers(momentOwner,momentWeek,removeMine);else if(isGroup)groupReactionCheers(groupId,groupUpdateId||null,removeMine);else activityCheers(aid,removeMine);};
  const owner=readOwner(),active=()=>group.isConnected&&readOwner()===owner;
  const more=$('.reaction-more',group),main=more,summary=$('.reaction-summary',group),count=$('.reaction-count',group),picker=$('.reaction-picker',group),options=$$('[data-react]',picker);
  let pendingReaction=null;
  let busy=false,state={my_reaction:group.dataset.mine||null,reactions:Object.fromEntries(REACTIONS().map(([k])=>[k,+group.getAttribute('data-count-'+k)||0])),reaction_order:(group.dataset.reactionOrder||'').split(',').filter(Boolean)};
  let hoverTimer=null,leaveTimer=null,heldOpen=false,highlighted=null,anchorRect=null;
  const highlight=(button,buzz=true)=>{if(!active()||!button||button===highlighted)return;highlighted?.classList.remove('is-highlighted');highlighted=button;button.classList.add('is-highlighted');if(buzz&&typeof Haptics!=='undefined')Haptics.tick();};
  const focusOption=(button,buzz=true)=>{highlight(button,buzz);button.focus({preventScroll:true});};
  const close=(focus=false)=>{
    listen(false);
    clearTimeout(hoverTimer);clearTimeout(leaveTimer);if(picker.hidden){if(focus===true&&active())main.focus({preventScroll:true});return;}picker.hidden=true;more.setAttribute('aria-expanded','false');heldOpen=false;
    group.appendChild(picker);if(closeReactionPicker===close)closeReactionPicker=null;
    if(focus&&active())main.focus({preventScroll:true});
  };
  const open=(focus=false)=>{
    if(busy||!active())return;
    if(!picker.hidden){if(focus)focusOption(highlighted||options[0],false);return;}
    if(closeReactionPicker&&closeReactionPicker!==close)closeReactionPicker();closeReactionPicker=close;
    clearTimeout(hoverTimer);clearTimeout(leaveTimer);document.body.appendChild(picker);picker.hidden=false;more.setAttribute('aria-expanded','true');
    listen(true);
    const footer=group.closest('.post-ft,.detail-social')||group.parentElement;
    const link=group.closest('.post')?.querySelector('.post-link'),content=link||footer.parentElement?.querySelector('.detail-primary')||footer;
    const box=(feedFooter?footer:content).getBoundingClientRect(),style=feedFooter?getComputedStyle(footer):link&&getComputedStyle(link),leftInset=style?parseFloat(style.paddingLeft)||0:0,rightInset=style?parseFloat(style.paddingRight)||0:0;
    const bounds={left:box.left+leftInset,right:box.right-rightInset,width:box.width-leftInset-rightInset},r=main.getBoundingClientRect(),vv=window.visualViewport;
    const width=Math.min(bounds.width,innerWidth-16),font=parseFloat(getComputedStyle(document.documentElement).fontSize);
    picker.style.width=width+'px';picker.style.setProperty('--reaction-columns',width>=426&&font<=16?'8':'4');
    const p=picker.getBoundingClientRect();anchorRect=r;
    const top=vv?.offsetTop||0,bottom=top+(vv?.height||innerHeight);
    picker.style.left=Math.max(8,Math.min(bounds.left,innerWidth-p.width-8))+'px';
    picker.style.top=Math.max(top+8,Math.min(r.top-p.height,bottom-p.height-8))+'px';
    highlighted?.classList.remove('is-highlighted');highlighted=null;if(typeof Haptics!=='undefined')Haptics.tick();
    if(focus)focusOption(options.find(b=>b.dataset.react===state.my_reaction)||options[0],false);
  };
  const draw=()=>{
    if(!active())return;
    const selected=state.my_reaction,choice=REACTIONS().find(([k])=>k===selected),emoji=choice?.[2]||'👏';
    group.dataset.mine=selected||'';group.dataset.reactionOrder=reactionOrder(state).join(',');more.dataset.kind=selected||'';
    const triggerLabel=selected?(group.dataset.feedFooter==='true'&&selected==='heart'?'Remove your heart reaction':`Remove your ${emoji} reaction`):'React';
    more.setAttribute('aria-label',triggerLabel);
    more.setAttribute('aria-pressed',String(!!selected));
    const clapTrigger=group.dataset.clapTrigger==='true';
    const triggerContent=selected?reactionMark(selected):group.dataset.feedFooter==='true'?reactionThumbIcon():clapTrigger?reactionClapIcon():reactionAddIcon()+'<span>React</span>';
    if(more._content!==triggerContent){more.innerHTML=triggerContent;more._content=triggerContent;}
    more.disabled=busy;group.setAttribute('aria-busy',String(busy));
    const compact=reactionSummary(state,group.dataset.feedFooter==='true',group.dataset.clapTrigger==='true'?state.my_reaction:null);
    if(summary._marks!==compact.html){summary.innerHTML=compact.html;summary._marks=compact.html;}
    count.hidden=!compact.visibleTotal;count.disabled=busy;count.setAttribute('aria-label',compact.label);
    for(const b of options){b.setAttribute('aria-checked',String(selected===b.dataset.react));b.disabled=busy;}
  };
  group._sync=fresh=>{if(!busy&&active()){state={my_reaction:reactionKind(fresh.my_reaction),reactions:reactionCounts(fresh),reaction_order:reactionOrder(fresh)};if(commentButton)commentButton.setAttribute('aria-label',commentActionLabel(commentCountFromButton(commentButton)));draw();}};
  const stopWatching=(isMoment||isGroup)?null:SocialData.watch(aid,fresh=>{if(!active())return false;if(fresh)group._sync(fresh);});
  const choose=async(next)=>{
    const focused=document.activeElement,restoreFocus=group.contains(focused)||picker.contains(focused),host=group.parentElement;
    close();if(busy||!active()||state.my_reaction===next)return;
    if(next&&(!pendingReaction||pendingReaction.kind!==next))pendingReaction={kind:next,client_id:crypto.randomUUID()};
    if(!next)pendingReaction=null;
    busy=true;const was=state,counts={...state.reactions};
    const order=reactionOrder(state);if(state.my_reaction){counts[state.my_reaction]=Math.max(0,(counts[state.my_reaction]||0)-1);if(!counts[state.my_reaction])order.splice(order.indexOf(state.my_reaction),1);}if(next){if(!counts[next])order.push(next);counts[next]=(counts[next]||0)+1;}
    state={my_reaction:next,reactions:counts,reaction_order:order};draw();if(typeof Haptics!=='undefined')Haptics.react();if(!next){main.classList.add('is-removing');setTimeout(()=>main.classList.remove('is-removing'),140);}
    try{
      const path=isMoment?`/api/achievement-moments/${encodeURIComponent(momentOwner)}/${momentWeek}/reaction`:isGroup?(groupUpdateId?`/api/groups/${encodeURIComponent(groupId)}/updates/${encodeURIComponent(groupUpdateId)}/reaction`:`/api/groups/${encodeURIComponent(groupId)}/weekly-reaction`):`/api/activities/${aid}/reaction`;
      let fresh=await api(path,next?json('POST',pendingReaction):{method:'DELETE'});if(readOwner()!==owner)return;
      if(!isMoment&&!isGroup&&!fresh.reactions)fresh=await api(`/api/activities/${aid}/social`);if(readOwner()!==owner)return;
      pendingReaction=null;
      if(!isMoment&&!isGroup){SocialData.remember(aid,fresh);socialChanged(aid);}if(active()){state={my_reaction:reactionKind(fresh.my_reaction),reactions:reactionCounts(fresh),reaction_order:reactionOrder(fresh)};changed?.(fresh);}return fresh;
    }catch(x){if(!isMoment&&!isGroup&&readOwner()===owner&&[401,403,404].includes(x.status))SocialData.forget(aid);if(active()){state=was;toast(x.message);}return null;}finally{busy=false;draw();if(restoreFocus&&readOwner()===owner&&(document.activeElement===document.body||document.activeElement===focused)){const button=active()?main:host?.querySelector('.reaction-more');if(button?.isConnected)button.focus({preventScroll:true});}}
  };
  if(feedFooter){
    main.onclick=e=>{e.preventDefault();e.stopPropagation();picker.hidden?open(true):close(true);};
    main.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();};
  }else cheerGesture(main,()=>{picker.hidden?open(true):close(true);},()=>{open();heldOpen=true;});
  // iOS keeps a held touch captured on its original button. Resolve the release
  // under the finger, so sliding onto a revealed choice selects it just once.
  if(!feedFooter){
    const release=main.onpointerup,cancel=main.onpointercancel,move=main.onpointermove;
    main.onpointermove=e=>{move(e);if(heldOpen){const b=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-react]');if(b&&picker.contains(b))highlight(b);}};
    main.onpointerup=e=>{const held=heldOpen;release(e);if(held){const b=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-react]');if(b&&picker.contains(b))choose(b.dataset.react===state.my_reaction?null:b.dataset.react);}};
    main.onpointercancel=e=>{cancel(e);close();};
  }
  main.addEventListener('keydown',e=>{if(e.key==='ArrowDown'){e.preventDefault();open(true);}});
  if(!isMoment&&!isGroup)SocialData.warm(count,aid);
  count.onclick=e=>{e.preventDefault();e.stopPropagation();showPeople();};
  for(const b of options){b.onclick=e=>{e.preventDefault();e.stopPropagation();choose(b.dataset.react===state.my_reaction?null:b.dataset.react);if(active())main.focus({preventScroll:true});};b.addEventListener('pointerenter',()=>{if(!picker.hidden)highlight(b);});}
  picker.addEventListener('keydown',e=>{
    const i=options.indexOf(document.activeElement),columns=+(picker.style.getPropertyValue('--reaction-columns')||4);let next=null;
    if(e.key==='ArrowRight')next=(i+1)%options.length;
    if(e.key==='ArrowLeft')next=(i+options.length-1)%options.length;
    if(e.key==='ArrowDown')next=(i+columns)%options.length;
    if(e.key==='ArrowUp')next=(i+options.length-columns)%options.length;
    if(e.key==='Home')next=0;if(e.key==='End')next=options.length-1;
    if(next!==null){e.preventDefault();focusOption(options[next]);}
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close(true);}
    if(e.key==='Tab')close(true);
  });
  const outside=e=>{if(!picker.hidden&&!group.contains(e.target)&&!picker.contains(e.target))close();};
  const escape=e=>{if(e.key==='Escape'&&!picker.hidden){e.preventDefault();close(true);}};
  // A queued page scroll can arrive after opening at the already-scrolled position.
  const scroll=e=>{if(picker.contains(e.target))return;if(!active()||!anchorRect){close();return;}const now=main.getBoundingClientRect();if(['left','top','width','height'].some(k=>Math.abs(now[k]-anchorRect[k])>.5))close();};
  const resize=()=>close();
  function listen(on){const method=on?'addEventListener':'removeEventListener';document[method]('pointerdown',outside,true);document[method]('keydown',escape);window[method]('scroll',scroll,true);window[method]('resize',resize);}
  const enter=e=>{if(e.pointerType==='mouse'&&matchMedia('(hover: hover)').matches){clearTimeout(leaveTimer);hoverTimer=setTimeout(()=>open(),250);}};
  const leave=e=>{if(e.pointerType==='mouse'){clearTimeout(hoverTimer);leaveTimer=setTimeout(()=>close(),200);}};
  const action=$('.reaction-action',group);action.addEventListener('pointerenter',enter);action.addEventListener('pointerleave',leave);
  picker.addEventListener('pointerenter',()=>clearTimeout(leaveTimer));picker.addEventListener('pointerleave',leave);
  viewResources.set(group,()=>{stopWatching?.();close();picker.remove();});
  draw();
}

const VIS = {me: 'Only me', friends: 'Friends', everyone: 'Everyone on this Kinetta'};
const VIS_SHORT = {me: 'Only me', friends: 'Friends', everyone: 'Everyone'};
const DETAIL_NAMES = {map: 'Map', heart_rate: 'Heart rate', pace: 'Pace and speed', splits: 'Splits and laps', elevation: 'Elevation',
  calories: 'Calories', description: 'Description', device: 'Device or watch'};
Object.assign(IC, {
  // a party popper (2026-10-12, was a star): the cone fills in once you've cheered
  cheer: '<path class="cone" d="M3.5 20.5 8 9l7 7z"/><path d="M10.5 6.5c.4-1.4-.3-2.4-1.3-2.8M17.5 13.5c1.4-.4 2.4.3 2.8 1.3M13 9.5c1-2.3 2.6-3.4 5-3.2"/><path d="M14.5 3v1M20.5 9h-1M18 4.8l-.7.7M21 4l-.1.1"/>',
  comment: '<path d="M7 6h10a4.5 4.5 0 0 1 4.5 4.5v0a4.5 4.5 0 0 1-4.5 4.5h-3l-3.5 3.5 1-3.5H7a4.5 4.5 0 0 1-4.5-4.5v0A4.5 4.5 0 0 1 7 6Z"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  people: '<circle cx="9" cy="8" r="3.2"/><circle cx="17" cy="9.5" r="2.5"/><path d="M3 20c.8-3.5 3.2-5.5 6-5.5s5.2 2 6 5.5M15 15c2.6 0 4.6 1.6 5.5 4.5"/>',
  'user-plus': '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c.8-3.5 3.2-5.5 6-5.5 1.8 0 3.4.8 4.6 2.2M19 8v6M16 11h6"/>',
});
const trimName = (m) => (!m ? 'Off' : imp() ? {200: '⅛ mi', 400: '¼ mi', 800: '½ mi'}[m] : `${m} m`);
const profileHref = (p) => `/people/${encodeURIComponent(p.login)}`;
const personLink = (p, label = p.name) => `<a class="person-link" href="${profileHref(p)}">${avatar(p)}<span class="grow"><b>${esc(label)}</b><small class="muted">@${esc(p.login)}</small></span></a>`;

// A tap reacts immediately. A long press opens reaction choices and consumes the following click.
function cheerGesture(button, toggle, show) {
  if (!button || button.dataset.cheerBound) return;
  button.dataset.cheerBound = '1';
  button.title = 'Tap to send or remove this reaction. Hold to choose a reaction.';
  let timer = null, origin = null, suppressUntil = 0, held = false;
  const clear = () => { clearTimeout(timer); timer = null; origin = null; button.classList.remove('cheer-wait'); };
  button.onpointerdown = (e) => {
    clear(); held = false; suppressUntil = 0;
    if (e.isPrimary === false || e.button !== 0) return;
    origin = {x: e.clientX, y: e.clientY};
    timer = setTimeout(() => {
      clear();
      if (!button.isConnected) return;
      held = true; suppressUntil = Date.now() + 1000;
      show();
    }, 500);
  };
  button.onpointermove = (e) => { if (origin && Math.hypot(e.clientX - origin.x, e.clientY - origin.y) > 10) clear(); };
  button.onpointerup = () => { if (held) suppressUntil = Date.now() + 1000; held = false; clear(); };
  button.onpointercancel = () => { held = false; clear(); }; button.onpointerleave = clear;
  button.onclick = (e) => {
    e.preventDefault(); e.stopPropagation(); clear();
    if (e.detail !== 0 && Date.now() < suppressUntil) { suppressUntil = 0; return; }
    toggle();
  };
  button.oncontextmenu = (e) => {
    e.preventDefault(); e.stopPropagation(); clear();
    if (Date.now() >= suppressUntil) { suppressUntil = Date.now() + 1000; show(); }
  };
  viewResources.set(button, clear);
}

function reactionPeopleSheet({initial=null,load,watch=null,removeMine=null}){
  cleanViews();const owner=readOwner();
  sheet('Reactions','<div class="reaction-filters" role="tablist" aria-label="Filter reactions"></div><div class="cheers-list social-people" role="list" aria-busy="true"></div><p class="social-read-status small muted" role="status"></p>',box=>{
    const list=$('.cheers-list',box),filters=$('.reaction-filters',box),status=$('.social-read-status',box),dialog=box.closest('.sheet'),current=()=>list.isConnected&&owner===readOwner();
    dialog.classList.add('reaction-sheet');let state=initial,filter=null,shown=null,filterMarkup=null;
    const draw=fresh=>{
      if(!current())return;
      state=fresh||{cheers:[]};const people=Array.isArray(state.cheers)?state.cheers:[],counts=people.reduce((all,p)=>{const kind=reactionKind(p.kind||'clap');all[kind]=(all[kind]||0)+1;return all;},{});
      if(filter&&!counts[filter])filter=null;
      const first=new Map(reactionOrder(state).map((kind,index)=>[kind,index]));
      const kinds=REACTIONS().filter(([kind])=>counts[kind]).sort((a,b)=>(counts[b[0]]-counts[a[0]])||((first.get(a[0])??Infinity)-(first.get(b[0])??Infinity)));
      const controls=[`<button type="button" role="tab" class="linkbtn" data-reaction-filter="" aria-selected="${!filter}" aria-label="Show all ${people.length} reactions">All <span>${people.length}</span></button>`,...kinds.map(([kind,label])=>`<button type="button" role="tab" class="linkbtn" data-reaction-filter="${kind}" aria-selected="${filter===kind}" aria-label="Show ${counts[kind]} ${esc(label)} reaction${counts[kind]===1?'':'s'}">${reactionMark(kind)} <span>${counts[kind]}</span></button>`)].join('');
      if(filters._markup!==controls){const focused=filters.contains(document.activeElement)?document.activeElement.dataset.reactionFilter:null;filters.innerHTML=controls;filters._markup=controls;if(focused!==null)($(`[data-reaction-filter="${focused}"]`,filters)||$('button',filters))?.focus({preventScroll:true});}
      for(const button of $$('[data-reaction-filter]',filters))button.onclick=()=>{if(!current())return;filter=button.dataset.reactionFilter||null;draw(state);$(`[data-reaction-filter="${filter||''}"]`,filters)?.focus({preventScroll:true});};
      const filtered=filter?people.filter(person=>reactionKind(person.kind||'clap')===filter):people;
      const html=cheersPeople(filtered,removeMine);if(shown!==html){list.innerHTML=html;shown=html;}
      list.setAttribute('aria-busy','false');
      for(const button of $$('[data-remove-reaction]',list))button.onclick=async event=>{
        event.preventDefault();event.stopPropagation();if(!current()||button.disabled)return;button.disabled=true;
        const result=await removeMine?.();if(!current())return;
        if(Array.isArray(result?.cheers)){draw(result);status.textContent='';}else await refresh();
        if(!current())return;
        ($(`[data-reaction-filter="${filter||''}"]`,filters)||$('button',filters))?.focus({preventScroll:true});
        if(button.isConnected)button.disabled=false;
      };
    };
    if(initial)draw(initial);
    if(watch)viewResources.set(list,watch(fresh=>{if(!current())return false;if(fresh)draw(fresh);}));
    const refresh=async()=>{try{const fresh=await load();if(!current()||!fresh)return;draw(fresh);status.textContent='';}
      catch(error){if(!current())return;if([401,403,404].includes(error.status))draw(null);list.setAttribute('aria-busy','false');status.innerHTML=`${esc(loadErrorCopy(error))} <button type="button" class="linkbtn" data-retry>Retry</button>`;$('[data-retry]',status).onclick=refresh;}};
    refresh();
  });
}

function activityCheers(aid,removeMine=null){
  const cached=SocialData.peek(aid);
  reactionPeopleSheet({initial:cached,load:()=>SocialData.read(aid),watch:changed=>SocialData.watch(aid,changed),removeMine});
}

function achievementMomentCheers(owner,week,removeMine=null){
  const path=`/api/achievement-moments/${encodeURIComponent(owner)}/${week}/reactions`;
  reactionPeopleSheet({load:()=>api(path),removeMine});
}

// the number on the Me tab: friend requests waiting; unread notifications belong to the Home bell
const Social = {
  at: 0,
  count: () => Number.isInteger(App.me?.friend_requests) ? App.me.friend_requests : 0,
  badge() {
    const a = $('nav.tabs a[data-tab="me"]'); if (!a) return;
    const n = Social.count(); let b = $('.tab-n', a);
    const un = (App.me && App.me.notifications) || 0;
    $$('.bell').forEach(link => link.setAttribute('aria-label', `Notifications${un ? `, ${un} new` : ''}`));
    if (typeof Native !== 'undefined' && Native.setBadge) Native.setBadge(un);
    $$('[data-friend-waiting]').forEach(node=>{const waiting=Number.isInteger(App.me?.friend_requests)?App.me.friend_requests:0;node.hidden=!waiting;node.textContent=`${waiting} waiting`;});
    if(Number.isInteger(App.me?.friend_count))$$('[data-friend-count]').forEach(node=>node.textContent=friendCountText(App.me.friend_count));
    $$('.bell-dot').forEach((d) => { d.hidden = !un; d.classList.toggle('many',un>9); d.textContent = un > 9 ? '9+' : un || ''; });
    if (!n) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement('span'); b.className = 'tab-n'; a.append(b); }
    b.innerHTML = `${n > 9 ? '9+' : n}<span class="vh"> new friend request${n === 1 ? '' : 's'}</span>`;
  },
  refresh() {
    Social.badge();
    if (!App.me || !navigator.onLine) return;
    const account = readOwner();
    if (Social.owner !== account) { Social.owner = account; Social.at = 0; }
    if (Date.now() - Social.at < 60000) return;
    Social.at = Date.now();
    api('/api/notifications/count').then((r) => { if (account !== readOwner() || !App.me) return; App.me.notifications = r.unread; App.me.friend_requests = r.friend_requests;if(Number.isInteger(r.friend_count))App.me.friend_count=r.friend_count; Social.badge(); }).catch(() => {});
  },
  set(n) { if (App.me && n != null) { App.me.friend_requests = n; Social.badge(); } },
};

// ---------- Activity tab: the Feed (yours and your friends', newest first) ----------
// Both readers use the same (time, id) cursor, including activities starting at exactly the same time.
const FEED_N = 15;
// Own private workouts stay visible here. Cached rows explicitly private to someone else never paint.
const visibleFeedRows=rows=>rows.filter(a=>!a.owner||(App.me?.login&&a.owner.login===App.me.login)||a.visibility!=='me');
const feedRowKey=a=>`${a.kind==='achievement_moment'?'moment':'activity'}:${a.id}`;
function achievementBadgeMarkup(badge,className=''){
  const code=String(badge?.code||''),rank=Number(badge?.rank),icon=String(badge?.icon||'');
  if(!code||!Number.isSafeInteger(rank)||rank<1||rank>10000||!/^\/static\/[A-Za-z0-9_./-]+(?:\?v=[A-Za-z0-9._-]+)?$/.test(icon)||icon.includes('/../'))return '';
  return `<span class="me-featured-medal achievement-badge-art ${esc(className)}" data-showcase-code="${esc(code)}" role="img" aria-label="Achievement badge, level ${rank}"><img class="me-featured-icon" src="${esc(icon)}" alt="" aria-hidden="true" loading="eager" decoding="async"></span>`;
}
function feedCard(a,options={}){
  if(a.kind==='achievement_moment'){
    const p=a.owner,name=esc(p.name||p.login),track=a.is_track?svg('globe','achievement-moment-track'):'',extra=a.extra_count?` and ${a.extra_count} more`:'',badge=achievementBadgeMarkup(a.badge,'achievement-moment-badge');
    return `<article class="card achievement-moment" data-feed-key="${esc(feedRowKey(a))}"><div class="post-hd achievement-moment-body">
      <a class="post-av" href="${profileHref(p)}" aria-label="${name}’s profile">${avatar(p)}</a><div class="ph-txt achievement-moment-copy">
        <p><a class="achievement-moment-name" href="${profileHref(p)}">${name}</a> reached ${esc(a.title)}${track}${extra}</p></div>${badge}</div>
      <div class="post-ft"><time class="achievement-moment-time" datetime="${esc(a.start_time)}">${esc(when(a.start_time))}</time>${reactionButtons(null,a,false,true,{owner:p.login,week:a.week_start})}</div></article>`;
  }
  return postCard(a,options).replace('<article class="card post','<article data-feed-key="'+esc(feedRowKey(a))+'" class="card post');
}
async function feedPage(before,size=FEED_N) {
  const b=before?'&before='+encodeURIComponent(typeof before==='string'?before:before.start_time)+(before.id?'&before_id='+before.id:''):'';
  const [mine,theirs]=await Promise.all([readOnce(`/api/activities?limit=${size}${b}`),readOnce(`/api/feed/friends?limit=${size}${b}`)]);
  const all=visibleFeedRows(mine.concat(theirs)).sort((x,y)=>new Date(y.start_time)-new Date(x.start_time)||y.id-x.id),rows=all.slice(0,size);
  return {rows,more:all.length>size||mine.length===size||theirs.length===size,friends:rows.filter(a=>a.owner).length};
}

function activityGroupStripHtml(data){
  const group=data.next;if(!group?.event_date)return '';
  const combined=group.total!==undefined,value=Number(combined?group.total:group.your_total)||0,target=Number(group.goal_target)||0;
  const progress=Math.min(target||1,Math.max(0,value)),weeks=group.weeks_to_event||0;
  const timing=group.days_to_event===0?'Event today':`${weeks} ${weeks===1?'week':'wk'} to go`;
  const sharing=Number(group.sharing_member_count)||0;
  const more=data.more_count?`<a class="feed-groups-more" href="/activity?view=groups" aria-label="See ${data.more_count} more ${data.more_count===1?'group':'groups'}">+${data.more_count}</a>`:'';
  return `<section class="feed-social-strip feed-groups-strip" aria-label="Next group event"><div class="feed-groups-row">
    <a class="row-link feed-groups-link" href="/groups/${encodeURIComponent(group.id)}"><span class="ri">${svg('people')}</span><span class="grow feed-groups-copy"><b>${esc(group.title)} · ${esc(timing)}</b><small>${combined?`${esc(groupAmount(value,group.goal_unit))} of ${esc(groupAmount(target,group.goal_unit))} · from ${sharing} of ${group.member_count}`:`You: ${esc(groupAmount(value,group.goal_unit))} of ${esc(groupAmount(target,group.goal_unit))}`}</small><progress class="feed-group-progress" max="${target||1}" value="${progress}" aria-label="${combined?'Group progress':'Your progress'}" aria-valuetext="${esc(groupAmount(value,group.goal_unit))} of ${esc(groupAmount(target,group.goal_unit))}"></progress></span><span class="chev">${svg('chev')}</span></a>
    ${more}</div></section>`;
}
function activityGroupStripLongPress(box,mute){
  if(typeof box?.addEventListener!=='function')return;
  let timer=null,origin=null,pointerId=null,pointerType=null,suppressUntil=0,held=false;
  const inGroupLink=event=>event.target instanceof Element&&!!event.target.closest('.feed-groups-link');
  const cancel=()=>{clearTimeout(timer);timer=null;origin=null;pointerId=null;pointerType=null;};
  const fire=()=>{if(held)return;held=true;suppressUntil=Date.now()+1000;clearTimeout(timer);timer=null;mute();};
  const down=event=>{
    if(!inGroupLink(event)||event.target.closest('.feed-groups-more,[data-group-strip-show]')||event.isPrimary===false||event.button!==0)return;
    cancel();held=false;suppressUntil=0;origin={x:event.clientX,y:event.clientY};pointerId=event.pointerId;pointerType=event.pointerType;
    timer=setTimeout(()=>{if(box.isConnected&&origin)fire();},500);
  };
  const move=event=>{if(!held&&origin&&event.pointerId===pointerId&&Math.hypot(event.clientX-origin.x,event.clientY-origin.y)>10)cancel();};
  const end=event=>{if(pointerId!==null&&event.pointerId!==pointerId)return;clearTimeout(timer);timer=null;if(held)suppressUntil=Date.now()+1000;origin=null;pointerId=null;pointerType=null;};
  const click=event=>{if(!inGroupLink(event)||event.detail===0||!(held||Date.now()<suppressUntil))return;event.preventDefault();event.stopPropagation();held=false;suppressUntil=0;};
  const context=event=>{if(!inGroupLink(event))return;if(origin&&pointerType!=='mouse'){event.preventDefault();fire();}else if(Date.now()<suppressUntil)event.preventDefault();};
  box.addEventListener('pointerdown',down);box.addEventListener('click',click,true);box.addEventListener('contextmenu',context);
  document.addEventListener('pointermove',move,true);document.addEventListener('pointerup',end,true);document.addEventListener('pointercancel',end,true);
  viewResources.set(box,()=>{cancel();box.removeEventListener('pointerdown',down);box.removeEventListener('click',click,true);box.removeEventListener('contextmenu',context);document.removeEventListener('pointermove',move,true);document.removeEventListener('pointerup',end,true);document.removeEventListener('pointercancel',end,true);});
}
async function activityGroupStrip(box,owner){
  const live=()=>box?.isConnected&&owner===readOwner();
  async function draw(){
    if(!live())return;
    try{
      const data=await api('/api/groups/activity-strip');if(!live())return;
      if(data.muted&&data.has_upcoming)box.innerHTML='<div class="feed-groups-muted"><span class="small muted">Group strip is hidden</span><button type="button" class="linkbtn" data-group-strip-show>Show</button></div>';
      else if(data.next)box.innerHTML=activityGroupStripHtml(data);
      else box.replaceChildren();
      box.dataset.loaded='true';
      $('[data-group-strip-show]',box)?.addEventListener('click',()=>change(false));
    }catch(_){if(live()){box.replaceChildren();box.dataset.loaded='true';}}
  }
  async function change(muted){
    if(!live())return;
    try{await api('/api/groups/activity-strip',json('POST',{muted}));if(live()){await draw();$(muted?'[data-group-strip-show]':'.feed-groups-link',box)?.focus({preventScroll:true});}}
    catch(error){if(live())toast(error.message);}
  }
  activityGroupStripLongPress(box,()=>change(true));
  return draw();
}

// The offer window uses the signed-in account's civil clock; the recap itself reuses Monday–Sunday dates.
function weeklyRecapWindow(now=new Date(),zone=tz()){
  const parts=new Intl.DateTimeFormat('en-US',{timeZone:zone,weekday:'short',hour:'2-digit',hourCycle:'h23'}).formatToParts(now),get=k=>parts.find(p=>p.type===k)?.value;
  const date=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now),part=k=>date.find(p=>p.type===k)?.value;
  const today=`${part('year')}-${part('month')}-${part('day')}`,weekday=get('weekday'),hour=Number(get('hour')),offset=weekday==='Mon'?1:0;
  return {visible:weekday==='Mon'||weekday==='Sun'&&hour>=18,start:Recaps.startFor('week',today,offset),offset};
}
function weeklyRecapDismissKey(server,account,start){return `fit.weekly-recap:${server}:${account}:${start}`;}
function weeklyRecapUsual(rows,start){
  const weeks=new Map();for(const row of rows||[]){const day=String(row.p||'').slice(0,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||day>=start)continue;
    const week=weeks.get(day)||{start:day,distance_m:0,time_s:0,activities:0};week.distance_m+=Number(row.d)||0;week.time_s+=Number(row.t)||0;week.activities+=Number(row.n)||0;weeks.set(day,week);}
  const past=[...weeks.values()].filter(w=>w.distance_m>0).sort((a,b)=>a.start.localeCompare(b.start)).slice(-6);
  return past.length>=3?{weeks:past.length,distance_m:past.reduce((n,w)=>n+w.distance_m,0)/past.length,time_s:past.reduce((n,w)=>n+w.time_s,0)/past.length}:null;
}
function weeklyRecapDays(data){
  const names=[['Mon','Monday'],['Tue','Tuesday'],['Wed','Wednesday'],['Thu','Thursday'],['Fri','Friday'],['Sat','Saturday'],['Sun','Sunday']],rows=data.days||[],byDay=new Map(rows.map(row=>[String(row.day).slice(0,10),row])),metric=rows.some(row=>Number(row.distance_m)>0)?'distance':'time',value=row=>metric==='distance'?Number(row.distance_m)||0:Number(row.time_s)||0,max=Math.max(1,...rows.map(value)),start=new Date(data.start+'T12:00:00Z');
  const today=String(data.today||'').slice(0,10),end=String(data.end||'').slice(0,10),lastActive=rows.filter(row=>Number(row.activities)>0).map(row=>String(row.day).slice(0,10)).sort().at(-1)||'';
  return Array.from({length:7},(_,i)=>{const day=new Date(start);day.setUTCDate(day.getUTCDate()+i);const iso=day.toISOString().slice(0,10),row=byDay.get(iso)||{},active=Number(row.activities)>0,amount=value(row);return{day:iso,label:names[i][0],name:names[i][1],active,current:iso===today||(today>=end&&iso===lastActive),activities:Number(row.activities)||0,distance_m:Number(row.distance_m)||0,time_s:Number(row.time_s)||0,metric,value:amount,ratio:active?Math.max(0,Math.min(1,amount/max)):0,level:active?Math.max(1,Math.round(amount/max*5)):0};});
}
function weeklyRecapMedals(data,catalog,start,end){
  return (data?.tracks||[]).flatMap(track=>(track.tiers||[]).filter(tier=>String(tier.day||'')>=start&&String(tier.day||'')<end).map(tier=>{
    const level=(catalog?.tracks?.[track.code]?.levels||[])[Math.max(0,Number(tier.rank)-1)];
    return {day:String(tier.day),rank:Number(tier.rank)||0,label:String(tier.name||level?.name||track.label||'Medal'),icon:typeof level?.icon==='string'?level.icon:''};
  })).sort((a,b)=>a.day.localeCompare(b.day)||a.rank-b.rank);
}
function weeklyRecapDateLabel(start,end){
  const first=new Date(start+'T12:00:00Z'),last=new Date(end+'T12:00:00Z');last.setUTCDate(last.getUTCDate()-1);
  const fmt=d=>fdate(d.toISOString(),{timeZone:'UTC',month:'short',day:'numeric'});return `${fmt(first)}–${fmt(last)}`;
}
function weeklyRecapPictureDateLabel(start,end){
  const first=new Date(start+'T12:00:00Z'),last=new Date(end+'T12:00:00Z');last.setUTCDate(last.getUTCDate()-1);
  const fmt=d=>d.toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric'});return `${fmt(first)}–${fmt(last)}`;
}
function weeklyRecapSportLabel(sport){const key=String(sport||'');return SPORT_NAMES[key]||key.replace(/[-_]+/g,' ').replace(/\b\w/g,c=>c.toUpperCase());}
function weeklyRecapShortDuration(seconds){return U.time(Math.max(0,Number(seconds)||0));}
function weeklyRecapRecordDuration(seconds){const elapsed=Math.max(0,Math.floor(Number(seconds)||0));return `${Math.floor(elapsed/60)}:${String(elapsed%60).padStart(2,'0')}`;}
function weeklyRecapSingleLine(ctx,value,max=896,size=26){
  const text=String(value);if(!ctx)return text;ctx.font=`600 ${size}px ${ShareArt.family()}`;if(ctx.measureText(text).width<=max)return text;
  const chars=[...text],suffix='...';let low=0,high=chars.length;
  while(low<high){const mid=Math.ceil((low+high)/2),candidate=chars.slice(0,mid).join('').trimEnd()+suffix;if(ctx.measureText(candidate).width<=max)low=mid;else high=mid-1;}
  return chars.slice(0,low).join('').trimEnd()+suffix;
}
function weeklyRecapHighlightLines(data,medals,ctx=null){
  const items=data.highlights||[],longest=items.find(item=>item.kind==='longest'),record=items.find(item=>item.kind==='record'),rows=[];
  if(longest)rows.push(`Longest ${(weeklyRecapSportLabel(longest.sport)||'activity').toLowerCase()} · ${U.dist(Number(longest.distance_m)||0,1)} ${U.du()}`);
  if(record)rows.push(`New ${weeklyRecapSportLabel(record.sport)||'activity'} record · ${weeklyRecapRecordDuration(record.elapsed_s)} · ${record.label||'Record'}`);
  if(medals?.length)rows.push(`New medal · ${medals[0].label}`);
  if(Number(data.streak_weeks)>=2)rows.push(`${data.streak_weeks}-week streak`);
  return rows.slice(0,2).map(row=>weeklyRecapSingleLine(ctx,row));
}
function weeklyRecapComparison(value,usual){
  if(!usual||!Number(usual)||!Number(value))return '';
  const percent=Math.round((Number(value)-Number(usual))/Number(usual)*100);if(Math.abs(percent)<=5)return 'About usual';
  return `${Math.abs(percent)}% ${percent<0?'less':'more'} than usual`;
}
function weeklyRecapFacts(data){
  const days=Number(data.active_days)||0,workouts=Number(data.activities)||0;
  if(!Number(data.distance_m)&&workouts)return `Active ${days} of 7 days`;
  return `Active ${days} of 7 days · ${workouts} workout${workouts===1?'':'s'}`;
}
function weeklyRecapHeroPlacement(g,value,unit,x,width){
  const family=ShareArt.family(),unitGap=unit?16:0;g.font=`600 28px ${family}`;const unitWidth=unit?g.measureText(unit).width:0,maxValue=Math.max(40,width-unitWidth-unitGap);
  let size=86;for(;size>48;size-=2){g.font=`800 ${size}px ${family}`;if(g.measureText(String(value)).width<=maxValue)break;}
  g.font=`800 ${size}px ${family}`;const valueWidth=g.measureText(String(value)).width;
  return{size,valueWidth,maxValue,unitX:x+valueWidth+unitGap,unitWidth,unitMax:Math.max(12,width-valueWidth-unitGap)};
}
function weeklyRecapLayout(data,usual,medals,ctx){
  const top=270,footer=1228,heroHeight=218,sectionGap=24,chartMinHeight=260,highlightHeadingHeight=42,highlightRowHeight=38,highlightFactGap=8,highlightTitleBaseline=25,highlightLineBaseline=25;
  const highlightLines=weeklyRecapHighlightLines(data,medals,ctx),highlightHeight=highlightLines.length?highlightHeadingHeight+highlightLines.length*highlightRowHeight:0;
  const factsBaseline=footer-32,factsTop=factsBaseline-30,highlightsBottom=factsTop-highlightFactGap,highlightsY=highlightsBottom-highlightHeight;
  const chartY=top+heroHeight+sectionGap,chartBottom=highlightHeight?highlightsY-sectionGap:factsTop-sectionGap,chartHeight=Math.max(chartMinHeight,chartBottom-chartY),rows=[];
  rows.push({kind:'hero',y:top,height:heroHeight});rows.push({kind:'chart',y:chartY,height:chartHeight});
  if(highlightHeight)rows.push({kind:'highlights',y:highlightsY,height:highlightHeight,lines:highlightLines});
  rows.push({kind:'facts',y:factsBaseline,height:30});
  return{rows,footer,metric:(data.days||[]).some(day=>Number(day.distance_m)>0)?'distance':'time',highlightHeadingHeight,highlightRowHeight,highlightTitleBaseline,highlightLineBaseline,sectionGap,highlightFactGap,chartMinHeight};
}
function weeklyRecapHtml(data,usual,medals){
  const best=data.owner_best_effort,days=weeklyRecapDays(data),shown=medals.slice(0,3),extra=medals.length-shown.length;
  const daySummary=d=>!d.active?'no workout':d.value>0?d.metric==='distance'?`${U.dist(d.value,1)} ${U.du()}`:dur(d.value,true):`${d.activities} workout${d.activities===1?'':'s'}`;
  return `<section class="card recap-offer weekly-recap" data-weekly-recap data-start="${esc(data.start)}"><div class="weekly-recap-copy">
    <div class="weekly-recap-head"><div><h2>Your week</h2><p class="small muted">${esc(weeklyRecapDateLabel(data.start,data.end))}</p></div><div class="weekly-recap-actions"><button type="button" class="icon-btn" data-weekly-recap-share aria-label="Share weekly recap">${svg('share')}</button><button type="button" class="icon-btn" data-weekly-recap-dismiss aria-label="Dismiss this week’s recap">${svg('close')}</button></div></div>
    <div class="weekly-recap-metrics"><div><b class="num">${esc(U.dist(data.distance_m||0,1))} ${esc(U.du())}</b><small>Distance${usual?` · ${esc(U.dist(usual.distance_m,1))} ${esc(U.du())} usual`:''}</small></div><div><b class="num">${esc(dur(data.time_s||0,true))}</b><small>Time${usual?` · ${esc(dur(usual.time_s,true))} usual`:''}</small></div></div>
    ${best||shown.length?`<div class="weekly-recap-highlights">${best?`<p class="weekly-recap-best"><b>Best effort</b> · ${esc(best.label)} · ${esc(dur(best.elapsed_s))}</p>`:''}${shown.length?`<div class="weekly-recap-medals" role="list" aria-label="New medals this week">${shown.map(m=>`<span class="weekly-recap-medal" role="listitem" aria-label="${esc(m.label)}"><img src="${esc(m.icon)}" alt="" aria-hidden="true" loading="eager" decoding="async"><span>${esc(m.label)}</span></span>`).join('')}${extra?`<span class="weekly-recap-medal-more">+${extra} more</span>`:''}</div>`:''}</div>`:''}
    <div class="weekly-recap-days" role="group" aria-label="Activity days, Monday to Sunday"><i class="weekly-recap-average" aria-hidden="true"></i>${days.map(d=>`<span class="weekly-recap-day${d.current?' is-current':''}" role="img" aria-label="${esc(`${d.name}: ${daySummary(d)}`)}"><i class="weekly-recap-day-track" aria-hidden="true"><b class="weekly-recap-day-bar${d.active?' is-active':''}${d.current?' is-current':''}" data-level="${d.level}"></b></i><small aria-hidden="true">${d.label}</small></span>`).join('')}</div>
  </div></section>`;
}
let weeklyRecapCatalogPromise=null;
function weeklyRecapApplyBarStyles(card,days){
  const chart=card?.querySelector('.weekly-recap-days');if(!chart)return;
  const max=Math.max(1,...days.map(day=>day.value)),average=Math.min(1,days.reduce((sum,day)=>sum+day.value,0)/(days.length*max));chart.style.setProperty('--average-ratio',String(average));
  chart.querySelectorAll('.weekly-recap-day-bar').forEach((bar,index)=>bar.style.setProperty('--bar-ratio',`${Math.round((days[index]?.ratio||0)*100)}%`));
}
function weeklyRecapCatalog(){
  if(!weeklyRecapCatalogPromise)weeklyRecapCatalogPromise=fetch((Native.base||'')+'/static/profile.achievement-levels.json?v=__ASSET_HASH__',{credentials:Native.on?'omit':'same-origin',headers:Native.headers()}).then(r=>r.ok?r.json():{}).catch(()=>({}));
  return weeklyRecapCatalogPromise;
}
function weeklyRecapPicture(data,usual,medals,days){
  return (async()=>{
    await document.fonts.ready;const canvas=document.createElement('canvas');canvas.width=1080;canvas.height=1350;
    const g=canvas.getContext('2d'),p=ShareArt.palette(),gradient=g.createLinearGradient(0,0,1080,1350);gradient.addColorStop(0,col('--share-action'));gradient.addColorStop(1,col('--share-brand'));
    g.fillStyle=gradient;g.fillRect(0,0,1080,1350);g.fillStyle=p.bg;g.beginPath();g.roundRect(54,48,972,1254,32);g.fill();
    const layout=weeklyRecapLayout(data,usual,medals,g),row=kind=>layout.rows.find(item=>item.kind===kind),hero=row('hero'),chart=row('chart'),highlights=row('highlights'),facts=row('facts'),M=92,W=896,tileWidth=416;
    ShareArt.text(g,'Your week',M,145,62,{color:p.text,max:W,weight:750});ShareArt.text(g,weeklyRecapPictureDateLabel(data.start,data.end),M,205,32,{color:p.muted,max:W});
    g.strokeStyle=p.line;g.lineWidth=2;g.beginPath();g.moveTo(M,244);g.lineTo(M+W,244);g.stroke();
    const distance=Number(data.distance_m)||0,time=Number(data.time_s)||0,hasDistance=distance>0;
    const heroItems=hasDistance?[
      {label:'Distance',value:U.dist(distance,1),unit:U.du(),comparison:weeklyRecapComparison(distance,usual?.distance_m)},
      {label:'Time',value:weeklyRecapShortDuration(time),unit:'',comparison:weeklyRecapComparison(time,usual?.time_s)},
    ]:[
      {label:'Workouts',value:String(Number(data.activities)||0),unit:'',comparison:''},
      {label:'Time',value:weeklyRecapShortDuration(time),unit:'',comparison:weeklyRecapComparison(time,usual?.time_s)},
    ];
    heroItems.forEach((item,i)=>{
      const x=M+i*448,placement=weeklyRecapHeroPlacement(g,item.value,item.unit,x,tileWidth);
      ShareArt.text(g,item.value,x,hero.y+92,placement.size,{color:p.text,max:placement.maxValue,weight:800});
      if(item.unit)ShareArt.text(g,item.unit,placement.unitX,hero.y+92,28,{color:p.muted,max:placement.unitMax});
      ShareArt.text(g,item.label,x,hero.y+132,28,{color:p.muted,max:tileWidth});
      if(item.comparison)ShareArt.text(g,item.comparison,x,hero.y+176,26,{color:p.soft,max:tileWidth});
    });
    const dayRows=days?.length?days:weeklyRecapDays(data),metric=layout.metric,max=Math.max(1,...dayRows.map(day=>metric==='distance'?Number(day.distance_m)||0:Number(day.time_s)||0)),plotTop=chart.y+78,plotBottom=chart.y+chart.height-30,step=W/7,barWidth=Math.min(72,step-28),trackHeight=14;
    ShareArt.text(g,metric==='distance'?`Daily distance · ${U.du()}`:'Daily active time',M,chart.y+28,28,{color:p.muted,max:W});
    const values=dayRows.map(day=>metric==='distance'?Number(day.distance_m)||0:Number(day.time_s)||0),tallest=values.indexOf(Math.max(...values));
    dayRows.forEach((day,i)=>{
      const x=M+step*i+(step-barWidth)/2,value=values[i],trackY=plotBottom-trackHeight;
      g.fillStyle=p.line;g.beginPath();g.roundRect(x,trackY,barWidth,trackHeight,7);g.fill();
      if(value>0){const barHeight=Math.max(trackHeight,(plotBottom-plotTop-24)*value/max),barY=plotBottom-barHeight;g.fillStyle=p.blue;g.beginPath();g.roundRect(x,barY,barWidth,barHeight,12);g.fill();
        if(i===tallest){const label=metric==='distance'?`${U.dist(value,1)} ${U.du()}`:weeklyRecapShortDuration(value);ShareArt.text(g,label,x+barWidth/2,barY-10,26,{color:p.soft,max:step-8,align:'center'});}
      }
      ShareArt.text(g,day.label,x+barWidth/2,plotBottom+34,26,{color:p.muted,max:step-4,align:'center'});
    });
    if(highlights){
      ShareArt.text(g,'Highlights',M,highlights.y+layout.highlightTitleBaseline,20,{color:p.muted,max:W});
      highlights.lines.forEach((line,i)=>ShareArt.text(g,line,M,highlights.y+layout.highlightHeadingHeight+layout.highlightLineBaseline+i*layout.highlightRowHeight,26,{color:p.text,max:W}));
    }
    ShareArt.text(g,weeklyRecapFacts(data),M,facts.y,27,{color:p.soft,max:W});
    g.strokeStyle=p.line;g.beginPath();g.moveTo(M,layout.footer);g.lineTo(M+W,layout.footer);g.stroke();drawMark(g,M+20,layout.footer+50,44,p.blue);ShareArt.text(g,'Kinetta',M+62,layout.footer+59,28,{color:p.text});ShareArt.text(g,'kinetta.app',M+W,layout.footer+57,24,{color:p.muted,align:'right'});
    return ShareArt.blob(canvas);
  })();
}
function weeklyRecapPictureAlt(data,usual,medals){
  const metric=(data.days||[]).some(day=>Number(day.distance_m)>0)?'daily distance':'daily active time',workouts=Number(data.activities)||0,summary=Number(data.distance_m)>0?`${U.dist(data.distance_m,1)} ${U.du()} distance`:`${workouts} workout${workouts===1?'':'s'}`,parts=[`Your week, ${weeklyRecapPictureDateLabel(data.start,data.end)}.`,`${summary}.`,`${weeklyRecapShortDuration(Number(data.time_s)||0)} time.`];
  const comparisons=[weeklyRecapComparison(data.distance_m,usual?.distance_m),weeklyRecapComparison(data.time_s,usual?.time_s)].filter(Boolean);if(comparisons.length)parts.push(comparisons.join('; '));parts.push(`${metric} chart.`,weeklyRecapFacts(data));const highlights=weeklyRecapHighlightLines(data,medals);if(highlights.length)parts.push(highlights.join('. '));return parts.filter(Boolean).join(' ');
}
function weeklyRecapPictureItem(data,usual,medals,days,valid=()=>true){
  const alt=weeklyRecapPictureAlt(data,usual,medals);
  return{label:'Weekly recap',filename:`kinetta-week-${data.start}.png`,valid,build:async()=>({blob:await weeklyRecapPicture(data,usual,medals,days),alt})};
}
const weeklyRecapShareOpening=new WeakSet();
function openWeeklyRecapShare(box,data,usual,medals,days){
  const owner=readOwner(),path=location.pathname+location.search,live=()=>box.isConnected&&owner===readOwner()&&path===location.pathname+location.search;
  if(!live()||weeklyRecapShareOpening.has(box))return;weeklyRecapShareOpening.add(box);
  void(async()=>{try{await loadShareArt();if(live())ShareSheet.open({items:[weeklyRecapPictureItem(data,usual,medals,days,live)]});}
    catch(error){if(live())toast((error.message||'Picture sharing could not load.')+' Tap Share to try again.');}
    finally{weeklyRecapShareOpening.delete(box);}})();
}
async function weeklyRecapShareItem(){
  const owner=readOwner(),zone=tz(),window=weeklyRecapWindow(new Date(),zone);if(!window.visible)return null;
  const [data,volume,achievements]=await Promise.all([api(`/api/recaps?period=week&offset=${window.offset}`),load('/api/progress/volume?period=week',()=>{}),api('/api/achievements')]);
  if(owner!==readOwner()||zone!==tz()||data.tz!==zone||data.start!==window.start||Number(data.activities)<=0)return null;
  const usual=weeklyRecapUsual(volume.rows,data.start);let medals=weeklyRecapMedals(achievements,null,data.start,data.end);if(medals.length)medals=weeklyRecapMedals(achievements,await weeklyRecapCatalog(),data.start,data.end);
  if(owner!==readOwner()||zone!==tz())return null;return weeklyRecapPictureItem(data,usual,medals,weeklyRecapDays(data),()=>owner===readOwner());
}
async function weeklyRecapOffer(box){
  if(!box||!box.isConnected||!App.me)return;const owner=readOwner(),zone=tz(),window=weeklyRecapWindow(new Date(),zone);if(!window.visible)return;
  const key=weeklyRecapDismissKey(serverKey(),App.me.id,window.start);if(store.get(key))return;
  try{
    const [data,volume]=await Promise.all([api(`/api/recaps?period=week&offset=${window.offset}`),load('/api/progress/volume?period=week',()=>{})]);
    if(!box.isConnected||owner!==readOwner()||zone!==tz()||data.tz!==zone||data.start!==window.start||Number(data.activities)<=0||store.get(key))return;
    const achievements=await api('/api/achievements');
    if(!box.isConnected||owner!==readOwner()||zone!==tz()||store.get(key))return;
    const usual=weeklyRecapUsual(volume.rows,data.start);let medals=weeklyRecapMedals(achievements,null,data.start,data.end);if(medals.length)medals=weeklyRecapMedals(achievements,await weeklyRecapCatalog(),data.start,data.end);
    if(!box.isConnected||owner!==readOwner()||zone!==tz()||store.get(key))return;
    const days=weeklyRecapDays(data);box.innerHTML=weeklyRecapHtml(data,usual,medals);
    const card=$('[data-weekly-recap]',box);weeklyRecapApplyBarStyles(card,days);const dismiss=$('[data-weekly-recap-dismiss]',card),share=$('[data-weekly-recap-share]',card),live=()=>card.isConnected&&owner===readOwner();
    dismiss.onclick=()=>{if(!live())return;store.set(key,'dismissed');box.replaceChildren();};share.onclick=()=>{if(live())openWeeklyRecapShare(box,data,usual,medals,days);};
  }catch(_){/* The recap is optional; feed access must remain useful if one of its reads is offline. */}
}
function homeAfterReady(el,owner,work){
  const load=()=>{if(!el?.isConnected||owner!==readOwner())return;if(App.pageReady){requestAnimationFrame(()=>{if(el.isConnected&&owner===readOwner())void work();});return;}setTimeout(load,16);};load();
}
function weeklyRecapAfterReady(box,owner){homeAfterReady(box,owner,()=>weeklyRecapOffer(box));}
// Persist only a small opening view; deeper browsing stays in this account's memory cache.
function keepFeed(pg){
  const rows=pg.rows.slice(0,FEED_N);
  keep('feed:home',{rows,more:pg.more||pg.rows.length>rows.length,friends:rows.filter(a=>a.owner).length});
}
// The feed's first page, fetched quietly after the app opens (see warmTabs in app.js).
function warmFeed() {
  if (App.cache.has('feed:home')) return;
  const account = readOwner(), epoch = readEpoch('feed:home');
  feedPage().then((pg) => { if (account === readOwner() && epoch === readEpoch('feed:home') && !App.cache.has('feed:home')) { App.cache.set('feed:home', {data: pg, at: Date.now()}); keepFeed(pg); } }).catch(() => {});
}
function homeViewSwitch(view) {
  return `<nav class="home-view-switch" aria-label="Home view"><a href="/activity"${view==='feed'?' aria-current="page"':''}>Feed</a><a href="/activity?view=groups"${view==='groups'?' aria-current="page"':''}>Groups</a><a href="/me/challenges" data-home-challenges>Challenges</a></nav>`;
}
function wireHomeChallengeLink(el){
  const link=el?.querySelector?.('[data-home-challenges]');
  link?.addEventListener('click',event=>{if(event.defaultPrevented||event.metaKey||event.ctrlKey||event.button>0)return;if(typeof Discovery!=='undefined')Discovery.visit('activity','challenges');});
}
function groupListMarkup(groups){
  return groups.length?`<div class="card list group-list-card">${groups.map(group=>`<a class="row-link group-list-row" href="/groups/${encodeURIComponent(group.id)}"><span class="ri" aria-hidden="true">${svg('people')}</span><span class="grow"><b>${esc(group.title)}</b><small>${esc(groupListSubtitle(group))}</small></span>${svg('chev')}</a>`).join('')}</div>`:'<p class="group-empty-copy">No groups yet.</p>';
}
function groupListSubtitle(group){
  return `${group.member_count} ${group.member_count===1?'member':'members'}`;
}
async function homeGroups(el) {
  const owner=readOwner(),live=()=>el.isConnected&&owner===readOwner();
  el.innerHTML=`<div id="feed-top">${actTop(true,true)}</div>${homeViewSwitch('groups')}<section class="home-groups"><div class="home-groups-heading"><button type="button" class="linkbtn" id="home-group-new">+ Create group</button></div><div id="home-group-list"><div class="card empty" role="status">Loading your groups…</div></div></section>`;
  if(typeof homeKitEntry==='function')homeKitEntry(el);
  wireHomeChallengeLink(el);
  const create=()=>groupCreateSheet(group=>{invalidate('/api/groups');go('/groups/'+encodeURIComponent(group.id));groupInviteSheet(group,group.invite_url);});
  $('#home-group-new',el).onclick=create;
  try{
    const groups=await api('/api/groups');if(!live())return;
    const host=$('#home-group-list',el);
    host.innerHTML=groupListMarkup(groups);
  }catch(error){if(live()){$('.home-groups-heading',el).hidden=false;$('#home-group-list',el).innerHTML=`<div class="card empty">${esc(loadErrorCopy(error))}<button type="button" class="ghost" id="group-retry">Retry</button></div>`;$('#group-retry',el)?.addEventListener('click',()=>go('/activity?view=groups',{replace:true}));}}
}
// An empty Home feed always offers a next step (#762): record or import a workout, or find friends to follow.
const feedEmpty=()=>`<div class="feed-empty"><p class="small muted">Your workouts, friends’ shared workouts and achievement moments appear here.</p><div class="btncol"><a class="primary wide" href="/track">Record or import a workout</a><a class="linkbtn" href="/me/friends?find=1">Find friends</a></div></div>`;
async function homeFeed(el) {
  el.classList?.add('activity-home');
  el.innerHTML=`<div id="feed-top">${actTop(true,true)}</div>${homeViewSwitch('feed')}<div id="activity-groups-strip"></div><div id="weekly-recap"></div><div id="feed-tools"></div>
    <div class="feed-list" id="ff-list">${skelFeed(3)}</div><button type="button" class="ghost feed-more" id="ff-more" hidden>Show more</button>`;
  if(typeof homeKitEntry==='function')homeKitEntry(el);
  wireHomeChallengeLink(el);
  const list=$('#ff-list',el),more=$('#ff-more',el),recap=$('#weekly-recap',el),groupStrip=$('#activity-groups-strip',el),account=readOwner();
  weeklyRecapAfterReady(recap,account);
  let items=[],shown=null,pageRevision=0;
  const active=()=>account===readOwner()&&list.isConnected,tools=feedTools(el,()=>account===readOwner()&&list.isConnected);
  homeAfterReady(el,account,()=>Promise.allSettled([tools.refresh(),activityGroupStrip(groupStrip,account)]));
  const draw=pg=>{
    if(!active())return;
    const visible=visibleFeedRows(pg.rows);pg={...pg,rows:visible,friends:visible.filter(a=>a.owner).length};
    const signature=JSON.stringify(pg),previous=items;items=pg.rows;
    if(signature===shown)return;
    shown=signature;
    if(items.length&&previous.length&&list.querySelectorAll){
      // Keep unchanged cards and their maps alive. Only new or changed records replace nodes.
      const nodes=new Map([...list.querySelectorAll(':scope > [data-feed-key]')].map(node=>[node.dataset.feedKey,node]));
      const old=new Map(previous.map(a=>[feedRowKey(a),JSON.stringify(a)])),retained=new Set();let cursor=list.firstElementChild;
      for(const a of items){
        const key=feedRowKey(a);
        let node=old.get(key)===JSON.stringify(a)?nodes.get(key):null;
        if(!node){const template=document.createElement('template');template.innerHTML=feedCard(a,{who:true,compact:true});node=template.content.firstElementChild;}
        if(node===cursor)cursor=cursor.nextElementSibling;else list.insertBefore(node,cursor);
        retained.add(node);
      }
      for(const node of [...list.children])if(!retained.has(node))node.remove();
    }else list.innerHTML=items.length?items.map(a=>feedCard(a,{who:true,compact:true})).join(''):feedEmpty();
    const invite=list.querySelector?.('[data-invite-empty]');if(invite)invite.onclick=inviteFriends;
    more.hidden=!pg.more;if(App.activityMapTransition?.direction==='back')applyActivityMapTransition(list,App.activityMapTransition.id);feedMaps(list);wireCheers(list);$$('[data-moment-reaction-group]',list).forEach(group=>wireReactionGroup(group));if(typeof cleanViews!=='undefined')cleanViews();
  };
  let hit=App.cache.get('feed:home');
  if(!hit){const k=kept('feed:home');if(k){hit={data:k,at:0};App.cache.set('feed:home',hit);}}
  if(hit)draw(hit.data);
  const revalidate=async()=>{
    if(!active())return;
    const version=++pageRevision,epoch=readEpoch('feed:home'),count=Math.max(FEED_N,items.length);
    const current=()=>active()&&version===pageRevision&&epoch===readEpoch('feed:home');
    let pg=await feedPage(undefined,Math.min(50,count));
    while(current()&&pg.more&&pg.rows.length<count){
      const next=await feedPage(pg.rows.at(-1),Math.min(50,count-pg.rows.length));
      pg={rows:pg.rows.concat(next.rows),more:next.more&&!!next.rows.length,friends:pg.friends+next.friends};
    }
    if(!current())return;
    App.cache.set('feed:home',{data:pg,at:Date.now()});keepFeed(pg);draw(pg);
  };
  // Pull-to-refresh uses this read-only hook instead of replacing the entire page.
  el.refresh=()=>Promise.all([revalidate(),tools.refresh(),weeklyRecapOffer(recap),activityGroupStrip(groupStrip,account)]);
  more.onclick=async()=>{
    if(more.disabled||!active()||!items.length)return;
    const epoch=readEpoch('feed:home');pageRevision++;more.disabled=true;more.textContent='Loading…';
    try{
      const pg=await feedPage(items.at(-1));if(!active()||epoch!==readEpoch('feed:home'))return;
      const joined={rows:items.concat(pg.rows),more:pg.more,friends:items.filter(a=>a.owner).length+pg.friends};
      App.cache.set('feed:home',{data:joined,at:App.cache.get('feed:home')?.at||0});draw(joined);
    }catch(x){if(active()&&epoch===readEpoch('feed:home'))toast(x.message);}
    finally{more.disabled=false;more.textContent='Show more';}
  };
  try{if(!hit||Date.now()-hit.at>=15000)await revalidate();}
  catch(x){if(!hit)throw x;if(typeof PageRefresh!=='undefined')PageRefresh.failed(x);}
}

// Read-only own social facts never replace feed cards or their live maps.
function feedTools(el,current){
  if(typeof Discovery==='undefined')return{refresh:async()=>{},ready:Promise.resolve()};
  const host=$('#feed-tools',el),top=$('#feed-top',el),owner=readOwner();let challenges=[],ready=false,challengeKnown=false,headerCleanup=()=>{};
  const live=()=>current()&&readOwner()===owner;
  const slotKey='fit.home.challenge-slot',slotOwner=JSON.stringify([Native.base||location.origin,App.me?.id||null]),slotSize=()=>innerWidth<=360?'compact':'regular';
  function loadSlot(){try{const saved=JSON.parse(localStorage.getItem(slotKey)||'null');if(!saved)return null;if(saved.owner!==slotOwner){localStorage.removeItem(slotKey);return null;}return saved?.version===1&&typeof saved.expected==='boolean'?saved:null;}catch{return null;}}
  let slotHint=loadSlot();
  function applySlot(){const height=slotHint?.expected?(Number(slotHint.heights?.[slotSize()])||Number(slotHint.heights?.[slotSize()==='compact'?'regular':'compact'])||0):0;host.style.setProperty('--feed-challenge-slot-height',`${height}px`);host.dataset.challengeExpected=String(!!slotHint?.expected);host.dataset.challengeReservedHeight=String(height);}
  function saveSlot(expected,height=0){const heights=expected?{...(slotHint?.owner===slotOwner?slotHint.heights:{}),[slotSize()]:height}:{compact:0,regular:0};slotHint={version:1,owner:slotOwner,expected,heights};try{localStorage.setItem(slotKey,JSON.stringify(slotHint));}catch{}applySlot();}
  function measureSlot(){if(!live()||!ready)return;const row=host.querySelector('.feed-social-strip');if(!row){saveSlot(false);return;}requestAnimationFrame(()=>{if(!live()||!ready||!row.isConnected)return;const height=row.getBoundingClientRect().height;if(height>0)saveSlot(true,height);});}
  function fitHeader(){
    headerCleanup();const heading=$('.top',top),actions=$('.acts',top),title=$('h1',top),context=document.createElement('canvas').getContext('2d');
    const update=()=>{if(!live()||!heading.isConnected)return;context.font=getComputedStyle(title).font;const buttons=[...actions.children],gap=8;
      const required=context.measureText(title.textContent).width+buttons.reduce((n,b)=>n+Math.max(44,b.getBoundingClientRect().width),0)+gap*buttons.length;
      el.toggleAttribute('data-compact-actions',required>heading.clientWidth+1);
    };
    const observer=new ResizeObserver(update);observer.observe(heading);observer.observe(actions);update();document.fonts.ready.then(update);
    headerCleanup=()=>observer.disconnect();viewResources.set(top,headerCleanup);
  }
  function draw(){
    if(!live())return;host.setAttribute('aria-busy',String(!ready));
    fitHeader();
    const summary=Challenges.summary(challenges),q=summary?.first;
    const timing=q?(q.start>isoDay(new Date())?'Starts '+new Date(q.start+'T12:00:00Z').toLocaleDateString(undefined,{timeZone:'UTC',month:'short',day:'numeric'}):q.self.complete?'Goal reached':!q.end?'No end date':q.self.days_left===0?'Ends today':q.self.days_left===1?'1 day left':q.self.days_left+' days left'):'';
    const countLabel=summary?summary.count+' '+(summary.count===1?'challenge':'challenges'):'',progress=summary?summary.progress.replace(' / ','/') : '';
    host.innerHTML=summary?`<div class="feed-social-strip" aria-label="Active challenge progress"><a class="row-link challenge-summary" data-feed-tool="challenges" href="${Challenges.href(q)}" aria-label="${esc(`${countLabel}, ${progress}, ${timing}`)}"><span class="ri">${svg('trophy')}</span><span class="grow"><span class="challenge-summary-main">${esc(countLabel)} · ${esc(progress)}</span><span class="challenge-summary-timing"><span class="challenge-summary-separator"> · </span>${esc(timing)}</span></span><span class="chev">${svg('chev')}</span></a></div>`:'';
    if(ready&&challengeKnown)measureSlot();
  }
  host.addEventListener('click',e=>{if(!live()||e.metaKey||e.ctrlKey||e.button>0)return;const tile=e.target.closest('[data-activity-feature],[data-feed-tool]');if(!tile)return;const id=tile.dataset.activityFeature||tile.dataset.feedTool;Discovery.visit('activity',id);
    if(id==='invite'){e.preventDefault();e.stopPropagation();KinettaCard.open();}
  });
  async function refresh(){if(live())host.setAttribute('aria-busy','true');await Promise.allSettled([api(Challenges.listPath).then(rows=>{if(live()){challenges=rows;challengeKnown=true;}})]);ready=true;draw();}
  const onResize=()=>{if(!live())return;applySlot();if(ready&&challengeKnown)measureSlot();};window.addEventListener('resize',onResize,{passive:true});viewResources.set(host,()=>window.removeEventListener('resize',onResize));
  applySlot();draw();const initial=Promise.resolve();return{refresh,ready:initial};
}

// ---------- someone else's activity (read-only); for your own: what others see ----------
route(/^\/activity\/friends\/(\d+)$/, 'activity', async (el, id) => {
  el.innerHTML = `<div class="top">${backBtn('Home')}</div>${skel(1)}<div class="sk block"></div>`;
  applyActivityMapTransition(el,id);
  wireBack(el, '/activity');
  await load(`/api/shared/${id}`, (a) => drawShared(el, a), {maxAge: 30000});
});
const SHARED_SERIES = ['speed','hr','alt'];
function sharedActivityHero(a) {
  const r=rate(a),sh=a.shares;
  return (a.distance_m?stat('Distance',U.dist(a.distance_m),U.du()):'')+stat('Elapsed time',activityElapsedText(a))+
    (a.distance_m&&sh.pace&&r.label!=='Time'?stat(r.label,r.v,r.u):'');
}
function drawShared(el, a) {
  const mine = a.social.mine, hero=sharedActivityHero(a);
  const splits = imp() ? a.splits_mi : a.splits_km;
  const details = sportStats(a);
  const panes = {
    charts: `${activitySamples(a, SHARED_SERIES) ? '<div class="card activity-chart-card"><div id="s-charts" class="activity-charts"></div></div>' : ''}${a.zones ? `<div class="card"><h2>Heart-rate zones</h2>${zonesHtml(a.zones)}</div>` : ''}`,
    overview: details ? `<div class="card"><h2>Details</h2><div class="hero more">${details}</div></div>` : '<div class="card empty">No additional details were shared.</div>',
    splits: `${splits && splits.length > 1 ? `<div class="card"><h2>Splits</h2>${splitsTable(a, splits)}</div>` : ''}${a.laps && a.laps.length > 1 ? `<div class="card"><h2>Laps</h2>${lapsTable(a)}</div>` : ''}`,
  };
  el.classList.add('activity-detail');
  const bars=ActivityDetail.header(a,{mine:false,backLabel:mine?'Your activity':'Activity'});
  panes.overview=`${a.description?`<div class="card"><p class="desc">${esc(a.description)}</p></div>`:''}${a.device?`<p class="small muted">${esc(a.device)}</p>`:''}${panes.overview}`;
  el.innerHTML=`${a.line?`<div class="detail-map-hero map-head">${activityMedia(a,{mapId:'s-map',detail:true,full:true,compact:true})}${bars.floating}</div>${bars.sticky}`:bars.floating}${ActivityDetail.title(a,hero,{shared:true,backButton:bars.titleBack})}${mine?'<div class="callout">This is what others see of your activity.</div>':''}${!a.line?activityMedia(a,{mapId:'s-map',detail:true,compact:true}):''}
    ${a.ends_hidden?'<p class="small muted map-note">The start and end of the route are hidden.</p>':''}${activityTabs(panes)}${mine?'':`<p class="center"><button class="linkbtn muted" id="s-rb">Report or block ${esc(a.owner.name)}</button></p>`}`;
  applyActivityMapTransition(el,a.id);
  let redrawCharts = null;
  wireActivityTabs(el, key => { if (key === 'charts') redrawCharts?.(); });
  ActivityDetail.wire(el,a,{mine:false,back:mine?`/activity/${a.id}`:'/activity',fallbackLabel:mine?'Your activity':'Activity'});
  if (!mine) $('#s-rb', el).onclick = () => reportSheet(a.owner, {activity_id: a.id});
  if (a.line) {
    const box = $('#s-map', el); let m = null;
    wireMediaMapFull(box, () => m, a.line, !!a.photos?.length);
    lazy(box, async () => {
      try {
        // start/finish markers as on the feed card (Ben, 2026-10-24); a shared line is already trimmed by the server
        m = await mapInto(box, [a.line], {sport: a.sport, still: !!a.photos?.length && !box.classList.contains('full')});
        if (m && a.photos?.length && !box.classList.contains('full')) { m.map.dragging.disable(); m.map.touchZoom.disable(); }
      } catch (e) { if (box.isConnected) box.insertAdjacentHTML('beforeend', '<p class="empty">Map unavailable right now</p>'); }
    });
  }
  wireTalk($('#s-soc', el), a.id, a.social, new URLSearchParams(location.search).get('tab') === 'comments');
  wireActivityMedia(el);
  if (activitySamples(a, SHARED_SERIES)) {
    const box = $('#s-charts', el); let width = 0;
    redrawCharts = () => { if (!box.isConnected || !box.clientWidth) return; width = box.clientWidth; sharedCharts(box, a); };
    if (!$('[data-pane="charts"]', el).hidden) requestAnimationFrame(redrawCharts);
    const observer = new ResizeObserver(() => { if (box.isConnected && box.clientWidth && Math.abs(box.clientWidth - width) > 20) redrawCharts(); });
    observer.observe(box); viewResources.set(box, () => observer.disconnect());
  }
}
function sharedCharts(box, a) {
  const c = a.chart, x = c.d && (c.d[c.d.length - 1] > 100 || !c.t) ? c.d : c.t, byDist = x === c.d, rows = [];
  if (!x) { box.closest('.card').remove(); return; }
  const foot = FOOT.includes(a.sport) && a.sport !== 'swim';
  if (c.speed) rows.push(foot ? {name: 'Pace', vals: c.speed.map((v) => (v > 0.5 ? 1000 / v : null)), fmt: (v) => U.pace(v), unit: U.pu(), color: col('--s5'), invert: true, clip: true}
                              : {name: 'Speed', vals: c.speed, fmt: (v) => U.speed(v), unit: U.su(), color: col('--s5'), clip: true});
  if (c.hr) rows.push({name: 'Heart rate', short: 'HR', vals: c.hr, fmt: (v) => Math.round(v), unit: 'bpm', color: col('--s1'), avg: a.avg_hr});
  if (c.alt) rows.push({name: 'Elevation', short: 'Elev', vals: c.alt, fmt: (v) => U.elev(v), unit: U.eu(), color: col('--hike')});
  chartStack(box, x, rows, {xfmt: (v) => (byDist ? `${U.dist(v)} ${U.du()}` : dur(v))});
}

// The cheer and comment icons by an activity's title (2026-10-12, Ben: a little icon near the title, comments pop up
// from below). Both activity pages use them; the counts follow what happens in the comments sheet.
const detailShareButton=()=>`<button type="button" class="pf activity-share" data-detail-share aria-label="Share activity">${svg('share')}</button>`;
const talkIcons=(s,aid,onShare)=>reactionButtons(aid,s,true)+`<button type="button" class="pf activity-comments" data-ttalk aria-label="${commentActionLabel(s.comments.length)}">${svg('comment')}<span class="num"${s.comments.length?'':' hidden'}>${s.comments.length?reactionNumber(s.comments.length):''}</span></button>`+(onShare?detailShareButton():'');
function wireTalk(box,aid,s,open,{hideEmpty=false,onShare=null}={}){
  if(!box)return;const owner=readOwner(),cached=SocialData.peek(aid);if(cached)s=cached;else SocialData.remember(aid,s);
  box.innerHTML=talkIcons(s,aid,onShare);
  // Keep the detail action row in one flex line even if the stylesheet is still loading.
  // The wrappers become layout-transparent in CSS; applying that contract at insertion
  // prevents a transient block layout from being observed between reaction and comment paint.
  const reactions=$('.activity-reactions',box),action=$('.reaction-action',reactions);
  if(reactions)reactions.style.display='contents';
  if(action)action.style.display='contents';
  const visibility=()=>{if(hideEmpty)box.hidden=!(s.cheers.length||s.comments.length);};visibility();cleanViews();
  const group=$('[data-reaction-group]',box),talk=$('[data-ttalk]',box);
  const update=fresh=>{if(!box.isConnected||owner!==readOwner())return;s=fresh;visibility();group?._sync?.(s);const count=$('.num',talk);count.hidden=!s.comments.length;count.textContent=s.comments.length?reactionNumber(s.comments.length):'';talk.setAttribute('aria-label',commentActionLabel(s.comments.length));};
  wireReactionGroup(group,aid,update);SocialData.warm(talk,aid);
  const share=$('[data-detail-share]',box);if(share)share.onclick=()=>{if(owner===readOwner())onShare?.();};
  viewResources.set(talk,SocialData.watch(aid,fresh=>{if(!box.isConnected||owner!==readOwner())return false;if(fresh)update(fresh);else box.replaceChildren();}));
  talk.onclick=()=>commentsSheet(aid,s,update);
  if(open)commentsSheet(aid,s,update);
}
const cheerName = (c) => (c.login === App.me.login ? 'You' : c.name);
const cheersPeople = (cheers,removeMine=null) => {
  const ordered=[...cheers].sort((a,b)=>Number(b.login===App.me?.login)-Number(a.login===App.me?.login));
  return ordered.length?ordered.map(c=>{
    const kind=reactionKind(c.kind||'clap'),label=REACTIONS().find(([key])=>key===kind)?.[1]||'clapping hands',mine=c.login===App.me?.login;
    const emoji=`<span role="img" aria-label="Reacted with ${esc(label)}">${reactionMark(kind)}</span>`;
    return mine?`<div class="person reaction-person" role="listitem">${avatar(c)}<b>${esc(cheerName(c))}</b>${emoji}${removeMine?'<button type="button" class="linkbtn reaction-remove" data-remove-reaction aria-label="Remove your reaction">Remove</button>':''}</div>`:
      `<a class="person reaction-person" role="listitem" data-close href="${profileHref(c)}">${avatar(c)}<b>${esc(cheerName(c))}</b>${emoji}</a>`;
  }).join(''):'<p class="small muted">No reactions yet.</p>';
};
function socialChanged(aid) {
  invalidate('/api/shared/' + aid); invalidate('/api/activities/' + aid + '/social'); invalidate('/api/feed/friends'); invalidate('/api/activities?'); invalidateFeed();
}
// cheers and comments in a bottom sheet; onChange gets the new state so the icon underneath can follow
const QUICK_REPLIES=['Nice work!','Great effort','Way to go'];
function commentTime(iso){const time=Date.parse(iso);if(!Number.isFinite(time))return'';const age=Math.max(0,Date.now()-time);if(age<60_000)return'now';if(age<86_400_000)return`${Math.floor(age/3_600_000)}h`;if(age<604_800_000)return`${Math.floor(age/86_400_000)}d`;return fdate(iso,{month:'short',day:'numeric'});}
function commentFirstName(comment){const name=String(comment.name||'').trim(),handle=String(comment.login||'').trim();return(name.split(/\s+/)[0]||handle||'Someone');}
const commentSkeletonMarkup='<div class="comments-skeleton" aria-hidden="true"><div class="comment-skeleton-row"><span class="comment-skeleton-avatar"></span><span class="comment-skeleton-copy"><i></i><i></i></span></div><div class="comment-skeleton-row"><span class="comment-skeleton-avatar"></span><span class="comment-skeleton-copy"><i></i><i></i></span></div></div>';
function commentsSheet(aid, s, onChange) {
  cleanViews();
  const account=readOwner();if(s&&!SocialData.peek(aid))SocialData.remember(aid,s);const cached=SocialData.peek(aid);
  const draft=SocialData.draft(aid);
  sheet('Comments', `<div class="social social-sheet social-sheet-round3"><div class="comments" role="list" aria-label="Comments" aria-busy="${!cached}"></div>
    <p class="social-read-status small muted" role="status" aria-live="polite"></p>
    <div class="c-quick" aria-label="Suggestions"${draft?' hidden':''}>${QUICK_REPLIES.map(t=>`<button type="button" class="c-chip" data-quick>${esc(t)}</button>`).join('')}</div>
    <form class="c-form"><label class="vh" for="c-${aid}">Add a comment</label><div class="c-field">${avatar(App.me,'c-avatar')}<textarea id="c-${aid}" name="text" maxlength="500" rows="1" placeholder="Add a comment…" required></textarea><button type="submit" class="c-send" aria-label="Post comment" disabled>Post</button></div></form></div>`,b=>{
    const box=$('.social',b),f=$('.c-form',box),status=$('.social-read-status',box),list=$('.comments',box),send=$('.c-send',f),quick=$('.c-quick',box);
    const current=()=>box.isConnected&&account===readOwner();
    const sheetNode=box.closest('.sheet'),grab=$('.grab',sheetNode);let dragStartY=null;
    grab?.addEventListener('touchstart',event=>{if(event.touches.length===1)dragStartY=event.touches[0].clientY;},{capture:true,passive:true});
    grab?.addEventListener('touchend',event=>{if(dragStartY==null)return;const delta=event.changedTouches[0].clientY-dragStartY;dragStartY=null;if(delta<-36)sheetNode.classList.add('comments-expanded');},{capture:true,passive:true});
    box._sync=()=>{const empty=!f.text.value.trim(),posting=send.dataset.posting==='1';send.disabled=!!box._denied||posting||empty;
      send.setAttribute('aria-label',posting?'Sending…':'Post comment');
      send.textContent='Post';
      const showQuick=empty&&!box._denied;
      quick.hidden=!showQuick;
      if(showQuick&&quick.scrollWidth>quick.clientWidth+1)quick.hidden=true;
      f.text.style.height='44px';};
    box._owner=account;box._onChange=onChange;box._aid=aid;f.text.value=draft;f.text.onfocus=()=>{if(status.textContent==='Comment posted.')status.textContent='';};f.text.oninput=()=>{if(!current())return;if(send.dataset.failed){delete send.dataset.failed;status.textContent='';}SocialData.draft(aid,f.text.value);box._sync();};
    $$('[data-quick]',quick).forEach(b=>b.onclick=()=>{if(!current())return;f.text.value=b.textContent;SocialData.draft(aid,f.text.value);box._sync();f.text.focus();});
    requestAnimationFrame(()=>{if(current())box._sync();});
    let loadTimer=0,loadGeneration=0;
    const update=(fresh,{posted=false}={})=>{if(!current()||!fresh)return;clearTimeout(loadTimer);loadTimer=0;drawComments(box,aid,fresh,onChange);status.textContent=posted?'Comment posted.':'';if(posted)list.scrollTop=list.scrollHeight;onChange?.(fresh);};
    if(cached)drawComments(box,aid,cached,onChange);
    const revoke=()=>{if(!box.isConnected)return;f.text.value='';box._denied=true;box._sync();};
    globalThis.addEventListener('comment-drafts-cleared',revoke);
    const unwatch=SocialData.watch(aid,fresh=>{if(!current())return false;if(fresh)drawComments(box,aid,fresh,onChange);else{list.replaceChildren();box._denied=true;box._sync();}});
    viewResources.set(box,()=>{unwatch();globalThis.removeEventListener('comment-drafts-cleared',revoke);});
    wireCommentActions(box,list);
    const refresh=async()=>{const generation=++loadGeneration;if(!cached){status.textContent='';list.setAttribute('aria-busy','true');list.replaceChildren();loadTimer=setTimeout(()=>{if(!current()||generation!==loadGeneration||list.getAttribute('aria-busy')!=='true')return;list.innerHTML=commentSkeletonMarkup;list.classList.add('is-fading-in');requestAnimationFrame(()=>list.classList.remove('is-fading-in'));},200);}try{const fresh=await SocialData.read(aid);update(fresh);}
      catch(error){if(!current())return;if(!cached)list.replaceChildren();if([401,403,404].includes(error.status)){list.replaceChildren();box._denied=true;box._sync();}
        clearTimeout(loadTimer);loadTimer=0;list.setAttribute('aria-busy','false');status.innerHTML=`${esc(loadErrorCopy(error))} <button type="button" class="linkbtn" data-retry>Retry</button>`;$('[data-retry]',status).onclick=refresh;}};
    f.onsubmit=async event=>{event.preventDefault();if(!current())return;const raw=f.text.value,text=raw.trim(),button=send;if(!text||button.disabled)return;
      const client_id=SocialData.draftRequest(aid,raw);if(!client_id){f.text.value='';box._denied=true;box._sync();return;}
      let denied=false;delete button.dataset.failed;button.dataset.posting='1';button.setAttribute('aria-busy','true');status.textContent='Sending…';status.classList.add('is-posting');box._sync();
      try{const fresh=await api(`/api/activities/${aid}/comments`,json('POST',{text,client_id}));if(account!==readOwner())return;
        SocialData.remember(aid,fresh);socialChanged(aid);
        if(f.text.value===raw){f.text.value='';if(SocialData.draft(aid)===raw)SocialData.draft(aid,'');}
        if(current())update(fresh,{posted:true});
      }catch(error){denied=[401,403,404].includes(error.status);if(account===readOwner()&&denied)SocialData.forget(aid);if(current()){status.classList.remove('is-posting');if(!denied){button.dataset.failed='1';status.innerHTML=`<span>${esc(error.status===429||error.retryAfter?error.message:'Save not confirmed.')}</span> <button type="button" class="linkbtn comment-retry">Retry</button>`;$('.comment-retry',status).onclick=()=>{if(current())f.requestSubmit();};}else status.textContent='You can’t comment on this activity.';}}
      finally{if(current()){status.classList.remove('is-posting');if(denied)box._denied=true;delete button.dataset.posting;button.removeAttribute('aria-busy');box._sync();}}
    };
    refresh();
  },{keyboardAttached:true,focusContainer:true});
}
function commentOptionsSheet(box,aid,comment,trigger){
  if(box._owner!==readOwner())return;
  const own=comment.login===App.me.login,canDelete=!!comment.can_delete,reportable=!own,options=[];
  if(reportable)options.push('<button type="button" data-comment-report>Report comment</button>','<button type="button" data-comment-block>Block '+esc(comment.name)+'</button>');
  if(canDelete)options.push('<button type="button" class="comment-delete-action" data-comment-delete>Delete comment</button>');
  if(!options.length)return;
  const removeAuthor=()=>{
    if(box._owner!==readOwner())return;
    const current=SocialData.peek(aid)||box._social;
    const next={...current,comments:current.comments.filter(item=>item.login!==comment.login)};
    socialChanged(aid);SocialData.remember(aid,next);if(box.isConnected)drawComments(box,aid,next,box._onChange);box._onChange?.(next);
  };
  sheet('Comment actions',`<div class="comment-options-menu" role="group" aria-label="Comment actions">${options.join('')}</div>`,(menu,close)=>{
    const report=$('[data-comment-report]',menu),block=$('[data-comment-block]',menu),remove=$('[data-comment-delete]',menu);
    if(report)report.onclick=()=>{close();reportSheet(comment,{comment_id:comment.id},removeAuthor);};
    if(block)block.onclick=()=>{close();friendChangeSheet(comment,true,removeAuthor);};
    if(remove)remove.onclick=async()=>{
      close();if(box._owner!==readOwner()||!await confirmSheet('Delete this comment?',{body:'This comment will be removed.',action:'Delete'})||box._owner!==readOwner())return;
      if(trigger?.isConnected)trigger.disabled=true;
      try{await api('/api/comments/'+comment.id,{method:'DELETE'});if(box._owner!==readOwner())return;const current=SocialData.peek(aid)||box._social,next={...current,comments:current.comments.filter(item=>item.id!==comment.id)};socialChanged(aid);SocialData.remember(aid,next);if(box.isConnected)drawComments(box,aid,next,box._onChange);box._onChange?.(next);}
      catch(error){if(box._owner===readOwner())toast(error.message);if(trigger?.isConnected)trigger.disabled=false;}
    };
  });
}
function wireCommentActions(box,list){
  if(box._commentActionsBound)return;box._commentActionsBound=true;
  const owner=box._owner;let press=null,timer=0,suppressUntil=0,suppressTarget=null,suppressTimer=0,disposed=false;
  const rowFor=target=>target instanceof Element?target.closest('.comment[data-comment-id]'):null;
  const clear=()=>{clearTimeout(timer);timer=0;press=null;};
  const suppress=target=>{suppressTarget=target||press?.target||null;suppressUntil=Date.now()+900;clearTimeout(suppressTimer);suppressTimer=setTimeout(()=>{suppressUntil=0;suppressTarget=null;},900);};
  const open=row=>{if(!row?.isConnected||owner!==readOwner())return;const comment=box._social?.comments?.find(item=>String(item.id)===row.dataset.commentId),button=row.querySelector('[data-comment-options]');if(comment)commentOptionsSheet(box,box._aid,comment,button);};
  const down=event=>{
    const row=rowFor(event.target);if(!row||event.target.closest('button,a')||event.button!==0||event.isPrimary===false)return;
    clear();press={row,target:event.target,id:event.pointerId,x:event.clientX,y:event.clientY,fired:false};
    timer=setTimeout(()=>{if(press?.row.isConnected){press.fired=true;suppress(press.target);open(press.row);}},500);
  };
  const move=event=>{
    if(!press||press.fired||event.pointerId!==press.id)return;const dx=event.clientX-press.x,dy=event.clientY-press.y;
    if(dx<=-44&&Math.abs(dy)<=28){const row=press.row;press.fired=true;clearTimeout(timer);timer=0;suppress(press.target);open(row);return;}
    if(dx<-10&&Math.abs(dy)<=28)return;
    if(Math.abs(dy)>10||dx>10||Math.hypot(dx,dy)>16)clear();
  };
  const up=event=>{if(!press||event.pointerId!==press.id)return;if(press.fired)suppress();clear();};
  const click=event=>{if(!suppressUntil||event.detail===0||event.target!==suppressTarget)return;const row=rowFor(event.target);if(!row)return;event.preventDefault();event.stopImmediatePropagation();suppressUntil=0;suppressTarget=null;clearTimeout(suppressTimer);};
  const context=event=>{const row=rowFor(event.target);if(!row)return;event.preventDefault();suppress(event.target);open(row);};
  const key=event=>{if(event.key!=='ContextMenu'&&!(event.key==='F10'&&event.shiftKey))return;const row=rowFor(event.target);if(!row)return;event.preventDefault();open(row);};
  list.addEventListener('pointerdown',down);list.addEventListener('contextmenu',context);list.addEventListener('keydown',key);document.addEventListener('click',click,true);document.addEventListener('pointermove',move,true);document.addEventListener('pointerup',up,true);document.addEventListener('pointercancel',up,true);
  const prior=viewResources.get(box);viewResources.set(box,()=>{if(disposed)return;disposed=true;clear();clearTimeout(suppressTimer);prior?.();list.removeEventListener('pointerdown',down);list.removeEventListener('contextmenu',context);list.removeEventListener('keydown',key);document.removeEventListener('click',click,true);document.removeEventListener('pointermove',move,true);document.removeEventListener('pointerup',up,true);document.removeEventListener('pointercancel',up,true);});
}
function drawComments(box,aid,s,onChange){
  if(!box.isConnected||box._owner!==readOwner())return;box._social=s;
  const list=$('.comments',box);
  const fadeRows=s.comments.length>0&&!list.dataset.rowsShown;
  if(fadeRows)list.classList.add('is-fading-in');
  if(list.getAttribute('aria-busy')==='true')list.replaceChildren();list.setAttribute('aria-busy','false');
  const keep=new Set();let anchor=list.firstElementChild;
  for(const comment of s.comments){const id=String(comment.id);keep.add(id);let node=[...list.children].find(n=>n.dataset.commentId===id);const signature=JSON.stringify(comment);
    if(!node){node=document.createElement('div');node.className='comment';node.setAttribute('role','listitem');node.dataset.commentId=id;}
    if(node===anchor)anchor=anchor.nextElementSibling;else list.insertBefore(node,anchor);
    if(node._signature===signature)continue;node._signature=signature;
    node.tabIndex=0;node.setAttribute('aria-label',`${comment.name}: ${comment.text}`);node.setAttribute('aria-description','Long press or swipe left to open comment actions.');
    node.innerHTML=`${avatar(comment,'c-row-avatar')}<div class="c-body"><p class="c-line"><b>${esc(commentFirstName(comment))}</b> <span>${esc(comment.text)}</span></p></div><small class="c-time muted">${esc(commentTime(comment.created))}</small>`;
    node._fullCommentName=comment.name;node._fullCommentText=comment.text;
  }
  for(const node of [...list.children])if(!keep.has(node.dataset.commentId))node.remove();
  if(!s.comments.length)list.replaceChildren();
  else list.dataset.rowsShown='1';
  if(fadeRows)requestAnimationFrame(()=>list.classList.remove('is-fading-in'));
  box._sync?.();
}

// ---------- activity photos (2026-10-12, api_photos.py) ----------
// A row of small photos on the activity page (the owner also gets an Add button); a tap opens them full screen. The
// phone shrinks each photo first (1600 px); the server saves it again without its hidden details (where it was taken).
const PHOTO_MAX = 10;
const photoSrc = (p, thumb) => `/api/activity-photos/${p.id}${thumb ? '?size=thumb' : ''}`;
function photoChanged(aid) {
  invalidate('/api/activities/' + aid); invalidate('/api/shared/' + aid); invalidate('/api/activities?'); invalidate('/api/feed/friends'); invalidateFeed();
}
function photoStrip(box, a, mine, {controlsOnly = false, afterChange = null, defer = false} = {}) {
  if (!box) return;
  const draft = defer ? (a._photoDraft ||= {initial: [...(a.photos || [])], photos: [...(a.photos || [])]}) : null;
  const photos = () => draft ? draft.photos : (a.photos || []);
  const ph = photos();
  if (!ph.length && !mine) { box.innerHTML = ''; return; }
  const canAdd = mine && ph.length < PHOTO_MAX;
  const src = p => p.pending ? p.preview : photoSrc(p, true);
  box.innerHTML = `<div class="ph-strip${ph.length && !controlsOnly ? '' : ' empty'}">${controlsOnly ? '' : ph.map((p, i) => `<button type="button" class="ph-th" data-ph="${i}" aria-label="Photo ${i + 1} of ${ph.length}">${pimg(src(p))}</button>`).join('')}
    ${canAdd ? `<button type="button" class="ph-add" data-phadd>${svg('camera')}<span>${ph.length ? 'Add' : 'Add photos'}</span></button><input type="file" accept="image/*" multiple hidden data-phfile>` : ''}</div>`;
  const redraw = () => {if(draft)box.dispatchEvent(new Event('activity-photo-draft-change',{bubbles:true}));return afterChange ? afterChange() : photoStrip(box, a, mine);};
  const view = draft ? {...a, get photos(){return draft.photos;}, set photos(value){draft.photos=value;}} : a;
  $$('[data-ph]', box).forEach((b) => b.onclick = () => photoViewer(view, +b.dataset.ph, mine, redraw, {draft}));
  const add = $('[data-phadd]', box), file = $('[data-phfile]', box);
  if (!add) return;
  const owner=readOwner(),live=()=>box.isConnected&&owner===readOwner();
  let pending=[],completed=0,total=0;
  const upload=async()=>{
    if(!live())return;
    add.disabled=true;
    let changed=false;
    while(pending.length){
      $('span',add).textContent=total>1?`Adding ${completed+1} of ${total}…`:'Adding…';
      try{
        const next=pending[0];next.image ||= await shrinkPhoto(next.file,1600);
        if(!live()){pending=[];return;}
        if(draft)draft.photos.push({pending:true,preview:next.image,client_id:next.client_id});
        else{
          const saved=await api(`/api/activities/${a.id}/photos`,json('POST',{image:next.image,client_id:next.client_id}));
          if(!live()){pending=[];return;}
          a.photos=[...(a.photos||[]),saved];changed=true;
        }
        pending.shift();completed++;
      }catch(x){
        if(!live()){pending=[];return;}
        toast(x.message || "That photo couldn't be added");
        if(changed)photoChanged(a.id);
        if(x.status===429||x.status===503||x.offline){add.disabled=false;$('span',add).textContent='Retry photo';return;}
        pending=[];redraw();return;
      }
    }
    if(changed)photoChanged(a.id);
    redraw();
  };
  add.onclick=()=>{if(live()&&!globalThis.EmailConfirmation?.lock(true)){if(pending.length)upload();else file.click();}};
  file.onchange=()=>{
    pending=[...file.files].slice(0,PHOTO_MAX-photos().length).map(file=>({file,client_id:crypto.randomUUID()}));
    completed=0;total=pending.length;
    if(pending.length)return upload();
  };
}
async function saveActivityPhotoDraft(a) {
  const draft=a?._photoDraft;if(!draft)return;
  let changed=false;
  for(const old of [...draft.initial])if(!draft.photos.some(p=>p.id===old.id)){
    await api('/api/activity-photos/'+old.id,{method:'DELETE'});
    draft.initial=draft.initial.filter(p=>p.id!==old.id);changed=true;
  }
  for(let i=0;i<draft.photos.length;i++)if(draft.photos[i].pending){
    const saved=await api(`/api/activities/${a.id}/photos`,json('POST',{image:draft.photos[i].preview,client_id:draft.photos[i].client_id ||= crypto.randomUUID()}));
    draft.photos[i]=saved;draft.initial.push(saved);changed=true;
  }
  a.photos=draft.photos;delete a._photoDraft;if(changed)photoChanged(a.id);
}
// full screen: swipe or the arrows for the next one; the owner can remove one
function photoViewer(a, start, mine, onChange, {draft=null}={}) {
  const previous=document.activeElement,page=$('#page')||root,anchor=document.createComment('photo viewer');page.append(anchor);
  let i = start,changed=false,closed=false;
  const v = document.createElement('div');
  v.className = 'ph-view'; v.setAttribute('role', 'dialog'); v.setAttribute('aria-modal', 'true'); v.setAttribute('aria-label', 'Photos');
  const draw = () => {
    const ph = a.photos, p = ph[i];
    v.innerHTML = `<div class="ph-bar"><button type="button" class="icon-btn" data-x aria-label="Close">${svg('close')}</button><span class="num">${i + 1} of ${ph.length}</span>
        ${mine ? `<button type="button" class="icon-btn" data-del aria-label="Remove this photo">${svg('trash')}</button>` : '<span class="ph-sp"></span>'}</div>
      <div class="ph-stage">${pimg(p.pending?p.preview:photoSrc(p), `width="${p.w||''}" height="${p.h||''}"`).replace('alt=""', `alt="Photo ${i + 1} of ${ph.length}"`)}</div>
      ${ph.length > 1 ? `<button type="button" class="ph-nav prev" data-step="-1" aria-label="Previous photo"${i ? '' : ' hidden'}>${svg('back')}</button>
        <button type="button" class="ph-nav next" data-step="1" aria-label="Next photo"${i < ph.length - 1 ? '' : ' hidden'}>${svg('back')}</button>` : ''}`;
    $('[data-x]', v).onclick = close;
    $$('[data-step]', v).forEach((b) => b.onclick = () => step(+b.dataset.step));
    const del = $('[data-del]', v);
    if (del) del.onclick = async () => {
      if (!await confirmSheet('Remove this photo?', {action: 'Remove'})) return;
      del.disabled = true;
      try {
        if(draft){a.photos=ph.filter(x=>x!==p);}
        else {await api('/api/activity-photos/' + p.id, {method: 'DELETE'});a.photos = ph.filter((x) => x.id !== p.id);photoChanged(a.id);}
        changed=true;
        if(closed){if(page.isConnected)onChange();return;} // Refresh a still-open page after a late removal, never a different view.
        if (!a.photos.length) return close();
        i = Math.min(i, a.photos.length - 1); draw();
      } catch (x) { toast(x.message); del.disabled = false; }
    };
    $('[data-x]', v).focus();
  };
  const step = (d) => { const n = i + d; if (n >= 0 && n < a.photos.length) { i = n; draw(); } };
  const key = (e) => { if(!ModalStack.isTop(v))return;ModalStack.trap(e,v);if (e.key === 'Escape') close(); else if (e.key === 'ArrowRight') step(1); else if (e.key === 'ArrowLeft') step(-1); };
  let x0 = null;
  v.addEventListener('pointerdown', (e) => { x0 = e.clientX; });
  v.addEventListener('pointerup', (e) => { if (x0 != null && Math.abs(e.clientX - x0) > 50) step(e.clientX < x0 ? 1 : -1); x0 = null; });
  function close() { if(closed)return;closed=true;const refresh=changed&&anchor.isConnected;document.removeEventListener('keydown', key);viewResources.delete(anchor);anchor.remove();releaseModal();v.remove();document.body.classList.remove('ph-open');if(previous?.isConnected)previous.focus({preventScroll:true});if(refresh)onChange(); } // Refresh the underlying page after the remaining photos are closed.
  document.addEventListener('keydown', key);
  document.body.append(v);const releaseModal=ModalStack.open(v);viewResources.set(anchor,close);document.body.classList.add('ph-open');
  draw();
}

// ---------- your own activity: cheers + comments by the title; who sees it lives in the Edit sheet ----------
async function ownSocial(el, a) {
  const box = $('#d-soc', el); if (!box) return;
  const owner=readOwner(),cached=SocialData.peek(a.id),current=()=>box.isConnected&&owner===readOwner();
  const onShare=()=>shareOut(a);
  if(cached){if(cached.visibility&&cached.details)a._social=cached;wireTalk(box,a.id,cached,new URLSearchParams(location.search).get('tab')==='comments',{hideEmpty:true,onShare});}
  else {box.innerHTML=detailShareButton()+'<span class="small muted" role="status">Loading reactions…</span>';const share=$('[data-detail-share]',box);share.onclick=()=>{if(current())onShare();};}
  try{const fresh=await SocialData.read(a.id,{ownerDetails:true});if(!fresh||!current())return;a._social=fresh;
    if(!cached)wireTalk(box,a.id,fresh,new URLSearchParams(location.search).get('tab')==='comments',{hideEmpty:true,onShare});
  }catch(error){if(current()&&!cached){box.hidden=false;box.innerHTML=detailShareButton()+'<button type="button" class="linkbtn" data-social-retry>Retry reactions</button>';$('[data-detail-share]',box).onclick=()=>{if(current())onShare();};$('[data-social-retry]',box).onclick=()=>ownSocial(el,a);}}
}
function detailChecks(d) {
  return Object.entries(DETAIL_NAMES).map(([k, n]) => `<label class="check"><input type="checkbox" name="${k}"${d[k] ? ' checked' : ''}> ${esc(n)}</label>`).join('');
}
const readChecks = (f) => Object.fromEntries(Object.keys(DETAIL_NAMES).map((k) => [k, f[k].checked]));
function visSeg(cur) {
  return `<div class="seg wide vis3" role="group" aria-label="Who can see it">${Object.keys(VIS).map((v) => `<button type="button" data-vis="${v}" aria-pressed="${v === cur}">${VIS_SHORT[v]}</button>`).join('')}</div>`;
}
function wireSeg(box, attr, onPick) {
  $$(`[data-${attr}]`, box).forEach((b) => b.onclick = () => {
    $$(`[data-${attr}]`, box).forEach((o) => o.setAttribute('aria-pressed', String(o === b))); onPick(b.dataset[attr]);
  });
}
// Sharing inside the Edit sheet (2026-10-12, Ben: not so prominent on every run). Returns save(), which sends the
// choice only when something changed.
function shareFields(box, aid, s) {
  let vis = s.visibility, usual = false;
  box.innerHTML = `<h3 class="ghead">Who can see it</h3>${visSeg(vis)}<p class="small muted vis-note"></p>
    <details class="sh-more"><summary>Choose what’s shared</summary><div class="checks">${detailChecks(s.details)}</div>
      <p class="small muted">Splits and laps are shared only with pace. Private notes and Kit’s notes are never shared.</p>
      ${s.custom ? '<button type="button" class="linkbtn" id="sh-usual">Use my usual details</button>' : ''}</details>
    ${s.visibility !== 'me' ? `<a class="small" href="/activity/friends/${aid}" data-close>Preview as a friend ›</a>` : ''}`;
  const note = $('.vis-note', box);
  const say = () => { note.textContent = vis === 'me' ? 'Only you. Nobody else can see it.' : vis === 'friends' ? 'Friends you have approved.' : 'Anyone with an account on this Kinetta server.'; };
  say(); wireSeg(box, 'vis', (v) => { vis = v; say(); });
  const u = $('#sh-usual', box); if (u) u.onclick = () => { usual = true; u.textContent = 'Your usual details will be used'; u.disabled = true; };
  const summary=box.closest('.sheet')?.querySelector('#e-visibility-value');
  const confirmation=SocialData.confirmSetting(box,{path:`/api/activities/${aid}/social`,uncertain:()=>{if(summary)summary.textContent='Not confirmed';},paint:fresh=>{
    if(!Object.hasOwn(VIS,fresh?.visibility)||Object.keys(DETAIL_NAMES).some(k=>typeof fresh.details?.[k]!=='boolean'))throw Error('Sharing unavailable');
    s=fresh;vis=s.visibility;usual=false;$$('[data-vis]',box).forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.vis===vis)));
    for(const key of Object.keys(DETAIL_NAMES))$(`input[name="${key}"]`,box).checked=s.details[key]===true;
    if(summary)summary.textContent=VIS_SHORT[vis];if(u){u.disabled=false;u.hidden=!s.custom;u.textContent='Use my usual details';}say();socialChanged(aid);invalidate('/api/people/');MeCard.clearPreviewCache?.();
  }});
  return async () => {
    if(!confirmation.known)throw Error('Sharing not confirmed. Tap Retry first.');
    const d = Object.fromEntries(Object.keys(DETAIL_NAMES).map((k) => [k, $(`input[name="${k}"]`, box).checked]));
    const changed = Object.keys(d).some((k) => d[k] !== s.details[k]), body = {visibility: vis};
    if (usual) body.usual_details = true; else if (changed) body.details = d;
    if (vis === s.visibility && !usual && !changed) return;
    const desired=vis,result=await confirmation.save(`/api/activities/${aid}/sharing`,json('PUT',body));
    if(!result||result.data.visibility!==desired||(body.details&&Object.keys(body.details).some(k=>result.data.details[k]!==body.details[k]))||(body.usual_details&&result.data.custom))throw Error('Sharing not confirmed. Check the saved setting and try again.');
  };
}

// ---------- Me > Friends: search by name or username, requests, your friends ----------
const profileTab = (login) => App.me && decodeURIComponent(login).toLowerCase() === App.me.login.toLowerCase() ? 'me' : 'activity';
route(/^\/people\/([^/]+)$/, profileTab, async (el, login) => {
  login=decodeURIComponent(login);
  const own=!!App.me&&login.toLowerCase()===App.me.login.toLowerCase(),owner=readOwner(),initial=new URLSearchParams(location.search);
  if(initial.get('view')==='achievements'){
    if(own){go('/me/achievements',{replace:true});return;}
    ProfileLayout.achievementPage(el,initial.get('track')||'',{login,returnPath:`/people/${encodeURIComponent(login)}`});return;
  }
  let revision=0,sport=initial.get('sport')||'',term=initial.get('q')||'',searchOpen=own&&initial.get('search')==='1',deferred=null;
  const path=()=>'/api/people/'+encodeURIComponent(login)+'/profile'+(own?'?limit=1':'');
    el.innerHTML=`<div class="top${own?' owner-profile-top':''}">${backBtn(own?'Me':'People')}<span class="profile-page-title">${own?'Your profile':'Profile'}</span>${own?'':`<a class="icon-btn" href="/me/friends?find=1" aria-label="Find friends">${svg('user-plus')}</a>`}</div><div id="person-profile">${skel(2)}</div>`;
  const box=$('#person-profile',el),active=()=>box.isConnected&&owner===readOwner();
  if(own){el.classList.add('has-back');el._backFallback='/me';const back=$('[data-back]',el);back.setAttribute('aria-label','Back to Me');back.onclick=()=>{if(active())go('/me');};}else wireBack(el,'/me/friends');
  function address(){const q=new URLSearchParams(location.search);q.delete('preview');q.delete('search');for(const [key,value] of [['sport',sport],['q',term]])value?q.set(key,value):q.delete(key);replacePageAddress(el,location.pathname+(q.size?'?'+q:'')+location.hash);}
  const draw=r=>{
    if(!active())return;
    if($('.me-card.editing',box)){deferred={data:r,version:revision,key:path(),epoch:readEpoch(path())};return;}
    const mine=Boolean(own&&r.mine);
    r={...r,mine,layout:ProfileLayout.normalize(r.layout)};
    const p=r.person,feed=mine||r.layout.sections.includes('activities');
    const action=r.status==='friends'?`<button type="button" class="me-card-pill" data-person-manage>${svg('check')}Friends</button>`:r.status==='sent'?'<button type="button" class="me-card-pill" data-person-action="cancel">Request sent</button>':r.status==='incoming'?`<button type="button" class="me-card-pill solid" data-person-action="accept">${svg('check')}Approve request</button>`:`<button type="button" class="me-card-pill solid" data-person-action="add">${svg('plus')}Add friend</button>`;
    const pills=mine?MeCard.ownPills():action+`<button type="button" class="me-card-pill" data-person-report aria-label="Report or block ${esc(p.name)}">${svg('more')}</button>`;
    const friends=mine?MeCard.ownFriends(r.friend_count):Number.isInteger(r.friend_count)?`<span class="me-friends-link">${svg('people')}<span>${friendCountText(r.friend_count)}</span></span>`:'';
    box.innerHTML=`${r.profile_hidden?'<p class="callout warn">Your profile is hidden until your account is confirmed and active.</p>':''}${MeCard.profileCard({person:p,data:r,viewer:mine?'owner':'friend',period:'all-time',featured:true,pills,friends})}
      ${mine?`<section class="profile-activities" aria-label="Your activities"><div id="workout-sync"></div><div class="profile-activity-tools"><h2>Activities</h2><div class="profile-list-filters"><button type="button" class="ghost" id="person-sport"></button><button type="button" class="icon-btn" id="person-search" aria-label="Search your activities" aria-expanded="${!!term||searchOpen}">${svg('search')}</button></div></div><form id="person-search-form" role="search"${term||searchOpen?'':' hidden'}><input type="search" name="q" aria-label="Search your activities" value="${esc(term)}" placeholder="Search names and descriptions" enterkeyhint="search"></form><div class="feed-list" id="person-activities" aria-busy="true">${skelFeed(2)}</div><button type="button" class="ghost wide feed-more" id="person-more" hidden>Show more</button></section>`:feed?ProfileLayout.content(r,{...r.layout,sections:['activities']}):''}`;
    MeCard.mount(box,{data:r,viewer:mine?'owner':'friend',period:'all-time',reload,onSaved:reload,onEditEnd:async({saved})=>{
      const held=deferred;deferred=null;if(saved||!held||!active()||held.version!==revision||held.key!==path())return;
      if(held.epoch!==readEpoch(held.key)){reload();return;}
      await draw(held.data);if(active()&&held.version===revision&&document.activeElement===document.body)$('[data-card-edit]',box)?.focus({preventScroll:true});
    }});ProfileLayout.mount(box,r,{shared:!mine,featured:true});
    const act=$('[data-person-action]',box);
    if(act){const saved=SocialData.confirmSetting(box,{path:'/api/friends',mask:()=>[act],paint:(state,{failure})=>{
      if(!['friends','incoming','outgoing'].every(key=>Array.isArray(state?.[key])))throw Error();
      invalidate('/api/friends');invalidate('/api/people/');MeCard.clearPreviewCache?.();invalidate('/api/me');invalidateFeed();if(!failure)return reload();
    }});act.onclick=()=>{const url='/api/friends/'+encodeURIComponent(p.login);return act.dataset.personAction==='cancel'?saved.save(url,{method:'DELETE'}):act.dataset.personAction==='accept'?saved.save(url+'/accept',json('POST',{})):saved.save('/api/friends',json('POST',{login:p.login}));};}
    const manage=$('[data-person-manage]',box);if(manage)manage.onclick=()=>friendshipSheet(p,({blocked})=>blocked?go('/me/friends',{replace:true}):reload());
    const report=$('[data-person-report]',box);if(report)report.onclick=()=>reportSheet(p,{},()=>go('/me/friends',{replace:true}));
    if(mine)return ownHistory(r);
    const more=$('#person-more',box);let next=r.next;
    if(more)more.onclick=async()=>{
      if(!next||more.disabled||!active())return;more.disabled=true;more.textContent='Loading…';const version=revision;
      try{const fresh=await api(path()+(path().includes('?')?'&':'?')+new URLSearchParams(next));if(!active()||version!==revision)return;
        $('#person-activities',box).insertAdjacentHTML('beforeend',fresh.items.map(a=>postCard(a)).join(''));next=fresh.next;more.hidden=!next;feedMaps(box);wireCheers(box);
      }catch(x){if(active()&&version===revision)toast(x.message);}finally{more.disabled=false;more.textContent='Show more';}
    };
  };
  async function ownHistory(r){
    // Raw owner rows stay out of every audience-filtered profile response and cache.
    const list=$('#person-activities',box),more=$('#person-more',box),form=$('#person-search-form',box),picker=$('#person-sport',box),search=$('#person-search',box),version=revision;
    const current=()=>active()&&version===revision&&list.isConnected,base=()=>'/api/activities?'+new URLSearchParams({limit:25,...(sport?{sport}:{}),...(term?{q:term}:{})});
    let sports=[...new Set((r.sports||[]).map(row=>row.sport))],rows=[],request=0,revalidating=false;
    load('/api/stats',stats=>{if(current())sports=[...new Set([...sports,...stats.years.map(row=>row.sport)])];}).catch(()=>{});
    const stopMore=()=>{viewResources.get(more)?.();viewResources.delete(more);};
    const arm=()=>{stopMore();if(!revalidating&&!more.hidden&&current())lazy(more,()=>{if(current()&&!more.disabled)more.click();});};
    const label=()=>{const name=SPORT_NAMES[sport]||'All sports';picker.innerHTML=esc(name)+svg('chev');picker.setAttribute('aria-label',name+', choose sport');};label();
    workoutSyncStatus($('#workout-sync',box));
    picker.onclick=()=>sheet('Sport',`<div class="profile-sport-options">${['',...sports].map(s=>`<button type="button" class="row-link" data-owner-sport="${esc(s)}" aria-pressed="${sport===s}"><span class="grow">${esc(SPORT_NAMES[s]||'All sports')}</span>${sport===s?svg('check'):''}</button>`).join('')}</div>`,(body,close)=>{$$('[data-owner-sport]',body).forEach(b=>b.onclick=()=>{if(!current())return;close();sport=b.dataset.ownerSport;term=form.elements.q.value.trim();address();label();loadRows();});});
    search.onclick=()=>{form.hidden=!form.hidden;search.setAttribute('aria-expanded',String(!form.hidden));if(!form.hidden)form.elements.q.focus();};
    form.onsubmit=e=>{e.preventDefault();term=form.elements.q.value.trim();address();loadRows();};
    async function loadRows(){
      const key=base(),sequence=++request;stopMore();revalidating=true;rows=[];more.hidden=true;more.disabled=true;more.textContent='Show more';list.setAttribute('aria-busy','true');list.innerHTML=skelFeed(2);cleanViews();
      try{const data=await load(key,records=>{
        if(!current()||sequence!==request)return;rows=records;sports=[...new Set([...sports,...rows.map(a=>a.sport)])];
        if(rows.length)list.innerHTML=rows.map(a=>postCard(a,{lock:true})).join('');
        else if(term||sport)list.innerHTML='<div class="card empty"><b>Nothing matches</b><p>Try another filter.</p><button type="button" class="linkbtn" data-clear-owner-filters>Clear filters</button></div>';
        else list.innerHTML='<div class="card empty"><b>No activities yet</b><p>Workouts from your watch arrive here on their own.</p><a class="linkbtn" href="/track">Record or import a workout</a></div>';
        const clearFilters=$('[data-clear-owner-filters]',list);if(clearFilters)clearFilters.onclick=()=>{if(!current())return;form.elements.q.value='';term='';sport='';address();label();loadRows();};
        more.hidden=rows.length<25||rows.length%25!==0;list.setAttribute('aria-busy','false');feedMaps(list);wireCheers(list);arm();
      });if(data===null&&current()&&sequence===request)throw Error('Your activities changed. Try loading again.');}
      catch(x){if(current()&&sequence===request){rows=[];more.hidden=true;stopMore();showError(list,x);const retry=$('button',list);if(retry)retry.onclick=loadRows;}}
      finally{if(current()&&sequence===request){revalidating=false;more.disabled=false;list.setAttribute('aria-busy','false');arm();}}
    }
    more.onclick=async()=>{
      if(!current()||revalidating||more.hidden||more.disabled||!rows.length)return;stopMore();const key=base(),epoch=readEpoch(key),sequence=++request,last=rows.at(-1),focused=document.activeElement===more;let ok=false;
      more.disabled=true;more.textContent='Loading…';
      try{const page=await api(key+'&'+new URLSearchParams({before:last.start_time,before_id:last.id}));if(!current()||sequence!==request||epoch!==readEpoch(key))return;
        rows=rows.concat(page);App.cache.set(key,{data:rows,at:Date.now()});list.insertAdjacentHTML('beforeend',page.map(a=>postCard(a,{lock:true})).join(''));more.hidden=page.length<25;feedMaps(list);wireCheers(list);ok=true;
      }catch(x){if(current()&&sequence===request){toast(x.message);more.textContent='Retry';}}
      finally{if(current()&&sequence===request){more.disabled=false;if(more.textContent==='Loading…')more.textContent='Show more';if(ok)arm();if(focused&&!more.hidden&&document.activeElement===document.body)more.focus({preventScroll:true});}}
    };
    await loadRows();
  }
  async function reload(initial=false,focus=null){
    const version=++revision;deferred=null;let pending;
    if(!focus&&document.activeElement?.matches('[data-card-edit]'))focus='[data-card-edit]';
    if(!initial){invalidate('/api/people/');MeCard.clearPreviewCache?.();}box.style.minHeight=box.getBoundingClientRect().height+'px';box.setAttribute('aria-busy','true');
    // Clear the previous projection immediately, including any private owner feed.
    box.innerHTML=skel(2);
    try{await load(path(),r=>{if(active()&&version===revision)pending=draw(r);},{maxAge:0});await pending;
      if(active()&&version===revision&&focus&&document.activeElement===document.body)$(focus,box)?.focus({preventScroll:true});
    }catch(x){if(active()&&version===revision)showError(box,x);}
    finally{if(active()&&version===revision){box.style.minHeight='';box.removeAttribute('aria-busy');}}
  }
  if(own&&initial.has('preview')&&!searchOpen)address();
  await reload(true);
  if(searchOpen)address();
});

const friendCountText = n => n===0?'No friends yet':`${n} ${n===1?'friend':'friends'}`;
function friendChangeSheet(p, block, onChange) {
  const owner=readOwner(),verb=block?'Block':'Remove';
  const message=block?`Neither of you can find or see the other on Kinetta. You stop being friends. They aren’t told.`:`You’ll stop seeing each other’s friends-only activities. They aren’t told.`;
  sheet(`${verb} ${p.name}?`, `<p>${esc(message)}</p><p class="err" role="alert"></p><div class="actions">${block?'':'<button type="button" class="ghost" data-keep>Keep</button>'}<button type="button" class="primary danger-btn" data-confirm>${verb}</button></div>`,(b,close)=>{
    const live=()=>owner===readOwner()&&b.isConnected;
    const keep=$('[data-keep]',b);if(keep)keep.onclick=close;
    $('[data-confirm]',b).onclick=async()=>{
      if(!live()||$('[data-confirm]',b).disabled)return;
      $$('button',b).forEach(x=>x.disabled=true);
      try {
        await api(block?`/api/people/${encodeURIComponent(p.login)}/block`:`/api/friends/${encodeURIComponent(p.login)}`,block?json('POST',{}):{method:'DELETE'});
        if(owner!==readOwner())return;
        invalidate('/api/friends');invalidate('/api/people/');MeCard.clearPreviewCache?.();invalidate('/api/shared/');invalidate('/api/blocks');invalidateFeed();
        close();toast(block?`${p.name} is blocked`:'Friend removed');await onChange?.({blocked:block,login:p.login});
      }catch(x){if(live()){$('.err',b).textContent=x.message;$$('button',b).forEach(x=>x.disabled=false);}}
    };
  });
}
function friendshipSheet(p, onChange) {
  sheet(p.name, `<p>You’re friends on Kinetta.</p><a class="ghost wide" href="${profileHref(p)}" data-close>View profile</a><button class="ghost wide danger" type="button" data-remove>Remove friend</button><button class="ghost wide danger" type="button" data-block>Block</button>`,(b,close)=>{
    for(const [selector,block] of [['[data-remove]',false],['[data-block]',true]])$(selector,b).onclick=()=>{close();friendChangeSheet(p,block,onChange);};
  });
}

// ---------- finding friends (Ben, 25 October 2026: "a tad easier to quickly find your friends") ----------
// Your own invite link: whoever opens it while signed in becomes your friend at once; a new account through it, once its
// email is confirmed. The share sheet says so, so it goes only to people you'd add yourself.
async function inviteFriends() {
  const owner=readOwner(),same=()=>owner===readOwner();
  let link;
  try { link = await api('/api/friends/link'); } catch (error) { if(same())toast(error.message); return; }
  if(!same())return;
  const url = link.url.startsWith('/') ? appBase() + link.url : link.url;
  const text = `Connect with me on Kinetta, the workout and food app. This invitation lasts 30 days: ${url}`;
  try { await loadShareArt(); } catch (error) { if(same())toast(error.message||'Couldn’t prepare this invitation.'); return; }
  if(!same())return;
  ShareSheet.open({mode:'story',title:'Invite friends',items:[{
    label:'Friend invitation',actionGroupLabel:'Friend invitation actions',filename:'kinetta-friend-invite.png',
    link:url,caption:text,copyText:text,copyStatus:'Friend invitation copied.',
    build:()=>ShareArt.friendInvitationPicture()
  }],actions:[{label:'Make a new link',run:async({close,live})=>{
    if(!live())return;await api('/api/friends/link/new',json('POST',{}));if(!live())return;
    close();toast('New invite link made');void inviteFriends();
  }}]});
}
const hiddenKey = () => 'kinetta.hideSuggest:' + readOwner();
const hiddenPeople = () => { try { return new Set(store.get(hiddenKey()) || []); } catch { return new Set(); } };
async function suggestedPeople() {
  try { const hidden = hiddenPeople(); return (await api('/api/people/suggested')).filter((p) => !hidden.has(p.login)); }
  catch (x) { return []; }
}
// A row of people to add, with why, and an invite tile. Used on the Friends feed (while you have few friends) and Friends.
function peopleRow(box, people, {title = 'People you may know', onChange, invite = true, dismiss = true, compactAdd = false} = {}) {
  const row = (p) => `<div class="person pym-row" data-login="${esc(p.login)}"><a class="person-link" href="${profileHref(p)}">${avatar(p)}<span class="grow"><b>${esc(p.name)}</b><small>${esc(p.why)}</small></span></a>
      <span class="pym-actions"><button type="button" class="suggestion-add${compactAdd?' friend-circle-add':''}" data-add="${esc(p.login)}" aria-label="Add ${esc(p.name)} as a friend">${compactAdd?svg('plus'):'＋ Add'}</button>${dismiss?`<button type="button" class="icon-btn pym-hide" data-hide="${esc(p.login)}" aria-label="Hide ${esc(p.name)}">${svg('close')}</button>`:''}</span></div>`;
  if (!people.length && !invite) { box.innerHTML = ''; return; }
  box.innerHTML = `<section class="pym" aria-label="${esc(title)}"><div class="pym-head"><h2>${people.length ? esc(title) : 'Find your friends'}</h2>${invite ? '<button type="button" class="linkbtn" data-invite>Invite</button>' : ''}</div>
    ${people.length ? `<div class="pym-list">${people.map(row).join('')}</div>` : ''}</section>`;
  $$('[data-invite]', box).forEach((b) => b.onclick = inviteFriends);
  $$('[data-hide]', box).forEach((b) => b.onclick = () => {
    const hidden = hiddenPeople(); hidden.add(b.dataset.hide);
    try { store.set(hiddenKey(), [...hidden].slice(-200)); } catch { /* hiding is a convenience */ }
    b.closest('.pym-row').remove();
    if (!box.querySelector('.pym-row')) box.parentElement.hidden = true;
  });
  $$('[data-add]', box).forEach((b) => b.onclick = async () => {
    const owner=readOwner(),live=()=>owner===readOwner()&&box.isConnected;
    if(!live()||b.disabled)return;
    const label=b.getAttribute('aria-label');b.disabled = true;b.classList.add('is-pending');b.setAttribute('aria-busy','true');b.setAttribute('aria-label',label.replace(/^Add /,'Sending request to '));
    try {
      const r = await api('/api/friends', json('POST', {login: b.dataset.add}));
      if(!live())return;
      b.outerHTML = `<span class="friend-status" role="status"><span aria-hidden="true">✓</span> ${r.status === 'friends' ? 'Friends' : 'Requested'}</span>`;
      invalidate('/api/friends');invalidate('/api/people/');MeCard.clearPreviewCache?.();invalidateFeed();await onChange?.();
    } catch (x) { if(live()){toast(x.message);b.disabled=false;b.classList.remove('is-pending');b.removeAttribute('aria-busy');b.setAttribute('aria-label',label);b.innerHTML=compactAdd?svg('plus'):'＋ Add';} }
  });
}
// The page an invite link opens when you're signed in: a compact Contacts-style accept card.
route(/^\/add\/([\w-]+)$/, 'activity', async (el, code) => {
  el.classList.add('friend-invite-page');
  el.innerHTML = `<div class="top">${backBtn('Home')}</div>${skel(1)}`;
  wireBack(el, '/activity');
  const owner=readOwner(),statePath='/api/friend-links/'+encodeURIComponent(code)+'/state',live=()=>el.isConnected&&owner===readOwner();
  let who;
  try { who = await apiRequest(statePath,{cache:'no-store'});if(!live())return;if(who.member===true){store.del('kinetta.friendLink');go(profileHref(who),{replace:true});return;} }
  catch (x) {
    if ([403,404].includes(x.status)) {
      el.innerHTML = `<div class="top">${backBtn('Home')}</div><section class="friend-invite-screen friend-invite-unavailable"><span class="friend-invite-symbol" aria-hidden="true">${svg('me')}</span><p class="friend-invite-caption">This invite isn’t available</p><a class="friend-invite-home" href="/activity">Go home</a></section>`;
      wireBack(el, '/activity'); return;
    }
    showError(el,x); return;
  }
  const login = String(who.name || '').replace(/^@/, '');
  const person = {name: login ? login[0].toUpperCase() + login.slice(1) : 'Kinetta member', login: login || 'member'};
  el.innerHTML = `<div class="top">${backBtn('Home')}</div><section class="friend-invite-screen" aria-label="Friend invitation">
    ${avatar(person, 'lg friend-invite-avatar')}<h1>${esc(person.name)}</h1><p class="friend-invite-handle">@${esc(person.login)}</p>
    <p class="friend-invite-caption">You’ll see each other’s shared workouts.</p>
    <button class="primary friend-invite-primary" id="af-yes" type="button">Add friend</button>
    <a class="friend-invite-later" href="/activity">Not now</a></section>`;
  wireBack(el, '/activity');
  const saved=SocialData.confirmSetting($('.friend-invite-screen',el),{path:statePath,paint:r=>{
    if(typeof r?.member!=='boolean')throw Error();
    if(r.member){store.del('kinetta.friendLink');invalidate('/api/friends');invalidateFeed();go(profileHref(r),{replace:true});}
  }});
  $('#af-yes',el).onclick=()=>saved.save('/api/friend-links/'+encodeURIComponent(code),json('POST',{}));
});

route(/^\/me\/friends\/contacts$/, 'me', el=>ContactsUI.mount(el));
function installFriendListSearch(el){
  if(!el.classList.contains('friends-list-page'))return;
  const header=el.querySelector('.top'),list=el.querySelector('#fr-own-list'),requests=el.querySelector('#fr-requests');
  if(!header||!list||!requests)return;
  const form=document.createElement('form');form.id='fr-list-find';form.className='searchbox people-search friend-list-search';form.setAttribute('role','search');
  form.innerHTML=`<span class="sb-ico">${svg('search')}</span><input type="search" name="q" placeholder="Name or @username" aria-label="Search name or @username" maxlength="60" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="off" enterkeyhint="search">`;
  form.addEventListener('submit',event=>{
    event.preventDefault();const params=new URLSearchParams({find:'1'}),query=form.elements.q.value.trim();if(query)params.set('q',query);go('/me/friends?'+params.toString());
  });
  header.insertAdjacentElement('afterend',form);
  viewResources.set(form,()=>{});
}
route(/^\/me\/friends$/, 'me', async el=>{await FriendsUI.mount(el);ContactsUI.addEntry(el);});

// ---------- private event Groups (2026-11-07) ----------
const GROUP_GOALS={distance:'Distance',elevation:'Elevation',long_outings:'Long outings',sessions:'Sessions'};
function groupDate(value,zone){
  const [y,m,d]=value.split('-').map(Number),date=new Date(Date.UTC(y,m-1,d,12));
  return new Intl.DateTimeFormat(undefined,{timeZone:zone,month:'short',day:'numeric',year:'numeric'}).format(date);
}
function groupNumber(value){return Number(value||0).toLocaleString(undefined,{maximumFractionDigits:1});}
function groupAmount(value,unit){return `${groupNumber(value)} ${unit}`;}
function groupRowDate(value,year=false){
  const [y,m,d]=value.split('-').map(Number),date=new Date(Date.UTC(y,m-1,d,12));
  const parts=new Intl.DateTimeFormat(undefined,{timeZone:'UTC',month:'short',day:'numeric',...(year?{year:'numeric'}:{})}).formatToParts(date),part=type=>parts.find(value=>value.type===type)?.value;
  return `${part('day')} ${part('month')}${year?` ${part('year')}`:''}`;
}
function groupChallengeEnded(q,today){return !!q.ended_at||!!(q.end_date&&q.end_date<today);}
function groupChallengePeriod(q,today){
  if(groupChallengeEnded(q,today))return `Ended ${groupRowDate(q.end_date||today)}`;
  const start=q.start_date,end=q.end_date;
  if(start&&start>today)return `Starts ${groupRowDate(start)}${end?` · Ends ${groupRowDate(end)}`:''}`;
  if(!end)return `Since ${groupRowDate(start||today)}`;
  const [sy,sm,sd]=start.split('-').map(Number),[ey,em,ed]=end.split('-').map(Number);
  if(sy===ey&&sm===em)return `${sd}–${ed} ${groupRowDate(end).replace(/^\d+\s*/,'')}`;
  return `${groupRowDate(start)}–${groupRowDate(end,sy!==ey)}`;
}
function groupChallengeSports(q){
  const sports=Array.isArray(q.sports)?q.sports:[],all=['run','ride','walk','hike','swim','row','ski','workout','other'];
  if(all.every(sport=>sports.includes(sport)))return 'All sports';
  if(sports.length===1)return SPORT_NAMES[sports[0]]||sports[0];
  return `${sports.length} sports`;
}
function groupToday(zone){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()),part=type=>parts.find(value=>value.type===type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
function groupTimeZoneLabel(zone){
  if(zone==='UTC'||zone==='Etc/UTC')return 'UTC';
  try{const name=new Intl.DateTimeFormat('en-US',{timeZone:zone,timeZoneName:'longGeneric'}).formatToParts(new Date()).find(part=>part.type==='timeZoneName')?.value;if(name&&!/^GMT[+-]/.test(name))return name.replace(/\bTime\b/g,'time');}catch{}
  const place=zone.split('/').at(-1).replace(/_/g,' ');return `${place} time`;
}
function groupTimeZonePickerLabel(zone){const place=zone.split('/').slice(1).join(' · ').replace(/_/g,' ');return place?`${place} · ${groupTimeZoneLabel(zone)}`:groupTimeZoneLabel(zone);}
function groupTimeZoneOptions(current){
  let zones;
  try{zones=Intl.supportedValuesOf('timeZone');}catch{zones=['UTC','America/Los_Angeles','America/Denver','America/Chicago','America/New_York','America/Toronto','America/Vancouver','Europe/London','Europe/Paris','Asia/Tokyo','Australia/Sydney'];}
  if(!zones.includes(current))zones.push(current);
  return [...new Set(zones)].sort((a,b)=>groupTimeZonePickerLabel(a).localeCompare(groupTimeZonePickerLabel(b))).map(zone=>`<option value="${esc(zone)}"${zone===current?' selected':''}>${esc(groupTimeZonePickerLabel(zone))}</option>`).join('');
}
function groupInviteSheet(group,initialUrl=null){
  const owner=readOwner(),base='/api/groups/'+encodeURIComponent(group.id),title=String(group.title||'group').replace(/\s+/g,' ').trim();
  let friends=[],loaded=false,failed=false,canInvite=false,inviteUrl=initialUrl;
  const sending=new Set();
  sheet('Invite to '+title,`<div class="group-friend-picker"><label class="vh" for="group-friend-search">Search friends</label><input id="group-friend-search" type="search" placeholder="Search friends" autocomplete="off" enterkeyhint="search"><div class="group-friend-results" aria-live="polite"></div><footer class="group-friend-footer"><button type="button" class="row-link" data-group-share>${svg('share')}<span>Share invite link</span></button></footer></div>`,body=>{
    body.closest('.sheet').classList.add('group-friend-sheet');
    const search=$('#group-friend-search',body),results=$('.group-friend-results',body),share=$('[data-group-share]',body);
    const live=()=>body.isConnected&&owner===readOwner();
    const draw=()=>{
      if(!live())return;
      results.setAttribute('aria-busy',String(!loaded&&!failed));
      share.hidden=Boolean(group.closed||group.joining_closed);
      if(failed){results.innerHTML=`<p class="group-friend-state">Couldn't load friends · <button type="button" class="linkbtn" data-group-friend-retry>Retry</button></p>`;$('[data-group-friend-retry]',results).onclick=load;return;}
      if(!loaded){results.innerHTML='<span class="vh">Loading friends…</span>'+Array.from({length:3},()=>'<div class="group-friend-placeholder" aria-hidden="true"><span></span><i></i></div>').join('');return;}
      const stopped=group.closed||group.joining_closed,query=search.value.trim().toLowerCase().replace(/^@/,'');
      const rows=friends.filter(friend=>(!stopped||friend.state==='member')&&friend.username.toLowerCase().includes(query)).sort((a,b)=>({none:0,invited:1,member:2}[a.state]-{none:0,invited:1,member:2}[b.state])||a.username.localeCompare(b.username));
      const full=Number(group.member_count)>=50;
      results.innerHTML=(full?'<p class="group-friend-state">Group full</p>':'')+(rows.length?'<div role="list">'+rows.map(friend=>{
        const invited=friend.state==='invited',joined=friend.state==='member',disabled=invited||joined||!canInvite||sending.has(friend.username);
        return `<div class="group-friend-row" role="listitem">${avatar({login:friend.username,name:friend.username},'group-friend-avatar')}<b>@${esc(friend.username)}</b><button type="button" class="linkbtn" data-invite-friend="${esc(friend.username)}" aria-label="${joined?'Joined':invited?'Invited':'Invite'} @${esc(friend.username)}"${disabled?' disabled':''}>${joined?'Joined':invited?'✓ Invited':'Invite'}</button></div>`;
      }).join('')+'</div>':query?`<p class="group-friend-state">No friends match ‘${esc(search.value.trim())}’.</p>`:stopped?'':`<p class="group-friend-state">None of your friends are on Kinetta yet.</p><a class="row-link" href="/me/friends/contacts" data-find-group-friends><span>Find friends from contacts</span>${svg('chev')}</a>`);
      $('[data-find-group-friends]',results)?.addEventListener('click',()=>body.closest('.sheet').requestClose());
      $$('[data-invite-friend]',results).forEach(button=>button.onclick=async()=>{
        const username=button.dataset.inviteFriend,friend=friends.find(row=>row.username===username);if(!live()||button.disabled||sending.has(username))return;
        sending.add(username);Native.haptic('light');
        try{await inviteSaved.save(base+'/friend-invites',json('POST',{username}));}
        finally{sending.delete(username);}
      });
    };
    const inviteSaved=SocialData.confirmSetting($('.group-friend-picker',body),{path:base+'/friends',mask:()=>sending.size?[...sending].map(username=>$(`[data-invite-friend="${CSS.escape(username)}"]`,results)):[results],paint:response=>{
      if(!Array.isArray(response?.friends)||response.friends.some(f=>!['none','invited','member'].includes(f.state)))throw Error();
      friends=response.friends;canInvite=response.can_invite;loaded=true;failed=false;draw();
    }});
    const load=async()=>{
      loaded=false;failed=false;draw();
      try{const response=await api(base+'/friends');if(!live())return;friends=response.friends;canInvite=response.can_invite;loaded=true;}
      catch{if(live())failed=true;}
      if(live())draw();
    };
    search.oninput=draw;
    share.onclick=async()=>{
      if(!live()||share.disabled)return;share.disabled=true;
      try{
        if(!inviteUrl){const response=await api(base+'/invites',json('POST',{}));if(!live())return;inviteUrl=response.invite_url;}
        const text=`You’re invited to ‘${title}’ on Kinetta, the workout and food app: ${inviteUrl}`;
        if(navigator.share)await navigator.share({title:`Join ${title} on Kinetta`,text});
        else{await navigator.clipboard.writeText(text);if(live())toast('Invite text copied');}
      }catch(error){if(live()&&error.name!=='AbortError')toast('Couldn’t share the invite link');}
      finally{if(live())share.disabled=false;}
    };
    load();
  },{keyboardAttached:true,focusContainer:true});
}
function groupCreateSheet(done){
  const creationId=crypto.randomUUID();
  sheet('Create a group',`<form class="form group-create-form" id="group-create-form"><div class="group-create-fields"><label class="group-create-name-label">Group name<input name="title" maxlength="80" required autocomplete="off" enterkeyhint="go" placeholder="Name"></label></div><div class="group-create-footer"><button type="submit" class="primary wide" disabled>Create group</button></div></form>`,(body,close)=>{
    const form=$('#group-create-form',body),name=form.elements.title,submit=$('button[type=submit]',form);
    const update=()=>submit.disabled=!name.value.trim();name.oninput=update;
    form.onsubmit=async event=>{event.preventDefault();if(submit.disabled)return;submit.disabled=true;
      try{const group=await api('/api/groups/people',json('POST',{id:creationId,title:name.value.trim(),time_zone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'}));if(!body.isConnected)return;close();done(group);}
      catch(error){if(body.isConnected){toast(error.message);update();}}
    };
  },{flow:'new',keyboardAttached:true,focusContainer:true});
}
function groupCreateDateSheet(draft,today,changed){
  const set=value=>{draft.event_date=value||null;changed();};
  sheet('Event date',`<div class="group-date-sheet"><label>Choose a date<input type="date" min="${today}" value="${esc(draft.event_date||'')}" data-group-date-input></label><button type="button" class="linkbtn" data-group-date-remove${draft.event_date?'':' hidden'}>Remove date</button></div>`,body=>{const input=$('[data-group-date-input]',body),remove=$('[data-group-date-remove]',body);input.onchange=()=>{set(input.value);remove.hidden=!input.value;};remove.onclick=()=>{input.value='';set('');remove.hidden=true;};},{flow:'auto'});
}
function groupGoalSheet(draft,changed){
  const sports=[['run','Run'],['ride','Ride'],['walk','Walk'],['hike','Hike'],['swim','Swim'],['row','Row'],['ski','Ski'],['workout','Workout'],['other','Other']],types=[['distance','Distance'],['elevation','Elevation'],['long_outings','Long outings'],['sessions','Sessions']];
  const units=draft.goal_type==='distance'?(App.me?.units==='imperial'?[['mi','mi']]:[['km','km']]):draft.goal_type==='elevation'?(App.me?.units==='imperial'?[['ft','ft']]:[['m','m']]):draft.goal_type==='long_outings'?[['outings','outings']]:[['sessions','sessions']];
  sheet('Goal',`<div class="group-goal-sheet"><div class="group-goal-type-list" role="radiogroup" aria-label="Goal type">${types.map(([value,label])=>`<button type="button" role="radio" aria-checked="${draft.goal_type===value}" data-goal-type="${value}"><span>${label}</span>${draft.goal_type===value?svg('check'):''}</button>`).join('')}</div><label class="group-goal-target-label">Target<span class="group-goal-target-wrap"><input data-goal-target type="number" inputmode="decimal" min="0.1" max="1000000" step="0.1" value="${esc(draft.goal_target)}"><span data-goal-unit-label>${esc(units[0][1])}</span></span></label><div class="group-goal-sports"><button type="button" data-goal-all aria-pressed="${draft.goal_sports.length===9}">All sports${draft.goal_sports.length===9?svg('check'):''}</button><button type="button" data-goal-choose aria-expanded="false">Choose sports${svg('chev')}</button><div data-goal-sport-list hidden>${sports.map(([key,label])=>`<label><input type="checkbox" value="${key}"${draft.goal_sports.includes(key)?' checked':''}><span>${esc(label)}</span></label>`).join('')}</div></div></div>`,(body)=>{
    let type=draft.goal_type;const target=$('[data-goal-target]',body),unitLabel=$('[data-goal-unit-label]',body),all=$('[data-goal-all]',body),choose=$('[data-goal-choose]',body),list=$('[data-goal-sport-list]',body);
    const sync=()=>{const metric=App.me?.units!=='imperial',unit=type==='distance'?(metric?'km':'mi'):type==='elevation'?(metric?'m':'ft'):type==='long_outings'?'outings':'sessions';unitLabel.textContent=unit;target.step=unit==='sessions'||unit==='outings'?'1':'0.1';$$('[data-goal-type]',body).forEach(button=>{button.setAttribute('aria-checked',String(button.dataset.goalType===type));button.innerHTML=`<span>${button.textContent.replace(/\s*✓\s*$/,'')}</span>${button.dataset.goalType===type?svg('check'):''}`;});all.setAttribute('aria-pressed',String(list.querySelectorAll('input:checked').length===sports.length));};
    $$('[data-goal-type]',body).forEach(button=>button.onclick=()=>{type=button.dataset.goalType;sync();});
    all.onclick=()=>{const checks=$$('input',list);const shouldCheck=list.querySelectorAll('input:checked').length!==checks.length;checks.forEach(input=>input.checked=shouldCheck);sync();};
    choose.onclick=()=>{list.hidden=!list.hidden;choose.setAttribute('aria-expanded',String(!list.hidden));};
    list.addEventListener('change',sync);
    body.querySelector('.sheet-goal-apply')?.remove();
    const apply=()=>{const selected=$$('input:checked',list).map(input=>input.value);if(!selected.length){toast('Choose at least one sport');return false;}const value=Number(target.value);if(!Number.isFinite(value)||value<=0){toast('Enter a goal above zero');return false;}draft.goal_type=type;draft.goal_target=value;draft.goal_unit=unitLabel.textContent;draft.goal_sports=selected;changed();return true;};
    const button=document.createElement('button');button.type='button';button.className='primary wide';button.textContent='Done';button.dataset.groupGoalDone='';body.append(button);button.onclick=()=>{if(apply())body.closest('.scrim')?.querySelector('[data-sheet-back]')?.click();};
  },{flow:'auto'});
}
function groupEventDateSheet(group,reload){
  sheet('Edit event date',`<form class="form group-event-date-form" id="group-event-date-form">
    <label class="group-end-date-row"><span>End date</span><span data-group-date-label>None</span>${svg('chev')}<input name="event_date" type="date" aria-label="End date" value="${esc(group.event_date||'')}"></label>
    <button class="linkbtn" type="button" data-group-date-clear hidden>Remove date</button>
    <button class="primary wide" type="submit">Save</button></form>`,(body,close)=>{
      const form=$('#group-event-date-form',body),date=form.elements.event_date,remove=$('[data-group-date-clear]',form),label=$('[data-group-date-label]',form);
      const sync=()=>{remove.hidden=!date.value;label.textContent=date.value?fdate(date.value+'T12:00:00',{month:'short',day:'numeric',year:'numeric'}):'None';};date.oninput=sync;date.onchange=sync;sync();
      remove.onclick=()=>{date.value='';sync();};
      form.onsubmit=async event=>{event.preventDefault();const save=$('button[type=submit]',form);if(save.disabled)return;save.disabled=true;
        try{await api(`/api/groups/${encodeURIComponent(group.id)}/event-date`,json('PATCH',{event_date:date.value||null}));close();toast('Group updated');reload();}
        catch(error){if(body.isConnected){toast(error.message);save.disabled=false;}}
      };
    });
}

route(/^\/me\/groups$/, 'me', async el=>{
  const createRequested=new URLSearchParams(location.search).get('create')==='1';
  el.classList.add('groups-page');el.innerHTML=`<div class="top">${backBtn('Friends')}<h1>Groups</h1></div><button type="button" class="linkbtn group-list-create" id="group-new">+ Create group</button><div id="group-list"><div class="card group-list-card group-list-loading" role="status" aria-busy="true"><span class="vh">Loading your groups…</span>${[0,1].map(()=>'<div class="group-loading-row" aria-hidden="true"><span class="sk group-loading-glyph"></span><span class="group-loading-copy"><span class="sk group-loading-title"></span><span class="sk group-loading-summary"></span></span></div>').join('')}</div></div>`;wireBack(el,'/me/friends');
  const live=()=>el.isConnected,create=()=>groupCreateSheet(group=>{invalidate('/api/groups');go('/groups/'+encodeURIComponent(group.id));groupInviteSheet(group,group.invite_url);});
  $('#group-new',el).onclick=create;
  if(createRequested){const address=new URL(location.href);address.searchParams.delete('create');replacePageAddress(el,address.pathname+address.search+address.hash);create();}
  try{const groups=await api('/api/groups');if(!live())return;$('#group-list',el).innerHTML=groupListMarkup(groups);
  }catch(error){if(live())$('#group-list',el).innerHTML=`<div class="card empty">${esc(error.message)}<button type="button" class="ghost" id="group-retry">Retry</button></div>`;$('#group-retry',el)?.addEventListener('click',()=>go('/me/groups',{replace:true}));}
});
function groupMemberAvatar(username,photo){return avatar({login:username,name:username,photo},'group-member-avatar');}
function groupRoster(group,expanded){
  const members=expanded?group.members:group.members.slice(0,10),rows=members.map(member=>{const viewer=member.username?.toLowerCase()===App.me?.login?.toLowerCase(),notShared=viewer?group.sharing_level==='just_in':member.sharing_total_only===true,amount=member.value!==undefined?`<span class="group-member-value">${esc(groupAmount(member.value,group.goal_unit))}</span>`:notShared?'<span class="group-member-total-only" data-type="secondary">Not shared</span>':'';return `<div class="group-member${viewer?' is-viewer':''}" role="listitem">${groupMemberAvatar(member.username,member.photo)}<span class="group-member-name"><b>${esc(member.username?'@'+member.username:'Member')}</b>${viewer?'<small>You</small>':''}</span>${amount}</div>`;}).join('');
  return `${rows}${!expanded&&group.member_count>10?`<button type="button" class="group-more linkbtn" data-group-more>+ ${group.member_count-10} more</button>`:''}`;
}
function groupReactionCheers(groupId,updateId=null,removeMine=null){
  const path=updateId?`/api/groups/${encodeURIComponent(groupId)}/updates/${encodeURIComponent(updateId)}/reactions`:`/api/groups/${encodeURIComponent(groupId)}/weekly-reactions`;
  reactionPeopleSheet({load:()=>api(path),removeMine});
}
function groupRouteTab(){
  const entry=history.state?.kinettaNavigation?.from;
  const source=BackNavigation.path(entry?.path);
  return source&&source!=='/me/challenges'&&/^\/me(?:\/|\?|$)/.test(source)?'me':'activity';
}
function groupRecapPicture(group){
  return (async()=>{
    await document.fonts.ready;const canvas=document.createElement('canvas');canvas.width=1080;canvas.height=1350;
    const measure=canvas.getContext('2d'),p=ShareArt.palette(),titleLines=ShareArt.lines(measure,group.title,888,58);
    const amount=group.recap.total!==undefined?`Together: ${groupAmount(group.recap.total,group.goal_unit)}`:`You: ${groupAmount(group.recap.your_total,group.goal_unit)}`;
    const amountLines=ShareArt.lines(measure,amount,888,66),names=group.recap.participants.length?group.recap.participants.map(name=>'@'+name).join(' · '):'No one chose to appear by name.';
    const nameLines=ShareArt.lines(measure,names,888,28);
    const contentEnd=246+titleLines.length*72+142+112+amountLines.length*82+112+58+nameLines.length*42;
    const footer=Math.max(1260,contentEnd+80);canvas.height=footer+90;
    const g=canvas.getContext('2d'),gradient=g.createLinearGradient(0,0,1080,canvas.height);gradient.addColorStop(0,col('--share-action'));gradient.addColorStop(1,col('--share-brand'));
    g.fillStyle=gradient;g.fillRect(0,0,1080,canvas.height);g.fillStyle=p.bg;g.beginPath();g.roundRect(54,48,972,canvas.height-96,32);g.fill();
    ShareArt.text(g,'Group recap',96,150,34,{color:p.muted,max:888});let y=246;
    for(const line of titleLines){ShareArt.text(g,line,96,y,58,{color:p.text,max:888,weight:750});y+=72;}
    ShareArt.text(g,groupDate(group.recap.event_date,group.time_zone),96,y+18,32,{color:p.soft,max:888});y+=142;
    g.strokeStyle=p.line;g.lineWidth=2;g.beginPath();g.moveTo(96,y);g.lineTo(984,y);g.stroke();y+=112;
    for(const line of amountLines){ShareArt.text(g,line,96,y,66,{color:p.text,max:888,weight:800});y+=82;}
    ShareArt.text(g,`${GROUP_GOALS[group.goal_type]||'Shared goal'} · Goal ${groupAmount(group.goal_target,group.goal_unit)}`,96,y,30,{color:p.soft,max:888});y+=112;
    ShareArt.text(g,'People who took part',96,y,32,{color:p.muted,max:888});y+=58;
    for(const line of nameLines){ShareArt.text(g,line,96,y,28,{color:p.text,max:888});y+=42;}
    g.strokeStyle=p.line;g.beginPath();g.moveTo(96,footer-30);g.lineTo(984,footer-30);g.stroke();drawMark(g,112,footer+27,42,p.blue);ShareArt.text(g,'Kinetta',154,footer+34,28,{color:p.text});ShareArt.text(g,'kinetta.app',984,footer+32,24,{color:p.muted,align:'right'});
    return ShareArt.blob(canvas);
  })();
}
function openGroupRecapShare(box,group,trigger){
  const owner=readOwner(),path=location.pathname+location.search;sheet('Share event recap',`<div class="weekly-recap-share-stage"><img data-group-recap-image alt="Group event recap picture" hidden></div><p class="small muted" data-group-recap-status role="status">Preparing your picture…</p><button type="button" class="primary wide" data-group-recap-send disabled>Share</button>`,(body)=>{
    const live=()=>owner===readOwner()&&path===location.pathname+location.search&&box.isConnected&&trigger.isConnected&&body.isConnected,image=$('[data-group-recap-image]',body),status=$('[data-group-recap-status]',body),button=$('[data-group-recap-send]',body);let picture=null;
    loadShareArt().then(()=>{if(!live())return null;return groupRecapPicture(group);}).then(blob=>{if(!blob||!live())return;picture=blob;image.alt=`Group recap for ${group.title}, ${groupDate(group.recap.event_date,group.time_zone)}. ${group.recap.total!==undefined?`Together: ${groupAmount(group.recap.total,group.goal_unit)}.`:`You: ${groupAmount(group.recap.your_total,group.goal_unit)}.`} ${group.recap.participants.length?`People who took part: ${group.recap.participants.map(n=>'@'+n).join(', ')}.`:'No one chose to appear by name.'}`;image.src=URL.createObjectURL(blob);image.hidden=false;status.textContent='Your group picture is ready.';button.disabled=false;}).catch(error=>{if(live())status.textContent=(error.message||'Couldn’t make this picture.')+' Close this window and tap Share recap to try again.';});
    button.onclick=async()=>{if(!picture||button.disabled||!live())return;button.disabled=true;status.textContent='Opening share options…';try{await ShareArt.deliver(picture,`kinetta-group-recap-${group.recap.event_date}.png`,live);if(live())status.textContent='';}catch(error){if(live()){status.textContent=error.message||'Couldn’t share this picture.';button.disabled=false;}}};
  });
}
function groupRecapCard(group){
  if(!group.recap)return '';
  const recap=group.recap,value=recap.total!==undefined?`Together: ${groupAmount(recap.total,group.goal_unit)}`:`You: ${groupAmount(recap.your_total,group.goal_unit)}`;
  return `<section class="group-recap card" data-group-recap><div class="group-recap-head"><h2>${esc(groupDate(recap.event_date,group.time_zone))}</h2><button type="button" class="linkbtn" data-group-recap-share>Share</button></div><strong>${esc(value)}</strong><p class="group-recap-label">People who took part</p>${recap.participants.length?`<p class="group-recap-names">${recap.participants.map(name=>'@'+esc(name)).join(' · ')}</p>`:'<p class="group-recap-names">No one chose to appear by name.</p>'}</section>`;
}
function groupUpdateMarkup(group,update){
  const controls=update.can_delete||update.can_report?`<button type="button" class="group-update-options" data-update-options="${update.id}" aria-label="Comment options from @${esc(update.username)}">${svg('more')}</button>`:'';
  const badge=achievementBadgeMarkup(update.badge,'group-update-badge'),reactions=reactionButtons(null,update,false,true,null,{id:group.id,updateId:update.id});
  return `<article class="group-update" data-group-update="${update.id}" role="listitem"><div class="group-update-avatar">${groupMemberAvatar(update.username,update.photo)}</div><div class="group-update-content"><div class="group-update-meta"><b>@${esc(update.username)}</b>${groupUpdateTimestamp(update.created)}${controls}</div><p>${esc(update.text)}</p>${badge}<div class="group-update-actions">${reactions}</div></div></article>`;
}
function groupUpdateTimestamp(iso){
  const date=new Date(iso);if(!Number.isFinite(date.getTime()))return '';
  const now=new Date(),dayKey=value=>`${value.getFullYear()}-${value.getMonth()}-${value.getDate()}`,parts=new Intl.DateTimeFormat(undefined,{hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date),part=type=>parts.find(value=>value.type===type)?.value;
  const time=`${part('hour')}:${part('minute')}`,localParts=new Intl.DateTimeFormat(undefined,{day:'numeric',month:'short'}).formatToParts(date),day=localParts.find(value=>value.type==='day')?.value,month=localParts.find(value=>value.type==='month')?.value,label=dayKey(date)===dayKey(now)?time:`${day} ${month}, ${time}`;
  return `<time datetime="${esc(iso)}" aria-label="${esc(date.toLocaleString(undefined,{dateStyle:'full',timeStyle:'short'}))}">${esc(label)}</time>`;
}
const groupCommentDrafts=new Map();
function groupConversationMarkup(group){
  const known=Array.isArray(group.updates),updates=known?group.updates:[],latest=updates[0],label=latest?`@${latest.username} · ${groupUpdateTimeLabel(latest.created)}`:known?'No comments yet.':'Loading…';
  const preview=latest?`<span class="group-conversation-preview">${esc(latest.text)}</span>`:'';
  const icon=latest?groupMemberAvatar(latest.username,latest.photo):`<span class="group-conversation-icon" aria-hidden="true">${svg('comment')}</span>`;
  return `${icon}<span class="group-conversation-copy"><b>Conversation</b><small>${esc(label)}</small>${preview}</span>${svg('chev')}`;
}
function groupUpdateTimeLabel(iso){
  const date=new Date(iso);if(!Number.isFinite(date.getTime()))return '';
  const now=new Date(),same=date.getFullYear()===now.getFullYear()&&date.getMonth()===now.getMonth()&&date.getDate()===now.getDate(),parts=new Intl.DateTimeFormat(undefined,{day:'numeric',month:'short'}).formatToParts(date),day=parts.find(value=>value.type==='day')?.value,month=parts.find(value=>value.type==='month')?.value,time=new Intl.DateTimeFormat(undefined,{hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(date);
  return same?time:`${day} ${month}, ${time}`;
}
function openGroupConversation(group,el,trigger){
  const account=readOwner(),key=JSON.stringify([Native.base||location.origin,App.me?.id||null,group.id]),base='/api/groups/'+encodeURIComponent(group.id),cached=Array.isArray(group.updates),savedDraft=groupCommentDrafts.get(key)||{text:'',client_id:null};
  const rows=()=>Array.isArray(group.updates)?group.updates:[];
  const html=`<div class="group-conversation-sheet"><div class="group-thread-list" role="list" aria-label="Conversation" aria-busy="${!cached}"></div><p class="group-thread-status small muted" role="status" aria-live="polite"></p>${group.closed?'':'<form class="group-thread-form"><label class="vh" for="group-thread-text">Add a comment</label><div class="group-thread-compose">'+groupMemberAvatar(App.me?.login,App.me?.photo)+'<textarea id="group-thread-text" name="text" maxlength="200" rows="1" placeholder="Add a comment…" required></textarea><button type="submit" class="c-send" aria-label="Post comment" disabled>Post</button></div></form>'}</div>`;
  trigger?.focus({preventScroll:true});
  sheet('Conversation',html,(body,close)=>{
    const panel=$('.group-conversation-sheet',body),list=$('.group-thread-list',panel),status=$('.group-thread-status',panel),form=$('.group-thread-form',panel),field=form?.elements.text,send=form?.querySelector('[type=submit]');let draft={...savedDraft},posting=false,denied=false,revision=0;
    const closeButton=panel.closest('.sheet')?.querySelector('header [data-close]');if(closeButton){closeButton.className='sheet-text-btn group-conversation-close';closeButton.removeAttribute('aria-label');closeButton.textContent='Close';}
    const current=()=>panel.isConnected&&account===readOwner(),saveDraft=next=>{if(next.text)groupCommentDrafts.set(key,next);else groupCommentDrafts.delete(key);};
    const draw=()=>{if(!current())return;const updates=rows();list.innerHTML=updates.length?[...updates].reverse().map(update=>groupUpdateMarkup(group,update)).join(''):`<p class="group-thread-empty">No comments yet.</p>`;list.setAttribute('aria-busy','false');if(updates.length)list.scrollTop=list.scrollHeight;$$('[data-group-reaction-group]',list).forEach(node=>wireReactionGroup(node,null));$$('[data-update-options]',list).forEach(button=>{const update=updates.find(item=>String(item.id)===button.dataset.updateOptions);if(update)button.onclick=()=>groupUpdateMenu(group,update,refresh);});const row=el.querySelector('[data-group-conversation]');if(row)row.innerHTML=groupConversationMarkup(group);};
    const resize=()=>{if(!field)return;field.style.height='44px';field.style.height=Math.min(88,field.scrollHeight+2)+'px';send.disabled=posting||denied||!field.value.trim();};
    if(field)field.value=draft.text;
    const revoke=()=>{groupCommentDrafts.delete(key);group.updates=[];denied=true;group.closed=true;list.replaceChildren();list.innerHTML='<p class="group-thread-empty">Group unavailable.</p>';form?.remove();const row=el.querySelector('[data-group-conversation]');if(row)row.innerHTML=groupConversationMarkup(group);};
    async function refresh(posted=false){
      const generation=++revision;if(!cached&&!group.updates?.length){list.setAttribute('aria-busy','true');list.innerHTML='<p class="group-thread-loading">Loading comments…</p>';}
      try{invalidate(base);const fresh=await api(base);if(!current()||generation!==revision)return false;group.updates=Array.isArray(fresh.updates)?fresh.updates:[];group.closed=!!fresh.closed;draw();if(group.closed)form?.remove();status.textContent='';return true;}
      catch(error){if(!current()||generation!==revision)return false;if([401,403,404].includes(error.status)){revoke();return false;}list.setAttribute('aria-busy','false');status.innerHTML=`${posted?"Comment posted. Couldn't refresh comments.":"Couldn't load comments."} <button type="button" class="linkbtn" data-thread-refresh>${posted?'Refresh':'Retry'}</button>`;status.querySelector('[data-thread-refresh]').onclick=()=>refresh(posted);const row=el.querySelector('[data-group-conversation]');if(row&&!rows().length){row.innerHTML=`<span class="group-conversation-icon">${svg('comment')}</span><span class="group-conversation-copy"><b>Conversation</b><small>Couldn't load comments</small></span>${svg('chev')}`;}return false;}
    }
    if(field){field.oninput=()=>{if(!current())return;const text=field.value;if(text!==draft.text)draft={text,client_id:null};saveDraft(draft);status.textContent='';resize();};form.onsubmit=async event=>{event.preventDefault();if(!current()||posting||denied)return;const text=field.value.trim();if(!text)return;draft.text=field.value;if(!draft.client_id)draft.client_id=crypto.randomUUID();saveDraft(draft);posting=true;field.readOnly=true;status.textContent='Posting…';resize();
      try{const posted=await api(base+'/updates',json('POST',{text,client_id:draft.client_id}));if(!current())return;group.updates=[posted,...rows().filter(row=>String(row.id)!==String(posted.id))];draft={text:'',client_id:null};saveDraft(draft);field.value='';draw();status.textContent='';
        if(await refresh(true)&&current())status.textContent='Comment posted.';
      }catch(error){if(!current())return;if([401,403,404].includes(error.status)){revoke();return;}status.innerHTML=`Couldn't confirm posting. <button type="button" class="linkbtn" data-thread-retry>Retry</button>`;status.querySelector('[data-thread-retry]').onclick=()=>form.requestSubmit();}
      finally{if(current()&&!denied){posting=false;field.readOnly=false;resize();}}
    };}
    if(field)resize();
    draw();void refresh();
  },{keyboardAttached:true,focusContainer:true});
}
function groupUpdateMenu(group,update,reload){
  const opts=[];if(update.can_delete)opts.push('<button type="button" class="row-link danger" data-update-action="delete"><span>Delete comment</span>'+svg('chev')+'</button>');
  if(update.can_report)opts.push('<button type="button" class="row-link" data-update-action="report"><span>Report comment</span>'+svg('chev')+'</button>');
  groupActionSheet('Comment options',`<div class="group-options-list">${opts.join('')}</div>`,(body,close)=>{
    $$('[data-update-action]',body).forEach(button=>button.onclick=()=>{close();
      if(button.dataset.updateAction==='delete')groupConfirm('Delete comment?','This comment and its reactions will be removed from the group.',async()=>{try{await api(`/api/groups/${encodeURIComponent(group.id)}/updates/${update.id}`,{method:'DELETE'});toast('Comment deleted');reload();}catch(error){toast(error.message);}});
      else groupUpdateReport(group,update,reload);
    });
  });
}
function groupUpdateReport(group,update,reload){
  groupActionSheet('Report comment',`<form class="form" id="group-update-report-form"><p class="small muted">The people who run this Kinetta see your report. Group members aren’t told who sent it.</p><div class="checks">${Object.entries(REPORT_WHY).map(([key,label])=>`<label class="check"><input type="radio" name="reason" value="${key}"> ${esc(label)}</label>`).join('')}</div><label>Anything else? (optional)<textarea name="note" maxlength="500" rows="2"></textarea></label><button type="submit" class="primary wide">Send report</button></form>`,(body,close)=>{
    const form=$('#group-update-report-form',body);form.onsubmit=async event=>{event.preventDefault();const reason=form.elements.reason.value;if(!reason){toast('Choose a reason');return;}try{await api(`/api/groups/${encodeURIComponent(group.id)}/updates/${update.id}/report`,json('POST',{reason,note:form.elements.note.value}));close();toast('Report sent');reload();}catch(error){toast(error.message);}};
  });
}
function groupGoal(group){
  const combined=group.total!==undefined,value=Number(combined?group.total:group.your_total)||0,target=Number(group.goal_target)||0;
  const sharing=Number(group.sharing_member_count)||0,source=`from ${sharing} of ${group.member_count}`;
  const progressMax=target||1,progressValue=Math.min(progressMax,Math.max(0,value));
  const week=group.this_week_total!==undefined?`This week · +${groupNumber(group.this_week_total)} ${group.goal_unit}`:`This week · You: ${groupAmount(group.your_this_week_total,group.goal_unit)}`;
  const weekHtml=group.this_week_total!==undefined||group.your_this_week_total!==undefined?`<small class="group-week">${esc(week)}</small>`:'';
  const lastWeek=group.monday_recap?`<small class="group-week">Last week · ${esc(groupAmount(group.monday_recap.total,group.goal_unit))}</small>`:'';
  const weeklyTarget=group.weekly_target!=null?`<small class="group-weekly-target">${group.weekly_target_scope==='group'?'Weekly group target':'Your weekly target'} · ${esc(groupAmount(group.weekly_target,group.goal_unit))} / week</small>`:'';
  const planLink=group.event_state==='upcoming'&&!group.closed&&group.event_date?`<a class="row-link group-goal-plan-link" data-group-plan-date="${esc(group.event_date)}" href="/plan?new=1&amp;race_day=${encodeURIComponent(group.event_date)}" aria-label="Plan for ${esc(groupDate(group.event_date,group.time_zone))}"><span>Plan for this date</span>${svg('chev')}</a>`:'';
  const targetText=`of ${groupAmount(target,group.goal_unit)}`;
  return `<section class="group-goal card" aria-label="Shared goal"><progress class="group-progress" max="${progressMax}" value="${progressValue}" aria-label="${combined?'Group progress':'Your progress'}" aria-valuetext="${esc(groupAmount(value,group.goal_unit))} ${esc(targetText)}"></progress><div class="group-goal-main"><strong class="group-goal-value" data-type="stat">${esc(groupAmount(value,group.goal_unit))}</strong><span class="group-goal-label" data-type="secondary">${esc(targetText)}${combined?' together':''}</span></div>${group.event_state==='ongoing'?'<small class="group-goal-period">Since '+esc(new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric'}).format(new Date(`${group.goal_start_date||new Date().toISOString().slice(0,10)}T12:00:00`)))+'</small>':''}${weeklyTarget}${weekHtml}${lastWeek}${planLink}</section>`;
}
function groupChallengeRow(group,q){
  const combined=q.total!==undefined,value=combined?q.total:q.your_total,max=Number(q.target)||1,today=groupToday(q.time_zone||group.time_zone),ended=groupChallengeEnded(q,today),amount=combined?`${groupAmount(value,q.unit)} together`:`You: ${groupAmount(value,q.unit)}`;
  const detail=`${groupChallengePeriod(q,today)} · ${groupChallengeSports(q)}`;
  return `<a class="row-link group-challenge-row${ended?' is-ended':''}" href="/groups/${encodeURIComponent(group.id)}/challenges/${encodeURIComponent(q.id)}"><span class="grow"><b>${esc(q.title)}</b><small class="group-challenge-amount">${esc(amount)} / ${esc(groupAmount(q.target,q.unit))}</small><small class="group-challenge-detail">${esc(detail)}</small><progress class="group-progress" max="${max}" value="${Math.min(max,Math.max(0,Number(value)||0))}" aria-label="${esc(q.title)} progress" aria-valuetext="${esc(amount)} of ${esc(groupAmount(q.target,q.unit))}"></progress></span>${svg('chev')}</a>`;
}
function groupPage(el,group,unused='members',keepExpanded=false){
  const owner=readOwner();let expanded=keepExpanded;
  const base='/api/groups/'+encodeURIComponent(group.id);
  const reload=async(silent=false)=>{invalidate(base);invalidate(base+'/challenges');try{const [fresh,challenges]=await Promise.all([api(base),api(base+'/challenges')]);if(el.isConnected&&owner===readOwner())groupPage(el,{...fresh,challenges},'members',expanded);else throw Error('Group changed');}catch(error){if(!silent&&el.isConnected&&owner===readOwner())toast(error.message);throw error;}};
  const draw=()=>{
    const people={...group,sharing_level:'total_shared',members:group.members.map(m=>({...m,value:undefined,sharing_total_only:false}))};
    const today=groupToday(group.time_zone),challenges=[...(group.challenges||[])].sort((a,b)=>Number(groupChallengeEnded(a,today))-Number(groupChallengeEnded(b,today)));
    el.innerHTML=`<div class="top group-top"><button type="button" class="back-circle" data-back aria-label="Back to Groups">${svg('back')}<span class="vh">Groups</span></button><h1>${esc(group.title)}</h1><button type="button" class="group-header-invite" id="group-header-invite">Invite</button><button type="button" class="icon-btn" id="group-options" aria-label="Group options">${svg('more')}</button></div>
      <section class="group-challenges-section"><div class="group-section-heading"><h2>Challenges</h2></div>${group.closed?'':'<button type="button" class="linkbtn group-add-challenge" data-group-add-challenge>+ Add challenge</button>'}${challenges.length?`<div class="group-challenge-list">${challenges.map(q=>groupChallengeRow(group,q)).join('')}</div>`:'<p class="group-update-empty">No challenges yet.</p>'}</section>
      <button type="button" class="group-conversation-row" data-group-conversation>${groupConversationMarkup(group)}</button>
      <section class="group-members-section"><h2>Members · ${group.member_count}</h2><div class="group-roster group-page-roster" id="group-panel-members"><div id="group-members" role="list">${groupRoster(people,expanded)}</div></div></section>`;
    wireBack(el,'/activity?view=groups');$('#group-options',el).onclick=()=>groupMenu(group,reload,async()=>{
      const destination=BackNavigation.destination(history.state,location.pathname+location.search,'/activity?view=groups',readOwner(),{historyLength:history.length});
      try{await api(base+'/leave',json('POST',{}));invalidate('/api/groups');toast(`You left ${group.title}`);go(destination.path,{replace:true});}catch(error){toast(error.message);}
    });
    $('#group-header-invite',el).onclick=()=>groupInvite(group);
    const conversation=el.querySelector('[data-group-conversation]');conversation.onclick=()=>openGroupConversation(group,el,conversation);
    $('[data-group-more]',el)?.addEventListener('click',()=>{expanded=true;draw();});
    $('[data-group-add-challenge]',el)?.addEventListener('click',()=>groupChallengeEditor(group,null,reload));
  };draw();
}
let groupChallengeDraftOwner=null;
const groupChallengeDrafts=new Map();
function groupChallengeEditor(group,q,done){
  const sports=[['run','Run'],['ride','Ride'],['walk','Walk'],['hike','Hike'],['swim','Swim'],['row','Row'],['ski','Ski'],['workout','Workout'],['other','Other']],types=[['distance','Distance'],['elevation','Elevation'],['long_outings','Outings ≥1 hour'],['sessions','Sessions']];
  const owner=readOwner();if(groupChallengeDraftOwner!==owner){groupChallengeDrafts.clear();groupChallengeDraftOwner=owner;}
  const base='/api/groups/'+encodeURIComponent(group.id)+'/challenges',key=q?`${owner}:${group.id}:${q.id}`:`${owner}:${group.id}:new`,zone=q?.time_zone||group.time_zone;
  let draft=groupChallengeDrafts.get(key);const id=q?.id||draft?.id||crypto.randomUUID();
  const parts=new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()),part=t=>parts.find(x=>x.type===t)?.value,today=`${part('year')}-${part('month')}-${part('day')}`;
  const initial={title:q?.title||'',goal_type:q?.metric||'distance',goal_target:q?.target??100,goal_unit:q?.unit||(App.me?.units==='imperial'?'mi':'km'),goal_sports:q?.sports||sports.map(x=>x[0]),goal_start_date:q?.start_date||today,event_date:q?.end_date||'',note:q?.note||'',training_for:q?.training_for||''};
  if(!draft){draft={...initial,id,pending:null,saved:false};groupChallengeDrafts.set(key,draft);}
  const title=q?'Edit challenge':'Add challenge',unitFor=metric=>metric==='distance'?(App.me?.units==='imperial'?'mi':'km'):metric==='elevation'?(App.me?.units==='imperial'?'ft':'m'):metric==='long_outings'?'outings':'sessions';
  const sportSummary=()=>draft.goal_sports.length===sports.length?'All sports':draft.goal_sports.length===1?sports.find(x=>x[0]===draft.goal_sports[0])?.[1]:`${draft.goal_sports.length} sports`;
  const dateRow=(name,label,summary)=>`<button type="button" class="group-create-row" data-expand="${name}" aria-expanded="false"><span>${label}</span><small data-summary="${name}">${esc(summary)}</small>${svg('chev')}</button><div class="group-challenge-expansion" data-panel="${name}" hidden><label>${label}<input type="date" name="${name}" aria-label="${label}" value="${esc(name==='goal_start_date'?draft.goal_start_date:draft.event_date)}"></label>${name==='event_date'?'<button type="button" class="linkbtn" data-no-end>No end date</button>':''}</div>`;
  const markup=`<form class="group-challenge-form"><div class="group-challenge-fields"><label class="group-challenge-name">Name<input name="title" maxlength="80" required value="${esc(draft.title)}" placeholder="Name"></label>
    <button type="button" class="group-create-row" data-expand="goal" aria-expanded="false"><span>Goal</span><small data-summary="goal">${esc(types.find(x=>x[0]===draft.goal_type)?.[1]||'Distance')}</small>${svg('chev')}</button><div class="group-challenge-expansion" data-panel="goal" hidden><div class="group-goal-inline" role="radiogroup" aria-label="Goal">${types.map(([v,label])=>`<button type="button" role="radio" aria-checked="${draft.goal_type===v}" data-type="${v}"><span>${esc(label)}</span>${draft.goal_type===v?svg('check'):''}</button>`).join('')}</div></div>
    <label class="group-create-row group-target-row"><span>Target</span><span class="group-target-entry"><input name="goal_target" type="number" inputmode="decimal" min="0.1" max="1000000" step="0.1" value="${esc(draft.goal_target)}" aria-label="Target"><span data-unit>${esc(draft.goal_unit)}</span></span></label>
    <button type="button" class="group-create-row" data-expand="sports" aria-expanded="false"><span>Sports</span><small data-summary="sports">${esc(sportSummary())}</small>${svg('chev')}</button><div class="group-challenge-expansion" data-panel="sports" hidden><button type="button" class="group-sport-all" data-all-sports>All sports</button><div class="group-sport-grid">${sports.map(([v,label])=>`<label><input type="checkbox" value="${v}"${draft.goal_sports.includes(v)?' checked':''}><span>${label}</span></label>`).join('')}</div></div>
    ${dateRow('goal_start_date','Starts',groupDate(draft.goal_start_date,zone))}${dateRow('event_date','Ends',draft.event_date?groupDate(draft.event_date,zone):'None')}<div class="group-challenge-errors" role="alert" aria-live="polite"></div></div><div class="group-challenge-footer"><button type="submit" class="primary wide">${q?'Save changes':'Create challenge'}</button></div></form>`;
  sheet(title,markup,(body,close)=>{
    const form=$('form',body),submit=$('button[type=submit]',form),errors=$('.group-challenge-errors',form);let busy=false;form.noValidate=true;
    const persist=()=>{if(readOwner()!==owner){groupChallengeDrafts.clear();groupChallengeDraftOwner=readOwner();return;}draft.title=form.elements.title.value;draft.goal_target=form.elements.goal_target.value;draft.goal_start_date=form.elements.goal_start_date.value;draft.event_date=form.elements.event_date.value;draft.goal_sports=$$('.group-sport-grid input:checked',form).map(el=>el.value);groupChallengeDrafts.set(key,draft);};
    const setLocked=value=>form.querySelectorAll('input,button').forEach(el=>{if(el!==submit&&!el.hasAttribute('data-refresh'))el.disabled=value;});
    const update=()=>{$('[data-summary="goal"]',form).textContent=types.find(x=>x[0]===draft.goal_type)?.[1]||'Distance';$('[data-summary="sports"]',form).textContent=sportSummary();$('[data-unit]',form).textContent=draft.goal_unit;for(const name of ['goal_start_date','event_date'])$(`[data-summary="${name}"]`,form).textContent=form.elements[name].value?groupDate(form.elements[name].value,zone):'None';if(typeof dateLimits==='function')dateLimits();};
    const collapse=except=>{$$('.group-challenge-expansion',form).forEach(panel=>{if(panel.dataset.panel!==except)panel.hidden=true;});$$('[data-expand]',form).forEach(button=>button.setAttribute('aria-expanded',String(button.dataset.expand===except)));};
    $$('[data-expand]',form).forEach(button=>button.onclick=()=>{const name=button.dataset.expand,panel=$(`[data-panel="${name}"]`,form),open=panel.hidden;collapse(open?name:null);panel.hidden=!open;button.setAttribute('aria-expanded',String(open));if(open&&['goal_start_date','event_date'].includes(name)){try{form.elements[name].showPicker?.();}catch{}}else if(open)document.activeElement?.blur();});
    $$('[data-type]',form).forEach(button=>button.onclick=()=>{draft.goal_type=button.dataset.type;draft.goal_unit=unitFor(draft.goal_type);$$('[data-type]',form).forEach(el=>{el.setAttribute('aria-checked',String(el===button));el.innerHTML=`<span>${esc(types.find(x=>x[0]===el.dataset.type)[1])}</span>${el===button?svg('check'):''}`;});persist();update();collapse(null);});
    $('[data-all-sports]',form).onclick=()=>{$$('.group-sport-grid input',form).forEach(input=>input.checked=true);persist();update();};
    $$('.group-sport-grid input',form).forEach(input=>input.onchange=()=>{if(!form.querySelector('.group-sport-grid input:checked'))input.checked=true;persist();update();});
    $$('input',form).forEach(input=>input.addEventListener('input',()=>{errors.textContent='';persist();update();}));
    const addYears=(value,years)=>{const [y,m,d]=value.split('-').map(Number),date=new Date(Date.UTC(y+years,m-1,d));if(date.getUTCMonth()!==m-1)date.setUTCDate(0);return date.toISOString().slice(0,10);};
    const dateLimits=()=>{form.elements.goal_start_date.min=addYears(today,-1);form.elements.goal_start_date.max=form.elements.event_date.value||today;form.elements.event_date.min=today;form.elements.event_date.max=addYears(today,5);};
    const dateProblem=name=>{const start=form.elements.goal_start_date.value,end=form.elements.event_date.value;if(name==='goal_start_date'&&(!start||start<addYears(today,-1)))return 'Choose a start within the past year.';if(name==='event_date'&&end&&(end<today||end>addYears(today,5)))return 'Choose an end from today to five years from now.';if(end&&end<start)return 'End must be on or after start.';if(start>today&&!end)return 'Choose an end date for a future start.';return '';};
    $('[data-no-end]',form)?.addEventListener('click',()=>{form.elements.event_date.value='';persist();update();errors.textContent=dateProblem('event_date');if(!errors.textContent)collapse(null);});
    for(const name of ['goal_start_date','event_date'])form.elements[name].onchange=()=>{persist();update();errors.textContent=dateProblem(name);if(!errors.textContent)collapse(null);};
    const fail=(message,field)=>{errors.textContent=message;const panel=field?.closest('.group-challenge-expansion');if(panel?.hidden){collapse(panel.dataset.panel);panel.hidden=false;$(`[data-expand="${panel.dataset.panel}"]`,form).setAttribute('aria-expanded','true');}field?.focus();field?.scrollIntoView?.({block:'nearest'});return false;};
    const validate=()=>{const f=form.elements,target=Number(f.goal_target.value),start=f.goal_start_date.value,end=f.event_date.value,whole=['long_outings','sessions'].includes(draft.goal_type);
      if(!f.title.value.trim())return fail('Enter a challenge name.',f.title);
      if(!Number.isFinite(target)||target<=0||target>1000000)return fail('Enter a target above 0 and at most 1,000,000.',f.goal_target);
      if(whole&&!Number.isInteger(target))return fail('Enter a whole number.',f.goal_target);
      if(!draft.goal_sports.length)return fail('Choose at least one sport.',$('[data-expand="sports"]',form));
      if(!start||start<addYears(today,-1))return fail('Choose a start within the past year.',f.goal_start_date);
      if(end&&(end<today||end>addYears(today,5)))return fail('Choose an end from today to five years from now.',f.event_date);
      if(end&&end<start)return fail('End must be on or after start.',f.event_date);
      if(!end&&start>today)return fail('Choose an end date for a future start.',f.event_date);
      return true;};
    const refresh=async()=>{try{await done();close();}catch{errors.textContent="Challenge created. Couldn't refresh the group.";const retry=document.createElement('button');retry.type='button';retry.className='linkbtn';retry.dataset.refresh='';retry.textContent='Refresh';retry.onclick=()=>refresh();errors.append(' ',retry);}};
    const reconcile=async()=>{invalidate(base);const rows=await api(base);return Array.isArray(rows)?rows.find(row=>String(row.id)===id):null;};
    const save=async(snapshot,retry=false)=>{if(busy)return;busy=true;submit.disabled=true;submit.textContent=retry?'Saving…':(q?'Saving…':'Creating…');setLocked(true);errors.textContent='';
      try{await api(q?base+'/'+id:base,json(q?'PUT':'POST',{...snapshot,...(q?{}:{id})}));draft.pending=null;draft.saved=true;groupChallengeDrafts.delete(key);invalidate(base);await refresh();}
      catch(error){if(!body.isConnected)return;if(!q){try{if(await reconcile()){draft.pending=null;draft.saved=true;groupChallengeDrafts.delete(key);await refresh();return;}}catch{}}
        busy=false;submit.disabled=false;submit.textContent='Retry';errors.textContent=q?"Couldn't save changes. Try again.":"Couldn't create challenge. Try again.";
        if(error.status>=400&&error.status<500&&![408,409].includes(error.status)){draft.pending=null;setLocked(false);submit.textContent=q?'Save changes':'Create challenge';errors.textContent=q?"Couldn't save changes. Check the fields and try again.":"Couldn't create challenge. Check the fields and try again.";}}
    };
    form.onsubmit=event=>{event.preventDefault();if(busy||draft.saved)return;if(readOwner()!==owner){groupChallengeDrafts.clear();groupChallengeDraftOwner=readOwner();close();return;}persist();if(!validate())return;draft.goal_target=Number(form.elements.goal_target.value);const snapshot={title:draft.title.trim(),goal_type:draft.goal_type,goal_target:draft.goal_target,goal_unit:draft.goal_unit,goal_sports:[...draft.goal_sports],time_zone:zone,goal_start_date:draft.goal_start_date,event_date:draft.event_date||null,note:draft.note,training_for:draft.training_for};draft.pending=draft.pending||snapshot;save(draft.pending);};
    update();setLocked(!!draft.pending);if(draft.pending){submit.textContent='Retry';errors.textContent=q?"Couldn't save changes. Try again.":"Couldn't create challenge. Try again.";}else if(!matchMedia('(pointer: coarse)').matches)form.elements.title.focus();
  },{keyboardAttached:true,focusContainer:true});
}
const GROUP_SPORT_NAMES={run:'Run',ride:'Ride',walk:'Walk',hike:'Hike',swim:'Swim',row:'Row',ski:'Ski',workout:'Workout',other:'Other'};
function groupChallengeToday(zone){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()),part=type=>parts.find(x=>x.type===type).value;return `${part('year')}-${part('month')}-${part('day')}`;}
function groupChallengePeriod(q){
  const today=groupChallengeToday(q.time_zone);
  const start=groupDate(q.start_date,q.time_zone),range=q.end_date?`${start}–${groupDate(q.end_date,q.time_zone)}`:`Since ${start}`;
  const sports=(q.sports||[]).length===Object.keys(GROUP_SPORT_NAMES).length?'All sports':(q.sports||[]).map(s=>GROUP_SPORT_NAMES[s]||s).join(', ');
  if(q.ended_at){const ended=new Intl.DateTimeFormat(undefined,{timeZone:q.time_zone,month:'short',day:'numeric',year:'numeric'}).format(new Date(q.ended_at));return `Ended ${ended} · Started ${start} · ${sports}`;}
  if(q.start_date>today)return `${q.end_date?`Starts ${start} · Ends ${groupDate(q.end_date,q.time_zone)}`:`Starts ${start}`} · ${sports}`;
  return `${range}${q.end_date&&q.end_date<today?' · Ended':''} · ${sports}`;
}
function groupChallengeProgress(q){
  const together=q.total!==undefined&&q.total!==null,value=together?q.total:q.your_total,target=Number(q.target),amount=`${groupNumber(value)} / ${groupAmount(target,q.unit)}${together?' together':''}`,ended=!!q.ended_at||!!(q.end_date&&q.end_date<groupChallengeToday(q.time_zone));
  return `<section class="group-challenge-progress" aria-label="Challenge progress"><strong>${together?'': 'You: '}${esc(amount)}</strong><progress class="${ended?'is-ended':''}" max="${target||1}" value="${Math.min(target||1,Math.max(0,Number(value)||0))}" aria-label="${together?'Group':'Your'} progress" aria-valuetext="${esc(amount)}"></progress></section>`;
}
function groupChallengePage(el,group,q){
  const base='/api/groups/'+encodeURIComponent(group.id)+'/challenges',path=base+'/'+q.id;
  const fromChallenges=new URLSearchParams(location.search).get('from')==='challenges',backLabel=fromChallenges?'Challenges':group.title;
  const reload=async()=>{invalidate(path);invalidate(base);invalidate('/api/groups/'+group.id);try{const [fresh,current]=await Promise.all([api(path),api('/api/groups/'+group.id)]);if(el.isConnected)groupChallengePage(el,current,fresh);}catch(error){if(el.isConnected)toast(error.message);}};
  const own=q.members?.find(m=>m.username===App.me?.login),effective=typeof own?.shares_total==='boolean',saved=typeof q.share_total==='boolean';
  const roster={...group,sharing_level:own?.shares_total?'total_shared':'just_in',members:q.members.map(m=>({...m,photo:group.members.find(p=>p.username===m.username)?.photo,sharing_total_only:m.value===undefined}))};
  const shareControl=saved&&effective?`<label class="group-join-share"><span class="group-share-copy">Share my total${q.share_total&&!own.shares_total?'<small>Activity sharing off</small>':''}</span><input type="checkbox" role="switch" data-challenge-sharing${q.share_total?' checked':''}></label>`:'<div class="group-join-share group-share-unavailable"><span>Sharing unavailable</span><button type="button" class="linkbtn" data-sharing-retry>Retry</button></div>';
  el.innerHTML=`<div class="top"><button type="button" class="back" data-back aria-label="Back to ${esc(backLabel)}">${svg('back')}<span class="vh">Back</span></button><h1 class="group-challenge-heading">${esc(q.title)}</h1>${q.can_manage&&!q.ended_at?'<button type="button" class="icon-btn" data-challenge-options aria-label="Challenge options">'+svg('more')+'</button>':''}</div><p class="group-challenge-summary">${esc(groupChallengePeriod(q))}</p>${groupChallengeProgress(q)}<section class="group-members-section"><h2>Members</h2><div class="group-roster">${groupRoster({...roster,goal_unit:q.unit},true)}</div></section>${shareControl}${q.training_for?`<p class="group-training-for"><span class="group-detail-label">Training for</span> ${esc(q.training_for)}</p>`:''}${q.note?`<p class="group-note"><span class="group-detail-label">Note</span> ${esc(q.note)}</p>`:''}${q.legacy_goal&&group.event_state==='today'?'<section class="group-event-day card">Today’s the day</section>':q.legacy_goal&&group.event_state==='complete'?groupRecapCard(group):''}`;
  wireBack(el,fromChallenges?'/me/challenges':'/groups/'+group.id,()=>backLabel);
  const back=$('[data-back]',el);if(back)back.innerHTML=`${svg('back')}<span class="vh">${esc(backLabel)}</span>`;
  const recap=$('[data-group-recap-share]',el);if(recap)recap.onclick=()=>openGroupRecapShare(el,group,recap);
  $('[data-sharing-retry]',el)?.addEventListener('click',reload);
  const confirmation=SocialData.confirmSetting(el,{path,mask:()=>[$('[data-challenge-sharing]',el)?.closest('label'),$('.group-roster',el),$('.group-challenge-progress',el)],paint:fresh=>{
    if(typeof fresh?.share_total!=='boolean')throw Error('Sharing unavailable');invalidate('/api/groups');groupChallengePage(el,group,fresh);
  }});
  const sharingControl=$('[data-challenge-sharing]',el);if(sharingControl)sharingControl.onchange=event=>confirmation.save(path+'/sharing',json('POST',{share_total:event.currentTarget.checked}));
  $('[data-challenge-options]',el)?.addEventListener('click',()=>groupActionSheet('Challenge options','<button type="button" class="row-link" data-challenge-edit>Edit challenge</button><button type="button" class="row-link danger" data-challenge-end>End challenge</button>',(body,close)=>{
    $('[data-challenge-edit]',body).onclick=()=>{close();groupChallengeEditor(group,q,reload);};
    $('[data-challenge-end]',body).onclick=()=>{close();groupConfirm('End challenge?','The final totals will be kept. The group stays open.',async()=>{try{await api(path+'/end',json('POST',{}));await reload();}catch(error){toast(error.message);}});};
  }));
}
function groupActionSheet(title,html,handler){sheet(title,html,handler);}
function groupInvite(group){groupInviteSheet(group);}
function groupMenu(group,reload,onLeave){
  const owner=readOwner(),opts=[];
  if(group.is_organizer&&!group.closed)opts.push(group.joining_closed?`<button type="button" class="row-link" data-gact="reopen"><span>Make a new invite</span>${svg('chev')}</button>`:`<button type="button" class="row-link" data-gact="stop"><span>Stop new members</span>${svg('chev')}</button>`);
  if(group.is_organizer&&group.member_count>1)opts.push(`<button type="button" class="row-link" data-gact="transfer"><span>Transfer organizer</span>${svg('chev')}</button>`,`<button type="button" class="row-link" data-gact="remove"><span>Remove a member</span>${svg('chev')}</button>`);
  if(group.is_organizer&&!group.closed)opts.push(`<button type="button" class="row-link danger" data-gact="close"><span>Close group</span>${svg('chev')}</button>`);
  if(group.event_date)opts.push(`<button type="button" class="row-link" data-gact="recap-consent"><span>${group.recap_consent?'Remove my name from the event recap':'Include my name in the event recap'}</span>${svg('chev')}</button>`);
  if(Number(group.member_count)>=3)opts.push(`<button type="button" class="row-link" data-gact="monday-recap"><span class="grow"><span>${group.monday_recap_enabled?'Turn off Monday recap':'Get Monday recap'}</span><small>In-app alert · off by default</small></span>${svg('chev')}</button>`);
  opts.push(`<button type="button" class="row-link" data-gact="notifications"><span>${group.notifications_muted?'Unmute group notifications':'Mute group notifications'}</span>${svg('chev')}</button>`);
  opts.push(`<button type="button" class="row-link" data-gact="leave"><span>Leave group</span>${svg('chev')}</button>`,`<button type="button" class="row-link" data-gact="report"><span>Report group</span>${svg('chev')}</button>`);
  groupActionSheet('Group options',`<div class="group-options-list">${opts.join('')}</div>`,(body,close)=>{
    const run=async(path,method='POST',payload={})=>{try{await api(path,json(method,payload));close();toast('Group updated');reload();}catch(error){toast(error.message);}};
    $$('[data-gact]',body).forEach(button=>button.onclick=()=>{if(owner!==readOwner())return;const action=button.dataset.gact;close();
      if(action==='invite'||action==='reopen')groupInvite(group);
      else if(action==='event-date')groupEventDateSheet(group,reload);
      else if(action==='stop')run('/api/groups/'+encodeURIComponent(group.id)+'/stop-joining');
      else if(action==='leave')groupConfirm('Leave group?','Your contribution will disappear from the group.',onLeave||(()=>run('/api/groups/'+encodeURIComponent(group.id)+'/leave')));
      else if(action==='close')groupConfirm('Close group?','People can no longer join this group.',()=>run('/api/groups/'+encodeURIComponent(group.id)+'/close'));
      else if(action==='transfer'||action==='remove')groupMemberAction(group,action==='transfer'?'Transfer organizer':'Remove a member',action==='transfer'?'transfer':'remove',reload);
      else if(action==='notifications')run('/api/groups/'+encodeURIComponent(group.id)+'/notifications','POST',{muted:!group.notifications_muted});
      else if(action==='monday-recap')api('/api/groups/'+encodeURIComponent(group.id)+'/monday-recap',json('POST',{enabled:!group.monday_recap_enabled})).then(()=>{toast(group.monday_recap_enabled?'Monday recap off':'Monday recap on');reload();}).catch(error=>toast(error.message));
      else if(action==='sharing'||action==='recap-consent'){
        const root=document.querySelector('.group-page'),path='/api/groups/'+encodeURIComponent(group.id);
        SocialData.confirmSetting(root,{path,mask:()=>[...root.children],paint:async fresh=>{
          if(typeof fresh?.recap_consent!=='boolean'||!['just_in','total_shared'].includes(fresh?.sharing_level))throw Error('Sharing unavailable');
          Object.assign(group,fresh);await reload();
        }}).save(path+(action==='sharing'?'/sharing':'/recap-consent'),json('POST',action==='sharing'?{level:group.sharing_level==='total_shared'?'just_in':'total_shared'}:{consent:!group.recap_consent}));
      }
      else if(action==='report')groupReport(group);
    });

  });
}
function groupConfirm(title,copy,yes){groupActionSheet(title,`<p>${esc(copy)}</p><div class="actions"><button type="button" class="primary" data-yes>Continue</button></div>`,(body,close)=>{$('[data-yes]',body).onclick=()=>{close();yes();};});}
function groupMemberAction(group,title,action,reload){
  const members=group.members.filter(m=>!m.organizer),label=action==='transfer'?'Transfer organizer':'Remove member';
  groupActionSheet(title,`<div class="group-options-list">${members.map(m=>`<button type="button" class="row-link" data-member="${esc(m.username)}"><span>@${esc(m.username)}</span>${svg('chev')}</button>`).join('')}</div>`,(body,close)=>{
    $$('[data-member]',body).forEach(button=>button.onclick=()=>{const username=button.dataset.member;close();groupConfirm(`${label}?`,`@${username} will ${action==='transfer'?'become the organizer':'be removed from this group'}.`,async()=>{try{await api(`/api/groups/${encodeURIComponent(group.id)}/${action}`,json('POST',{username}));toast('Group updated');reload();}catch(error){toast(error.message);}});});
  });
}
function groupReport(group){
  groupActionSheet('Report group',`<form class="form" id="group-report-form"><p class="small muted">The people who run this Kinetta see your report. Group members aren’t told who sent it.</p><div class="checks">${Object.entries(REPORT_WHY).map(([key,label])=>`<label class="check"><input type="radio" name="reason" value="${key}"> ${esc(label)}</label>`).join('')}</div><label>Anything else? (optional)<textarea name="note" maxlength="500" rows="2"></textarea></label><button type="submit" class="primary wide">Send report</button></form>`,(body,close)=>{
    const form=$('#group-report-form',body);form.onsubmit=async event=>{event.preventDefault();const reason=form.elements.reason.value;if(!reason){toast('Choose a reason');return;}try{await api('/api/groups/'+encodeURIComponent(group.id)+'/report',json('POST',{reason,note:form.elements.note.value}));close();toast('Report sent');}catch(error){toast(error.message);}};
  });
}
route(/^\/groups\/([0-9a-f-]{36})$/i,groupRouteTab,async(el,id)=>{
  el.classList.add('group-page');el._backFallback='/activity?view=groups';el.innerHTML='<div class="card empty">Loading group…</div>';
  try{const base='/api/groups/'+encodeURIComponent(id),[group,challenges]=await Promise.all([api(base),api(base+'/challenges')]);if(el.isConnected)groupPage(el,{...group,challenges});}
  catch(error){if(el.isConnected)showError(el,error);}
});
route(/^\/groups\/([0-9a-f-]{36})\/challenges\/([0-9a-f-]{36})$/i,groupRouteTab,async(el,gid,qid)=>{
  el.classList.add('group-page','group-challenge-detail');el.innerHTML='<div class="card empty">Loading challenge…</div>';
  try{const base='/api/groups/'+encodeURIComponent(gid),[group,q]=await Promise.all([api(base),api(base+'/challenges/'+encodeURIComponent(qid))]);if(el.isConnected)groupChallengePage(el,group,q);}catch(error){if(el.isConnected)showError(el,error);}
});
// The sharing choice outlives the finite write deadline: expiry permits a GET,
// never treating membership alone as confirmation of this account's choice.
const GROUP_INVITE_GLYPH = '<svg class="friend-invite-symbol-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3"/><path d="M3.5 19c.4-3.2 2.3-5 5.5-5s5.1 1.8 5.5 5M16 5.5a3 3 0 0 1 0 5.8M17 14c2.3.5 3.5 2.1 3.7 5"/></svg>';
function groupInvitationChoice(base,value){
  const key='kinetta.group-invite-choice:'+JSON.stringify([Native.base||location.origin,App.me.id,base]);
  if(arguments.length>1){if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,JSON.stringify(value));return value;}
  const raw=localStorage.getItem(key);if(!raw)return null;
  const choice=JSON.parse(raw);
  if(!choice||!['accept','decline'].includes(choice.action)||(choice.action==='accept'&&typeof choice.share_total!=='boolean'))throw Error('Invitation choice could not be checked.');
  return choice;
}
function recoverGroupInvitation(el,base,{decline=false}={}){
  const owner=readOwner(),pending=groupInvitationChoice(base),initialAttempt=pending?{path:base+'/'+pending.action,options:json('POST',pending.action==='accept'?{share_total:pending.share_total}:{}),error:null}:null;
  const card=$('.group-invite-card',el),saved=SocialData.confirmSetting(card,{path:base+'/state',initialAttempt,matches:(state,attempt)=>{
    if(attempt.path.endsWith('/decline'))return state.declined===true;
    if(attempt.path.endsWith('/sharing'))return state.member===true&&state.share_total===(JSON.parse(attempt.options.body).level==='total_shared');
    return state.member===true&&state.share_total===JSON.parse(attempt.options.body).share_total;
  },paint:(state,{failure})=>{
    if(typeof state?.member!=='boolean')throw Error();
    if(state.member){
      if(typeof state.id!=='string'||typeof state.share_total!=='boolean')throw Error();
      if(failure){
        const sharing=$('[data-group-join-share]',el);sharing.checked=state.share_total;sharing.disabled=true;
        if(saved.attempted?.path.endsWith('/accept')||saved.attempted?.path.endsWith('/sharing')){
          const wanted=groupInvitationChoice(base)?.share_total;
          if(typeof wanted!=='boolean')throw Error('Invitation choice could not be checked.');
          failure.message='Not saved. You joined, but sharing is '+(state.share_total?'on':'off')+'. You chose '+(wanted?'on':'off')+'.';
          if(state.share_total!==wanted){
            const actions=$('[data-invite-actions]',el);
            const note=card.querySelector('[data-sharing-state]');
            if(note&&actions)actions.before(note);
            if(actions)actions.innerHTML=`<button type="button" class="primary friend-invite-primary" id="group-sharing-reconcile">Turn sharing ${state.share_total?'off':'on'}</button><button type="button" class="friend-invite-later group-friend-invite-decline" id="group-sharing-open">Open group keeping sharing ${state.share_total?'on':'off'}</button>`;
            $('#group-sharing-reconcile',el)?.addEventListener('click',()=>saved.save('/api/groups/'+encodeURIComponent(state.id)+'/sharing',json('POST',{level:state.share_total?'just_in':'total_shared'})));
            $('#group-sharing-open',el)?.addEventListener('click',()=>{groupInvitationChoice(base,null);invalidate('/api/groups');go('/groups/'+encodeURIComponent(state.id),{replace:true});});
          }
        }
        return;
      }
      if(saved.attempted?.path.endsWith('/sharing')||saved.attempted?.path.endsWith('/accept')){
        groupInvitationChoice(base,null);invalidate('/api/groups');go('/groups/'+encodeURIComponent(state.id),{replace:true});
      }
    }else if(state.declined===true&&!failure){
      groupInvitationChoice(base,null);go('/activity',{replace:true});
    }
    // Otherwise keep a failed accept's choice for the next explicit Join.
  }});
  const submit=action=>{
    if(owner!==readOwner()||!el.isConnected)return;
    const choice={action,...(action==='accept'?{share_total:$('[data-group-join-share]',el).checked}:{})};
    try{groupInvitationChoice(base,choice);}catch(_){toast('Couldn’t keep your invitation choice. Please try again.');return;}
    return saved.save(base+'/'+action,json('POST',action==='accept'?{share_total:choice.share_total}:{}));
  };
  const join=$('#group-accept,#group-friend-accept',el);join.onclick=()=>submit('accept');
  if(decline)$('#group-friend-decline',el).onclick=()=>submit('decline');
  if(pending)void saved.read();
}

route(/^\/group-invite\/([\w-]+)$/,groupRouteTab,async(el,token)=>{
  el.classList.add('group-invite-page');el.innerHTML='<div class="card empty">Checking invite…</div>';wireBack(el,'/activity?view=groups');
  const owner=readOwner(),base='/api/group-invites/'+encodeURIComponent(token);
  try{const pending=groupInvitationChoice(base),state=pending?null:await apiRequest(base+'/state',{cache:'no-store'});if(!el.isConnected||owner!==readOwner())return;if(!pending&&state.member===true){go('/groups/'+encodeURIComponent(state.id),{replace:true});return;}const shareChecked=pending?.action==='accept'?pending.share_total:true;el.innerHTML=`<div class="top">${backBtn('Home')}</div><section class="friend-invite-screen group-invite-card" aria-label="Group invitation"><span class="friend-invite-symbol" aria-hidden="true">${GROUP_INVITE_GLYPH}</span><h1>You’re invited to a group</h1><p class="friend-invite-caption">Join to see the group with its members.</p><label class="group-join-share"><span>Share my total with group members</span><input type="checkbox" role="switch" data-group-join-share${shareChecked?' checked':''}></label><div data-invite-actions><button type="button" class="primary friend-invite-primary" id="group-accept">Join</button><a class="friend-invite-later" href="/activity">Not now</a></div></section>`;wireBack(el,'/activity?view=groups');recoverGroupInvitation(el,base);}
  catch(error){if(!el.isConnected)return;if([403,404].includes(error.status)){el.innerHTML=`<div class="top">${backBtn('Home')}</div><section class="friend-invite-screen friend-invite-unavailable"><span class="friend-invite-symbol" aria-hidden="true">${GROUP_INVITE_GLYPH}</span><p class="friend-invite-caption">This invite isn’t available</p><a class="friend-invite-home" href="/activity">Go home</a></section>`;wireBack(el,'/activity?view=groups');}else showError(el,error);}
});

route(/^\/groups\/invites\/(\d+)$/,groupRouteTab,async(el,id)=>{
  el.classList.add('friend-invite-page');el.innerHTML=`<div class="top">${backBtn('Home')}</div>${skel(1)}`;wireBack(el,'/activity?view=groups');
  const unavailable=()=>{if(!el.isConnected)return;el.innerHTML=`<div class="top">${backBtn('Home')}</div><section class="friend-invite-screen friend-invite-unavailable"><span class="friend-invite-symbol" aria-hidden="true">${GROUP_INVITE_GLYPH}</span><p class="friend-invite-caption">This invite isn’t available</p><a class="friend-invite-home" href="/activity">Go home</a></section>`;wireBack(el,'/activity?view=groups');};
  const owner=readOwner(),base='/api/group-friend-invites/'+encodeURIComponent(id);
  let invite,pending;try{pending=groupInvitationChoice(base);invite=pending?null:await apiRequest(base+'/state',{cache:'no-store'});}
  catch(error){if([403,404].includes(error.status))unavailable();else if(el.isConnected)showError(el,error);return;}
  if(!el.isConnected)return;
  if(owner!==readOwner())return;if(!pending&&invite.member){go('/groups/'+encodeURIComponent(invite.id),{replace:true});return;}if(!pending&&invite.declined){go('/activity',{replace:true});return;}
  const shareChecked=pending?.action==='accept'?pending.share_total:true;
  el.innerHTML=`<div class="top">${backBtn('Home')}</div><section class="friend-invite-screen group-invite-card" aria-label="Group invitation"><span class="friend-invite-symbol" aria-hidden="true">${GROUP_INVITE_GLYPH}</span><h1>${invite?'You’re invited to '+esc(invite.title):'You’re invited to a group'}</h1>${invite?`<p class="friend-invite-handle">From @${esc(invite.inviter)}</p>`:''}<label class="group-join-share"><span>Share my total with group members</span><input type="checkbox" role="switch" data-group-join-share${shareChecked?' checked':''}></label><div data-invite-actions><button type="button" class="primary friend-invite-primary" id="group-friend-accept">Join</button><button type="button" class="friend-invite-later group-friend-invite-decline" id="group-friend-decline">Decline</button></div></section>`;wireBack(el,'/activity?view=groups');
  recoverGroupInvitation(el,base,{decline:true});
});

// ---------- report or block someone (App Store guideline 1.2): from their activity or one of their comments ----------
const REPORT_WHY = {spam: 'Spam', abuse: 'Harassment or abuse', inappropriate: 'Inappropriate', other: 'Something else'};
function reportSheet(p, what = {}, onBlocked) {
  let why = null, pending = false; const owner = readOwner();
  sheet(`${p.name}`, `<form class="form" id="rp-form"><h3 class="ghead">Report ${what.comment_id ? 'this comment' : what.activity_id ? 'this activity' : what.dish_id ? 'this recipe' : what.challenge_code ? 'this challenge' : 'this person'}</h3>
    <div class="checks">${Object.entries(REPORT_WHY).map(([k, n]) => `<label class="check"><input type="radio" name="why" value="${k}"> ${esc(n)}</label>`).join('')}</div>
    <label>Anything else? (optional)<textarea name="note" maxlength="500" rows="2"></textarea></label>
    <p class="small muted">The people who run this Kinetta see your report and what was reported. ${esc(p.name)} isn't told who reported it.</p>
    <div class="actions"><button class="primary">Send report</button></div>
    <h3 class="ghead">Block ${esc(p.name)}</h3>
    <p class="small muted">You stop being friends, they can't see your activities, find you or ask to be friends, and you won't see their activities, cheers or comments. They aren't told. Undo it under Me › Sharing.</p>
    <button type="button" class="ghost wide danger" id="rp-block">Block ${esc(p.name)}</button></form>`, (b, close) => {
    const f = $('#rp-form', b), send = $('button.primary', f), block = $('#rp-block', b);
    const live = () => owner === readOwner() && b.isConnected && !b.closest('.scrim')?.classList.contains('is-closing');
    f.onchange = () => { why = (f.querySelector('input[name=why]:checked') || {}).value || null; };
    f.onsubmit = async (e) => {
      e.preventDefault(); if (pending || !live()) return;
      if (!why) { toast('Choose what is wrong'); return; }
      pending = true; send.disabled = true; block.disabled = true;
      try { await api('/api/reports', json('POST', {login: p.login, reason: why, note: f.note.value.trim() || null, ...what})); if (live()) { close(); toast('Thanks. Your report was sent'); } }
      catch (x) { if (live()) toast(x.message); }
      finally { pending = false; if (live()) { send.disabled = false; block.disabled = false; } }
    };
    block.onclick=()=>{if(pending||!live())return;close();friendChangeSheet(p,true,()=>{if(onBlocked)onBlocked();else go('/activity',{replace:true});});};
  });
}

// ---------- Me > Sharing: the usual choices for new activities ----------
route(/^\/me\/sharing$/, 'me', async (el) => {
  el.classList.add('sharing-settings');
  el.innerHTML = `<div class="top">${backBtn('Settings')}</div><h1>Sharing &amp; privacy</h1><div id="sh-body">${skel(2)}</div>`;
  wireBack(el, '/me/settings');
  const sharingOwner=readOwner(),[s,contacts] = await Promise.all([api('/api/sharing'),api('/api/contacts/settings')]), box = $('#sh-body', el);
  if(!el.isConnected)return;
  const check=(on)=>on?svg('check'):'';
  box.innerHTML = `<p class="small muted" id="sharing-default-disclosure">New accounts share activities and achievements with everyone signed in. You can change this here any time.</p>
    <h2 class="settings-caption">Who sees new activities</h2><div class="social-settings-group sharing-audience" role="radiogroup" aria-label="Who sees new activities">${Object.entries({me:'Only me',friends:'Friends',everyone:'Everyone'}).map(([key,label])=>`<button type="button" class="sharing-choice" role="radio" tabindex="${key===s.default?0:-1}" aria-checked="${key===s.default}" data-vis="${key}"><span>${label}</span>${check(key===s.default)}</button>`).join('')}</div>
    <p class="settings-footnote">Applies to new workouts. Older activities keep their audience; change them from the workout.</p>
    <h2 class="settings-caption">What others see</h2><div class="social-settings-group sharing-switches"><form id="sh-d">${Object.entries(DETAIL_NAMES).map(([key,name])=>`<label class="switch-row"><span>${esc(name)}</span><input type="checkbox" role="switch" name="${key}"${s.details[key]?' checked':''}></label>`).join('')}</form><div id="sh-achievements-card"><label class="switch-row"><span>Share achievements</span><input type="checkbox" role="switch" id="sh-achievements" aria-describedby="sh-achievements-help"${s.share_achievements?' checked':''}></label></div></div>
    <p class="settings-footnote" id="sh-achievements-help">Distance, time and type are always shown. Splits need pace. Private notes stay private; featured achievements follow this setting.</p>
    <h2 class="settings-caption">Who can find you</h2><div class="social-settings-group sharing-switches" id="sh-contact-discovery">
      <label class="switch-row"><span>Find me by name</span><input type="checkbox" role="switch" id="sh-find"${s.findable ? ' checked' : ''}></label>
      <label class="switch-row"><span>Find me by email</span><input type="checkbox" role="switch" id="sh-find-email"${contacts.find_by_email?' checked':''}></label>
      <label class="switch-row"><span>Find me by phone number</span><input type="checkbox" role="switch" id="sh-find-phone"${contacts.find_by_phone?' checked':''}></label>
      <p class="settings-footnote">Friends and people who enter your exact username can still find you. Email and phone are never shown on your profile.</p>
      <form class="sharing-phone" id="sh-contact-phone"><label class="form">Phone number<input type="tel" name="phone_e164" autocomplete="tel" inputmode="tel" maxlength="40" placeholder="+1 555 010 1234" value="${esc(contacts.phone_e164||'')}"></label>
        <p class="small muted">Optional and not verified. Include the country code.</p><button type="submit" class="linkbtn" id="sh-phone-save" disabled>Save phone number</button><p class="small muted" id="sh-contact-status" role="status" aria-live="polite"></p></form>
    </div>
    <h2 class="settings-caption">Privacy</h2><div class="social-settings-group"><button type="button" class="row-link sharing-nav" id="sh-trim-open"><span class="grow"><b>Hide route ends</b><small>Start and end · ${esc(trimName(s.trim_m))}</small></span>${svg('chev')}</button></div>
    ${appFeatureEnabled('progress_segments') ? '<div id="sh-segments"></div>' : ''}
    <div class="social-settings-group sharing-blocked-group"><a class="row-link sharing-nav" href="/me/sharing/blocked"><span class="grow"><b>Blocked people</b></span>${svg('chev')}</a></div>`;
  ContactsUI.addPrivacyRemoval(box);
  if (appFeatureEnabled('progress_segments') && typeof Segments !== 'undefined' && $('#sh-segments', box)) Segments.settingsRow($('#sh-segments', box));
  $('#sh-trim-open',box).onclick=()=>go('/me/sharing/routes');
  const confirmation=SocialData.confirmSetting(box,{
    unknownText:'Sharing not confirmed.',
    mask:(path,options)=>{
      if(!path)return $$('[data-vis],#sh-d input,#sh-achievements,#sh-find,#sh-find-email,#sh-find-phone',box);
      const fields=Object.keys(JSON.parse(options.body)),nodes=[];
      if(fields.includes('default'))nodes.push(...$$('[data-vis]',box));
      if(fields.includes('details'))nodes.push(...$$('#sh-d input',box));
      for(const [field,id] of [['share_achievements','sh-achievements'],['findable','sh-find'],['find_by_email','sh-find-email'],['find_by_phone','sh-find-phone'],['phone_e164','sh-contact-phone']])if(fields.includes(field))nodes.push($('#'+id,box));
      return nodes;
    },
    read:async()=>{const [sharing,contacts]=await Promise.all(['/api/sharing','/api/contacts/settings'].map(path=>apiRequest(path,{cache:'no-store'})));return{sharing,contacts};},
    uncertain:()=>{App.me.share_default=null;App.me.share_achievements=null;keep('/api/me',App.me);invalidate('/api/');MeCard.clearPreviewCache?.();},
    cache:({sharing})=>{if(!Object.hasOwn(VIS,sharing?.default)||typeof sharing.share_achievements!=='boolean')throw Error('Sharing unavailable');App.me.share_default=sharing.default;App.me.share_achievements=sharing.share_achievements;keep('/api/me',App.me);},
    paint:({sharing,contacts:fresh})=>{
      if(!Object.hasOwn(VIS,sharing?.default)||typeof sharing.share_achievements!=='boolean'||typeof sharing.findable!=='boolean'||Object.keys(DETAIL_NAMES).some(k=>typeof sharing.details?.[k]!=='boolean')||!Number.isFinite(sharing.trim_m)||typeof fresh?.find_by_email!=='boolean'||typeof fresh.find_by_phone!=='boolean')throw Error('Sharing unavailable');
      Object.assign(s,sharing);Object.assign(contacts,fresh);
      $$('[data-vis]',box).forEach(b=>{const selected=b.dataset.vis===s.default;b.setAttribute('aria-checked',String(selected));b.tabIndex=selected?0:-1;b.innerHTML=`<span>${esc(VIS_SHORT[b.dataset.vis])}</span>${check(selected)}`;});
      for(const key of Object.keys(DETAIL_NAMES)){$(`input[name="${key}"]`,box).checked=s.details[key]===true;}
      for(const [id,value] of [['sh-achievements',s.share_achievements],['sh-find',s.findable],['sh-find-email',fresh.find_by_email],['sh-find-phone',fresh.find_by_phone]])$('#'+id,box).checked=value;
      $('#sh-trim-open small',box).textContent='Start and end · '+trimName(s.trim_m);updatePhoneButton();
      App.me.share_default=s.default;App.me.share_achievements=s.share_achievements;keep('/api/me',App.me);
    }
  });
  const save=(body)=>confirmation.save('/api/sharing',json('PUT',body));
  const audience=$$('[data-vis]',box);
  audience.forEach(b=>{b.onclick=()=>save({default:b.dataset.vis});b.onkeydown=e=>{if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;e.preventDefault();const current=audience.indexOf(b),next=e.key==='Home'?0:e.key==='End'?audience.length-1:(current+(e.key==='ArrowDown'?1:-1)+audience.length)%audience.length;audience[next].focus();audience[next].click();};});
  $('#sh-d',box).onchange=()=>save({details:readChecks($('#sh-d',box))});
  $('#sh-achievements',box).onchange=e=>save({share_achievements:e.target.checked});
  $('#sh-find',box).onchange=e=>save({findable:e.target.checked});
  for(const [field,id] of [['find_by_email','sh-find-email'],['find_by_phone','sh-find-phone']]){
    $('#'+id,box).onchange=e=>confirmation.save('/api/contacts/settings',json('PUT',{[field]:e.target.checked}));
  }
  const phoneForm=$('#sh-contact-phone',box),phoneInput=phoneForm.elements.phone_e164,phoneSave=$('#sh-phone-save',box),phoneStatus=$('#sh-contact-status',box);
  const updatePhoneButton=()=>{phoneSave.disabled=sharingOwner!==readOwner()||phoneInput.value.trim()===(contacts.phone_e164||'');};
  phoneInput.oninput=updatePhoneButton;
  phoneForm.onsubmit=async e=>{
    e.preventDefault();if(sharingOwner!==readOwner()||!box.isConnected||phoneSave.disabled)return;
    phoneStatus.textContent='';const submitted=phoneInput.value;
    const result=await confirmation.save('/api/contacts/settings',json('PUT',{phone_e164:submitted.trim()||null}));
    if(sharingOwner!==readOwner()||!box.isConnected)return;
    const failure=result?.failure||confirmation.failure;
    if(failure)phoneStatus.textContent=failure.message;
    else if(result){if(phoneInput.value===submitted)phoneInput.value=contacts.phone_e164||'';phoneStatus.textContent=contacts.phone_e164?'Phone number saved.':'Phone number removed.';}
    updatePhoneButton();
  };
});

route(/^\/me\/sharing\/routes$/, 'me', async (el) => {
  const owner=readOwner();el.classList.add('sharing-settings','sharing-subpage');
  el.innerHTML=`<div class="top">${backBtn('Sharing & privacy')}</div><h1>Hide route ends</h1><p class="settings-lead">Shared maps leave out this distance at the start and end. Short routes may not show a map.</p><div class="settings-caption">Distance to hide</div><div class="social-settings-group sharing-trims" id="sh-trim-options">${skel(2)}</div>`;
  wireBack(el,'/me/sharing');
  const s=await api('/api/sharing'),box=$('#sh-trim-options',el);if(!el.isConnected||owner!==readOwner())return;
  box.innerHTML=s.trims.map(m=>`<button type="button" class="sharing-choice" role="radio" tabindex="${m===s.trim_m?0:-1}" aria-checked="${m===s.trim_m}" data-trim="${m}"><span>${esc(trimName(m))}</span>${m===s.trim_m?svg('check'):''}</button>`).join('')+'<p class="settings-footnote">A route too short for this distance is shared without a map.</p>';
  const trimChoices=$$('[data-trim]',box),confirmation=SocialData.confirmSetting(box,{path:'/api/sharing',paint:fresh=>{
    if(!Number.isFinite(fresh?.trim_m)||!fresh.trims?.includes(fresh.trim_m))throw Error('Sharing unavailable');
    s.trim_m=fresh.trim_m;trimChoices.forEach(b=>{const selected=Number(b.dataset.trim)===s.trim_m;b.tabIndex=selected?0:-1;b.setAttribute('aria-checked',String(selected));b.innerHTML=`<span>${esc(trimName(Number(b.dataset.trim)))}</span>${selected?svg('check'):''}`;});invalidate('/api/');MeCard.clearPreviewCache?.();
  }});
  trimChoices.forEach(b=>{b.onclick=async()=>{const next=Number(b.dataset.trim),result=await confirmation.save('/api/sharing',json('PUT',{trim_m:next}));if(result&&result.data.trim_m===next)go('/me/sharing');};b.onkeydown=e=>{if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;e.preventDefault();const current=trimChoices.indexOf(b),next=e.key==='Home'?0:e.key==='End'?trimChoices.length-1:(current+(e.key==='ArrowDown'?1:-1)+trimChoices.length)%trimChoices.length;trimChoices[next].focus();trimChoices[next].click();};});
});

route(/^\/me\/sharing\/blocked$/, 'me', async (el) => {
  const owner=readOwner();el.classList.add('sharing-settings','sharing-subpage');
  el.innerHTML=`<div class="top">${backBtn('Sharing & privacy')}</div><h1>Blocked people</h1><div class="settings-caption">People you’ve blocked</div><div class="social-settings-group" id="sh-blocked-list">${skel(2)}</div>`;
  wireBack(el,'/me/sharing');const box=$('#sh-blocked-list',el);
  const render=rows=>{if(!box.isConnected||owner!==readOwner())return;box.innerHTML=rows.length?rows.map(p=>`<div class="sharing-person">${avatar(p)}<span class="grow"><b>${esc(p.name)}</b><small>@${esc(p.login)}</small></span><button type="button" class="linkbtn" data-unblk="${esc(p.login)}">Unblock</button></div>`).join(''):'<p class="settings-empty">No blocked people</p>';$$('[data-unblk]',box).forEach(button=>button.onclick=async()=>{if(owner!==readOwner()||button.disabled)return;button.disabled=true;try{await api(`/api/people/${encodeURIComponent(button.dataset.unblk)}/block`,{method:'DELETE'});if(owner!==readOwner())return;invalidate('/api/');MeCard.clearPreviewCache?.();render(await api('/api/blocks'));toast('Unblocked');}catch(error){if(owner===readOwner()){toast(error.message);button.disabled=false;}}});};
  try{render(await api('/api/blocks'));}catch(error){if(owner===readOwner()&&box.isConnected)box.innerHTML=`<p class="settings-empty">Blocked people couldn't load.</p><button type="button" class="linkbtn" id="sh-blocked-retry">Retry</button>`;const retry=$('#sh-blocked-retry',box);if(retry)retry.onclick=async()=>{retry.disabled=true;try{render(await api('/api/blocks'));}catch(x){toast(x.message);retry.disabled=false;}};}
});
