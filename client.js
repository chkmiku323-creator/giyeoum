import {createStudio} from './studio.js?v=ink2';
import {serverOrigin,clientId,callbackUrl} from './server-config.js';
const $=id=>document.getElementById(id);
const prefix='giyeoum.study.';
const get=k=>sessionStorage.getItem(prefix+k);
const set=(k,v)=>sessionStorage.setItem(prefix+k,v);
const clear=k=>sessionStorage.removeItem(prefix+k);
const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const random=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
function origin(){
  if(!serverOrigin)throw Error('인증 서버 주소를 설정한 뒤 입장할 수 있어요.');
  const u=new URL(serverOrigin);if(u.protocol!=='https:')throw Error('인증 서버의 HTTPS 주소를 확인해 주세요.');
  return u.origin;
}
async function api(path,body={}){
  const headers={'Content-Type':'application/json'};
  if(get('session')&&path!=='/session') headers.Authorization='Bearer '+get('session');
  const r=await fetch(origin()+path,{method:'POST',headers,body:JSON.stringify(body),credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});
  const data=await r.json();
  if(!r.ok){const e=Error(data.error||'요청을 처리할 수 없어요.');e.status=r.status;e.data=data;throw e;}
  return data;
}
async function login(){
  origin();
  if(/^#room=[a-f0-9-]{36}$/.test(location.hash))set('inviteReturn',location.hash);else clear('inviteReturn');
  const verifier=random(),state=random();
  set('flow',JSON.stringify({verifier,state,time:Date.now()}));
  const code_challenge=b64(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier)));
  const params=new URLSearchParams({client_id:clientId,scope:'identify',response_type:'code',redirect_uri:callbackUrl,state,code_challenge,code_challenge_method:'S256'});
  location.assign('https://discord.com/oauth2/authorize?'+params);
}
async function callback(){
  const p=new URLSearchParams(location.search);
  history.replaceState(null,'',location.pathname);
  const flow=JSON.parse(get('flow')||'null');clear('flow');
  if(!flow||p.get('error')||!p.get('code')||p.get('state')!==flow.state||Date.now()-flow.time>600000||(p.has('iss')&&p.get('iss')!=='https://discord.com'))throw Error('인증이 취소되었거나 만료됐어요. 입장 화면에서 다시 시작해 주세요.');
  const data=await api('/session',{code:p.get('code'),verifier:flow.verifier});
  set('session',data.session);const target=get('inviteReturn')||'';clear('inviteReturn');location.replace('./'+target);
}
let studio,guideLoaded=false,roomId=null,routeVersion=0;
const subjects={exam:'시험 안내',num:'숫자 암기표',guide:'커뮤니티 규칙',staff:'운영팀 규정',teams:'조직도와 부서',meet:'회의와 건의',shop:'기코인·상점·인증',quiz:'셀프 테스트'};
function showTopic(){const id=location.hash.slice(7);if(location.hash.startsWith('#guide=')&&Object.hasOwn(subjects,id))$('note').contentWindow?.postMessage({type:'study:read',id},'*');}
const fontUrl='https://cdn.jsdelivr.net/npm/pretendard@1.3.9/dist/web/variable/woff2/PretendardVariable.woff2';
function fail(e){
  if(e.status===401){
    clear('session');studio?.clearPrivate();
    if($('workspace')){for(const d of document.querySelectorAll('dialog[open]'))d.close();$('workspace').hidden=true;$('bar').hidden=true;$('gate').hidden=false;$('note').removeAttribute('srcdoc');$('cards').replaceChildren();$('ink').replaceChildren();}
  }
  const dest=$('progress')||($('admin')?.open?$('feedback'):(!$('workspace')?.hidden?($('rooms')&&!$('rooms').hidden?$('roomMsg'):$('guideMsg')):$('message')));if(dest)dest.textContent=e.message;
}
const run=fn=>async e=>{e?.preventDefault();try{await fn(e);}catch(err){fail(err);}};
async function openGuide(){
  studio?.stop();$('rooms').hidden=true;$('board').hidden=true;$('guide').hidden=false;
  $('openGuide').setAttribute('aria-pressed','true');$('openBoard').setAttribute('aria-pressed','false');
  if(guideLoaded){showTopic();return;}
  $('guideMsg').textContent='규정 자료를 불러오는 중이에요.';
  try{
    const file=await fetch('./note.json',{cache:'no-store'});
    if(!file.ok)throw Error('규정 파일을 읽지 못했어요. 규정 공부를 눌러 다시 시도해 주세요.');
    const data=await api('/note',await file.json());
    const frame=$('note');
    const theme='<style>body{background:#f7f9fc;color:#182334}.hero,.paper,.rail,.metric{border-radius:18px}.hero{background:#eaf3ff;color:#183e6b}.hero h1,.hero h1 span,.edition,.brand,.rail-title{color:#174d95}.hero p{color:#465e7d}.primary,.brandmark,.cover{background:#1769e8;color:white}.actions .primary,.actions .primary:visited{background:#1769e8;color:white}.secondary,.navlink[aria-current=page]{background:#e8f2ff;color:#115cbb}.hero .edition{color:#174d95}.hero .orb{opacity:.25}a{color:#1664c0}.mast{border:0}.mastin{height:54px}.brandmark{border-radius:10px}</style>';
    const doc=new DOMParser().parseFromString(data.html,'text/html');
    const readerIcons={'.brandmark svg':'book-open','#finder svg':'search','#print svg':'printer','.actions .primary svg':'book-open','.actions .secondary svg':'list-checks','.rail-title svg':'library','.mnav label svg':'menu','.navlink[href="#guide"] svg':'shield-check','.navlink[href="#quiz"] svg':'list-checks'};
    for(const [selector,name] of Object.entries(readerIcons)){
      const paths=$('ic-'+name);
      if(paths)for(const svg of doc.querySelectorAll(selector)){svg.innerHTML=paths.innerHTML;svg.setAttribute('viewBox','0 0 24 24');}
    }
    const group=doc.querySelector('.headtools');
    if(group){
      const create=doc.createElement('button');create.id='withFriends';create.type='button';create.title='읽고 있는 단원으로 필기방 만들기';
      create.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true">'+$('ic-notebook-pen').innerHTML+'</svg> 함께 필기';group.prepend(create);
      const relay=doc.createElement('script');
      relay.textContent="document.getElementById('withFriends').onclick=()=>parent.postMessage({type:'study:create',id:document.getElementById('topic').value},'*');window.addEventListener('message',e=>{if(e.source===parent&&e.data?.type==='study:read'&&Array.from(document.querySelectorAll('.chapter')).some(c=>c.id===e.data.id)){location.hash=e.data.id;}});parent.postMessage({type:'study:ready'},'*');";
      doc.body.append(relay);
    }
    const readerStyle=doc.createElement('style');
    readerStyle.textContent='@font-face{font-family:StudyPretendard;src:url("'+fontUrl+'") format("woff2");font-weight:100 900;font-display:swap}body,button,input,select,summary{font-family:StudyPretendard,"Malgun Gothic",sans-serif}.hero h1{letter-spacing:-.065em}.paper{line-height:1.82}.brandtype,.edition{letter-spacing:.02em}';
    doc.head.append(readerStyle);
    frame.srcdoc=('<!doctype html>'+doc.documentElement.outerHTML).replace(/<head>/i,'<head><base href="about:srcdoc">').replace('</head>',theme+'</head>').replace(/<a href="https:\/\//g,'<a target="_blank" rel="noopener noreferrer" href="https://');
    guideLoaded=true;frame.hidden=false;$('guideMsg').textContent='';
  }catch(e){if(e.status===401){fail(e);return;}$('guideMsg').textContent=e.message;if(e.data?.setup&&e.data.admin){$('guideMsg').textContent+=' 허용 목록에서 최초 설정을 열 수 있어요.';}}
}
async function list(){
  const {members}=await api('/members');$('members').replaceChildren();
  if(!members.length){$('members').textContent='현재 관리자만 입장할 수 있어요.';return;}
  for(const id of members){const li=document.createElement('li'),b=document.createElement('button');li.textContent=id;b.textContent='허용 취소';b.onclick=run(async()=>{await api('/remove',{id});await list();});li.append(b);$('members').append(li);}
}
async function openAdmin(){if(!$('admin').open)$('admin').showModal();await list();}
function icon(name){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),use=document.createElementNS(svg.namespaceURI,'use');
  svg.setAttribute('class','uiIcon');svg.setAttribute('aria-hidden','true');use.setAttribute('href','#ic-'+name);svg.append(use);return svg;
}
function go(hash){if(location.hash===hash)route().catch(fail);else location.hash=hash;}
function roomUrl(id){return '#room='+id;}
function drawRooms(data){
  studio.updateBooks(data.books);
  $('inviteCount').textContent=data.invites.length;$('inviteCount').hidden=!data.invites.length;
  const list=$('roomList');list.replaceChildren();
  for(const b of data.books){
    const button=document.createElement('button');button.className='roomCard';
    const text=document.createElement('span'),title=document.createElement('strong'),detail=document.createElement('small');
    title.textContent=b.title;detail.textContent=!b.host?'이전 공동 노트 · 기존 사이트 멤버 공개':b.host===data.me.id?'내가 만든 방':'초대받은 방';
    text.append(title,detail);button.append(icon('notebook-pen'),text,icon('chevron-right'));button.onclick=()=>go(roomUrl(b.id));list.append(button);
  }
  if(!data.books.length){const empty=document.createElement('p');empty.className='empty';empty.textContent='아직 참여한 방이 없어요. 방을 만들거나 친구의 초대를 수락하세요.';list.append(empty);}
  const inbox=$('invitations');inbox.replaceChildren();
  if(data.invites.length){
    const h=document.createElement('h2');h.textContent='받은 초대';inbox.append(h);
    for(const inv of data.invites){
      const row=document.createElement('div'),info=document.createElement('span'),join=document.createElement('button'),decline=document.createElement('button');
      row.className='inviteRow';info.textContent=(inv.name||'방장')+'님의 초대 · '+inv.title;join.className='primary';join.textContent='수락';decline.textContent='거절';
      const respond=async yes=>{try{await api(yes?'/studio/accept':'/studio/decline',{book:inv.id});if(yes)go(roomUrl(inv.id));else await route();}catch(e){$('roomMsg').textContent=e.message;}};
      join.onclick=()=>respond(true);decline.onclick=()=>respond(false);row.append(icon('mail'),info,join,decline);inbox.append(row);
    }
  }
}
async function route(){
  const turn=++routeVersion,hash=location.hash,id=hash.startsWith('#room=')?hash.slice(6):null;
  if(hash!=='#rooms'&&!id){roomId=null;await openGuide();return;}
  studio.stop();roomId=null;$('board').hidden=true;$('guide').hidden=true;$('rooms').hidden=false;
  $('openBoard').setAttribute('aria-pressed','true');$('openGuide').setAttribute('aria-pressed','false');$('roomMsg').textContent='';
  const data=await api('/studio/meta');if(turn!==routeVersion)return;
  drawRooms(data);const entry=data.books.find(b=>b.id===id);
  if(!entry){if(id)$('roomMsg').textContent=data.invites.some(i=>i.id===id)?'아래에서 초대를 수락하면 필기방이 열려요.':'접근할 수 없는 방이에요. 방장에게 초대를 요청해 주세요.';return;}
  roomId=id;$('rooms').hidden=true;$('board').hidden=false;$('shareMsg').textContent='';
  $('roomTopic').hidden=!entry.topic;$('roomTopic').onclick=()=>go('#guide='+entry.topic);
  $('inviteFriend').hidden=entry.host!==data.me.id;$('books').value=id;studio.selectBook(id);
}
async function enter(){
  const data=await api('/studio/meta'),{me,admin}=data;
  $('identity').textContent=me.name;$('identity').title='@'+me.username;$('bar').hidden=false;$('manage').hidden=!admin;$('gate').hidden=true;$('workspace').hidden=false;
  studio=createStudio(api,me,fail,id=>go(roomUrl(id)));drawRooms(data);
  window.addEventListener('message',e=>{
    if(e.source!==$('note').contentWindow||$('guide').hidden)return;
    if(e.data?.type==='study:ready')showTopic();
    if(e.data?.type==='study:create'&&Object.hasOwn(subjects,e.data.id))studio.beginRoom(subjects[e.data.id]+' 복습',e.data.id);
  });
  window.addEventListener('hashchange',()=>route().catch(fail));
  setInterval(async()=>{if(document.hidden||!get('session')||roomId)return;const turn=routeVersion;try{const fresh=await api('/studio/meta');if(turn===routeVersion)drawRooms(fresh);}catch(e){if(e.status===401)fail(e);}},12000);
  await route();
}
if($('progress'))callback().catch(fail);
else{
  $('login').onclick=run(login);$('openBoard').onclick=()=>go('#rooms');$('openGuide').onclick=()=>go('');$('allRooms').onclick=()=>go('#rooms');
  $('inviteFriend').onclick=()=>{$('guestId').value='';$('inviteMsg').textContent='';$('inviteDialog').showModal();$('guestId').focus();};
  $('closeInvite').onclick=()=>$('inviteDialog').close();
  $('inviteForm').onsubmit=async e=>{e.preventDefault();try{await api('/studio/invite',{book:roomId,guest:$('guestId').value.trim()});$('inviteMsg').textContent='초대를 보냈어요. 친구가 필기방에서 수락할 수 있어요.';}catch(err){$('inviteMsg').textContent=err.message;}};
  $('shareRoom').onclick=async()=>{try{await navigator.clipboard.writeText(location.href);$('shareMsg').textContent='방 링크를 복사했어요.';}catch{$('shareMsg').textContent='주소창의 방 링크를 복사해 주세요.';}};
  $('manage').onclick=run(openAdmin);$('closeadmin').onclick=()=>$('admin').close();
  $('add').onsubmit=run(async()=>{await api('/allow',{id:$('member').value.trim()});$('member').value='';await list();});
  $('install').onclick=run(async()=>{const f=$('keyfile').files[0];if(!f||f.size>2000)throw Error('관리자용 최초설정 JSON 파일을 선택해 주세요.');await api('/setup',JSON.parse(await f.text()));$('keyfile').value='';$('admin').close();guideLoaded=false;await openGuide();});
  $('logout').onclick=run(async()=>{studio?.clearPrivate();try{await api('/logout');}finally{clear('session');location.replace('./');}});
  if(get('session'))enter().catch(fail);
}
