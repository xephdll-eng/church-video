/* © 2026 96Lab(나인식스랩) 정현우. All rights reserved. 무단 복제·수정·재배포 금지. LICENSE 참고 */
/* 아주 작은 zip 읽기·쓰기 (pptx용). 크롬에 들어 있는 압축 기능(CompressionStream)만 써요. */
const ZIP = (()=>{
  const CRC = (()=>{ const t=new Uint32Array(256); for(let n=0;n<256;n++){ let c=n; for(let k=0;k<8;k++) c = c&1 ? 0xEDB88320^(c>>>1) : c>>>1; t[n]=c>>>0; } return t; })();
  function crc32(u8){ let c=0xFFFFFFFF; for(let i=0;i<u8.length;i++) c=CRC[(c^u8[i])&255]^(c>>>8); return (c^0xFFFFFFFF)>>>0; }
  async function pipe(u8, stream){ const r=new Blob([u8]).stream().pipeThrough(stream); return new Uint8Array(await new Response(r).arrayBuffer()); }
  const td=new TextDecoder(), te=new TextEncoder();

  /* 읽기: Map(이름 → Uint8Array) */
  async function read(buf){
    const u8=buf instanceof Uint8Array?buf:new Uint8Array(buf), dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength);
    let e=-1; for(let i=u8.length-22;i>=Math.max(0,u8.length-65557);i--){ if(dv.getUint32(i,true)===0x06054b50){ e=i; break; } }
    if(e<0) throw new Error('pptx(zip) 파일이 아니에요.');
    const n=dv.getUint16(e+10,true); let p=dv.getUint32(e+16,true); const out=new Map();
    for(let k=0;k<n;k++){
      if(dv.getUint32(p,true)!==0x02014b50) throw new Error('zip 목록이 깨졌어요.');
      const method=dv.getUint16(p+10,true), csize=dv.getUint32(p+20,true), nlen=dv.getUint16(p+28,true), xlen=dv.getUint16(p+30,true), clen=dv.getUint16(p+32,true), off=dv.getUint32(p+42,true);
      const name=td.decode(u8.subarray(p+46,p+46+nlen)); p+=46+nlen+xlen+clen;
      if(name.endsWith('/')) continue;
      const ln=dv.getUint16(off+26,true), lx=dv.getUint16(off+28,true), data=u8.subarray(off+30+ln+lx, off+30+ln+lx+csize);
      out.set(name, method===0 ? data.slice() : method===8 ? await pipe(data, new DecompressionStream('deflate-raw')) : (()=>{ throw new Error('지원하지 않는 압축 방식이에요: '+method); })());
    }
    return out;
  }
  /* 쓰기: [Content_Types].xml을 맨 앞에 */
  async function write(files){
    const names=[...files.keys()].sort((a,b)=> a==='[Content_Types].xml'?-1 : b==='[Content_Types].xml'?1 : 0);
    const parts=[], central=[]; let off=0;
    for(const name of names){
      let data=files.get(name); if(typeof data==='string') data=te.encode(data);
      const nb=te.encode(name), crc=crc32(data);
      const store=/\.(png|jpe?g|gif|mp4|m4a|mp3|wav|wmv|zip|emf|wdp)$/i.test(name) || data.length<64;
      const body= store ? data : await pipe(data, new CompressionStream('deflate-raw'));
      const h=new DataView(new ArrayBuffer(30));
      h.setUint32(0,0x04034b50,true); h.setUint16(4,20,true); h.setUint16(6,0x0800,true); h.setUint16(8,store?0:8,true);
      h.setUint32(14,crc,true); h.setUint32(18,body.length,true); h.setUint32(22,data.length,true); h.setUint16(26,nb.length,true);
      parts.push(new Uint8Array(h.buffer), nb, body);
      const c=new DataView(new ArrayBuffer(46));
      c.setUint32(0,0x02014b50,true); c.setUint16(4,20,true); c.setUint16(6,20,true); c.setUint16(8,0x0800,true); c.setUint16(10,store?0:8,true);
      c.setUint32(16,crc,true); c.setUint32(20,body.length,true); c.setUint32(24,data.length,true); c.setUint16(28,nb.length,true); c.setUint32(42,off,true);
      central.push(new Uint8Array(c.buffer), nb);
      off+=30+nb.length+body.length;
    }
    const csize=central.reduce((a,b)=>a+b.length,0), e=new DataView(new ArrayBuffer(22));
    e.setUint32(0,0x06054b50,true); e.setUint16(8,names.length,true); e.setUint16(10,names.length,true); e.setUint32(12,csize,true); e.setUint32(16,off,true);
    return new Blob([...parts, ...central, new Uint8Array(e.buffer)], {type:'application/vnd.openxmlformats-officedocument.presentationml.presentation'});
  }
  return {read, write, crc32};
})();
