/* © 2026 96Lab(나인식스랩) 정현우. All rights reserved. 무단 복제·수정·재배포 금지. LICENSE 참고 */
/* 곡 보관함 — 교회 구글 드라이브의 "영상도우미 곡 보관함" 폴더를 DB처럼 씀.
   권한은 drive.file: 이 도우미가 만든 파일만 보고 쓸 수 있어요 (드라이브의 다른 파일은 못 봐요).
   같은 교회 계정으로 로그인하면 어느 컴퓨터에서든 같은 보관함이 보여요. */
const SONGS = (()=>{
  const SCOPE='https://www.googleapis.com/auth/drive.file';
  const SCOPES='https://www.googleapis.com/auth/drive.file';   // 구글은 유튜브 권한과 드라이브 권한을 한 번에 받지 못하게 해서 따로 로그인해요
  const TK='gcw_tok_drive';
  function saveTok(t, sec, scope){ try{ localStorage.setItem(TK, JSON.stringify({t, until:Date.now()+((+sec||3600)-300)*1000, scope:scope||''})); }catch(e){} }
  function loadTok(){ try{ const o=JSON.parse(localStorage.getItem(TK)||'null'); if(o && o.t && o.until>Date.now() && String(o.scope).includes('auth/drive.file')) return o; }catch(e){} return null; }
  const API='https://www.googleapis.com/drive/v3/';
  const UP='https://www.googleapis.com/upload/drive/v3/files';
  const FOLDER_NAME='영상도우미 곡 보관함';
  let token=null, until=0, client=null, pending=null, folderId=null, cache=null;

  function loadGis(){
    if(window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
    return new Promise((res,rej)=>{ const s=document.createElement('script'); s.src='https://accounts.google.com/gsi/client'; s.async=true;
      s.onload=()=>res(); s.onerror=()=>rej(new Error('구글 로그인 도구를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.')); document.head.appendChild(s); });
  }
  async function prepare(clientId){
    if(!clientId) return false; await loadGis();
    client=google.accounts.oauth2.initTokenClient({client_id:clientId, scope:SCOPES, include_granted_scopes:false,
      callback:r=>{ const p=pending; pending=null; if(!p) return; if(r.error) p.rej(new Error(r.error_description||r.error)); else { token=r.access_token; saveTok(token, r.expires_in, r.scope); until=Date.now()+((+r.expires_in||3600)-300)*1000; p.res(token); } },
      error_callback:e=>{ const p=pending; pending=null; if(p) p.rej(new Error(e && e.type==='popup_closed' ? '로그인 창이 닫혔어요.' : '로그인하지 못했어요. 팝업 차단을 꺼 주세요.')); } });
    return true;
  }
  function signIn(){
    if(!client) return Promise.reject(new Error('구글 로그인 도구가 아직 준비되지 않았어요. 잠시 뒤 다시 눌러 주세요.'));
    return new Promise((res,rej)=>{ pending={res,rej}; client.requestAccessToken({prompt: token ? '' : 'select_account'}); });
  }
  const fresh=()=>{ if(token && Date.now()<until) return true; const o=loadTok(); if(o){ token=o.t; until=o.until; return true; } return false; };
  async function api(method, path, body){
    if(!fresh()) throw Object.assign(new Error('로그인이 만료됐어요. 다시 로그인해 주세요.'), {code:'auth'});
    const r=await fetch(API+path, {method, headers:{Authorization:'Bearer '+token, ...(body?{'Content-Type':'application/json'}:{})}, body: body?JSON.stringify(body):undefined});
    if(r.status===204) return null;
    const t=await r.text(); let j=null; try{ j=JSON.parse(t); }catch(e){}
    if(!r.ok){
      const reason=j&&j.error&&(j.error.errors&&j.error.errors[0]&&j.error.errors[0].reason || j.error.message) || r.status;
      if(r.status===403 && /accessNotConfigured|has not been used|disabled/i.test(String(j&&j.error&&j.error.message||reason)))
        throw Object.assign(new Error('구글 드라이브 API가 꺼져 있어요. 구글 클라우드 → API 및 서비스 → 라이브러리에서 "Google Drive API"를 사용으로 켜 주세요.'), {code:'api_off'});
      throw Object.assign(new Error(String(reason)), {status:r.status});
    }
    return j;
  }

  /* 글자 정리: 띄어쓰기·문장부호·괄호 안 부제·"_Wide" 같은 꼬리표를 빼고 비교 */
  function norm(s){
    return String(s||'').normalize('NFC').toLowerCase()
      .replace(/\.(pptx?|nwc|pdf|jpe?g|png|zip)$/i,'')
      .replace(/[_\s-]*wide$/i,'')
      .replace(/\bnwc\b|\bppt\b|악보|가사/g,'')
      .replace(/\([^)]*\)|\[[^\]]*\]/g,'')
      .replace(/[^0-9a-z가-힣]/g,'');
  }
  function bigrams(s){ const a=[]; for(let i=0;i<s.length-1;i++) a.push(s.slice(i,i+2)); return a.length?a:[s]; }
  function similar(a,b){                      // 0~1
    if(!a||!b) return 0; if(a===b) return 1;
    if(a.includes(b)||b.includes(a)) return 0.85 + 0.1*Math.min(a.length,b.length)/Math.max(a.length,b.length);
    const A=bigrams(a), B=bigrams(b).slice(); let hit=0;
    for(const g of A){ const k=B.indexOf(g); if(k>=0){ hit++; B.splice(k,1); } }
    return 2*hit/(A.length+bigrams(b).length);
  }
  /* 파일 이름에서 곡 제목 짐작: "주 예수 나의 산 소망(결단송) NWC PPT 악보 가사_Wide.PPT" → "주 예수 나의 산 소망" */
  function titleFromFile(name){
    return String(name||'').replace(/\.[^.]+$/,'').replace(/[_\s-]*wide$/i,'')
      .replace(/\b(NWC|PPT|PPTX)\b/gi,'').replace(/악보|가사/g,'').replace(/\([^)]*\)/g,'')
      .replace(/[_]+/g,' ').replace(/\s+/g,' ').trim();
  }
  /* 파일 앞부분으로 형식 알아내기 — pptx는 zip(PK), 예전 ppt는 OLE(D0 CF 11 E0) */
  async function sniff(file){
    const b=new Uint8Array(await file.slice(0,8).arrayBuffer());
    if(b[0]===0x50&&b[1]===0x4B) return /\.pptx?$/i.test(file.name)?'pptx':'zip';
    if(b[0]===0xD0&&b[1]===0xCF&&b[2]===0x11&&b[3]===0xE0) return 'ppt';
    if(b[0]===0x25&&b[1]===0x50&&b[2]===0x44&&b[3]===0x46) return 'pdf';
    if(b[0]===0xFF&&b[1]===0xD8) return 'jpg';
    if(b[0]===0x89&&b[1]===0x50) return 'png';
    return (file.name.split('.').pop()||'').toLowerCase();
  }
  const cut=(s,n)=>{ s=String(s||''); while(new TextEncoder().encode(s).length>n) s=s.slice(0,-1); return s; };   // appProperties는 키+값 124바이트까지

  async function folder(){
    if(folderId) return folderId;
    const q=encodeURIComponent("mimeType='application/vnd.google-apps.folder' and appProperties has { key='cvRole' and value='songs' } and trashed=false");
    const j=await api('GET',`files?q=${q}&fields=files(id,name)&pageSize=10`);
    if(j.files && j.files.length) return folderId=j.files[0].id;
    const f=await api('POST','files?fields=id',{name:FOLDER_NAME, mimeType:'application/vnd.google-apps.folder', appProperties:{cvRole:'songs'}});
    return folderId=f.id;
  }
  async function list(force){
    if(cache && !force) return cache;
    const fid=await folder(); let out=[], pt='';
    do{
      const q=encodeURIComponent(`'${fid}' in parents and trashed=false`);
      const j=await api('GET',`files?q=${q}&pageSize=1000&fields=nextPageToken,files(id,name,size,mimeType,createdTime,modifiedTime,appProperties)${pt?'&pageToken='+pt:''}`);
      out=out.concat(j.files||[]); pt=j.nextPageToken||'';
    }while(pt);
    cache=out.map(f=>{ const p=f.appProperties||{}; const title=p.title||titleFromFile(f.name);
      return {id:f.id, name:f.name, size:+f.size||0, title, key:norm(title), kind:p.kind||'', no:p.no?+p.no:null, fmt:p.fmt||'', source:p.source||'', created:f.createdTime}; })
      .sort((a,b)=>a.title.localeCompare(b.title,'ko'));
    return cache;
  }
  /* 제목으로 찾기 — 점수 높은 순. 0.9 이상이면 "같은 곡"으로 봐도 돼요 */
  async function find(title, n=6){
    const k=norm(title); if(!k) return [];
    const all=await list();
    return all.map(s=>({...s, score:similar(k, s.key)})).filter(s=>s.score>=0.45).sort((a,b)=>b.score-a.score).slice(0,n);
  }
  /* 보관함에 넣기 (이어 올리기 방식이라 큰 파일도 괜찮아요) */
  /* 찬송가 파일 이름에서 장 번호: "장" 앞 숫자를 먼저, 없으면 첫 숫자 (앞자리 0 괜찮음) */
  function hymnNo(name){
    const b=String(name||'').replace(/\.[^.]+$/,'');
    let m=b.match(/0*(\d{1,3})\s*장/); if(!m) m=b.match(/(?:^|\D)0*(\d{1,3})(?!\d)/);
    const n=m?parseInt(m[1],10):NaN; return n>=1&&n<=700?n:null;
  }
  async function findHymn(no){ const all=await list(); return all.filter(s=>s.no===+no); }
  async function add(file, {title, kind='결단송', source='', no=null}={}, onProgress){
    const fid=await folder(); let fmt=await sniff(file);
    title=(title||titleFromFile(file.name)).trim();
    // 예전 .ppt는 올리기 전에 .pptx로 바꿔서 저장 (주일 PPT에 바로 끼워 넣을 수 있게, 같은 곡이 두 개 생기지 않게)
    let converted=false;
    if(fmt==='ppt'){ try{ onProgress&&onProgress(0.05); file=await convertFile(file); fmt='pptx'; converted=true; }catch(e){ console.warn('.pptx 변환', e); } }
    const ext=(file.name.match(/\.[^.]+$/)||[''])[0];
    const meta={name: title + (/wide/i.test(file.name)?'_Wide':'') + ext, parents:[fid],
      appProperties:{title:cut(title,110), kind:cut(kind,110), fmt, source:cut(source,110), ...(no?{no:String(no)}:{})}};
    if(!fresh()) throw Object.assign(new Error('로그인이 만료됐어요. 다시 로그인해 주세요.'), {code:'auth'});
    const r=await fetch(UP+'?uploadType=resumable&fields=id,name,size', {method:'POST', headers:{Authorization:'Bearer '+token, 'Content-Type':'application/json; charset=UTF-8',
      'X-Upload-Content-Type': file.type||'application/octet-stream', 'X-Upload-Content-Length': String(file.size)}, body:JSON.stringify(meta)});
    if(!r.ok){ let why=r.status; try{ const j=await r.json(); why=j.error.message; }catch(e){}
      if(/has not been used|disabled|accessNotConfigured/i.test(String(why))) throw Object.assign(new Error('구글 드라이브 API가 꺼져 있어요. 구글 클라우드 → API 및 서비스 → 라이브러리에서 "Google Drive API"를 사용으로 켜 주세요.'),{code:'api_off'});
      throw new Error('보관함에 올리지 못했어요: '+why); }
    const url=r.headers.get('Location');
    const res=await new Promise(done=>{ const x=new XMLHttpRequest(); x.open('PUT',url); x.setRequestHeader('Authorization','Bearer '+token);
      x.upload.onprogress=e=>onProgress&&onProgress(e.loaded/file.size); x.onload=()=>done(x); x.onerror=()=>done(x); x.send(file); });
    if(res.status<200||res.status>=300) throw new Error('보관함에 올리다 끊겼어요. 다시 넣어 주세요.');
    cache=null; const j=JSON.parse(res.responseText||'{}'); return {id:j.id, title, fmt, converted};
  }
  async function download(id){
    if(!fresh()) throw Object.assign(new Error('로그인이 만료됐어요. 다시 로그인해 주세요.'), {code:'auth'});
    const r=await fetch(API+'files/'+encodeURIComponent(id)+'?alt=media', {headers:{Authorization:'Bearer '+token}});
    if(!r.ok) throw new Error('파일을 받지 못했어요 ('+r.status+')');
    return r.blob();
  }
  async function rename(id, title, kind){ const p={title:cut(title,110)}; if(kind!=null) p.kind=cut(kind,110);
    await api('PATCH','files/'+encodeURIComponent(id),{appProperties:p}); cache=null; }
  async function remove(id){ await api('PATCH','files/'+encodeURIComponent(id),{trashed:true}); cache=null; }   // 휴지통으로 (30일 안에 되살릴 수 있음)

  /* 예전 .ppt → .pptx: 드라이브에 구글 프레젠테이션으로 올려(변환) .pptx로 내보내고, 변환용 파일은 바로 지워요 */
  const PPTX_MIME='application/vnd.openxmlformats-officedocument.presentationml.presentation';
  async function exportPptx(gid){
    try{
      const r=await fetch(API+'files/'+encodeURIComponent(gid)+'/export?mimeType='+encodeURIComponent(PPTX_MIME), {headers:{Authorization:'Bearer '+token}});
      if(!r.ok){ let why=r.status; try{ why=(await r.json()).error.message; }catch(e){} throw new Error('.pptx로 바꾸지 못했어요: '+why); }
      return await r.blob();
    } finally { fetch(API+'files/'+encodeURIComponent(gid), {method:'DELETE', headers:{Authorization:'Bearer '+token}}).catch(()=>{}); }
  }
  const pptxName=n=>String(n||'곡').replace(/\.[^.]+$/,'')+'.pptx';
  async function convertFile(file){   // 컴퓨터에 있는 .ppt 파일 → .pptx File
    if(!fresh()) throw Object.assign(new Error('로그인이 만료됐어요. 다시 로그인해 주세요.'), {code:'auth'});
    const r=await fetch(UP+'?uploadType=resumable&fields=id', {method:'POST', headers:{Authorization:'Bearer '+token, 'Content-Type':'application/json; charset=UTF-8',
      'X-Upload-Content-Type':'application/vnd.ms-powerpoint', 'X-Upload-Content-Length':String(file.size)},
      body:JSON.stringify({name:'변환 중 (곧 지워져요) '+file.name, mimeType:'application/vnd.google-apps.presentation'})});
    if(!r.ok){ let why=r.status; try{ why=(await r.json()).error.message; }catch(e){} throw new Error('.pptx로 바꾸려고 올리지 못했어요: '+why); }
    const up=await fetch(r.headers.get('Location'), {method:'PUT', headers:{Authorization:'Bearer '+token}, body:file});
    if(!up.ok) throw new Error('.pptx로 바꾸려고 올리다 끊겼어요 ('+up.status+')');
    const gid=(await up.json()).id;
    return new File([await exportPptx(gid)], pptxName(file.name), {type:PPTX_MIME});
  }
  /* 보관함에 있는 예전 .ppt → .pptx로 바꿔 같은 제목으로 저장하고, 원래 .ppt는 휴지통으로 (30일 안에 되살릴 수 있음) */
  async function toPptx(id){
    if(!fresh()) throw Object.assign(new Error('로그인이 만료됐어요. 다시 로그인해 주세요.'), {code:'auth'});
    const all=await list(); const src=all.find(x=>x.id===id)||{title:'곡', kind:'결단송', name:'곡.ppt'};
    const c=await api('POST','files/'+encodeURIComponent(id)+'/copy?fields=id',{name:'변환 중 (곧 지워져요) '+src.title, mimeType:'application/vnd.google-apps.presentation'});
    const blob=await exportPptx(c.id);
    try{ await add(new File([blob], pptxName(src.name), {type:PPTX_MIME}), {title:src.title, kind:src.kind||'결단송', source:src.source||'', no:src.no});
      await remove(id); }catch(e){ console.warn('변환본 저장', e); }
    return blob;
  }

  /* 그림의 글자 읽기 — 구글 드라이브에 그림을 구글 문서로 올리면 구글이 글자를 읽어 줘요(무료).
     글만 받아 오고, 올린 문서는 바로 완전히 지워요 (휴지통에도 남지 않게). */
  async function ocrImage(blob, lang='ko'){
    if(!fresh()) throw Object.assign(new Error('로그인이 만료됐어요. 다시 로그인해 주세요.'), {code:'auth'});
    const meta={name:'주보 글자 읽기 (임시, 곧 지워져요)', mimeType:'application/vnd.google-apps.document'};
    const bd='gcw'+Math.random().toString(36).slice(2);
    const body=new Blob([`--${bd}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${bd}\r\nContent-Type: ${blob.type||'image/jpeg'}\r\n\r\n`, blob, `\r\n--${bd}--`]);
    const r=await fetch(UP+'?uploadType=multipart&ocrLanguage='+encodeURIComponent(lang)+'&fields=id', {method:'POST', headers:{Authorization:'Bearer '+token, 'Content-Type':'multipart/related; boundary='+bd}, body});
    if(!r.ok){ let why=r.status; try{ why=(await r.json()).error.message; }catch(e){}
      if(/has not been used|disabled|accessNotConfigured/i.test(String(why))) throw Object.assign(new Error('구글 드라이브 API가 꺼져 있어요. 구글 클라우드 → API 및 서비스 → 라이브러리에서 "Google Drive API"를 사용으로 켜 주세요.'),{code:'api_off'});
      throw new Error('드라이브 글자 읽기에 올리지 못했어요: '+why); }
    const id=(await r.json()).id;
    try{
      const t=await fetch(API+'files/'+encodeURIComponent(id)+'/export?mimeType=text/plain', {headers:{Authorization:'Bearer '+token}});
      if(!t.ok) throw new Error('드라이브에서 읽은 글을 받지 못했어요 ('+t.status+')');
      return (await t.text()).replace(/^\uFEFF/,'');
    } finally { fetch(API+'files/'+encodeURIComponent(id), {method:'DELETE', headers:{Authorization:'Bearer '+token}}).catch(()=>{}); }
  }

  /* 웹에서 찾기 주소 */
  const BLOG='cwy0675.tistory.com';
  const searchLinks=title=>{ const t=String(title||'').trim();
    return { blog:`https://${BLOG}/search/${encodeURIComponent(t)}`,
             google:`https://www.google.com/search?q=${encodeURIComponent(`site:${BLOG} ${t}`)}` }; };

  return { ocrImage, toPptx, hymnNo, findHymn, prepare, signIn, get signedIn(){ return fresh(); }, list, find, add, download, rename, remove, norm, similar, titleFromFile, sniff, searchLinks, BLOG };
})();
