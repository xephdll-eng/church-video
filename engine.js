/* © 2026 96Lab(나인식스랩) 정현우. All rights reserved. 무단 복제·수정·재배포 금지. LICENSE 참고 */
/* 소리 분석·설교 구간 찾기 — 기존 영상편집기.html에서 그대로 옮겨 온 부분 (파형·Whisper·찾기 규칙) */
const r3 = x => Math.round(x*1000)/1000;
function fmt(t, frac=true){ t=Math.max(0,t); const h=Math.floor(t/3600), m=Math.floor(t%3600/60), s=t%60;
  return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${frac? s.toFixed(1).padStart(4,'0') : String(Math.floor(s)).padStart(2,'0')}`; }
const SRC = [];
function srcOf(id){ return SRC.find(s=>s.id===id); }
function drawWaves(){}
/* ---------- 소리 파형 (프리미어처럼 처음 한 번 만들고, 같은 파일이면 저장해 둔 것을 다시 씀) ---------- */
const WF_RATE = 100;               // 1초에 100칸
const WFQ = []; let wfBusy=false;
function wfKey(f){ return `${f.name}|${f.size}|${f.lastModified}`; }
const WF_KEEP = 40;                // 파형은 최근 40개 파일만 보관(2시간 영상 하나에 약 3MB)
let idbP=null;
function idb(){ return idbP || (idbP=new Promise((res,rej)=>{ const r=indexedDB.open('gve-peaks',3);
  r.onupgradeneeded=()=>{ const d=r.result; if(!d.objectStoreNames.contains('p')) d.createObjectStore('p'); if(!d.objectStoreNames.contains('t')) d.createObjectStore('t'); if(!d.objectStoreNames.contains('a')) d.createObjectStore('a'); };
  r.onsuccess=()=>res(r.result); r.onerror=()=>{ idbP=null; rej(r.error); }; })); }
async function wfLoad(k){ try{ const db=await idb(); const v=await new Promise(res=>{ const q=db.transaction('p').objectStore('p').get(k); q.onsuccess=()=>res(q.result||null); q.onerror=()=>res(null); });
  if(v) db.transaction('t','readwrite').objectStore('t').put(Date.now(),k); return v; }catch(e){ return null; } }
async function wfSave(k,v){ try{ const db=await idb(); const tx=db.transaction(['p','t'],'readwrite'); tx.objectStore('p').put(v,k); tx.objectStore('t').put(Date.now(),k);
    tx.oncomplete=()=>{ const t2=db.transaction(['p','t'],'readwrite'), ts=t2.objectStore('t'), ks=ts.getAllKeys(), vs=ts.getAll();
      vs.onsuccess=()=>{ const all=ks.result.map((key,i)=>[key,vs.result[i]]).sort((a,b)=>b[1]-a[1]);
        all.slice(WF_KEEP).forEach(([key])=>{ ts.delete(key); t2.objectStore('p').delete(key); }); }; }; }catch(e){} }
function wfStatus(s, txt){ s.wfTxt=txt; if(window.onWfStatus) window.onWfStatus(s, txt); }
function queuePeaks(s){ WFQ.push(s); runPeaks(); }
async function runPeaks(){
  if(wfBusy) return; const s=WFQ.shift(); if(!s) return; wfBusy=true;
  try{
    const k=wfKey(s.file); let p=await wfLoad(k);
    if(!p){
      wfStatus(s,' · 파형 만드는 중 0%');
      const isMp4=/\.(mp4|m4v|mov|m4a)$/i.test(s.name);
      if(isMp4 && window.AudioDecoder && window.MP4Box){ try{ p=await peaksMp4(s); }catch(e){ console.warn('mp4 파형',e); p=null; } }
      const small = s.file.size < 400*1024*1024;
      if(!p && small){ try{ p=await peaksDecode(s); }catch(e){ console.warn('파형',e); p=null; } }
      if(p) wfSave(k,p);
      else if(!small && !isMp4){ s.peaks=null; wfStatus(s,' · 파형 없음(큰 mkv는 못 그려요. OBS 녹화 형식을 mp4로 하면 돼요. 소리는 정상)'); drawWaves(); return; }
    }
    s.peaks=p; wfStatus(s, p? '' : ' · 파형 없음(소리는 정상)');
    drawWaves();
  }finally{ wfBusy=false; runPeaks(); }
}
async function peaksDecode(s){
  const ac=new (window.AudioContext||window.webkitAudioContext)();
  const ab=await ac.decodeAudioData(await s.file.arrayBuffer()); ac.close();
  const per=ab.sampleRate/WF_RATE, n=Math.ceil(ab.length/per), out=new Float32Array(n);
  for(let c=0;c<Math.min(2,ab.numberOfChannels);c++){ const d=ab.getChannelData(c);
    for(let i=0;i<d.length;i++){ const v=d[i]<0?-d[i]:d[i]; const k=(i/per)|0; if(v>out[k]) out[k]=v; } }
  return out;
}
// mp4 파형: 파일 전체를 메모리에 올리지 않고, 목차(moov·moof)만 MP4Box에 읽힌 뒤
// 소리 조각이 있는 자리만 골라 조금씩 읽어서 디코딩함 (3GB 넘는 OBS 녹화도 메모리 일정)
async function peaksMp4(s){
  const file=s.file, rd=async(a,b)=>await file.slice(a,b).arrayBuffer();
  // 1) 맨 위 상자 목록 (mdat 본문은 건너뜀)
  const boxes=[]; let pos=0;
  while(pos+8 <= file.size){
    const h=new DataView(await rd(pos, pos+16)); if(h.byteLength<8) break;
    let sz=h.getUint32(0); const type=String.fromCharCode(h.getUint8(4),h.getUint8(5),h.getUint8(6),h.getUint8(7));
    if(sz===1){ if(h.byteLength<16) break; sz=Number(h.getBigUint64(8)); } else if(sz===0) sz=file.size-pos;
    if(sz<8 || pos+sz>file.size+8) break;            // 녹화가 중간에 끊긴 파일은 여기서 멈춤
    boxes.push({type,pos,sz}); pos+=sz;
  }
  const meta=boxes.filter(b=>b.type!=='mdat' && b.type!=='free' && b.type!=='skip');
  if(!meta.some(b=>b.type==='moov')) return null;
  // 2) 목차 상자만 이어 붙여 MP4Box에 읽힘 (moof의 원래 위치는 따로 기억)
  const total=meta.reduce((n,b)=>n+b.sz,0); if(total>400*1024*1024) return null;
  const joined=new Uint8Array(total); let w=0; const moofReal=[];
  for(const b of meta){ joined.set(new Uint8Array(await rd(b.pos,b.pos+b.sz)), w); if(b.type==='moof') moofReal.push({fake:w, real:b.pos}); w+=b.sz; }
  const mp4=MP4Box.createFile(false); const buf=joined.buffer; buf.fileStart=0;
  let err=null; mp4.onError=e=>{ err=e; };
  mp4.appendBuffer(buf); mp4.flush();
  if(err) throw err;
  const info=mp4.getInfo(); const tr=info.audioTracks && info.audioTracks[0]; if(!tr) return null;
  const trak=mp4.getTrackById(tr.id);
  const list=trak.samples.map(sm=>{
    let off=sm.offset;
    if(sm.moof_number){ const m=moofReal[sm.moof_number-1]; const tf=mp4.moofs[sm.moof_number-1];
      const absBase = tf && tf.trafs.some(t=>t.tfhd.flags & BoxParser.TFHD_FLAG_BASE_DATA_OFFSET);
      if(m && !absBase) off = off - m.fake + m.real; }
    return {off, size:sm.size, cts:sm.cts, dur:sm.duration, ts:sm.timescale};
  }).filter(x=>x.size>0 && x.off>=0 && x.off+x.size<=file.size);
  if(!list.length) return null;
  const last=list[list.length-1];
  const dur=Math.max((last.cts+last.dur)/last.ts, s.dur||0);
  const out=new Float32Array(Math.ceil(dur*WF_RATE)+WF_RATE);
  let desc; try{ desc=trak.mdia.minf.stbl.stsd.entries[0].esds.esd.descs[0].descs[0].data; }catch(e){}
  // 3) 디코더
  let decErr=null;
  const dec=new AudioDecoder({ error:e=>{ decErr=e; }, output:ad=>{
    try{
      const n=ad.numberOfFrames, sr=ad.sampleRate, per=sr/WF_RATE, base=(ad.timestamp/1e6)*sr;
      const ch=Math.min(2,ad.numberOfChannels), b=new Float32Array(n);
      for(let c=0;c<ch;c++){
        ad.copyTo(b,{planeIndex:c, format:'f32-planar'});
        for(let i=0;i<n;i++){ const v=b[i]<0?-b[i]:b[i]; const k=((base+i)/per)|0; if(k>=0 && k<out.length && v>out[k]) out[k]=v; }
      }
    }catch(e){} finally{ ad.close(); }
  }});
  const cfg={ codec:tr.codec, sampleRate:tr.audio.sample_rate, numberOfChannels:tr.audio.channel_count, description:desc };
  if(!(await AudioDecoder.isConfigSupported(cfg)).supported){ dec.close(); return null; }
  dec.configure(cfg);
  // 4) 소리 조각을 위치 순으로 묶어서 읽기 (한 번에 최대 8MB, 사이의 영상 부분이 1MB보다 크면 건너뜀)
  const ord=list.slice().sort((a,b)=>a.off-b.off);
  const MAXR=8*1024*1024, GAP=1024*1024; let lastPct=-1;
  for(let i=0;i<ord.length;){
    const a=ord[i].off; let j=i+1, end=a+ord[i].size;
    while(j<ord.length && ord[j].off-end<=GAP && ord[j].off+ord[j].size-a<=MAXR){ end=Math.max(end, ord[j].off+ord[j].size); j++; }
    const chunk=new Uint8Array(await rd(a,end));
    for(let k=i;k<j;k++){ const x=ord[k];
      dec.decode(new EncodedAudioChunk({ type:'key', timestamp:Math.round(x.cts*1e6/x.ts), duration:Math.round(x.dur*1e6/x.ts), data:chunk.subarray(x.off-a, x.off-a+x.size) })); }
    if(decErr) throw decErr;
    while(dec.decodeQueueSize>200) await new Promise(r=>setTimeout(r,4));
    i=j;
    const pct=Math.min(99,Math.floor(i*100/ord.length)); if(pct!==lastPct){ lastPct=pct; wfStatus(s,` · 파형 만드는 중 ${pct}%`); }
  }
  await dec.flush(); dec.close();
  if(decErr) throw decErr;
  return out;
}
/* ---------- 음성으로 설교 구간 찾기 (무료 Whisper를 이 브라우저 안에서 돌림. 소리는 밖으로 안 나감) ---------- */
// 1) 큰 mp4에서 원하는 구간 소리만 꺼내기 (16kHz 한 채널)
async function mp4AudioIndex(s){
  if(s.aidx) return s.aidx;
  const file=s.file, rd=async(a,b)=>await file.slice(a,b).arrayBuffer();
  const boxes=[]; let pos=0;
  while(pos+8 <= file.size){
    const h=new DataView(await rd(pos,pos+16)); if(h.byteLength<8) break;
    let sz=h.getUint32(0); const type=String.fromCharCode(h.getUint8(4),h.getUint8(5),h.getUint8(6),h.getUint8(7));
    if(sz===1){ if(h.byteLength<16) break; sz=Number(h.getBigUint64(8)); } else if(sz===0) sz=file.size-pos;
    if(sz<8 || pos+sz>file.size+8) break; boxes.push({type,pos,sz}); pos+=sz; }
  const meta=boxes.filter(b=>b.type!=='mdat'&&b.type!=='free'&&b.type!=='skip'); if(!meta.some(b=>b.type==='moov')) return null;
  const total=meta.reduce((n,b)=>n+b.sz,0); const joined=new Uint8Array(total); let w=0; const moofReal=[];
  for(const b of meta){ joined.set(new Uint8Array(await rd(b.pos,b.pos+b.sz)),w); if(b.type==='moof') moofReal.push({fake:w,real:b.pos}); w+=b.sz; }
  const mp4=MP4Box.createFile(false); const buf=joined.buffer; buf.fileStart=0; mp4.appendBuffer(buf); mp4.flush();
  const info=mp4.getInfo(), tr=info.audioTracks&&info.audioTracks[0]; if(!tr) return null;
  const trak=mp4.getTrackById(tr.id);
  const list=trak.samples.map(sm=>{ let off=sm.offset;
    if(sm.moof_number){ const m=moofReal[sm.moof_number-1], tf=mp4.moofs[sm.moof_number-1]; const abs=tf&&tf.trafs.some(t=>t.tfhd.flags&BoxParser.TFHD_FLAG_BASE_DATA_OFFSET); if(m&&!abs) off=off-m.fake+m.real; }
    return {off, size:sm.size, t:sm.cts/sm.timescale, d:sm.duration/sm.timescale}; }).filter(x=>x.size>0&&x.off>=0&&x.off+x.size<=file.size).sort((a,b)=>a.t-b.t);
  let desc; try{ desc=trak.mdia.minf.stbl.stsd.entries[0].esds.esd.descs[0].descs[0].data; }catch(e){}
  s.aidx={list, cfg:{codec:tr.codec, sampleRate:tr.audio.sample_rate, numberOfChannels:tr.audio.channel_count, description:desc}};
  return s.aidx;
}
async function decodeRange(s, t0, t1){
  const OUT_SR=16000, n=Math.max(1,Math.round((t1-t0)*OUT_SR)), out=new Float32Array(n), cnt=new Uint16Array(n);
  const isMp4=/\.(mp4|m4v|mov|m4a)$/i.test(s.name);
  const idx = isMp4 && window.AudioDecoder ? await mp4AudioIndex(s) : null;
  const put=(sr, base, ch, frames)=>{ // base: 이 소리의 시작 시각(초), ch: 채널 배열
    for(let i=0;i<frames;i++){ const t=base+i/sr; const k=Math.floor((t-t0)*OUT_SR); if(k<0||k>=n) continue;
      let v=0; for(const c of ch) v+=c[i]; out[k]+=v/ch.length; cnt[k]++; } };
  if(idx){
    const L=idx.list; let a=0, b=L.length; while(a<b){ const m=(a+b)>>1; if(L[m].t+L[m].d < t0-0.2) a=m+1; else b=m; }
    const sel=[]; for(let i=a;i<L.length && L[i].t<t1; i++) sel.push(L[i]); if(!sel.length) return out;
    const byOff=sel.slice().sort((x,y)=>x.off-y.off), datas=new Map();
    for(let i=0;i<byOff.length;){ const st=byOff[i].off; let j=i+1, end=st+byOff[i].size;
      while(j<byOff.length && byOff[j].off-end<=1048576 && byOff[j].off+byOff[j].size-st<=8388608){ end=Math.max(end,byOff[j].off+byOff[j].size); j++; }
      const chunk=new Uint8Array(await s.file.slice(st,end).arrayBuffer()); for(let k=i;k<j;k++) datas.set(byOff[k], chunk.subarray(byOff[k].off-st, byOff[k].off-st+byOff[k].size)); i=j; }
    let err=null;
    const dec=new AudioDecoder({error:e=>err=e, output:ad=>{ try{ const fr=ad.numberOfFrames, ch=[]; for(let c=0;c<Math.min(2,ad.numberOfChannels);c++){ const b2=new Float32Array(fr); ad.copyTo(b2,{planeIndex:c,format:'f32-planar'}); ch.push(b2); } put(ad.sampleRate, ad.timestamp/1e6, ch, fr); }catch(e){} finally{ ad.close(); } }});
    dec.configure(idx.cfg);
    for(const x of sel){ dec.decode(new EncodedAudioChunk({type:'key', timestamp:Math.round(x.t*1e6), duration:Math.round(x.d*1e6), data:datas.get(x)})); if(dec.decodeQueueSize>300) await new Promise(r=>setTimeout(r,2)); }
    await dec.flush(); dec.close(); if(err) throw err;
  } else {
    if(s.file.size>400*1024*1024) throw new Error('big-nonmp4');
    if(!s.abuf){ const ac=new (window.AudioContext||window.webkitAudioContext)(); s.abuf=await ac.decodeAudioData(await s.file.arrayBuffer()); ac.close(); }
    const ab=s.abuf, sr=ab.sampleRate, i0=Math.max(0,Math.floor(t0*sr)), i1=Math.min(ab.length,Math.ceil(t1*sr));
    const ch=[]; for(let c=0;c<Math.min(2,ab.numberOfChannels);c++) ch.push(ab.getChannelData(c).subarray(i0,i1)); put(sr, i0/sr, ch, i1-i0);
  }
  for(let k=0;k<n;k++) if(cnt[k]) out[k]/=cnt[k];
  return out;
}
// 2) 음성인식 (transformers.js + Whisper). 처음 한 번 모델을 받고 브라우저에 저장됨
const ASR_MODELS={ small:'onnx-community/whisper-small', base:'onnx-community/whisper-base' };
let asrPipe=null, asrPipeKey='';
async function asrLoad(model, say){
  if(window.ASR_MOCK) return null;
  if(asrPipe && asrPipeKey===model) return asrPipe;
  say('음성인식 도구를 불러오는 중…');
  let T; try{ T=await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3'); }
  catch(e){ throw new Error('load'); }
  const gpu=!!navigator.gpu, files={};
  const progress_callback=p=>{ if(p.status==='progress' && p.total){ files[p.file]=[p.loaded,p.total]; const v=Object.values(files); const a=v.reduce((x,y)=>x+y[0],0), b=v.reduce((x,y)=>x+y[1],0); say(`음성인식 모델 받는 중 ${Math.floor(a*100/b)}% (${Math.round(b/1048576)}MB, 처음 한 번만)`); } };
  const name=ASR_MODELS[model], alt=name.replace('onnx-community/','Xenova/');
  const tries = (gpu ? [[name,'webgpu',{encoder_model:'fp32', decoder_model_merged:'q4'}], [name,'webgpu','fp32'], [alt,'webgpu','fp32']] : []).concat([[name,'wasm','q8'], [alt,'wasm','q8']]);
  let lastErr=null;
  for(const [m,device,dtype] of tries){
    try{ asrPipe=await T.pipeline('automatic-speech-recognition', m, {device, dtype, progress_callback}); lastErr=null; break; }
    catch(e){ console.warn('음성인식 모델', m, device, e); lastErr=e; }
  }
  if(lastErr) throw new Error('model');
  asrPipeKey=model; return asrPipe;
}
async function asrPiece(pipe, audio, pt){
  if(window.ASR_MOCK) return window.ASR_MOCK(audio, pt);
  const r=await pipe(audio, {language:'korean', task:'transcribe', return_timestamps:true});
  return (r.chunks||[]).map(c=>({s:c.timestamp[0]??0, e:c.timestamp[1]??(audio.length/16000), t:c.text||''}));
}
// 3) 인식 결과는 25초 조각마다 저장해 두고 다시 쓰기
async function asrCacheGet(k){ try{ const db=await idb(); return await new Promise(res=>{ const q=db.transaction('a').objectStore('a').get(k); q.onsuccess=()=>res(q.result||null); q.onerror=()=>res(null); }); }catch(e){ return null; } }
async function asrCachePut(k,v){ try{ const db=await idb(); db.transaction('a','readwrite').objectStore('a').put(v,k); }catch(e){} }
const PIECE=25, PLEN=28;   // 25초마다 28초씩(겹치게) 들음
async function transcribeAt(s, model, pipe, pt){   // pt: 조각 시작(원본 초) → 그 조각의 문장들(원본 시각)
  const key=`${wfKey(s.file)}|${model}|${pt}`; const c=window.ASR_MOCK?null:await asrCacheGet(key); if(c){ window.onHeard && window.onHeard(s, c); return c; }
  const audio=await decodeRange(s, pt, Math.min(s.dur, pt+PLEN));
  const segs=(await asrPiece(pipe, audio, pt)).map(x=>({s:r3(pt+x.s), e:r3(pt+x.e), t:x.t.trim()})).filter(x=>x.t && x.s < pt+PIECE+0.01);
  if(!window.ASR_MOCK) asrCachePut(key, segs); window.onHeard && window.onHeard(s, segs); return segs;
}
// 4) 찾기 규칙
const nrm = t => (t||'').replace(/[^가-힣0-9a-zA-Z]/g,'');
const RE_INTRO=/(말씀|설교)(을|를)?(전해|전하|선포|증거|증언|대언|들려|나눠|해주시)|증거해?주시|말씀(을)?(듣겠|받겠)|설교하시겠|제목으로|제목의말씀|(말씀|설교).{0,10}주시겠|목사님께서.{0,30}(말씀|설교)|[정증][거어개가]해?주시겠/;   // 예배당 울림으로 '증거'를 '정거'처럼 잘못 받아 적어도 알아봄   // 설교 소개에만 나오는 말(기도 순서 소개 '목사님께서 기도…'는 제외)
const RE_PRAY=/이름(으로|을)?(받들어|의지하여)?(기도|간구|축원)/, RE_AMEN=/아멘|아맨|아민|아메엔/, RE_PRAY2=/기도(합|드립|드렸|하옵|하였|했)/;
function korNum(n){ n=+n; const d=['','일','이','삼','사','오','육','칠','팔','구']; if(!n) return ''; let t='';
  if(n>=100){ t+=(Math.floor(n/100)>1?d[Math.floor(n/100)]:'')+'백'; n%=100; } if(n>=10){ t+=(Math.floor(n/10)>1?d[Math.floor(n/10)]:'')+'십'; n%=10; } return t+d[n]; }
function verseKeys(verse){ const v=(verse||'').trim(); const m=v.match(/^([가-힣]+)\s*(\d+)(?:\s*[:장]\s*(\d+))?/); if(!m) return null;
  return {book:nrm(m[1]), chap:m[2], chapK:korNum(m[2]), vs:m[3]||'', vsK:m[3]?korNum(m[3]):''}; }
function lev(a,b){ const m=a.length,n=b.length; let p=Array.from({length:n+1},(_,j)=>j); for(let i=1;i<=m;i++){ const q=[i]; for(let j=1;j<=n;j++) q[j]=Math.min(p[j]+1,q[j-1]+1,p[j-1]+(a[i-1]===b[j-1]?0:1)); p=q; } return p[n]; }
function hasBook(n, book){ if(n.includes(book)) return true; if(book.length<3) return false;          // '하바국'·'하박꾹'처럼 한 글자 틀려도 인정
  for(const L of [book.length-1, book.length, book.length+1]) for(let i=0;i+L<=n.length;i++) if(lev(n.substr(i,L), book)<=1) return true; return false; }
function verseHit(n, vk){ if(!vk) return 0; let sc=0;
  if(hasBook(n, vk.book)) sc+=2;
  if(n.includes(vk.chap+'장') || n.includes(vk.chapK+'장')) sc+=1;
  if(vk.vs && (n.includes(vk.vs+'절') || n.includes(vk.vsK+'절'))) sc+=1;
  return sc; }   // 2점 이상이면 성구 읽기로 봄 (책 이름, 또는 '3장'+'17절')
function quietRuns(s, t0, t1, minLen){   // 파형에서 조용한 구간 찾기
  const P=s.peaks; if(!P) return [];
  const i0=Math.max(0,Math.floor(t0*WF_RATE)), i1=Math.min(P.length,Math.ceil(t1*WF_RATE)); if(i1<=i0) return [];
  const win=[]; for(let i=Math.max(0,i0-1500); i<Math.min(P.length,i1+1500); i++) win.push(P[i]); win.sort((a,b)=>a-b);
  const loud=win[Math.floor(win.length*0.9)]||0.1, th=Math.max(0.004, loud*0.12);   // 주변 큰 소리의 12%보다 작으면 조용함
  const runs=[]; let st=-1;
  for(let i=i0;i<=i1;i++){ const q=i<i1 && P[i]<th; if(q && st<0) st=i; if(!q && st>=0){ if((i-st)/WF_RATE>=minLen) runs.push([st/WF_RATE, i/WF_RATE]); st=-1; } }
  return runs;
}
function refineStart(s, segS){ const r=quietRuns(s, segS-4, segS+1, 0.5); return r.length ? r3(Math.max(0, r[r.length-1][1]-0.25)) : r3(Math.max(0, segS-0.3)); }
function refineEnd(s, amenS, amenE){ const r=quietRuns(s, amenS, amenE+4, 0.5); return r.length ? r3(r[0][0]+1.2) : r3(amenE+1.0); }
let asrStop=false;
async function findSermon(c, opts, say){
  const s=srcOf(c.src); if(!s) throw new Error('nosrc');
  const model=opts.model||'small', pipe=await asrLoad(model, say);
  const vk=verseKeys(opts.verse), titleN=nrm(opts.title||'');
  const titleParts = titleN.length>=6 ? [0,Math.floor(titleN.length/2)-3, titleN.length-6].map(i=>titleN.substr(Math.max(0,i),6)) : (titleN?[titleN]:[]);
  const from=Math.max(0, opts.from ?? c.in), to=Math.min(s.dur, c.out+90);   // 끝은 조각 뒤 90초까지 더 들어 봄(O로 너무 일찍 잘랐을 때)
  const all=[]; let lastIntro=-1e9, start=null, end=null;
  const listen=async(pt)=>{ if(asrStop) throw new Error('stop'); const segs=await transcribeAt(s, model, pipe, pt); all.push(...segs); return segs; };
  // 시작점 규칙
  //  ① 설교 소개 멘트(말씀 전해 주시겠습니다·설교 제목) 뒤 60초 안에 성구(책 이름)를 읽으면 → 바로 그 자리로 결정
  //  ② 소개 멘트 뒤 20초 안에 1초 넘는 정적이 있고, 60초 지나도 성구를 못 알아들으면 → 정적이 끝나는 곳
  //  ③ 끝까지 소개를 못 알아들으면 → '○장'까지 말한 성구 읽기 중 '봉독'이 아닌 첫 문장, 없으면 책 이름 첫 문장
  //  (설교 전 성경봉독이 같은 본문을 읽어도, 설교 중간에 책 이름이 나와도 끌려가지 않게)
  //  I로 이미 잘라 뒀으면 소개 멘트가 조각 밖이니 90초 앞부터 들음
  const listenFrom=Math.max(0, from-90); let gap=null, intro=null; const cands=[];
  outer: for(let pt=Math.floor(listenFrom/PIECE)*PIECE; pt<to; pt+=PIECE){
    say(`설교 시작점 찾는 중 ${fmt(pt,false)} / ${fmt(to,false)}`);
    for(const g of await listen(pt)){ const n=nrm(g.t);
      if(gap && g.s > gap.introE+60){ start={t:gap.t, seg:(intro&&intro.next)||gap.seg, why:'설교 소개 뒤 정적'}; break outer; }
      //  ②' 소개 멘트 뒤 60초가 지나도 성구 읽기·정적이 없으면 → 소개 바로 다음에 나온 말(목사님 첫마디)  (성경봉독을 미리 해서 본문을 다시 안 읽는 날)
      if(intro && intro.next && !gap && g.s > intro.e+60){ start={t:refineStart(s,intro.next.s), seg:intro.next, why:'설교 소개 바로 다음 말'}; break outer; }
      const isIntro = RE_INTRO.test(n) || titleParts.some(p=>p && n.includes(p));
      if(intro && !intro.next && !isIntro && g.s>=intro.e+0.3 && g.s>=from-5) intro.next=g;
      if(isIntro){ lastIntro=g.e; intro={e:g.e, seg:g, next:null};
        const r=quietRuns(s, g.e-0.3, g.e+20, 1.0); gap = (r.length && r[0][1]>=from-5) ? {t:r3(r[0][1]-0.25), seg:g, introE:g.e} : null; }
      if(g.s < from-5) continue;
      const hit=verseHit(n, vk); if(hit<2) continue;
      if(g.s-lastIntro<=60){ start={t:refineStart(s,g.s), seg:g, why:'설교 소개 뒤 성구 읽기'}; break outer; }
      cands.push({t:refineStart(s,g.s), seg:g, hit, bong:/봉독/.test(n)});
    }
  }
  if(!start && gap) start={t:gap.t, seg:(intro&&intro.next)||gap.seg, why:'설교 소개 뒤 정적'};
  if(!start && intro && intro.next) start={t:refineStart(s,intro.next.s), seg:intro.next, why:'설교 소개 바로 다음 말'};
  if(!start){ const c3=cands.find(x=>x.hit>=3 && !x.bong) || cands.find(x=>!x.bong) || cands[0]; if(c3) start={t:c3.t, seg:c3.seg, why: c3.hit>=3?'성구 읽기(소개 멘트는 못 알아들음)':'책 이름(소개 멘트는 못 알아들음)'}; }
  if(!start) return {start:null, end:null, all};
  if(opts.startOnly) return {start, end:null, all};   // 성가대만 만들 때: 설교 시작점(기준점)만 있으면 됨
  // 끝점: 시작 후 opts.minLen(기본 10분) 지나서 처음 나오는 '…이름으로 기도합니다' + '아멘'
  const minLen=opts.minLen ?? 600; let prev=[], mid=null;
  for(let pt=Math.floor((start.t+minLen)/PIECE)*PIECE; pt<to && !end; pt+=PIECE){
    say(`설교 끝점(아멘) 찾는 중 ${fmt(pt,false)} / ${fmt(to,false)}`);
    const segs=await listen(pt); const win=prev.concat(segs);
    for(let i=prev.length;i<win.length;i++){ const g=win[i]; if(g.s < start.t+minLen) continue;
      const near=win.slice(Math.max(0,i-2), i+1), joined=nrm(near.map(x=>x.t).join('')), n=nrm(g.t);
      if(RE_AMEN.test(n) && (RE_PRAY.test(joined) || RE_PRAY2.test(joined))){ end={t:refineEnd(s,g.s,g.e), seg:g, ctx:near.map(x=>x.t).join(' ')}; break; }
      if(!mid && (RE_PRAY.test(n) || (RE_PRAY2.test(n) && /이름|예수|주님/.test(joined)))){   // 아멘을 못 알아들어도 '…이름으로 기도합니다' 뒤 정적
        const r=quietRuns(s, g.s, g.e+6, 0.8); mid={t: r.length? r3(r[0][0]+1.2) : r3(g.e+2.0), seg:g, ctx:near.map(x=>x.t).join(' ')+' (아멘은 못 알아들음)'}; }
    }
    if(!end && mid && pt > mid.seg.e+30) end=mid;     // 기도 문장 뒤 30초 더 들어도 아멘이 없으면 그 자리로
    prev=segs.slice(-3);
  }
  if(!end && mid) end=mid;
  return {start, end, all};
}

/* 오후 찬양예배: 시작 = 성경봉독이 끝나고 설교가 시작되는 곳, 끝 = 설교 끝의 "기도하겠습니다"
   (주일 낮예배처럼 "말씀 증거해 주시겠습니다" 소개가 없어서 따로 찾아요) */
const RE_READ=/봉독|읽겠습니다|읽어(드리|보)겠|함께읽|말씀을읽|성경말씀|본문말씀|말씀입니다/;
const RE_OPEN=/할렐루야|사랑하는(성도|여러분)|여러분|오늘(말씀|본문|함께|우리가)|제목|말씀을?나누|은혜를?나누|본문(을|은|에)/;
const RE_PRAYNOW=/기도하겠습니다|기도드리겠습니다|기도합시다|기도하십시다|기도하시겠습니다|기도하도록하겠습니다|기도로마치|함께기도/;
async function findPraise(c, opts, say){
  const s=srcOf(c.src); if(!s) throw new Error('nosrc');
  const model=opts.model||'small', pipe=await asrLoad(model, say);
  const vk=verseKeys(opts.verse), titleN=nrm(opts.title||'');
  const titleParts = titleN.length>=6 ? [0,Math.floor(titleN.length/2)-3, titleN.length-6].map(i=>titleN.substr(Math.max(0,i),6)) : (titleN?[titleN]:[]);
  const from=Math.max(0, opts.from ?? c.in), to=Math.min(s.dur, c.out);
  const all=[]; let read=null, start=null, end=null; const cands=[];
  const listen=async(pt)=>{ if(asrStop) throw new Error('stop'); const segs=await transcribeAt(s, model, pipe, pt); all.push(...segs); return segs; };
  // 시작: ① 성구 읽기(책 이름·장·절, '봉독') → 읽기 끝의 '아멘' 다음 말  ② 읽기 뒤 1.5초 넘는 정적이 끝나는 곳  ③ 읽기 뒤 설교 첫마디 같은 말(할렐루야·여러분·제목…)
  outer: for(let pt=Math.floor(from/PIECE)*PIECE; pt<to; pt+=PIECE){
    say(`설교 시작점 찾는 중 ${fmt(pt,false)} / ${fmt(to,false)}`);
    for(const g of await listen(pt)){ const n=nrm(g.t);
      if(!read){ if(verseHit(n, vk)>=2 || (RE_READ.test(n) && (vk? hasBook(n, vk.book) || /장|절/.test(n) : true))) read={s:g.s, e:g.e, seg:g}; continue; }
      if(g.s - read.s > 600){ read=null; continue; }                      // 10분 넘게 설교 첫마디가 없으면 다른 곳이었던 것
      if(RE_AMEN.test(n) && g.s - read.e < 240 && n.length<=12){ read.amen=g; continue; }
      if(read.amen && !start){ start={t:refineStart(s,g.s), seg:g, why:'성경봉독 끝(아멘) 다음 말'}; cands.push(start); break outer; }
      const isOpen = RE_OPEN.test(n) || titleParts.some(p=>p && n.includes(p));
      if(g.s - read.s > 12){
        const q=quietRuns(s, read.e, g.s+0.3, 1.5); if(q.length && !cands.some(x=>x.why.includes('정적'))) cands.push({t:r3(q[q.length-1][1]-0.25), seg:g, why:'성경봉독 뒤 정적'});
        if(isOpen){ cands.push({t:refineStart(s,g.s), seg:g, why:'설교 첫마디'}); start=cands.find(x=>x.why.includes('정적'))||cands[cands.length-1]; break outer; }
      }
      read.e=g.e;
    }
  }
  if(!start && cands.length) start=cands[0];
  if(!start) return {start:null, end:null, all, cands};
  if(opts.startOnly) return {start, end:null, all, cands};
  // 끝: 시작 15분 뒤부터 처음 나오는 "기도하겠습니다" 말이 끝난 곳 (그 뒤 기도는 넣지 않음)
  const minLen=opts.minLen ?? (window.PRAISE_MINLEN||900);
  for(let pt=Math.floor((start.t+minLen)/PIECE)*PIECE; pt<to && !end; pt+=PIECE){
    say(`설교 끝점(기도하겠습니다) 찾는 중 ${fmt(pt,false)} / ${fmt(to,false)}`);
    for(const g of await listen(pt)){ if(g.s < start.t+minLen) continue; const n=nrm(g.t);
      if(RE_PRAYNOW.test(n)){ const q=quietRuns(s, g.e-0.5, g.e+4, 0.4); end={t: q.length? r3(q[0][0]+0.6) : r3(g.e+0.8), seg:g, ctx:g.t}; break; } }
  }
  return {start, end, all, cands};
}

/* 도우미용: 파형을 기다려서 받기 (저장해 둔 것이 있으면 바로) */
async function ensurePeaks(s){
  if(s.peaks) return s.peaks;
  const k=wfKey(s.file); let p=await wfLoad(k);
  if(!p){ wfStatus(s,'0%'); try{ p=await peaksMp4(s); }catch(e){ console.warn('mp4 파형',e); p=null; }
    if(!p && s.file.size<400*1024*1024){ try{ p=await peaksDecode(s); }catch(e){ p=null; } }
    if(p) wfSave(k,p); }
  s.peaks=p; return p;
}
/* 성가대 찬양 찾기: 설교 시작 앞 15분 안에서 소리가 2~10분 동안 끊이지 않는 가장 마지막 덩어리 (반주 시작 ~ 합창 끝) */
function findChoir(s, before, segs){
  const P=s.peaks; if(!P) return null;
  const t0=Math.max(0, before-15*60), t1=Math.max(0, before-5);
  const q=quietRuns(s, t0, t1, 1.5);         // 1.5초 넘게 조용한 곳 = 곡·순서 사이 경계
  const cuts=[t0, ...q.flatMap(r=>[r[0], r[1]]), t1];
  const runs=[]; for(let i=0;i+1<cuts.length;i+=2){ const a=cuts[i], b=cuts[i+1]; if(b-a>=90 && b-a<=900) runs.push([a,b]); }
  // 뒤에서부터: 덩어리 안에 대표기도·성경봉독(말)이 붙어 있으면 마지막 말이 끝난 뒤부터가 성가대
  for(let k=runs.length-1;k>=0;k--){
    let [a,b]=runs[k]; const why=[];
    if(segs && segs.length){ const ns=choirStartAfterSpeech(s, a, b, segs); if(ns>a+1){ a=ns; why.push('앞의 기도·성경봉독 빼고'); } }
    if(b-a>=90 && b-a<=600) return {start:r3(Math.max(0,a-0.3)), end:r3(Math.min(s.dur, b+1.5)), why};
  }
  return null;
}
/* 말(기도·성경봉독·광고)은 받아 적은 글자가 촘촘하고(1초에 3.5글자 넘게), 노래는 띄엄띄엄. 기도는 '…이름으로 기도합니다'로 끝남.
   덩어리 [a,b]에서 끝 60초 앞까지 중 마지막 '말'이 끝난 곳을 찾아 그다음 작은 틈을 성가대 시작으로 */
function choirStartAfterSpeech(s, a, b, segs){
  const isSpeech=g=>{ const n=nrm(g.t), d=Math.max(0.5,g.e-g.s); return (n.length>=6 && n.length/d>=3.5) || RE_PRAY.test(n) || RE_PRAY2.test(n); };
  const sp=segs.filter(g=>g.s>=a-1 && g.e<=b-60 && isSpeech(g)); if(!sp.length) return a;
  const last=sp[sp.length-1].e;
  const q=quietRuns(s, last, Math.min(b-60, last+10), 0.4);
  return q.length ? q[0][1]-0.2 : last+0.3;
}

/* ---------- 쇼츠 후보 ---------- */
/* 설교 구간 [A,B]를 처음부터 끝까지 받아 적음 (이미 들은 조각은 저장해 둔 것을 씀). ctl.stop이 true면 멈춤 */
async function transcribeRange(s, A, B, model, onProg, ctl){
  const pipe=await asrLoad(model, ()=>{});
  const out=[]; const p0=Math.floor(A/PIECE)*PIECE, n=Math.max(1,Math.ceil((B-p0)/PIECE));
  for(let k=0, pt=p0; pt<B; pt+=PIECE, k++){
    if(ctl && ctl.stop) throw new Error('stop');
    out.push(...await transcribeAt(s, model, pipe, pt)); onProg && onProg((k+1)/n);
  }
  const m=new Map(); out.forEach(g=>{ if(g.s>=A-1 && g.e<=B+1) m.set(g.s,g); });
  return [...m.values()].sort((a,b)=>a.s-b.s);
}
/* 후보 고르기: 문장 경계에서 시작·끝나는 25~60초 덩어리에 점수를 매김
   - 설교 제목의 낱말이 나오면 (핵심 메시지)   - 목소리가 커지면 (강조)
   - 같은 말을 되풀이하면 (강조)              - 말이 정적 뒤에 시작하고 문장이 끝나는 말로 끝나면 (깔끔한 덩어리)
   첫 1분(인사)·마지막 3분(기도)은 빼고, 서로 90초 이상 떨어진 것만 */
function pickShorts(s, segs, A, B, title, n=4){
  const words=[...new Set((title||'').replace(/[^가-힣a-zA-Z0-9\s]/g,' ').split(/\s+/)
    .map(w=>w.replace(/(은|는|이|가|을|를|의|에|도|만|으로|로|에서|하라|하자|합니다|입니다|습니다|니다)$/,'')).filter(w=>w.length>=2))];
  const P=s.peaks, lv=(a,b)=>{ if(!P) return 0; let x=0,c=0; for(let i=Math.floor(a*WF_RATE);i<Math.min(P.length,b*WF_RATE);i++){ x+=P[i]; c++; } return c?x/c:0; };
  const base=lv(A,B)||1e-6;
  const S=segs.filter(g=>g.s>=A+60 && g.e<=B-180 && nrm(g.t).length>=2);
  const ends=/(다|요|까|죠|니다|시오|세요|아멘)[.!?…\s]*$/;
  const cands=[];
  for(let i=0;i<S.length;i++){
    const gapBefore = i===0 || S[i].s-S[i-1].e>=0.5;
    for(let j=i;j<S.length;j++){
      const a=S[i].s, b=S[j].e, len=b-a; if(len>60) break; if(len<25) continue;
      if(j<S.length-1 && S[j+1].s-S[j].e<0.25 && !ends.test(S[j].t)) continue;
      const text=S.slice(i,j+1).map(g=>g.t).join(' '), t=nrm(text);
      if(t.length < len*2) continue;                         // 말이 너무 적은 곳(찬양·정적)은 빼기
      const why=[]; let sc=0;
      const kw=words.filter(w=>t.includes(w)); if(kw.length){ sc+=2+kw.length*2; why.push('제목 낱말 「'+kw.slice(0,2).join('·')+'」'); }
      const loud=lv(a,b)/base; if(loud>1.12){ sc+=Math.min(4,(loud-1)*12); why.push('목소리가 커짐'); }
      const toks=text.split(/\s+/).filter(w=>w.length>=2), cnt={}; toks.forEach(w=>cnt[w]=(cnt[w]||0)+1);
      const rep=Object.entries(cnt).filter(([w,c])=>c>=3).map(([w])=>w); if(rep.length){ sc+=Math.min(3,rep.length*1.5); why.push('반복 강조 「'+rep[0]+'」'); }
      if(gapBefore) sc+=1; if(ends.test(S[j].t)) sc+=1.5; else sc-=2;
      if(len>=30 && len<=50) sc+=0.5;
      cands.push({A:r3(Math.max(0,a-0.2)), B:r3(b+0.4), len, sc, why, text});
    }
  }
  cands.sort((x,y)=>y.sc-x.sc);
  const out=[]; for(const c of cands){ if(out.every(o=>c.B<o.A-90 || c.A>o.B+90)) out.push(c); if(out.length>=n) break; }
  return out;
}
