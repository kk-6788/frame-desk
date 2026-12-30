(function (NS) {
  'use strict';
  const {Store:T,Video:V,Annot:A,Audio:W,Export:E,Zip:Z}=NS;
  const {s,clone,shot,emit,persist,tell}=T;
  const $=id=>document.getElementById(id), all=q=>[...document.querySelectorAll(q)];
  const video=$('main-video'), form=$('issue-form'), timeline=$('timeline-scrubber');
  const fields=['problem','change','acceptance'].map(k=>$('issue-'+k+'-input'));
  const tools=['pointer','pin','rect','arrow','brush'];
  const states=['all','open','done'];
  const labels={assumed:'CFR 假定','cfr-verified':'CFR 稳定','vfr-suspected':'⚠ 疑似 VFR'};
  const templates=['遮字幕后仍能看懂关键关系','Cut 3-Up 复查相邻 3 帧四边、物体接触与光向连续无跳变',
    '360×203 下无需放大，文字和主体清晰','离线波形主峰标尺复测 |Δ| ≤ 2 帧，且原速听审同步',
    '关键数字与来源、画面比例一致','原速播放可完整读完字幕','亮暗层次清晰，主体与背景分离','动作起止清楚，关键帧无跳变'];
  let file, pendingJSON, filter='all', draft, deleting, center=0, cutToken=0, filmKey='', lastFrame;
  let packing=false;
  NS.notify=message=>{ $('status').textContent=message; };
  NS.storageWarning=flag=>{ $('warning').hidden=!flag; };
  const pressed=(id,v)=>$(id).setAttribute('aria-pressed',String(v));
  const show=id=>$(id).showModal();
  const icon=k=>$('icons').content.querySelector('[data-icon="'+k+'"]').cloneNode(true);
  const run=fn=>async event=>{ try { await fn(event); } catch (e) { tell(e.message); } };
  const on=(id,fn,type='click')=>$(id).addEventListener(type,run(fn));
  const text=(id,str)=>{ if ($(id).textContent!==str) $(id).textContent=str; };
  const node=(tag,value,cls='')=>{
    const el=document.createElement(tag); el.className=cls; el.textContent=value; return el;
  };
  function setIcon(id,name,label) {
    const el=$(id);
    if (el.firstElementChild?.dataset.icon!==name) el.replaceChildren(icon(name));
    el.title=label; el.setAttribute('aria-label',label);
  }
  function commit() { persist(); emit(); }
  function setMode(mode) { s.mode=mode==='vibe'?'vibe':'standard'; commit(); }
  function setVibeMobile(enabled) {
    s.vibeMobile=!!enabled; emit();
    const {width,height}=$('video-stage-frame').getBoundingClientRect();
    return {width,height};
  }
  function setSubtitleMask(enabled) { s.subtitleMask=!!enabled; emit(); }
  function setSafeMargin(enabled) { s.safeMargin=!!enabled; emit(); }
  function setTool(tool) { s.activeTool=tool; emit(); }

  for (const dialog of all('dialog')) {
    for (const btn of dialog.querySelectorAll('.close')) btn.onclick=()=>dialog.close();
    dialog.addEventListener('close',()=>{
      const result=dialog.returnValue;
      dialog.returnValue='';
      if (result) tell(result);
      if (dialog.id==='cut-3up-dialog') cutToken++;
    });
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      let down;
      const outside=e=>{
        const r=dialog.getBoundingClientRect();
        return e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom;
      };
      dialog.onpointerdown=e=>{ down=outside(e)?e.pointerId:null; };
      dialog.onpointerup=e=>{ if (down===e.pointerId && outside(e)) dialog.close(); down=null; };
    }
  }

  function command() {
    return ".\\tools\\prep_cfr_proxy.ps1 -InputPath '"+(file?.name||'素材.mp4').replaceAll("'","''")+"' -Fps "+Math.round(s.fps.num/s.fps.den);
  }
  function mount(data) {
    const result=T.loadTimelineJson(data);
    if (!s.videoLoaded) pendingJSON=clone(data);
    if (result.format==='session') cancel();
    tell(result.format+' · '+result.shotCount+' 个镜头 · '+result.cutCount+' 个切点');
    return result;
  }
  async function openFile(input) {
    file=input; cancel(); filter='all'; lastFrame=null;
    NS.storageWarning(false);
    text('drop-title','正在读取本地视频…'); $('error-command').hidden=true;
    text('drop-text',file.name); tell('正在加载视频');
    try {
      if (!await V.load(input)) return;
    } catch (e) {
      text('drop-title','无法解码此视频');
      text('drop-text','请检查编码支持，或转为 H.264 代理');
      text('error-command',command()); $('error-command').hidden=false;
      throw e;
    }
    if (pendingJSON) { const data=pendingJSON; pendingJSON=null; mount(data); }
  }
  async function readJSON(input) {
    const raw=await input.text();
    try { mount(JSON.parse(raw.replace(/^\uFEFF/,''))); }
    catch (e) { throw Error('JSON 导入失败 · '+e.message); }
  }
  for (const k of ['choose','pick','guide-open']) on(k,()=>{
    $('guide').close(); $('video-file-input').click();
  });
  for (const k of ['json','load-session']) on(k,()=>{
    $('session-dialog').close(); $('json-file-input').click();
  });
  for (const k of ['video','json']) on(k+'-file-input',e=>{
    const input=e.target.files[0]; e.target.value='';
    if (input) return k==='video'?openFile(input):readJSON(input);
  },'change');
  document.ondragover=e=>{ e.preventDefault(); document.body.classList.add('dragover'); };
  document.ondragleave=e=>{ if (!e.relatedTarget) document.body.classList.remove('dragover'); };
  document.ondrop=run(async e=>{
    e.preventDefault(); document.body.classList.remove('dragover');
    if (document.querySelector('dialog[open]')) return;
    const files=[...e.dataTransfer.files];
    const clip=files.find(f=>f.type.startsWith('video/') || /\.(mov|webm|mp4|m4v)$/i.test(f.name));
    const json=files.find(f=>/\.json$/i.test(f.name));
    if (clip) await openFile(clip);
    if (json) await readJSON(json);
    if (!clip && !json) tell('请拖入本地视频或 JSON');
  });
  on('help',()=>show('guide')); on('shortcuts',()=>show('keys'));
  on('cfr-badge',()=>{
    text('detector',labels[s.cfrStatus]+' · 播放至少 15 个有效帧间隔后，根据时间戳抖动判断。变帧率可能造成逐帧偏移。');
    text('command',command()); show('proxy');
  });
  on('copy-command',async()=>{ await E.copy(command()); $('proxy').close(); });
  function preview() { text('preview',s.videoLoaded?E.markdown($('preview-mode').value):'请先打开视频'); }
  on('session',()=>{ preview(); show('session-dialog'); });
  on('preview-mode',preview,'change');
  on('save-session',()=>{
    Z.download('frame_desk_session_'+s.renderRevision+'.json',new Blob([JSON.stringify(T.session(),null,2)],{type:'application/json'}));
    $('session-dialog').close(); tell('会话 JSON 已生成');
  });
  on('native',()=>{ s.native=$('native').checked; T.images.clear(); persist(); },'change');
  for (const m of ['standard','vibe']) {
    on('mode-toggle-'+m,()=>setMode(m));
    on('btn-copy-'+m+'-md',()=>E.copy(E.markdown(m)));
  }
  on('btn-export-zip',async e=>{
    const btn=e.currentTarget; btn.disabled=packing=true;
    try { const name=E.filename(); const {bytes}=await E.pack(); Z.downloadZip(name,bytes); }
    finally { packing=false; btn.disabled=!s.videoLoaded; }
  });
  on('render-revision-input',e=>{ s.renderRevision=e.target.value.trim()||'r01'; persist(); },'input');
  on('render-revision-input',e=>{ e.target.value=s.renderRevision; },'blur');
  on('fps-select',e=>T.setFps(...e.target.value.split('/').map(Number)),'change');
  tools.forEach(k=>on('tool-'+k,()=>setTool(k)));
  all('[data-color]').forEach(btn=>btn.onclick=()=>{ s.color=btn.dataset.color; emit(); });
  on('btn-annot-undo',A.undo); on('btn-annot-clear',A.clear);
  on('toggle-vibe-mobile',()=>setVibeMobile(!s.vibeMobile));
  on('toggle-subtitle-mask',()=>setSubtitleMask(!s.subtitleMask));
  on('mask-height',e=>{ s.maskHeight=parseInt(e.target.value); setSubtitleMask(true); },'change');
  on('toggle-safe-margin',()=>setSafeMargin(!s.safeMargin));

  function speed(n) { video.playbackRate=n; $('speed-select').value=String(n); }
  function togglePlay() { if (video.paused) return video.play(); video.pause(); }
  function mute() { video.muted=!video.muted; frameUI(); }
  function setLoop(which) {
    if (which==='in') s.loopIn=s.currentFrame;
    else if (which==='out') s.loopOut=s.currentFrame;
    else s.loopIn=s.loopOut=null;
    if (s.loopIn!=null && s.loopOut!=null && s.loopIn>=s.loopOut) tell('循环出点需在入点之后');
    frameUI();
  }
  let stepGoal=null, stepToken=0;
  async function step(n) {
    video.pause();
    const token=++stepToken;
    stepGoal=V.clamp((stepGoal??s.currentFrame)+n);
    try { await V.seekFrame(stepGoal); } finally { if (stepToken===token) stepGoal=null; }
  }
  on('btn-play-pause',togglePlay); on('btn-mute',mute);
  on('speed-select',e=>speed(+e.target.value),'change');
  for (const [id,n] of Object.entries({back:-10,forward:10,'btn-prev-frame':-1,'btn-next-frame':1})) on(id,()=>step(n));
  for (const k of ['in','out','unloop']) on(k,()=>setLoop(k));
  on('full',()=>document.fullscreenElement?document.exitFullscreen():document.querySelector('main').requestFullscreen());
  for (const k of ['frame','timecode']) on(k+'-readout',()=>{
    $('target').value=k==='frame'?s.currentFrame:V.tc(s.currentFrame);
    show('jump'); $('target').select();
  });
  on('jump-form',e=>{
    e.preventDefault();
    const raw=$('target').value.trim().replace(/^F/i,'');
    const [h,m,sec,ff]=raw.split(':').map(Number);
    const n=/^\d+$/.test(raw)?h:/^\d+:\d{2}:\d{2}:\d{2}$/.test(raw)?
      (h*3600+m*60+sec)*Math.round(s.fps.num/s.fps.den)+ff:NaN;
    if (!Number.isFinite(n)) { $('target').setCustomValidity('请输入帧号或 HH:MM:SS:FF'); $('target').reportValidity(); return; }
    $('jump').close(); return V.seekFrame(n);
  },'submit');
  $('target').oninput=()=>$('target').setCustomValidity('');
  on('waveform-zoom-select',e=>W.setZoom(+e.target.value),'change');
  on('decode',()=>W.decode(file,true));
  on('peak-prev',()=>W.jump(-1)); on('peak-next',()=>W.jump(1));
  on('btn-pin-audio-peak',()=>W.anchor(W.nearest()?.timeSec??V.seconds(s.currentFrame)));
  on('unpin',()=>{ s.audioAnchor=null; W.sync(); commit(); });
  on('btn-add-r02-sync',()=>{
    const d=s.audioSyncDelta, anchor=s.audioAnchor;
    if (!d || !anchor) return;
    startIssue({category:'声画同步 (R02)',severity:'minor',
      problem:'视觉动作 '+V.fid(s.currentFrame)+' 相对音效主峰 '+V.fid(anchor.frame)+'（'+anchor.timeSec.toFixed(3)+'s）偏移 '+E.delta(d.deltaFrames,d.deltaMs),
      requested_change:'将动作关键帧'+(d.deltaFrames>0?'前移':'后移')+Math.abs(d.deltaFrames)+' 帧，对齐 '+V.fid(anchor.frame),acceptance:templates[3]});
  });

  function ruler() {
    const c=$('ruler'), w=c.clientWidth, d=devicePixelRatio||1;
    c.width=Math.round(w*d); c.height=28*d;
    const ctx=c.getContext('2d'); ctx.scale(d,d);
    const unit=w/s.totalFrames;
    ctx.font='10px monospace';
    for (const row of s.shots) {
      const x=row.start_frame*unit, width=(row.end_frame_exclusive-row.start_frame)*unit;
      ctx.fillStyle='#253855';ctx.fillRect(x,15,width-1,13);
      ctx.fillStyle='#BCD6FF'; if (width>24) ctx.fillText(row.shot_id,x+4,25,width-8);
    }
    const nominal=Math.max(1,Math.round(s.fps.num/s.fps.den));
    const stride=Math.ceil(s.totalFrames*80/w/nominal)*nominal;
    for (let i=0;i<w;i+=Math.max(1,stride*unit/5)) {
      ctx.fillStyle='#3A4152'; ctx.fillRect(i,10,1,4);
    }
    for (let f=0;f<s.totalFrames;f+=stride) {
      ctx.fillStyle='#A6ADBA'; ctx.fillRect(f*unit,1,1,13);
      if (w-f*unit>73) ctx.fillText(V.tc(f),f*unit+5,10);
    }
    ctx.fillStyle='#60A5FA';
    for (const f of s.cutFrames) ctx.fillRect(f*unit-1,0,2,28);
    for (const f of [s.loopIn,s.loopOut]) if (f!=null) {ctx.fillStyle='#22C55E';ctx.fillRect(f*unit,0,2,28);}
    for (const i of s.issues) {
      ctx.save(); ctx.translate(i.frame*unit,20); ctx.rotate(Math.PI/4);
      ctx.fillStyle=i.id===s.selected?'#F2EFE9':i.status==='done'?'#22C55E':'#E5A033';
      ctx.fillRect(-4,-4,8,8); ctx.restore();
    }
  }
  function film() {
    const el=$('film'), count=Math.max(1,Math.round(el.clientWidth/92));
    const key=[V.epoch,s.totalFrames,s.fps.num,s.fps.den,count].join('-');
    if (!s.videoLoaded) { filmKey=''; el.replaceChildren(); return; }
    if (filmKey===key) return;
    filmKey=key;
    el.replaceChildren(...Array.from({length:count},()=>document.createElement('canvas')));
    V.filmstrip(count,(tile,i)=>{
      if (filmKey!==key) return false;
      el.children[i].replaceWith(tile);
    }).catch(e=>{ if (filmKey===key) tell(e.message); });
  }
  const frameAt=e=>(e.clientX-timeline.getBoundingClientRect().left)*s.totalFrames/timeline.clientWidth;
  timeline.onpointerdown=run(e=>{
    if (!s.videoLoaded || e.button) return;
    const f=frameAt(e), radius=6*s.totalFrames/timeline.clientWidth;
    const y=e.clientY-timeline.getBoundingClientRect().top;
    if (y<28) {
      const cut=s.cutFrames.find(n=>Math.abs(n-f)<radius);
      if (cut!=null) return openCut(cut);
      const issue=s.issues.find(i=>Math.abs(i.frame-f)<radius);
      if (issue) return locate(issue);
    }
    timeline.setPointerCapture(e.pointerId);
    return V.scrub(Math.round(f));
  });
  timeline.onpointermove=run(e=>{
    if (timeline.hasPointerCapture(e.pointerId)) return V.scrub(Math.round(frameAt(e)));
  });
  new ResizeObserver(()=>{ ruler(); film(); }).observe(timeline);

  function edgeStrips(c,tile) {
    c.width=900; c.height=176;
    const ctx=c.getContext('2d'), w=tile.width,h=tile.height, thickness=Math.max(1,Math.round(h*.035));
    for (const k of [0,1]) {
      ctx.drawImage(tile,0,k*(h-thickness),w,thickness,0,k*44,900,43);
      ctx.save(); ctx.translate(900,88+k*44); ctx.rotate(Math.PI/2);
      ctx.drawImage(tile,k*(w-thickness),0,thickness,h,0,0,43,900); ctx.restore();
    }
  }
  function cutView() {
    const mobile=$('tiles').classList.contains('mobile'), edges=$('tiles').classList.contains('magnify');
    pressed('cut-size',mobile); pressed('cut-edge',edges);
    text('cut-size',mobile?'铺满三栏':'360px 手机宽度三联');
    all('.edges').forEach(c=>{ c.hidden=!edges; });
    text('cut-info',edges?'放大条从上到下依次为上、下、左、右边缘':'F−1  |  F  |  F+1');
  }
  const adjacent=n=>n<0?s.cutFrames.findLast(f=>f<center):s.cutFrames.find(f=>f>center);
  async function openCut(f=s.currentFrame) {
    const token=++cutToken; center=V.clamp(f);
    $('cut-prev').disabled=center===0; $('cut-next').disabled=center===s.totalFrames-1;
    $('cut-back').disabled=adjacent(-1)==null; $('cut-forward').disabled=adjacent(1)==null;
    $('cut-3up-add-issue').disabled=true;
    if (!$('cut-3up-dialog').open) show('cut-3up-dialog');
    text('cut-info','正在读取相邻帧…');
    $('tiles').style.opacity='.35';
    try {
      const {frames,tiles}=await V.cut(center);
      if (token!==cutToken) return;
      all('#tiles figure').forEach((figure,k)=>{
        const title=figure.querySelector('figcaption'), c=figure.querySelector('canvas'), tile=tiles[k];
        const edge=k!==1 && frames[k]===center;
        title.classList.toggle('boundary',edge);
        title.textContent=(edge?(k===0?'已到首帧':'已到尾帧'):['切前帧','切入帧','切后帧'][k])+' · '+V.fid(frames[k])+' · '+V.tc(frames[k]);
        c.width=tile.width; c.height=tile.height; c.getContext('2d').drawImage(tile,0,0);
        edgeStrips(figure.querySelector('.edges'),tile);
      });
      $('tiles').style.opacity='1'; cutView(); $('cut-3up-add-issue').disabled=false;
    } catch (e) { if (token===cutToken) text('cut-info',e.message); }
  }
  on('btn-cut-3up',()=>openCut());
  on('cut-prev',()=>openCut(center-1)); on('cut-next',()=>openCut(center+1));
  on('cut-back',()=>openCut(adjacent(-1))); on('cut-forward',()=>openCut(adjacent(1)));
  on('cut-size',()=>{ $('tiles').classList.toggle('mobile'); cutView(); });
  on('cut-edge',()=>{ $('tiles').classList.toggle('magnify'); cutView(); });
  on('cut-3up-add-issue',async()=>{
    const f=center;
    $('cut-3up-dialog').close();
    await V.seekFrame(f);
    startIssue({category:'切点连续性',include_cut3up:true,acceptance:templates[1],
      problem:'切点 '+[f-1,f,f+1].map(n=>V.fid(V.clamp(n))).join('→')+'：'});
  });

  function reviews() {
    for (const [key,labels] of [['checks',E.checks],['notes',E.prompts]]) {
      labels.forEach((label,k)=>{
        const input=document.createElement('input'), title=node('label',label);
        input.id=key+k; title.htmlFor=input.id;
        const check=key==='checks';
        if (check) {
          input.type='checkbox'; title.prepend(input); $('reviews').append(title);
        } else {
          const row=node('div','','note'); row.append(title,input); $('reviews').append(row);
        }
        input.oninput=()=>{
          s[key][k]=check?input.checked:input.value;
          text('review-count',Object.values(s.checks).filter(Boolean).length+'/8'); persist();
        };
      });
    }
  }
  function cancel() {
    draft=null; form.hidden=true; $('btn-new-issue').hidden=false;
  }
  function bind() {
    const d=s.audioSyncDelta;
    draft.frame=s.currentFrame; draft.annotations=clone(A.list());
    draft.delta={audio_sync_delta_frames:d?.deltaFrames??null,audio_sync_delta_ms:d?.deltaMs??null};
    context();
  }
  function context() {
    const f=draft.frame;
    text('bind',[V.fid(f),V.tc(f),shot(f)?.shot_id,'标注 '+draft.annotations.length+' 处'].filter(Boolean).join(' · '));
  }
  function startIssue(p={},old=null) {
    video.pause();
    $('vibe').open=false; $('btn-new-issue').hidden=true; form.hidden=false;
    draft={old}; bind();
    if (old) draft.delta={audio_sync_delta_frames:p.audio_sync_delta_frames,audio_sync_delta_ms:p.audio_sync_delta_ms};
    text('form-title',old?'编辑 '+old.id:'记录修改');
    $(p.severity||'major').checked=true;
    const category=$('category'); category.value=p.category||'画面理解';
    if (category.selectedIndex<0) category.add(new Option(p.category,p.category,true,true));
    fields[0].value=p.problem||''; fields[1].value=p.requested_change||''; fields[2].value=p.acceptance||'';
    fields[1].placeholder='留空则按问题描述修正并复验此帧';
    fields[2].placeholder=templates[category.selectedIndex]||templates[0];
    $('attach').checked=!!p.include_cut3up;
    fields[0].focus(); fields[0].setSelectionRange(fields[0].value.length,fields[0].value.length);
  }
  on('btn-new-issue',()=>startIssue()); on('bind',bind); on('cancel',cancel);
  $('category').onchange=e=>{ fields[2].placeholder=templates[e.target.selectedIndex]||templates[0]; };
  on('issue-form',async e=>{
    e.preventDefault();
    if (!draft || $('btn-save-issue').disabled) return;
    $('btn-save-issue').disabled=true;
    const saved=draft;
    try {
      const annotations=saved.frame===s.currentFrame?A.list():saved.annotations;
      await E.save({problem:fields[0].value,requested_change:fields[1].value,acceptance:fields[2].value,
        severity:form.elements.severity.value,category:$('category').value,include_cut3up:$('attach').checked,
        ...saved.delta},saved.frame,annotations,saved.old);
      if (draft===saved) { cancel(); filter='all'; listUI(); }
    } finally { $('btn-save-issue').disabled=false; }
  },'submit');
  async function locate(i) {
    await V.seekFrame(i.frame); s.selected=i.id; A.replace(i.annotations); listUI(); ruler();
  }
  function card(i) {
    const li=node('li','','issue'+(s.selected===i.id?' selected':''));
    li.tabIndex=0; li.dataset.issue=i.id;
    const meta=node('div','','row mono-num'), done=i.status==='done';
    meta.append(node('strong',s.mode==='vibe'?i.vibe_id:i.id),
      node('span',i.severity.toUpperCase(),'tag '+({major:'danger',minor:'warn',note:''})[i.severity]),
      node('span',[V.fid(i.frame),i.shot_id].filter(Boolean).join(' · '),'push'));
    li.append(meta,node('p',i.problem,'problem'),node('p','改法 · '+i.requested_change));
    if (i.acceptance) li.append(node('p','复验 · '+i.acceptance));
    const actions=node('div','','row actions');
    const action=(name,label,fn,caption='')=>{
      const btn=node('button',caption); btn.title=label; btn.setAttribute('aria-label',label);
      btn.prepend(icon(name)); btn.onclick=run(e=>{ e.stopPropagation(); return fn(); }); actions.append(btn);
    };
    action('check',done?'恢复待修改':'标记完成',()=>{
      i.status=done?'open':'done'; i.updated_at=new Date().toISOString(); commit();
    },done?'已完成':'完成');
    if (done) actions.firstChild.classList.add('good');
    action('cut','查看切点三联',()=>openCut(i.frame),'3-Up');
    action('edit','编辑',async()=>{ await locate(i); startIssue(i,i); });
    action('trash','删除',()=>{ deleting=i; text('delete-text',i.id+' · '+i.problem); show('confirm-delete'); });
    li.append(actions);
    li.onclick=run(()=>{ if (!window.getSelection().toString()) return locate(i); });
    li.onkeydown=run(e=>{ if (e.key==='Enter' && e.target===li) return locate(i); });
    return li;
  }
  on('delete-issue',()=>{
    const index=s.issues.indexOf(deleting);
    if (index>=0) {
      if (deleting===draft?.old) cancel();
      s.issues.splice(index,1); T.images.delete(deleting.id);
      if (s.selected===deleting.id) { s.selected=null; A.clear(); }
      commit();
    }
    $('confirm-delete').close();
  });
  function listUI() {
    const n=s.issues.length, done=s.issues.filter(i=>i.status==='done').length;
    text('count',String(n)); text('progress',done+'/'+n+' 项已完成');
    $('bar').max=n||1; $('bar').value=done;
    const order={major:0,minor:1,note:2,open:0,done:1};
    const key={level:'severity',status:'status'}[$('sort').value];
    const items=s.issues.filter(i=>filter==='all'||filter===i.status)
      .sort((a,b)=>(key && order[a[key]]-order[b[key]]) || T.byTime(a,b));
    $('issue-list').replaceChildren(...items.map(card));
    $('no-issues').querySelector('strong').textContent=n?'该筛选下暂无记录':'暂无修改记录';
    states.forEach(k=>pressed('issue-filter-'+k,k===filter));
  }
  states.forEach(k=>on('issue-filter-'+k,()=>{ filter=k; listUI(); }));
  on('sort',listUI,'change');

  function audioUI() {
    const labels={idle:'导入视频后显示音频波形',decoding:'正在本机解码音轨…',
      'too-large':'视频较大，点击手动解码音轨（避免占用过多内存）',
      'no-audio':'无音轨或浏览器不支持此音频编码','decode-error':'音轨解码失败，仍可继续审片'};
    const ready=s.audioStatus==='ready', d=s.audioSyncDelta;
    $('audio-message').hidden=ready; text('audio-text',labels[s.audioStatus]||'');
    $('decode').hidden=s.audioStatus!=='too-large';
    $('btn-pin-audio-peak').disabled=!ready;
    $('unpin').disabled=!s.audioAnchor;
    $('peak-prev').disabled=$('peak-next').disabled=!s.peaks.length;
    $('btn-add-r02-sync').hidden=!d || d.pass;
    const p=W.nearest();
    text('audio-sync-readout',d?E.delta(d.deltaFrames,d.deltaMs):p?
      '最近音峰 '+V.fid(p.frame)+' · Δ '+W.signed(s.currentFrame-p.frame)+' 帧':ready?'未检测到瞬态音峰':'');
    text('audio-sync-badge',d?(d.pass?'同步合格 ≤2 帧':'偏音 >2 帧 (R02)'):'');
    $('audio-sync-badge').className=d?(d.pass?'good':'danger'):'';
    W.draw();
  }
  function frameUI() {
    const f=s.currentFrame, row=shot();
    text('timecode-readout',V.tc(f)); text('frame-readout',V.fid(f)+' / '+V.fid(s.videoLoaded?s.totalFrames:0));
    text('cfr-badge',labels[s.cfrStatus]);
    $('cfr-badge').className=s.cfrStatus==='assumed'?'':s.cfrStatus==='cfr-verified'?'good':'warn';
    setIcon('btn-play-pause',video.paused?'play':'pause',video.paused?'播放 · Space':'暂停 · Space');
    setIcon('btn-mute',video.muted?'mute':'sound',video.muted?'恢复声音 · M':'静音 · M');
    pressed('btn-mute',video.muted);
    text('in',s.loopIn==null?'A [':'A '+V.fid(s.loopIn)); text('out',s.loopOut==null?'B ]':'B '+V.fid(s.loopOut));
    $('shot').hidden=!row;
    if (row) text('shot',[row.shot_id,V.seconds(row.start_frame).toFixed(2)+'–'+V.seconds(row.end_frame_exclusive).toFixed(2)+'s',
      row.copy?'字幕：'+row.copy:'',row.focus?'看点：'+row.focus:''].filter(Boolean).join(' | '));
    $('head').style.left='min(calc(100% - 2px),'+(f/s.totalFrames*100)+'%)';
    timeline.setAttribute('aria-valuenow',f); timeline.setAttribute('aria-valuemax',s.totalFrames-1);
    if (f!==lastFrame) {
      lastFrame=f; A.redraw();
      if (!s.selected) document.querySelector('li.selected')?.classList.remove('selected');
    }
    ruler(); audioUI();
  }
  function render(type) {
    if (type==='audio') return audioUI();
    if (type==='frame') return frameUI();
    const ready=s.videoLoaded, vibe=s.mode==='vibe', meta=s.videoMeta;
    for (const el of all('#tools button,#tools select,#transport button,#transport select,#btn-new-issue,#btn-export-zip,#btn-copy-standard-md,#btn-copy-vibe-md,#save-session,#native,#waveform-zoom-select,#cfr-badge,#reviews input')) el.disabled=!ready;
    timeline.setAttribute('aria-disabled',!ready);
    $('btn-export-zip').disabled=packing || !ready;
    $('empty').hidden=ready;
    text('filename',meta?.filename||'未载入视频'); $('filename').title=meta?.filename||'';
    text('metadata',meta?meta.width+'×'+meta.height+' · '+ +(s.fps.num/s.fps.den).toFixed(3)+'fps':'');
    $('speed-select').value=String(video.playbackRate);
    const rate=s.fps.num+'/'+s.fps.den;
    if (![...$('fps-select').options].some(o=>o.value===rate)) $('fps-select').add(new Option(rate,rate));
    $('fps-select').value=rate;
    $('render-revision-input').value=s.renderRevision; $('native').checked=s.native;
    document.body.classList.toggle('vibe',vibe);
    $('vibe').hidden=!vibe;
    pressed('mode-toggle-vibe',vibe); pressed('mode-toggle-standard',!vibe);
    pressed('toggle-vibe-mobile',s.vibeMobile); pressed('toggle-safe-margin',s.safeMargin);
    pressed('toggle-subtitle-mask',s.subtitleMask);
    $('subtitle-mask-overlay').hidden=!s.subtitleMask; $('safe-margin-overlay').hidden=!s.safeMargin;
    $('subtitle-mask-overlay').style.height=s.maskHeight+'%'; $('mask-height').value=s.maskHeight+'%';
    $('mobile-label').hidden=!s.vibeMobile;
    tools.forEach(k=>pressed('tool-'+k,s.activeTool===k));
    all('[data-color]').forEach(el=>el.setAttribute('aria-pressed',el.dataset.color===s.color));
    E.checks.forEach((_,k)=>{ $('checks'+k).checked=!!s.checks[k]; });
    E.prompts.forEach((_,k)=>{ $('notes'+k).value=s.notes[k]||''; });
    text('review-count',Object.values(s.checks).filter(Boolean).length+'/8');
    A.fit(); frameUI(); film(); listUI();
  }
  document.addEventListener('keydown',run(e=>{
    const key=e.key.toLowerCase(), active=document.activeElement;
    if (e.isComposing || document.querySelector('dialog[open]')) return;
    if (key==='escape') { active.blur(); cancel(); return; }
    if (e.ctrlKey && key==='enter' && !form.hidden) { e.preventDefault(); form.requestSubmit(); return; }
    if (active.matches('input,textarea,select,[contenteditable="true"]') || active.isContentEditable) return;
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if ((e.ctrlKey || e.metaKey) && key==='z' && s.videoLoaded) { e.preventDefault(); A.undo(); }
      return;
    }
    if (key==='?') { e.preventDefault(); show('keys'); return; }
    if (!s.videoLoaded) return;
    const actions={
      ' ':togglePlay,arrowleft:()=>step(e.shiftKey?-10:-1),arrowright:()=>step(e.shiftKey?10:1),
      j:()=>step(-5),k:()=>video.pause(),l:()=>{
        speed(video.paused?1:video.playbackRate===1?1.5:video.playbackRate===1.5?2:1);
        return video.play();
      },
      m:mute,'[':()=>setLoop('in'),']':()=>setLoop('out'),'\\':()=>setLoop('clear'),
      n:()=>draft?fields[0].focus():startIssue(),u:()=>openCut(),
      g:()=>setSafeMargin(!s.safeMargin),s:()=>setSubtitleMask(!s.subtitleMask),
      delete:A.remove,backspace:A.remove
    };
    tools.forEach((t,i)=>{ actions['vprab'[i]]=()=>setTool(t); });
    [.5,1,1.5,2].forEach((v,k)=>{ actions[k+1]=()=>speed(v); });
    if (Object.hasOwn(actions,key)) { e.preventDefault(); return actions[key](); }
  }));

  function getState() {
    const {mode,videoLoaded,videoMeta,fps,currentFrame,totalFrames,cfrStatus,vibeMobile,subtitleMask,safeMargin,
      activeTool,renderRevision,cutFrames,issues,audioStatus,audioAnchor,audioSyncDelta}=s;
    return clone({mode,videoLoaded,videoMeta,fps,currentFrame,totalFrames,timecode:V.tc(currentFrame),
      cfrStatus,vibeMobile,subtitleMask,safeMargin,activeTool,renderRevision,matchedShot:shot(),
      cutFrames,issuesCount:issues.length,issues,audioStatus,audioPeaksCount:s.peaks.length,audioAnchor,audioSyncDelta});
  }
  async function captureFrameCanvas(frame,options={}) {
    const f=frame==null?s.currentFrame:V.clamp(frame);
    const c=await V.capture(frame,!!options.native);
    if (options.annotations) A.annotate(c,f,A.list(f));
    return A.snapshot(c);
  }
  async function captureCut3Up(centerFrame) {
    const result=await V.cut(centerFrame);
    return {...result,tiles:result.tiles.map((c,k)=>({frame:result.frames[k],...A.snapshot(c)}))};
  }
  reviews();
  V.init(video,$('helper')); A.init($('annot-canvas'),$('video-stage-frame'),$('well'));
  W.init($('waveform-canvas')); T.subscribe(render); emit();
  window.__frameDesk=Object.freeze({
    version:'0.1.0',getState,seekFrame:V.seekFrame,captureFrameCanvas,setFps:T.setFps,setMode,
    setVibeMobile,setSubtitleMask,setSafeMargin,loadTimelineJson:mount,
    addAnnotation:A.add,clearAnnotations:A.clear,addIssue:p=>E.save(p),captureCut3Up,
    getAudioPeaks:W.snapshot,setAudioAnchorByPeakIndex:W.byIndex,setAudioAnchorSec:W.anchor,
    getMarkdown:E.markdown,exportZipBytes:async()=>(await E.pack()).bytes,
    exportZipSummary:async()=>{ const {bytes,entries}=await E.pack(); return {byteLength:bytes.length,entries}; }
  });
})(window.FrameDeskNS = window.FrameDeskNS || {});
