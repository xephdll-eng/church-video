/* © 2026 96Lab(나인식스랩) 정현우. All rights reserved. 무단 복제·수정·재배포 금지. LICENSE 참고 */
/* 홈페이지(교회사랑넷) 주일예배 등록 화면 채우기 — 북마크로 실행. 영상 도우미가 복사해 둔 정보를 씀. */
(async()=>{
  const MARK='"cv":1';
  const fill=async txt=>{
    let d; try{ d=JSON.parse(txt); }catch(e){ d=null; }
    if(!d || d.cv!==1){ alert('영상 도우미에서 "홈페이지 등록 정보 복사"를 먼저 눌러 주세요.'); return; }
    const rows=[...document.querySelectorAll('tr')];
    const row=l=>rows.find(r=>{ const h=r.querySelector('th,td'); return h && h.textContent.replace(/\s/g,'')===l; });
    const fire=el=>{ el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true})); };
    const done=[], miss=[];
    const setIn=(l,v)=>{ if(!v) return; const r=row(l); const i=r && r.querySelector('input[type=text],input:not([type]),textarea');
      if(i){ i.value=v; fire(i); done.push(l); } else miss.push(l); };
    const rd=row('날짜');
    if(rd && d.date){ const v=d.date.split('-').map(Number), ss=rd.querySelectorAll('select'); let ok=0;
      v.forEach((n,k)=>{ const s=ss[k]; if(!s) return; const o=[...s.options].find(o=>parseInt(o.value,10)===n || parseInt(o.textContent,10)===n); if(o){ s.value=o.value; fire(s); ok++; } });
      (ok===3?done:miss).push('날짜'); } else miss.push('날짜');
    setIn('제목',d.title); setIn('설교자',d.preacher); setIn('본문',d.verse); setIn('영상보기',d.url);
    if(d.thumb){ const r=row('사진'), f=r && r.querySelector('input[type=file]');
      if(f){ try{ const b64=d.thumb.split(',')[1], bin=atob(b64), u8=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++) u8[i]=bin.charCodeAt(i);
          const dt=new DataTransfer(); dt.items.add(new File([u8], d.name||'thumbnail.jpg', {type:'image/jpeg'})); f.files=dt.files; fire(f); done.push('사진'); }catch(e){ miss.push('사진'); } }
      else miss.push('사진'); }
    alert(`채웠어요: ${done.join(', ')}` + (miss.length?`\n못 찾은 칸: ${miss.join(', ')} (직접 넣어 주세요)`:'') + '\n\n한 번 확인한 뒤 아래 등록(저장) 버튼을 눌러 주세요.');
  };
  try{ if(navigator.clipboard && navigator.clipboard.readText){ const t=await navigator.clipboard.readText(); if(t && t.includes(MARK)) return fill(t); } }catch(e){}
  // 복사한 내용을 바로 못 읽으면, 붙여 넣는 칸을 띄움
  const box=document.createElement('div');
  box.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:2147483647;display:flex;align-items:center;justify-content:center;font-family:sans-serif';
  box.innerHTML='<div style="background:#fff;border-radius:12px;padding:20px;width:min(460px,90vw)"><b style="font-size:17px">영상 도우미에서 복사한 정보를 붙여 넣어 주세요</b><p style="color:#666;font-size:14px;margin:8px 0">아래 칸을 누르고 Ctrl+V (맥은 ⌘+V)</p><textarea style="width:100%;height:90px;font-size:14px"></textarea><div style="text-align:right;margin-top:10px"><button style="padding:8px 14px">닫기</button></div></div>';
  document.body.appendChild(box); const ta=box.querySelector('textarea'); ta.focus();
  box.querySelector('button').onclick=()=>box.remove();
  ta.addEventListener('paste',e=>{ const t=(e.clipboardData||window.clipboardData).getData('text'); e.preventDefault(); box.remove(); fill(t); });
})();
