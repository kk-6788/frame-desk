(function (NS) {
  'use strict';
  const {s,images,shot,clone,session,emit,persist,tell}=NS.Store;
  const V=NS.Video, A=NS.Annot, q=x=>'\x60'+x+'\x60', sign=NS.Audio.signed;
  const levels={major:'阻断',minor:'高',note:'中/建议'};
  const prompts=['截停（0–2s）','留住（2–5s）','代入（5–30s）','兑现（结尾）','转发（一句话）'];
  const checks=['360×203 手机实读复核','切点三联（F-1 | F | F+1）核查','全片静音通看','原速声画外放/耳机听审',
    '遮字幕看动作','安全边距 8%','事实与比例','声画同步 ≤2 帧'];
  function makeIssue(p,f,annotations,old,restoring=false,total=s.totalFrames) {
    const now=new Date().toISOString();
    const n=old?Number(old.id.slice(4)):s.nextId;
    const id='ISS-'+String(n).padStart(3,'0'), suffix=V.formatFrameId(f,total)+'_'+id+'.png';
    const delta=restoring?null:s.audioSyncDelta;
    const problem=String(p.problem??'').trim();
    if (!problem) throw Error('请填写问题描述');
    return {
      id,vibe_id:'R'+String(n).padStart(2,'0'),status:old?.status==='done'?'done':'open',
      severity:Object.hasOwn(levels,p.severity)?p.severity:'major',category:String(p.category||'画面理解'),
      render_revision:String(restoring?p.render_revision||'r01':s.renderRevision),
      shot_id:restoring?p.shot_id??null:shot(f)?.shot_id??null, frame:f,
      timecode:restoring && p.timecode?String(p.timecode):V.tc(f),
      time_sec:restoring && Number.isFinite(p.time_sec)?p.time_sec:V.seconds(f),
      region_norm:A.region(annotations), annotations:clone(annotations),problem,
      requested_change:String(p.requested_change||'').trim()||'按问题描述修正并复验此帧',
      acceptance:String(p.acceptance||'').trim(),
      audio_sync_delta_frames:p.audio_sync_delta_frames!==undefined?p.audio_sync_delta_frames:delta?.deltaFrames??null,
      audio_sync_delta_ms:p.audio_sync_delta_ms!==undefined?p.audio_sync_delta_ms:delta?.deltaMs??null,
      include_cut3up:!!p.include_cut3up,orig_image:'frames/orig_'+suffix,annot_image:'frames/annot_'+suffix,
      cut3up_image:p.include_cut3up?'frames/cut3up_'+suffix:null,
      created_at:String(old?.created_at||now),updated_at:String(restoring?p.updated_at||now:now)
    };
  }
  async function render(i,forceHelper,native) {
    const c=await V.capture(i.frame,native,forceHelper);
    const origBlob=await A.blob(c);
    const annotBlob=await A.blob(A.annotate(c,i.frame,i.annotations,i.shot_id));
    const cut3upBlob=i.include_cut3up?await A.blob(A.montage(await V.cut(i.frame,native))):null;
    return {origBlob,annotBlob,cut3upBlob,native};
  }
  async function save(p,frame=s.currentFrame,annotations=A.list(frame),old=null) {
    if (!s.videoLoaded) throw Error('请先加载视频');
    const issue=makeIssue(p,frame,annotations,old), epoch=V.epoch, issues=s.issues;
    if (!old) s.nextId++;
    const result=await render(issue,V.playing,s.native);
    if (epoch!==V.epoch || issues!==s.issues) throw Error('会话已更换');
    if (old) {
      const index=issues.indexOf(old);
      if (index<0) throw Error('原问题已移除');
      issues[index]=issue;
    } else issues.push(issue);
    s.selected=issue.id;
    images.set(issue.id,result);
    persist(); emit(); tell(issue.id+' 已记录');
    return clone(issue);
  }
  function bundle() {
    return clone({...session(),exported_at:new Date().toISOString(),resolution:s.videoMeta?
      s.videoMeta.width+'x'+s.videoMeta.height:'—',audio_peaks:s.peaks,audio_status:s.audioStatus,
      current_frame:s.currentFrame,pts_origin_sec:s.ptsOriginSec});
  }
  const box=i=>i.region_norm?'['+i.region_norm.map(x=>x.toFixed(4)).join(', ')+']':'null';
  const delta=(f,m)=>'Δ '+sign(f)+' 帧 ('+sign(m)+' ms)';
  function standard(b) {
    const items=b.issues,n=items.length,done=items.filter(i=>i.status==='done').length;
    const count=l=>items.filter(i=>i.severity===l).length;
    const summary=`共 ${n} 条（待修改 ${n-done} / 已完成 ${done}｜Major ${count('major')} / Minor ${count('minor')} / Note ${count('note')}）`;
    const {num,den}=b.fps;
    const out=['# Frame Desk Review Bundle','',
      '- **video_file**: '+q(b.video_file),'- **resolution**: '+q(b.resolution),
      '- **fps**: '+q(num+'/'+den)+' ('+q((num/den).toFixed(3)+' fps')+')',
      '- **total_frames**: '+q(b.total_frames)+' ('+q(V.tc(b.total_frames))+')',
      '- **render_revision**: '+q(b.render_revision),'- **cfr_status**: '+q(b.cfr_status),
      '- **exported_at**: '+q(b.exported_at),'- **summary**: '+q(summary)];
    items.forEach((i,k)=>{
      out.push('','---','',`## ${k+1}. [${i.id}] ${q(i.severity.toUpperCase())} · ${q(i.status.toUpperCase())} · ${q(V.fid(i.frame))} (${q(i.timecode)}) · Shot ${q(i.shot_id||'—')}`,'',
        '- **render_revision**: '+q(i.render_revision),'- **shot_id**: '+q(i.shot_id||'—'),
        '- **frame**: '+q(i.frame)+' ('+q(i.time_sec.toFixed(3)+'s')+')',
        '- **category**: '+q(i.category),'- **region_norm**: '+q(box(i)),
        '- **problem**: '+i.problem,'- **requested_change**: '+i.requested_change,'- **acceptance**: '+i.acceptance,
        '- **frames**: '+[i.orig_image,i.annot_image,i.cut3up_image].filter(Boolean).map(q).join(' | '));
      if (i.audio_sync_delta_frames!=null) out.push('- **audio_sync**: '+q(delta(i.audio_sync_delta_frames,i.audio_sync_delta_ms)));
    });
    return out.join('\n')+'\n';
  }
  function vibe(b) {
    const d=b.audio_sync_delta;
    const sync=d?q(delta(d.deltaFrames,d.deltaMs))+(d.pass?'（合格 ≤2 帧）':'（偏音 >2 帧，R02）'):'未设主峰';
    const out=['# Vibe 知识大赏 · 独立审片与返修单','',
      '- **版本与成片**：'+q(b.render_revision)+' ｜ '+q(b.video_file)+'（'+q(b.resolution.replace('x','×')+' · '+b.fps.num+'/'+b.fps.den+' fps · '+b.total_frames+' 帧')+'）',
      '- **实测范围与未验项隔离**：',
      ...checks.map((label,k)=>'  - ['+(b.vibe_checks[k]?'x':' ')+'] '+label.replace('360×203',q('360×203')).replace('F-1 | F | F+1',q('F-1 | F | F+1'))),
      '  - **音画同步检测（离线波形）**：'+(b.audio_status==='ready'?'检测瞬态音峰 '+q(b.audio_peaks.length)+' 处':'音轨未验')+'；当前主峰标尺偏差 '+sync,
      '','## 5+8 体验速记（可选填写）',...prompts.map((p,k)=>'- '+p+'：'+(b.vibe_notes[k]||'（未填写）')),
      '','## 返修清单（格式：'+q('编号｜影响等级｜秒数/帧｜现象→最小改法→复验')+'）',''];
    for (const i of b.issues) {
      const extra=i.cut3up_image?'，三联：'+q(i.cut3up_image):'';
      const syncInfo=i.audio_sync_delta_frames!=null?'（'+delta(i.audio_sync_delta_frames,i.audio_sync_delta_ms)+'）':'';
      out.push(`- **${i.vibe_id}｜${levels[i.severity]}｜${i.time_sec.toFixed(2)}s / ${V.fid(i.frame)} (${i.timecode}) [${i.shot_id||'—'}]**｜现象：${i.problem}${syncInfo} → 最小改法：${i.requested_change} → 复验：${i.acceptance||'（未填写）'}（原图：${q(i.orig_image)}，标注：${q(i.annot_image)}，归一化框：${q(box(i))}${extra}）${i.status==='done'?' ✓ 已完成':''}`);
    }
    return out.join('\n')+'\n';
  }
  const markdown=format=>(format==='vibe'?vibe:standard)(bundle());
  async function pack() {
    if (!s.videoLoaded) throw Error('请先加载视频');
    const b=bundle(), epoch=V.epoch, encoder=new TextEncoder(), entries=[];
    const add=(name,text)=>entries.push({name,data:encoder.encode(text)});
    add('review_bundle.md',standard(b)); add('review_bundle.json',JSON.stringify(b,null,2));
    add('vibe_5plus8_review.md',vibe(b));
    const refs=new Map(s.issues.map(i=>[i.id,i])), cache=new Map(images);
    for (const i of b.issues) {
      tell('正在打包 '+i.id);
      let png=cache.get(i.id);
      if (!png || png.native!==b.native) {
        png=await render(i,true,b.native);
        if (s.issues.includes(refs.get(i.id))) images.set(i.id,png);
      }
      for (const k of ['orig','annot','cut3up']) if (i[k+'_image'])
        entries.push({name:i[k+'_image'],data:new Uint8Array(await png[k+'Blob'].arrayBuffer())});
      if (epoch!==V.epoch || s.fps.num!==b.fps.num || s.fps.den!==b.fps.den) throw Error('视频或帧率已更换，请重新导出');
    }
    const bytes=NS.Zip.createZip(entries);
    tell('审片包已生成');
    return {bytes,entries:entries.map(e=>({name:e.name,size:e.data.length}))};
  }
  function filename() {
    const now=new Date(), pad=n=>String(n).padStart(2,'0');
    const stamp=now.getFullYear()+pad(now.getMonth()+1)+pad(now.getDate())+'-'+pad(now.getHours())+pad(now.getMinutes());
    return ('frame_desk_review_'+s.videoMeta.filename.replace(/\.[^.]+$/,'')+'_'+s.renderRevision+'_'+stamp+'.zip').replace(/[\\/:*?"<>|]/g,'_');
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); }
    catch {
      const el=document.createElement('textarea');
      el.value=text; el.style.cssText='position:fixed;left:-9999px;top:0';
      (document.querySelector('dialog[open]')||document.body).append(el);
      try {
        el.focus(); el.select();
        if (!document.execCommand('copy')) throw Error('复制受限，请在预览中手动复制');
      } finally { el.remove(); }
    }
    tell('已复制到剪贴板');
  }
  NS.Export={save,makeIssue,bundle,markdown,pack,filename,copy,checks,prompts,delta};
})(window.FrameDeskNS = window.FrameDeskNS || {});
