/* 주일 PPT 편집기 — pptx를 열어 글자 바꾸기, 슬라이드 복제·삭제, 다른 pptx의 슬라이드 가져오기. (zip.js 필요) */
const PPT = (()=>{
  const NS={ p:'http://schemas.openxmlformats.org/presentationml/2006/main', a:'http://schemas.openxmlformats.org/drawingml/2006/main',
    r:'http://schemas.openxmlformats.org/officeDocument/2006/relationships', rel:'http://schemas.openxmlformats.org/package/2006/relationships',
    ct:'http://schemas.openxmlformats.org/package/2006/content-types' };
  const T={ slide:'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide', layout:'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout',
    master:'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster', notes:'http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide' };
  const SLIDE_CT='application/vnd.openxmlformats-officedocument.presentationml.slide+xml';
  const td=new TextDecoder(), te=new TextEncoder();
  const dirOf=p=>p.slice(0,p.lastIndexOf('/')+1), baseOf=p=>p.slice(p.lastIndexOf('/')+1);
  const relsOf=p=>dirOf(p)+'_rels/'+baseOf(p)+'.rels';
  function resolve(from, target){ if(target.startsWith('/')) return target.slice(1); const parts=(dirOf(from)+target).split('/'), out=[];
    for(const s of parts){ if(s==='..') out.pop(); else if(s!=='.') out.push(s); } return out.join('/'); }
  function relTarget(from, to){ const a=dirOf(from).split('/').filter(Boolean), b=to.split('/'); let i=0; while(i<a.length && i<b.length-1 && a[i]===b[i]) i++;
    return '../'.repeat(a.length-i)+b.slice(i).join('/'); }
  const kids=(el,ns,name)=>[...el.childNodes].filter(n=>n.nodeType===1 && n.namespaceURI===ns && n.localName===name);
  const all=(el,ns,name)=>[...el.getElementsByTagNameNS(ns,name)];

  class Deck{
    constructor(files){ this.files=files; this.docs=new Map(); }
    static async open(buf){ return new Deck(await ZIP.read(buf)); }
    has(p){ return this.files.has(p) || this.docs.has(p); }
    doc(p){ if(!this.docs.has(p)){ const f=this.files.get(p); if(!f) return null; this.docs.set(p, new DOMParser().parseFromString(td.decode(f),'application/xml')); } return this.docs.get(p); }
    setDoc(p,d){ this.docs.set(p,d); this.files.set(p,new Uint8Array(0)); }
    raw(p){ if(this.docs.has(p)) return te.encode(new XMLSerializer().serializeToString(this.docs.get(p))); return this.files.get(p); }
    del(p){ this.files.delete(p); this.docs.delete(p); }
    rels(p){ const rp=relsOf(p); let d=this.doc(rp);
      if(!d){ d=new DOMParser().parseFromString(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${NS.rel}"/>`,'application/xml'); this.setDoc(rp,d); }
      return d; }
    relList(p){ return kids(this.rels(p).documentElement, NS.rel, 'Relationship').map(e=>({el:e, id:e.getAttribute('Id'), type:e.getAttribute('Type'), target:e.getAttribute('Target'), ext:e.getAttribute('TargetMode')==='External', path: e.getAttribute('TargetMode')==='External'?null:resolve(p,e.getAttribute('Target'))})); }
    addRel(p, type, targetPath){ const d=this.rels(p), root=d.documentElement; const ids=kids(root,NS.rel,'Relationship').map(e=>+(e.getAttribute('Id')||'').replace(/\D/g,'')||0);
      const id='rId'+(Math.max(0,...ids)+1); const e=d.createElementNS(NS.rel,'Relationship'); e.setAttribute('Id',id); e.setAttribute('Type',type); e.setAttribute('Target',relTarget(p,targetPath)); root.appendChild(e); return id; }
    ct(){ return this.doc('[Content_Types].xml'); }
    ctOf(p){ const root=this.ct().documentElement; const o=kids(root,NS.ct,'Override').find(e=>e.getAttribute('PartName')==='/'+p); if(o) return {override:o.getAttribute('ContentType')};
      const ext=p.split('.').pop().toLowerCase(); const d=kids(root,NS.ct,'Default').find(e=>e.getAttribute('Extension').toLowerCase()===ext); return d?{def:d.getAttribute('ContentType')}:{}; }
    setCt(p, info){ const d=this.ct(), root=d.documentElement;
      if(info.override){ const e=d.createElementNS(NS.ct,'Override'); e.setAttribute('PartName','/'+p); e.setAttribute('ContentType',info.override); root.appendChild(e); }
      else if(info.def){ const ext=p.split('.').pop().toLowerCase(); if(!kids(root,NS.ct,'Default').some(e=>e.getAttribute('Extension').toLowerCase()===ext)){ const e=d.createElementNS(NS.ct,'Default'); e.setAttribute('Extension',ext); e.setAttribute('ContentType',info.def); root.insertBefore(e, root.firstChild); } } }
    unique(dir, base, ext){ let n=1; while(this.has(`${dir}${base}${n}.${ext}`)) n++; return `${dir}${base}${n}.${ext}`; }
    get presPath(){ return 'ppt/presentation.xml'; }
    slideIdList(){ return all(this.doc(this.presPath).documentElement, NS.p, 'sldIdLst')[0]; }
    slides(){ const rl=this.relList(this.presPath); return kids(this.slideIdList(),NS.p,'sldId').map(e=>rl.find(r=>r.id===e.getAttributeNS(NS.r,'id')).path); }
    size(){ const s=all(this.doc(this.presPath).documentElement,NS.p,'sldSz')[0]; return {cx:+s.getAttribute('cx'), cy:+s.getAttribute('cy')}; }
    /* 슬라이드를 목록의 pos 자리에 끼움 */
    registerSlide(path, pos){
      const id=this.addRel(this.presPath, T.slide, path); const lst=this.slideIdList();
      const ids=kids(lst,NS.p,'sldId').map(e=>+e.getAttribute('id')); const e=this.doc(this.presPath).createElementNS(NS.p,'p:sldId');
      e.setAttribute('id', String(Math.max(255,...ids)+1)); e.setAttributeNS(NS.r,'r:id',id);
      const cur=kids(lst,NS.p,'sldId'); lst.insertBefore(e, cur[pos]||null);
      this.setCt(path,{override:SLIDE_CT});
    }
    removeSlide(path){
      const rl=this.relList(this.presPath), r=rl.find(x=>x.path===path); if(!r) return;
      kids(this.slideIdList(),NS.p,'sldId').filter(e=>e.getAttributeNS(NS.r,'id')===r.id).forEach(e=>e.remove()); r.el.remove();
      // 다른 슬라이드에서 이 슬라이드로 가는 링크 정리
      for(const s of this.slides()) for(const x of this.relList(s)) if(x.path===path){ x.el.remove(); this.dropLinks(s, x.id); }
    }
    dropLinks(slidePath, rid){ const d=this.doc(slidePath); for(const tag of ['hlinkClick','hlinkMouseOver']) all(d.documentElement,NS.a,tag).filter(e=>e.getAttributeNS(NS.r,'id')===rid).forEach(e=>e.remove()); }
    /* 같은 파일 안에서 슬라이드 복제 (그림 등은 함께 씀) */
    cloneSlide(path, pos){
      const np=this.unique('ppt/slides/','slide','xml');
      this.setDoc(np, new DOMParser().parseFromString(new XMLSerializer().serializeToString(this.doc(path)),'application/xml'));
      const src=this.relList(path).filter(r=>r.type!==T.notes && r.type!==T.slide);
      const d=this.rels(np), root=d.documentElement;
      for(const r of src){ const e=d.createElementNS(NS.rel,'Relationship'); e.setAttribute('Id',r.id); e.setAttribute('Type',r.type); e.setAttribute('Target',r.ext?r.target:relTarget(np,r.path)); if(r.ext) e.setAttribute('TargetMode','External'); root.appendChild(e); }
      const keep=new Set(src.map(r=>r.id)); for(const tag of ['hlinkClick','hlinkMouseOver']) all(this.doc(np).documentElement,NS.a,tag).filter(e=>{ const id=e.getAttributeNS(NS.r,'id'); return id && !keep.has(id); }).forEach(e=>e.remove());
      this.registerSlide(np, pos); return np;
    }
    /* 다른 pptx의 부품(그림 등)을 복사해 오기 */
    copyPart(src, sp, memo){
      if(memo.has(sp)) return memo.get(sp);
      const ext=(sp.split('.').pop()||'bin'), base=baseOf(sp).replace(/\d*\.[^.]+$/,'')||'part';
      const np=this.unique(dirOf(sp), base+'_g', ext); memo.set(sp,np);
      this.files.set(np, src.raw(sp)); this.setCt(np, src.ctOf(sp));
      if(src.has(relsOf(sp))){ for(const r of src.relList(sp)){ if(r.ext || [T.slide,T.layout,T.master,T.notes].includes(r.type)) continue; const nn=this.copyPart(src, r.path, memo); }
        // rels를 새 이름으로
        const d=new DOMParser().parseFromString(new XMLSerializer().serializeToString(src.rels(sp)),'application/xml');
        for(const e of kids(d.documentElement,NS.rel,'Relationship')){ if(e.getAttribute('TargetMode')==='External') continue; const t=resolve(sp,e.getAttribute('Target')); if(memo.has(t)) e.setAttribute('Target', relTarget(np, memo.get(t))); else e.remove(); }
        this.setDoc(relsOf(np), d); }
      return np;
    }
    /* 다른 pptx(src)의 슬라이드들을 pos 자리에 가져오기. layoutPath: 이 파일에서 쓸 레이아웃 */
    importSlides(src, srcSlides, pos, layoutPath){
      const memo=new Map(), map=new Map(), made=[];
      const {cx:W,cy:H}=this.size(), {cx:sw,cy:sh}=src.size(); const sc=Math.min(W/sw,H/sh), dx=Math.round((W-sw*sc)/2), dy=Math.round((H-sh*sc)/2);
      const scale= Math.abs(sc-1)>0.001 || dx || dy;
      srcSlides.forEach(()=>{}); // 이름 먼저 정해 두기 (슬라이드끼리 링크를 위해)
      for(const s of srcSlides){ const np=this.unique('ppt/slides/','slide','xml'); map.set(s,np); this.files.set(np,new Uint8Array(0)); }
      srcSlides.forEach((s,i)=>{
        const np=map.get(s); const d=new DOMParser().parseFromString(new XMLSerializer().serializeToString(src.doc(s)),'application/xml'); const root=d.documentElement;
        const rd=new DOMParser().parseFromString(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${NS.rel}"/>`,'application/xml'); const rr=rd.documentElement;
        const add=(id,type,target,ext)=>{ const e=rd.createElementNS(NS.rel,'Relationship'); e.setAttribute('Id',id); e.setAttribute('Type',type); e.setAttribute('Target',target); if(ext) e.setAttribute('TargetMode','External'); rr.appendChild(e); };
        let srcLayout=null;
        for(const r of src.relList(s)){
          if(r.type===T.notes) continue;
          if(r.type===T.layout){ srcLayout=r.path; add(r.id, T.layout, relTarget(np, layoutPath)); continue; }
          if(r.type===T.slide){ if(map.has(r.path)) add(r.id, T.slide, relTarget(np, map.get(r.path))); else for(const tag of ['hlinkClick','hlinkMouseOver']) all(root,NS.a,tag).filter(e=>e.getAttributeNS(NS.r,'id')===r.id).forEach(e=>e.remove()); continue; }
          if(r.ext){ add(r.id, r.type, r.target, true); continue; }
          add(r.id, r.type, relTarget(np, this.copyPart(src, r.path, memo)));
        }
        const ids=()=>kids(rr,NS.rel,'Relationship').map(e=>+e.getAttribute('Id').replace(/\D/g,'')||0);
        // 배경: 슬라이드에 없으면 원래 레이아웃·마스터의 배경을 슬라이드로 옮김
        const cSld=kids(root,NS.p,'cSld')[0];
        if(srcLayout && !kids(cSld,NS.p,'bg').length){
          const srcMaster=(src.relList(srcLayout).find(r=>r.type===T.master)||{}).path;
          for(const part of [srcLayout, srcMaster]){ if(!part) continue; const bg=kids(kids(src.doc(part).documentElement,NS.p,'cSld')[0],NS.p,'bg')[0]; if(!bg) continue;
            const nb=d.importNode(bg,true);
            for(const el of [nb, ...nb.getElementsByTagName('*')]) for(const at of [...(el.attributes||[])]) if(at.namespaceURI===NS.r){ const rel=src.relList(part).find(r=>r.id===at.value); if(!rel||rel.ext) continue;
              const nid='rId'+(Math.max(0,...ids())+1); add(nid, rel.type, relTarget(np, this.copyPart(src, rel.path, memo))); el.setAttributeNS(NS.r, at.name, nid); }
            cSld.insertBefore(nb, cSld.firstChild); break; }
        }
        // 자리표시자(제목 등)가 위치를 레이아웃에서 물려받으면, 위치를 슬라이드에 적어 둠
        if(srcLayout){ const srcMaster=(src.relList(srcLayout).find(r=>r.type===T.master)||{}).path;
          for(const sp of all(root,NS.p,'sp')){ const ph=all(sp,NS.p,'ph')[0]; if(!ph) continue; const spPr=kids(sp,NS.p,'spPr')[0]; if(!spPr || kids(spPr,NS.a,'xfrm').length) continue;
            const type=ph.getAttribute('type')||'body', idx=ph.getAttribute('idx')||'';
            for(const part of [srcLayout, srcMaster]){ if(!part) continue; const m=all(src.doc(part).documentElement,NS.p,'sp').find(s2=>{ const p2=all(s2,NS.p,'ph')[0]; return p2 && ((idx && p2.getAttribute('idx')===idx) || (p2.getAttribute('type')||'body')===type); });
              const xf=m && all(m,NS.a,'xfrm')[0]; if(xf){ spPr.insertBefore(d.importNode(xf,true), spPr.firstChild); break; } } } }
        // 크기가 다른 파일이면 비율을 지켜 맞춤
        if(scale){ for(const tag of ['off','chOff']) for(const e of all(root,NS.a,tag)){ e.setAttribute('x',Math.round(+e.getAttribute('x')*sc+dx)); e.setAttribute('y',Math.round(+e.getAttribute('y')*sc+dy)); }
          for(const tag of ['ext','chExt']) for(const e of all(root,NS.a,tag)) if(e.hasAttribute('cx')){ e.setAttribute('cx',Math.round(+e.getAttribute('cx')*sc)); e.setAttribute('cy',Math.round(+e.getAttribute('cy')*sc)); }
          if(sc<0.999) for(const e of [...all(root,NS.a,'rPr'),...all(root,NS.a,'defRPr'),...all(root,NS.a,'endParaRPr')]) if(e.hasAttribute('sz')) e.setAttribute('sz', Math.max(100,Math.round(+e.getAttribute('sz')*sc))); }
        this.setDoc(np,d); this.setDoc(relsOf(np),rd); this.registerSlide(np, pos+i); made.push(np);
      });
      return made;
    }
    /* 안 쓰는 부품 지우기 */
    gc(){
      const seen=new Set(), stack=[]; const visit=p=>{ if(seen.has(p)||!this.has(p)) return; seen.add(p); stack.push(p); };
      const root=kids(this.doc('_rels/.rels').documentElement,NS.rel,'Relationship'); root.forEach(e=>{ if(e.getAttribute('TargetMode')!=='External') visit(resolve('',e.getAttribute('Target'))); });
      while(stack.length){ const p=stack.pop(); if(!this.has(relsOf(p))) continue; for(const r of this.relList(p)) if(!r.ext) visit(r.path); }
      for(const p of [...new Set([...this.files.keys(), ...this.docs.keys()])]){
        if(p==='[Content_Types].xml' || p==='_rels/.rels' || seen.has(p)) continue;
        if(p.includes('/_rels/') || p.startsWith('_rels/')){ const owner=p.replace(/_rels\/([^/]+)\.rels$/,'$1'); if(seen.has(owner)) continue; }
        this.del(p); }
      const ct=this.ct().documentElement; kids(ct,NS.ct,'Override').forEach(e=>{ if(!this.has(e.getAttribute('PartName').slice(1))) e.remove(); });
    }
    async build(){ this.gc(); const out=new Map(); for(const p of new Set([...this.files.keys(), ...this.docs.keys()])) out.set(p, this.raw(p)); return ZIP.write(out); }

    /* ---- 글자 ---- */
    shapes(p){ return all(this.doc(p).documentElement,NS.p,'sp').filter(sp=>all(sp,NS.a,'t').length || all(sp,NS.p,'txBody').length); }
    static paraText(pEl){ return all(pEl,NS.a,'t').map(t=>t.textContent).join(''); }
    shapeText(sp){ return all(sp,NS.a,'p').map(Deck.paraText).filter(s=>s.trim()); }
    texts(p){ return this.shapes(p).flatMap(sp=>this.shapeText(sp)); }
    /* 글상자의 글을 바꿈. 첫 문단·첫 글자 모양을 그대로 쓰고, "이름 직분"처럼 끝 낱말 크기가 다르면 그것도 지킴 */
    setText(sp, lines){
      if(!Array.isArray(lines)) lines=[lines];
      const body=all(sp,NS.p,'txBody')[0]; if(!body) return; const ps=kids(body,NS.a,'p'); const p0=ps.find(p=>Deck.paraText(p).trim())||ps[0];
      const runs=kids(p0,NS.a,'r'); const r0=runs[0], rl=runs[runs.length-1];
      const tail = runs.length>=2 && rl && (all(rl,NS.a,'rPr')[0]||{}).getAttribute?.('sz') !== (all(r0,NS.a,'rPr')[0]||{}).getAttribute?.('sz') ? all(rl,NS.a,'t')[0].textContent.trim() : '';
      const doc=sp.ownerDocument;
      const mkRun=(tmpl,text)=>{ const r=tmpl? tmpl.cloneNode(true) : doc.createElementNS(NS.a,'a:r'); if(!tmpl) r.appendChild(doc.createElementNS(NS.a,'a:t')); all(r,NS.a,'t')[0].textContent=text; return r; };
      const newPs=lines.map(line=>{ const np=p0.cloneNode(true); kids(np,NS.a,'r').concat(kids(np,NS.a,'br'),kids(np,NS.a,'fld')).forEach(e=>e.remove());
        const end=kids(np,NS.a,'endParaRPr')[0];
        const m= tail && /^(.*\S)\s+(권사|장로|집사|목사|담임목사|부목사|전도사|강도사|안수집사|원로목사)$/.exec(line);
        const parts = m ? [[r0,m[1]],[runs.length>2?runs[1]:r0,' '],[rl,m[2]]] : [[r0,line]];
        for(const [t,x] of parts) np.insertBefore(mkRun(t,x), end||null); return np; });
      ps.forEach(p=>p.remove()); const end=kids(body,NS.a,'p')[0]; newPs.forEach(p=>body.appendChild(p));
    }
  }

  /* ---------- 성경 ---------- */
  const BOOKS=[['창','창세기'],['출','출애굽기'],['레','레위기'],['민','민수기'],['신','신명기'],['수','여호수아'],['삿','사사기'],['룻','룻기'],['삼상','사무엘상'],['삼하','사무엘하'],['왕상','열왕기상'],['왕하','열왕기하'],['대상','역대상'],['대하','역대하'],['스','에스라'],['느','느헤미야'],['에','에스더'],['욥','욥기'],['시','시편'],['잠','잠언'],['전','전도서'],['아','아가'],['사','이사야'],['렘','예레미야'],['애','예레미야애가'],['겔','에스겔'],['단','다니엘'],['호','호세아'],['욜','요엘'],['암','아모스'],['옵','오바댜'],['욘','요나'],['미','미가'],['나','나훔'],['합','하박국'],['습','스바냐'],['학','학개'],['슥','스가랴'],['말','말라기'],
    ['마','마태복음'],['막','마가복음'],['눅','누가복음'],['요','요한복음'],['행','사도행전'],['롬','로마서'],['고전','고린도전서'],['고후','고린도후서'],['갈','갈라디아서'],['엡','에베소서'],['빌','빌립보서'],['골','골로새서'],['살전','데살로니가전서'],['살후','데살로니가후서'],['딤전','디모데전서'],['딤후','디모데후서'],['딛','디도서'],['몬','빌레몬서'],['히','히브리서'],['약','야고보서'],['벧전','베드로전서'],['벧후','베드로후서'],['요일','요한일서'],['요이','요한이서'],['요삼','요한삼서'],['유','유다서'],['계','요한계시록']];
  const FULL=new Map(BOOKS), ABBR=new Map(BOOKS.map(([a,f])=>[f,a]));
  /* "눅 2:8-14 (신 89p)" → {book:'누가복음', ch:2, vs:'8~14', page:'신 89p'} */
  function parseRef(s){
    s=String(s||'').replace(/\s+/g,' ').trim(); const m=/^([가-힣]+)\s*(\d+)\s*[:장]\s*([\d\s~\-–,]+)\s*절?\s*(?:\(\s*([^)]*)\))?/.exec(s); if(!m) return null;
    const book=FULL.get(m[1]) || (ABBR.has(m[1])?m[1]:null) || m[1];
    let page=(m[4]||'').replace(/\s+/g,' ').trim(); page=page.replace(/^([신구])\s*(\d+)\s*[pP쪽]?$/,'$1 $2p');
    return {book, ch:+m[2], vs:m[3].replace(/\s/g,'').replace(/[-–]/g,'~'), page};
  }
  const refTitle=r=> r ? `${r.book} ${r.ch}:${r.vs}${r.page?`(${r.page})`:''}` : '';
  const refShort=r=> r ? `${r.book} ${r.ch}:${r.vs}` : '';
  const refHead=r=> r ? `${r.book} ${r.ch}${r.book==='시편'?'편':'장'} ${r.vs}절` : '';

  /* ---------- 교회 주일 PPT 틀 읽기 ---------- */
  const RE_GYO=/^\s*\d+\s*번\s*,/;                     // "116번, 구주강림(2)"
  const RE_ROLE=/^\S{2,5}\s*(권사|장로|집사|안수집사|목사|전도사)$/;
  const RE_VHEAD=/^\S+\s*\d+\s*[장편]\s*[\d~\-]+\s*절$/;   // "누가복음 2장 8~14절"
  const RE_VTITLE=/^\S+\s*\d+:\d+.*\(\s*[신구]/;            // "누가복음 2:8~14(신 89p)"
  function layoutOf(deck,s){ const r=deck.relList(s).find(x=>x.type===T.layout); return r&&r.path; }
  function analyse(deck){
    const S=deck.slides(), info=S.map(s=>({s, t:deck.texts(s), lay:layoutOf(deck,s)}));
    const R={}, n=info.length;
    let i=info.findIndex(x=>x.t.some(t=>RE_GYO.test(t)));
    if(i>=0){ let j=i; while(j<n && info[j].t.some(t=>RE_GYO.test(t))) j++; R.gyo=[i,j];
      let k=j; const lay=info[k]&&info[k].lay; while(k<n && !info[k].t.length && info[k].lay===lay) k++; if(k>j) R.hymn=[j,k]; }
    const from=(R.hymn||R.gyo||[0,0])[1];
    R.prayer=[]; for(let k=from;k<n && R.prayer.length<2;k++){ if(info[k].t.length===1 && RE_ROLE.test(info[k].t[0].trim())) R.prayer.push(k); if(info[k].t.some(t=>RE_VTITLE.test(t))) break; }
    i=info.findIndex((x,k)=>k>=from && x.t.some(t=>RE_VTITLE.test(t))); if(i>=0){ R.vtitle=i; let j=i+1; while(j<n && info[j].t[0] && RE_VHEAD.test(info[j].t[0].trim())) j++; if(j>i+1) R.verses=[i+1,j]; }
    i=info.findIndex((x,k)=>k>=(R.verses?R.verses[1]:from) && x.t.length>=3 && /목사\s*$/.test(x.t[x.t.length-1])); if(i>=0){ R.sermon=i;
      R.praise=[]; for(let k=(R.verses?R.verses[1]:(R.vtitle??from)+1);k<i;k++) if(info[k].t.length===1) R.praise.push(k);
      let k=i+1; const lay=info[k]&&info[k].lay; while(k<n && info[k].lay===lay && info[k].t.length) k++; if(k>i+1) R.song=[i+1,k]; }
    R.info=info; return R;
  }
  /* 슬라이드 안 글상자 가운데 정규식에 맞는 것 */
  const findShape=(deck,s,re)=>deck.shapes(s).find(sp=>deck.shapeText(sp).some(t=>re.test(t)));

  /* ---------- 주보 내용으로 틀 채우기 ----------
     d: {gyoNo, gyoTitle, gyoLines[], hymnNo, prayer1, prayer2, readRef, verses[], praise1, praise2, title, sermonRef, preacher, songTitle}
     src: {hymn:Deck|null, song:Deck|null}  →  알림 목록 [{ok:true|false|null, t}] */
  function fill(deck, d, src={}){
    const R=analyse(deck), S=deck.slides(), rep=[], at=k=>S[k];
    const ok=t=>rep.push({ok:true,t}), warn=t=>rep.push({ok:false,t}), same=t=>rep.push({ok:null,t});
    const blk=b=>b?S.slice(b[0],b[1]):[];
    const P={gyo:blk(R.gyo), hymn:blk(R.hymn), verses:blk(R.verses), song:blk(R.song), prayer:R.prayer.map(at), vtitle:R.vtitle!=null?at(R.vtitle):null, praise:(R.praise||[]).map(at), sermon:R.sermon!=null?at(R.sermon):null};
    const pos=p=>deck.slides().indexOf(p);
    const replaceBlock=(old, srcDeck, label)=>{ if(!old.length){ warn(`${label}: 지난 PPT에서 ${label} 자리를 찾지 못했어요.`); return false; }
      const lay=layoutOf(deck, old[0]); const ss=srcDeck.slides(); deck.importSlides(srcDeck, ss, pos(old[0]), lay); old.forEach(s=>deck.removeSlide(s)); return ss.length; };
    // 대표기도
    [[d.prayer1,'1부'],[d.prayer2,'2부']].forEach(([name,b],i)=>{ const s=P.prayer[i]; if(!s){ if(name) warn(`대표기도 ${b}: 자리를 찾지 못했어요.`); return; }
      if(!name){ warn(`대표기도 ${b}: 이름이 비어 있어서 지난주 그대로 뒀어요.`); return; } const sp=deck.shapes(s)[0]; deck.setText(sp, name.trim()); ok(`대표기도 ${b}: ${name.trim()}`); });
    // 성경봉독 제목
    const ref=parseRef(d.readRef);
    if(P.vtitle && ref){ deck.setText(findShape(deck,P.vtitle,RE_VTITLE), refTitle(ref)); ok(`성경봉독: ${refTitle(ref)}`); } else if(d.readRef) warn('성경봉독: 본문 주소를 읽지 못했어요 (예: 눅 2:8-14 (신 89p)).');
    // 찬양 곡명
    P.praise.forEach((s,i)=>{ const t=(i===0?d.praise1:d.praise2)||d.praise1; if(!t) return; deck.setText(deck.shapes(s)[0], t.trim()); ok(`찬양 ${i+1}부: ${t.trim()}`); });
    // 설교
    if(P.sermon){ const sh=deck.shapes(P.sermon).filter(sp=>deck.shapeText(sp).length);
      const [tS, vS, pS]=[sh[0], sh.find(sp=>/\d+:\d+/.test(deck.shapeText(sp).join(''))), sh[sh.length-1]];
      if(d.title){ deck.setText(tS, d.title.trim()); ok(`설교 제목: ${d.title.trim()}`); }
      const sr=parseRef(d.sermonRef||d.readRef); if(sr && vS && vS!==tS){ deck.setText(vS, refShort(sr)); }
      if(d.preacher && pS && pS!==tS){ const old=deck.shapeText(pS).join(' ').trim(); const name=d.preacher.trim();
        if(!old.replace(/\s/g,'').startsWith(name.replace(/\s/g,''))) deck.setText(pS, /목사|전도사|강도사/.test(name)?name:name+' 목사'); }
    } else warn('설교: 지난 PPT에서 설교 제목 슬라이드를 찾지 못했어요.');
    // 결단송
    if(src.song){ const n=replaceBlock(P.song, src.song, '결단송'); if(n) ok(`결단송: "${d.songTitle}" ${n}장을 넣었어요.`); }
    else if(d.songTitle) warn(`결단송: "${d.songTitle}"을(를) 보관함에서 찾지 못해서 지난주 곡을 그대로 뒀어요.`);
    // 성경 본문 (절마다 한 장)
    const vs=(d.verses||[]).map(x=>x.trim()).filter(Boolean);
    if(P.verses.length && vs.length){ const tmpl=P.verses[0]; let p0=pos(tmpl);
      vs.forEach((line,i)=>{ const ns=deck.cloneSlide(tmpl, p0+i); const sh=deck.shapes(ns); const head=sh.find(sp=>deck.shapeText(sp).some(t=>RE_VHEAD.test(t.trim())));
        if(head && ref) deck.setText(head, refHead(ref)); const body=sh.find(sp=>sp!==head); if(body) deck.setText(body, line); });
      P.verses.forEach(s=>deck.removeSlide(s)); ok(`성경 본문: ${vs.length}절을 넣었어요.`); }
    else if(P.verses.length){ P.verses.forEach(s=>{ const head=deck.shapes(s).find(sp=>deck.shapeText(sp).some(t=>RE_VHEAD.test(t.trim()))); if(head && ref) deck.setText(head, refHead(ref)); });
      warn('성경 본문: 본문 글이 비어 있어서 절 슬라이드는 지난주 내용 그대로예요. 직접 고쳐 주세요.'); }
    // 찬송
    if(src.hymn){ const n=replaceBlock(P.hymn, src.hymn, '찬송'); if(n) ok(`찬송: ${d.hymnNo}장 ${n}장을 넣었어요.`); }
    else if(d.hymnNo) warn(`찬송: ${d.hymnNo}장을 보관함에서 찾지 못해서 지난주 찬송을 그대로 뒀어요.`);
    // 교독문
    const gl=(d.gyoLines||[]).map(x=>x.trim()).filter(Boolean), gt=d.gyoNo?`${d.gyoNo}번, ${(d.gyoTitle||'').trim()}`.replace(/,\s*$/,''):'';
    if(P.gyo.length && gl.length){ const tmpl=P.gyo[0]; let p0=pos(tmpl), k=0;
      for(let i=0;i<gl.length;i+=2,k++){ const ns=deck.cloneSlide(tmpl, p0+k); const sh=deck.shapes(ns).filter(sp=>deck.shapeText(sp).length);
        const title=sh.find(sp=>deck.shapeText(sp).some(t=>RE_GYO.test(t))); const rest=sh.filter(sp=>sp!==title);
        if(title && gt) deck.setText(title, gt); if(rest[0]) deck.setText(rest[0], gl[i]); if(rest[1]) deck.setText(rest[1], gl[i+1]||''); }
      P.gyo.forEach(s=>deck.removeSlide(s)); ok(`교독문: ${gt} (${k}장)`); }
    else if(P.gyo.length && gt){ P.gyo.forEach(s=>{ const t=findShape(deck,s,RE_GYO); if(t) deck.setText(t, gt); }); warn(`교독문: 본문 글이 비어 있어서 제목만 "${gt}"로 바꿨어요. 본문은 직접 고쳐 주세요.`); }
    same('광고(성도의 교제): 아직 자동으로 바꾸지 않아요. 지난주 광고 그대로니 직접 고쳐 주세요.');
    return rep;
  }

  return {fill, Deck, NS, T, parseRef, refTitle, refShort, refHead, analyse, findShape, RE_GYO, RE_ROLE, RE_VHEAD, BOOKS};
})();
