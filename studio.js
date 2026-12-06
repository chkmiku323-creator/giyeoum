const $=id=>document.getElementById(id);
const colors={blue:'#1769e8',ink:'#25374b',green:'#11825b',coral:'#bf483b'};
const labels={blue:'파랑',ink:'먹색',green:'초록',coral:'다홍'};
const svgNS='http://www.w3.org/2000/svg';

export function createStudio(api,me,onDenied,onCreated){
  let book=null, since=0, generation=0, timer, active=false, mode='pen', color='blue',cursor=null;
  let drawing=null,edit=null,retry=null,busy=false,metaTime=0;
  const records=new Map();
  const elements=new Map();
  const surface=$('paper'), ink=$('ink'), cards=$('cards'), status=$('sync');
  const say=t=>{status.textContent=t;};
  const point=e=>{const r=surface.getBoundingClientRect();return [Math.max(0,Math.min(960,Math.round((e.clientX-r.left)*960/r.width))),Math.max(0,Math.min(1320,Math.round((e.clientY-r.top)*1320/r.height)))];};
  function setMode(next){
    mode=next;surface.dataset.mode=mode;
    for(const [id,key] of [['pen','pen'],['typing','text'],['pan','pan']])$(id).setAttribute('aria-pressed',String(mode===key));
    $('hint').textContent={pen:'드래그해서 쓰고, 이동 도구로 용지를 스크롤하세요.',text:'빈 곳을 눌러 쓰거나 기존 글자를 눌러 수정하세요.',pan:'용지를 스크롤해 다른 부분을 확인하세요.'}[mode];
  }
  function chooseColor(next){color=next;for(const b of $('colors').children)b.setAttribute('aria-pressed',String(b.dataset.color===color));}
  for(const [key,hex] of Object.entries(colors)){
    const b=document.createElement('button');b.dataset.color=key;b.title=labels[key];b.setAttribute('aria-label',labels[key]);b.style.setProperty('--swatch',hex);b.append(document.createElement('i'));b.onclick=()=>chooseColor(key);$('colors').append(b);
  }
  for(const [id,k] of [['pen','pen'],['typing','text'],['pan','pan']])$(id).onclick=()=>setMode(k);
  chooseColor(color);setMode(mode);
  function pathFor(points){
    if(points.length===1)return 'M'+points[0].join(' ')+'l.1 .1';
    return 'M'+points.map(p=>p.join(' ')).join(' L');
  }
  function penElement(c){
    const p=document.createElementNS(svgNS,'path');p.setAttribute('fill','none');p.setAttribute('stroke',colors[c.color]);
    p.setAttribute('stroke-width','3.5');p.setAttribute('stroke-linecap','round');p.setAttribute('stroke-linejoin','round');p.setAttribute('d',pathFor(c.points));return p;
  }
  function at(el,p){el.style.left=(p[0]/960*100)+'%';el.style.top=(p[1]/1320*100)+'%';}
  function render(mark){
    const prev=records.get(mark.id);
    if(prev && prev.revision>=mark.revision)return;
    elements.get(mark.id)?.remove();elements.delete(mark.id);records.set(mark.id,mark);
    if(!mark.content)return;
    let el;
    if(mark.content.type==='pen'){el=penElement(mark.content);ink.append(el);}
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
      peers(data.people);
      if(!busy&&!retry)say('동기화됨');
      if(data.version>since)delay=0;
      if(Date.now()-metaTime>15000){
        const {books}=await api('/studio/meta');if(g!==generation)return;
        updateBooks(books);metaTime=Date.now();
      }
    }catch(e){if(g!==generation||failed(e))return;peers([]);say('연결 확인 중 · 다시 연결할게요');delay=3500;}
    if(active&&g===generation)timer=setTimeout(()=>poll(g),document.hidden?10000:delay);
  }
  function clearStroke(){if(drawing){drawing.path.remove();drawing=null;}}
  function stop(){active=false;generation++;clearTimeout(timer);cursor=null;clearStroke();peers([]);}
  function start(){if(active||!book)return;active=true;poll(++generation);}
  function selectBook(id){
    stop();book=id;since=0;metaTime=0;records.clear();elements.clear();ink.replaceChildren();cards.replaceChildren();$('books').value=id;
    $('bookTitle').textContent=$('books').selectedOptions[0]?.text||'공부 노트';$('scrollPaper').scrollTop=0;say('노트 여는 중…');start();
  }
  async function submit(change){
    const revision=(await api('/studio/write',change)).revision;
    if(change.book===book){
      const old=records.get(change.id);render({id:change.id,author:old?.author||me.id,name:old?.name||me.name,revision,content:change.content});
    }
  }
  async function persist(change){
    busy=true;say('저장 중…');
    try{await submit(change);retry=null;$('retry').hidden=true;say('저장됨');}
    catch(e){if(!failed(e)){retry=change;$('retry').hidden=false;say(e.message||'저장하지 못했어요.');}}
    finally{busy=false;}
  }
  $('retry').onclick=()=>{if(retry&&!busy)persist(retry);};
  const available=()=>{if(!busy&&!retry)return true;say(retry?'이전 필기를 먼저 다시 저장해 주세요.':'저장 중이에요.');return false;};
  function openEditor(p,mark){
    if(!available())return;
    const pos=[Math.min(p[0],720),Math.min(p[1],1080)];
    edit={book,id:mark?.id||crypto.randomUUID(),base:mark?.revision||0,at:mark?.content.at||pos,color:mark?.content.color||color};
    $('draft').value=mark?.content.text||'';$('editMsg').textContent='';$('copyDraft').hidden=true;
    $('editor').showModal();$('draft').focus();
  }
  async function saveText(copy){
    if(busy||!edit||!$('draft').value.trim())return;
    if(copy){edit={...edit,id:crypto.randomUUID(),base:0,at:[Math.min(edit.at[0]+12,720),Math.min(edit.at[1]+24,1080)]};}
    busy=true;$('saveEdit').disabled=true;say('저장 중…');
    try{await submit({book:edit.book,id:edit.id,base:edit.base,content:{type:'text',color:edit.color,at:edit.at,text:$('draft').value.trim()}});$('editor').close();say('저장됨');}
    catch(e){if(!failed(e)){$('editMsg').textContent=e.message;$('copyDraft').hidden=e.status!==409;say('메모 저장 대기');}}
    finally{busy=false;$('saveEdit').disabled=false;}
  }
  $('editForm').onsubmit=e=>{e.preventDefault();saveText(false);};
  $('copyDraft').onclick=()=>saveText(true);$('cancelEdit').onclick=()=>$('editor').close();
  ink.onpointerdown=e=>{
    if(e.button!==0||!e.isPrimary||!available()||mode!=='pen')return;
    e.preventDefault();ink.setPointerCapture(e.pointerId);
    const points=[point(e)],path=penElement({color,points});ink.append(path);drawing={points,path,color,id:e.pointerId};
  };
  surface.onpointermove=e=>{
    cursor=point(e);
    if(!drawing||drawing.id!==e.pointerId)return;
    const pts=drawing.points,last=pts[pts.length-1];
    if(Math.hypot(last[0]-cursor[0],last[1]-cursor[1])<2)return;
    if(pts.length>=1600)drawing.points=pts.filter((_,i)=>i%2===0);
    drawing.points.push(cursor);drawing.path.setAttribute('d',pathFor(drawing.points));
  };
  ink.onpointerup=e=>{
    if(!drawing||e.pointerId!==drawing.id)return;
    const {points,color:used}=drawing;clearStroke();
    persist({book,id:crypto.randomUUID(),base:0,content:{type:'pen',points,color:used}});
  };
  ink.onpointercancel=clearStroke;surface.onpointerleave=()=>{cursor=null;};
  ink.onclick=e=>{if(mode==='text')openEditor(point(e));};
  ink.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setMode('text');openEditor([48,48]);}};
  $('undo').onclick=()=>{
    if(!available())return;
    const own=[...records.values()].filter(m=>m.content&&m.author===me.id).sort((a,b)=>b.revision-a.revision)[0];
    if(own)persist({book,id:own.id,base:own.revision,content:null});else say('지울 내 필기가 없어요.');
  };
  $('zoom').onclick=()=>{const on=$('scrollPaper').classList.toggle('zoomed');$('zoom').setAttribute('aria-pressed',String(on));$('zoom').querySelector('span').textContent=on?'맞춤':'확대';};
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
  document.addEventListener('visibilitychange',()=>{if(active&&!document.hidden){stop();start();}});
  return {stop,selectBook,updateBooks,beginRoom};
}
