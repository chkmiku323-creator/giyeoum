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
function showAdminAccess(admin){$('bar').hidden=false;$('manage').hidden=!admin;}
async function loadNote(){
  const r=await fetch('./note.json',{cache:'no-store'});
  if(!r.ok)throw Error('GitHub의 노트 파일을 읽지 못했어요.');
  const data=await api('/note',await r.json());
  showAdminAccess(data.admin);$('gate').hidden=true;
  const frame=$('note');
  frame.srcdoc=data.html.replace(/<head>/i,'<head><base href="about:srcdoc">')
    .replace(/<a href="https:\/\//g,'<a target="_blank" rel="noopener noreferrer" href="https://');
  frame.hidden=false;
}
async function list(){
  const {members}=await api('/members');$('members').replaceChildren();
  if(!members.length){$('members').textContent='현재 관리자만 입장할 수 있어요.';return;}
  for(const id of members){const li=document.createElement('li'),b=document.createElement('button');li.textContent=id;b.textContent='허용 취소';b.onclick=run(async()=>{await api('/remove',{id});await list();});li.append(b);$('members').append(li);}
}
function fail(e){
  if(e.status===401){clear('session');$('note')?.removeAttribute('srcdoc');if($('bar')){$('bar').hidden=true;$('note').hidden=true;$('admin').hidden=true;$('gate').hidden=false;$('login').hidden=false;}}
  if(e.data?.setup){showAdminAccess(e.data.admin);$('login').hidden=true;if(e.data.admin){$('admin').hidden=false;$('setup').open=true;list().catch(fail);}}
  const dest=$('progress')||($('admin')&&!$('admin').hidden?$('feedback'):$('message'));if(dest)dest.textContent=e.message;
}
const run=fn=>async e=>{e?.preventDefault();try{await fn(e);}catch(err){fail(err);}};
if($('progress'))callback().catch(fail);
else{
  $('login').onclick=run(login);
  $('manage').onclick=run(async()=>{$('admin').hidden=false;await list();});
  $('closeadmin').onclick=()=>{$('admin').hidden=true;};
  $('add').onsubmit=run(async()=>{await api('/allow',{id:$('member').value.trim()});$('member').value='';await list();});
  $('install').onclick=run(async()=>{const f=$('keyfile').files[0];if(!f||f.size>2000)throw Error('관리자용 최초설정 JSON 파일을 선택해 주세요.');await api('/setup',JSON.parse(await f.text()));$('keyfile').value='';$('admin').hidden=true;await loadNote();});
  $('logout').onclick=run(async()=>{try{await api('/logout');}finally{clear('session');location.replace('./');}});
  if(get('session'))loadNote().catch(fail);
}
