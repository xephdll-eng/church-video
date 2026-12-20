/* © 2026 96Lab(나인식스랩) 정현우. All rights reserved. 무단 복제·수정·재배포 금지. LICENSE 참고 */
/* 유튜브 올리기 — 구글 로그인(Google Identity Services) + 이어 올리기(resumable upload). 서버·터미널 없이 크롬 안에서만. */
const YT = (()=>{
  const SCOPE = 'https://www.googleapis.com/auth/youtube';
  const SCOPES='https://www.googleapis.com/auth/youtube';   // 구글은 유튜브 권한과 드라이브 권한을 한 번에 받지 못하게 해서 따로 로그인해요
  const TK='gcw_tok_yt';
  function saveTok(t, sec, scope){ try{ localStorage.setItem(TK, JSON.stringify({t, until:Date.now()+((+sec||3600)-300)*1000, scope:scope||''})); }catch(e){} }
  function loadTok(){ try{ const o=JSON.parse(localStorage.getItem(TK)||'null'); if(o && o.t && o.until>Date.now() && String(o.scope).includes('auth/youtube')) return o; }catch(e){} return null; }
  const API = 'https://www.googleapis.com/youtube/v3/';
  const UP = 'https://www.googleapis.com/upload/youtube/v3/';
  const CHUNK = 32*1024*1024;                       // 32MB씩 (256KB의 배수)
  let token=null, until=0, client=null, clientId='', gisP=null, pending=null;

  function loadGis(){
    if(window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
    return gisP || (gisP=new Promise((res,rej)=>{ const s=document.createElement('script'); s.src='https://accounts.google.com/gsi/client'; s.async=true;
      s.onload=()=>res(); s.onerror=()=>{ gisP=null; rej(new Error('구글 로그인 도구를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.')); }; document.head.appendChild(s); }));
  }
  function prepare(id){                              // 페이지를 열 때 미리 불러 둠 (로그인 버튼을 누르는 순간 바로 창이 뜨게)
    clientId=id||''; if(!clientId) return Promise.resolve(false);
    return loadGis().then(()=>{ client=google.accounts.oauth2.initTokenClient({client_id:clientId, scope:SCOPES, include_granted_scopes:false,
      callback:r=>{ const p=pending; pending=null; if(!p) return; if(r.error) p.rej(new Error(r.error_description||r.error)); else { token=r.access_token; saveTok(token, r.expires_in, r.scope); until=Date.now()+((+r.expires_in||3600)-300)*1000; p.res(token); } },
      error_callback:e=>{ const p=pending; pending=null; if(p) p.rej(new Error(e && e.type==='popup_closed' ? '로그인 창이 닫혔어요.' : '로그인하지 못했어요. 팝업 차단을 꺼 주세요.')); } }); return true; });
  }
  function signIn(){                                 // 반드시 버튼 클릭 안에서 바로 부를 것 (팝업)
    if(!client) return Promise.reject(new Error(clientId ? '구글 로그인 도구가 아직 준비되지 않았어요. 잠시 뒤 다시 눌러 주세요.' : '처음 한 번 설정(구글 클라이언트 ID)이 필요해요.'));
    return new Promise((res,rej)=>{ pending={res,rej}; client.requestAccessToken({prompt: token ? '' : 'select_account'}); });
  }
  const fresh=()=>{ if(token && Date.now()<until) return true; const o=loadTok(); if(o){ token=o.t; until=o.until; return true; } return false; };
  async function api(method, path, body, raw){
    if(!fresh()) throw Object.assign(new Error('로그인이 만료됐어요. 다시 로그인해 주세요.'), {code:'auth'});
    const r=await fetch((raw?'':API)+path, {method, headers:{Authorization:'Bearer '+token, ...(body&&!(body instanceof Blob)?{'Content-Type':'application/json'}:{})}, body: body instanceof Blob ? body : body ? JSON.stringify(body) : undefined});
    const t=await r.text(); let j=null; try{ j=JSON.parse(t); }catch(e){}
    if(!r.ok){ const msg=j&&j.error&&(j.error.errors&&j.error.errors[0]&&j.error.errors[0].reason || j.error.message) || r.status; throw Object.assign(new Error(String(msg)), {status:r.status, reason:msg}); }
    return j;
  }
  async function channel(){ const j=await api('GET','channels?part=snippet&mine=true'); const c=j.items&&j.items[0]; return c ? {id:c.id, title:c.snippet.title} : null; }
  async function playlists(){ let out=[], pt=''; do{ const j=await api('GET',`playlists?part=snippet&mine=true&maxResults=50${pt?'&pageToken='+pt:''}`); out=out.concat((j.items||[]).map(p=>({id:p.id, title:p.snippet.title}))); pt=j.nextPageToken||''; }while(pt && out.length<300); return out; }
  async function addToPlaylist(playlistId, videoId){ return api('POST','playlistItems?part=snippet',{snippet:{playlistId, resourceId:{kind:'youtube#video', videoId}}}); }
  async function setThumbnail(videoId, jpeg){   // 썸네일: uploadType=media + image/jpeg로 그대로 보냄. 올린 직전이라 처리 중이면 잠깐 뒤 한 번 더
    if(!fresh()) throw Object.assign(new Error('로그인이 만료됐어요.'), {code:'auth'});
    const body=new Blob([jpeg], {type:'image/jpeg'});
    for(let k=0;k<3;k++){
      const r=await fetch(UP+'thumbnails/set?uploadType=media&videoId='+encodeURIComponent(videoId), {method:'POST', headers:{Authorization:'Bearer '+token, 'Content-Type':'image/jpeg'}, body});
      if(r.ok) return r.json().catch(()=>({}));
      let why=r.status; try{ const j=await r.json(); why=(j.error.errors&&j.error.errors[0].reason)||j.error.message; }catch(e){}
      if(r.status===403) throw Object.assign(new Error(String(why)), {status:403, reason:why});
      if(k===2) throw Object.assign(new Error(String(why)), {status:r.status, reason:why});
      await new Promise(res=>setTimeout(res, 5000*(k+1)));
    } }

  function put(url, blob, start, total, onp, probe){
    return new Promise(res=>{ const x=new XMLHttpRequest(); x.open('PUT', url);
      if(token) x.setRequestHeader('Authorization','Bearer '+token);
      const end=probe? start : Math.min(total, start+CHUNK);
      x.setRequestHeader('Content-Range', probe ? `bytes */${total}` : `bytes ${start}-${end-1}/${total}`);
      if(!probe) x.upload.onprogress=e=>onp && onp(start+e.loaded);
      x.onload=()=>res({status:x.status, range:x.getResponseHeader('Range'), body:x.responseText, end});
      x.onerror=()=>res({status:0, end}); x.ontimeout=()=>res({status:0, end});
      x.send(probe ? null : blob.slice(start,end)); });
  }
  const confirmed=(r, fallback)=>{ const m=r.range && r.range.match(/bytes=0-(\d+)/); return m ? +m[1]+1 : fallback; };   // Range를 못 읽으면 보낸 만큼 받았다고 봄
  /* 올리기. state를 넘기면 끊긴 곳부터 이어서 올림. 로그인 만료 등으로 멈추면 err.state에 이어 올릴 정보가 들어 있음 */
  async function upload(blob, meta, onProgress, signal, state){
    const total=blob.size;
    if(!state){
      const r=await fetch(UP+'videos?uploadType=resumable&part=snippet,status', {method:'POST', headers:{Authorization:'Bearer '+token, 'Content-Type':'application/json; charset=UTF-8', 'X-Upload-Content-Length':String(total), 'X-Upload-Content-Type':'video/mp4'},
        body:JSON.stringify({snippet:{title:meta.title, description:meta.description||'', categoryId:meta.categoryId||'29', defaultLanguage:'ko', defaultAudioLanguage:'ko'}, status:Object.assign({privacyStatus:meta.privacy||'private', selfDeclaredMadeForKids:false}, meta.publishAt?{publishAt:meta.publishAt}:{}, meta.synth?{containsSyntheticMedia:true}:{})})});
      if(!r.ok){ let why=r.status; try{ const j=await r.json(); why=(j.error.errors&&j.error.errors[0].reason)||j.error.message; }catch(e){}
        throw Object.assign(new Error(why==='quotaExceeded' ? '오늘 유튜브 올리기 한도를 다 썼어요. 내일 다시 해 주세요.' : why==='youtubeSignupRequired' ? '이 구글 계정에는 유튜브 채널이 없어요. 교회 채널 계정으로 로그인해 주세요.' : '유튜브가 올리기를 거절했어요: '+why), {status:r.status}); }
      const url=r.headers.get('Location'); if(!url) throw new Error('유튜브 올리기 주소를 받지 못했어요.');
      state={url, off:0};
    }
    let tries=0;
    while(true){
      if(signal && signal.stop) throw Object.assign(new Error('stop'), {state});
      const r=await put(state.url, blob, state.off, total, b=>onProgress && onProgress(b/total));
      if(r.status===200 || r.status===201){ onProgress && onProgress(1); return JSON.parse(r.body); }
      if(r.status===308){ state.off=confirmed(r, r.end); tries=0; onProgress && onProgress(state.off/total); continue; }
      if(r.status===401 || r.status===403) throw Object.assign(new Error('로그인이 만료됐어요. 다시 로그인하면 이어서 올려요.'), {code:'auth', state});
      if(r.status===404 || r.status===410) throw Object.assign(new Error('올리기가 너무 오래 멈춰서 처음부터 다시 올려야 해요.'), {state:null});
      if(++tries>8) throw Object.assign(new Error('인터넷 연결이 불안정해서 올리지 못했어요. 연결을 확인하고 "이어 올리기"를 눌러 주세요.'), {state});
      await new Promise(res=>setTimeout(res, Math.min(30000, 1000*2**tries)));
      const q=await put(state.url, blob, 0, total, null, true);        // 어디까지 올라갔는지 물어봄
      if(q.status===200||q.status===201) return JSON.parse(q.body);
      if(q.status===308) state.off=confirmed(q, state.off);
    }
  }
  /* 올린 뒤 상태 다시 보기: 공개 범위·예약 시각·AI 표시가 실제로 들어갔는지 확인용 */
  async function status(videoId){ const j=await api('GET','videos?part=status&id='+encodeURIComponent(videoId)); const v=j.items&&j.items[0]; return v ? v.status : null; }
  return {prepare, signIn, channel, playlists, upload, setThumbnail, addToPlaylist, status, get signedIn(){ return fresh(); }};
})();
