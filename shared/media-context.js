'use strict';
(() => {
  if (window.GoodBotMedia) return;
  const clean = (value, max = 240) => typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
  const time = value => Number.isFinite(Number(value)) && Number(value) >= 0 ? Math.round(Number(value) * 1000) / 1000 : null;
  const clone = value => JSON.parse(JSON.stringify(value));
  const ignored = '#momo-reader-root,form,input,textarea,select,button,[contenteditable],[role="textbox"],[hidden],[inert],[aria-hidden="true"]';
  function hash(value) {
    let result = 2166136261;
    for (let i = 0; i < value.length; i++) result = Math.imul(result ^ value.charCodeAt(i), 16777619);
    return (result >>> 0).toString(36);
  }

  function createMediaContext(options = {}) {
    const doc = options.document || document, win = options.window || window;
    const interval = Math.max(3000, Math.min(10000, Number(options.intervalMs) || 4000));
    const edge = Math.max(320, Math.min(1024, Number(options.maxEdge) || 720));
    const maxImageChars = 500000, memories = new Map(), elementIds = new WeakMap(), streamIds = new WeakMap(), imageRequests = new Set();
    let nextElementId = 0, nextStreamId = 0, frameSequence = 0, explicit = null, recent = null, recentAt = 0;
    let watch = null, disposed = false;
    const played = new Map(), discussed = new Map(), clicked = new Map(), scans = new Set();
    const listeners = new Set();
    if (typeof options.onSample === 'function') listeners.add(options.onSample);

    function mediaElement(value) {
      if (!value || value.ownerDocument !== doc || !value.isConnected || value.closest?.(ignored)) return null;
      if (value.tagName === 'IMG' || value.tagName === 'VIDEO') return value;
      const closest = value.closest?.('video,picture');
      if (closest?.tagName === 'VIDEO') return closest;
      return closest?.querySelector?.('img') || null;
    }
    function visibleArea(element) {
      const rect = element.getBoundingClientRect();
      if (rect.width < 64 || rect.height < 48) return 0;
      const style = win.getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return 0;
      const width = win.innerWidth || doc.documentElement.clientWidth;
      const height = win.innerHeight || doc.documentElement.clientHeight;
      return Math.max(0, Math.min(rect.right, width) - Math.max(rect.left, 0)) *
        Math.max(0, Math.min(rect.bottom, height) - Math.max(rect.top, 0));
    }
    function advertisement(element) {
      // Avoid common explicit ad containers; this is a selection heuristic, not an ad detector.
      return Boolean(element.closest?.('[data-ad],[data-ad-slot],[aria-label="Advertisement" i],[aria-label="广告"],.advertisement,.video-ad,.ad-container'));
    }
    function choose() {
      if (mediaElement(explicit)) return explicit;
      if (mediaElement(recent) && Date.now() - recentAt < 20000 && visibleArea(recent)) return recent;
      let best = null, score = 0;
      for (const element of Array.from(doc.querySelectorAll('video,img')).slice(0, 1000)) {
        if (!mediaElement(element) || advertisement(element)) continue;
        const area = visibleArea(element);
        if (area < 12000) continue;
        if (element.tagName === 'IMG' && (element.naturalWidth < 120 || element.naturalHeight < 60)) continue;
        const value = area * (element.tagName === 'VIDEO' && !element.paused && !element.ended ? 4 : 1);
        if (value > score) { best = element; score = value; }
      }
      return best;
    }
    function identify(element) {
      let source = '';
      if (element.tagName === 'VIDEO' && element.srcObject && ['object','function'].includes(typeof element.srcObject)) {
        if (!streamIds.has(element.srcObject)) streamIds.set(element.srcObject, ++nextStreamId);
        source = 'stream:' + streamIds.get(element.srcObject);
      } else {
        source = element.currentSrc || element.getAttribute?.('src') || '';
        if (source) {
          try { const url = new URL(source, doc.baseURI); source = url.origin + url.pathname + url.search; } catch { source = ''; }
        }
      }
      if (!source) {
        if (!elementIds.has(element)) elementIds.set(element, ++nextElementId);
        source = 'element:' + elementIds.get(element);
      }
      // Never return signed media URLs, cookies, DOM HTML, or image/audio bytes as identifiers.
      return (element.tagName === 'VIDEO' ? 'video:' : 'image:') + hash(source);
    }
    function titleFor(element) {
      const caption=element.closest?.('figure')?.querySelector?.('figcaption')?.textContent;
      const heading=element.closest?.('article,section')?.querySelector?.('h1,h2,h3')?.textContent;
      const label = element.tagName==='VIDEO'?
        element.getAttribute?.('title')||heading||caption||element.getAttribute?.('aria-label')||doc.title:
        element.getAttribute?.('aria-label')||element.getAttribute?.('title')||element.getAttribute?.('alt')||caption||heading||doc.title;
      return clean(label, 240);
    }
    function candidate(element) {
      const id=identify(element),rect=element.getBoundingClientRect(),area=visibleArea(element),video=element.tagName==='VIDEO';
      return {sourceId:id,kind:video?'video':'image',title:titleFor(element),visible:area>0,area:Math.round(area),
        position:area>0?'current':rect.bottom<=0?'above':'below',available:true,
        currentTime:video?time(element.currentTime):null,duration:video?time(element.duration):null,
        playing:video&&!element.paused&&!element.ended,ended:video&&Boolean(element.ended),
        lastPlayedAt:played.get(id)?.lastPlayedAt||0,lastDiscussedAt:discussed.get(id)?.lastDiscussedAt||0,clickedAt:clicked.get(id)||0};
    }
    function candidates() {
      if(disposed)return [];
      const all=new Map(),pageOrders={image:0,video:0};
      for(const element of Array.from(doc.querySelectorAll('video,img')).slice(0,1000)) {
        if(!mediaElement(element)||advertisement(element))continue;
        const item=candidate(element);
        item.pageOrder=++pageOrders[item.kind];
        if(item.kind==='image'&&(element.naturalWidth<120||element.naturalHeight<60))continue;
        const rect=element.getBoundingClientRect();
        if(item.area<12000&&!(item.kind==='video'&&rect.width>=64&&rect.height>=48)&&!item.lastPlayedAt&&!item.lastDiscussedAt&&!item.clickedAt)continue;
        all.set(item.sourceId,item);
      }
      for(const [id,entry] of played)if(!all.has(id))all.set(id,{...entry,available:false,visible:false,playing:false,area:0});
      for(const [id,entry] of discussed)if(!all.has(id))all.set(id,{...entry,available:false,visible:false,playing:false,area:0});
      return [...all.values()].sort((a,b)=>Number(b.playing)-Number(a.playing)||b.lastDiscussedAt-a.lastDiscussedAt||b.lastPlayedAt-a.lastPlayedAt||b.clickedAt-a.clickedAt||b.area-a.area).slice(0,12)
        .map((item,index)=>({...item,order:index+1}));
    }
    function findSource(sourceId) {
      for(const element of Array.from(doc.querySelectorAll('video,img')).slice(0,1000))if(mediaElement(element)&&!advertisement(element)&&identify(element)===sourceId)return element;
      return null;
    }
    function rememberSource(sourceId){
      const element=findSource(sourceId);if(!element)return;
      const item=candidate(element);item.lastDiscussedAt=Date.now();discussed.delete(sourceId);discussed.set(sourceId,item);
      if(discussed.size>8)discussed.delete(discussed.keys().next().value);
    }
    const playback = event => {
      const element=mediaElement(event.target);
      if(!element||element.tagName!=='VIDEO'||advertisement(element))return;
      const item=candidate(element);item.lastPlayedAt=Date.now();
      played.delete(item.sourceId);played.set(item.sourceId,item);
      if(played.size>8)played.delete(played.keys().next().value);
    };
    for(const name of ['play','ended','pause'])doc.addEventListener(name,playback,true);
    async function scanVideo(sourceId,{signal}={}) {
      const original=findSource(sourceId);
      if(!original||original.tagName!=='VIDEO')throw new Error('这个视频已不在页面里，请回到它所在的位置再问我。');
      if(original.mediaKeys)throw new Error('这个播放器保护了视频画面，我无法读取整段内容。');
      let duration=time(original.duration);
      const src=original.currentSrc||original.getAttribute('src'),title=titleFor(original);
      if(!src||original.srcObject)throw new Error('这个视频暂时不能独立读取整段内容，可以播放后让我陪你看。');
      const controller=new AbortController();scans.add(controller);
      const abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});
      if(signal?.aborted)abort();
      const deadline=win.setTimeout(abort,45000),video=doc.createElement('video');
      video.muted=true;video.playsInline=true;video.preload='auto';
      // A separate decoder preserves the user's original playback position and sound.
      video.crossOrigin=original.crossOrigin||'anonymous';
      const waitFor=(event,ready,timeout=5000)=>new Promise((resolve,reject)=>{
        if(controller.signal.aborted)return reject(new DOMException('Aborted','AbortError'));
        if(ready())return resolve();let timer;
        const done=error=>{win.clearTimeout(timer);video.removeEventListener(event,ok);video.removeEventListener('error',fail);controller.signal.removeEventListener('abort',cancel);error?reject(error):resolve();};
        const ok=()=>done(),fail=()=>done(new Error('视频片段无法解码，可能受跨域或播放器限制。')),cancel=()=>done(new DOMException('Aborted','AbortError'));
        video.addEventListener(event,ok,{once:true});video.addEventListener('error',fail,{once:true});controller.signal.addEventListener('abort',cancel,{once:true});timer=win.setTimeout(fail,timeout);
      });
      const samples=[],captions=[];let failure='';
      try {
        video.src=src;video.load();await waitFor('loadeddata',()=>video.readyState>=2);
        duration=time(video.duration)||duration;
        if(!duration)throw new Error('这个视频没有可确定的完整时长，可能是直播，暂时只能讨论已播放的片段。');
        const count=Math.max(8,Math.min(48,Math.ceil(duration/8))),last=Math.max(0,duration-.08);
        for(let i=0;i<count;i++) {
          if(controller.signal.aborted)throw new DOMException('Aborted','AbortError');
          if(identify(original)!==sourceId)throw new Error('播放的视频已经换了，这次只读取到切换前的片段。');
          const position=Math.round(last*i/(count-1)*1000)/1000;
          if(Math.abs(video.currentTime-position)>.02){video.currentTime=position;await waitFor('seeked',()=>!video.seeking&&Math.abs(video.currentTime-position)<.1);}
          const result=capture(video,position);
          if(!result.frame)throw new Error(result.reason==='cross-origin-pixels-blocked'?'这个视频不允许读取画面，我不能据此总结整段。':'这个片段没有读到有效画面。');
          samples.push({kind:'video',sourceId,title,currentTime:position,duration,frame:result.frame,captions:[],availability:{pixels:'available',audio:'not-captured',transcript:'none'}});
        }
      } catch(error) {if(signal?.aborted||disposed)throw error;failure=error.name==='AbortError'?'整段解析达到时间上限，只读取了部分片段。':error.message;}
      finally {win.clearTimeout(deadline);signal?.removeEventListener('abort',abort);scans.delete(controller);video.pause();video.removeAttribute('src');video.load();}
      if(signal?.aborted||disposed)throw new DOMException('Aborted','AbortError');
      try {for(const track of Array.from(original.textTracks||[]).filter(t=>['subtitles','captions'].includes(t.kind)).slice(0,2))for(const cue of Array.from(track.cues||[]).slice(0,1600)){
        const start=time(cue.startTime),end=time(cue.endTime),text=clean(String(cue.text||'').replace(/<[^>]*>/g,''),600);
        if(start!==null&&end!==null&&text&&end<=duration+.5)captions.push({start,end,text});
      }}catch{}
      if(!samples.length&&!captions.length)throw new Error(failure||'这个视频没有可读取的画面和字幕。');
      return {kind:'video',sourceId,title,currentTime:duration,duration,samples,captions,
        availability:{pixels:samples.length?'available':'unavailable',transcript:captions.length?'available':'none',audio:'not-captured',reason:failure},
        coverage:{sampling:'whole-video-keyframes',complete:false,frameTimes:samples.map(s=>s.currentTime),partial:Boolean(failure),error:failure},
        scope:'whole',userRequestedWholeVideo:true};
    }
    function memoryFor(element) {
      const sourceId = identify(element);
      if (!memories.has(sourceId)) {
        if (memories.size >= 6) memories.delete(memories.keys().next().value);
        memories.set(sourceId, {sourceId, kind:element.tagName === 'VIDEO' ? 'video' : 'image', title:titleFor(element),
          captions:[], captionKeys:new Set(), frameTimes:[], ranges:[], gaps:[], currentTime:null, duration:null,
          truncated:false, captionChars:0, lastSampleTime:null, lastSampleWall:0});
      }
      return memories.get(sourceId);
    }
    function activeCaptions(video) {
      const result = [], seen = new Set(); let blocked = false;
      try {
        const tracks = Array.from(video.textTracks || []).filter(track => ['subtitles','captions'].includes(track.kind));
        const candidates = tracks.some(track => track.mode === 'showing') ? tracks.filter(track => track.mode === 'showing') : tracks;
        for (const track of candidates.slice(0, 4)) {
          for (const cue of Array.from(track.activeCues || []).slice(0, 8)) {
            const text = clean(String(cue.text || '').replace(/<[^>]*>/g, ''), 1000);
            const start = time(cue.startTime), end = time(cue.endTime), position = time(video.currentTime);
            if (!text || start === null || end === null || position === null || start > position + .3 || end < position - .3) continue;
            const key = start + ':' + end + ':' + text;
            if (!seen.has(key)) { result.push({start,end,text}); seen.add(key); }
          }
        }
      } catch { blocked = true; }
      return {captions:result, state:blocked ? 'unavailable' : result.length ? 'available' : 'none'};
    }
    function rememberCaptions(memory, captions) {
      for (const cue of captions) {
        const key = cue.start + ':' + cue.end + ':' + cue.text;
        if (memory.captionKeys.has(key)) continue;
        memory.captions.push({...cue}); memory.captionKeys.add(key); memory.captionChars += cue.text.length;
      }
      memory.captions.sort((a,b) => a.start - b.start);
      while (memory.captions.length > 360 || memory.captionChars > 28000) {
        const cue = memory.captions.shift(); memory.captionChars -= cue.text.length;
        memory.captionKeys.delete(cue.start + ':' + cue.end + ':' + cue.text); memory.truncated = true;
      }
    }
    function capture(element, position) {
      if (doc.visibilityState === 'hidden') return {frame:null,reason:'page-hidden'};
      if (element.tagName === 'VIDEO' && element.mediaKeys) return {frame:null,reason:'protected-media'};
      const width = element.tagName === 'VIDEO' ? element.videoWidth : element.naturalWidth;
      const height = element.tagName === 'VIDEO' ? element.videoHeight : element.naturalHeight;
      if (!width || !height || (element.tagName === 'VIDEO' && element.readyState < 2)) return {frame:null,reason:'media-not-ready'};
      const canvas = doc.createElement('canvas'), scale = Math.min(1, edge / Math.max(width,height));
      canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
      try {
        const context = canvas.getContext('2d', {alpha:false});
        if (!context) return {frame:null,reason:'canvas-unavailable'};
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(element, 0, 0, canvas.width, canvas.height);
        let url = canvas.toDataURL('image/jpeg', .75);
        if (url.length > maxImageChars) url = canvas.toDataURL('image/jpeg', .5);
        if (!url.startsWith('data:image/jpeg;base64,') || url.length > maxImageChars) return {frame:null,reason:'image-too-large'};
        return {frame:{image:url.slice(url.indexOf(',') + 1),mime:'image/jpeg',id:'frame-' + ++frameSequence,
          time:position,width:canvas.width,height:canvas.height},reason:''};
      } catch (error) {
        return {frame:null,reason:error?.name === 'SecurityError' ? 'cross-origin-pixels-blocked' : 'pixels-unavailable'};
      } finally { canvas.width = canvas.height = 1; }
    }
    function coverage(memory) {
      return {sampling:'keyframes',complete:false,frameTimes:[...memory.frameTimes],ranges:memory.ranges.map(range => ({...range})),
        gaps:memory.gaps.map(gap => ({...gap})),truncated:memory.truncated};
    }
    function recordFrame(memory, position) {
      if (position === null) return;
      if (!memory.frameTimes.some(value => Math.abs(value - position) < .1)) memory.frameTimes.push(position);
      if (memory.frameTimes.length > 600) { memory.frameTimes.shift(); memory.truncated = true; }
      const now = Date.now(), last = memory.ranges[memory.ranges.length - 1];
      const closePlayback = memory.lastSampleTime !== null && position >= memory.lastSampleTime &&
        position - memory.lastSampleTime <= interval / 1000 * 2.5 && now - memory.lastSampleWall <= interval * 2.5;
      if (last && closePlayback) last.end = position;
      else memory.ranges.push({start:position,end:position});
      if (memory.ranges.length > 120) { memory.ranges.shift(); memory.truncated = true; }
      memory.lastSampleTime = position; memory.lastSampleWall = now;
    }
    function snapshot(settings = {}) {
      if (disposed) return {kind:'text',sourceId:'',title:'',frame:null,captions:[],availability:{pixels:'none',transcript:'none',reason:'disposed'}};
      const element = mediaElement(settings.target) || choose();
      if (!element) return {kind:'text',sourceId:'',title:'',frame:null,captions:[],availability:{pixels:'none',transcript:'none',reason:'no-readable-media'}};
      const video = element.tagName === 'VIDEO', memory = memoryFor(element);
      const position = video ? time(element.currentTime) : null, duration = video ? time(element.duration) : null;
      const cues = video ? activeCaptions(element) : {captions:[],state:'none'};
      memory.currentTime = position; memory.duration = duration;
      rememberCaptions(memory, cues.captions);
      const captured = settings.captureFrame === false ? {frame:null,reason:'not-requested'} : capture(element, position);
      if (captured.frame) recordFrame(memory, position);
      return {kind:video ? 'video' : 'image',sourceId:memory.sourceId,title:titleFor(element),currentTime:position,duration,
        paused:video ? Boolean(element.paused) : null,ended:video ? Boolean(element.ended) : null,
        frame:captured.frame,captions:cues.captions,
        availability:{pixels:captured.frame ? 'available' : captured.reason === 'not-requested' ? 'not-requested' : 'unavailable',
          transcript:cues.state,audio:'not-captured',reason:captured.reason},coverage:coverage(memory)};
    }
    async function snapshotAsync(settings = {}) {
      if (disposed) return snapshot(settings);
      const element = mediaElement(settings.target) || choose();
      const result = snapshot({...settings,target:element});
      // A displayed cross-origin IMG may have been fetched without CORS even
      // when its server allows anonymous CORS. Retry only that exact image URL.
      // Never modify the page's element, request a video, or bypass CORS.
      if (disposed || result.kind !== 'image' || result.availability.reason !== 'cross-origin-pixels-blocked') return result;
      const source = element.currentSrc || element.getAttribute?.('src') || '';
      let url;
      try {
        url = new URL(source, doc.baseURI);
        const pageOrigin = new URL(doc.location?.href || win.location?.href || doc.baseURI).origin;
        const allowed = url.protocol === 'https:' ||
          (url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)) ||
          (url.protocol === 'blob:' && url.origin === pageOrigin);
        if (!allowed || url.username || url.password) return {...result,availability:{...result.availability,reason:'image-url-unavailable'}};
      } catch { return {...result,availability:{...result.availability,reason:'image-url-unavailable'}}; }
      if (!win.Image || imageRequests.size >= 4) return {...result,availability:{...result.availability,reason:'image-loader-unavailable'}};
      return new Promise(resolve => {
        let image;
        try { image = new win.Image(); }
        catch { resolve({...result,availability:{...result.availability,reason:'image-loader-unavailable'}}); return; }
        let timer = 0, done = false;
        const request = {cancel:() => finish(null, 'disposed')};
        function finish(frame, reason) {
          if (done) return;
          done = true; win.clearTimeout(timer); imageRequests.delete(request);
          image.onload = image.onerror = null;
          image.removeAttribute?.('src');
          resolve({...result,frame:frame || null,availability:{...result.availability,pixels:frame ? 'available' : 'unavailable',reason:frame ? '' : reason}});
        }
        imageRequests.add(request);
        image.crossOrigin = 'anonymous'; // Cross-origin credentials are omitted; ACAO remains mandatory.
        image.referrerPolicy = 'no-referrer';
        image.onload = () => {
          if (disposed) { finish(null, 'disposed'); return; }
          if (!element.isConnected || (element.currentSrc || element.getAttribute?.('src') || '') !== source) { finish(null, 'media-changed'); return; }
          const captured = capture(image, null);
          finish(captured.frame, captured.reason);
        };
        image.onerror = () => finish(null, 'cross-origin-image-unavailable');
        timer = win.setTimeout(() => finish(null, 'image-load-timeout'), 3000);
        try { image.src = url.href; } catch { finish(null, 'image-load-unavailable'); }
      });
    }
    function notify(sample) {
      for (const fn of listeners) { try { fn(clone(sample)); } catch {} }
    }
    function addWatchListener(target, name, callback) {
      target?.addEventListener?.(name, callback);
      watch.cleanups.push(() => target?.removeEventListener?.(name, callback));
    }
    function stopWatching() {
      if (!watch) return;
      const previous = watch; watch = null;
      win.clearInterval(previous.timer);
      for (const remove of previous.cleanups) remove();
      if (previous.onSample) listeners.delete(previous.onSample);
    }
    function startWatching(settings = {}) {
      stopWatching();
      if (disposed) return {ok:false,reason:'disposed'};
      const element = mediaElement(settings.target) || choose();
      if (!element || element.tagName !== 'VIDEO') return {ok:false,reason:'no-video'};
      if (advertisement(element)) return {ok:false,reason:'advertisement'};
      const sourceId = identify(element);
      watch = {element,sourceId,timer:0,cleanups:[],onSample:typeof settings.onSample === 'function' ? settings.onSample : null,
        seekFrom:null,lastTime:time(element.currentTime),lastFrameWall:0,trackSet:new Set()};
      if (watch.onSample) listeners.add(watch.onSample);
      const current = watch;
      function valid() {
        if (watch !== current) return false;
        if (!element.isConnected || identify(element) !== sourceId) {
          notify({kind:'video',sourceId,title:titleFor(element),frame:null,captions:[],watching:false,
            availability:{pixels:'unavailable',transcript:'none',audio:'not-captured',reason:'media-changed'}});
          stopWatching(); return false;
        }
        return true;
      }
      function sample(frame) {
        if (!valid() || doc.visibilityState === 'hidden' || element.paused || element.ended || element.seeking) return;
        const canFrame = frame && Date.now() - current.lastFrameWall >= interval - 50;
        if (canFrame) current.lastFrameWall = Date.now();
        const result = snapshot({target:element,captureFrame:canFrame});
        current.lastTime = time(element.currentTime);
        if (canFrame || result.captions.length) notify({...result,watching:true});
      }
      function tracksChanged() {
        if (!valid()) return;
        for (const track of Array.from(element.textTracks || []).slice(0, 12)) {
          if (current.trackSet.has(track)) continue;
          current.trackSet.add(track); addWatchListener(track, 'cuechange', () => sample(false));
        }
      }
      tracksChanged();
      addWatchListener(element.textTracks, 'addtrack', tracksChanged);
      addWatchListener(element, 'play', () => sample(true));
      addWatchListener(element, 'timeupdate', () => { if (valid() && !element.seeking) current.lastTime = time(element.currentTime); });
      addWatchListener(element, 'seeking', () => { if (valid() && current.seekFrom === null) current.seekFrom = current.lastTime; });
      addWatchListener(element, 'seeked', () => {
        if (!valid()) return;
        const memory = memoryFor(element), to = time(element.currentTime);
        if (current.seekFrom !== null && to !== null && Math.abs(to - current.seekFrom) > 1) {
          memory.gaps.push({from:current.seekFrom,to,reason:'seek'});
          if (memory.gaps.length > 32) { memory.gaps.shift(); memory.truncated = true; }
          memory.lastSampleTime = null;
        }
        current.seekFrom = null; current.lastTime = to; sample(true);
      });
      addWatchListener(doc, 'visibilitychange', () => { if (doc.visibilityState !== 'hidden') sample(true); });
      current.timer = win.setInterval(() => { tracksChanged(); sample(true); }, interval);
      sample(true);
      return {ok:true,sourceId,title:titleFor(element),intervalMs:interval};
    }
    function getMemory(sourceId) {
      const memory = memories.get(sourceId || watch?.sourceId || (choose() && identify(choose())));
      if (!memory) return null;
      return {kind:memory.kind,sourceId:memory.sourceId,title:memory.title,currentTime:memory.currentTime,duration:memory.duration,
        captions:memory.captions.map(cue => ({...cue})),coverage:coverage(memory),watching:watch?.sourceId === memory.sourceId,
        audio:'not-captured'};
    }
    const pointer = event => {
      const target = mediaElement(event.target);
      if (target) { recent = target; recentAt = Date.now();clicked.set(identify(target),recentAt);if(clicked.size>24)clicked.delete(clicked.keys().next().value); }
    };
    doc.addEventListener('pointerdown', pointer, {capture:true,passive:true});
    return Object.freeze({snapshot,snapshotAsync,startWatching,stopWatching,getMemory,candidates,findSource,scanVideo,rememberSource,
      selectedElement() { return disposed ? null : choose(); },
      select(element) { explicit = element === null ? null : mediaElement(element); return Boolean(explicit); },
      selected() { const element = disposed ? null : choose(); return element ? {kind:element.tagName === 'VIDEO' ? 'video' : 'image',sourceId:identify(element),title:titleFor(element)} : null; },
      onSample(callback) { if (typeof callback !== 'function') return () => {}; listeners.add(callback); return () => listeners.delete(callback); },
      dispose() { stopWatching(); disposed = true;for(const controller of scans)controller.abort();for(const name of ['play','ended','pause'])doc.removeEventListener(name,playback,true); for (const request of [...imageRequests]) request.cancel(); doc.removeEventListener('pointerdown', pointer, true); listeners.clear(); memories.clear();played.clear();discussed.clear();clicked.clear(); explicit = recent = null; }
    });
  }
  window.GoodBotMedia = Object.freeze({createMediaContext});
})();
