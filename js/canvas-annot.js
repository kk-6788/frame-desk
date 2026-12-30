(function (NS) {
  'use strict';
  const {s,clone,shot} = NS.Store, V = NS.Video;
  const drafts = new Map();
  let canvas, stage, well, selected, drag, serial = 0;
  const bound = x => Math.min(1,Math.max(0,Number(x)||0));
  const list = (frame=s.currentFrame) => drafts.get(frame) || [];
  function normalize(a) {
    const item = {type:a.type, id:String(a.id || 'a'+Date.now()+'-'+(++serial)),
      color:/^#[a-f0-9]{6}$/i.test(a.color) ? a.color : s.color};
    const x=bound(a.x), y=bound(a.y);
    switch (a.type) {
      case 'rect': {
        const x2=bound(+a.x + +a.w), y2=bound(+a.y + +a.h);
        return {...item,x:Math.min(x,x2),y:Math.min(y,y2),w:Math.abs(x-x2),h:Math.abs(y-y2)};
      }
      case 'pin': return {...item,x,y,index:Number(a.index) ||
        list().reduce((m,p)=>p.type==='pin'?Math.max(m,p.index+1):m,1)};
      case 'arrow': return {...item,x1:bound(a.x1),y1:bound(a.y1),x2:bound(a.x2),y2:bound(a.y2)};
      case 'brush': {
        const points=[];
        for (const [u,v] of a.points) {
          const prev=points.at(-1);
          if (!prev || Math.hypot(u-prev[0],v-prev[1])>=.003) points.push([bound(u),bound(v)]);
        }
        if (points.length) return {...item,points};
      }
    }
    throw Error('无法识别的标注图形');
  }
  function bounds(a) {
    if (a.type==='pin') return [a.x-.02,a.y-.035,a.x+.02,a.y+.035].map(bound);
    if (a.type==='rect') return [a.x,a.y,a.x+a.w,a.y+a.h];
    const points=a.points || [[a.x1,a.y1],[a.x2,a.y2]];
    return points.reduce(([l,t,r,b],[x,y])=>[Math.min(l,x),Math.min(t,y),Math.max(r,x),Math.max(b,y)],[1,1,0,0]);
  }
  function region(items=list()) {
    if (!items.length) return null;
    let l=1,t=1,r=0,b=0;
    for (const a of items) {
      const [x,y,u,v]=bounds(a);
      l=Math.min(x,l); t=Math.min(y,t); r=Math.max(u,r); b=Math.max(v,b);
    }
    return [l,t,r-l,b-t].map(x=>+bound(x).toFixed(4));
  }

  function paint(ctx,w,h,items,selection) {
    ctx.save();
    ctx.lineWidth=Math.max(2,w*.0025);
    ctx.lineJoin=ctx.lineCap='round';
    for (const a of items) {
      ctx.strokeStyle=ctx.fillStyle=a.color;
      ctx.beginPath();
      if (a.type==='rect') ctx.strokeRect(a.x*w,a.y*h,a.w*w,a.h*h);
      if (a.type==='pin') {
        const r=Math.max(8,w*.018);
        ctx.arc(a.x*w,a.y*h,r,0,2*Math.PI); ctx.fill();
        ctx.fillStyle='#0A0C10'; ctx.font='bold '+Math.round(r*1.2)+'px monospace';
        ctx.textAlign='center'; ctx.textBaseline='middle';
        ctx.fillText(a.index,a.x*w,a.y*h,r*1.75);
      }
      if (a.type==='arrow') {
        const x=a.x2*w,y=a.y2*h, dx=x-a.x1*w,dy=y-a.y1*h;
        const angle=Math.atan2(dy,dx), spread=28*Math.PI/180;
        const len=Math.min(Math.hypot(dx,dy),ctx.lineWidth*6);
        ctx.moveTo(a.x1*w,a.y1*h); ctx.lineTo(x,y); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x,y);
        for (const rad of [angle-spread,angle+spread]) ctx.lineTo(x-len*Math.cos(rad),y-len*Math.sin(rad));
        ctx.closePath(); ctx.fill();
      }
      if (a.type==='brush') {
        const p=a.points;
        ctx.moveTo(p[0][0]*w,p[0][1]*h);
        for (let i=1;i<p.length-1;i++) {
          const [x,y]=p[i], [u,v]=p[i+1];
          ctx.quadraticCurveTo(x*w,y*h,(x+u)*w/2,(y+v)*h/2);
        }
        ctx.lineTo(p.at(-1)[0]*w,p.at(-1)[1]*h); ctx.stroke();
      }
      if (a.id===selection) {
        const [l,t,r,b]=bounds(a);
        ctx.save(); ctx.setLineDash([4,3]); ctx.strokeStyle='#fff'; ctx.lineWidth=1;
        ctx.strokeRect(l*w-4,t*h-4,(r-l)*w+8,(b-t)*h+8); ctx.restore();
      }
    }
    ctx.restore();
  }
  function badge(c,f,id=shot(f)?.shot_id) {
    const ctx=c.getContext('2d'), size=Math.max(10,Math.round(c.width*.014));
    ctx.save();
    ctx.font='600 '+size+'px monospace';
    const label=[V.fid(f),V.tc(f),id].filter(Boolean).join(' · ');
    const w=Math.min(c.width-size,ctx.measureText(label).width+size*1.5);
    const x=c.width-w-size*.6,y=c.height-size*2.5;
    ctx.fillStyle='#0A0C10CC'; ctx.beginPath(); ctx.roundRect(x,y,w,size*1.9,size*.55); ctx.fill();
    ctx.fillStyle='#F2EFE9'; ctx.fillText(label,x+size*.75,y+size*1.3,w-size*1.5); ctx.restore();
  }
  function annotate(c,f,items,id) {
    paint(c.getContext('2d'),c.width,c.height,items); badge(c,f,id);
    return c;
  }
  function montage({frames,tiles}) {
    const c=document.createElement('canvas'), {width:w,height:h}=tiles[0];
    c.width=w*3; c.height=h;
    tiles.forEach((tile,i)=>{
      badge(tile,frames[i]);
      c.getContext('2d').drawImage(tile,i*w,0);
    });
    return c;
  }
  const taint=()=>Error('无法生成 PNG，请通过本地文件选择器重新导入视频');
  function blob(c) {
    return new Promise((resolve,reject)=>{
      try { c.toBlob(b=>b?resolve(b):reject(taint()),'image/png'); }
      catch { reject(taint()); }
    });
  }
  function snapshot(c) {
    try {
      const dataUrl=c.toDataURL('image/png');
      if (dataUrl==='data:,') throw taint();
      return {width:c.width,height:c.height,dataUrl};
    } catch { throw taint(); }
  }

  function redraw() {
    if (!canvas) return;
    const {width:w,height:h}=canvas.getBoundingClientRect();
    if (!w || !h) return;
    const d=window.devicePixelRatio || 1;
    if (canvas.width!==Math.round(w*d)) canvas.width=Math.round(w*d);
    if (canvas.height!==Math.round(h*d)) canvas.height=Math.round(h*d);
    const ctx=canvas.getContext('2d');
    ctx.resetTransform(); ctx.clearRect(0,0,canvas.width,canvas.height); ctx.scale(d,d);
    paint(ctx,w,h,list(),selected);
    canvas.style.cursor=s.activeTool==='pointer'?'default':'crosshair';
  }
  function fit() {
    if (!stage) return;
    stage.classList.toggle('is-vibe-mobile',s.vibeMobile);
    const ratio=s.videoMeta ? s.videoMeta.width/s.videoMeta.height : 16/9;
    const width=Math.min(well.clientWidth,well.clientHeight*ratio);
    stage.style.width=s.vibeMobile?'':width+'px';
    stage.style.height=s.vibeMobile?'':width/ratio+'px';
    redraw();
  }
  function replace(items) {
    selected=drag=null;
    drafts.set(s.currentFrame,clone(items)); redraw();
  }
  function reset() { drafts.clear(); selected=drag=null; redraw(); }
  function add(shape) {
    replace([...list(),normalize(shape)]);
    return {count:list().length,region_norm:region()};
  }
  function point(e) {
    const r=canvas.getBoundingClientRect();
    return [bound((e.clientX-r.left)/r.width),bound((e.clientY-r.top)/r.height)];
  }
  function down(e) {
    if (!s.videoLoaded || e.button || !e.isPrimary) return;
    document.querySelector('video[data-testid="main-video"]').pause();
    const [x,y]=point(e), type=s.activeTool;
    if (type==='pin') return add({type,x,y});
    canvas.setPointerCapture(e.pointerId);
    selected=null;
    if (type==='pointer') {
      const target=list().slice().reverse().find(a=>{
        const [l,t,r,b]=bounds(a);
        return x>=l-.01 && x<=r+.01 && y>=t-.015 && y<=b+.015;
      });
      if (target) {
        selected=target.id;
        drag={x,y,type,target,original:clone(target),frame:s.currentFrame};
      }
    } else {
      const target=normalize({type,x,y,w:0,h:0,x1:x,y1:y,x2:x,y2:y,points:[[x,y]]});
      drafts.set(s.currentFrame,[...list(),target]);
      drag={x,y,type,target,frame:s.currentFrame};
    }
    redraw();
  }
  function move(e) {
    if (!drag || drag.frame!==s.currentFrame || !canvas.hasPointerCapture(e.pointerId)) return;
    const [u,v]=point(e), {type,x,y,target:a,original:o}=drag;
    if (type==='rect') Object.assign(a,normalize({...a,x,y,w:u-x,h:v-y}));
    if (type==='arrow') Object.assign(a,{x2:u,y2:v});
    if (type==='brush') {
      const [px,py]=a.points.at(-1);
      if (Math.hypot(px-u,py-v)>=.003) a.points.push([u,v]);
    }
    if (type==='pointer') {
      const [l,t,r,b]=bounds(o);
      const dx=Math.max(-l,Math.min(1-r,u-x)),dy=Math.max(-t,Math.min(1-b,v-y));
      if (o.points) a.points=o.points.map(([p,q])=>[p+dx,q+dy]);
      else for (const k of ['x','y','x1','y1','x2','y2']) if (k in o) a[k]=o[k]+(k[0]==='x'?dx:dy);
    }
    redraw();
  }
  function init(c,frame,parent) {
    canvas=c; stage=frame; well=parent;
    new ResizeObserver(fit).observe(well);
    window.addEventListener('resize',fit);
    canvas.onpointerdown=down; canvas.onpointermove=move;
    canvas.onpointerup=e=>{move(e);drag=null;};
    canvas.onlostpointercapture=()=>{drag=null;};
  }
  NS.Annot={init,fit,redraw,normalize,list,add,reset,replace,region,annotate,montage,blob,snapshot,
    undo:()=>replace(list().slice(0,-1)),clear:()=>replace([]),
    remove:()=>{if (s.activeTool==='pointer' && selected) replace(list().filter(a=>a.id!==selected));}};
})(window.FrameDeskNS = window.FrameDeskNS || {});
