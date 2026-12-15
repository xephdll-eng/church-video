/* © 2026 96Lab(나인식스랩) 정현우. All rights reserved. 무단 복제·수정·재배포 금지. LICENSE 참고 */
/* 영상 도입부 이미지 — 1부 찬양·2부 찬양·설교 제목 그림 3장 (1920×1080)
   주일오전예배 PPT 36~38번 슬라이드와 같은 배경·위치로 그림. 글꼴은 무료 글꼴 나눔고딕. */
(function(root){
  const SW = 12192000;                   // 원본 PPT 슬라이드 가로(EMU) — 위치 값을 원본 단위 그대로 씀
  const PT = 12700;                      // 1pt = 12700 EMU
  const BROWN = '86530B', GRAY = '6B6767', BLACK = '000000';
  // 원본 PPT 슬라이드에서 잰 위치 (나눔고딕으로 그렸을 때 원본과 같은 자리에 오도록 맞춤)
  const L = {
    sub:   {x:1500000, y:2635000, sz:30},                 // '1부_드림성가대' (찬 양 밑줄 아래)
    song:  {x:1459684, y:3483237, sz:32, min:24, maxW:6500000},
    title: {x:1384184, bottom:3378200, sz:36, min:28, maxW:6300000},
    verse: {x:1384184, y:3629292, sz:28},
    name:  {x:1417740, y:4266547, sz:36, roleSz:24}
  };
  const INS_L = 91440, INS_T = 45720;    // 글상자 안쪽 여백(기본값)
  const LINE = 1.33;                     // 한 줄 높이(글자 크기 배수)
  const BASE = 1.03;                     // 줄 맨 위에서 글자 기준선까지(글자 크기 배수, PowerPoint 화면에 맞춤)
  const BASE_B = 0.17;                   // 아래 맞춤 글상자(설교 제목) 보정

  /* ---------- 배치 계산 (글자 폭은 measure(text, bold, ptSize) → EMU 로 받음) ---------- */
  function fitSize(measure, text, bold, sz, min, maxW){
    let s = sz;
    while(s > min && measure(text, bold, s) > maxW) s -= 2;
    return s;
  }
  function splitMiddle(t){
    const sp = [...t].map((c,i)=>c===' '?i:-1).filter(i=>i>=0);
    if(!sp.length) return [t];
    const mid = t.length/2, cut = sp.reduce((a,b)=>Math.abs(b-mid)<Math.abs(a-mid)?b:a);
    return [t.slice(0,cut).trim(), t.slice(cut+1).trim()];
  }
  function titleLines(measure, raw){
    const one = raw.replace(/\s*\n\s*/g,' ').trim();
    const T = L.title;
    let sz = fitSize(measure, one, true, T.sz, T.min, T.maxW);
    if(measure(one, true, sz) <= T.maxW) return {lines:[one], sz};
    // 한 줄에 안 들어가면 두 줄로(썸네일에서 Enter로 나눈 자리가 있으면 그 자리에서)
    let lines = /\n/.test(raw) ? raw.split(/\n+/).map(s=>s.trim()).filter(Boolean) : splitMiddle(one);
    sz = T.sz;
    while(sz > 24 && Math.max(...lines.map(l=>measure(l, true, sz))) > T.maxW) sz -= 2;
    return {lines, sz};
  }

  // 그림에 들어갈 글자 목록
  function layout(kind, D, measure){
    const boxes = [];
    if(kind === 'choir'){
      const sub = [{t:`${D.part}_`, sz:L.sub.sz, color:GRAY}, {t:`${D.choir}성가대`, sz:L.sub.sz, b:true, color:BROWN}];
      boxes.push({name:'성가대', x:L.sub.x, y:L.sub.y, paras:[sub]});
      const song = D.song || '';
      const sz = fitSize(measure, song, false, L.song.sz, L.song.min, L.song.maxW);
      boxes.push({name:'곡명', x:L.song.x, y:L.song.y, paras:[[{t:song, sz, color:BLACK}]]});
    } else {
      const T = titleLines(measure, D.title || '');
      // 첫 줄은 원본 자리 그대로, 두 줄이면 아래로 늘어나고 본문·설교자도 그만큼 내려감
      const lh = T.sz * LINE * PT, extra = Math.round((T.lines.length-1) * lh);
      const h = T.lines.length * lh + 2*INS_T;
      boxes.push({name:'설교 제목', x:L.title.x, y:Math.round(L.title.bottom + extra - h), h:Math.round(h), anchor:'b',
                  paras:T.lines.map(t=>[{t, sz:T.sz, b:true, color:BLACK}])});
      if(D.verse) boxes.push({name:'성경 본문', x:L.verse.x, y:L.verse.y + extra, paras:[[{t:D.verse, sz:L.verse.sz, color:BLACK}]]});
      if(D.preacher && D.preacher.name){
        const runs = [{t:D.preacher.name, sz:L.name.sz, b:true, color:BLACK}];
        if(D.preacher.role){ runs.push({t:' ', sz:L.name.sz, color:BLACK}); runs.push({t:D.preacher.role, sz:L.name.roleSz, b:true, color:BLACK}); }
        boxes.push({name:'설교자', x:L.name.x, y:L.name.y + extra, paras:[runs]});
      }
    }
    // 크기 채우기
    for(const b of boxes){
      const w = Math.max(...b.paras.map(p=>p.reduce((s,r)=>s+measure(r.t, !!r.b, r.sz),0)));
      const lh = Math.max(...b.paras.map(p=>Math.max(...p.map(r=>r.sz)))) * LINE * PT;
      b.w = Math.round(Math.max(w, 300000) + 2*INS_L + 60000);
      if(!b.h) b.h = Math.round(lh * b.paras.length + 2*INS_T);
    }
    return boxes;
  }

  /* ---------- 그리기 (캔버스 1920×1080) ---------- */
  function draw(ctx, bgImg, boxes, cssFont){
    const W = ctx.canvas.width, H = ctx.canvas.height, k = W/SW;
    ctx.clearRect(0,0,W,H);
    if(bgImg) ctx.drawImage(bgImg, 0, 0, W, H); else { ctx.fillStyle='#f3ead8'; ctx.fillRect(0,0,W,H); }
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    for(const b of boxes){
      const n = b.paras.length;
      const lhs = b.paras.map(p=>Math.max(...p.map(r=>r.sz))*LINE*PT);
      const textH = lhs.reduce((a,c)=>a+c,0);
      let top = b.anchor==='b' ? b.y + b.h - INS_T - textH + Math.max(...b.paras[n-1].map(r=>r.sz))*BASE_B*PT : b.y + INS_T;
      b.paras.forEach((p,i)=>{
        const big = Math.max(...p.map(r=>r.sz));
        const base = top + big*BASE*PT;
        let x = b.x + INS_L;
        for(const r of p){
          ctx.font = `${r.b?700:400} ${r.sz*PT*k}px ${cssFont}`;
          ctx.fillStyle = '#'+r.color;
          ctx.fillText(r.t, x*k, base*k);
          x += ctx.measureText(r.t).width / k;
        }
        top += lhs[i];
      });
    }
  }

  root.IntroImage = { layout, draw, L };
})(typeof window !== 'undefined' ? window : globalThis);
