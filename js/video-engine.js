(function (NS) {
  'use strict';
  function frameDuration(fpsNum, fpsDen) {
    return fpsDen / fpsNum;
  }

  function computeTotalFrames(durationSec, fpsNum, fpsDen, metaTotalFrames) {
    if (Number.isInteger(metaTotalFrames) && metaTotalFrames > 0) return metaTotalFrames;
    if (!Number.isFinite(durationSec) || durationSec <= 0) return 1;
    return Math.max(1, Math.round((durationSec * fpsNum) / fpsDen));
  }

  function clampFrame(frame, totalFrames) {
    const f = Math.trunc(Number(frame) || 0);
    return Math.max(0, Math.min(Math.max(0, totalFrames - 1), f));
  }

  // 中点寻帧：落入帧 n 的正中位置 (n + 0.5) * den / num，规避 H.264 PTS 边界抖动
  function frameToMidpointTime(frame, fpsNum, fpsDen, durationSec, ptsOriginSec = 0) {
    const t = ptsOriginSec + ((frame + 0.5) * fpsDen) / fpsNum;
    if (Number.isFinite(durationSec) && durationSec > 0) {
      return Math.max(0, Math.min(t, Math.max(0, durationSec - 0.0005)));
    }
    return Math.max(0, t);
  }

  // 从 requestVideoFrameCallback 的精确呈现时间 metadata.mediaTime 反算帧号
  function mediaTimeToFrame(mediaTimeSec, fpsNum, fpsDen, totalFrames, ptsOriginSec = 0) {
    const raw = Math.round(((mediaTimeSec - ptsOriginSec) * fpsNum) / fpsDen);
    return clampFrame(raw, totalFrames);
  }

  // 兜底：从 video.currentTime 反算帧号（含 +0.02 帧微容差吸收 1ms/90kHz 截断）
  function currentTimeToFrame(currentTimeSec, fpsNum, fpsDen, totalFrames, ptsOriginSec = 0) {
    const raw = Math.floor(((currentTimeSec - ptsOriginSec) * fpsNum) / fpsDen + 0.02);
    return clampFrame(raw, totalFrames);
  }

  // 非丢帧时间码 HH:MM:SS:FF
  function formatTimecode(frame, fpsNum, fpsDen) {
    const nom = Math.max(1, Math.round(fpsNum / fpsDen));
    const f = Math.max(0, Math.trunc(frame));
    const ff = f % nom;
    const totalSec = Math.floor(f / nom);
    const ss = totalSec % 60;
    const mm = Math.floor(totalSec / 60) % 60;
    const hh = Math.floor(totalSec / 3600);
    const pad = (v) => String(v).padStart(2, '0');
    return `${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}`;
  }

  function formatFrameId(frame, totalFrames = 9999) {
    const digits = totalFrames >= 10000 ? 5 : 4;
    return 'F' + String(Math.max(0, Math.trunc(frame))).padStart(digits, '0');
  }

  const store = NS.Store || {}, s = store.s;
  const tc = f => formatTimecode(f, s.fps.num, s.fps.den);
  const fid = f => formatFrameId(f, s.totalFrames);
  const clamp = f => clampFrame(f,s.totalFrames);
  const seconds = f => f * s.fps.den / s.fps.num;
  const fromTime = (t,pts=false) => (pts ? mediaTimeToFrame : currentTimeToFrame)(
    t,s.fps.num,s.fps.den,s.totalFrames,s.ptsOriginSec);
  let main, helper, url, epoch = 0, controller, lastTime, valid, irregular;
  let playCallback, pendingDrag, dragging = false, looping = false;
  const confirmed = new WeakMap(), queues = new WeakMap();
  function enqueue(video, action) {
    const version = epoch;
    const next = (queues.get(video) || Promise.resolve()).then(async () => {
      if (version !== epoch || !s.videoLoaded) throw Error('请先加载视频');
      const value = await action();
      if (version !== epoch) throw Error('视频已更换');
      return value;
    });
    queues.set(video, next.catch(()=>{}));
    return next;
  }

  // 解码完成与合成回调可能以任意顺序到达。
  function waitForFrame(video, time, initial = false) {
    return new Promise((resolve,reject) => {
      const signal = controller.signal, event = initial ? 'loadeddata' : 'seeked';
      let ready = false, pts = null, callback, timer;
      const deadline = setTimeout(()=>finish(Error('视频解码超时，请尝试 CFR 代理')),15000);
      function finish(error) {
        clearTimeout(timer); clearTimeout(deadline);
        if (callback != null) video.cancelVideoFrameCallback(callback);
        video.removeEventListener(event,onReady);
        video.removeEventListener('error',onError);
        signal.removeEventListener('abort',onError);
        if (error) reject(error); else resolve(pts);
      }
      function onError() { finish(Error('视频无法解码，请使用 H.264 CFR 代理')); }
      function onReady() {
        ready = true;
        if (pts != null || !video.requestVideoFrameCallback) finish();
        else timer = setTimeout(()=>finish(),120);
      }
      video.addEventListener(event,onReady,{once:true});
      video.addEventListener('error',onError,{once:true});
      signal.addEventListener('abort',onError,{once:true});
      try {
        callback = video.requestVideoFrameCallback?.((_,meta)=>{
          pts = meta.mediaTime;
          if (ready) finish();
        });
        if (initial) video.src = url;
        else video.currentTime = time;
      } catch (error) { finish(error); }
    });
  }
  async function seekElementToFrame(video, frame) {
    const n = clamp(frame), {num,den} = s.fps;
    let time = frameToMidpointTime(n,num,den,video.duration,s.ptsOriginSec);
    let mediaTime = null, reportedFrame = n;
    if (!(video.readyState >= 2 && !video.seeking && Math.abs(video.currentTime-time)<1e-5 &&
      confirmed.get(video) === n)) {
      for (let attempt=0; attempt<2; attempt++) {
        mediaTime = await waitForFrame(video,time);
        reportedFrame = mediaTime == null ? fromTime(video.currentTime) : fromTime(mediaTime,true);
        if (reportedFrame === n || mediaTime == null) break;
        time = Math.max(0,Math.min(video.duration-.0005,time+(n-reportedFrame)*frameDuration(num,den)));
      }
    }
    confirmed.set(video,reportedFrame);
    return {requestedFrame:n, reportedFrame, mediaTime, currentTime:video.currentTime, timecode:tc(reportedFrame)};
  }
  function update(frame) {
    if (frame !== s.currentFrame) s.selected = null;
    s.currentFrame = frame;
    NS.Audio.sync();
    store.emit('frame');
  }
  function reframe() {
    if (main && s.videoLoaded) {
      confirmed.delete(main); confirmed.delete(helper);
      update(fromTime(main.currentTime));
    }
  }
  function seekFrame(target) {
    return enqueue(main,async ()=>{
      main.pause(); stopSync();
      const result = await seekElementToFrame(main,target);
      update(result.reportedFrame);
      return result;
    });
  }
  async function scrub(frame) {
    pendingDrag = frame;
    if (dragging) return;
    dragging = true;
    try {
      while (pendingDrag != null) {
        const n = pendingDrag; pendingDrag = null;
        await seekFrame(n);
      }
    } finally { dragging = false; }
  }
  function resetDetector() {
    valid = irregular = 0; lastTime = null; s.cfrStatus = 'assumed';
  }
  function sample(t) {
    const dt = t - lastTime, d = seconds(1);
    const first = lastTime == null;
    lastTime = t;
    if (first || dt<=0 || dt>5*d) return;
    if (Math.abs(dt-Math.round(dt/d)*d) > Math.max(.0025,d*.08)) irregular++;
    if (++valid >= 15) s.cfrStatus = irregular/valid > .1 ? 'vfr-suspected' : 'cfr-verified';
  }
  function stopSync() {
    if (playCallback != null) {
      if (main.cancelVideoFrameCallback) main.cancelVideoFrameCallback(playCallback);
      else cancelAnimationFrame(playCallback);
    }
    lastTime = playCallback = null;
  }
  async function repeat() {
    if (looping || s.loopIn == null || !(s.loopOut > s.loopIn)) return;
    looping = true;
    try { await seekFrame(s.loopIn); await main.play(); }
    catch (e) { store.tell(e.message); }
    finally { looping = false; }
  }
  function tick(_,meta) {
    if (main.paused || !s.videoLoaded) return;
    if (meta) sample(meta.mediaTime);
    const frame = meta ? fromTime(meta.mediaTime,true) : fromTime(main.currentTime);
    confirmed.set(main,frame);
    update(frame);
    if (s.loopIn != null && s.loopOut > s.loopIn &&
        (frame > s.loopOut || main.duration-main.currentTime < .001)) return repeat();
    schedule();
  }
  function schedule() {
    playCallback = main.requestVideoFrameCallback ? main.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
  }
  function init(a,b) {
    main = a; helper = b; helper.muted = true;
    main.onplay = () => { stopSync(); schedule(); store.emit('frame'); };
    main.onpause = () => { stopSync(); store.emit('frame'); };
    main.onended = () => { update(s.totalFrames-1); repeat(); };
    window.addEventListener('pagehide',e=>{ if (!e.persisted) release(); });
  }
  function release() {
    epoch++; pendingDrag = null;
    controller?.abort(); stopSync();
    for (const video of [main,helper]) {
      video.pause(); confirmed.delete(video);
      video.removeAttribute('src'); video.load();
    }
    if (url) URL.revokeObjectURL(url);
    url = null;
  }
  async function load(file) {
    release();
    const version = epoch;
    controller = new AbortController();
    store.reset(); resetDetector(); NS.Annot.reset(); NS.Audio.reset(); store.emit();
    url = URL.createObjectURL(file);
    try {
      const [pts] = await Promise.all([waitForFrame(main,0,true),waitForFrame(helper,0,true)]);
      if (version !== epoch) return false;
      if (!main.videoWidth || !Number.isFinite(main.duration)) throw Error('无法读取画面或时长');
      s.videoMeta = {filename:file.name, size:file.size, width:main.videoWidth, height:main.videoHeight, duration:main.duration};
      s.ptsOriginSec = pts >= seconds(.5) ? pts : 0;
      s.totalFrames = computeTotalFrames(main.duration,s.fps.num,s.fps.den);
      s.videoLoaded = true;
      const restored = store.restore();
      s.ptsOriginSec = pts >= seconds(.5) ? pts : 0;
      store.emit();
      store.tell(restored ? '已恢复本地会话' : '视频就绪 · 可导入镜头 JSON');
      NS.Audio.decode(file);
      return true;
    } catch (e) {
      if (version !== epoch) return false;
      release(); throw e;
    }
  }

  function draw(video,native,maxWidth=1280) {
    if (video.readyState < 2) throw Error('当前帧尚未就绪');
    const c = document.createElement('canvas');
    c.width = native ? video.videoWidth : Math.min(video.videoWidth,maxWidth);
    c.height = Math.max(1,Math.round(c.width*video.videoHeight/video.videoWidth));
    c.getContext('2d').drawImage(video,0,0,c.width,c.height);
    return c;
  }
  async function capture(frame, native=false, forceHelper=false, maxWidth) {
    if (!forceHelper && (frame == null || (frame === s.currentFrame && main.readyState>=2 && !main.seeking)))
      return draw(main,native,maxWidth);
    return enqueue(helper,async ()=>{
      await seekElementToFrame(helper,frame);
      return draw(helper,native,maxWidth);
    });
  }
  async function cut(centerFrame=s.currentFrame,native=false) {
    centerFrame = clamp(centerFrame);
    const frames = [clamp(centerFrame-1),centerFrame,clamp(centerFrame+1)], tiles = [];
    const version = epoch;
    for (const f of frames) {
      tiles.push(await capture(f,native,true));
      if (version !== epoch) throw Error('视频已更换');
    }
    return {centerFrame,frames,tiles};
  }
  async function filmstrip(count,onTile) {
    const version = epoch;
    for (let i=0;i<count;i++) {
      const f = clamp(Math.floor((i+.5)*s.totalFrames/count));
      const tile = await capture(f,false,true,200);
      if (version !== epoch || onTile(tile,i) === false) break;
    }
  }
  NS.Video = {frameDuration,computeTotalFrames,clampFrame,frameToMidpointTime,mediaTimeToFrame,
    currentTimeToFrame,formatTimecode,formatFrameId,tc,fid,seconds,clamp,init,load,reframe,
    seekElementToFrame,seekFrame,scrub,resetDetector,capture,cut,filmstrip,
    get playing(){return !main.paused;},get epoch(){return epoch;}};
})(window.FrameDeskNS = window.FrameDeskNS || {});
