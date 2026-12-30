(function (NS) {
  'use strict';
  const {s,clone,emit,persist,tell} = NS.Store, V=NS.Video;
  let canvas, zoom=1, bins, hop, start=0, span=1;
  const signed = n => (n>=0?'+':'')+n;
  function stamp(item) {
    item.exactFrame=item.timeSec*s.fps.num/s.fps.den;
    item.frame=Math.round(item.exactFrame);
    return item;
  }
  function analyze(mono,sampleRate) {
    const hopSamples=Math.max(1,Math.round(sampleRate*.005));
    const count=Math.ceil(mono.length/hopSamples);
    const winPeak=new Float32Array(count), winPeakSample=new Uint32Array(count);
    let globalMax=0;
    for (let i=0;i<mono.length;i++) {
      const w=Math.floor(i/hopSamples), value=Math.abs(mono[i]);
      if (value>winPeak[w]) {
        winPeak[w]=value; winPeakSample[w]=i;
        globalMax=Math.max(globalMax,value);
      }
    }
    const candidates=[];
    if (globalMax>=.01) {
      outer: for (let w=0;w<count;w++) {
        const amp=winPeak[w];
        if (amp<Math.max(.08,globalMax*.25)) continue;
        for (let j=Math.max(0,w-8);j<=Math.min(count-1,w+8);j++)
          if (winPeak[j]>amp || (j<w && winPeak[j]===amp)) continue outer;
        let prevMean=0;
        if (w>=6) {
          const first=Math.max(0,w-30);
          for (let j=first;j<=w-6;j++) prevMean+=winPeak[j];
          prevMean/=w-6-first+1;
        }
        if (prevMean>=.02 && amp<prevMean*2.2) continue;
        let onset=winPeakSample[w];
        const startIdx=Math.max(0,(w-1)*hopSamples), end=Math.min(mono.length-1,(w+1)*hopSamples-1);
        for (let i=startIdx;i<=end;i++) {
          if (Math.abs(mono[i])>=amp*.5) { onset=i; break; }
        }
        const timeSec=onset/sampleRate, prev=candidates.at(-1);
        if (prev && timeSec-prev.timeSec<.12) {
          if (prev.amp>=amp) continue;
          candidates.pop();
        }
        candidates.push({timeSec,amp,db:+(20*Math.log10(Math.max(1e-6,amp))).toFixed(1)});
      }
    }
    const peaks=candidates.sort((a,b)=>b.amp-a.amp).slice(0,200).sort((a,b)=>a.timeSec-b.timeSec)
      .map((p,i)=>stamp({...p,id:'peak-'+(i+1)}));
    return {peaks,winPeak,hopSamples};
  }
  function reset() { bins=null; }
  async function decode(file,manual=false) {
    if (!manual && file.size>250*1024*1024) {
      s.audioStatus='too-large'; emit('audio'); return;
    }
    const version=V.epoch;
    let ctx;
    s.audioStatus='decoding'; emit('audio');
    try {
      const arrayBuf=await file.arrayBuffer();
      if (version!==V.epoch) return;
      const AudioCtx=window.AudioContext || window.webkitAudioContext;
      ctx=new AudioCtx();
      const data=await ctx.decodeAudioData(arrayBuf.slice(0));
      if (version!==V.epoch) return;
      const mono=new Float32Array(data.length);
      for (let c=0;c<data.numberOfChannels;c++) {
        const channel=data.getChannelData(c);
        for (let i=0;i<mono.length;i++) mono[i]+=channel[i]/data.numberOfChannels;
      }
      const result=analyze(mono,data.sampleRate);
      bins=result.winPeak; hop=result.hopSamples/data.sampleRate;
      Object.assign(s,{peaks:result.peaks,sampleRate:data.sampleRate,duration:data.duration,audioStatus:'ready'});
    } catch (e) {
      if (version===V.epoch) s.audioStatus=e.name==='EncodingError'?'no-audio':'decode-error';
    } finally {
      ctx?.close().catch(()=>{});
      if (version===V.epoch) emit('audio');
    }
  }
  function sync() {
    const a=s.audioAnchor;
    if (!a) { s.audioSyncDelta=null; return; }
    const deltaFrames=s.currentFrame-a.frame;
    s.audioSyncDelta={deltaFrames,deltaMs:Math.round((V.seconds(s.currentFrame)-a.timeSec)*1000),
      pass:Math.abs(deltaFrames)<=2};
  }
  function recalculate() {
    s.peaks.forEach(stamp);
    if (s.audioAnchor) stamp(s.audioAnchor);
    sync();
  }
  function anchor(sec) {
    if (!Number.isFinite(sec) || sec<0) throw Error('主峰时间无效');
    s.audioAnchor=stamp({timeSec:sec});
    sync(); emit('audio'); persist();
    return clone({anchor:s.audioAnchor,syncDelta:s.audioSyncDelta});
  }
  function byIndex(i) { return s.peaks[i]?anchor(s.peaks[i].timeSec):null; }
  const nearest = (f=s.currentFrame) => s.peaks.reduce((best,p)=>
    !best || Math.abs(p.exactFrame-f)<Math.abs(best.exactFrame-f)?p:best,null);
  function jump(step) {
    const p=step<0?s.peaks.findLast(x=>x.frame<s.currentFrame):s.peaks.find(x=>x.frame>s.currentFrame);
    if (p) return V.seekFrame(p.frame);
    tell('该方向没有更多音峰');
  }
  function snapshot() {
    return clone({status:s.audioStatus,sampleRate:s.sampleRate,duration:s.duration,
      peaks:s.peaks,anchor:s.audioAnchor,syncDelta:s.audioSyncDelta});
  }
  function draw() {
    const w=canvas.clientWidth,h=canvas.clientHeight,d=window.devicePixelRatio || 1;
    if (!w || !h) return;
    canvas.width=Math.round(w*d); canvas.height=Math.round(h*d);
    const ctx=canvas.getContext('2d'); ctx.scale(d,d);
    span=s.totalFrames/zoom;
    start=Math.max(0,Math.min(s.totalFrames-span,s.currentFrame-span/2));
    const x=f=>(f-start)*w/span;
    function line(f,color,width=1) {
      ctx.fillStyle=color; ctx.fillRect(Math.max(-2,Math.min(w-1,x(f))),0,width,h);
    }
    ctx.fillStyle='#282D38'; ctx.fillRect(0,h/2,w,1);
    if (zoom>1) {
      for (let f=Math.ceil(start);f<start+span;f+=Math.max(1,Math.ceil(span/w))) line(f,'#1E222B');
    }
    if (bins) {
      const scale=V.seconds(1)/hop;
      for (let i=0;i<w;i++) {
        const left=Math.floor((start+i*span/w)*scale);
        const right=Math.min(bins.length,Math.ceil((start+(i+1)*span/w)*scale));
        let amp=0;
        for (let j=left;j<right;j++) amp=Math.max(amp,bins[j]);
        ctx.fillStyle=amp>.35?'#94A3B8':'#64748B';
        ctx.fillRect(i,h*(.5-.46*amp),1,h*.92*amp);
      }
    }
    for (const p of s.peaks) if (p.exactFrame>=start && p.exactFrame<=start+span) {
      line(p.exactFrame,'#3B82F6');
      ctx.beginPath(); ctx.arc(x(p.exactFrame),4,3,0,Math.PI*2); ctx.fill();
    }
    line(s.currentFrame,'#E04F33',2);
    if (s.audioAnchor) {
      const f=s.audioAnchor.exactFrame;
      if (f>=start && f<=start+span) {
        line(f,'#60A5FA',1);
        ctx.font='bold 12px monospace'; ctx.fillText('⚓ '+V.fid(s.audioAnchor.frame),Math.max(0,Math.min(w-65,x(f)+4)),14);
      }
    }
  }
  function init(c) {
    canvas=c;
    new ResizeObserver(draw).observe(canvas);
    canvas.onclick=e=>{
      if (!s.videoLoaded) return;
      const f=start+(e.clientX-canvas.getBoundingClientRect().left)*span/canvas.clientWidth;
      const p=nearest(f);
      if (p && Math.abs(f-p.exactFrame)*canvas.clientWidth/span<=6) anchor(p.timeSec);
      else V.seekFrame(Math.round(f)).catch(e=>tell(e.message));
    };
  }
  NS.Audio={init,decode,reset,draw,analyze,sync,recalculate,anchor,byIndex,snapshot,nearest,jump,signed,
    setZoom(z){ zoom=z; draw(); }};
})(window.FrameDeskNS = window.FrameDeskNS || {});
