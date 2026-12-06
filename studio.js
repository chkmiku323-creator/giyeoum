import {serverOrigin} from './server-config.js';
const $=id=>document.getElementById(id);
const colors={blue:'#1769e8',ink:'#25374b',green:'#11825b',coral:'#bf483b'};
const labels={blue:'파랑',ink:'먹색',green:'초록',coral:'다홍'};
const svgNS='http://www.w3.org/2000/svg';

export function createStudio(api,me,onDenied,onCreated){
  let book=null, since=0, generation=0, timer, active=false, mode='text', color='ink',cursor=null;
  let drawing=null,edit=null,retry=null,busy=false,metaTime=0;
  const records=new Map();
  const pendingPaths=new Map(), heldPaths=new Map();
  const histories=new Map(), queue=[];
  let flushing=false, erasing=null;
  const drawMode=()=>mode==='pen'||mode==='brush';
  const toolsByMode=[['pen','pen'],['brush','brush'],['erase','erase'],['typing','text'],['pan','pan']];
  const elements=new Map();
  const surface=$('paper'), ink=$('ink'), cards=$('cards'), status=$('sync');
  const compact=matchMedia('(max-width:800px)');
  function arrangeTools(){for(const id of ['deskMenu','styleMenu'])$(id).open=!compact.matches;}
  arrangeTools();compact.addEventListener('change',arrangeTools);
  document.addEventListener('pointerdown',e=>{
    if(!compact.matches)return;
    for(const id of ['deskMenu','styleMenu'])if(!$(id).contains(e.target))$(id).open=false;
  });
  const sheetText=$('documentText'), form=$('editor'), draft=$('draft');
  let markExtent=0,lastDraftWidth=0,autoTimer,autoJob,composing=false;
  let bold=false,alignment='left';
  let socket=null,live=false,connectTimer,sendTimer,reconnectDelay=600;
  let outgoing={};
  const remote=new Map();
  const draftKey=()=> 'giyeoum.draft.'+me.id+'.'+book;
  const say=t=>{status.textContent=t;};
  const point=e=>{const r=surface.getBoundingClientRect();return [Math.max(0,Math.min(960,Math.round((e.clientX-r.left)*960/r.width))),Math.max(0,Math.min(1000000,Math.round((e.clientY-r.top)*960/r.width)))];};
  function setMode(next){
    if(next!=='text'&&edit){stash();closeEditor(false);}mode=next;surface.dataset.mode=mode;$('paraStyle').disabled=mode!=='text';$('textAlign').hidden=mode!=='text';$('boldText').hidden=mode!=='text';$('penWidth').hidden=!drawMode();$('fontSize').hidden=$('underlineText').hidden=mode!=='text';$('paraStyle').parentElement.hidden=mode!=='text';
    for(const [id,key] of toolsByMode)$(id).setAttribute('aria-pressed',String(mode===key));
    $('hint').textContent={pen:'한 손가락으로 필기 · 두 손가락으로 이동·확대',brush:'붓펜 · 획 방향에 따라 굵기가 달라져요.',erase:'내가 그린 선을 누르거나 쓸어서 지우세요.',text:'쓰고 싶은 위치를 눌러 입력 · Enter 줄바꿈 · Ctrl+Enter 완료',pan:'드래그로 이동 · Shift+휠 가로 이동 · Ctrl+휠 확대'}[mode];
  }
  function chooseColor(next){color=next;if(edit){edit.color=color;form.style.setProperty('--mark',colors[color]);stash();transmit({draft:previewDraft()});scheduleAuto();}for(const b of $('colors').children)b.setAttribute('aria-pressed',String(b.dataset.color===color));}
  for(const [key,hex] of Object.entries(colors)){
    const b=document.createElement('button');b.dataset.color=key;b.title=labels[key];b.setAttribute('aria-label',labels[key]);b.style.setProperty('--swatch',hex);b.append(document.createElement('i'));b.onclick=()=>chooseColor(key);$('colors').append(b);
  }
  for(const [id,k] of toolsByMode)$(id).onclick=async()=>{if(k!=='text'&&edit&&draft.value.trim()){await saveText(false);if(edit)return;}setMode(k);if(k==='text'&&!edit)restoreDraft();};
  chooseColor(color);setMode(mode);
  function pathFor(points){
    if(points.length===1)return 'M'+points[0].join(' ')+'l.1 .1';
    let path='M'+points[0].join(' ');
    for(let i=1;i<points.length-1;i++){const p=points[i],n=points[i+1];path+=' Q'+p.join(' ')+' '+((p[0]+n[0])/2)+' '+((p[1]+n[1])/2);}
    return path+' L'+points.at(-1).join(' ');
  }
  function strokeShape(c){
    if(!c.brush)return pathFor(c.points);
    const pts=c.points,w=(c.width||3.5)*1.4;
    if(pts.length===1){const [x,y]=pts[0];return 'M'+(x-w)+' '+y+'q'+w+' '+(-w)+' '+2*w+' 0q'+(-w)+' '+w+' '+(-2*w)+' 0Z';}
    const left=[],right=[];
    for(let i=0;i<pts.length;i++){
      const [x,y]=pts[i],a=pts[Math.max(0,i-1)],b=pts[Math.min(pts.length-1,i+1)];
      const dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy)||1;
      const thickness=w*(.22+.78*Math.abs((dx-dy)/length/Math.SQRT2))*((i===0||i===pts.length-1) ? .55 : 1);
      const nx=-dy/length*thickness,ny=dx/length*thickness;
      left.push([x+nx,y+ny]);right.push([x-nx,y-ny]);
    }
    return 'M'+left.concat(right.reverse()).map(p=>p.join(' ')).join(' L')+'Z';
  }
  function paintPath(p,c){
    p.setAttribute('fill',c.brush?colors[c.color]:'none');p.setAttribute('stroke',colors[c.color]);
    p.setAttribute('stroke-width',c.brush ? .35 : c.width||3.5);p.setAttribute('d',strokeShape(c));return p;
  }
  function penElement(c){
    const p=document.createElementNS(svgNS,'path');p.setAttribute('stroke-linecap','round');p.setAttribute('stroke-linejoin','round');return paintPath(p,c);
  }
  function at(el,p){el.style.left=(p[0]/960*100)+'%';el.style.top=(p[1]/960*100)+'cqw';}
  function fitInk(){
    const width=surface.clientWidth;
    if(width){surface.style.setProperty('--sheet-floor',Math.max(1320,markExtent+150)*width/960+'px');surface.style.setProperty('--print-height',markExtent*width/960+'px');}
    if(width)ink.setAttribute('viewBox','0 0 960 '+(surface.clientHeight*960/width));
  }
  new ResizeObserver(()=>{fitInk();if(!form.hidden&&draft.clientWidth!==lastDraftWidth)growDraft();}).observe(surface);
  function expandTo(y){
    if(y<=markExtent)return;markExtent=y;fitInk();
  }
  function placeText(el,c,id){
    const anchored=!!c.anchored;
    el.classList.toggle('anchored',anchored);el.dataset.underline=String(!!c.underline);el.dataset.align=c.align||'left';
    el.style.setProperty('--font-scale',c.size?c.size/960*100+'cqw':'');
    el.classList.toggle('sized',!!c.size);
    if(anchored){
      el.dataset.mark=id;at(el,c.at);el.style.setProperty('--room',Math.max(.1,(960-c.at[0])/960*100)+'%');
      if(el.parentNode!==cards)cards.append(el);
      expandTo(c.at[1]+Math.ceil(el.offsetHeight*960/(surface.clientWidth||960)));
      return;
    }
    el.style.left='';el.style.top='';const order=c.order;
    el.dataset.order=String(order);el.dataset.mark=id;
    const next=Array.from(sheetText.children).find(n=>n!==el&&!(n===form&&form.hidden)&&
      (Number(n.dataset.order)>order||(Number(n.dataset.order)===order&&n.dataset.mark>id)));
    sheetText.insertBefore(el,next||null);
  }
  function render(mark){
    const prev=records.get(mark.id);
    if(prev && prev.revision>=mark.revision)return;
    elements.get(mark.id)?.remove();elements.delete(mark.id);records.set(mark.id,mark);
    if(!mark.content)return;
    let el;
    if(mark.content.type==='pen'){el=pendingPaths.get(mark.id)||heldPaths.get(mark.id)||penElement(mark.content);pendingPaths.delete(mark.id);heldPaths.delete(mark.id);el.classList.remove('remoteStroke');paintPath(el,mark.content);el.dataset.mark=mark.id;if(!el.isConnected)ink.append(el);expandTo(Math.max(...mark.content.points.map(p=>p[1])));}
    else if(mark.content.layout==='paragraph'){
      const c=mark.content;el=document.createElement('button');el.className='docPara';el.dataset.style=c.style;el.dataset.bold=String(!!c.bold);el.style.textAlign=c.align||'left';
      el.style.setProperty('--mark',colors[c.color]);el.textContent=c.text;el.title=mark.name+' · 문단 수정';
      el.onclick=()=>{if(mode==='text')openEditor(c.at,mark);};el.hidden=edit?.id===mark.id;
      placeText(el,c,mark.id);
    }
    else{
      el=document.createElement('button');el.className='memo';el.style.setProperty('--mark',colors[mark.content.color]);at(el,mark.content.at);
      const by=document.createElement('small');by.textContent=mark.name;el.append(by,document.createTextNode(mark.content.text));
      el.onclick=()=>openEditor(mark.content.at,mark);cards.append(el);
    }
    elements.set(mark.id,el);
  }
  function peers(people){
    $('people').replaceChildren();$('pointers').replaceChildren();
    for(const p of people){
      const badge=document.createElement('span');badge.className='person';badge.textContent=p.name+(p.id===me.id?' (나)':'');$('people').append(badge);
      if(p.id!==me.id&&p.cursor){const tag=document.createElement('span');tag.className='pointer';tag.textContent=p.name;at(tag,p.cursor);$('pointers').append(tag);}
    }
  }
  function previewDraft(){
    if(!edit||!draft.value.trim())return null;
    return {id:edit.id,content:{...contentNow(),anchored:!!edit.anchored,layout:'paragraph',style:edit.style,order:edit.order}};
  }
  function previewPen(){
    if(!drawing)return null;
    const pts=drawing.points,step=Math.max(1,Math.ceil(pts.length/260));
    const sample=pts.filter((_,i)=>i%step===0);if(sample.at(-1)!==pts.at(-1))sample.push(pts.at(-1));
    return {type:'pen',color:drawing.color,width:drawing.width,...(drawing.brush?{brush:true}:{}),points:sample};
  }
  function transmit(delta){
    Object.assign(outgoing,delta);if(!live||sendTimer)return;
    sendTimer=setTimeout(()=>{
      sendTimer=null;if(socket?.readyState!==1)return;
      if(socket.bufferedAmount>65536){transmit({});return;}
      socket.send(JSON.stringify(outgoing));outgoing={};
    },40);
  }
  function refreshUnderlay(id){
    if(id)elements.get(id)?.classList.toggle('underDraft',[...remote.values()].some(q=>q.draftId===id));
  }
  function clearPeer(p){
    if(!p)return;
    p.tag?.remove();p.stroke?.remove();p.text?.remove();
    const id=p.draftId;p.draftId=null;refreshUnderlay(id);
  }
  function onlineList(){
    const unique=new Map([[me.id,me.name]]);
    for(const p of remote.values())unique.set(p.user,p.name);
    $('people').replaceChildren(...[...unique].map(([id,name])=>{const b=document.createElement('span');b.className='person';b.textContent=name+(id===me.id?' (나)':'');return b;}));
  }
  function updatePeer(p,d){
    if('cursor' in d){
      if(!d.cursor){p.tag?.remove();p.tag=null;}
      else{if(!p.tag){p.tag=document.createElement('span');p.tag.className='pointer';p.tag.textContent=p.name;$('pointers').append(p.tag);}at(p.tag,d.cursor);}
    }
    if('pen' in d){
      if(!d.pen){p.stroke?.remove();p.stroke=null;}
      else if(p.stroke)paintPath(p.stroke,d.pen);
      else{p.stroke=penElement(d.pen);p.stroke.classList.add('remoteStroke');ink.append(p.stroke);}
    }
    if('draft' in d){
      const old=p.draftId;
      if(!d.draft){p.text?.remove();p.text=null;p.draftId=null;}
      else{
        const {id,content:c}=d.draft;p.draftId=id;
        if(!p.text){p.text=document.createElement('div');p.text.className='docPara liveParagraph';p.text.dataset.writer=p.name;}
        p.text.dataset.style=c.style;p.text.dataset.bold=String(!!c.bold);p.text.style.textAlign=c.align||'left';p.text.style.setProperty('--mark',colors[c.color]);p.text.textContent=c.text;
        placeText(p.text,c,id);
      }
      refreshUnderlay(old);refreshUnderlay(p.draftId);
    }
  }
  function joinPeer(who){const p={user:who.user,name:who.name};remote.set(who.peer,p);updatePeer(p,who);}
  function clearLive(){
    live=false;clearTimeout(sendTimer);sendTimer=null;outgoing={};for(const p of remote.values())clearPeer(p);remote.clear();
    $('paper').dataset.live='false';
  }
  async function connect(g){
    if(!active||g!==generation)return;
    const retryConnect=()=>{if(active&&g===generation){clearTimeout(connectTimer);connectTimer=setTimeout(()=>connect(g),reconnectDelay);reconnectDelay=Math.min(8000,reconnectDelay*2);}};
    try{
      const {token}=await api('/studio/ticket',{book});if(!active||g!==generation)return;
      const u=new URL('/studio/live',serverOrigin);u.protocol='wss:';
      const ws=new WebSocket(u,['giyeoum-v1',token]);socket=ws;
      ws.onmessage=e=>{
        if(g!==generation||socket!==ws)return;
        const msg=JSON.parse(e.data);
        if(msg.kind==='hello'){
          clearLive();$('pointers').replaceChildren();live=true;surface.dataset.live='true';reconnectDelay=600;
          msg.online.forEach(joinPeer);onlineList();say('실시간 연결됨');transmit({cursor,pen:previewPen(),draft:previewDraft()});
        }else if(msg.kind==='join'){joinPeer(msg.person);onlineList();}
        else if(msg.kind==='leave'){clearPeer(remote.get(msg.peer));remote.delete(msg.peer);onlineList();}
        else if(msg.kind==='update'&&remote.has(msg.peer))updatePeer(remote.get(msg.peer),msg.delta);
        else if(msg.kind==='strokeEnd'){
          const p=remote.get(msg.peer),path=p?.stroke||penElement(msg.pen);
          if(p)p.stroke=null;
          if(!records.get(msg.id)?.content){
            paintPath(path,msg.pen);path.classList.add('remoteStroke');if(!path.isConnected)ink.append(path);
            heldPaths.set(msg.id,path);setTimeout(()=>{if(heldPaths.get(msg.id)===path){heldPaths.delete(msg.id);path.remove();}},60000);
          }else path.remove();
        }
        else if(msg.kind==='mark'){render(msg.mark);refreshUnderlay(msg.mark.id);}
      };
      ws.onerror=()=>{};
      ws.onclose=e=>{if(g!==generation||socket!==ws)return;socket=null;clearLive();if(e.code===4001){const err=Error('다시 로그인해 주세요.');err.status=401;failed(err);return;}say('실시간 연결 복구 중…');retryConnect();};
    }catch(e){if(g!==generation||failed(e))return;retryConnect();}
  }
  function updateBooks(books){
    $('books').replaceChildren(...books.map(b=>new Option(b.title,b.id)));$('books').value=book;
    $('bookTitle').textContent=$('books').selectedOptions[0]?.text||'공부 노트';
  }
  function failed(e){if(e.status===401||e.status===403 && e.data?.revoked){stop();onDenied(e);return true;}return false;}
  async function poll(g){
    if(!active||g!==generation)return;
    let delay=1300;
    try{
      const data=await api('/studio/sync',{book,since,cursor});
      if(g!==generation)return;
      for(const m of data.changes){render(m);since=m.revision;}
      if(!live)peers(data.people);
      if(!busy&&!retry)say(live?'실시간 연결됨':'저장 내용 동기화됨');
      if(live)delay=8000;
      if(data.version>since)delay=0;
      if(Date.now()-metaTime>15000){
        const {books}=await api('/studio/meta');if(g!==generation)return;
        updateBooks(books);metaTime=Date.now();
      }
    }catch(e){if(g!==generation||failed(e))return;if(!live)peers([]);say('연결 확인 중 · 다시 연결할게요');delay=3500;}
    if(active&&g===generation)timer=setTimeout(()=>poll(g),document.hidden?10000:delay);
  }
  function clearStroke(){if(drawing){drawing.path.remove();drawing=null;transmit({pen:null});}}
  function stop(){finishErase(false);if(edit){stash();closeEditor(false);}active=false;generation++;clearTimeout(connectTimer);if(socket){const old=socket;socket=null;old.close();}clearLive();clearTimeout(timer);cursor=null;clearStroke();peers([]);}
  function start(){if(active||!book)return;active=true;const g=++generation;poll(g);connect(g);}
  function selectBook(id){
    stop();book=id;markExtent=0;fitInk();for(const p of sheetText.querySelectorAll('.docPara'))p.remove();since=0;metaTime=0;records.clear();elements.clear();ink.replaceChildren();sheetText.append(form);cards.replaceChildren();pendingPaths.clear();heldPaths.clear();$('books').value=id;
    $('bookTitle').textContent=$('books').selectedOptions[0]?.text||'공부 노트';$('scrollPaper').scrollTop=0;say('노트 여는 중…');start();restoreDraft();
  }
  async function submit(change){
    const revision=(await api('/studio/write',change)).revision;
    if(change.book===book){
      const old=records.get(change.id);render({id:change.id,author:old?.author||me.id,name:old?.name||me.name,revision,content:change.content});
    }
    return revision;
  }
  function history(room){
    if(!histories.has(room))histories.set(room,{undo:[],redo:[]});
    return histories.get(room);
  }
  function remember(change,before,revision){
    const h=history(change.book),entry={id:change.id,before,after:change.content,revision};
    h.undo.push(entry);if(h.undo.length>150)h.undo.shift();h.redo.length=0;return entry;
  }
  async function saveDraftChange(target,content){
    const change={book:target.book,id:target.id,base:target.base,content},revision=await submit(change);
    if(revision!==target.base){
      if(!target.action)target.action=remember(change,target.original||null,revision);
      else{target.action.after=content;target.action.revision=revision;}
    }
    return revision;
  }
  async function flush(){
    if(flushing||retry||!queue.length)return;
    flushing=true;
    while(queue.length){
      const item=queue[0],{change}=item;
      try{
        if(change.base===null)change.base=item.createdRevision??(book===change.book?records.get(change.id)?.revision:undefined);
        const revision=await submit(change);
        for(const later of queue){if(later.change.book===change.book&&later.change.id===change.id&&later.change.base===null)later.createdRevision=revision;}
        remember(change,item.before,revision);
        queue.shift();
      }catch(e){
        if(failed(e)){queue.length=0;break;}
        if(e.status===409||e.status===403){queue.shift();say(e.message);continue;}
        retry=item;$('retry').hidden=false;say('필기가 대기 중이에요. 다시 저장을 눌러 주세요.');break;
      }
    }
    flushing=false;
  }
  function enqueue(change,before=null){
    queue.push({change,before});flush();
  }
  $('retry').onclick=()=>{retry=null;$('retry').hidden=true;flush();};
  const available=()=>{if(!busy&&!retry)return true;say(retry?'이전 필기를 먼저 다시 저장해 주세요.':'저장 중이에요.');return false;};
  function growDraft(){lastDraftWidth=draft.clientWidth;draft.style.height='0px';draft.style.height=(draft.scrollHeight+3)+'px';if(edit?.anchored)expandTo(edit.at[1]+Math.ceil(form.offsetHeight*960/(surface.clientWidth||960)));}
  function stash(){if(edit)try{sessionStorage.setItem(draftKey(),JSON.stringify({...edit,text:draft.value}));}catch{}}
  function restoreDraft(){
    let d;try{d=JSON.parse(sessionStorage.getItem(draftKey())||'null');}catch{}
    if(d?.book===book && typeof d.text==='string' && d.text.trim()){d.action=history(book).undo.find(a=>a.id===d.id&&a.revision===d.base);mountEditor(d,d.text,false);say('작성하던 문단을 복원했어요.');}
  }
  function closeEditor(discard){
    clearTimeout(autoTimer);
    if(!edit)return;
    const el=elements.get(edit.id);if(el)el.hidden=false;
    if(discard)sessionStorage.removeItem(draftKey());
    edit=null;composing=false;form.hidden=true;draft.value='';transmit({draft:null});
  }
  function mountEditor(data,text,focus){
    edit=data;setMode('text');draft.maxLength=edit.legacy?600:8000;
    const old=elements.get(edit.id);if(old)old.hidden=true;
    form.hidden=false;$('fontSize').value=edit.size||'';$('underlineText').setAttribute('aria-pressed',String(!!edit.underline));bold=!!edit.bold;alignment=edit.align||'left';$('boldText').setAttribute('aria-pressed',String(bold));$('textAlign').value=alignment;form.dataset.bold=String(bold);draft.style.textAlign=alignment;form.dataset.style=edit.style;$('paraStyle').value=edit.style;
    form.style.setProperty('--mark',colors[edit.color]);placeText(form,edit,edit.id);
    draft.value=text;$('editMsg').textContent='';$('copyDraft').hidden=true;growDraft();
    if(focus){draft.focus({preventScroll:true});if(!edit.anchored)form.scrollIntoView({block:'nearest'});}
  }
  async function openEditor(p,mark){
    if(!available())return;
    const room=book;
    if(edit){if(edit.id===mark?.id){draft.focus();return;}if(draft.value.trim()){await saveText(false);if(edit||book!==room||!active)return;}else closeEditor(true);}
    const c=mark?.content;
    mountEditor({book,id:mark?.id||crypto.randomUUID(),base:mark?.revision||0,original:c||null,at:c?.at||p,anchored:c?!!c.anchored||!c.layout:true,underline:c?.underline??($('underlineText').getAttribute('aria-pressed')==='true'),size:c?c.size:Number($('fontSize').value)||undefined,color:c?.color||color,
      bold:c?!!c.bold:bold,align:c?(c.align||'left'):alignment,style:c?.style||$('paraStyle').value,order:c?.order||Date.now(),legacy:Boolean(c && !c.layout)},c?.text||'',true);
    stash();
  }
  $('paraStyle').onchange=()=>{if(edit&&!edit.legacy){edit.style=$('paraStyle').value;form.dataset.style=edit.style;growDraft();stash();transmit({draft:previewDraft()});scheduleAuto();}};
  function contentNow(){
    const content={type:'text',color:edit.color,at:edit.at,text:draft.value};
    if(!edit.legacy)Object.assign(content,{layout:'paragraph',style:edit.style,order:edit.order,...(edit.anchored?{anchored:true}:{}),...(edit.size?{size:edit.size}:{}),...(edit.underline?{underline:true}:{}),bold:!!edit.bold,align:edit.align||'left'});
    return content;
  }
  function scheduleAuto(){
    clearTimeout(autoTimer);if(!edit||edit.conflict||composing||!draft.value.trim())return;
    autoTimer=setTimeout(autoSave,1300);
  }
  async function autoSave(){
    if(!edit||edit.conflict||!draft.value.trim()||composing)return;
    if(autoJob||busy){scheduleAuto();return;}
    const target=edit,content=contentNow();
    say('자동 저장 중…');
    autoJob=saveDraftChange(target,content).then(revision=>{
      if(edit!==target)return;target.base=revision;stash();say('자동 저장됨');
      if(JSON.stringify(contentNow())!==JSON.stringify(content))scheduleAuto();
    }).catch(e=>{
      if(edit!==target||failed(e))return;
      if(e.status===409){target.conflict=true;$('copyDraft').hidden=false;}
      $('editMsg').textContent=e.message;say('초안 보관 중');
    }).finally(()=>{autoJob=null;});
    await autoJob;
  }
  function applyFormat(){
    $('boldText').setAttribute('aria-pressed',String(bold));if(!edit||edit.legacy)return;
    edit.bold=bold;edit.align=alignment;edit.size=Number($('fontSize').value)||undefined;edit.underline=$('underlineText').getAttribute('aria-pressed')==='true';placeText(form,edit,edit.id);form.dataset.bold=String(bold);draft.style.textAlign=alignment;
    growDraft();stash();transmit({draft:previewDraft()});scheduleAuto();
  }
  $('fontSize').onchange=applyFormat;
  $('underlineText').onclick=()=>{$('underlineText').setAttribute('aria-pressed',String($('underlineText').getAttribute('aria-pressed')!=='true'));applyFormat();};
  $('boldText').onclick=()=>{bold=!bold;applyFormat();};
  $('textAlign').onchange=()=>{alignment=$('textAlign').value;applyFormat();};
  draft.oncompositionstart=()=>{composing=true;clearTimeout(autoTimer);};
  draft.oncompositionend=()=>{composing=false;scheduleAuto();};
  draft.oninput=()=>{growDraft();stash();transmit({draft:previewDraft()});scheduleAuto();};
  draft.onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='u'){e.preventDefault();$('underlineText').click();return;}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='b'){e.preventDefault();$('boldText').click();return;}if(!e.isComposing && e.key==='Enter' && (e.ctrlKey||e.metaKey)){e.preventDefault();saveText(false);}};
  async function saveText(copy){
    clearTimeout(autoTimer);if(autoJob)await autoJob;
    if(busy||!edit||!draft.value.trim())return;
    if(copy){const old=elements.get(edit.id);if(old)old.hidden=false;edit={...edit,id:crypto.randomUUID(),base:0,at:[edit.at[0],Math.min(1000000,edit.at[1]+Math.ceil((draft.offsetHeight+12)*960/surface.clientWidth))],legacy:false,action:null,original:null,order:Date.now()};}
    const saving=edit,content=contentNow();
    busy=true;$('saveEdit').disabled=true;draft.readOnly=true;say('저장 중…');
    try{await saveDraftChange(saving,content);if(edit===saving){closeEditor(true);say('저장됨');}else{sessionStorage.removeItem('giyeoum.draft.'+me.id+'.'+saving.book);}}
    catch(e){if(!failed(e)&&edit===saving){$('editMsg').textContent=e.message;$('copyDraft').hidden=e.status!==409;say('문단 저장 대기');}}
    finally{busy=false;$('saveEdit').disabled=false;draft.readOnly=false;}
  }
  form.onsubmit=e=>{e.preventDefault();saveText(false);};
  $('copyDraft').onclick=()=>saveText(true);$('cancelEdit').onclick=()=>{if(!busy)closeEditor(true);};
  $('printRoom').onclick=()=>window.print();
  $('backStudy').onclick=()=>{location.hash='';};
  function erasableMarks(){
    const marks=new Map(records);
    for(const {change} of queue){
      if(change.book===book)marks.set(change.id,{...change,revision:null,author:me.id});
    }
    return marks;
  }
  function hitStroke(e){
    const [x,y]=point(e),radius=8*960/(surface.clientWidth||960);
    for(const mark of [...erasableMarks().values()].reverse()){
      const c=mark.content;if(mark.author!==me.id||c?.type!=='pen'||erasing.ids.has(mark.id))continue;
      const pts=c.points,hit=radius+(c.width||3.5)*(c.brush?1.4:.5);
      for(let i=0;i<pts.length;i++){
        const [ax,ay]=pts[i],[bx,by]=pts[i+1]||pts[i],dx=bx-ax,dy=by-ay;
        const t=Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy||1)));
        if(Math.hypot(x-ax-t*dx,y-ay-t*dy)<=hit){
          erasing.ids.add(mark.id);(elements.get(mark.id)||pendingPaths.get(mark.id))?.classList.add('erasePreview');return;
        }
      }
    }
  }
  function finishErase(commit){
    if(!erasing)return;
    const ids=erasing.ids;erasing=null;
    for(const id of ids){
      (elements.get(id)||pendingPaths.get(id))?.classList.remove('erasePreview');
      const m=erasableMarks().get(id);if(commit&&m?.content)enqueue({book,id,base:m.revision,content:null},m.content);
    }
  }
  ink.onpointerdown=e=>{
    if(e.button!==0||!e.isPrimary||!available())return;
    if(mode==='erase'){ink.setPointerCapture(e.pointerId);erasing={pointer:e.pointerId,ids:new Set()};hitStroke(e);return;}
    if(!drawMode())return;
    e.preventDefault();ink.setPointerCapture(e.pointerId);
    const points=[point(e)],width=Number($('penWidth').value),brush=mode==='brush',path=penElement({color,points,width,brush});ink.append(path);drawing={points,path,color,width,brush,id:e.pointerId,mark:crypto.randomUUID()};transmit({cursor:points[0],pen:previewPen()});
  };
  surface.onpointermove=e=>{
    cursor=point(e);transmit({cursor});
    if(erasing?.pointer===e.pointerId)hitStroke(e);
    if(!drawing||drawing.id!==e.pointerId)return;
    const samples=e.getCoalescedEvents?.()||[];for(const ev of (samples.length?samples:[e])){
      const pts=drawing.points,last=pts.at(-1),p=point(ev);
      if(Math.hypot(last[0]-p[0],last[1]-p[1])<1)continue;
      if(pts.length>=1600)drawing.points=pts.filter((_,i)=>i%2===0);
      drawing.points.push(p);
    }
    drawing.path.setAttribute('d',strokeShape(drawing));transmit({pen:previewPen()});
  };
  ink.onpointerup=e=>{
    if(erasing?.pointer===e.pointerId){hitStroke(e);finishErase(true);return;}
    if(!drawing||e.pointerId!==drawing.id)return;
    const {points,color:used,width,brush,mark:id,path}=drawing;
    const end=point(e);if(points.length<1600&&end.some((v,i)=>v!==points.at(-1)[i]))points.push(end);
    const content={type:'pen',points,color:used,width,...(brush?{brush:true}:{})};
    paintPath(path,content);pendingPaths.set(id,path);
    delete outgoing.pen;
    if(live&&socket?.readyState===1)socket.send(JSON.stringify({ended:id,pen:content}));
    drawing=null;
    enqueue({book,id,base:0,content});
  };
  ink.onpointercancel=()=>{clearStroke();finishErase(false);};surface.onpointerleave=()=>{cursor=null;transmit({cursor:null});};
  ink.onclick=e=>{if(mode==='text')openEditor(point(e));};
  ink.onkeydown=e=>{
    if(e.key!=='Enter'&&e.key!==' ')return;
    e.preventDefault();setMode('text');
    const r=surface.getBoundingClientRect(),v=$('scrollPaper').getBoundingClientRect();
    let y=Math.max(24,(v.top-r.top)*960/r.width+24);
    for(const el of elements.values()){
      const bottom=el.getBoundingClientRect().bottom;
      y=Math.max(y,(bottom-r.top)*960/r.width+32);
    }
    const pos=[Math.min(920,Math.max(24,Math.round((v.left-r.left)*960/r.width+24))),Math.min(1000000,Math.ceil(y))];
    expandTo(pos[1]);openEditor(pos);
    if(r.top+pos[1]*r.width/960>v.bottom-90)form.scrollIntoView({block:'center'});
  };
  async function stepHistory(reverse){
    if(busy||edit||retry)return;
    const room=book;
    const h=history(room),from=reverse?h.undo:h.redo,to=reverse?h.redo:h.undo;
    busy=true;
    try{
      while(flushing)await new Promise(resolve=>setTimeout(resolve,15));
      if(retry||book!==room)return;
      if(reverse&&!from.length&&!h.redo.length){
        const m=[...records.values()].filter(m=>m.content&&m.author===me.id).sort((a,b)=>b.revision-a.revision)[0];
        if(m)from.push({id:m.id,before:null,after:m.content,revision:m.revision});
      }
      const action=from.at(-1);if(!action){say(reverse?'되돌릴 작업이 없어요.':'다시 실행할 작업이 없어요.');return;}
      const revision=await submit({book:room,id:action.id,base:action.revision,content:reverse?action.before:action.after});
      from.pop();
      const next=from.findLast(a=>a.id===action.id);if(next)next.revision=revision;
      action.revision=revision;to.push(action);say(reverse?'되돌렸어요.':'다시 실행했어요.');
    }catch(e){if(!failed(e))say(e.message);}
    finally{busy=false;}
  }
  $('undo').onclick=()=>stepHistory(true);$('redo').onclick=()=>stepHistory(false);
  document.addEventListener('keydown',e=>{
    if(!active||e.target.closest('input,textarea,select,[contenteditable=true]')||!(e.ctrlKey||e.metaKey)||e.altKey)return;
    const k=e.key.toLowerCase();if(k!=='z'&&k!=='y')return;
    e.preventDefault();stepHistory(k==='z'&&!e.shiftKey);
  });
  const viewport=$('scrollPaper'),fingers=new Map();
  let scale=1,gesture=null,drag=null,noClickUntil=0;
  function zoomTo(value,x,y,anchor){
    const box=viewport.getBoundingClientRect(),paperRect=surface.getBoundingClientRect();
    const rx=anchor?.[0]??((x-paperRect.left)/paperRect.width),ry=anchor?.[1]??((y-paperRect.top)/paperRect.width);
    scale=Math.max(.6,Math.min(3,value));surface.style.width=(scale*100)+'%';fitInk();
    viewport.scrollLeft=rx*surface.clientWidth-(x-box.left);
    viewport.scrollTop=ry*surface.clientWidth-(y-box.top);
    $('zoom').querySelector('span').textContent=Math.round(scale*100)+'%';$('zoom').setAttribute('aria-pressed',String(Math.abs(scale-1)>.005));
  }
  function zoomCenter(z){const b=viewport.getBoundingClientRect();zoomTo(z,b.left+b.width/2,b.top+b.height/2);}
  $('zoom').onclick=()=>zoomCenter(Math.abs(scale-1)<.005?1.5:1);
  viewport.addEventListener('wheel',e=>{
    if(!active)return;
    const unit=e.deltaMode===1?16:e.deltaMode===2?viewport.clientHeight:1;
    if(e.ctrlKey||e.metaKey){e.preventDefault();zoomTo(scale*Math.exp(-Math.max(-180,Math.min(180,e.deltaY*unit))*.006),e.clientX,e.clientY);}
    else if(e.shiftKey){e.preventDefault();viewport.scrollLeft+=(e.deltaX||e.deltaY)*unit;}
  },{passive:false});
  document.addEventListener('keydown',e=>{
    if(!active||!(e.ctrlKey||e.metaKey)||!['+','=','-','0'].includes(e.key))return;
    e.preventDefault();zoomCenter(e.key==='0'?1:scale*(e.key==='-'?1/1.2:1.2));
  });
  function pair(){
    const [a,b]=fingers.values();return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
  }
  function grip(id){try{surface.setPointerCapture(id);}catch{}}
  surface.addEventListener('pointerdown',e=>{
    if(e.target.closest('#editor'))return;
    if(!fingers.size)noClickUntil=0;
    if(e.pointerType==='touch'){
      fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});
      if(fingers.size>=2){
        clearStroke();finishErase(false);drag=null;const p=pair(),r=surface.getBoundingClientRect();
        gesture={scale,distance:p.distance,anchor:[(p.x-r.left)/r.width,(p.y-r.top)/r.width]};
        for(const id of fingers.keys())grip(id);
        e.preventDefault();e.stopImmediatePropagation();return;
      }
    }
    if(mode==='pan'||(e.pointerType==='touch'&&mode==='text')){
      drag={id:e.pointerId,x:e.clientX,y:e.clientY,left:viewport.scrollLeft,top:viewport.scrollTop,moved:false};
      if(mode==='pan'){grip(e.pointerId);surface.classList.add('dragging');}
    }
  },true);
  surface.addEventListener('pointermove',e=>{
    if(fingers.has(e.pointerId))fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(gesture&&fingers.size>=2){
      const p=pair();zoomTo(gesture.scale*p.distance/gesture.distance,p.x,p.y,gesture.anchor);
      e.preventDefault();e.stopImmediatePropagation();return;
    }
    if(drag?.id===e.pointerId){
      const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
      if(Math.abs(dx)+Math.abs(dy)>5)drag.moved=true;
      if(drag.moved){grip(e.pointerId);viewport.scrollLeft=drag.left-dx;viewport.scrollTop=drag.top-dy;e.preventDefault();}
    }
  },true);
  function releaseGesture(e){
    fingers.delete(e.pointerId);
    if(gesture){if(fingers.size<2)gesture=null;noClickUntil=performance.now()+350;e.stopImmediatePropagation();}
    if(drag?.id===e.pointerId){if(drag.moved)noClickUntil=performance.now()+350;drag=null;surface.classList.remove('dragging');}
  }
  surface.addEventListener('pointerup',releaseGesture,true);surface.addEventListener('pointercancel',releaseGesture,true);
  surface.addEventListener('click',e=>{if(performance.now()<noClickUntil){e.preventDefault();e.stopImmediatePropagation();}},true);
  $('books').onchange=e=>{if(available())selectBook(e.target.value);else e.target.value=book;};
  function beginRoom(title='',topic=''){if(!available())return;$('bookTopic').value=topic;$('bookName').value=title;$('bookMsg').textContent='';$('createBook').showModal();$('bookName').focus();}
  $('newBook').onclick=()=>beginRoom();
  $('cancelBook').onclick=()=>$('createBook').close();
  let creating;
  $('bookForm').onsubmit=async e=>{
    e.preventDefault();if(busy)return;const title=$('bookName').value.trim();if(!title)return;
    if(!creating||creating.title!==title||creating.topic!==$('bookTopic').value)creating={id:crypto.randomUUID(),title,topic:$('bookTopic').value};
    busy=true;
    try{const {id}=await api('/studio/create',creating);$('createBook').close();creating=null;onCreated(id);}
    catch(err){if(!failed(err))$('bookMsg').textContent=err.message;}
    finally{busy=false;}
  };
  document.addEventListener('visibilitychange',()=>{if(active&&!document.hidden){stop();start();restoreDraft();}});
  function clearPrivate(){
    stop();
    for(const k of Object.keys(sessionStorage))if(k.startsWith('giyeoum.draft.'+me.id+'.'))sessionStorage.removeItem(k);
    sheetText.append(form);sheetText.querySelectorAll('.docPara').forEach(n=>n.remove());cards.replaceChildren();ink.replaceChildren();records.clear();elements.clear();pendingPaths.clear();heldPaths.clear();histories.clear();queue.length=0;retry=null;book=null;
  }
  return {stop,selectBook,updateBooks,beginRoom,clearPrivate};
}
