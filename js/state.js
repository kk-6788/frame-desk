(function (NS) {
  'use strict';
  const clone = value => JSON.parse(JSON.stringify(value));
  const defaults = () => ({
    mode: 'standard', videoLoaded: false, videoMeta: null, fps: {num:30, den:1},
    currentFrame: 0, totalFrames: 1, metaTotal: null, ptsOriginSec: 0, cfrStatus: 'assumed',
    vibeMobile: false, subtitleMask: false, safeMargin: false, maskHeight: 22,
    activeTool: 'pointer', color: '#E04F33', renderRevision: 'r01', projectId: '',
    shots: [], cutFrames: [], issues: [], nextId: 1, selected: null, native: false,
    checks: {}, notes: {}, loopIn: null, loopOut: null,
    audioStatus: 'idle', audioAnchor: null, audioSyncDelta: null, peaks: [],
    sampleRate: 0, duration: 0
  });
  const s = defaults(), listeners = new Set(), images = new Map();
  const emit = (type = 'all') => listeners.forEach(fn => fn(type));
  const tell = msg => { NS.notify?.(msg); };
  const shot = (frame = s.currentFrame) => s.shots.find(x =>
    x.start_frame <= frame && frame < x.end_frame_exclusive) || null;
  const key = () => 'frame-desk::v1::session::' + s.videoMeta.filename + '::' + s.videoMeta.size;
  const byTime = (a,b) => a.frame - b.frame || a.created_at.localeCompare(b.created_at);

  function session() {
    return {
      schema_version:'frame-desk/1.0', project_id:s.projectId, video_file:s.videoMeta?.filename,
      video_meta:s.videoMeta, fps:s.fps, total_frames:s.totalFrames, render_revision:s.renderRevision,
      cfr_status:s.cfrStatus, mode:s.mode, shots:s.shots, cut_frames:s.cutFrames, next_id:s.nextId,
      issues:s.issues.slice().sort(byTime), vibe_checks:s.checks, vibe_notes:s.notes,
      audio_anchor:s.audioAnchor, audio_sync_delta:s.audioSyncDelta, native:s.native
    };
  }
  const memory = new Map();
  function persist() {
    if (!s.videoLoaded) return;
    const json = JSON.stringify(session());
    try {
      localStorage.setItem(key(), json);
      memory.delete(key());
      NS.storageWarning?.(false);
    } catch {
      memory.set(key(), json);
      NS.storageWarning?.(true);
    }
  }
  function restore() {
    try {
      const data = memory.get(key()) || localStorage.getItem(key());
      if (data) { loadTimelineJson(JSON.parse(data)); return true; }
    } catch { tell('会话无法读取，请从备份 JSON 恢复'); }
    return false;
  }
  function rational(value) {
    let num = value?.num, den = value?.den;
    if (typeof value === 'number') {
      if (Math.abs(value - 29.97) < .0001) return {num:30000,den:1001};
      if (Math.abs(value - 23.976) < .0001) return {num:24000,den:1001};
      den = Number.isInteger(value) ? 1 : 1000000;
      num = Math.round(value * den);
      let a = num, b = den;
      while (b > 0) [a,b] = [b,a%b];
      num /= a; den /= a;
    }
    if (![num,den].every(x => Number.isSafeInteger(x) && x > 0) || num/den > 1000)
      throw Error('帧率无效，请检查 fps');
    return {num,den};
  }
  function setFps(num, den, metaTotal = null) {
    const fps = rational({num,den});
    const changed = num !== s.fps.num || den !== s.fps.den;
    s.fps = fps;
    s.metaTotal = metaTotal;
    s.totalFrames = NS.Video.computeTotalFrames(s.videoMeta?.duration,num,den,metaTotal);
    if (changed) {
      s.loopIn = s.loopOut = null;
      NS.Video.resetDetector();
      images.clear();
    }
    NS.Video.reframe();
    NS.Audio.recalculate();
    emit(); persist();
  }

  function parseIssue(i,total) {
    if (!/^ISS-\d+$/.test(i.id) || !Number.isSafeInteger(i.frame) || i.frame < 0)
      throw Error('会话问题编号或帧号无效');
    const annotations = (i.annotations || []).map(a => NS.Annot.normalize(a));
    return NS.Export.makeIssue(i, i.frame, annotations, i, true,total);
  }
  function loadTimelineJson(input) {
    const data = clone(input);
    if (!data || typeof data !== 'object') throw Error('请选择时间轴、逐镜或会话 JSON');
    const sessionFile = data.schema_version === 'frame-desk/1.0' && Array.isArray(data.issues);
    const rows = Array.isArray(data) ? data : data.shots ?? data.segments ?? (sessionFile ? [] : null);
    if (!Array.isArray(rows)) throw Error('未找到 shots 或 segments 数组');
    const seconds = !sessionFile && (Array.isArray(data) || (rows[0]?.s != null && rows[0]?.start_frame == null));
    const format = sessionFile ? 'session' : seconds ? 'vibe-shots' : 'timeline';
    const fps = rational(data.fps ?? (seconds ? rows[0]?.fps ?? 30 : s.fps));
    const toFrame = t => Math.round(t * fps.num / fps.den);
    const cuts = new Set(sessionFile ? data.cut_frames || [] : []);
    const shots = rows.map((row,i) => {
      const start = seconds ? toFrame(row.s) : row.start_frame;
      const end = seconds ? toFrame(row.e) : row.end_frame_exclusive ?? rows[i+1]?.start_frame ?? data.total_frames;
      if ((seconds && ![row.s,row.e].every(Number.isFinite)) ||
          ![start,end].every(Number.isSafeInteger) || start < 0 || end <= start)
        throw Error('第 ' + (i+1) + ' 个镜头的起止范围无效');
      if (start > 0) cuts.add(start);
      if (seconds && Array.isArray(row.cuts)) row.cuts.filter(Number.isFinite).forEach(t => cuts.add(toFrame(t)));
      return {...row, shot_id:String(row.shot_id || row.id || 'S'+String(i+1).padStart(2,'0')),
        start_frame:start, end_frame_exclusive:end};
    }).sort((a,b) => a.start_frame - b.start_frame);
    const cutFrames = [...cuts].filter(f => Number.isSafeInteger(f) && f >= 0).sort((a,b)=>a-b);
    if (sessionFile) {
      const issues = data.issues.map(i=>parseIssue(i,data.total_frames));
      if (new Set(issues.map(x=>x.id)).size !== issues.length) throw Error('会话含重复编号');
      s.issues = issues;
      s.nextId = issues.reduce((n,i)=>Math.max(n,Number(i.id.slice(4))+1),
        Number.isSafeInteger(data.next_id) ? Math.max(1,data.next_id) : 1);
      s.checks = {...data.vibe_checks}; s.notes = {...data.vibe_notes};
      s.mode = data.mode === 'vibe' ? 'vibe' : 'standard';
      s.audioAnchor = Number.isFinite(data.audio_anchor?.timeSec) ? {timeSec:data.audio_anchor.timeSec} : null;
      s.native = !!data.native; s.selected = null;
      NS.Annot.reset(); images.clear();
    } else if (seconds) s.mode = 'vibe';
    s.projectId = String(data.project_id ?? '');
    s.renderRevision = String(data.render_revision || s.renderRevision);
    s.shots = shots; s.cutFrames = cutFrames;
    setFps(fps.num, fps.den, data.total_frames ?? null);
    return {format, shotCount:shots.length, cutCount:cutFrames.length};
  }
  function reset() {
    const mode = s.mode;
    Object.assign(s, defaults(), {mode});
    images.clear();
  }
  NS.Store = {s, clone, shot, emit, tell, session, persist, restore, images, byTime, reset,
    setFps, loadTimelineJson, subscribe:fn => listeners.add(fn)};
})(window.FrameDeskNS = window.FrameDeskNS || {});
