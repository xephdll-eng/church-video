/* © 2026 96Lab(나인식스랩) 정현우. All rights reserved. 무단 복제·수정·재배포 금지. LICENSE 참고 */
/* 브라우저 안에서 결과 mp4 만들기 (크롬 WebCodecs: 그래픽카드로 디코딩·인코딩, FFmpeg·터미널 필요 없음)
   결과 = [도입부 그림 N초, 소리 없음] → (1초 겹쳐 넘어가기) → [원본 영상 A~B초] → 끝 페이드아웃
   만든 영상은 메모리가 아니라 브라우저 임시 파일(Blob)에 모였다가, 그대로 유튜브에 올리거나 파일로 저장해요. */
const Enc = (()=>{
  const FPS = 30;
  /* 원본 프레임 수 알아내기 (조각 길이의 가운데 값 → 흔한 값으로 맞춤: 29.97·30·59.94·60 등) */
  function srcFps(V){ const d=V.list.slice(0,3000).map(x=>x.d).filter(x=>x>0).sort((a,b)=>a-b); const m=d[Math.floor(d.length/2)]; if(!m) return FPS;
    const f=1/m, STD=[24000/1001,24,25,30000/1001,30,50,60000/1001,60]; let best=FPS, bd=1e9; for(const x of STD){ const k=Math.abs(x-f); if(k<bd){ bd=k; best=x; } }
    return bd<1.5 ? best : FPS; }

  /* ---------- 1) mp4 목차 읽기 (영상·소리 트랙의 조각 위치) ---------- */
  async function indexMp4(file){
    if(file._idx) return file._idx;
    const rd=async(a,b)=>await file.slice(a,b).arrayBuffer();
    const boxes=[]; let pos=0;
    while(pos+8<=file.size){
      const h=new DataView(await rd(pos,pos+16)); if(h.byteLength<8) break;
      let sz=h.getUint32(0); const type=String.fromCharCode(h.getUint8(4),h.getUint8(5),h.getUint8(6),h.getUint8(7));
      if(sz===1){ if(h.byteLength<16) break; sz=Number(h.getBigUint64(8)); } else if(sz===0) sz=file.size-pos;
      if(sz<8 || pos+sz>file.size+8) break; boxes.push({type,pos,sz}); pos+=sz; }
    const meta=boxes.filter(b=>b.type!=='mdat'&&b.type!=='free'&&b.type!=='skip');
    if(!meta.some(b=>b.type==='moov')) throw new Error('mp4가 아니거나 녹화가 끝까지 저장되지 않은 파일이에요.');
    const total=meta.reduce((n,b)=>n+b.sz,0); const joined=new Uint8Array(total); let w=0; const moofReal=[];
    for(const b of meta){ joined.set(new Uint8Array(await rd(b.pos,b.pos+b.sz)),w); if(b.type==='moof') moofReal.push({fake:w,real:b.pos}); w+=b.sz; }
    const mp4=MP4Box.createFile(false); const buf=joined.buffer; buf.fileStart=0; mp4.appendBuffer(buf); mp4.flush();
    const info=mp4.getInfo();
    const listOf=tr=>{ const trak=mp4.getTrackById(tr.id);
      return {trak, tr, list: trak.samples.map(sm=>{ let off=sm.offset;
        if(sm.moof_number){ const m=moofReal[sm.moof_number-1], tf=mp4.moofs[sm.moof_number-1]; const abs=tf&&tf.trafs.some(t=>t.tfhd.flags&BoxParser.TFHD_FLAG_BASE_DATA_OFFSET); if(m&&!abs) off=off-m.fake+m.real; }
        return {off, size:sm.size, t:sm.cts/sm.timescale, dts:sm.dts/sm.timescale, d:sm.duration/sm.timescale, key:!!sm.is_sync}; })
        .filter(x=>x.size>0&&x.off>=0&&x.off+x.size<=file.size)}; };
    const v=info.videoTracks&&info.videoTracks[0], a=info.audioTracks&&info.audioTracks[0];
    if(!v) throw new Error('영상 트랙이 없어요.');
    const V=listOf(v); V.list.sort((x,y)=>x.dts-y.dts);
    const e=V.trak.mdia.minf.stbl.stsd.entries[0], box=e.avcC||e.hvcC||e.vpcC||e.av1C;
    let desc; if(box){ const ds=new DataStream(undefined,0,DataStream.BIG_ENDIAN); box.write(ds); desc=new Uint8Array(ds.buffer,8); }
    V.cfg={codec:v.codec, codedWidth:v.video.width, codedHeight:v.video.height, description:desc};
    let A=null;
    if(a){ A=listOf(a); A.list.sort((x,y)=>x.t-y.t);
      let ad; try{ ad=A.trak.mdia.minf.stbl.stsd.entries[0].esds.esd.descs[0].descs[0].data; }catch(err){}
      A.cfg={codec:a.codec, sampleRate:a.audio.sample_rate, numberOfChannels:a.audio.channel_count, description:ad}; }
    file._idx={V, A, dur: info.duration/info.timescale};
    return file._idx;
  }
  async function* readSeq(file, list){   // 조각을 순서대로, 가까운 것끼리 묶어서 읽음(한 번에 최대 16MB)
    for(let i=0;i<list.length;){
      let j=i+1, a=list[i].off, e=a+list[i].size;
      while(j<list.length && j-i<600){ const x=list[j]; const na=Math.min(a,x.off), ne=Math.max(e,x.off+x.size); if(ne-na>16*1048576) break; a=na; e=ne; j++; }
      const buf=new Uint8Array(await file.slice(a,e).arrayBuffer());
      for(let k=i;k<j;k++) yield {x:list[k], data:buf.subarray(list[k].off-a, list[k].off-a+list[k].size)};
      i=j; }
  }
  // 창을 내려도 느려지지 않게: 짧은 기다림은 타이머 대신 MessageChannel, 인코더 대기는 dequeue 이벤트
  const tick=()=>new Promise(r=>{ const c=new MessageChannel(); c.port1.onmessage=()=>{ c.port1.close(); r(); }; c.port2.postMessage(0); });
  const sleep=()=>tick();
  const drained=(codec, max)=>new Promise(r=>{ if(codec.encodeQueueSize<=max) return r(); let to=null; if('ondequeue' in codec){ const h=()=>{ if(codec.encodeQueueSize<=max){ codec.removeEventListener('dequeue',h); clearTimeout(to); r(); } }; codec.addEventListener('dequeue',h); to=setTimeout(()=>{ codec.removeEventListener('dequeue',h); r(); }, 1000); } else tick().then(r); });   // 1초 넘게 소식이 없으면 일단 넘어가서 오류를 확인

  /* ---------- 2) 원본 영상 프레임 꺼내기 (원하는 시각의 프레임을 차례로) ---------- */
  async function frameSource(file, V, A, B, fps, sw){
    const L=V.list; let k0=0;
    for(let i=0;i<L.length;i++){ if(L[i].key && L[i].t<=A+0.001) k0=i; if(L[i].dts>A+1) break; }
    let k1=L.length; for(let i=k0;i<L.length;i++){ if(L[i].dts>B+1.5){ k1=i; break; } }
    const feed=readSeq(file, L.slice(k0,k1));
    const ready=[]; let fed=0, outN=0, done=false, flushed=false, err=null, wake=null, lim=6;   // lim: 결과를 기다리며 미리 넣어 둘 조각 수 (해독기마다 달라서 늘려 감)
    const dec=new VideoDecoder({ output:f=>{ outN++; ready.push(f); ready.sort((a,b)=>a.timestamp-b.timestamp); if(wake){ const w=wake; wake=null; w(); } }, error:e=>{ err=e; if(wake){ const w=wake; wake=null; w(); } } });
    let cfg={...V.cfg, hardwareAcceleration: sw?'prefer-software':'prefer-hardware'};
    if(!(await VideoDecoder.isConfigSupported(cfg)).supported) cfg={...V.cfg};
    if(!(await VideoDecoder.isConfigSupported(cfg)).supported) throw new Error('이 컴퓨터의 크롬이 녹화 영상 형식('+V.cfg.codec+')을 읽지 못해요.');
    dec.configure(cfg);
    const waitOut=()=>new Promise(r=>{ wake=()=>r(true); const me=wake; setTimeout(()=>{ if(wake===me){ wake=null; r(false); } }, 200); });
    return {
      async get(tUs){                       // tUs(마이크로초)에 보여야 할 프레임
        const half=1e6/fps/2;
        while(!(ready.length && ready[ready.length-1].timestamp>tUs+half)){
          if(err) throw err;
          if(done){ if(!flushed){ flushed=true; await dec.flush(); continue; } break; }
          if(fed-outN>=lim){ const got=await waitOut(); if(!got && lim<64) lim+=4; if(got || fed-outN>=lim) continue; }   // 몇 장을 모아야 내보내는 해독기도 있어서, 소식이 없으면 더 넣어 줌
          const n=await feed.next(); if(n.done){ done=true; continue; }
          dec.decode(new EncodedVideoChunk({type:n.value.x.key?'key':'delta', timestamp:Math.round(n.value.x.t*1e6), duration:Math.round(n.value.x.d*1e6), data:n.value.data})); fed++;
          if(dec.decodeQueueSize>4) await waitOut();
        }
        if(err) throw err;
        let bi=-1; for(let i=0;i<ready.length;i++){ if(ready[i].timestamp<=tUs+half) bi=i; else break; }
        if(bi<0) bi=0; for(let i=0;i<bi;i++) ready[i].close(); ready.splice(0,bi);
        return ready[0]||null;
      },
      close(){ ready.forEach(f=>f.close()); ready.length=0; try{ dec.close(); }catch(e){} }
    };
  }

  /* ---------- 3) mp4 파일 쓰기 (영상 H.264 + 소리 AAC/Opus) ---------- */
  const u8=(...a)=>Uint8Array.from(a);
  const u16=v=>u8(v>>8&255, v&255), u32=v=>u8(v>>>24&255, v>>>16&255, v>>>8&255, v&255);
  const u64=v=>{ const h=Math.floor(v/4294967296), l=v>>>0; return cat(u32(h),u32(l)); };
  const str=s=>Uint8Array.from(s,c=>c.charCodeAt(0));
  function cat(...a){ const n=a.reduce((x,y)=>x+y.length,0), o=new Uint8Array(n); let p=0; for(const b of a){ o.set(b,p); p+=b.length; } return o; }
  const box=(t,...p)=>{ const b=cat(...p); return cat(u32(b.length+8), str(t), b); };
  const fbox=(t,v,f,...p)=>box(t, u8(v, f>>16&255, f>>8&255, f&255), ...p);
  const MATRIX=cat(u32(0x10000),u32(0),u32(0),u32(0),u32(0x10000),u32(0),u32(0),u32(0),u32(0x40000000));
  function runs(arr){ const r=[]; for(const x of arr){ if(r.length && r[r.length-1][1]===x) r[r.length-1][0]++; else r.push([1,x]); } return r; }
  function stblOf(T, base){
    const S=T.samples, n=S.length;
    const pts=S.map(s=>Math.round(s.pts*T.ts/1e6)), dts=pts.slice().sort((a,b)=>a-b);
    const d=dts.map((x,i)=> i<n-1 ? dts[i+1]-x : Math.max(1,Math.round(S[i].dur*T.ts/1e6)));
    const parts=[ fbox('stsd',0,0,u32(1),T.entry), fbox('stts',0,0,u32(runs(d).length),...runs(d).map(([c,x])=>cat(u32(c),u32(x)))) ];
    if(T.video){ const ks=[]; S.forEach((s,i)=>{ if(s.key) ks.push(i+1); }); parts.push(fbox('stss',0,0,u32(ks.length),...ks.map(u32)));
      const off=pts.map((p,i)=>p-dts[i]); if(off.some(x=>x!==0)){ const r=runs(off); parts.push(fbox('ctts',1,0,u32(r.length),...r.map(([c,x])=>cat(u32(c),u32(x>>>0))))); } }
    const sizes=new Uint8Array(n*4), offs=new Uint8Array(n*8), dv1=new DataView(sizes.buffer), dv2=new DataView(offs.buffer);
    S.forEach((s,i)=>{ dv1.setUint32(i*4,s.size); dv2.setBigUint64(i*8, BigInt(base+s.off)); });
    parts.push(fbox('stsc',0,0,u32(1),u32(1),u32(1),u32(1)), fbox('stsz',0,0,u32(0),u32(n),sizes), fbox('co64',0,0,u32(n),offs));
    return {box:box('stbl',...parts), dur:d.reduce((x,y)=>x+y,0)};
  }
  function trakOf(T, id, base){
    const st=stblOf(T, base), durMs=Math.round(st.dur*1000/T.ts);
    const tkhd=fbox('tkhd',0,3,u32(0),u32(0),u32(id),u32(0),u32(durMs),u32(0),u32(0),u16(0),u16(0),u16(T.video?0:0x100),u16(0),MATRIX,u32((T.w||0)*65536),u32((T.h||0)*65536));
    const mdhd=fbox('mdhd',0,0,u32(0),u32(0),u32(T.ts),u32(st.dur),u16(0x55c4),u16(0));
    const hdlr=fbox('hdlr',0,0,u32(0),str(T.video?'vide':'soun'),u32(0),u32(0),u32(0),str(T.video?'VideoHandler\0':'SoundHandler\0'));
    const mh=T.video? fbox('vmhd',0,1,u16(0),u16(0),u16(0),u16(0)) : fbox('smhd',0,0,u16(0),u16(0));
    const dinf=box('dinf', fbox('dref',0,0,u32(1), fbox('url ',0,1)));
    return {box:box('trak', tkhd, box('mdia', mdhd, hdlr, box('minf', mh, dinf, st.box))), durMs};
  }
  function videoEntry(w,h,desc){
    return box('avc1', new Uint8Array(6), u16(1), new Uint8Array(16), u16(w), u16(h), u32(0x480000), u32(0x480000), u32(0), u16(1), new Uint8Array(32), u16(0x18), u16(0xffff), box('avcC', desc));
  }
  function audioEntry(codec, sr, ch, desc){
    const head=cat(new Uint8Array(6), u16(1), new Uint8Array(8), u16(ch), u16(16), u16(0), u16(0), u32((codec==='opus'?48000:sr)*65536>>>0));
    if(codec==='opus'){
      let pre=312, inSr=sr; if(desc && desc.length>=19 && String.fromCharCode(...desc.subarray(0,8))==='OpusHead'){ const dv=new DataView(desc.buffer,desc.byteOffset); pre=dv.getUint16(10,true); inSr=dv.getUint32(12,true); }
      return box('Opus', head, box('dOps', u8(0, ch), u16(pre), u32(inSr), u16(0), u8(0)));
    }
    const asc=desc||u8(0x11,0x90);
    const dsi=cat(u8(5,asc.length),asc), dcd=cat(u8(0x40,0x15,0,0,0),u32(192000),u32(160000),dsi), sl=u8(6,1,2);
    const es=cat(u16(1),u8(0), u8(4,dcd.length), dcd, sl);
    return box('mp4a', head, fbox('esds',0,0, u8(3, es.length), es));
  }
  class Writer{
    constructor(){ this.parts=[]; this.pend=[]; this.pendN=0; this.size=0; this.tracks=[]; }
    track(o){ const T={samples:[], ...o}; this.tracks.push(T); return T; }
    add(T, chunk){ const b=new Uint8Array(chunk.byteLength); chunk.copyTo(b);
      T.samples.push({off:this.size, size:b.length, pts:chunk.timestamp, dur:chunk.duration||0, key:chunk.type==='key'});
      this.pend.push(b); this.pendN+=b.length; this.size+=b.length; if(this.pendN>64*1048576) this.cut(); }
    cut(){ if(this.pend.length){ this.parts.push(new Blob(this.pend)); this.pend=[]; this.pendN=0; } }
    finish(){
      this.cut(); const ftyp=box('ftyp', str('isom'), u32(0x200), str('isomiso2avc1mp41'));
      const big=this.size+8>=4294967296, mh= big ? cat(u32(1),str('mdat'),u64(this.size+16)) : cat(u32(this.size+8),str('mdat'));
      const build=base=>{ const tr=this.tracks.filter(T=>T.samples.length).map((T,i)=>trakOf(T,i+1,base)); const dur=Math.max(...tr.map(t=>t.durMs));
        const mvhd=fbox('mvhd',0,0,u32(0),u32(0),u32(1000),u32(dur),u32(0x10000),u16(0x100),new Uint8Array(10),MATRIX,new Uint8Array(24),u32(tr.length+1));
        return box('moov', mvhd, ...tr.map(t=>t.box)); };
      const len=build(0).length, moov=build(ftyp.length+len+mh.length);
      return new Blob([ftyp, moov, mh, ...this.parts], {type:'video/mp4'});
    }
  }

  /* ---------- 쇼츠 화면 (세로 1080×1920) ----------
     가로 영상을 가운데(양옆 side만큼 잘라 크게), 위아래는 흐리게 확대한 같은 영상, 위에는 설교 제목, 아래에는 자막
     o = {side(0~0.45), cropX(0~1), title, sub, caps:[{s,e,t}] (원본 시각)}   (layout:'fill'은 세로 꽉 차게, 지금 화면에서는 안 씀) */
  const SF='"Noto Sans KR","Apple SD Gothic Neo","Malgun Gothic",sans-serif';
  function wrapText(g, text, maxW){ const out=[]; let line='';
    for(const w of String(text||'').split(/\s+/)){ const t=line?line+' '+w:w; if(g.measureText(t).width>maxW && line){ out.push(line); line=w; } else line=t; } if(line) out.push(line); return out; }
  function drawShort(g, W, H, img, iw, ih, srcT, o){
    g.fillStyle='#111'; g.fillRect(0,0,W,H);
    const cap=(o.caps||[]).find(c=>srcT>=c.s && srcT<c.e+0.15);
    if(o.layout==='fill'){
      const cw=ih*W/H, cx=Math.max(0,Math.min(iw-cw,(iw-cw)*(o.cropX??0.5)));
      g.drawImage(img, cx,0,cw,ih, 0,0,W,H);
      const gr=g.createLinearGradient(0,H*0.62,0,H); gr.addColorStop(0,'rgba(0,0,0,0)'); gr.addColorStop(1,'rgba(0,0,0,.7)'); g.fillStyle=gr; g.fillRect(0,H*0.62,W,H*0.38);
      if(cap) drawCap(g, W, cap.t, H*0.74, 64);
      return;
    }
    // 가운데 영상: 양옆을 side만큼 잘라 크게 (성경 구절 화면이 나와도 글자가 덜 잘리게 조금만), 뒤에는 같은 영상을 크게 흐리게
    const side=Math.max(0,Math.min(0.45,o.side??0.15)), cw=iw*(1-side), cx=(iw-cw)*(o.cropX??0.5);
    // 흐린 배경(가우시안 블러): 작은 그림(1/10 크기)에 살짝 흐리게 그린 뒤 크게 늘림 → 보기엔 강한 블러, 계산은 훨씬 적음
    const bw=Math.round(W/10), bh=Math.round(H/10); if(!drawShort.bg || drawShort.bg.width!==bw){ drawShort.bg=new OffscreenCanvas(bw,bh); }
    const bg=drawShort.bg, bgc=bg.getContext('2d'), bs=Math.max(bw/iw,bh/ih)*1.15;
    bgc.filter='blur(3px) brightness(.5)'; bgc.drawImage(img,(bw-iw*bs)/2,(bh-ih*bs)/2,iw*bs,ih*bs); bgc.filter='none';
    g.save(); g.imageSmoothingEnabled=true; g.imageSmoothingQuality='high'; g.drawImage(bg,0,0,W,H); g.restore();
    const vh=W*ih/cw, vy=(H-vh)/2-30; g.drawImage(img,cx,0,cw,ih,0,vy,W,vh);
    g.textAlign='center'; g.textBaseline='alphabetic'; g.fillStyle='#fff';
    g.font=`800 70px ${SF}`; const tl=wrapText(g,o.title,W-140).slice(0,3); const top=vy-60-(tl.length-1)*88;
    tl.forEach((l,i)=>{ g.shadowColor='rgba(0,0,0,.6)'; g.shadowBlur=12; g.fillText(l, W/2, top+i*88); });
    if(o.sub){ g.font=`500 40px ${SF}`; g.fillStyle='rgba(255,255,255,.82)'; g.fillText(o.sub, W/2, top-90); }
    g.shadowBlur=0;
    if(cap) drawCap(g, W, cap.t, vy+vh+110, 58);
  }
  function drawCap(g, W, text, y, size){
    g.textAlign='center'; g.font=`800 ${size}px ${SF}`; const L=wrapText(g,text,W-120).slice(-3);
    g.lineJoin='round'; L.forEach((l,i)=>{ const yy=y+i*size*1.3; g.lineWidth=size*0.22; g.strokeStyle='rgba(0,0,0,.85)'; g.strokeText(l,W/2,yy); g.fillStyle='#fff'; g.fillText(l,W/2,yy); });
  }

  /* ---------- 4) 인코더 고르기 ---------- */
  async function pickVideoCfg(w,h,bitrate,fps){
    const list = fps>31 ? ['avc1.64002a','avc1.4d002a','avc1.640032','avc1.640033'] : ['avc1.640028','avc1.4d0028','avc1.42e028','avc1.640033'];   // 60프레임은 레벨 4.2
    for(const codec of list)
      for(const hw of ['prefer-hardware','no-preference']){
        const c={codec, width:w, height:h, bitrate, framerate:fps, hardwareAcceleration:hw, bitrateMode:'variable', latencyMode:'quality', avc:{format:'avc'}};
        try{ if((await VideoEncoder.isConfigSupported(c)).supported) return c; }catch(e){} }
    throw new Error('이 컴퓨터의 크롬에서 H.264 영상을 만들 수 없어요. 크롬을 최신으로 업데이트해 주세요.');
  }
  async function pickAudioCfg(sr, ch){
    const tries=[{codec:'mp4a.40.2', sampleRate:sr, numberOfChannels:ch, bitrate:160000}];
    if(sr===48000) tries.push({codec:'opus', sampleRate:48000, numberOfChannels:ch, bitrate:128000});
    for(const c of tries){ try{ if((await AudioEncoder.isConfigSupported(c)).supported) return c; }catch(e){} }
    throw new Error('이 컴퓨터의 크롬에서 소리(AAC)를 만들 수 없어요. 크롬을 최신으로 업데이트해 주세요.');
  }

  /* ---------- 5) 만들기 ---------- */
  // job: {file, A, B, intro:ImageBitmap|null, introSec, xfade, endFade, bitrate, onProgress(p,txt), signal:{stop}}
  async function make(job){
    const {file, A, B} = job; const W=job.short?1080:1920, H=job.short?1920:1080;
    const idx=await indexMp4(file);
    const D=job.intro ? job.introSec : 0, X=job.intro ? Math.min(job.xfade, D/2) : 0, lead=D-X;
    const fps = job.fps==='30' ? 30 : srcFps(idx.V);                 // 기본: 원본과 같은 프레임 수 (60프레임 녹화를 30으로 줄이면 움직임이 끊겨 보임)
    const L=lead+(B-A), EF=Math.min(job.endFade||0, (B-A)/2), N=Math.round(L*fps);
    const wr=new Writer(); const say=job.onProgress||(()=>{});
    const stop=()=>{ if(job.signal && job.signal.stop) throw new Error('stop'); };

    /* 소리 먼저 (빠름) */
    if(idx.A){
      const sr=idx.A.cfg.sampleRate, ch=Math.min(2, idx.A.cfg.numberOfChannels||2);
      const acfg=await pickAudioCfg(sr, ch); const osr=acfg.sampleRate;
      const AT=wr.track({video:false, ts:osr, entry:null, codec:acfg.codec.startsWith('opus')?'opus':'aac', sr:osr, ch});
      let aerr=null, adesc=null;
      const enc=new AudioEncoder({output:(c,m)=>{ if(m&&m.decoderConfig&&m.decoderConfig.description&&!adesc) adesc=new Uint8Array(m.decoderConfig.description); wr.add(AT,c); }, error:e=>aerr=e});
      enc.configure(acfg);
      const total=Math.round(L*osr); let cur=0;            // 지금까지 보낸 결과 소리 샘플 수
      const gainAt=i=>{ const t=i/osr; let g=1; if(t<lead) return 0; if(t<lead+0.3) g=(t-lead)/0.3; if(EF>0 && t>L-EF) g=Math.min(g, Math.max(0,(L-t)/EF)); return g; };
      const send=(planes, n)=>{ if(n<=0) return; const data=new Float32Array(n*ch);
        for(let c=0;c<ch;c++){ const p=planes[Math.min(c,planes.length-1)]; for(let i=0;i<n;i++) data[c*n+i]=(p?p[i]:0)*gainAt(cur+i); }
        const ad=new AudioData({format:'f32-planar', sampleRate:osr, numberOfFrames:n, numberOfChannels:ch, timestamp:Math.round(cur*1e6/osr), data}); enc.encode(ad); ad.close(); cur+=n; };
      const silence=n=>{ while(n>0){ const k=Math.min(n,4800); send([], k); n-=k; } };
      silence(Math.min(total, Math.round(lead*osr)));
      // 원본 소리 A~B (리샘플 없이: 결과도 원본과 같은 샘플레이트. opus로 바꿀 때만 48000이어야 함)
      const sel=idx.A.list.filter(x=>x.t+x.d>A-0.1 && x.t<B+0.1);
      let derr=null; const q=[];
      const dec=new AudioDecoder({output:ad=>{ try{ const n=ad.numberOfFrames, pl=[]; for(let c=0;c<Math.min(2,ad.numberOfChannels);c++){ const b=new Float32Array(n); ad.copyTo(b,{planeIndex:c, format:'f32-planar'}); pl.push(b); } q.push({t:ad.timestamp/1e6, sr:ad.sampleRate, pl, n}); }finally{ ad.close(); } }, error:e=>derr=e});
      dec.configure(idx.A.cfg);
      const drain=()=>{ while(q.length){ const a=q.shift(); if(a.sr!==osr) throw new Error('녹화 소리 샘플레이트('+a.sr+')가 달라서 만들 수 없어요.');
        let i0=Math.round((a.t-A+lead)*osr);                // 이 덩어리가 결과에서 들어갈 자리
        let s0=0; if(i0<cur){ s0=cur-i0; i0=cur; } if(s0>=a.n) continue;
        if(i0>cur) silence(Math.min(i0-cur, total-cur));
        const n=Math.min(a.n-s0, total-cur); if(n<=0) continue;
        send(a.pl.map(p=>p.subarray(s0,s0+n)), n); } };
      let k=0;
      for await (const {x,data} of readSeq(file, sel)){
        dec.decode(new EncodedAudioChunk({type:'key', timestamp:Math.round(x.t*1e6), duration:Math.round(x.d*1e6), data}));
        if(++k%200===0){ stop(); await tick(); drain(); if(derr) throw derr; if(aerr) throw aerr; say(0.03*k/sel.length, '소리 준비 중'); await drained(enc, 50); }
      }
      await dec.flush(); dec.close(); drain(); if(cur<total) silence(total-cur);
      await enc.flush(); enc.close(); if(derr) throw derr; if(aerr) throw aerr;
      AT.entry=audioEntry(AT.codec, osr, ch, adesc);
    }

    /* 영상 */
    const vcfg=await pickVideoCfg(W,H,Math.round((job.bitrate||6e6)*(fps>31?1.5:1)),fps);   // 60프레임은 1.5배 비트레이트
    const VT=wr.track({video:true, ts:90000, w:W, h:H, entry:null});
    let verr=null, vdesc=null;
    const enc=new VideoEncoder({output:(c,m)=>{ if(m&&m.decoderConfig&&m.decoderConfig.description&&!vdesc) vdesc=new Uint8Array(m.decoderConfig.description); wr.add(VT,c); }, error:e=>verr=e});
    enc.configure(vcfg);
    const cv=new OffscreenCanvas(W,H), g=cv.getContext('2d',{alpha:false});
    const fit=(img,iw,ih,alpha)=>{ if(!img||alpha<=0) return; const sc=Math.min(W/iw,H/ih), w=iw*sc, h=ih*sc; g.globalAlpha=alpha; g.drawImage(img,(W-w)/2,(H-h)/2,w,h); g.globalAlpha=1; };
    let src=await frameSource(file, idx.V, A, B, fps), swTried=false;
    const getFrame=async tUs=>{ for(;;){ let to; const r=await Promise.race([src.get(tUs), new Promise(res=>to=setTimeout(()=>res('stall'),45000))]); clearTimeout(to);
        if(r!=='stall') return r;
        if(swTried) throw new Error('원본 영상 읽기가 멈췄어요. 멈추기 후 다시 해 보거나, 크롬을 다시 켜고 해 주세요.');
        swTried=true; try{ src.close(); }catch(e){} say(null,'원본 영상 읽기가 느려서 다른 방식으로 다시 읽는 중…');
        src=await frameSource(file, idx.V, Math.max(A, tUs/1e6-1), B, fps, true); } };   // 하드웨어 해독기가 멈추면 소프트웨어로 한 번 다시
    const t0=performance.now(), hist=[];
    try{
      for(let n=0;n<N;n++){
        if(n%15===0){ stop(); if(verr) throw verr; }
        const t=n/fps; g.fillStyle='#000'; g.fillRect(0,0,W,H);
        if(t<D && job.intro) fit(job.intro, job.intro.width, job.intro.height, 1);
        if(t>=lead){ const f=await getFrame(Math.round((A+t-lead)*1e6)); const k=X>0&&t<D ? (t-lead)/X : 1;
          if(f){ if(job.short) drawShort(g, W, H, f, f.displayWidth, f.displayHeight, A+t-lead, job.short); else fit(f, f.displayWidth, f.displayHeight, k); } }
        if(EF>0 && t>L-EF){ g.globalAlpha=1-Math.max(0,(L-t)/EF); g.fillStyle='#000'; g.fillRect(0,0,W,H); g.globalAlpha=1; }
        const vf=new VideoFrame(cv,{timestamp:Math.round(t*1e6), duration:Math.round(1e6/fps)});
        enc.encode(vf,{keyFrame:n%Math.round(fps*2)===0}); vf.close();
        await drained(enc, 6);
        if(n%30===0){   // 남은 시간: 첫 화면(제목)은 원본을 안 읽어서 아주 빨라요. 실제 설교 장면을 만든 최근 1분 속도로만 계산
          const now=performance.now(); if(t>=lead){ hist.push([now,n]); while(hist.length>2 && now-hist[0][0]>60000) hist.shift(); }
          const span=hist.length>1 ? (hist[hist.length-1][0]-hist[0][0])/1000 : 0;
          const tail = span>=15 ? (()=>{ const left=(N-n)/((hist[hist.length-1][1]-hist[0][1])/span); return ` · 남은 시간 약 ${left>90?Math.ceil(left/60)+'분':Math.ceil(left)+'초'}`; })() : ' · 남은 시간 계산 중';
          say(0.03+0.97*n/N, `영상 만드는 중 ${Math.floor(n*100/N)}%${tail}`); }
      }
      await enc.flush();
    } finally { src.close(); try{ enc.close(); }catch(e){} }
    if(verr) throw verr;
    VT.entry=videoEntry(W,H,vdesc);
    say(1,'마무리 중');
    return {blob:wr.finish(), len:L, fps};
  }
  return {make, indexMp4, FPS, srcFps, drawShort, _Writer:Writer, _audioEntry:audioEntry, _videoEntry:videoEntry};
})();
