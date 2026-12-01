// Period pictures contain only selected aggregates. Single-workout milestone pictures may add an approved, cropped route.
'use strict';
const ShareArt=(()=>{
  const palette=()=>({bg:col('--share-surface'),text:col('--share-text'),soft:col('--share-text-secondary'),muted:col('--share-text-muted'),line:col('--share-divider'),blue:col('--share-action'),brand:col('--share-brand'),tint:col('--share-soft')});
  const fitTrackBadgeDiameter=cellWidth=>Math.max(48,Math.floor(Number(cellWidth)-8));
  function badgeExportRectsClear(rects,minGap=12){
    for(let i=0;i<rects.length;i++)for(let j=i+1;j<rects.length;j++){
      const a=rects[i],b=rects[j],xGap=Math.max(0,Math.max(a.left,b.left)-Math.min(a.right,b.right)),yGap=Math.max(0,Math.max(a.top,b.top)-Math.min(a.bottom,b.bottom));
      if(xGap===0&&yGap===0)return false;
      if(Math.abs((a.top+a.bottom)/2-(b.top+b.bottom)/2)<.5&&xGap<minGap)return false;
    }
    return true;
  }
  function badgeExportGeometryClear({circles=[],headerGap=0,ringLabelGap=0}={}){
    return badgeExportRectsClear(circles,12)&&Number(headerGap)>=24&&Number(ringLabelGap)>=8;
  }
  const family=()=>getComputedStyle(document.documentElement).getPropertyValue('--font-ui').trim()||'system-ui';
  function text(g,value,x,y,size=36,{color=palette().text,weight=600,max=936,align='left'}={}){
    let n=size;g.textAlign=align;g.textBaseline='alphabetic';g.fillStyle=color;
    do{g.font=`${weight} ${n}px ${family()}`;if(g.measureText(String(value)).width<=max)break;n-=2;}while(n>18);
    g.fillText(String(value),x,y);return n;
  }
  function lines(g,value,max,size=24){g.font=`500 ${size}px ${family()}`;const out=[];let line='';for(const word of String(value).split(' ')){if(g.measureText(line+' '+word).width>max&&line){out.push(line);line=word;}else line+=(line?' ':'')+word;}if(line)out.push(line);return out;}
  const blob=canvas=>new Promise((yes,no)=>canvas.toBlob(b=>b?yes(b):no(Error('Couldn’t draw this picture')),'image/png'));
  async function deliver(picture,filename,live,link=null,caption=null){
    const file=new File([picture],filename,{type:'image/png'});if(!live())return false;
    if(Native.activityShareSupported){
      const data=await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=()=>no(Error('Couldn’t open this picture'));r.readAsDataURL(picture);});
      if(!live())return false;const result=caption?await Native.shareActivityPicture(data,'system',link,caption):await Native.shareActivityPicture(data,'system',link);return result?.handedOff===true||result?.cancelled===false;
    }
    if(Native.on)throw Error('This version of the Kinetta app cannot share pictures. Update the app to continue.');
    if(navigator.canShare?.({files:[file]})){await navigator.share({files:[file],...(caption?{text:caption}:link?{url:link}:{})});return live();}
    const url=URL.createObjectURL(picture),a=document.createElement('a');a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);toast('Picture saved');return true;
  }
  async function photo(path){
    const owner=readOwner(),controller=new AbortController();let timer;
    const timeout=new Promise(resolve=>{timer=setTimeout(()=>{controller.abort();resolve(null);},4000);});
    const load=async()=>{
      try{
        const response=await fetch((Native.base||'')+path,{credentials:Native.on?'omit':'same-origin',cache:'no-store',headers:Native.headers(),signal:controller.signal});
        if(!response.ok||owner!==readOwner()||controller.signal.aborted)return null;const data=await response.blob();if(data.size>4*1024*1024||owner!==readOwner()||controller.signal.aborted)return null;
        const image=new Image();image.src=await dataUrl(data);await image.decode();return owner===readOwner()&&!controller.signal.aborted?image:null;
      }catch(_){return null;}
    };
    try{return await Promise.race([load(),timeout]);}finally{clearTimeout(timer);}
  }

  async function achievementPicture({root,live=()=>true,outputWidth=1080}={}){
    if(!root?.isConnected||!live())throw Error('The account changed.');
    const restore=[];let exportBadgeDiameter=null;
    const head=root.querySelector('.achievement-share-head');
    try{
    for(const node of [root,head].filter(Boolean)){
      restore.push([node,node.getAttribute('style')]);
      if(node===root){node.style.setProperty('box-shadow','none','important');node.style.setProperty('border','0','important');node.style.setProperty('outline','none','important');}
      node.style.setProperty('border-radius','0','important');
    }
    if(root.matches?.('.achievement-share-track-card')){
      const grid=root.querySelector('.achievement-share-single-track .achievement-share-badges');
      const firstBadge=grid?.querySelector('.achievement-share-badge');
      const cellBox=firstBadge?.getBoundingClientRect();
      if(cellBox?.width){
        exportBadgeDiameter=fitTrackBadgeDiameter(cellBox.width);
        for(const medal of grid.querySelectorAll('.profile-achievement-medallion')){
          restore.push([medal,medal.getAttribute('style')]);
          medal.style.setProperty('width',`${exportBadgeDiameter}px`);
          medal.style.setProperty('height',`${exportBadgeDiameter}px`);
          medal.style.setProperty('flex',`0 0 ${exportBadgeDiameter}px`);
        }
      }
      const rows=root.querySelector('.achievement-share-sport-rows'),head=root.querySelector('.achievement-share-head'),firstMedal=firstBadge?.querySelector('.profile-achievement-medallion'),latest=root.querySelector('.achievement-share-badge.is-latest'),latestMedal=latest?.querySelector('.profile-achievement-medallion'),latestLabel=latest?.querySelector('b');
      if(rows&&head&&firstMedal){
        restore.push([rows,rows.getAttribute('style')]);
        const width=Math.max(1,Math.floor(outputWidth)),scale=()=>width/root.getBoundingClientRect().width;
        for(let pass=0;pass<4;pass++){
          const target=25/scale(),gap=firstMedal.getBoundingClientRect().top-head.getBoundingClientRect().bottom,extra=Math.max(0,target-gap);
          if(extra<.1)break;
          const current=parseFloat(getComputedStyle(rows).paddingTop)||0;rows.style.setProperty('padding-top',`${current+extra}px`);
        }
      }
      if(latestMedal&&latestLabel){
        restore.push([latestLabel,latestLabel.getAttribute('style')]);
        const style=getComputedStyle(latestMedal),ringExtent=style.outlineStyle!=='none'?(parseFloat(style.outlineWidth)||0)+(parseFloat(style.outlineOffset)||0):0;
        for(let pass=0;pass<4;pass++){
          const width=Math.max(1,Math.floor(outputWidth)),target=9/(width/root.getBoundingClientRect().width),gap=latestLabel.getBoundingClientRect().top-latestMedal.getBoundingClientRect().bottom-ringExtent,extra=Math.max(0,target-gap);
          if(extra<.1)break;
          const current=parseFloat(getComputedStyle(latestLabel).marginTop)||0;latestLabel.style.setProperty('margin-top',`${current+extra}px`);
        }
      }
    }
    const edgeToEdge=root.matches?.('.achievement-share-track-card,.achievement-share-all-card')===true;
    const height=Math.max(1,Math.ceil(root.getBoundingClientRect().height*(Math.max(1,Math.floor(outputWidth))/root.getBoundingClientRect().width)));
      const picture=await domPicture(root,{live,outputWidth,outputHeight:height,padding:edgeToEdge?0:64,edgeToEdge});
      if(exportBadgeDiameter&&window.__sharePictureDiagnostic)window.__sharePictureDiagnostic.exportBadgeDiameter=exportBadgeDiameter;
      return picture;
    }
    finally{
      for(const [node,style] of restore){if(style===null)node.removeAttribute('style');else node.setAttribute('style',style);}
    }
  }
  async function challengePicture({kind,start,end,target,unit,sports=[],value='0',finished=false,identity=false,handle='',photo:photoVersion=null,sources=[],manual=false,finish=false,storyFullBleed=false}){
    const pictureOwner=readOwner();await document.fonts.ready;
    const canvas=document.createElement('canvas');canvas.width=1080;canvas.height=1350;const g=canvas.getContext('2d');
    const ring=globalThis.ChallengeRingPalette;if(!ring)throw Error('Challenge ring colors are unavailable.');
    const C={bg:'#171B1F',text:'#F1F3F5',soft:'#B4BCC4',muted:'#929BA4',line:'#2A3137',blue:ring.progress,success:ring.complete};
    const M=72,W=936;g.fillStyle=C.bg;g.fillRect(0,0,1080,1350);
    const singularTarget=Number(String(target).replace(/,/g,''))===1,invitationUnit=kind==='activities'?(singularTarget?'workout':'workouts'):unit==='days'?(singularTarget?'day':'days'):unit;
    const numberWidth=(value,size,weight)=>{g.font=`${weight} ${size}px ${family()}`;const digit=Math.max(...Array.from('0123456789',d=>g.measureText(d).width));return Array.from(String(value)).reduce((sum,char)=>sum+(/[0-9]/.test(char)?digit:g.measureText(char).width),0);};
    const tabularNumber=(value,cx,baseline,size,weight,color,max)=>{let width=numberWidth(value,size,weight);while(width>max&&size>48){size-=2;width=numberWidth(value,size,weight);}g.font=`${weight} ${size}px ${family()}`;g.fillStyle=color;g.textBaseline='alphabetic';let x=cx-width/2;const digit=Math.max(...Array.from('0123456789',d=>g.measureText(d).width));for(const char of String(value)){const cell=/[0-9]/.test(char)?digit:g.measureText(char).width;if(/[0-9]/.test(char)){g.textAlign='center';g.fillText(char,x+cell/2,baseline);}else{g.textAlign='left';g.fillText(char,x,baseline);}x+=cell;}return width;};
    let y=150;
    if(identity){
      const image=photoVersion&&handle?await photo(`/api/people/${encodeURIComponent(handle)}/photo?v=${encodeURIComponent(photoVersion)}`):null;
      if(image){g.save();g.beginPath();g.arc(M+32,72+32,32,0,Math.PI*2);g.clip();g.drawImage(image,M,72,64,64);g.restore();}
      text(g,'@'+handle,M+(image?84:0),116,32,{color:C.soft,max:W-84});y=254;
    }
    const kinds={distance:'distance',active_days:'active days',activities:'activities',food_days:'food days',protein_days:'protein days'};
    const month=new Date(start+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'long'});
    text(g,finish?'Your challenge':'Join my challenge',M,y,30,{color:C.muted});
    const headline=`${month} ${kinds[kind]||'challenge'}`;const titleLines=lines(g,headline,W,76);let headlineSize=76;
    if(titleLines.length>3){headlineSize=60;titleLines.splice(0,titleLines.length,...lines(g,headline,W,60));}
    let headlineY=y+90;for(const line of titleLines){text(g,line,M,headlineY,headlineSize,{weight:700,color:C.text,max:W});headlineY+=headlineSize+8;}
    const dateFmt=new Intl.DateTimeFormat('en-US',{timeZone:'UTC',month:'short',day:'numeric',year:'numeric'}),first=new Date(start+'T12:00:00Z'),last=new Date(end+'T12:00:00Z');
    let dateLabel=dateFmt.formatRange?dateFmt.formatRange(first,last):`${dateFmt.format(first)} - ${dateFmt.format(last)}`;dateLabel=dateLabel.replace(' – ',' - ');
    text(g,dateLabel,M,headlineY+24,34,{weight:500,color:C.soft});const dateBottom=headlineY+24;
    const sportNames={run:'Running',walk:'Walking',hike:'Hiking',ride:'Cycling'},sportColors={run:'#4CC98A',walk:'#A9C24E',hike:'#E9A04E',ride:'#4BC0CF'};
    const selected=(sports||[]).filter(s=>sportNames[s]);const sportRows=[];
    if(!finish&&selected.length){let row=[],rowWidth=0;for(const sport of selected){const label=sportNames[sport],w=g.measureText(label).width+70+(row.length?40:0);g.font=`600 34px ${family()}`;const measured=g.measureText(label).width+70+(row.length?40:0);if(row.length&&rowWidth+measured>W){sportRows.push(row);row=[];rowWidth=0;}row.push({sport,label});rowWidth+=g.measureText(label).width+70+(row.length>1?40:0);}if(row.length)sportRows.push(row);}
    const sportsTop=1150-Math.max(0,sportRows.length-1)*46,ringTop=dateBottom+50,ringBottom=sportsTop-(sportRows.length?56:0),diameter=Math.min(560,ringBottom-ringTop);
    if(diameter<420)throw Error('The challenge picture needs more room. Try without photo and username.');
    const cx=540,cy=ringTop+diameter/2,r=diameter/2-18,stroke=36;
    g.save();g.lineWidth=stroke;g.lineCap='round';
    if(finish){
      g.beginPath();g.strokeStyle=C.line;g.arc(cx,cy,r,0,Math.PI*2);g.stroke();
      const current=Number(String(value).replace(/,/g,''))||0,goal=Number(String(target).replace(/,/g,''))||0,reached=goal>0&&current>=goal,portion=goal>0?Math.min(1,current/goal):0;
      if(portion>0){g.beginPath();g.strokeStyle=reached?C.success:C.blue;g.arc(cx,cy,r,-Math.PI/2,-Math.PI/2+Math.PI*2*portion);g.stroke();}
      const numberSize=96,unitSize=54,numericWidth=numberWidth(value,numberSize,700);g.font=`600 ${unitSize}px ${family()}`;const unitWidth=g.measureText(unit).width,totalWidth=numericWidth+20+unitWidth,left=cx-totalWidth/2;
      tabularNumber(value,left+numericWidth/2,cy-4,numberSize,700,C.text,diameter-100-unitWidth-20);text(g,unit,left+numericWidth+20,cy-4,unitSize,{weight:600,color:C.soft,max:unitWidth+4});
      const outcome=reached?'Goal reached':`of ${target} ${unit} · You took part`;text(g,outcome,cx,cy+52,26,{align:'center',weight:500,color:C.soft,max:diameter-72});
    }else{
      const startDate=new Date(start+'T12:00:00Z'),endDate=new Date(end+'T12:00:00Z'),days=Math.max(3,Math.min(62,Math.round((endDate-startDate)/86400000)+1)),segmentStroke=Math.min(stroke,Math.max(8,2*Math.PI*r/days-8)),gap=(8+segmentStroke)/r,part=(Math.PI*2-days*gap)/days;
      g.lineWidth=segmentStroke;g.strokeStyle=C.blue;for(let i=0;i<days;i++){const a=-Math.PI/2+i*(part+gap);g.beginPath();g.arc(cx,cy,r,a,a+part);g.stroke();}
      const numberText=String(target),unitText=invitationUnit;let numberSize=150,unitSize=64;
      let nw=numberWidth(numberText,numberSize,700);g.font=`600 ${unitSize}px ${family()}`;let uw=g.measureText(unitText).width;
      const goalMax=diameter-116;while(nw+24+uw>goalMax&&numberSize>48){numberSize=Math.max(48,numberSize-4);unitSize=Math.max(28,unitSize-2);nw=numberWidth(numberText,numberSize,700);g.font=`600 ${unitSize}px ${family()}`;uw=g.measureText(unitText).width;}
      if(nw+24+uw>goalMax)throw Error('The challenge goal will not fit inside the ring.');
      const left=cx-(nw+24+uw)/2;tabularNumber(numberText,left+nw/2,cy+20,numberSize,700,C.text,nw+2);text(g,unitText,left+nw+24,cy+16,unitSize,{weight:600,color:C.soft,max:uw+2});
      text(g,`${days} days`,cx,cy+84,34,{align:'center',weight:500,color:C.soft,max:diameter-80});
    }
    g.restore();
    if(sportRows.length){let sy=1150-(sportRows.length-1)*46;for(const row of sportRows){let total=0;for(const item of row){g.font=`600 34px ${family()}`;total+=20+24+g.measureText(item.label).width;}total+=(row.length-1)*40;let x=(1080-total)/2;for(const item of row){g.beginPath();g.fillStyle=sportColors[item.sport];g.arc(x+10,sy-12,10,0,Math.PI*2);g.fill();x+=34;text(g,item.label,x,sy,34,{weight:600,color:C.text,max:W});g.font=`600 34px ${family()}`;x+=g.measureText(item.label).width+40;}sy+=46;}}
    if(finish){const credits=[...(manual?['Includes manual entries']:[]),...(sources.length?['Includes data from '+[...new Set(sources)].slice(0,2).join(', ')]:[])];if(credits.length)text(g,credits.join(' · '),M,1224,22,{weight:500,color:C.muted,max:W});}
    g.strokeStyle=C.line;g.lineWidth=2;g.beginPath();g.moveTo(M,1275);g.lineTo(1008,1275);g.stroke();g.fillStyle=C.blue;g.beginPath();g.arc(M+13,1313,12,0,Math.PI*2);g.fill();text(g,'Kinetta',M+40,1323,28,{weight:600,color:C.soft});text(g,'kinetta.app',1008,1322,24,{weight:500,color:C.muted,max:W,align:'right'});
    if(pictureOwner!==readOwner())throw Error('The account changed.');const pictureBlob=await blob(canvas);return{blob:pictureBlob,width:1080,height:1350,storyFullBleed,storyBackground:C.bg,alt:finish?`Your Kinetta challenge result. ${kinds[kind]||'Challenge'}: ${value} of ${target} ${unit}. ${Number(String(value).replace(/,/g,''))>=Number(String(target).replace(/,/g,''))?'Goal reached':'You took part'}.`:`Kinetta challenge invitation. ${month} ${kinds[kind]||'challenge'}, ${target} ${invitationUnit}, ${dateLabel}${selected.length?'. '+selected.map(s=>sportNames[s]).join(' and ')+' count':''}.`};
  }
  async function simplePicture({kicker,title,date,value,unit,facts=[],sources=[],identity=false,qrLink=null,routePoints=[],routeTrimmed=true}){
    const pictureOwner=readOwner();
    await document.fonts.ready;const canvas=document.createElement('canvas');canvas.width=1080;canvas.height=1350;
    const g=canvas.getContext('2d'),p=palette(),M=72;g.fillStyle=p.bg;g.fillRect(0,0,1080,1350);let y=85;
    if(identity){
      const image=App.me.photo?await photo(`/api/people/${encodeURIComponent(App.me.login)}/photo?v=${App.me.photo}`):null;
      if(image){g.save();g.beginPath();g.arc(M+34,y+20,34,0,Math.PI*2);g.clip();g.drawImage(image,M,y-14,68,68);g.restore();}
      text(g,'@'+App.me.login,M+(image?94:0),y+35,34,{max:image?830:936,color:p.soft});y+=100;
    }
    text(g,kicker,M,y+30,28,{color:p.muted});y+=85;
    for(const line of lines(g,title,936,56)){text(g,line,M,y+45,56);y+=70;}
    if(date){text(g,date,M,y+38,32,{color:p.soft});y+=70;}
    const hasMap=routePoints.length>1&&!qrLink;
    if(!hasMap&&!qrLink){
      // Simple pictures use the available frame instead of leaving a fixed hole above the footer.
      const factLines=facts.flatMap(f=>lines(g,f,936,32)),stackTop=Math.max(y+70,360),stackBottom=1155,valueHeight=235,factHeight=factLines.length*48,spare=Math.max(0,stackBottom-stackTop-valueHeight-factHeight),sections=factLines.length?3:2,gap=spare/sections,valueTop=stackTop+gap;
      text(g,value,M,valueTop+120,148);if(unit)text(g,unit,M,valueTop+178,40,{color:p.soft});let factY=valueTop+valueHeight+gap;
      factLines.forEach(line=>{text(g,line,M,factY+35,32,{color:p.soft});factY+=48;});y=Math.max(stackBottom,factLines.length?factY+gap:factY);
    }else{
      y=hasMap?y+12:Math.max(y+80,520);text(g,value,M,y+120,148);if(unit)text(g,unit,M,y+178,40,{color:p.soft});y+=235;
      for(const fact of facts)for(const line of lines(g,fact,936,32)){text(g,line,M,y+35,32,{color:p.soft});y+=48;}
    }
    const list=[...new Set(sources)],credit=list.length?'Includes data from '+list.slice(0,2).join(', ')+(list.length>2?` + ${list.length-2} other Garmin devices`:''):'';
    if(qrLink){
      await loadQrCode();if(readOwner()!==pictureOwner)throw Error('The account changed.');
      if(y+20>880)throw Error('The invitation picture needs more room. Try without photo and username.');
      const qr=qrcode(0,'M');qr.addData(qrLink);qr.make();const n=qr.getModuleCount(),quiet=4,cell=Math.floor(300/(n+quiet*2)),size=cell*(n+quiet*2),left=Math.floor((1080-size)/2),top=900;
      g.fillStyle='#fff';g.fillRect(left,top,size,size);g.fillStyle='#000';
      for(let row=0;row<n;row++)for(let x=0;x<n;x++)if(qr.isDark(row,x))g.fillRect(left+(x+quiet)*cell,top+(row+quiet)*cell,cell,cell);
      text(g,'Scan to join',540,1235,26,{align:'center',color:p.muted});
    }
    const creditLines=credit?lines(g,credit,936,22):[];const top=1260-creditLines.length*27;
    let mapCredit='';
    if(hasMap){
      const config=await MapTiles.config().catch(()=>null),credit=config?MapTiles.credit(config):'',attribution=credit?lines(g,credit,912,20):[];
      const box={x:M,y:y+22,w:936,h:top-y-48,pad:64,top:0,under:attribution.length*25+12};
      if(box.h<180)throw Error('The picture could not fit clearly. Try again without photo and username.');
      // Only cropped points reach the renderer. Use the configured activity-picture tiles and projection.
      g.save();g.beginPath();g.roundRect(box.x,box.y,box.w,box.h,24);g.clip();
      try{
        g.fillStyle=p.tint;g.fillRect(box.x,box.y,box.w,box.h);
        g.filter='grayscale(.45) brightness(1.03) contrast(.95)';
        const {tiles,P}=await mapPlace(g,routePoints,box);g.filter='none';
        if(tiles){g.fillStyle='rgba(255,255,255,.14)';g.fillRect(box.x,box.y,box.w,box.h);mapCredit=credit;}
        g.lineJoin=g.lineCap='round';
        const path=()=>{g.beginPath();routePoints.forEach((point,i)=>{const [x,y]=P(point);if(i)g.lineTo(x,y);else g.moveTo(x,y);});};
        path();g.strokeStyle='rgba(255,255,255,.95)';g.lineWidth=26;g.stroke();
        path();g.strokeStyle=p.blue;g.lineWidth=13;g.stroke();
      }finally{g.restore();}
      // Attribution stays outside the clipped map, with its own bounded space above device credits.
      if(attribution.length*25>box.h-100)throw Error('The map credit could not fit clearly.');
      if(mapCredit){g.fillStyle=p.bg;g.fillRect(M,box.y+box.h-attribution.length*25-12,936,attribution.length*25+12);attribution.forEach((line,n)=>text(g,line,M+12,box.y+box.h-(attribution.length-1-n)*25-5,20,{color:p.muted,max:912}));}
      y=top-24;
    }
    if(y+20>top)throw Error('The picture could not fit clearly. Try again without photo and username.');
    creditLines.forEach((line,n)=>text(g,line,M,top+n*27,22,{color:p.muted}));
    g.strokeStyle=p.line;g.lineWidth=2;g.beginPath();g.moveTo(M,1275);g.lineTo(1008,1275);g.stroke();drawMark(g,M+24,1311,48,p.blue);text(g,'Kinetta',M+62,1323,30);text(g,'kinetta.app',1008,1321,26,{align:'right',color:p.muted});
    const pictureBlob=await blob(canvas);if(typeof FeatureUsage!=='undefined')void FeatureUsage.event('share_picture',pictureOwner);
    return{blob:pictureBlob,alt:[identity?'@'+App.me.login:'',kicker,title,date,value,unit,...facts,credit,hasMap?(routeTrimmed?'Route with start and end hidden':'Route with start and end visible'):'',mapCredit,qrLink?'Invitation: '+qrLink:''].filter(Boolean).join('. ')};
  }
  // Activity exports with alpha contain only the selected, already-trimmed route or the explicitly shared stats.
  // Fit from the visible points so removing start/end segments also removes them from the export bounds.
  async function routeSilhouette({routePoints=[],pace='',totalTime='',ink='dark'}={}){
    const pictureOwner=readOwner();if(routePoints.length<2)throw Error('There isn’t enough route left to share.');
    await document.fonts.ready;const W=1080,H=810,canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;const g=canvas.getContext('2d');
    const color=palette().brand,mean=routePoints.reduce((sum,p)=>sum+Number(p[0]),0)/routePoints.length,cos=Math.max(.05,Math.cos(mean*Math.PI/180));
    const points=routePoints.map(([lat,lon])=>[Number(lon)*cos,-Number(lat)]);if(points.some(p=>!p.every(Number.isFinite)))throw Error('This route could not be drawn.');
    const bounds=points.reduce((b,p)=>({minX:Math.min(b.minX,p[0]),maxX:Math.max(b.maxX,p[0]),minY:Math.min(b.minY,p[1]),maxY:Math.max(b.maxY,p[1])}),{minX:Infinity,maxX:-Infinity,minY:Infinity,maxY:-Infinity}),{minX,maxX,minY,maxY}=bounds,spanX=maxX-minX,spanY=maxY-minY;
    if(spanX<1e-9&&spanY<1e-9)throw Error('There isn’t enough route left to share.');
    const box={x:64,y:64,w:552,h:682},scale=Math.min(box.w/Math.max(spanX,1e-9),box.h/Math.max(spanY,1e-9)),cx=(minX+maxX)/2,cy=(minY+maxY)/2;
    const project=([x,y])=>[box.x+box.w/2+(x-cx)*scale,box.y+box.h/2+(y-cy)*scale];
    const outlinedText=(value,x,y,size,weight,max)=>{g.font=`${weight} ${size}px ${family()}`;g.textAlign='left';g.textBaseline='alphabetic';g.lineJoin='round';g.lineWidth=9;g.strokeStyle='rgba(255,255,255,.98)';while(g.measureText(String(value)).width>max&&size>18){size-=2;g.font=`${weight} ${size}px ${family()}`;}g.strokeText(String(value),x,y);g.fillStyle=color;g.fillText(String(value),x,y);};
    g.save();g.beginPath();points.forEach((point,index)=>{const [x,y]=project(point);index?g.lineTo(x,y):g.moveTo(x,y);});g.strokeStyle='rgba(255,255,255,.98)';g.lineWidth=30;g.lineCap='round';g.lineJoin='round';g.stroke();g.strokeStyle=color;g.lineWidth=14;g.stroke();g.restore();
    const metrics=[...(pace?[['Pace',pace]]:[]),...(totalTime?[['Total time',totalTime]]:[])],metricX=656,metricWidth=360;
    metrics.forEach(([label,value],index)=>{const y=270+index*190;outlinedText(value,metricX,y,72,700,metricWidth);outlinedText(label,metricX,y+56,48,500,metricWidth);});
    drawMark(g,874,752,42,color);outlinedText('Kinetta',921,765,42,700,170);
    if(pictureOwner!==readOwner())throw Error('The account changed.');const pictureBlob=await blob(canvas);return{blob:pictureBlob,alt:['Route',pace?'Pace '+pace:'',totalTime?'Total time '+totalTime:'','Kinetta'].filter(Boolean).join('. '),width:W,height:H,transparent:true};
  }
  async function statsPicture({distance='',pace='',totalTime='',ink='dark'}={}){
    const pictureOwner=readOwner();await document.fonts.ready;const W=1080,H=700,canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;const g=canvas.getContext('2d'),color=ink==='light'?'#FFFFFF':'#151719';
    const metrics=[...(pace?[['Pace',pace]]:[]),...(totalTime?[['Total time',totalTime]]:[]),...(distance?[['Distance',distance]]:[])];
    if(!metrics.length)throw Error('There are no shared stats to show.');
    const outlinedText=(value,x,y,size,weight,max)=>{g.font=`${weight} ${size}px ${family()}`;g.textAlign='left';g.textBaseline='alphabetic';g.lineJoin='round';g.lineWidth=10;g.strokeStyle='rgba(255,255,255,.98)';while(g.measureText(String(value)).width>max&&size>18){size-=2;g.font=`${weight} ${size}px ${family()}`;}g.strokeText(String(value),x,y);g.fillStyle=palette().brand;g.fillText(String(value),x,y);};
    metrics.forEach(([label,value],i)=>{const y=150+i*170;outlinedText(value,72,y,108,700,520);outlinedText(label,640,y,48,500,360);});
    drawMark(g,874,650,42,palette().brand);outlinedText('Kinetta',921,663,42,700,170);
    if(pictureOwner!==readOwner())throw Error('The account changed.');const pictureBlob=await blob(canvas);return{blob:pictureBlob,alt:[...metrics.map(([label,value])=>`${label} ${value}`),'Kinetta'].join('. '),width:W,height:H,transparent:true};
  }
  const dataUrl=blob=>new Promise((yes,no)=>{const reader=new FileReader();reader.onload=()=>yes(reader.result);reader.onerror=()=>no(Error('Couldn’t read this picture'));reader.readAsDataURL(blob);});
  async function storyPicture(picture,{transparent=false,fullBleed=false,background=palette().bg}={}){
    const image=await imageFromBlob(picture),W=1080,H=1920;
    if(image.naturalWidth===W&&image.naturalHeight===H)return{blob:picture,width:W,height:H,transparent:false,alt:'Full-bleed Instagram Story map picture.'};
    if(fullBleed){
      const scale=Math.min(1,W/image.naturalWidth,H/image.naturalHeight),width=image.naturalWidth*scale,height=image.naturalHeight*scale,canvas=document.createElement('canvas');
      canvas.width=W;canvas.height=H;const context=canvas.getContext('2d');context.fillStyle=background;context.fillRect(0,0,W,H);context.drawImage(image,(W-width)/2,(H-height)/2,width,height);
      return{blob:await blob(canvas),width:W,height:H,transparent:false,alt:'Full-bleed Kinetta invitation Story picture.'};
    }
    const side=64,safe=250,scale=Math.min((W-side*2)/image.naturalWidth,(H-safe*2)/image.naturalHeight),width=image.naturalWidth*scale,height=image.naturalHeight*scale,canvas=document.createElement('canvas');
    canvas.width=W;canvas.height=H;const context=canvas.getContext('2d');context.clearRect(0,0,W,H);context.drawImage(image,(W-width)/2,(H-height)/2,width,height);
    return{blob:await blob(canvas),width:W,height:H,transparent,alt:'Instagram Story picture with artwork centered inside the story safe area.'};
  }
  async function friendInvitationPicture(){
    const pictureOwner=readOwner();await document.fonts.ready;const W=1080,H=1920,canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;const g=canvas.getContext('2d'),style=getComputedStyle(document.documentElement),color=(name,fallback)=>style.getPropertyValue(name).trim()||fallback,C={bg:color('--color-surface','#FFFFFF'),text:color('--color-text','#15191D'),soft:color('--color-text-secondary','#4A535C'),muted:color('--color-text-muted','#646D77'),line:color('--color-divider','#E3E7EB'),blue:color('--color-action','#2563EB'),cyan:color('--color-ride','#4BC0CF')};
    g.fillStyle=C.bg;g.fillRect(0,0,W,H);const glow=g.createRadialGradient(540,1010,80,540,1010,760);glow.addColorStop(0,'rgba(47,100,216,.15)');glow.addColorStop(1,'rgba(47,100,216,0)');g.fillStyle=glow;g.fillRect(0,0,W,H);
    g.fillStyle=C.blue;g.beginPath();g.arc(84,292,12,0,Math.PI*2);g.fill();text(g,'KINETTA · FRIENDS',112,303,26,{weight:600,color:C.soft,max:840});
    text(g,'Find your people',540,492,78,{weight:700,color:C.text,max:936,align:'center'});text(g,'Workouts and food,',540,565,36,{weight:500,color:C.soft,max:900,align:'center'});text(g,'in one place.',540,612,36,{weight:500,color:C.soft,max:900,align:'center'});
    const route=g=>{g.beginPath();g.moveTo(248,1020);g.bezierCurveTo(248,820,388,744,500,836);g.bezierCurveTo(612,928,482,1130,614,1217);g.bezierCurveTo(752,1308,832,1147,816,1008);g.bezierCurveTo(800,864,663,777,561,870);g.bezierCurveTo(462,960,526,1108,696,1067);};
    g.save();g.lineCap='round';g.lineJoin='round';route(g);g.strokeStyle='rgba(75,192,207,.2)';g.lineWidth=78;g.stroke();route(g);g.strokeStyle=C.cyan;g.lineWidth=10;g.stroke();route(g);g.setLineDash([5,20]);g.lineWidth=4;g.strokeStyle=C.text;g.globalAlpha=.7;g.stroke();g.setLineDash([]);g.globalAlpha=1;
    for(const [x,y,r,color] of [[248,1020,23,'#4CC98A'],[696,1067,23,C.blue],[816,1008,15,C.text]]){g.fillStyle=color;g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.fill();}g.restore();
    text(g,'Let’s connect',540,1378,46,{weight:650,color:C.text,max:900,align:'center'});g.strokeStyle=C.line;g.lineWidth=2;g.beginPath();g.moveTo(72,1588);g.lineTo(1008,1588);g.stroke();g.fillStyle=C.blue;g.beginPath();g.arc(84,1648,12,0,Math.PI*2);g.fill();text(g,'Kinetta',112,1658,28,{weight:600,color:C.soft});text(g,'kinetta.app',1008,1658,24,{weight:500,color:C.muted,max:936,align:'right'});
    if(pictureOwner!==readOwner())throw Error('The account changed.');return{blob:await blob(canvas),width:W,height:H,alt:'Kinetta friend invitation. Find your people. Workouts and food, in one place.'};
  }
  async function deliverInstagram(picture,filename,live){
    const file=new File([picture],filename,{type:'image/png'});if(!live())return false;
    if(Native.activityShareSupported){const data=await dataUrl(picture);if(!live())return false;const result=await Native.shareActivityPicture(data,'instagram');return result?.handedOff===true||result?.cancelled===false;}
    if(Native.on)throw Error('This version of the Kinetta app cannot share to Instagram Stories. Update the app to continue.');
    if(navigator.canShare?.({files:[file]})){await navigator.share({files:[file]});return live();}
    throw Error('Instagram Stories sharing is available in the iPhone app.');
  }
  const imageFromBlob=(picture,timeout=4000)=>new Promise((yes,no)=>{const url=URL.createObjectURL(picture),image=new Image(),timer=setTimeout(()=>{URL.revokeObjectURL(url);no(Object.assign(Error('The card picture renderer timed out.'),{name:'TimeoutError'}));},timeout);image.onload=()=>{clearTimeout(timer);URL.revokeObjectURL(url);yes(image);};image.onerror=()=>{clearTimeout(timer);URL.revokeObjectURL(url);no(Object.assign(Error('The card picture SVG could not load.'),{name:'ImageError'}));};image.src=url;});
  const imageFromDataUrl=(source,timeout=4000)=>new Promise((yes,no)=>{const image=new Image();let settled=false;const finish=(error)=>{if(settled)return;settled=true;clearTimeout(timer);image.onload=image.onerror=null;if(error)no(error);else yes(image);},timer=setTimeout(()=>{image.src='';finish(Object.assign(Error('The card picture renderer timed out.'),{name:'TimeoutError'}));},timeout);image.onload=()=>finish();image.onerror=()=>finish(Object.assign(Error('The card picture SVG could not load.'),{name:'ImageError'}));image.src=source;});
  const safeImage=(source,cache=new Map())=>{if(!source)return Promise.resolve(null);if(cache.has(source))return cache.get(source);const promise=(async()=>{let timer;const controller=new AbortController();try{if(source.startsWith('data:')){const image=await imageFromDataUrl(source);return image?{image,data:source}:null;}const url=new URL(source,location.href);if(url.origin!==location.origin)return null;const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('Profile image load timed out.'));},2500);});const response=await Promise.race([fetch(url,{credentials:'same-origin',cache:'force-cache',signal:controller.signal}),timeout]);if(!response.ok)return null;const picture=await response.blob(),image=await imageFromBlob(picture,1500);return image?{image,data:await dataUrl(picture)}:null;}catch(_){return null;}finally{clearTimeout(timer);}})();cache.set(source,promise);return promise;};
  const splitCssList=value=>{const parts=[];let start=0,depth=0;for(let i=0;i<value.length;i++){if(value[i]==='(')depth++;else if(value[i]===')')depth--;else if(value[i]===','&&!depth){parts.push(value.slice(start,i).trim());start=i+1;}}parts.push(value.slice(start).trim());return parts;};
  function shadowColor(value){
    let match=value.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\/\s*([\d.]+)\s*\)/i);
    if(match)return{color:`rgb(${Math.round(Number(match[1])*255)} ${Math.round(Number(match[2])*255)} ${Math.round(Number(match[3])*255)})`,opacity:Number(match[4])};
    match=value.match(/rgba?\(([^)]*)\)/i);if(match){const parts=match[1].replace(/\//g,' ').split(/[\s,]+/).filter(Boolean);if(parts.length>=3){const channels=parts.slice(0,3).map(part=>part.endsWith('%')?Math.round(parseFloat(part)*2.55):Number(part));return{color:`rgb(${channels.join(' ')})`,opacity:parts[3]?(parts[3].endsWith('%')?parseFloat(parts[3])/100:Number(parts[3])):1};}}
    match=value.match(/#([\da-f]{3,8})\b/i);if(match){let hex=match[1];if(hex.length===3||hex.length===4)hex=[...hex].map(char=>char+char).join('');if(hex.length===6||hex.length===8)return{color:`rgb(${parseInt(hex.slice(0,2),16)} ${parseInt(hex.slice(2,4),16)} ${parseInt(hex.slice(4,6),16)})`,opacity:hex.length===8?parseInt(hex.slice(6,8),16)/255:1};}
    return null;
  }
  function medalShadowFilter(boxShadow,width,height,id){
    const layers=splitCssList(boxShadow).filter(layer=>layer!=='none'&&!layer.includes('inset'));
    const primitives=[];let number=0;
    for(const layer of layers){
      const lengths=[...layer.matchAll(/(-?(?:\d+\.?\d*|\.\d+))px/g)].map(match=>Number(match[1]));
      const colorText=layer.match(/color\(srgb[^)]*\)|rgba?\([^)]*\)|#[\da-f]{3,8}\b/i)?.[0],color=colorText&&shadowColor(colorText);
      if(lengths.length<2||!color)continue;
      const [dx,dy,blur=0,spread=0]=lengths,input=`shadowSource${number}`,blurred=`shadowBlur${number}`,flood=`shadowColor${number}`,shadow=`shadowLayer${number}`,offset=`shadowOffset${number}`;
      if(spread){const operator=spread>0?'dilate':'erode';primitives.push(`<feMorphology in="SourceAlpha" operator="${operator}" radius="${Math.abs(spread)/Math.max(1,Math.min(width,height))}" result="${input}"/>`);}else primitives.push(`<feComposite in="SourceAlpha" in2="SourceAlpha" operator="over" result="${input}"/>`);
      primitives.push(`<feGaussianBlur in="${input}" stdDeviation="${Math.max(0,blur/2/Math.max(1,width))} ${Math.max(0,blur/2/Math.max(1,height))}" result="${blurred}"/><feFlood flood-color="${color.color}" flood-opacity="${Math.max(0,Math.min(1,color.opacity))}" result="${flood}"/><feComposite in="${flood}" in2="${blurred}" operator="in" result="${shadow}"/><feOffset in="${shadow}" dx="${dx/Math.max(1,width)}" dy="${dy/Math.max(1,height)}" result="${offset}"/>`);
      number++;
    }
    if(!number)return null;
    const nodes=Array.from({length:number},(_,index)=>`<feMergeNode in="shadowOffset${index}"/>`).reverse().join('');
    return`<filter id="${id}" x="-0.35" y="-0.35" width="1.7" height="1.7" filterUnits="objectBoundingBox" primitiveUnits="objectBoundingBox" color-interpolation-filters="sRGB">${primitives.join('')}<feMerge>${nodes}<feMergeNode in="SourceGraphic"/></feMerge></filter>`;
  }
  function paintBackground(context,value,box){
    const match=value.match(/^linear-gradient\((.*)\)$/);if(!match){context.fillStyle=value;context.fillRect(box.x,box.y,box.w,box.h);return;}
    const parts=splitCssList(match[1]);let angle=180,first=parts[0];if(/^(?:to\s|[-+\d.]+deg$)/i.test(first)){if(/deg$/i.test(first))angle=parseFloat(first);else angle=({right:90,left:270,bottom:180,top:0})[first.replace(/^to\s+/i,'')]||180;parts.shift();}
    const radians=(angle-90)*Math.PI/180,half=Math.abs(box.w*Math.cos(radians))/2+Math.abs(box.h*Math.sin(radians))/2,cx=box.x+box.w/2,cy=box.y+box.h/2,gradient=context.createLinearGradient(cx-Math.cos(radians)*half,cy-Math.sin(radians)*half,cx+Math.cos(radians)*half,cy+Math.sin(radians)*half);
    const stops=parts.map(part=>{const stop=part.match(/^(.*?)(?:\s+([\d.]+)%)?$/);return{color:stop[1].trim(),at:stop[2]===undefined?null:Number(stop[2])/100};});
    let previous=0;for(let i=0;i<stops.length;i++){const stop=stops[i];if(stop.at===null)stop.at=i===stops.length-1?1:i/(stops.length-1);stop.at=Math.max(previous,Math.min(1,stop.at));previous=stop.at;gradient.addColorStop(stop.at,stop.color);}context.fillStyle=gradient;context.fillRect(box.x,box.y,box.w,box.h);
  }
  async function canvasDomPicture(root,bounds,W,H,pad,scale,x,y,background,live,pictureOwner,mode='canvasFallback'){
    const canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;const context=canvas.getContext('2d');context.fillStyle=background;context.fillRect(0,0,W,H);const rootStyle=getComputedStyle(root),rootRadiusValue=rootStyle.borderRadius||rootStyle.borderTopLeftRadius||'0',rootRadius=rootRadiusValue.endsWith('%')?Math.min(bounds.width,bounds.height)*parseFloat(rootRadiusValue)/100:Math.min(parseFloat(rootRadiusValue)||0,Math.min(bounds.width,bounds.height)/2);for(const layer of splitCssList(rootStyle.boxShadow||'none')){if(layer==='none'||layer.includes('inset'))continue;const lengths=[...layer.matchAll(/(-?[\d.]+)px/g)].map(match=>Number(match[1]));if(lengths.length<2)continue;const color=layer.match(/rgba?\([^)]*\)|#[\da-f]{3,8}/i)?.[0];if(!color)continue;context.save();context.translate(x,y);context.scale(scale,scale);context.shadowColor=color;context.shadowOffsetX=lengths[0];context.shadowOffsetY=lengths[1];context.shadowBlur=lengths[2]||0;context.fillStyle=rootStyle.backgroundColor||background;context.beginPath();context.roundRect(0,0,bounds.width,bounds.height,rootRadius);context.fill();context.restore();}context.save();context.translate(x,y);context.scale(scale,scale);context.beginPath();context.roundRect(0,0,bounds.width,bounds.height,rootRadius);context.clip();
    const nodes=[root,...root.querySelectorAll('*')],relative=node=>{const box=node.getBoundingClientRect();return{x:box.left-bounds.left,y:box.top-bounds.top,w:box.width,h:box.height};},radius=(style,box)=>{const value=style.borderRadius||style.borderTopLeftRadius||'0';if(value.endsWith('%'))return Math.min(box.w,box.h)*parseFloat(value)/100;const n=parseFloat(value);return Number.isFinite(n)?Math.min(n,Math.min(box.w,box.h)/2):0;},clip=(box,r)=>{if(!r)return;context.beginPath();context.roundRect(box.x,box.y,box.w,box.h,r);context.clip();};
    const images=new Map();await Promise.all(nodes.filter(node=>node.tagName==='IMG').map(node=>{const source=node.currentSrc||node.getAttribute('src');if(source&&!images.has(source))images.set(source,safeImage(source,images));return source?images.get(source):null;}));for(const node of nodes){const box=relative(node),style=getComputedStyle(node);if(!box.w||!box.h||node.hidden||style.display==='none'||style.visibility==='hidden'||Number(style.opacity)===0)continue;context.save();context.globalAlpha=Number(style.opacity)||1;clip(box,radius(style,box));const imageSource=style.getPropertyValue('background-image'),bg=style.backgroundColor;if(imageSource&&imageSource!=='none'&&!imageSource.includes('url('))paintBackground(context,imageSource,box);else if(bg&&bg!=='transparent'&&!bg.endsWith(', 0)')){context.fillStyle=bg;context.fillRect(box.x,box.y,box.w,box.h);}if(node.tagName==='IMG'){const source=node.currentSrc||node.getAttribute('src'),loaded=source?await images.get(source):null;if(loaded){const image=loaded.image,fit=style.objectFit||'fill',natural=image.naturalWidth&&image.naturalHeight?{w:image.naturalWidth,h:image.naturalHeight}:box,ratio=fit==='cover'?Math.max(box.w/natural.w,box.h/natural.h):fit==='contain'?Math.min(box.w/natural.w,box.h/natural.h):1,w=fit==='fill'?box.w:natural.w*ratio,h=fit==='fill'?box.h:natural.h*ratio,cx=style.objectPosition.includes('right')?1:style.objectPosition.includes('center')?.5:0,cy=style.objectPosition.includes('bottom')?1:style.objectPosition.includes('center')?.5:0;context.drawImage(image,box.x+(box.w-w)*cx,box.y+(box.h-h)*cy,w,h);}}const widths=['borderTopWidth','borderRightWidth','borderBottomWidth','borderLeftWidth'].map(key=>parseFloat(style[key])||0),colors=['borderTopColor','borderRightColor','borderBottomColor','borderLeftColor'].map(key=>style[key]);if(widths.every(width=>width>0&&width===widths[0])){context.strokeStyle=colors[0]||style.borderColor;context.lineWidth=widths[0];context.beginPath();context.roundRect(box.x+context.lineWidth/2,box.y+context.lineWidth/2,Math.max(0,box.w-context.lineWidth),Math.max(0,box.h-context.lineWidth),Math.max(0,radius(style,box)-context.lineWidth/2));context.stroke();}else{const paths=[[box.x,box.y,box.x+box.w,box.y],[box.x+box.w,box.y,box.x+box.w,box.y+box.h],[box.x+box.w,box.y+box.h,box.x,box.y+box.h],[box.x,box.y+box.h,box.x,box.y]];for(let side=0;side<4;side++){if(!widths[side])continue;context.strokeStyle=colors[side]||style.borderColor;context.lineWidth=widths[side];context.beginPath();context.moveTo(paths[side][0],paths[side][1]);context.lineTo(paths[side][2],paths[side][3]);context.stroke();}}context.restore();}
    for(const node of nodes){if(node.tagName!=='svg')continue;const box=relative(node);if(!box.w||!box.h)continue;try{const copy=node.cloneNode(true);copy.setAttribute('color',getComputedStyle(node).color);const image=await imageFromBlob(new Blob([new XMLSerializer().serializeToString(copy)],{type:'image/svg+xml'}),1500);context.drawImage(image,box.x,box.y,box.w,box.h);}catch(_){}}
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let textNode;while((textNode=walker.nextNode())){const source=textNode.textContent;if(!source.trim())continue;const parent=textNode.parentElement,style=getComputedStyle(parent),box=parent.getBoundingClientRect();if(parent.closest('.vh,[hidden]')||style.display==='none'||style.visibility==='hidden'||Number(style.opacity)===0||!box.width||!box.height)continue;context.save();context.globalAlpha=Number(style.opacity)||1;context.font=style.font||`${style.fontWeight||'400'} ${style.fontSize||'16px'} ${style.fontFamily||'system-ui'}`;if('letterSpacing'in context)context.letterSpacing=style.letterSpacing;context.fillStyle=style.color||'#15191d';context.textBaseline='top';const shadow=style.textShadow;if(shadow&&shadow!=='none'){const color=shadow.match(/rgba?\([^)]*\)|#[0-9a-f]{3,8}/i)?.[0];if(color){context.shadowColor=color;context.shadowBlur=parseFloat(shadow.match(/([\d.]+)px\s+([\d.]+)px\s+([\d.]+)px/)?.[3])||0;context.shadowOffsetX=parseFloat(shadow.match(/([\d.]+)px/)?.[1])||0;context.shadowOffsetY=parseFloat(shadow.match(/px\s+([\d.]+)px/)?.[1])||0;}}
      const value=style.textTransform==='uppercase'?source.toLocaleUpperCase():style.textTransform==='lowercase'?source.toLocaleLowerCase():source,range=document.createRange(),words=/\S+/g;let word;while((word=words.exec(value))){range.setStart(textNode,word.index);range.setEnd(textNode,word.index+word[0].length);const rect=range.getBoundingClientRect();if(rect.width&&rect.height)context.fillText(word[0],rect.left-bounds.left,rect.top-bounds.top);}context.restore();}
    context.restore();if(rootStyle.outlineStyle!=='none'&&parseFloat(rootStyle.outlineWidth)>0){context.save();context.translate(x,y);context.scale(scale,scale);context.strokeStyle=rootStyle.outlineColor;context.lineWidth=parseFloat(rootStyle.outlineWidth);context.beginPath();context.roundRect(-parseFloat(rootStyle.outlineOffset||0)-context.lineWidth/2,-parseFloat(rootStyle.outlineOffset||0)-context.lineWidth/2,bounds.width+2*(parseFloat(rootStyle.outlineOffset||0)+context.lineWidth/2),bounds.height+2*(parseFloat(rootStyle.outlineOffset||0)+context.lineWidth/2),rootRadius+parseFloat(rootStyle.outlineOffset||0));context.stroke();context.restore();}if(pictureOwner!==readOwner()||!live())throw Error('The account changed.');const pictureBlob=await blob(canvas),prior=window.__sharePictureDiagnostic||{};window.__sharePictureDiagnostic={...prior,mode,handledErrorName:prior.errorName||null,handledErrorMessage:prior.errorMessage||null,errorName:null,errorMessage:null,outputBytes:pictureBlob.size,exportedBlob:true};if(typeof FeatureUsage!=='undefined')void FeatureUsage.event('share_picture',pictureOwner);return{blob:pictureBlob,alt:root.getAttribute('aria-label')||'Your Kinetta profile card.'};
  }
  const structureSignature=nodes=>nodes.map(node=>`${node.tagName.toLowerCase()}.${[...node.classList].join('.')}`).join('|');
  async function domPicture(root,{live=()=>true,prepareClone=()=>{},outputWidth=1080,outputHeight=1350,padding=48,edgeToEdge=false}={}){
    const pictureOwner=readOwner();if(!root?.isConnected||!live())throw Error('The account changed.');
    let fontTimer;await Promise.race([Promise.resolve(document.fonts?.ready).catch(()=>undefined),new Promise(resolve=>{fontTimer=setTimeout(resolve,1000);})]);clearTimeout(fontTimer);if(!root.isConnected||pictureOwner!==readOwner()||!live())throw Error('The account changed.');
    const bounds=root.getBoundingClientRect(),sourceNodes=[root,...root.querySelectorAll('*')],clone=root.cloneNode(true);prepareClone(clone);const cloneNodes=[clone,...clone.querySelectorAll('*')];
    if(!bounds.width||!bounds.height)throw Error('The card picture could not fit clearly.');
    const W=Math.max(1,Math.floor(outputWidth)),pad=Math.max(0,Number.isFinite(Number(padding))?Number(padding):48),scale=edgeToEdge?W/bounds.width:Math.min((W-pad*2)/bounds.width,(Math.max(1,Math.floor(outputHeight))-pad*2)/bounds.height),H=edgeToEdge?Math.max(1,Math.ceil(bounds.height*scale)):Math.max(1,Math.floor(outputHeight)),x=edgeToEdge?0:(W-bounds.width*scale)/2,y=edgeToEdge?0:(H-bounds.height*scale)/2;
    if(root.matches?.('.achievement-share-track-card')){
      const circles=[...root.querySelectorAll('.achievement-share-badge .profile-achievement-medallion')].map(node=>{const rect=node.getBoundingClientRect();return{left:x+(rect.left-bounds.left)*scale,right:x+(rect.right-bounds.left)*scale,top:y+(rect.top-bounds.top)*scale,bottom:y+(rect.bottom-bounds.top)*scale};});
      const header=root.querySelector('.achievement-share-head')?.getBoundingClientRect(),first=circles[0],latest=root.querySelector('.achievement-share-badge.is-latest'),medal=latest?.querySelector('.profile-achievement-medallion')?.getBoundingClientRect(),label=latest?.querySelector('b')?.getBoundingClientRect(),style=latest?.querySelector('.profile-achievement-medallion')&&getComputedStyle(latest.querySelector('.profile-achievement-medallion')),ringExtent=style?.outlineStyle!=='none'?(parseFloat(style?.outlineWidth)||0)+(parseFloat(style?.outlineOffset)||0):0,headerGap=header&&first?first.top-(y+(header.bottom-bounds.top)*scale):0,ringLabelGap=medal&&label?(label.top-medal.bottom-ringExtent)*scale:0;
      if(!badgeExportGeometryClear({circles,headerGap,ringLabelGap}))throw Error('The badge circles need more room in this picture.');
    }
    const styleNames=['display','position','top','right','bottom','left','inset','z-index','box-sizing','width','height','min-width','min-height','max-width','max-height','margin','margin-top','margin-right','margin-bottom','margin-left','margin-inline','margin-inline-start','margin-inline-end','padding','padding-top','padding-right','padding-bottom','padding-left','color','background','background-color','background-image','background-position','background-size','background-repeat','background-origin','background-clip','border','border-top','border-right','border-bottom','border-left','border-radius','outline','outline-color','outline-style','outline-width','outline-offset','font','font-family','font-size','font-weight','font-style','line-height','letter-spacing','text-align','text-transform','text-decoration','text-decoration-color','text-decoration-style','text-decoration-thickness','text-shadow','white-space','word-break','overflow-wrap','text-overflow','text-indent','opacity','visibility','align-items','align-content','align-self','justify-content','justify-items','flex','flex-basis','flex-direction','flex-wrap','order','gap','column-gap','row-gap','grid-template-columns','grid-template-rows','grid-column','grid-row','overflow','overflow-x','overflow-y','object-fit','object-position','clip','clip-path','vertical-align','transform','transform-origin','filter','box-shadow'];
    const rules=[],shadowFilters=[],pillShadowFilters=[];for(let i=0;i<sourceNodes.length;i++){
      const source=sourceNodes[i],target=cloneNodes[i],style=getComputedStyle(source);if(!target)continue;const id=String(i),nodeBounds=source.getBoundingClientRect(),medalFilter=source.classList?.contains('profile-achievement-medallion')?medalShadowFilter(style.boxShadow,nodeBounds.width,nodeBounds.height,`share-medal-shadow-${i}`):null,pillFilter=source.matches?.('.profile-achievement-level,.profile-achievement-multiple')?medalShadowFilter(style.boxShadow,nodeBounds.width,nodeBounds.height,`share-pill-shadow-${i}`):null,css=styleNames.map(name=>{let value=i===0&&name.startsWith('margin')?'0px':style.getPropertyValue(name);if(value.includes('url('))value='none';if((medalFilter||pillFilter)&&name==='box-shadow')value='none';return `${name}:${value};`;}).join('');
      if(medalFilter){
        shadowFilters.push(medalFilter);
        // Keep the shadow geometry inside this medal's paint layer, above card backgrounds
        // and behind its own glyph and Lv pill. The filter sees only the local circle alpha.
        const shadowSvg=target.ownerDocument.createElementNS('http://www.w3.org/2000/svg','svg');
        shadowSvg.setAttribute('data-share-medal-shadow',id);shadowSvg.setAttribute('viewBox','0 0 100 100');shadowSvg.setAttribute('preserveAspectRatio','none');shadowSvg.setAttribute('aria-hidden','true');
        const circle=target.ownerDocument.createElementNS('http://www.w3.org/2000/svg','circle');circle.setAttribute('cx','50');circle.setAttribute('cy','50');circle.setAttribute('r','50');circle.setAttribute('fill',style.backgroundColor);circle.setAttribute('filter',`url(#share-medal-shadow-${i})`);shadowSvg.append(circle);target.insertBefore(shadowSvg,target.firstChild);
        rules.push(`[data-share-medal-shadow="${id}"]{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;z-index:-1;}[data-share-dom-id="${id}"]{isolation:isolate;}`);
      }
      if(pillFilter){
        pillShadowFilters.push(pillFilter);
        const radiusPx=Math.min(parseFloat(style.borderTopLeftRadius)||Math.min(nodeBounds.width,nodeBounds.height)/2,nodeBounds.width/2,nodeBounds.height/2),rx=Math.max(0,Math.min(50,radiusPx/Math.max(1,nodeBounds.width)*100)),ry=Math.max(0,Math.min(50,radiusPx/Math.max(1,nodeBounds.height)*100)),shadowSvg=target.ownerDocument.createElementNS('http://www.w3.org/2000/svg','svg');
        shadowSvg.setAttribute('data-share-pill-shadow',id);shadowSvg.setAttribute('viewBox','0 0 100 100');shadowSvg.setAttribute('preserveAspectRatio','none');shadowSvg.setAttribute('aria-hidden','true');
        const pill=target.ownerDocument.createElementNS('http://www.w3.org/2000/svg','rect');pill.setAttribute('x','0');pill.setAttribute('y','0');pill.setAttribute('width','100');pill.setAttribute('height','100');pill.setAttribute('rx',String(rx));pill.setAttribute('ry',String(ry));pill.setAttribute('fill',style.backgroundColor);pill.setAttribute('filter',`url(#share-pill-shadow-${i})`);shadowSvg.append(pill);target.insertBefore(shadowSvg,target.firstChild);
        rules.push(`[data-share-pill-shadow="${id}"]{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;z-index:-1;}[data-share-dom-id="${id}"]{isolation:isolate;}`);
      }
      target.removeAttribute('style');target.setAttribute('data-share-dom-id',id);rules.push(`[data-share-dom-id="${id}"]{${css}}`);
      if(source instanceof HTMLInputElement||source instanceof HTMLTextAreaElement)target.value=source.value;
    }
    const baselineSource=root.querySelector('.me-card-bars'),baselineClone=clone.querySelector('.me-card-bars');
    if(baselineSource&&baselineClone){const style=getComputedStyle(baselineSource,'::after');if(style.content!=='none'&&style.display!=='none'&&style.visibility!=='hidden'){const line=clone.ownerDocument.createElement('span');line.setAttribute('data-share-pseudo','chart-baseline');line.setAttribute('aria-hidden','true');baselineClone.append(line);const css=styleNames.map(name=>{let value=style.getPropertyValue(name);if(value.includes('url('))value='none';return`${name}:${value};`;}).join('');rules.push('[data-share-pseudo="chart-baseline"]{'+css+'}');}}
    const imageDependencies=new Map();await Promise.all([...clone.querySelectorAll('img')].map(async image=>{const source=image.currentSrc||image.getAttribute('src');image.setAttribute('crossorigin','anonymous');if(!source||source.startsWith('data:'))return;const dependency=await safeImage(source,imageDependencies);if(dependency)image.setAttribute('src',dependency.data);else image.removeAttribute('src');}));
    if(pictureOwner!==readOwner()||!live())throw Error('The account changed.');
    const markup=new XMLSerializer().serializeToString(clone),background=getComputedStyle(root).backgroundColor||'#fff',wrapper=`.share-dom-picture-root{width:${bounds.width}px;height:${bounds.height}px;transform:scale(${scale});transform-origin:top left;overflow:hidden;}`;
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${shadowFilters.join('')}${pillShadowFilters.join('')}</defs><style>${wrapper}${rules.join('')}</style><rect width="${W}" height="${H}" fill="${background}"/><foreignObject x="${x}" y="${y}" width="${bounds.width*scale}" height="${bounds.height*scale}"><div xmlns="http://www.w3.org/1999/xhtml" class="share-dom-picture-root">${markup}</div></foreignObject></svg>`;
    const blobBytes=new Blob([svg],{type:'image/svg+xml'}).size;window.__sharePictureDiagnostic={mode:'foreignObjectDataUrl',svgBytes:svg.length,blobBytes,sourceNodeCount:sourceNodes.length,cloneNodeCount:cloneNodes.length,sourceStructure:structureSignature(sourceNodes),cloneStructure:structureSignature(cloneNodes),sourceWidth:bounds.width,sourceHeight:bounds.height,outputWidth:W,outputHeight:H,scale,x,y,medalShadowFilterCount:shadowFilters.length,medalShadowLayerCount:clone.querySelectorAll('[data-share-medal-shadow]').length,pillShadowLayerCount:clone.querySelectorAll('[data-share-pill-shadow]').length,chartBaselineSerialized:!!clone.querySelector('[data-share-pseudo="chart-baseline"]')};
    // WKWebView can decode this SVG without painting its foreignObject; use the measured canvas renderer there.
    if(Native.on)return canvasDomPicture(root,bounds,W,H,pad,scale,x,y,background,live,pictureOwner,'nativeCanvas');
    // Data SVGs remain origin-clean in Chromium; Blob SVG foreignObjects taint canvas exports.
    try{const source='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);if(source.length>2_000_000)throw new Error('The card picture is too large to render safely.');window.__sharePictureDiagnostic.dataUrlBytes=source.length;const image=await imageFromDataUrl(source);if(pictureOwner!==readOwner()||!live())throw Error('The account changed.');const canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;const context=canvas.getContext('2d');context.fillStyle=background;context.fillRect(0,0,W,H);context.drawImage(image,0,0,W,H);const pictureBlob=await blob(canvas);window.__sharePictureDiagnostic={...window.__sharePictureDiagnostic,mode:'foreignObjectDataUrl',outputBytes:pictureBlob.size,exportedBlob:true};if(typeof FeatureUsage!=='undefined')void FeatureUsage.event('share_picture',pictureOwner);return{blob:pictureBlob,alt:root.getAttribute('aria-label')||'Your Kinetta profile card.'};}
    catch(error){window.__sharePictureDiagnostic={...window.__sharePictureDiagnostic,mode:'canvasFallback',errorName:error.name,errorMessage:error.message};return canvasDomPicture(root,bounds,W,H,pad,scale,x,y,background,live,pictureOwner);}
  }
  return{palette,family,text,lines,blob,deliver,storyPicture,deliverInstagram,photo,simplePicture,challengePicture,friendInvitationPicture,routeSilhouette,statsPicture,achievementPicture,domPicture,fitTrackBadgeDiameter,badgeExportRectsClear,badgeExportGeometryClear};
})();
const ShareSheet=(()=>{
  const inlineDataUrl=picture=>new Promise((yes,no)=>{const reader=new FileReader();reader.onload=()=>yes(reader.result);reader.onerror=()=>no(Error('Couldn’t read this picture'));reader.readAsDataURL(picture);});
  const save=async(blob,name,live)=>{if(Native.activityShareSupported){const image=await inlineDataUrl(blob);if(!live())return false;const result=await Native.saveActivityPicture(image);return result?.saved===true;}if(Native.on)return false;let url;try{url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download=name;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);return true;}catch(_){if(url)URL.revokeObjectURL(url);return false;}};
  function openStory(items,title='Share activity',{keepAllItems=false,menuActions=[]}={}){
    if(!items?.length)return;
    // Without a shareable route, keep the sheet focused on its one useful format.
    if(!keepAllItems&&!items.some(item=>item.label==='Route'))items=items.filter(item=>item.label==='Stats');
    if(!items.length)return;
    const owner=readOwner(),account=App.me?.id??'guest',privacyKey=`kinetta:share-hide-ends:${account}`,privacyControl=items.flatMap(item=>item.controls||[]).find(Boolean),hasPrivacy=!!privacyControl;
    let hideEnds=true;try{const stored=localStorage.getItem(privacyKey);if(stored==='true'||stored==='false')hideEnds=stored==='true';}catch(_){}
    const values=items.map(item=>({...Object.fromEntries((item.controls||[]).map(control=>[control.key,control.key==='hideEnds'?hideEnds:!!control.checked])),...(item.initial||{})}));
    const cards=items.map((item,index)=>`<button type="button" class="share-story-card" data-share-card="${index}" aria-label="Select ${esc(item.label)} preview" aria-pressed="${index===0}" data-busy="true"><img data-share-preview-image="${index}" alt="" hidden><span class="share-picture-loading" aria-hidden="true"></span></button>`).join('');
    const dots=items.length>1?`<div class="share-picture-dots" role="group" aria-label="Activity picture preview">${items.map((item,index)=>`<button type="button" data-share-tab="${index}" aria-label="Show ${esc(item.label)} preview" aria-pressed="${index===0}" tabindex="${index===0?0:-1}"><span aria-hidden="true"></span></button>`).join('')}</div>`:'';
    const igIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.6" cy="6.5" r=".8" fill="currentColor" stroke="none"/></svg>';
    const copyIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg>';
    const actions=`<div class="share-story-destinations" role="group" aria-label="${esc(items[0].actionGroupLabel||'Share activity to')}"><button type="button" data-share-destination="story" aria-label="Share to Story">${igIcon}<span>Story</span></button><button type="button" data-share-destination="save">${svg('download')}<span>Save</span></button><button type="button" data-share-destination="copy">${copyIcon}<span>Copy</span></button><button type="button" data-share-destination="more">${svg('share')}<span>More</span></button></div>`;
    const menuMarkup=menuActions.length?`<div class="share-sheet-menu-host"><button type="button" class="icon-btn share-sheet-menu-toggle" data-share-menu-toggle aria-label="More invitation options" aria-expanded="false">${svg('more')}</button><div class="share-sheet-menu" data-share-menu role="menu" hidden>${menuActions.map((action,index)=>`<button type="button" role="menuitem" data-share-menu-action="${index}">${esc(action.label)}</button>`).join('')}</div></div>`:'';
    sheet(title,`<div class="share-sheet share-sheet-story" data-unified-share><div class="share-story-carousel" data-share-carousel>${cards}</div><div class="share-preview-caption"><span data-share-format-label>${esc(items[0].label)}</span>${dots}</div><div class="share-story-privacy" data-share-controls></div><p class="share-picture-status small muted" role="status" aria-live="polite"></p>${actions}</div>`,(body,close)=>{
      const shell=body.parentElement,header=shell?.querySelector(':scope > header'),closeButton=header?.querySelector('[data-close]'),carousel=$('[data-share-carousel]',body),formatLabel=$('[data-share-format-label]',body),controls=$('[data-share-controls]',body),status=$('.share-picture-status',body),destinations=$$('[data-share-destination]',body),cache=new Map(),pending=new Set(),versions=items.map(()=>0);let selected=0,busy=false,settling=false,settleTimer=0;
      shell?.classList.add('share-sheet-story-shell');if(closeButton){closeButton.classList.add('share-sheet-close');header.insertBefore(closeButton,header.firstChild);}if(menuMarkup&&header)header.insertAdjacentHTML('beforeend',menuMarkup);
      const live=()=>body.isConnected&&owner===readOwner()&&items[selected]?.valid?.()!==false;
      const current=()=>cache.get(selected),selectedItem=()=>items[selected];
      const buttons=()=>{const disabled=busy||settling||pending.has(selected)||!current()?.previewBlob;destinations.forEach(button=>button.disabled=disabled);};
      if(hasPrivacy){const key=privacyControl.key,label=key==='hideEnds'?'Hide start and end':privacyControl.label||'Include sender details',checked=key==='hideEnds'?hideEnds:!!values[0][key];controls.innerHTML=`<label class="share-privacy-switch"><span>${esc(label)}</span><input type="checkbox" role="switch" data-share-control="${esc(key)}"${checked?' checked':''}><i aria-hidden="true"></i></label>`;const input=$(`[data-share-control="${key}"]`,controls);input.onchange=()=>{if(key==='hideEnds'){hideEnds=input.checked;try{localStorage.setItem(privacyKey,String(hideEnds));}catch(_){};for(let index=0;index<items.length;index++)if((items[index].controls||[]).some(control=>control.key==='hideEnds')){values[index].hideEnds=hideEnds;if(index!==selected){const record=cache.get(index);if(record?.url?.startsWith('blob:'))URL.revokeObjectURL(record.url);cache.delete(index);}}}else values[selected][key]=input.checked;void load(selected,true);};}
      const paint=index=>{const record=cache.get(index),image=$(`[data-share-preview-image="${index}"]`,body),card=$(`[data-share-card="${index}"]`,body);if(!record||!image||!card)return;image.src=record.url;image.alt=record.alt;image.hidden=false;card.dataset.transparent=String(record.transparent);card.dataset.busy='false';};
      async function load(index,redraw=false){
        const old=cache.get(index);if(old&&!redraw){paint(index);if(index===selected)buttons();return old;}
        if(old?.url?.startsWith('blob:'))URL.revokeObjectURL(old.url);cache.delete(index);const stamp=++versions[index],image=$(`[data-share-preview-image="${index}"]`,body),card=$(`[data-share-card="${index}"]`,body);card.dataset.busy='true';if(image){image.hidden=true;image.removeAttribute('src');}
        pending.add(index);buttons();try{const result=await items[index].build({...values[index]}),blob=result instanceof Blob?result:result?.blob;if(!blob)throw Error('Couldn’t prepare this picture. Try again.');if(!live()||stamp!==versions[index])return null;const preview=await ShareArt.storyPicture(blob,{transparent:result?.transparent===true,fullBleed:result?.storyFullBleed===true,background:result?.storyBackground||ShareArt.palette().bg});if(!live()||stamp!==versions[index])return null;const url=Native.on?await inlineDataUrl(preview.blob):URL.createObjectURL(preview.blob);if(!live()||stamp!==versions[index]){if(url.startsWith('blob:'))URL.revokeObjectURL(url);return null;}const record={blob,previewBlob:preview.blob,transparent:preview.transparent===true,url,filename:result.filename||items[index].filename||'kinetta.png',alt:result.alt||items[index].alt||items[index].label,link:result.link||items[index].link||null,caption:result.caption||items[index].caption||null,copyText:result.copyText||items[index].copyText||null};cache.set(index,record);paint(index);if(index===selected){status.textContent='';buttons();}return record;}
        catch(error){if(live()&&stamp===versions[index]){card.dataset.busy='false';if(index===selected){status.textContent=error.message||'Couldn’t make this picture.';buttons();}}return null;}
        finally{if(stamp===versions[index])pending.delete(index);if(index===selected)buttons();}
      }
      function select(index,center=false){if(index<0||index>=items.length)return;const changed=index!==selected;selected=index;formatLabel.textContent=items[index].label;$$('[data-share-card]',body).forEach((card,i)=>card.setAttribute('aria-pressed',String(i===index)));$$('[data-share-tab]',body).forEach((dot,i)=>{dot.setAttribute('aria-pressed',String(i===index));dot.tabIndex=i===index?0:-1;});if(center&&changed){settling=true;buttons();const card=$(`[data-share-card="${index}"]`,body),left=card.offsetLeft-(carousel.clientWidth-card.clientWidth)/2;carousel.scrollTo({left,behavior:'smooth'});}const record=cache.get(index);status.textContent=record?'':'Preparing picture…';buttons();if(record)paint(index);else void load(index);}
      const centered=()=>{const center=carousel.getBoundingClientRect().left+carousel.clientWidth/2;let best=selected,delta=Infinity;$$('[data-share-card]',body).forEach((card,index)=>{const rect=card.getBoundingClientRect(),distance=Math.abs(rect.left+rect.width/2-center);if(distance<delta){best=index;delta=distance;}});return best;};
      const finishScroll=()=>{clearTimeout(settleTimer);const next=centered();settling=false;select(next,false);buttons();};
      carousel?.addEventListener('scroll',()=>{settling=true;buttons();clearTimeout(settleTimer);settleTimer=setTimeout(finishScroll,150);},{passive:true});carousel?.addEventListener('scrollend',finishScroll,{passive:true});
      $$('[data-share-card]',body).forEach((card,index)=>{card.onclick=()=>select(index,true);card.onkeydown=event=>{if(!['ArrowLeft','ArrowRight'].includes(event.key))return;event.preventDefault();select((selected+(event.key==='ArrowRight'?1:-1)+items.length)%items.length,true);};});
      $$('[data-share-tab]',body).forEach((dot,index)=>dot.onclick=()=>select(index,true));
      const afterShare=async(item,record)=>{await item.afterShare?.({blob:record.previewBlob,filename:record.filename,values:{...values[selected]},close,live});};
      const sendStory=async()=>{const record=current(),item=selectedItem();if(!record||busy||settling||!live())return;busy=true;buttons();try{if(item.beforeShare&&await item.beforeShare({blob:record.previewBlob,filename:record.filename,link:record.link,values:{...values[selected]},live,close})===false)return;let handed=false;try{handed=await ShareArt.deliverInstagram(record.previewBlob,`kinetta-story-${record.filename}`,live);}catch(error){if(error.name==='AbortError')throw error;handed=await ShareArt.deliver(record.previewBlob,`kinetta-story-${record.filename}`,live);}if(handed&&live())await afterShare(item,record);}catch(error){if(live()&&error.name!=='AbortError')status.textContent=error.message||'Couldn’t share this picture.';}finally{busy=false;if(live())buttons();}};
      const saveSelected=async()=>{const record=current(),item=selectedItem();if(!record||busy||settling||!live())return;busy=true;buttons();try{if(item.beforeSave&&await item.beforeSave({blob:record.previewBlob,filename:record.filename,link:record.link,values:{...values[selected]},live,close})===false)return;if(!live())return;const saved=await save(record.previewBlob,`kinetta-story-${record.filename}`,live);if(!live())return;if(!saved){status.textContent='This device cannot save the picture here.';return;}status.textContent=Native.activityShareSupported?'Picture saved to Photos.':'Picture saved.';await item.afterSave?.({blob:record.previewBlob,values:{...values[selected]},close,live});}catch(error){if(live())status.textContent=error.message||'Couldn’t save this picture.';}finally{busy=false;if(live())buttons();}};
      const copySelected=async()=>{const record=current(),item=selectedItem();if(!record||busy||settling||!live())return;busy=true;buttons();try{if(record.copyText){if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(record.copyText);else{const field=document.createElement('textarea');field.value=record.copyText;field.setAttribute('readonly','');document.body.append(field);field.select();const copied=document.execCommand('copy');field.remove();if(!copied)throw Error('Copying invitation text is unavailable here. Use More instead.');}if(live())status.textContent=item.copyStatus||'Invitation text copied.';}else{if(Native.on&&Native.copyActivityPicture){const image=await inlineDataUrl(record.previewBlob);if(!live())return;await Native.copyActivityPicture(image);}else{if(!navigator.clipboard?.write||typeof ClipboardItem!=='function')throw Error('Copying pictures is unavailable here. Use More instead.');await navigator.clipboard.write([new ClipboardItem({'image/png':record.previewBlob})]);}if(live()){status.textContent='Picture copied.';await afterShare(item,record);}}}catch(error){if(live())status.textContent=error.message||'Couldn’t copy the picture.';}finally{busy=false;if(live())buttons();}};
      const moreSelected=async()=>{const record=current(),item=selectedItem();if(!record||busy||settling||!live())return;busy=true;buttons();try{if(item.beforeShare&&await item.beforeShare({blob:record.previewBlob,filename:record.filename,link:record.link,values:{...values[selected]},live,close})===false)return;const link=item.linkLabel?null:record.link,caption=record.caption;const handed=item.onShare?await item.onShare({blob:record.previewBlob,filename:`kinetta-story-${record.filename}`,link,caption,values:{...values[selected]},live,close}):await ShareArt.deliver(record.previewBlob,`kinetta-story-${record.filename}`,live,link,caption);if(handed&&live())await afterShare(item,record);}catch(error){if(live()&&error.name!=='AbortError')status.textContent=error.message||'Couldn’t share this picture.';}finally{busy=false;if(live())buttons();}};
      destinations.forEach(button=>button.onclick=()=>{switch(button.dataset.shareDestination){case'story':void sendStory();break;case'save':void saveSelected();break;case'copy':void copySelected();break;case'more':void moreSelected();break;}});
      const menu=$('[data-share-menu]',shell),menuToggle=$('[data-share-menu-toggle]',shell),hideMenu=()=>{if(menu)menu.hidden=true;menuToggle?.setAttribute('aria-expanded','false');};if(menuToggle){menuToggle.onclick=()=>{const show=menu?.hidden!==false;if(menu)menu.hidden=!show;menuToggle.setAttribute('aria-expanded',String(show));};$$('[data-share-menu-action]',shell).forEach(button=>button.onclick=async()=>{const action=menuActions[Number(button.dataset.shareMenuAction)];hideMenu();if(!action||!live())return;try{await action.run({close,live,setStatus:value=>{if(live())status.textContent=value;}});}catch(error){if(live())status.textContent=error.message||'Couldn’t update this invitation.';}});}
      viewResources.set(body,()=>{clearTimeout(settleTimer);for(const record of cache.values())if(record.url.startsWith('blob:'))URL.revokeObjectURL(record.url);});
      select(0);for(let index=0;index<items.length;index++)if(index!==0)void load(index);
    },{focusContainer:true});
  }
  function open({items,title='Share',actions=[],mode='carousel'}){
    if(mode==='tabs')return openStory(items,title);
    if(mode==='story')return openStory(items,title,{keepAllItems:true,menuActions:actions});
    if(!items?.length)return;
    const owner=readOwner(),tabMode=mode==='tabs',initial=items.map(item=>({...Object.fromEntries((item.controls||[]).map(control=>[control.key,!!control.checked])),...(item.initial||{})})),shared=Object.assign({},...items.map(item=>item.initial||{}),initial[0]),values=tabMode?items.map(()=>shared):initial;
    const pictureMarkup=tabMode?`<div class="share-picture-preview" data-share-preview-frame data-theme="light"><img data-share-preview-image alt="" hidden><span class="share-picture-loading" aria-hidden="true"></span><div class="share-privacy-overlay" data-share-controls></div></div><div class="share-preview-caption"><span data-share-format-label>${esc(items[0].label)}</span><div class="share-picture-dots" role="group" aria-label="Activity picture preview">${items.map((item,index)=>`<button type="button" data-share-tab="${index}" aria-label="Show ${esc(item.label)} preview" aria-pressed="${index===0}" tabindex="${index===0?0:-1}"><span aria-hidden="true"></span></button>`).join('')}</div></div>`:`<div class="share-picture-row" role="radiogroup" aria-label="Pictures to share">${items.map((item,index)=>`<button type="button" role="radio" class="share-picture-choice" data-share-choice="${index}" data-busy="true" aria-checked="false" tabindex="-1"><span class="share-picture-frame" data-share-frame="${index}"><img data-share-image="${index}" alt="" hidden><span class="share-picture-loading" aria-hidden="true"></span></span><span class="share-picture-label">${esc(item.label)}</span></button>`).join('')}</div>`;
    const actionMarkup=tabMode?`<div class="share-picture-actions share-picture-actions-primary"><button type="button" class="primary wide" data-share-send disabled><span data-share-send-label>Share</span></button></div><button type="button" class="vh" data-share-save disabled hidden>Save image</button>`:items[0].actionsLayout==='recap'?`<div class="share-picture-actions share-picture-actions-recap"><button type="button" class="primary wide" data-share-send${items[0].sendId?` id="${esc(items[0].sendId)}"`:''} disabled>${svg('share')}<span data-share-send-label>Share</span></button><button type="button" class="linkbtn wide" data-share-save disabled>Save image</button></div>`:`<div class="share-picture-actions"><button type="button" class="primary wide" data-share-send disabled>${svg('share')}<span data-share-send-label>Share</span></button><button type="button" class="linkbtn wide" data-share-link hidden></button><button type="button" class="linkbtn wide" data-share-save disabled${Native.on&&!Native.activityShareSupported?' hidden':''}>Save image</button>${actions.map((action,index)=>`<button type="button" class="linkbtn wide" data-share-action="${index}">${esc(action.label)}</button>`).join('')}</div>`;
    sheet(title,`<div class="share-sheet${tabMode?' share-sheet-story':''}" data-unified-share>
      ${pictureMarkup}
      ${tabMode?'':'<div class="share-picture-controls" data-share-controls></div>'}<p class="share-picture-note small muted" data-share-note></p><p class="vh" data-share-description></p><p${items[0].statusId?` id="${esc(items[0].statusId)}"`:''} class="share-picture-status small muted" role="status" aria-live="polite" data-ready="false"></p>
      ${actionMarkup}
    </div>`,(body,close)=>{
      const live=()=>body.isConnected&&owner===readOwner()&&items[selected]?.valid?.()!==false,row=$('.share-picture-row',body),controls=$('[data-share-controls]',body),note=$('[data-share-note]',body),status=$('.share-picture-status',body),send=$('[data-share-send]',body),sendLabel=$('[data-share-send-label]',body),linkButton=$('[data-share-link]',body),saveButton=$('[data-share-save]',body);
      if(items[0].actionsLayout==='recap')row?.append(status);
      const cache=new Map(),versions=items.map(()=>0);let selected=-1,busy=false,scrollTimer=0,peekFrame=0,storyAvailable=false,storyAvailabilityKnown=!tabMode||!Native.on||typeof Native.isInstagramStoriesAvailable!=='function';
      const shell=body.parentElement,header=shell?.querySelector(':scope > header'),closeButton=header?.querySelector('[data-close]');
      if(tabMode&&header){shell.classList.add('share-sheet-story-shell');closeButton?.classList.add('share-sheet-close');if(closeButton)header.insertBefore(closeButton,header.firstChild);header.insertAdjacentHTML('beforeend',`<div class="share-sheet-menu-host"><button type="button" class="icon-btn share-sheet-menu-toggle" data-share-menu-toggle aria-label="More share options" aria-expanded="false">${svg('more')}</button><div class="share-sheet-menu" data-share-menu role="menu" hidden><button type="button" role="menuitem" data-share-menu-action="share">Share via…</button><button type="button" role="menuitem" data-share-menu-action="save">Save image</button></div></div>`);}
      const formatLabel=$('[data-share-format-label]',body),menu=$('[data-share-menu]',shell),menuToggle=$('[data-share-menu-toggle]',shell);
      const hideMenu=()=>{if(menu)menu.hidden=true;menuToggle?.setAttribute('aria-expanded','false');};
      const isDark=()=>document.documentElement?.dataset?.theme==='dark';
      const updatePeekLabels=()=>{peekFrame=0;if(!row)return;const bounds=row.getBoundingClientRect(),left=bounds.left,right=bounds.right;$$('[data-share-choice]',body).forEach(choice=>{const rect=choice.getBoundingClientRect(),visible=rect.left>=left-.5&&rect.right<=right+.5;choice.dataset.peeking=String(!visible);});};
      const scheduleFrame=typeof requestAnimationFrame==='function'?requestAnimationFrame:callback=>setTimeout(callback,0);
      const schedulePeekLabels=()=>{if(peekFrame)return;peekFrame=scheduleFrame(updatePeekLabels);};
      const centeredChoice=()=>{const center=row.getBoundingClientRect().left+row.clientWidth/2;let best=-1,distance=Infinity;[...row.children].forEach((choice,index)=>{const rect=choice.getBoundingClientRect(),d=Math.abs(rect.left+rect.width/2-center);if(d<distance){best=index;distance=d;}});return best;};
      const syncCenteredChoice=()=>{const best=centeredChoice();if(best>=0&&best!==selected)select(best);schedulePeekLabels();};
      const closeSelf=()=>close();App.closeActivityShare=closeSelf;if(items[0].sheetClass)shell.classList.add(...(Array.isArray(items[0].sheetClass)?items[0].sheetClass:[items[0].sheetClass]));
      const buttons=()=>{const current=cache.get(selected),item=items[selected],disabled=busy||!current?.blob||current?.canShare===false||(tabMode&&!storyAvailabilityKnown);send.disabled=disabled;sendLabel.textContent=tabMode&&storyAvailable?'Share to Story':item?.shareLabel||'Share';if(linkButton){linkButton.hidden=!(current?.link&&item?.linkLabel);linkButton.textContent=item?.linkLabel||'';}if(saveButton)saveButton.disabled=busy||!current?.blob||current?.canShare===false;$$('[data-share-action]',body).forEach(button=>button.disabled=busy);};
      const renderControls=index=>{
        const item=items[index];if(item.renderControls){controls.innerHTML=item.renderControls({...values[index]});item.bindControls?.(controls,{values:values[index],refresh:()=>load(index,true),setStatus:value=>{if(live())status.textContent=value;},setNote:value=>{if(live())note.textContent=value;}});return;}
        const inkLabels={dark:'Dark ink',light:'Light ink'},markup=(item.controls||[]).map(control=>tabMode&&control.key==='hideEnds'?`<label class="share-privacy-switch"><span>${esc(control.label==='Hide where it starts and ends'?'Hide start and end':control.label)}</span><input type="checkbox" role="switch" data-share-control="${esc(control.key)}"${values[index][control.key]?' checked':''}><i aria-hidden="true"></i></label>`:`<label class="check"><input type="checkbox" data-share-control="${esc(control.key)}"${values[index][control.key]?' checked':''}>${esc(control.label)}</label>`).join('')+(!tabMode&&item.inkChoices?`<div class="share-picture-ink" role="group" aria-label="Ink colour">${item.inkChoices.map(ink=>`<button type="button" data-share-ink="${ink}" aria-pressed="${values[index].ink===ink}">${inkLabels[ink]||ink}</button>`).join('')}</div>`:'');
        if(tabMode){controls.innerHTML=markup;controls.hidden=!markup;}else controls.innerHTML=markup;
        $$('[data-share-control]',controls).forEach(input=>input.onchange=()=>{values[index][input.dataset.shareControl]=input.checked;load(index,true);});
        $$('[data-share-ink]',controls).forEach(button=>button.onclick=()=>{values[index].ink=button.dataset.shareInk;$$('[data-share-ink]',controls).forEach(option=>option.setAttribute('aria-pressed',String(option===button)));const frame=$('[data-share-preview-frame]',body);if(frame)frame.dataset.ink=values[index].ink;load(index,true);});
      };
      async function load(index,redraw=false){
        const old=cache.get(index),image=tabMode?$('[data-share-preview-image]',body):$(`[data-share-image="${index}"]`,body),frame=tabMode?$('[data-share-preview-frame]',body):$(`[data-share-frame="${index}"]`,body),choice=tabMode?$(`[data-share-tab="${index}"]`,body):$(`[data-share-choice="${index}"]`,body);
        const show=record=>{image.src=record.url;image.alt=record.alt;image.hidden=false;const fitFrame=()=>{if(frame&&image.naturalWidth>0&&image.naturalHeight>0&&live())frame.style.setProperty('--share-picture-ratio',String(image.naturalWidth/image.naturalHeight));};image.onload=fitFrame;fitFrame();};
        if(old&&!redraw){if(tabMode)show(old);return old;}
        if(old?.url)URL.revokeObjectURL(old.url);cache.delete(index);const stamp=++versions[index],item=items[index];image.hidden=true;image.removeAttribute('src');image.alt='';if(frame)frame.style.removeProperty('--share-picture-ratio');
        choice.dataset.busy='true';const fitFrame=()=>{if(frame&&image.naturalWidth>0&&image.naturalHeight>0&&live()&&stamp===versions[index])frame.style.setProperty('--share-picture-ratio',String(image.naturalWidth/image.naturalHeight));};image.onload=fitFrame;if(index===selected){status.dataset.ready='false';status.textContent='Preparing picture…';buttons();}
        const controlStates=$$('button,input',controls).map(control=>[control,control.disabled]);
        try{
          item.onBuildStart?.({controls,values:values[index]});$$('button,input',controls).forEach(control=>control.disabled=true);
          const result=await item.build({...values[index]});const blob=result instanceof Blob?result:result?.blob;
          if(!blob)throw Error('Couldn’t prepare this picture. Try again.');if(!live()||stamp!==versions[index])return null;
          const previewBlob=tabMode?(await ShareArt.storyPicture(blob)).blob:blob;if(!live()||stamp!==versions[index])return null;
          const url=Native.on?await inlineDataUrl(previewBlob):URL.createObjectURL(previewBlob);if(!live()||stamp!==versions[index]){if(!Native.on)URL.revokeObjectURL(url);return null;}
          if(result.values)Object.assign(values[index],result.values);const record={blob,previewBlob,url,filename:result.filename||item.filename||'kinetta.png',alt:result.alt||item.alt||item.label,link:result.link||item.link||null,canShare:result.canShare!==false};cache.set(index,record);if(tabMode&&index!==selected)return record;
          image.src=record.url;image.alt=record.alt;image.hidden=false;fitFrame();choice.dataset.busy='false';if(tabMode&&frame)frame.dataset.theme=isDark()?'dark':'light';
          if(index===selected){note.textContent=result.note??item.note??'';status.dataset.ready='true';status.textContent=result.status||'';if(result.values&&item.renderControls)renderControls(index);item.onBuilt?.(result,{values:values[index],controls});buttons();}
          return record;
        }catch(error){if(live()&&stamp===versions[index]){image.hidden=true;image.removeAttribute('src');image.alt='';choice.dataset.busy='false';if(index===selected){status.dataset.ready='true';status.textContent=error.message||'Couldn’t make this picture.';item.onBuildError?.({error,controls,values:values[index]});buttons();}}return null;}
        finally{if(stamp===versions[index])controlStates.forEach(([control,disabled])=>{if(control.isConnected)control.disabled=disabled;});}
      }
      function select(index,scroll=false,focus=false){
        if(index<0||index>=items.length)return;selected=index;
        const selectors=tabMode?'[data-share-tab]':'[data-share-choice]',selectedAttr=tabMode?'aria-pressed':'aria-checked';$$(selectors,body).forEach((choice,i)=>{choice.setAttribute(selectedAttr,String(i===index));choice.tabIndex=i===index?0:-1;});
        const preview=$('[data-share-preview-frame]',body);if(tabMode&&preview)preview.dataset.theme=isDark()?'dark':'light';if(tabMode&&formatLabel)formatLabel.textContent=items[index].label;
        const choice=tabMode?$(`[data-share-tab="${index}"]`,body):row?.children[index];if(scroll)choice?.scrollIntoView({behavior:'smooth',block:'nearest',inline:'center'});if(focus)choice?.focus({preventScroll:true});
        renderControls(index);note.textContent=items[index].note||'';$('[data-share-description]',body).textContent=items[index].description||'';const current=cache.get(index);status.textContent=current?'':'Preparing picture…';buttons();load(index);
      }
      const tabButtons=$$(tabMode?'[data-share-tab]':'[data-share-choice]',body);tabButtons.forEach(choice=>{const index=Number(tabMode?choice.dataset.shareTab:choice.dataset.shareChoice);choice.onclick=()=>select(index,!tabMode);choice.onkeydown=event=>{const direction=['ArrowRight','ArrowDown'].includes(event.key)?1:['ArrowLeft','ArrowUp'].includes(event.key)?-1:0;if(!direction)return;event.preventDefault();select((index+direction+items.length)%items.length,!tabMode,true);};});
      if(tabMode){const preview=$('[data-share-preview-frame]',body);let swipeStart=null;preview?.addEventListener('pointerdown',event=>{if(event.target.closest('button,label,input'))return;swipeStart={x:event.clientX,y:event.clientY};});preview?.addEventListener('pointerup',event=>{if(!swipeStart)return;const dx=event.clientX-swipeStart.x,dy=event.clientY-swipeStart.y;swipeStart=null;if(Math.abs(dx)>44&&Math.abs(dx)>Math.abs(dy)*1.25)select((selected+(dx<0?1:-1)+items.length)%items.length);});preview?.addEventListener('pointercancel',()=>{swipeStart=null;});}
      if(row){row.addEventListener('scroll',()=>{schedulePeekLabels();clearTimeout(scrollTimer);scrollTimer=setTimeout(syncCenteredChoice,120);},{passive:true});row.addEventListener('scrollend',syncCenteredChoice,{passive:true});if(typeof ResizeObserver==='function')new ResizeObserver(schedulePeekLabels).observe(row);}
      const deliverSelected=async(destination)=>{
        const current=cache.get(selected),item=items[selected];if(!current||current.canShare===false||busy||!live())return;busy=true;buttons();
        try{if(item.beforeShare&&await item.beforeShare({blob:current.blob,filename:current.filename,link:current.link,values:{...values[selected]},live,close,refresh:()=>load(selected,true),setStatus:value=>{if(live())status.textContent=value;}})===false)return;
          const shareLink=item.linkLabel?null:current.link;let handed=false;
          const output=tabMode?current.previewBlob:current.blob,filename=tabMode?`kinetta-story-${current.filename}`:current.filename;
          if(destination==='instagram')handed=await ShareArt.deliverInstagram(output,filename,live);
          else handed=item.onShare?await item.onShare({blob:output,filename,link:shareLink,values:{...values[selected]},live,close,setStatus:value=>{if(live())status.textContent=value;}}):await ShareArt.deliver(output,filename,live,shareLink);
          if(handed&&live())await item.afterShare?.({blob:output,values:{...values[selected]},close,live});
        }catch(error){if(live()&&error.name!=='AbortError')status.textContent=error.message||'Couldn’t share this picture.';}
        finally{busy=false;if(live())buttons();}
      };
      send.onclick=()=>deliverSelected(tabMode&&storyAvailable?'instagram':'system');
      if(tabMode&&menuToggle){menuToggle.onclick=()=>{const show=menu?.hidden!==false;if(menu)menu.hidden=!show;menuToggle.setAttribute('aria-expanded',String(show));};$$('[data-share-menu-action]',shell).forEach(button=>button.onclick=()=>{const action=button.dataset.shareMenuAction;hideMenu();if(action==='share')void deliverSelected('system');else if(action==='save')void saveButton?.onclick?.();});}
      if(linkButton)linkButton.onclick=async()=>{
        const current=cache.get(selected),item=items[selected];if(!current?.link||!item?.linkLabel||busy||!live())return;busy=true;buttons();
        try{
          if(typeof navigator.share==='function'){await navigator.share({url:current.link});if(live())status.textContent='Link shared.';}
          else if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(current.link);if(live())status.textContent='Link copied.';}
          else if(live())sheet('Your profile link',`<label class="form">Profile link<input readonly value="${esc(current.link)}" aria-label="Profile link"></label>`,(root,done)=>{guardFoodSheet(root,done,owner);$('input',root).select();});
        }catch(error){if(live()&&error.name!=='AbortError')status.textContent=error.message||'Couldn’t share this link.';}
        finally{busy=false;if(live())buttons();}
      };
      if(saveButton)saveButton.onclick=async()=>{
        const current=cache.get(selected),item=items[selected];if(!current||current.canShare===false||busy||!live())return;busy=true;buttons();
        const output=tabMode?current.previewBlob:current.blob,filename=tabMode?`kinetta-story-${current.filename}`:current.filename;
        try{if(item.beforeSave&&await item.beforeSave({blob:output,filename,link:current.link,values:{...values[selected]},live,close,refresh:()=>load(selected,true),setStatus:value=>{if(live())status.textContent=value;}})===false)return;if(!live())return;const saved=await save(output,filename,live);if(!live())return;if(!saved){status.textContent='This device cannot save the picture here. Use Share instead.';return;}status.textContent=Native.activityShareSupported?'Picture saved to Photos.':'Picture saved.';await item.afterSave?.({blob:output,values:{...values[selected]},close,live});}
        catch(error){if(live())status.textContent=error.message||'Couldn’t save this picture.';}
        finally{busy=false;if(live())buttons();}
      };
      $$('[data-share-action]',body).forEach(button=>button.onclick=async()=>{if(busy||!live())return;busy=true;buttons();try{await actions[Number(button.dataset.shareAction)].run({close,live});}catch(error){if(live())status.textContent=error.message||'Couldn’t update this milestone.';}finally{busy=false;if(live())buttons();}});
      viewResources.set(body,()=>{clearTimeout(scrollTimer);for(const record of cache.values())URL.revokeObjectURL(record.url);if(App.closeActivityShare===closeSelf)delete App.closeActivityShare;});
      select(0);schedulePeekLabels();
      if(tabMode&&Native.on&&!storyAvailabilityKnown)Promise.resolve().then(()=>Native.isInstagramStoriesAvailable()).then(result=>{storyAvailable=result?.available===true;}).catch(()=>{storyAvailable=false;}).finally(()=>{storyAvailabilityKnown=true;if(live())buttons();});
    },tabMode?{focusContainer:true}:{});
  }
  return{open};
})();
