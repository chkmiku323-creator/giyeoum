import {createStudio} from './studio.js';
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
  set('session',data.session);location.replace('./');
}
let studio,guideLoaded=false;
function fail(e){
  if(e.status===401){
    clear('session');studio?.stop();
    if($('workspace')){for(const d of document.querySelectorAll('dialog[open]'))d.close();$('workspace').hidden=true;$('bar').hidden=true;$('gate').hidden=false;$('note').removeAttribute('srcdoc');$('cards').replaceChildren();$('ink').replaceChildren();}
  }
  const dest=$('progress')||($('admin')?.open?$('feedback'):(!$('workspace')?.hidden?$('guideMsg'):$('message')));if(dest)dest.textContent=e.message;
}
const run=fn=>async e=>{e?.preventDefault();try{await fn(e);}catch(err){fail(err);}};
async function openGuide(){
  studio?.stop();$('board').hidden=true;$('guide').hidden=false;
  $('openGuide').setAttribute('aria-pressed','true');$('openBoard').setAttribute('aria-pressed','false');
  if(guideLoaded)return;
  $('guideMsg').textContent='규정 자료를 불러오는 중이에요.';
  try{
    const file=await fetch('./note.json',{cache:'no-store'});
    if(!file.ok)throw Error('규정 파일을 읽지 못했어요. 규정 공부를 눌러 다시 시도해 주세요.');
    const data=await api('/note',await file.json());
    const frame=$('note');
    const theme='<style>body{background:#f7f9fc;color:#182334}.hero,.paper,.rail,.metric{border-radius:18px}.hero{background:#eaf3ff;color:#183e6b}.hero h1,.hero h1 span,.edition,.brand,.rail-title{color:#174d95}.hero p{color:#465e7d}.primary,.brandmark,.cover{background:#1769e8;color:white}.actions .primary,.actions .primary:visited{background:#1769e8;color:white}.secondary,.navlink[aria-current=page]{background:#e8f2ff;color:#115cbb}.hero .edition{color:#174d95}.hero .orb{opacity:.25}a{color:#1664c0}.mast{border:0}.mastin{height:54px}.brandmark{border-radius:10px}</style>';
    frame.srcdoc=data.html.replace(/<head>/i,'<head><base href="about:srcdoc">').replace('</head>',theme+'</head>').replace(/<a href="https:\/\//g,'<a target="_blank" rel="noopener noreferrer" href="https://');
    guideLoaded=true;frame.hidden=false;$('guideMsg').textContent='';
  }catch(e){if(e.status===401){fail(e);return;}$('guideMsg').textContent=e.message;if(e.data?.setup&&e.data.admin){$('setup').open=true;await openAdmin();}}
}
async function list(){
  const {members}=await api('/members');$('members').replaceChildren();
  if(!members.length){$('members').textContent='현재 관리자만 입장할 수 있어요.';return;}
  for(const id of members){const li=document.createElement('li'),b=document.createElement('button');li.textContent=id;b.textContent='허용 취소';b.onclick=run(async()=>{await api('/remove',{id});await list();});li.append(b);$('members').append(li);}
}
async function openAdmin(){if(!$('admin').open)$('admin').showModal();await list();}
function openBoard(){
  $('guide').hidden=true;$('board').hidden=false;$('openBoard').setAttribute('aria-pressed','true');$('openGuide').setAttribute('aria-pressed','false');studio.start();
}
async function enter(){
  const {me,admin,books}=await api('/studio/meta');
  $('identity').textContent=me.name;$('identity').title='@'+me.username;$('bar').hidden=false;$('manage').hidden=!admin;$('gate').hidden=true;$('workspace').hidden=false;
  studio=createStudio(api,me,fail);studio.updateBooks(books);openBoard();
}
if($('progress'))callback().catch(fail);
else{
  $('login').onclick=run(login);$('openBoard').onclick=openBoard;$('openGuide').onclick=run(openGuide);
  $('manage').onclick=run(openAdmin);$('closeadmin').onclick=()=>$('admin').close();
  $('add').onsubmit=run(async()=>{await api('/allow',{id:$('member').value.trim()});$('member').value='';await list();});
  $('install').onclick=run(async()=>{const f=$('keyfile').files[0];if(!f||f.size>2000)throw Error('관리자용 최초설정 JSON 파일을 선택해 주세요.');await api('/setup',JSON.parse(await f.text()));$('keyfile').value='';$('admin').close();guideLoaded=false;await openGuide();});
  $('logout').onclick=run(async()=>{studio?.stop();try{await api('/logout');}finally{clear('session');location.replace('./');}});
  if(get('session'))enter().catch(fail);
}
