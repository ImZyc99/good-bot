// ==UserScript==
// @name         good bot
// @namespace    https://imzyc99.github.io/good-bot/
// @version      0.15.8
// @description  轻点菜单，按住说话，在授权的网站上陪你阅读。
// @match        https://*/*
// @noframes
// @run-at       document-idle
// @inject-into  content
// @grant        GM.getValue
// @grant        GM.setValue
// ==/UserScript==
(async()=>{
// Runs in the userscript manager's isolated content world, never in the host page.
async function configureGoodBotSafari({siteURL,voiceOrigin}) {
  if (window.top !== window.self || typeof GM === 'undefined' || !GM.getValue || !GM.setValue) return false;
  const site=new URL(siteURL),key='good-bot-safari-profile-v1';
  const defaults={name:'good bot',color:'#000000',volume:.8,haptics:true};
  const normalize=value=>{
    const p={...defaults};
    if(!value||typeof value!=='object')return p;
    if(typeof value.name==='string')p.name=Array.from(value.name.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g,'').trim()).slice(0,24).join('')||p.name;
    if(/^#[a-f0-9]{6}$/i.test(value.color||''))p.color=value.color.toLowerCase();
    if(typeof value.volume==='number'&&Number.isFinite(value.volume)&&value.volume>=0&&value.volume<=1)p.volume=value.volume;
    if(typeof value.haptics==='boolean')p.haptics=value.haptics;
    return p;
  };
  const validAccess=value=>value?.origin===voiceOrigin&&value.expiresAt>Date.now()&&/^[A-Za-z0-9._~-]{24,256}$/.test(value.token||'');
  const setupPath=new URL('./safari/',site).pathname;
  if(location.origin===site.origin&&[site.pathname,setupPath,setupPath+'index.html'].includes(location.pathname)){
    // Only the trusted settings origin can update extension credentials/settings.
    // Other websites never receive or write these values through DOM messages.
    let writing=false,last='';
    async function syncHome(){
      if(writing)return;writing=true;
      try{
        const access=JSON.parse(localStorage.getItem('good-bot-trial-access')||'null');
        const preferences=normalize(JSON.parse(localStorage.getItem('good-bot-preferences')||'null'));
        const record={origin:voiceOrigin,preferences,...(validAccess(access)?{access}:{})};
        const serialized=JSON.stringify(record);
        if(serialized!==last){await GM.setValue(key,record);last=serialized;}
        document.documentElement.dataset.goodBotSafari=validAccess(access)?'connected':'needs-access';
        document.documentElement.dataset.goodBotSafariVersion='0.15.8';
      }catch{document.documentElement.dataset.goodBotSafari='error';}
      finally{writing=false;}
    }
    await syncHome();
    setInterval(()=>{if(!document.hidden)void syncHome();},1000);
    window.addEventListener('storage',syncHome);
    window.addEventListener('pagehide',syncHome);
    document.addEventListener('visibilitychange',syncHome);
    return false;
  }
  if(location.origin===voiceOrigin)return false;
  let record;try{record=await GM.getValue(key,null);}catch{}
  let preferences=normalize(record?.origin===voiceOrigin?record.preferences:null);
  let access=validAccess(record?.access)?record.access:null;
  const subscribers=new Set();
  window.GoodBotState=Object.freeze({
    getPreferences:()=>({...preferences}),
    getStorageStatus:()=>({ok:true,unsavedCount:0,error:''}),
    subscribe:fn=>{subscribers.add(fn);return()=>subscribers.delete(fn);}
  });
  window.GoodBotProduct=Object.freeze({settingsURL:site.href,voicePageURL:new URL('./voice/?v=0.15.8',site).href,getToken:()=>validAccess(access)?access.token:''});
  async function reloadProfile(){
    try{
      const next=await GM.getValue(key,null);if(next?.origin!==voiceOrigin)return;
      preferences=normalize(next.preferences);access=validAccess(next.access)?next.access:null;
      for(const fn of subscribers)fn({type:'preferences',preferences:{...preferences}});
      window.dispatchEvent(new Event('good-bot-access'));
    }catch{}
  }
  window.addEventListener('focus',reloadProfile);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void reloadProfile();});
  return true;
}

if(!await configureGoodBotSafari({"siteURL":"https://imzyc99.github.io/good-bot/","voiceOrigin":"https://wear-connectivity-excited-vocals.trycloudflare.com"}))return;


// BEGIN GOOD BOT MEDIA MODULES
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

'use strict';
(() => {
  if (window.GoodBotMediaAudio) return;
  const seconds = value => Number.isFinite(Number(value)) && Number(value) >= 0 ? Math.round(Number(value) * 1000) / 1000 : 0;
  const CHUNK_MS = 12000, MAX_WAV_BYTES = 740000;
  function createMediaAudio(options = {}) {
    const win = options.window || window, doc = options.document || document;
    const Recorder = win.MediaRecorder, Offline = win.OfflineAudioContext || win.webkitOfflineAudioContext;
    let active = null, sequence = 0, disposed = false;
    function status(available, reason, detail = {}) {
      try { options.onStatus?.({available,reason,...detail}); } catch {}
    }
    function sourceOf(video) { return video.currentSrc || video.getAttribute?.('src') || ''; }
    function valid(state) {
      return active === state && !disposed && state.video.isConnected &&
        sourceOf(state.video) === state.source && state.video.srcObject === state.sourceObject;
    }
    function listen(state, target, name, callback) {
      target?.addEventListener?.(name, callback);
      state.cleanups.push(() => target?.removeEventListener?.(name, callback));
    }
    function releaseTracks(state) {
      win.clearTimeout(state.trackTimer); state.trackTimer = 0;
      const stream = state.stream; state.stream = null;
      state.audioStream = null;
      for (const remove of state.captureCleanups) remove();
      state.captureCleanups.length = 0;
      for (const track of stream?.getTracks() || []) { try { track.stop(); } catch {} }
    }
    function endSegment(state, discard = false, endAt) {
      const segment = state.segment;
      if (!segment) return;
      state.segment = null; win.clearTimeout(segment.timer);
      segment.end = endAt === undefined ? seconds(state.video.currentTime) : seconds(endAt);
      segment.discard ||= discard;
      try { if (segment.recorder.state !== 'inactive') segment.recorder.stop(); }
      catch { segment.discard = true; segment.parts.length = 0; }
    }
    function shutdown(state, reason, report = true) {
      if (active === state) active = null;
      endSegment(state, true); releaseTracks(state);
      for (const remove of state.cleanups) remove();
      state.cleanups.length = 0;
      if (report) status(false, reason, {state:'stopped'});
    }
    function stop() { if (active) shutdown(active, 'stopped'); }
    function suspend(state, reason, endAt) {
      if (active !== state) return;
      const position = endAt === undefined ? seconds(state.video.currentTime) : seconds(endAt);
      state.suspended = {time:position,reason};
      endSegment(state, false, position); releaseTracks(state);
      status(true, reason, {state:'paused',position});
    }
    async function encodeChunk(state, segment) {
      if (!valid(state) || segment.discard || !segment.parts.length || segment.end <= segment.start) return;
      const blob = new win.Blob(segment.parts, {type:segment.recorder.mimeType || segment.mimeType});
      segment.parts.length = 0;
      if (blob.size < 64) return;
      if (blob.size > 2000000) { status(false, 'audio-chunk-too-large'); return; }
      const decoder = new Offline(1, 1, 16000);
      const decoded = await decoder.decodeAudioData(await blob.arrayBuffer());
      if (!valid(state)) return;
      const length = decoded.length, channels = decoded.numberOfChannels;
      if (decoded.sampleRate !== 16000 || channels < 1 || channels > 8 || length < 1600 || 44 + length * 2 > MAX_WAV_BYTES) {
        status(false, 'audio-decode-size'); return;
      }
      const bytes = new ArrayBuffer(44 + length * 2), view = new DataView(bytes);
      const write = (offset, text) => { for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i)); };
      write(0, 'RIFF'); view.setUint32(4, 36 + length * 2, true); write(8, 'WAVE'); write(12, 'fmt ');
      view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
      view.setUint32(24, 16000, true); view.setUint32(28, 32000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
      write(36, 'data'); view.setUint32(40, length * 2, true);
      const inputs = Array.from({length:channels}, (_, i) => decoded.getChannelData(i)); let squares = 0;
      for (let i = 0; i < length; i++) {
        let value = 0; for (const input of inputs) value += input[i];
        value = Math.max(-1, Math.min(1, value / channels)); squares += value * value;
        view.setInt16(44 + i * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true);
      }
      const data = new Uint8Array(bytes); let binary = '';
      for (let i = 0; i < data.length; i += 8192) binary += String.fromCharCode(...data.subarray(i, i + 8192));
      if (!valid(state)) return;
      try { options.onChunk?.({data:win.btoa(binary),format:'wav',start:segment.start,end:segment.end,
        sampleRate:16000,channels:1,rms:Math.round(Math.sqrt(squares / length) * 100000) / 100000}); } catch {}
      status(true, 'audio-chunk-ready', {state:state.segment ? 'capturing' : 'paused',start:segment.start,end:segment.end});
    }
    function queueChunk(state, segment) {
      if (!valid(state) || segment.discard) { segment.parts.length = 0; return; }
      if (state.pending >= 2) { segment.parts.length = 0; status(false, 'audio-processing-behind', {gap:{start:segment.start,end:segment.end}}); return; }
      state.pending++;
      state.decoding = state.decoding.then(() => encodeChunk(state, segment)).catch(() => {
        if (valid(state)) status(false, 'audio-decode-unavailable', {gap:{start:segment.start,end:segment.end}});
      }).finally(() => { state.pending--; segment.parts.length = 0; });
    }
    function recordSegment(state) {
      if (!valid(state) || state.segment || !state.audioStream || state.video.paused || state.video.ended ||
        state.video.seeking || doc.visibilityState === 'hidden') return;
      const formats = ['audio/webm;codecs=opus','audio/webm','audio/mp4'];
      const mimeType = formats.find(format => Recorder.isTypeSupported?.(format)) || '';
      let recorder;
      try { recorder = new Recorder(state.audioStream, {...(mimeType ? {mimeType} : {}),audioBitsPerSecond:64000}); }
      catch { shutdown(state, 'audio-recorder-unavailable'); return; }
      const segment = {recorder,mimeType,parts:[],size:0,start:seconds(state.video.currentTime),end:0,discard:false,timer:0};
      state.segment = segment;
      recorder.ondataavailable = event => {
        if (segment.discard || !event.data?.size) return;
        segment.size += event.data.size;
        if (segment.size > 2000000) { segment.discard = true; segment.parts.length = 0; if (valid(state)) status(false, 'audio-chunk-too-large'); return; }
        segment.parts.push(event.data);
      };
      recorder.onstop = () => { queueChunk(state, segment); recorder.ondataavailable = recorder.onstop = recorder.onerror = null; };
      recorder.onerror = () => { segment.discard = true; if (active === state) shutdown(state, 'audio-capture-failed'); };
      try { recorder.start(); }
      catch { shutdown(state, 'audio-recorder-unavailable'); return; }
      segment.timer = win.setTimeout(() => {
        if (!valid(state)) { if (active === state) shutdown(state, 'media-changed'); return; }
        endSegment(state);
        // Each recorder produces a complete container. Later timeslice WebM blobs
        // alone may lack headers and cannot be passed to decodeAudioData.
        recordSegment(state);
      }, CHUNK_MS);
      status(true, 'audio-capturing', {state:'capturing',position:segment.start});
    }
    function begin(state) {
      if (active !== state || disposed) return;
      if (!valid(state)) { shutdown(state, 'media-changed'); return; }
      const video = state.video;
      if (doc.visibilityState === 'hidden' || video.paused || video.ended || video.seeking) return;
      if (video.mediaKeys) { shutdown(state, 'protected-media'); return; }
      if (state.segment) return;
      if (state.suspended) {
        status(true, 'audio-resuming', {state:'resuming',gap:{start:state.suspended.time,end:seconds(video.currentTime),reason:state.suspended.reason}});
        state.suspended = null;
      }
      if (state.audioStream) { recordSegment(state); return; }
      if (state.stream) return; // Already waiting for captureStream's audio track.
      try { state.stream = (video.captureStream || video.mozCaptureStream).call(video); }
      catch (error) { shutdown(state, error?.name === 'SecurityError' ? 'cross-origin-audio-blocked' : 'audio-capture-unavailable'); return; }
      const captured = state.stream;
      const captureListener = (target, name, callback) => {
        target?.addEventListener?.(name, callback);
        state.captureCleanups.push(() => target?.removeEventListener?.(name, callback));
      };
      // captureStream creates derived tracks. No getUserMedia, system audio,
      // or MediaElementAudioSourceNode is used and the original player is untouched.
      for (const track of state.stream.getVideoTracks()) { try { track.stop(); } catch {} }
      function takeAudio() {
        if (!valid(state) || state.stream !== captured || state.audioStream) return;
        const tracks = state.stream.getAudioTracks().filter(track => track.readyState === 'live');
        if (!tracks.length || tracks.every(track => track.muted)) return;
        win.clearTimeout(state.trackTimer); state.trackTimer = 0;
        state.audioStream = new win.MediaStream(tracks);
        for (const track of tracks) {
          captureListener(track, 'ended', () => { if (active === state && state.stream === captured && state.audioStream) suspend(state, 'audio-track-ended'); });
          captureListener(track, 'mute', () => { if (active === state && state.stream === captured && state.audioStream) suspend(state, 'audio-track-muted'); });
        }
        recordSegment(state);
      }
      captureListener(state.stream, 'addtrack', event => { if (event.track?.kind === 'audio') captureListener(event.track, 'unmute', takeAudio); takeAudio(); });
      for (const track of state.stream.getAudioTracks()) captureListener(track, 'unmute', takeAudio);
      takeAudio();
      if (!state.audioStream) {
        status(false, 'audio-track-pending', {state:'waiting'});
        state.trackTimer = win.setTimeout(() => { if (valid(state) && !state.audioStream) { releaseTracks(state); status(false, 'no-readable-audio-track'); } }, 1500);
      }
    }
    function start(video) {
      stop();
      if (disposed) return {ok:false,reason:'disposed'};
      if (!video || video.tagName !== 'VIDEO' || video.ownerDocument !== doc || !video.isConnected) return {ok:false,reason:'no-video'};
      const unavailable = !video.captureStream && !video.mozCaptureStream ? 'capture-stream-unsupported' :
        !Recorder ? 'media-recorder-unsupported' : !Offline ? 'offline-decoder-unsupported' : video.mediaKeys ? 'protected-media' : '';
      if (unavailable) { status(false, unavailable, {state:'unavailable'}); return {ok:false,reason:unavailable}; }
      const state = {id:++sequence,video,source:sourceOf(video),sourceObject:video.srcObject,stream:null,audioStream:null,segment:null,
        cleanups:[],captureCleanups:[],trackTimer:0,decoding:Promise.resolve(),pending:0,suspended:null,lastTime:seconds(video.currentTime)};
      active = state;
      listen(state, video, 'play', () => begin(state));
      listen(state, video, 'playing', () => begin(state));
      listen(state, video, 'pause', () => suspend(state, 'video-paused'));
      listen(state, video, 'ended', () => suspend(state, 'video-ended'));
      listen(state, video, 'seeking', () => suspend(state, 'video-seeking', state.lastTime));
      listen(state, video, 'seeked', () => begin(state));
      listen(state, video, 'timeupdate', () => {
        if (!valid(state)) { if (active === state) shutdown(state, 'media-changed'); return; }
        if (!video.seeking) state.lastTime = seconds(video.currentTime);
      });
      listen(state, video, 'emptied', () => { if (active === state) shutdown(state, 'media-changed'); });
      listen(state, doc, 'visibilitychange', () => doc.visibilityState === 'hidden' ? suspend(state, 'page-hidden') : begin(state));
      if (video.paused || video.ended || doc.visibilityState === 'hidden') {
        state.suspended = {time:seconds(video.currentTime),reason:doc.visibilityState === 'hidden' ? 'page-hidden' : 'video-paused'};
        status(true, state.suspended.reason, {state:'paused'});
      } else begin(state);
      return active === state ? {ok:true,chunkMs:CHUNK_MS} : {ok:false,reason:'audio-capture-unavailable'};
    }
    return Object.freeze({start,stop,dispose(){stop();disposed=true;}});
  }
  window.GoodBotMediaAudio = Object.freeze({createMediaAudio});
})();

// END GOOD BOT MEDIA MODULES
(() => {
  'use strict';
  // 可选：把下面地址改为自己的 HTTPS 网关完整地址，并把 @connect 改成该地址的精确主机名。
  // 不要写模型 API Key、试用口令、URL 查询参数，禁止 @connect *。
  const EXACT_HTTPS_GATEWAY = '';
  // 火山实时语音 Worker 的 HTTPS 源，例如 https://your-worker.workers.dev 。
  const EXACT_VOICE_ORIGIN = "https://wear-connectivity-excited-vocals.trycloudflare.com";
  if (window.top !== window.self || document.getElementById('momo-reader-root')) return;
  if (location.pathname === '/voice/' && (location.origin === EXACT_VOICE_ORIGIN || location.hostname === '127.0.0.1')) return;

/** Browser speech is optional: recognition availability varies by browser and region. */
function createVoice({ onTranscript = () => {}, onState = () => {}, onSpokenChunk = () => {}, onError = () => {} } = {}) {
  const host = typeof window === 'undefined' ? globalThis : window;
  const Recognition = host.SpeechRecognition || host.webkitSpeechRecognition;
  const synthesis = host.speechSynthesis;
  const supportedInput = Boolean(Recognition);
  const supportedOutput = Boolean(synthesis && host.SpeechSynthesisUtterance);
  let recognition = null;
  let speechToken = 0;
  let inputToken = 0;
  let currentUtterance = null;
  let currentState = 'idle';
  let destroyed = false;

  function setState(value) {
    if (!destroyed && currentState !== value) {
      currentState = value;
      onState(value);
    }
  }

  function cancelSpeech() {
    speechToken += 1;
    currentUtterance = null;
    if (supportedOutput) synthesis.cancel();
    if (currentState === 'speaking') setState('idle');
  }

  function abortInput() {
    inputToken += 1;
    const active = recognition;
    recognition = null;
    if (active) {
      active.onstart = active.onresult = active.onerror = active.onend = null;
      try { active.abort(); } catch { /* It may already have ended. */ }
    }
    if (currentState === 'listening') setState('idle');
  }

  function start() {
    if (destroyed) return false;
    if (!supportedInput) {
      onError('这个浏览器暂不支持语音识别。可以输入文字，或使用手机键盘上的麦克风。');
      return false;
    }
    if (host.isSecureContext === false) {
      onError('语音输入需要安全连接，请通过 HTTPS 网址打开。');
      return false;
    }
    cancelSpeech();
    abortInput();
    const token = ++inputToken;
    let active;
    let receivedResult = false;
    let reportedError = false;
    let stoppedByUser = false;
    try {
      active = new Recognition();
      recognition = active;
      active.lang = 'zh-CN';
      active.continuous = false;
      active.interimResults = false;
      active.maxAlternatives = 1;
      active.onstart = () => {
        if (token === inputToken && !destroyed) setState('listening');
      };
      active.onresult = event => {
        if (token !== inputToken || destroyed) return;
        const text = Array.from(event.results)
          .filter(result => result.isFinal)
          .map(result => result[0]?.transcript || '')
          .join('')
          .trim();
        if (text) {
          receivedResult = true;
          // Never submit automatically: the UI leaves this text for the user to review.
          onTranscript(text);
        }
      };
      active.onerror = event => {
        if (token !== inputToken || destroyed || event.error === 'aborted') return;
        reportedError = true;
        const messages = {
          'not-allowed': '麦克风或语音识别权限未开启。请在浏览器的网站设置里允许使用麦克风，然后再试。',
          'service-not-allowed': '当前浏览器的语音识别服务不可用。可以改用手机键盘上的麦克风。',
          'audio-capture': '没有找到可用的麦克风。请检查设备，或关闭正在使用麦克风的其他应用。',
          'network': '语音识别服务暂时连接不上。部分浏览器需要联网识别，可以重试或改用键盘输入。',
          'no-speech': '刚刚没有听清。再点一下麦克风，靠近一点说话吧。',
          'language-not-supported': '当前浏览器暂不支持中文语音识别，可以使用手机键盘的语音输入。',
          'language-unavailable': '当前设备没有可用的中文语音识别服务，可以先输入文字。'
        };
        onError(messages[event.error] || '语音输入暂时没有成功。请重试，或先输入文字。');
      };
      active.onend = () => {
        if (token !== inputToken || destroyed) return;
        recognition = null;
        setState('idle');
        if (!receivedResult && !reportedError && !stoppedByUser) {
          onError('没有收到可识别的语音。可以再试一次，或用键盘输入。');
        }
      };
      active._stopByUser = () => { stoppedByUser = true; };
      active.start();
      setState('listening');
      return true;
    } catch {
      abortInput();
      onError('麦克风暂时无法启动。请检查浏览器权限后重试。');
      return false;
    }
  }

  function stop() {
    if (recognition) {
      recognition._stopByUser?.();
      // stop(), unlike abort(), lets the engine deliver its last recognized words.
      try { recognition.stop(); } catch { abortInput(); }
    }
  }

  function speak(value) {
    if (destroyed) return false;
    const text = String(value || '').trim();
    if (!text) return false;
    if (!supportedOutput) {
      onError('这个浏览器暂不支持语音朗读，文字内容仍然可以正常阅读。');
      return false;
    }
    abortInput();
    cancelSpeech();
    const token = ++speechToken;
    // Keep utterances short: long single utterances can stall mobile speech engines.
    const chunks = (text.slice(0, 12000).match(/[^。！？!?\n]+[。！？!?\n]*/g) || [text])
      .flatMap(sentence => sentence.match(/[\s\S]{1,130}/g) || [])
      .map(sentence => sentence.trim())
      .filter(Boolean);
    if (!chunks.length) return false;
    let index = 0;
    function next() {
      if (token !== speechToken || destroyed) return;
      if (index >= chunks.length) {
        currentUtterance = null;
        setState('idle');
        return;
      }
      const utterance = new host.SpeechSynthesisUtterance(chunks[index++]);
      currentUtterance = utterance; // Retain a reference for WebKit speech engines.
      utterance.lang = 'zh-CN';
      utterance.rate = 0.94;
      utterance.pitch = 1.08;
      const voices = synthesis.getVoices();
      const voice = voices.find(item => /^zh[-_]CN$/i.test(item.lang))
        || voices.find(item => /^zh[-_]/i.test(item.lang));
      if (voice) utterance.voice = voice;
      utterance.onstart = () => {
        if (token === speechToken && !destroyed) onSpokenChunk(utterance.text);
      };
      utterance.onend = next;
      utterance.onerror = event => {
        if (token !== speechToken || destroyed) return;
        currentUtterance = null;
        speechToken += 1;
        setState('idle');
        if (event.error !== 'canceled' && event.error !== 'interrupted') {
          onError(event.error === 'not-allowed'
            ? '浏览器还没有允许播放声音，请再点一次朗读按钮。'
            : '语音朗读暂时中断了。可以再点一次朗读，或继续看文字。');
        }
      };
      setState('speaking');
      try {
        synthesis.resume();
        synthesis.speak(utterance);
      } catch {
        cancelSpeech();
        onError('当前设备暂时无法朗读，请稍后重试。');
      }
    }
    next();
    return true;
  }

  function cancel() {
    abortInput();
    cancelSpeech();
    setState('idle');
  }

  function destroy() {
    cancel();
    destroyed = true;
  }

  return { supportedInput, supportedOutput, start, stop, speak, cancel, destroy };
}


  // All UI stays in a closed shadow tree. No page content or credential is persisted.
  const root = document.createElement('div');
  root.id = 'momo-reader-root';
  root.style.cssText = 'all:initial!important;position:fixed!important;right:12px!important;bottom:calc(12px + env(safe-area-inset-bottom, 0px))!important;--momo-safe-bottom:env(safe-area-inset-bottom, 0px);--momo-safe-top:env(safe-area-inset-top, 0px);width:var(--pet-size,52px)!important;height:var(--pet-size,52px)!important;z-index:2147483646!important;pointer-events:none!important;display:block!important;color-scheme:light!important;';
  const shadow = root.attachShadow({ mode: 'closed' });
  shadow.innerHTML = `
    <style>
      :host{color-scheme:light;--pet-size:52px}@media (pointer:coarse),(max-width:600px){:host{--pet-size:88px}}*{box-sizing:border-box}button,input,textarea{font:inherit}button{cursor:pointer}button:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid #b8caed;outline-offset:2px}[hidden]{display:none!important}
      .wrap{font:13px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#444444;letter-spacing:normal;text-align:left;direction:ltr;pointer-events:none}
      #launcher{position:relative;display:grid;place-items:center;width:var(--pet-size);height:var(--pet-size);padding:0;border:none;border-radius:50%;appearance:none;background:transparent;pointer-events:auto;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;cursor:grab}
      #launcher:active{cursor:grabbing}#launcher:focus-visible{outline:2px solid #7897cd;outline-offset:-7px}
      .orb-motion{display:block;width:calc(var(--pet-size) - 8px);height:calc(var(--pet-size) - 8px);pointer-events:none}.orb-squish{display:block;width:100%;height:100%;transform-origin:50% 76%;transform:translateY(0) scale(1)}.orb-squish > svg{display:block;width:100%;height:100%}
      #launcher.pressed .orb-squish{transform:translateY(3px) scale(1.22,.72)}
      .orb-facing{transform-box:view-box;transform-origin:50% 50%}
      #launcher[data-facing="left"] .orb-facing{transform:scaleX(-1)}
      .orb-head{transform-box:view-box;transform-origin:50% 54%}
      .orb-head>path{fill:var(--pet-color,#000000)}
      .orb-eye-window{overflow:hidden}
      @media(prefers-reduced-motion:no-preference){
        .orb-head{animation:momo-tilt 16s ease-in-out infinite}
        .orb-gaze{animation:momo-glance 11s cubic-bezier(.35,0,.2,1) infinite}
        .orb-upper-lid{animation:momo-blink 9s ease-in-out infinite}
        #launcher.speaking .orb-motion{animation:momo-speaking .65s ease-in-out infinite alternate}
        #launcher.pressed :is(.orb-head,.orb-gaze){animation-play-state:paused}
        #launcher.motion-paused :is(.orb-motion,.orb-head,.orb-gaze,.orb-upper-lid){animation-play-state:paused}
      }
      @keyframes momo-tilt{
        0%,24%,48%,72%,100%{transform:rotate(0)}
        29%,36%{transform:rotate(-3deg)}
        79%,85%{transform:rotate(4deg)}
      }
      @keyframes momo-glance{
        0%,17%,37%,63%,87%,100%{transform:translate(0,0)}
        20%,32%{transform:translate(2px,3px)}
        67%,82%{transform:translate(-2px,1px)}
      }
      @keyframes momo-blink{
        0%,24%,27.4%,72%,75.4%,100%{
          clip-path:polygon(-5% -9%,12% -5%,30% -2%,50% -1%,70% -2%,88% -5%,105% -9%,105% 112%,-5% 112%) fill-box
        }
        25.2%,25.6%,73.2%,73.6%{
          clip-path:polygon(-5% 101%,12% 105%,30% 108%,50% 109%,70% 108%,88% 105%,105% 101%,105% 112%,-5% 112%) fill-box
        }
      }
      @keyframes momo-speaking{to{transform:translateY(-2px) scale(1.025)}}
      #action-orbit{position:absolute;inset:0;pointer-events:none;--orbit-x:-1;--orbit-y:1}
      #action-orbit[data-side="left"]{--orbit-x:1}#action-orbit[data-down="true"]{--orbit-y:-1}
      .action-bubble{position:absolute;left:calc((var(--pet-size) - 32px)/2);top:calc((var(--pet-size) - 32px)/2);width:32px;height:32px;border-radius:50%;border:1px solid #ffffffa0;background:#ffffff9c;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);box-shadow:0 2px 10px #00000014;color:#444;padding:0;display:grid;place-items:center;pointer-events:auto;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
      .action-bubble svg{width:17px;height:17px;pointer-events:none}.action-bubble[aria-pressed="true"]{background:#292929;color:#fff}
      #mic-bubble{transform:translate(calc(var(--orbit-x) * 12px),calc(var(--orbit-y) * -56px));overflow:hidden}
      #bubble-toggle{transform:translate(calc(var(--orbit-x) * 48px),calc(var(--orbit-y) * -32px))}
      #settings-toggle{transform:translate(calc(var(--orbit-x) * 58px),calc(var(--orbit-y) * 10px))}
      @media (pointer:coarse),(max-width:600px){#mic-bubble{transform:translate(calc(var(--orbit-x) * 16px),calc(var(--orbit-y) * -72px))}#bubble-toggle{transform:translate(calc(var(--orbit-x) * 62px),calc(var(--orbit-y) * -42px))}#settings-toggle{transform:translate(calc(var(--orbit-x) * 76px),calc(var(--orbit-y) * 12px))}}
      #pet-gesture-slot{position:absolute;left:0;top:0;width:var(--pet-size);height:var(--pet-size);pointer-events:none;z-index:2}#pet-gesture-slot iframe{display:block;width:var(--pet-size);height:var(--pet-size);border:0;background:transparent;pointer-events:none;border-radius:50%}#pet-gesture-slot.ready iframe{pointer-events:auto}
      #mic-bubble .mic-slash{display:none}#mic-bubble[aria-pressed="false"] .mic-slash{display:block}
      #speech-bubble{--bubble-tint:rgba(255,255,255,.22);position:fixed;z-index:1;width:96px;min-height:52px;max-width:calc(100vw - 24px);display:grid;place-items:center;box-sizing:border-box;border:1px solid rgba(255,255,255,.48);border-radius:17px;background:var(--bubble-tint);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);padding:8px 10px;pointer-events:none;box-shadow:0 3px 16px #00000014,inset 0 1px 0 #ffffff38}
      .notice{position:absolute;width:1px;height:1px;padding:0;margin:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
      .notice.notice-visible{position:fixed;z-index:3;width:max-content;max-width:220px;height:auto;padding:9px 12px;margin:0;overflow:visible;clip-path:none;white-space:normal;border:1px solid #ffffffa0;border-radius:13px;background:#fffffff0;backdrop-filter:blur(8px);color:#333;font-size:12px;line-height:1.5;box-shadow:0 3px 16px #00000012;pointer-events:none}
      #voice-wave{display:flex;align-items:center;justify-content:center;gap:4px;height:30px;color:#555}
      #voice-wave i{display:block;width:3px;height:5px;border-radius:3px;background:currentColor}
      #speech-bubble[data-state="listening"] #voice-wave i,#speech-bubble[data-state="speaking"] #voice-wave i{height:14px;animation:momo-wave .7s ease-in-out infinite alternate}
      #speech-bubble[data-state="speaking"] #voice-wave i{height:24px}
      #voice-wave i:nth-child(2n){animation-delay:-.35s!important}#voice-wave i:nth-child(3){animation-delay:-.18s!important}
      #speech-bubble[data-state="connecting"] #voice-wave{animation:momo-wait .8s ease-in-out infinite alternate}
      @keyframes momo-wave{to{transform:scaleY(.3)}}@keyframes momo-wait{to{opacity:.35}}
      @media(prefers-reduced-motion:reduce){#voice-wave,#voice-wave i{animation:none!important}}
      .bubble-tail{display:block;position:absolute;pointer-events:none;width:6px;height:10px;top:var(--tail-y,50%);margin-top:-5px;fill:var(--bubble-tint)}
      #speech-bubble[data-place="left"] .bubble-tail{left:calc(100% - 1px)}
      #speech-bubble[data-place="right"] .bubble-tail{right:calc(100% - 1px);transform:scaleX(-1)}
      #speech-bubble[data-place="top"] .bubble-tail{left:var(--tail-x,50%);right:auto;top:calc(100% - 2px);margin-top:0;margin-left:-3px;transform:rotate(90deg)}
      @media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important}#launcher.pressed .orb-squish{transform:scale(1.04,.96)}}
    </style>
    <div class="wrap">
      <button id="launcher" type="button" data-facing="left" aria-label="good bot，轻点展开操作，按住说话，也可以拖动" aria-controls="action-orbit" aria-expanded="false" title="轻点展开操作，按住说话，拖动换边">
        <span class="orb-motion"><span class="orb-squish"><svg viewBox="0 0 132 132" aria-hidden="true" focusable="false">
          <g class="orb-facing">
            <g class="orb-head">
              <path fill="#000" d="M1.09 64.5C0.69 81.54 7.68 98.73 19.59 111C31.3 123.06 47.77 130.37 64.47 130.75C81.46 131.14 98.7 124.38 110.99 112.51C123.08 100.84 130.37 84.24 130.76 67.5C131.15 50.46 124.4 33.27 112.5 21C100.81 8.94 84.16 1.63 67.46 1.25C50.47 0.85 33.42 7.63 21.1 19.49C9 31.16 1.47 47.76 1.09 64.5Z"/>
              <g class="orb-gaze">
                <svg class="orb-eye-window" data-eye="near" x="57" y="27" width="31" height="36" viewBox="57 27 31 36">
                  <g class="orb-upper-lid"><path class="orb-eye" fill="#fff" d="M58.86 35.62C58.34 39.15 61.26 42.39 63.6 45.51C65.87 48.55 67.61 51.48 69.61 54.6C70.73 56.37 71.95 58.19 73.6 59.37C74.99 60.36 76.7 60.9 78.43 60.86C80.28 60.81 82.16 60.08 83.56 58.8C84.83 57.63 85.71 56 86 54.4C86.67 50.6 84 46.95 81.73 43.49C79.67 40.33 77.94 37.32 75.57 34.5C73.2 31.69 70.19 29.06 66.65 29.1C64.83 29.12 62.88 29.84 61.41 31.14C60.05 32.33 59.09 34.01 58.86 35.62Z"/></g>
                </svg>
                <svg class="orb-eye-window" data-eye="far" x="89" y="14" width="27" height="34" viewBox="89 14 27 34">
                  <g class="orb-upper-lid"><path class="orb-eye" fill="#fff" d="M90.14 18.49C89.66 19.96 90.78 21.91 91.91 23.49C93 25 94.11 26.18 95.2 27.47C97.11 29.74 98.94 32.39 100.44 35.06C102.1 38 103.36 40.96 105.86 43.43C106.68 44.25 107.64 45.01 108.68 45.47C109.32 45.75 109.99 45.92 110.63 45.88C112.04 45.78 113.29 44.62 113.93 43.35C115.61 40.01 113.11 35.9 110.88 32.35C109.09 29.52 107.48 27.05 105.57 24.54C103.6 21.94 101.31 19.3 98.4 17.56C96.89 16.65 95.2 15.98 93.49 16.21C92.02 16.42 90.54 17.29 90.14 18.49Z"/></g>
                </svg>
              </g>
            </g>
          </g>
        </svg></span></span>
      </button>
      <div id="pet-gesture-slot"></div>
      <div id="action-orbit" role="group" aria-label="good bot 操作" data-side="right" hidden>
        <button class="action-bubble" id="mic-bubble" type="button" aria-label="关闭麦克风" aria-pressed="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="8.5" y="3" width="7" height="12" rx="3.5"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3m-3 0h6"/><path class="mic-slash" d="M3 3l18 18"/></svg></button>
        <button class="action-bubble" id="bubble-toggle" type="button" aria-label="打开气泡" aria-controls="speech-bubble" aria-pressed="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11.5a8 8 0 0 1-8 8H5l-3 2v-10a9 9 0 0 1 18 0Z"/><path d="M7 10h10M7 14h6"/></svg></button>
        <button class="action-bubble" id="settings-toggle" type="button" aria-label="打开网站设置"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m10 3-.7 2.5-2 .9L5 5.7 2.7 9.5 4.5 11v2L2.7 14.5 5 18.3l2.3-.7 2 .9L10 21h4l.7-2.5 2-.9 2.3.7 2.3-3.8-1.8-1.5v-2l1.8-1.5L19 5.7l-2.3.7-2-.9L14 3Z"/><circle cx="12" cy="12" r="3"/></svg></button>
      </div>
      <aside id="speech-bubble" aria-label="语音状态气泡" data-state="idle" hidden>
        <svg class="bubble-tail" viewBox="0 0 6 10" aria-hidden="true" focusable="false"><path d="M5 5C2.5 4.5 1.4 2.7 1 0H0V10H1C1.4 7.3 2.5 5.5 5 5Z"/></svg>
        <div id="voice-wave" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
      </aside>
      <p id="voice-dock-status" role="status" class="notice"></p>
      <div hidden aria-hidden="true"><span id="source-label"></span><span id="page-title"></span><span id="selection-label"></span><span id="excerpt"></span><span id="page-notice"></span></div>
    </div>`;
  document.documentElement.append(root);
  const $ = id => shadow.getElementById(id);
  let voiceNoticeTimer = 0;
  let voicePeer = null, voiceEnabled = true, remotePetGesture = null, remoteTapId = null;
  function sendProductAccess(){
    if(!voicePeer?.ready||!window.GoodBotProduct)return;
    const token=window.GoodBotProduct.getToken?.();
    if(token)voicePeer.target.postMessage({type:'momo-product-access',nonce:voicePeer.nonce,token},voicePeer.origin);
    const preferences=window.GoodBotState?.getPreferences();
    if(preferences)voicePeer.target.postMessage({type:'momo-product-preferences',nonce:voicePeer.nonce,preferences},voicePeer.origin);
  }
  window.addEventListener('good-bot-access',sendProductAccess);
  if(window.GoodBotProduct)window.GoodBotState?.subscribe(event=>{if(event.type==='preferences')sendProductAccess();});
  const mediaSampler = window.GoodBotMedia?.createMediaContext();
  let watchedElement = null, watchingSource = '', watchingDisabled = false, mediaAudioState = {available:false,reason:'not-captured'};
  function sendMediaSample(sample) {
    if (!voiceEnabled || !voicePeer?.ready || !sample || watchingDisabled) return;
    const media = {...sample,memory:mediaSampler?.getMemory(sample.sourceId),
      availability:{...sample.availability,audio:mediaAudioState.available ? 'available' : 'unavailable',audioReason:mediaAudioState.reason || ''}};
    voicePeer.target.postMessage({type:'momo-media-sample',nonce:voicePeer.nonce,media},voicePeer.origin);
  }
  const mediaAudio = window.GoodBotMediaAudio?.createMediaAudio({
    onChunk(audio) {
      if (!watchedElement) return;
      mediaAudioState = {available:true,reason:''};
      sendMediaSample({...mediaSampler.snapshot({target:watchedElement,captureFrame:false}),audio});
    },
    onStatus(state) { mediaAudioState = state; }
  });
  mediaSampler?.onSample(sample => {
    if (sample.availability?.reason === 'media-changed') { stopMediaWatching(); return; }
    sendMediaSample(sample);
  });
  function stopMediaWatching() {
    mediaSampler?.stopWatching(); mediaAudio?.stop(); watchedElement=null;watchingSource='';
    if (voicePeer?.ready) voicePeer.target.postMessage({type:'momo-media-stop',nonce:voicePeer.nonce},voicePeer.origin);
  }
  let mediaJob = null;
  async function currentMedia({sourceId,capture=true,watch=true}={}) {
    const target=sourceId?mediaSampler?.findSource(sourceId):null;
    if(sourceId&&!target)throw new Error('这个视频或图片已不在页面里，请回到它所在的位置再问我。');
    const media = await mediaSampler?.snapshotAsync({target,captureFrame:capture});
    const candidates=mediaSampler?.candidates()||[];
    if (!media || media.kind === 'text') return {kind:'text',candidates};
    if (watch && media.kind === 'video' && !watchingDisabled && voiceEnabled && media.sourceId !== watchingSource) {
      stopMediaWatching();
      watchedElement=target||mediaSampler.selectedElement();
      const watching=mediaSampler.startWatching({target:watchedElement});
      watchingSource=watching.ok?watching.sourceId:'';
      if (watching.ok && watchedElement) mediaAudio?.start(watchedElement);
    }
    return {...media,candidates,memory:mediaSampler.getMemory(media.sourceId),availability:{...media.availability,
      audio:media.kind==='video' && mediaAudioState.available?'available':'not-captured',audioReason:mediaAudioState.reason||''}};
  }
  function voiceOrigin() {
    if (!EXACT_VOICE_ORIGIN) return '';
    try {
      const url = new URL(EXACT_VOICE_ORIGIN);
      return (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname))) && url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password ? url.origin : '';
    } catch { return ''; }
  }
  function disposeVoicePeer() {
    if (!voicePeer) return;
    const { target, origin, nonce, frame, timer } = voicePeer;
    voicePeer = null;
    clearTimeout(timer);
    try { target?.postMessage({type:'momo-voice-stop',nonce}, origin); } catch {}
    frame?.remove();
    clearVoiceNotice();
    $('pet-gesture-slot').classList.remove('ready');
    launcher.removeAttribute('aria-hidden'); launcher.removeAttribute('tabindex');
  }
  function leaveVoiceDock() {
    // Keep the microphone control mounted across in-page article navigation.
    // The next real click requests fresh context before opening a new session.
    if (voicePeer) {
      voicePeer.target?.postMessage({type:'momo-voice-stop',nonce:voicePeer.nonce}, voicePeer.origin);
    }
    updateVoiceState('idle');
  }
  async function readingContext(page, maxArticle) {
    return {title: page.title, author: page.author, published: page.published,
      selection: page.selection, article: page.selection ? '' : page.text.slice(0, maxArticle),media:await currentMedia({capture:false,watch:false})};
  }
  function clearVoiceNotice() {
    clearTimeout(voiceNoticeTimer);
    $('voice-dock-status').classList.remove('notice-visible');
    $('voice-dock-status').textContent = '';
  }
  function placeVoiceNotice() {
    const notice = $('voice-dock-status');
    if (!notice.classList.contains('notice-visible')) return;
    const viewport = window.visualViewport;
    const vx = viewport?.offsetLeft || 0, vy = viewport?.offsetTop || 0;
    const vw = viewport?.width || innerWidth, vh = viewport?.height || innerHeight;
    const box = launcher.getBoundingClientRect();
    const width = Math.min(220, Math.max(100, vw - 24));
    notice.style.maxWidth = width + 'px';
    notice.style.left = Math.max(vx + 12, Math.min(vx + vw - width - 12, box.left + box.width / 2 - width / 2)) + 'px';
    const gap = menuOpened ? 100 : 48;
    notice.style.top = Math.max(vy + 12, Math.min(vy + vh - 54, box.top - gap < vy + 12 ? box.bottom + 12 : box.top - gap)) + 'px';
  }
  function showVoiceNotice(message) {
    if (typeof message !== 'string' || !message.trim()) return;
    clearTimeout(voiceNoticeTimer);
    $('voice-dock-status').textContent = message.trim().slice(0, 100);
    $('voice-dock-status').classList.add('notice-visible');
    placeVoiceNotice();
    voiceNoticeTimer = setTimeout(clearVoiceNotice, 6500);
  }
  function updateVoiceState(state) {
    if (!['idle','connecting','listening','speaking','error'].includes(state)) return;
    $('speech-bubble').dataset.state = state;
    if (state === 'listening' || state === 'speaking') clearVoiceNotice();
    launcher.classList.toggle('speaking', state === 'speaking');
  }
  function ensureVoiceControls({retry = false} = {}) {
    if (voicePeer) {
      if (voicePeer.frame.isConnected && (!voicePeer.failed || !retry)) return;
      disposeVoicePeer();
    }
    const gateway = voiceOrigin();
    if (!gateway) { $('voice-dock-status').textContent = '语音服务尚未配置。'; return; }
    const voicePage = new URL(window.GoodBotProduct?.voicePageURL || gateway + '/voice/');
    const origin = voicePage.origin;
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
    const frame = document.createElement('iframe');
    frame.title = 'good bot，轻点展开操作，按住说话';
    frame.allow = 'microphone ' + origin + '; autoplay ' + origin;
    frame.referrerPolicy = 'no-referrer';
    for(const [key,value] of Object.entries({compact:'1',satellite:'1',ptt:'1'}))voicePage.searchParams.set(key,value);voicePage.hash=nonce;
    frame.src=voicePage.href;
    const peer = {target: null, frame, origin, nonce, ready:false, failed:false,
      context: {type:'momo-voice-context', nonce}, timer:0};
    voicePeer = peer;
    frame.addEventListener('load', () => {
      if (voicePeer !== peer) return;
      peer.ready = false;
      peer.failed = false;
      $('pet-gesture-slot').classList.remove('ready');
      launcher.removeAttribute('aria-hidden');launcher.removeAttribute('tabindex');
      clearTimeout(peer.timer);
      peer.timer = setTimeout(() => failVoiceControls(peer, 'timeout'), 10000);
      peer.target = frame.contentWindow;
      // Ask again after navigation: the frame's first ready message can be lost,
      // and Safari may reload an existing frame when restoring a page.
      peer.target?.postMessage({type:'momo-voice-ping',nonce}, origin);
    });
    frame.addEventListener('error', () => failVoiceControls(peer, 'load'));
    $('pet-gesture-slot').append(frame);
    peer.target = frame.contentWindow;
    peer.timer = setTimeout(() => {
      failVoiceControls(peer, 'timeout');
    }, 10000);
  }
  function failVoiceControls(peer, reason) {
    if (voicePeer !== peer || peer.ready) return;
    peer.failed = true;
    peer.failureReason = reason;
    clearTimeout(peer.timer);
    updateVoiceState('error');
    showVoiceNotice(reason === 'blocked'
      ? '这个网页限制了语音控件，请在 BOT 主页测试语音。'
      : '语音控件加载失败，点一下 BOT 重新连接。');
  }
  document.addEventListener('securitypolicyviolation', event => {
    if (!voicePeer || !['frame-src','child-src'].includes(event.effectiveDirective)) return;
    try {
      if (new URL(event.blockedURI).origin === voicePeer.origin) failVoiceControls(voicePeer, 'blocked');
    } catch {}
  });
  window.addEventListener('message', async event => {
    const peer = voicePeer, data = event.data;
    if (!peer || !trusted(event) || event.source !== peer.target || event.origin !== peer.origin || data?.nonce !== peer.nonce) return;
    if(data.type==='momo-media-cancel'){
      if(!data.requestId||mediaJob?.requestId===data.requestId){mediaJob?.controller.abort();mediaJob=null;}
      return;
    }
    if(data.type==='momo-media-request'){
      if(!voiceEnabled||typeof data.requestId!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(data.requestId)||!['current','watched','whole','watch'].includes(data.mode)||!/^(image|video):[A-Za-z0-9_-]{1,80}$/.test(data.sourceId||''))return;
      mediaJob?.controller.abort();const job={requestId:data.requestId,controller:new AbortController()};mediaJob=job;
      try{
        let media;
        mediaSampler.rememberSource(data.sourceId);
        if(data.mode==='whole'){
          stopMediaWatching();
          media=await mediaSampler.scanVideo(data.sourceId,{signal:job.controller.signal});
          media.candidates=mediaSampler.candidates();
        }else{
          if(data.mode==='watch')watchingDisabled=false;
          media=await currentMedia({sourceId:data.sourceId,watch:data.mode!=='current'});
          media.scope=data.mode;
        }
        if(mediaJob===job&&!job.controller.signal.aborted&&voicePeer===peer)peer.target.postMessage({type:'momo-media-result',nonce:peer.nonce,requestId:job.requestId,media},peer.origin);
      }catch(error){if(mediaJob===job&&!job.controller.signal.aborted&&voicePeer===peer)peer.target.postMessage({type:'momo-media-result',nonce:peer.nonce,requestId:job.requestId,error:String(error.message||'这次没有读到视频。').slice(0,240)},peer.origin);}
      finally{if(mediaJob===job)mediaJob=null;}
      return;
    }
    if (data.type === 'momo-voice-notice') { showVoiceNotice(data.message); return; }
    if (data.type === 'momo-voice-user-utterance' && typeof data.text === 'string') {
      const command = String(data.text || '').trim().replace(/[，。！？,.!?\s]+$/g, '');
      if (/^(?:请|帮我)?(?:停止陪看|停止看视频|别再看了|不要再看|停止分析)(?:吧|了)?$/.test(command)) { watchingDisabled=true;stopMediaWatching(); }
      else if (/^(?:请|来|帮我)?(?:开始陪看|陪我看|一起看|继续陪看)(?:这个|这段)?(?:视频|短片|电影)?(?:吧|一下)?$/.test(command)) watchingDisabled=false;
      return;
    }
    if (data.type === 'momo-pet-gesture') { handleRemotePetGesture(event, data); return; }
    if (data.type === 'momo-pet-dismiss') { dismissPetActions(); return; }
    if (data.type === 'momo-voice-state') { updateVoiceState(data.state); return; }
    if (data.type === 'momo-voice-preferences') {
      if (typeof data.preferences?.haptics === 'boolean') petPreferences.haptics = data.preferences.haptics;
      if (typeof data.preferences?.name === 'string') {
        petPreferences.name = data.preferences.name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0,24) || 'good bot';
        launcher.setAttribute('aria-label', petPreferences.name + '，轻点展开操作，按住说话，也可以拖动');
        $('action-orbit').setAttribute('aria-label', petPreferences.name + ' 操作');
        peer.frame.title = petPreferences.name + '，轻点展开操作，按住说话';
      }
      if (typeof data.preferences?.color === 'string' && /^#[\da-f]{6}$/i.test(data.preferences.color)) {
        petPreferences.color = data.preferences.color;
        root.style.setProperty('--pet-color', petPreferences.color);
      }
      return;
    }
    if (data.type === 'momo-voice-context-request') {
      // A fresh call gets current selection/page data, not the previous conversation.
      snapshot = null; lastHref = navigationKey();
      const page = extractPage(pendingSelection || selectedPageText(), true);
      pendingSelection = '';
      const reading = await readingContext(page,6000);
      if (voicePeer===peer) peer.target.postMessage({type:'momo-voice-context',nonce:peer.nonce,...reading},peer.origin);
      return;
    }
    if (data.type !== 'momo-voice-ready') return;
    if (data.ptt !== true) { failVoiceControls(peer, 'version'); return; }
    clearTimeout(peer.timer);
    peer.target.postMessage(peer.context || {type:'momo-voice-context',nonce:peer.nonce}, peer.origin);
    peer.context = null;
    peer.ready = true;
    peer.failed = false;
    sendProductAccess();
    $('pet-gesture-slot').classList.add('ready');
    launcher.setAttribute('aria-hidden', 'true'); launcher.setAttribute('tabindex', '-1');
    peer.target.postMessage({type:'momo-voice-enabled',nonce:peer.nonce,enabled:voiceEnabled}, peer.origin);
    peer.target.postMessage({type:'momo-pet-menu',nonce:peer.nonce,expanded:menuOpened}, peer.origin);
    $('voice-dock-status').textContent = '';
  });
  let opened = false, menuOpened = false, pendingSelection = '', snapshot = null, history = [], accessToken = '';
  const petPreferences = {haptics:true,name:'good bot',color:'#000000'};
  const navigationKey = () => location.origin + location.pathname + location.search + (/^#(?:\/|!)/.test(location.hash) ? location.hash : '');
  let lastHref = navigationKey(), generation = 0, activeRequest = null;
  let launcherDrag = null, suppressDragClick = false, floatingY = null, floatingSide = 'right';
  const trusted = event => Boolean(event && event.isTrusted);
  const clip = (value, size) => String(value || '').trim().slice(0, size);
  const ignoredSelector = 'script,style,noscript,template,form,input,textarea,select,option,button,nav,footer,aside,[role="banner"],[role="complementary"],header:not(article header,[role="article"] header,main header,[role="main"] header),.related,.related-posts,.related-articles,.related-stories,.recommendations,[aria-label*="相关推荐"],[aria-label*="相关阅读"],[contenteditable],[role="textbox"],[role="navigation"],[hidden],[inert],[aria-hidden="true"],#momo-reader-root';
  const launcher = $('launcher');
  function hideSpeechBubble() {
    $('speech-bubble').hidden = true;
    opened = false;
    $('bubble-toggle').setAttribute('aria-pressed', 'false');
    $('bubble-toggle').setAttribute('aria-label', '打开气泡');
  }
  function placeActions() {
    const box = launcher.getBoundingClientRect();
    $('action-orbit').dataset.side = launcher.dataset.facing === 'right' ? 'left' : 'right';
    $('action-orbit').dataset.down = String(box.top < (window.visualViewport?.offsetTop || 0) + 76);
    placeVoiceNotice();
  }
  function toggleActions() {
    menuOpened = !menuOpened;
    $('action-orbit').hidden = !menuOpened;
    launcher.setAttribute('aria-expanded', String(menuOpened));
    if (voicePeer?.ready) voicePeer.target.postMessage({type:'momo-pet-menu',nonce:voicePeer.nonce,expanded:menuOpened}, voicePeer.origin);
    if (menuOpened) { placeActions(); ensureVoiceControls({retry:true}); }
    placeSpeechBubble();
  }
  $('mic-bubble').addEventListener('click', event => {
    if (!trusted(event)) return;
    voiceEnabled = !voiceEnabled;
    if (!voiceEnabled) stopMediaWatching();
    $('mic-bubble').setAttribute('aria-pressed', String(voiceEnabled));
    $('mic-bubble').setAttribute('aria-label', voiceEnabled ? '关闭麦克风' : '开启麦克风');
    showVoiceNotice(voiceEnabled ? '麦克风已开启，按住 BOT 说话。' : '麦克风已关闭。');
    ensureVoiceControls({retry:true});
    if (voicePeer?.ready) voicePeer.target.postMessage({type:'momo-voice-enabled',nonce:voicePeer.nonce,enabled:voiceEnabled}, voicePeer.origin);
  });
  $('bubble-toggle').addEventListener('click', event => {
    if (!trusted(event)) return;
    if (opened) closeBubble(); else openBubble(event);
  });
  $('settings-toggle').addEventListener('click', event => {
    if (!trusted(event)) return;
    const origin = voiceOrigin();
    if(window.GoodBotProduct?.settingsURL){const settings=new URL(window.GoodBotProduct.settingsURL);if(location.origin===settings.origin&&location.pathname===settings.pathname){window.scrollTo({top:0,behavior:'smooth'});document.getElementById('name-input')?.focus({preventScroll:true});}else window.open(settings.href,'_blank','noopener,noreferrer');}
    else if (origin) window.open(origin + '/', '_blank', 'noopener,noreferrer');
  });
  // Keep the voice controls fitted to this compact bubble.
  new ResizeObserver(() => { if (opened) placeSpeechBubble(); }).observe($('speech-bubble'));
  const squish = launcher.querySelector('.orb-squish');
  const reducedPetMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let petPress = null, petSpring = null, handledActivationUntil = 0, cancelledPetKey = '';
  const restingPet = 'translateY(0) scale(1)';
  const pressedPet = 'translateY(3px) scale(1.22,.72)';
  const petHoldMs = 300;
  function petHaptic(event, duration) {
    if (!petPreferences.haptics || !trusted(event) || !['touch', 'pen'].includes(event.pointerType) || document.hidden ||
        typeof navigator.vibrate !== 'function' || navigator.userActivation?.hasBeenActive === false) return;
    try { navigator.vibrate(duration); } catch {}
  }
  function startPetPress(event, key = '') {
    if (petPress) return;
    const from = getComputedStyle(squish).transform;
    petSpring?.cancel();
    petPress = {id: key ? null : event.pointerId, key, started: performance.now()};
    launcher.classList.add('pressed');
    if (!reducedPetMotion.matches) {
      petSpring = squish.animate?.([
        {transform: from === 'none' ? restingPet : from}, {transform: pressedPet}
      ], {duration: 80, easing: 'cubic-bezier(.2,.8,.2,1)'});
    }
    petHaptic(event, 10);
  }
  function releasePetPress(event, cancelled = false) {
    const press = petPress;
    if (!press) return;
    const from = getComputedStyle(squish).transform;
    petPress = null;
    petSpring?.cancel(); petSpring = null;
    launcher.classList.remove('pressed');
    handledActivationUntil = performance.now() + 500;
    if (cancelled) return;
    if (performance.now() - press.started >= petHoldMs) animatePetHop(from);
    else settlePetPress(from);
    petHaptic(event, 6);
  }
  function settlePetPress(from, compressFirst = false) {
    if (reducedPetMotion.matches) return;
    const frames = [{transform: from === 'none' ? restingPet : from}];
    if (compressFirst) frames.push({transform: 'translateY(1px) scale(1.06,.94)', offset: .35});
    frames.push({transform: restingPet});
    petSpring?.cancel();
    petSpring = squish.animate?.(frames, {duration: compressFirst ? 160 : 120, easing: 'ease-out'});
  }
  function animatePetHop(from) {
    if (reducedPetMotion.matches) return;
    // Keep the whole pet visible when it has been dragged near the top edge.
    const headroom = launcher.getBoundingClientRect().top - (window.visualViewport?.offsetTop || 0);
    const height = Math.max(0, Math.min(24, headroom));
    const frames = [{transform: from === 'none' ? restingPet : from, offset: 0, easing: 'ease-out'}];
    frames.push(
      {transform: `translateY(${-height * .35}px) scale(.9,1.12)`, offset: .25, easing: 'cubic-bezier(.16,1,.3,1)'},
      {transform: `translateY(${-height}px) scale(1.02,.98)`, offset: .5, easing: 'cubic-bezier(.5,0,.85,.4)'},
      {transform: 'translateY(3px) scale(1.12,.84)', offset: .78, easing: 'ease-out'},
      {transform: 'translateY(-2px) scale(.98,1.03)', offset: .9, easing: 'ease-in-out'},
      {transform: restingPet, offset: 1}
    );
    petSpring?.cancel();
    petSpring = squish.animate?.(frames, {duration: 400, easing: 'linear'});
  }
  // Only the authenticated voice-origin frame can forward real pointer gestures.
  // Its transparent pad keeps Safari's audio activation inside the audio frame.
  function handleRemotePetGesture(event, data) {
    if (!Number.isSafeInteger(data.gestureId) || data.gestureId < 1 ||
        !['down','hold','move','up','cancel','tap'].includes(data.phase)) return;
    const pointerType = ['touch','pen','mouse','keyboard'].includes(data.pointerType) ? data.pointerType : 'mouse';
    const gestureEvent = {isTrusted:event.isTrusted,pointerId:data.gestureId,pointerType};
    if (data.phase === 'tap') {
      if (remoteTapId !== data.gestureId) return;
      remoteTapId = null;
      toggleActions();
      return;
    }
    if (data.phase === 'down') {
      if (remotePetGesture || petPress || launcherDrag) return;
      const box = root.getBoundingClientRect();
      remoteTapId = null;
      pendingSelection = selectedPageText();
      remotePetGesture = {id:data.gestureId,x:box.left,y:box.top,moved:false,held:false};
      startPetPress(gestureEvent, pointerType === 'keyboard' ? 'remote' : '');
      return;
    }
    const gesture = remotePetGesture;
    if (!gesture || gesture.id !== data.gestureId) return;
    if (data.phase === 'hold') { if (!gesture.moved) gesture.held = true; return; }
    if (data.phase === 'move') {
      if (gesture.held || !Number.isFinite(data.dx) || !Number.isFinite(data.dy) ||
          Math.abs(data.dx) > 20000 || Math.abs(data.dy) > 20000) return;
      gesture.moved ||= Math.abs(data.dx) + Math.abs(data.dy) > 8;
      if (gesture.moved) moveLauncher(gesture.x + data.dx, gesture.y + data.dy);
      return;
    }
    remotePetGesture = null;
    const cancelled = data.phase === 'cancel';
    if (gesture.moved && !cancelled) {
      const box = root.getBoundingClientRect();
      moveLauncher(floatingSide === 'left' ? 8 : innerWidth - box.width - 8, box.top);
    }
    remoteTapId = !cancelled && !gesture.moved && !gesture.held ? data.gestureId : null;
    releasePetPress(gestureEvent, cancelled);
  }
  function cancelPetInteraction() {
    if (remotePetGesture) {
      remotePetGesture = null; remoteTapId = null;
      if (voicePeer?.ready) voicePeer.target.postMessage({type:'momo-voice-stop',nonce:voicePeer.nonce}, voicePeer.origin);
    }
    const pointerId = launcherDrag?.id;
    if (petPress?.key) cancelledPetKey = petPress.key;
    if (launcherDrag || petPress) suppressDragClick = true;
    launcherDrag = null;
    releasePetPress(null, true);
    if (pointerId !== undefined && launcher.hasPointerCapture(pointerId)) launcher.releasePointerCapture(pointerId);
  }
  function syncPetMotion() {
    launcher.classList.toggle('motion-paused', document.hidden);
    if (document.hidden) resetPetMotion();
  }
  function resetPetMotion() {
    cancelPetInteraction();
    petSpring?.cancel(); petSpring = null;
  }
  syncPetMotion();
  document.addEventListener('visibilitychange', syncPetMotion);
  window.addEventListener('blur', () => {
    if (shadow.activeElement !== voicePeer?.frame) cancelPetInteraction();
  });
  reducedPetMotion.addEventListener?.('change', resetPetMotion);
  function petFeedback() {
    settlePetPress(getComputedStyle(squish).transform, true);
  }
  let gateway = null;
  if (EXACT_HTTPS_GATEWAY) {
    try {
      gateway = new URL(EXACT_HTTPS_GATEWAY);
      if (gateway.protocol !== 'https:' || gateway.username || gateway.password || gateway.search || gateway.hash || gateway.hostname.includes('*')) throw new Error();
    } catch {
      gateway = null;
    }
  }
  function visibleElement(element) {
    if (!(element instanceof Element) || element.closest(ignoredSelector)) return false;
    if (!element.getClientRects().length) return false;
    for (let node = element; node instanceof Element; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.contentVisibility === 'hidden' || Number(style.opacity) === 0) return false;
    }
    return true;
  }
  function textInside(element, max = 22000, range = null, owner = null) {
    if (!visibleElement(element)) return '';
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const parts = [];
    let node, length = 0, visited = 0;
    while ((node = walker.nextNode()) && length < max && visited++ < 12000) {
      if (!visibleElement(node.parentElement) || (owner && node.parentElement.closest(articleSelector) !== owner)) continue;
      if (range) {
        try { if (!range.intersectsNode(node)) continue; } catch { continue; }
      }
      let value = node.data;
      if (range?.endContainer === node) value = value.slice(0, range.endOffset);
      if (range?.startContainer === node) value = value.slice(range.startOffset);
      value = value.replace(/\s+/g, ' ').trim();
      if (value) { const piece = value.slice(0, max - length); parts.push(piece); length += piece.length; }
    }
    return parts.join(' ').slice(0, max);
  }
  const articleSelector = 'article,[role="article"]';
  let selectedArticle = null;

  function selectedPageText() {
    selectedArticle = null;
    const selected = window.getSelection();
    if (!selected || selected.isCollapsed || !selected.rangeCount) return '';
    const range = selected.getRangeAt(0);
    const node = range.commonAncestorContainer;
    const common = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!common || !document.documentElement.contains(common) || !visibleElement(common)) return '';
    const text = textInside(common, 4000, range);
    if (text) {
      const owner = common.closest(articleSelector) || common.closest('main,[role="main"]') || document.body;
      selectedArticle = {owner, text, range: range.cloneRange(), href: navigationKey()};
    }
    return text;
  }

  function currentArticle(selection) {
    const articles = Array.from(document.querySelectorAll(articleSelector)).filter(el =>
      !el.parentElement?.closest(articleSelector) && visibleElement(el)
    );
    const usePageMetadata = articles.length <= 1;
    if (selection && selectedArticle?.text === selection && selectedArticle.href === navigationKey() &&
        selectedArticle.owner.isConnected && visibleElement(selectedArticle.owner)) {
      return {root: selectedArticle.owner, usePageMetadata};
    }
    // On a feed, read the story crossing the upper-middle of the viewport.
    // If the reading line is between stories, pick the nearest visible edge.
    const readingY = Math.min(innerHeight * .4, 360);
    let nearest, bestDistance = Infinity, bestArea = -1;
    for (const article of articles) {
      const rect = article.getBoundingClientRect();
      const width = Math.min(innerWidth, rect.right) - Math.max(0, rect.left);
      if (width <= 0) continue;
      const distance = Math.max(rect.top - readingY, readingY - rect.bottom, 0);
      const area = width * Math.max(0, Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top));
      if (distance < bestDistance || (distance === bestDistance && area > bestArea)) {
        nearest = article; bestDistance = distance; bestArea = area;
      }
    }
    const main = Array.from(document.querySelectorAll('main,[role="main"]')).find(visibleElement);
    return {root: nearest || (articles.length === 1 && articles[0]) || main || document.body, usePageMetadata};
  }

  function publicationInfo(root, usePageMetadata) {
    const local = selector => Array.from(root.querySelectorAll(selector)).find(el =>
      visibleElement(el) && (!root.matches(articleSelector) || el.closest(articleSelector) === root)
    );
    const meta = selector => usePageMetadata ? (document.head?.querySelector(selector)?.content || '').trim() : '';
    const authorEl = local('[rel~="author"],[itemprop~="author"],.author-name,.p-author');
    const byline = authorEl || local('.byline');
    const authorText = byline && (authorEl || !byline.querySelector('time'))
      ? textInside(byline, 120) : '';
    const author = clip(authorText || meta('meta[name="author" i],meta[property="article:author" i]'), 120)
      .replace(/^(?:作者[：:]\s*|by\s+)/i, '');
    const dateEl = local('[itemprop~="datePublished"],time[pubdate],.published time,.byline time,.dateline time');
    let published = dateEl?.getAttribute('datetime') || (dateEl && textInside(dateEl, 80)) ||
      meta('meta[property="article:published_time" i],meta[name="datePublished" i],meta[name="pubdate" i]');
    if (!published) {
      // A date in the middle of the story may refer to the event it describes.
      const firstParagraph = local('p');
      const time = local('time[datetime]');
      if (time && !time.closest('[itemprop~="dateModified"],.updated,.modified') && firstParagraph &&
          (time.compareDocumentPosition(firstParagraph) & Node.DOCUMENT_POSITION_FOLLOWING) &&
          /^\d{4}-\d{2}-\d{2}/.test(time.dateTime)) published = time.dateTime;
    }
    return {author: /^https?:\/\//i.test(author) ? '' : author, published: clip(published, 80)};
  }
  function hash(value) {
    let h = 2166136261;
    for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 16777619);
    return String(h >>> 0);
  }
  function cancelRequest() {
    activeRequest?.abort(); activeRequest = null;
  }
  function resetConversation(message = '') {
    hideSpeechBubble();
    leaveVoiceDock();
    generation++; cancelRequest(); history = [];
  }
  function invalidate(message) {
    resetConversation(message);
    snapshot = null; pendingSelection = '';
    $('page-title').textContent = '页面已变化';
    $('source-label').textContent = '';
    $('excerpt').textContent = '点宠物，重新读取当前文章并开始语音。';
    $('selection-label').textContent = '尚未重新读取';
    $('page-notice').textContent = message;
  }
  function checkNavigation() {
    if (navigationKey() !== lastHref) {
      lastHref = navigationKey();
      invalidate('页面地址变了，旧文章和聊天已清空。不会自动读取新页面。');
    }
  }
  function extractPage(selection = '', freshSelection = false) {
    const priorNavigation = lastHref;
    checkNavigation();
    if (lastHref !== priorNavigation && !freshSelection) selection = '';
    let chosen = clip(selection || (freshSelection ? selectedPageText() : ''), 4000);
    const {root: articleRoot, usePageMetadata} = currentArticle(chosen);
    const owner = articleRoot.matches(articleSelector) ? articleRoot : null;
    const belongs = el => (!owner || el.closest(articleSelector) === owner) && visibleElement(el);
    const blocks = Array.from(articleRoot.querySelectorAll('h1,h2,h3,p,li,blockquote')).slice(0, 1600);
    const lines = [], seen = new Set();
    let size = 0, hasBody = false;
    for (const element of blocks) {
      if (!belongs(element) || element.querySelector('p,h1,h2,h3,li,blockquote')) continue;
      const text = textInside(element, Math.min(4000, 22000 - size));
      if (text.length < 4 || seen.has(text)) continue;
      seen.add(text); lines.push(text); size += text.length;
      if (element.matches('p,li,blockquote')) hasBody = true;
      if (size >= 22000 || lines.length >= 180) break;
    }
    let text = lines.join('\n\n');
    if (!hasBody) text = textInside(articleRoot, 22000, null, owner);
    const heading = Array.from(articleRoot.querySelectorAll('h1')).find(belongs) ||
      (owner && Array.from(articleRoot.querySelectorAll('h2,[itemprop~="headline"]')).find(belongs));
    const title = clip(heading ? textInside(heading, 160) : document.title, 160) || '当前网页';
    const {author, published} = publicationInfo(articleRoot, usePageMetadata);
    const opening = lines.filter(line => line.length > 35).slice(0, 2).join(' ').slice(0, 500) || text.slice(0, 300);
    // Article identity ignores live counters, ads later in the page, and ordinary #anchors.
    const signature = hash(navigationKey() + '\n' + title + '\n' + opening);
    const changed = snapshot && snapshot.signature !== signature;
    if (changed) {
      resetConversation('已经换到另一篇文章，旧聊天已清空。');
      if (!freshSelection) chosen = '';
    }
    const normalize = value => value.replace(/\s+/g, '');
    if (chosen && !freshSelection && !normalize(text).includes(normalize(chosen))) {
      // A selected passage can be beyond the excerpt limit. Verify its live DOM range.
      const range = selectedArticle?.owner === articleRoot ? selectedArticle.range : null;
      const at = range?.commonAncestorContainer;
      const element = at?.nodeType === Node.ELEMENT_NODE ? at : at?.parentElement;
      if (!element || !articleRoot.contains(element) || normalize(textInside(element, 4000, range)) !== normalize(chosen)) chosen = '';
    }
    snapshot = { title, author, published, text, selection: chosen, signature, root: articleRoot, href: navigationKey() };
    $('page-title').textContent = snapshot.title;
    $('source-label').textContent = [location.hostname, author, published].filter(Boolean).join(' · ');
    $('selection-label').textContent = chosen ? '你选中的文字' : `本页可见正文 · 已提取 ${text.length} 字符`;
    $('excerpt').textContent = (chosen || text).slice(0, 900) || '这页暂时没有可提取的普通正文。可以选中一段可见文字再试。';
    $('page-notice').textContent = text.length >= 22000 ? '仅提取前 22,000 字符，不读表单或隐藏内容。' : '只读普通可见正文，不读表单或隐藏内容。';
    return snapshot;
  }

  function openBubble(event) {
    if (!trusted(event)) return;
    opened = true; $('speech-bubble').hidden = false;
    $('bubble-toggle').setAttribute('aria-pressed', 'true');
    $('bubble-toggle').setAttribute('aria-label', '关闭气泡');
    placeSpeechBubble();
  }
  function closeBubble() {
    hideSpeechBubble();
    cancelRequest();
  }
  function placeSpeechBubble() {
    const bubble = $('speech-bubble');
    if (bubble.hidden) return;
    const face = launcher.querySelector('.orb-motion').getBoundingClientRect();
    const viewport = window.visualViewport;
    const viewportWidth = viewport?.width || innerWidth;
    const mobile = viewportWidth <= 600;
    const margin = 12;
    const safeTop = mobile ? parseFloat(getComputedStyle(root).getPropertyValue('--momo-safe-top')) || 0 : 0;
    const left = (viewport?.offsetLeft || 0) + margin;
    const top = (viewport?.offsetTop || 0) + margin + safeTop;
    const right = (viewport?.offsetLeft || 0) + viewportWidth - margin;
    const bottom = (viewport?.offsetTop || 0) + (viewport?.height || innerHeight) - margin;
    if (mobile) {
      const width = Math.max(1, Math.min(96, viewportWidth - margin * 2));
      const x = (viewport?.offsetLeft || 0) + (viewportWidth - width) / 2;
      bubble.dataset.place = 'top';
      bubble.style.width = width + 'px';
      bubble.style.maxHeight = Math.max(1, Math.min(260, bottom - top)) + 'px';
      bubble.style.left = x + 'px';
      bubble.style.top = top + 'px';
      const tailInset = Math.min(20, width / 2);
      bubble.style.setProperty('--tail-x', Math.max(tailInset, Math.min(width - tailInset, face.left + face.width / 2 - x)) + 'px');
      return;
    }
    const facingRight = launcher.dataset.facing === 'right';
    const orbitGap = menuOpened ? 86 : 7;
    const cardEdge = facingRight ? face.right + orbitGap : face.left - orbitGap;
    const space = facingRight ? right - cardEdge : cardEdge - left;
    const width = Math.max(80, Math.min(96, space, right - left));
    const x = Math.max(left, Math.min(right - width, facingRight ? cardEdge : cardEdge - width));
    bubble.dataset.place = facingRight ? 'right' : 'left';
    bubble.style.width = width + 'px';
    bubble.style.maxHeight = Math.max(1, Math.min(260, bottom - top)) + 'px';
    const height = bubble.offsetHeight;
    const faceCenter = face.top + face.height / 2;
    const y = Math.max(top, Math.min(bottom - height, faceCenter - height / 2));
    bubble.style.left = x + 'px';
    bubble.style.top = y + 'px';
    bubble.style.setProperty('--tail-y', Math.max(14, Math.min(height - 14, faceCenter - y)) + 'px');
  }
  function moveLauncher(x, y) {
    const {width,height} = root.getBoundingClientRect();
    const viewport = window.visualViewport;
    const safeBottom = parseFloat(getComputedStyle(root).getPropertyValue('--momo-safe-bottom')) || 0;
    const minX = (viewport?.offsetLeft || 0) + 8, minY = (viewport?.offsetTop || 0) + 8;
    const maxX = Math.max(minX, minX + (viewport?.width || innerWidth) - width - 16);
    const maxY = Math.max(minY, minY + (viewport?.height || innerHeight) - height - 20 - safeBottom);
    const nextX = Math.max(minX, Math.min(maxX, x));
    floatingSide = nextX + width / 2 < (viewport?.offsetLeft || 0) + (viewport?.width || innerWidth) / 2 ? 'left' : 'right';
    launcher.dataset.facing = floatingSide === 'left' ? 'right' : 'left';
    floatingY = Math.max(minY, Math.min(maxY, y));
    root.style.setProperty('left', `${nextX}px`, 'important'); root.style.setProperty('top', `${floatingY}px`, 'important');
    root.style.setProperty('right', 'auto', 'important'); root.style.setProperty('bottom', 'auto', 'important');
    placeActions(); placeSpeechBubble();
  }
  function reflowViewport() {
    const viewport = window.visualViewport;
    if (floatingY !== null) {
      const left = (viewport?.offsetLeft || 0) + 8;
      const right = (viewport?.offsetLeft || 0) + (viewport?.width || innerWidth) - root.getBoundingClientRect().width - 8;
      moveLauncher(floatingSide === 'left' ? left : right, floatingY);
    } else {
      const keyboardInset = Math.max(0, innerHeight - ((viewport?.offsetTop || 0) + (viewport?.height || innerHeight)));
      root.style.setProperty('bottom', `calc(${12 + keyboardInset}px + env(safe-area-inset-bottom, 0px))`, 'important');
    }
    placeActions(); placeSpeechBubble();
  }
  launcher.addEventListener('pointerdown', event => {
    if (!trusted(event) || !event.isPrimary || event.button !== 0 || launcherDrag || petPress) return;
    if (!voicePeer?.ready) ensureVoiceControls({retry:true});
    suppressDragClick = false;
    pendingSelection = selectedPageText();
    const box = root.getBoundingClientRect();
    launcherDrag = { id: event.pointerId, sx: event.clientX, sy: event.clientY, x: box.left, y: box.top, moved: false };
    launcher.setPointerCapture(event.pointerId);
    startPetPress(event);
    event.preventDefault(); event.stopPropagation();
  }, true);
  launcher.addEventListener('pointermove', event => {
    if (!trusted(event) || !launcherDrag || launcherDrag.id !== event.pointerId) return;
    const dx = event.clientX - launcherDrag.sx, dy = event.clientY - launcherDrag.sy;
    launcherDrag.moved ||= Math.abs(dx) + Math.abs(dy) > 8;
    if (launcherDrag.moved) moveLauncher(launcherDrag.x + dx, launcherDrag.y + dy);
    event.preventDefault(); event.stopPropagation();
  }, true);
  function finishDrag(event) {
    if (!trusted(event) || !launcherDrag || launcherDrag.id !== event.pointerId) return;
    if (petPress && performance.now() - petPress.started >= 300) {
      suppressDragClick = true;
      if (!launcherDrag.moved && !voicePeer?.ready) showVoiceNotice(voicePeer?.failed
        ? (voicePeer.failureReason === 'blocked' ? '这个网页限制了语音控件，请在 BOT 主页测试语音。' : '语音连接失败，点一下 BOT 再连接。')
        : '正在连接语音，连上后请重新按住说话。');
    }
    if (launcherDrag.moved) {
      const box = root.getBoundingClientRect();
      moveLauncher(floatingSide === 'left' ? 8 : innerWidth - box.width - 8, box.top);
      suppressDragClick = true;
    }
    launcherDrag = null;
    releasePetPress(event);
    if (launcher.hasPointerCapture(event.pointerId)) launcher.releasePointerCapture(event.pointerId);
    event.stopPropagation();
  }
  launcher.addEventListener('pointerup', finishDrag, true);
  launcher.addEventListener('pointercancel', event => {
    if (trusted(event) && launcherDrag?.id === event.pointerId) cancelPetInteraction();
  }, true);
  launcher.addEventListener('lostpointercapture', event => {
    if (trusted(event) && launcherDrag?.id === event.pointerId) cancelPetInteraction();
  });
  launcher.addEventListener('keydown', event => {
    if (!trusted(event) || ![' ', 'Enter'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.repeat) { event.preventDefault(); return; }
    cancelledPetKey = '';
    if (!launcherDrag) startPetPress(event, event.key);
  });
  launcher.addEventListener('keyup', event => {
    if (!trusted(event)) return;
    if (cancelledPetKey === event.key) {
      event.preventDefault(); cancelledPetKey = ''; return;
    }
    if (petPress?.key === event.key) releasePetPress(event);
  });
  launcher.addEventListener('blur', cancelPetInteraction);
  launcher.addEventListener('click', event => {
    if (!trusted(event)) return;
    if (suppressDragClick && event.detail !== 0) { suppressDragClick = false; return; }
    if (event.detail === 0 && !petPress && performance.now() > handledActivationUntil) petFeedback();
    toggleActions();
  });
  window.addEventListener('resize', reflowViewport);
  window.visualViewport?.addEventListener('resize', reflowViewport);
  window.visualViewport?.addEventListener('scroll', reflowViewport);
  function articleFact(question, page) {
    const query = question.trim().replace(/[？?。！!\s]+$/u, '')
      .replace(/^(?:请问|请告诉我|告诉我)/u, '')
      .replace(/^(?:这篇|这则|本篇|该篇|本页|当前)(?:文章|资讯|新闻|报道|网页)?的?/u, '');
    if (/^(?:作者(?:是谁)?|(?:是)?谁写的|谁是作者|署名(?:是谁|是什么)?)$/u.test(query))
      return page.author ? '这篇文章的署名是' + page.author + '。' : '这页没有标明作者。';
    if (/^(?:发布日期|发布时间|发表时间|刊登日期)(?:是什么|是哪天)?$|^(?:是)?(?:什么时候|哪天|哪一天)(?:发(?:布|表)?|刊登)的?$/u.test(query))
      return page.published ? '这篇文章标注的发布时间是 ' + page.published + '。' : '这页没有标明发布时间。';
    if (/^(?:标题(?:是什么|叫什么)?|叫什么(?:名字)?|题目(?:是什么)?)$/u.test(query))
      return '这篇文章的标题是《' + page.title + '》。';
    return '';
  }
  function localReply(question, page) {
    const source = page.selection || page.text;
    const sentences = source.match(/[^。！？!?\n]+[。！？!?]*/g) || [source];
    const terms = [...new Set((question.match(/[\p{Script=Han}]{2,}|[a-zA-Z]{3,}/gu) || []).flatMap(term => term.length > 4 && /\p{Script=Han}/u.test(term) ? Array.from({ length: term.length - 1 }, (_, i) => term.slice(i, i + 2)) : [term]))];
    const ranked = sentences.map((text, index) => ({ text: text.trim(), index, score: terms.reduce((n, term) => n + Number(text.toLowerCase().includes(term.toLowerCase())), 0) })).filter(item => item.text);
    const matches = ranked.filter(item => item.score > 0).sort((a,b) => b.score - a.score || a.index - b.index);
    const selected = (page.selection ? ranked : matches.length ? matches : ranked).slice(0, 3).sort((a,b) => a.index - b.index).map(item => item.text).join('\n\n');
    return {
      excerpt: clip(selected, 1100),
      note: page.selection ? '摘自你选中的文字。' : matches.length ? '按问题中的词语找到上述原文。' : '未找到直接匹配，先摘录正文开头。'
    };
  }
  function parseReply(response) {
    const text = String(response.responseText ?? response.response ?? '');
    if (text.length > 2000000) throw new Error('网关回复过大，请缩小问题范围后重试。');
    if (/^data:/m.test(text)) {
      let output = '';
      for (const frame of text.replace(/\r\n/g, '\n').split('\n\n')) {
        const data = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
        if (!data || data.trim() === '[DONE]') continue;
        let chunk; try { chunk = JSON.parse(data); } catch { throw new Error('网关流式回复格式不正确。'); }
        if (chunk.error) throw new Error('网关报告生成失败，请检查服务端配置。');
        const delta = chunk.choices?.[0]?.delta?.content ?? chunk.delta?.text ?? chunk.delta ?? chunk.text;
        if (typeof delta === 'string') output += delta;
      }
      if (!output.trim()) throw new Error('网关没有返回有效文字。');
      return output;
    }
    let payload; try { payload = JSON.parse(text); } catch { throw new Error('网关需要返回 JSON {reply} 或 SSE 格式。'); }
    const output = payload.reply ?? payload.text ?? payload.choices?.[0]?.message?.content;
    if (typeof output !== 'string' || !output.trim()) throw new Error('网关没有返回有效文字。');
    return output;
  }
  function streamedReply(onProgress) {
    let pending = '', output = '', finished = false;
    function frame(value) {
      const data = value.split(/\r?\n/).filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).trimStart()).join('\n');
      if (!data) return;
      if (data.trim() === '[DONE]') { finished = true; return; }
      let chunk;
      try { chunk = JSON.parse(data); } catch { throw new Error('模型回复格式异常，请重试。'); }
      if (chunk.error) throw new Error('模型生成中断，请稍后重试。');
      const delta = chunk.choices?.[0]?.delta?.content ?? chunk.delta?.text ?? chunk.delta ?? chunk.text;
      if (typeof delta === 'string' && delta) {
        output += delta;
        if (output.length > 100000) throw new Error('回复过长，请缩小问题范围。');
        onProgress(output);
      }
      if (chunk.choices?.some(choice => choice.finish_reason != null)) finished = true;
    }
    return {
      push(text) {
        pending += text;
        if (pending.length > 2000000) throw new Error('模型回复过大，请重试。');
        let boundary;
        while ((boundary = /\r?\n\r?\n/.exec(pending))) {
          frame(pending.slice(0, boundary.index));
          pending = pending.slice(boundary.index + boundary[0].length);
        }
      },
      finish() {
        if (pending.trim()) frame(pending);
        if (!finished) throw new Error('回复中途断开，请再试一次。');
        if (!output.trim()) throw new Error('模型没有返回文字，请重试。');
        return output;
      }
    };
  }
  function requestGateway(body, signal, onProgress = () => {}) {
    const requestAPI = typeof GM !== 'undefined' && typeof GM.xmlHttpRequest === 'function' ? GM.xmlHttpRequest.bind(GM) : typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : null;
    if (!requestAPI) return Promise.reject(new Error('当前没有脚本管理器的网络接口。请通过支持 GM 请求的脚本管理器安装；普通网页试玩仅支持本地模式。'));
    return new Promise((resolve, reject) => {
      let handle, settled = false, timer;
      const finish = (error, value) => {
        if (settled) return; settled = true; clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        error ? reject(error) : resolve(value);
      };
      const abort = () => {
        try { handle?.abort?.(); } catch { /* Already completed. */ }
        finish(new DOMException('已停止', 'AbortError'));
      };
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) { abort(); return; }
      const onload = response => {
        if (settled) return;
        try {
          const finalURL = response.finalUrl || response.finalURL;
          if (finalURL && new URL(finalURL).href !== gateway.href) throw new Error('网关发生了重定向，已拒绝处理。请配置最终的精确地址。');
          if (response.status === 401 || response.status === 403) throw new Error('网关拒绝授权，请清除后重新输入正确的试用口令。');
          if (response.status === 429) throw new Error('网关请求过于频繁，请稍后再试。');
          if (response.status < 200 || response.status >= 300) throw new Error(`网关请求失败（${response.status || '网络错误'}）。`);
          finish(null, parseReply(response));
        } catch (error) { finish(error); }
      };
      timer = setTimeout(() => { try { handle?.abort?.(); } catch {} finish(new Error('等待网关超过 45 秒，请稍后再试。')); }, 45000);
      try {
        handle = requestAPI({
          method: 'POST', url: gateway.href, anonymous: true, redirect: 'error', nocache: true,
          headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${accessToken}` },
          data: JSON.stringify(body), timeout: 45000,
          onload,
          onerror: () => finish(new Error('网关连接失败。请核对网络、精确 @connect 域名和网关设置。')),
          ontimeout: () => finish(new Error('网关响应超时，请稍后重试。')),
          onabort: () => finish(new DOMException('已停止', 'AbortError'))
        });
        if (handle && typeof handle.then === 'function') handle.then(onload, () => { if (!settled) finish(new Error('网关连接失败或授权域名不匹配。')); });
      } catch { finish(new Error('脚本管理器无法发起请求，请检查精确 @connect 域名及 GM 权限。')); }
    });
  }
  function focusPet() {
    if (voicePeer?.ready) voicePeer.target.postMessage({type:'momo-pet-focus',nonce:voicePeer.nonce}, voicePeer.origin);
    else launcher.focus({preventScroll:true});
  }
  function dismissPetActions() {
    resetPetMotion();
    menuOpened = false; $('action-orbit').hidden = true; launcher.setAttribute('aria-expanded','false');
    if (voicePeer?.ready) voicePeer.target.postMessage({type:'momo-pet-menu',nonce:voicePeer.nonce,expanded:false}, voicePeer.origin);
    if (opened) closeBubble(); else hideSpeechBubble();
    focusPet();
  }
  shadow.addEventListener('keydown', event => {
    if (!trusted(event) || event.key !== 'Escape') return;
    dismissPetActions();
  });
  const navigationTimer = setInterval(checkNavigation, 900);
  window.addEventListener('popstate', checkNavigation);
  window.addEventListener('hashchange', checkNavigation);
  window.addEventListener('pagehide', event => {
    mediaJob?.controller.abort();stopMediaWatching();resetPetMotion();closeBubble();disposeVoicePeer();accessToken = '';
    if (!event.persisted) {clearInterval(navigationTimer);mediaSampler?.dispose();mediaAudio?.dispose();}
  });
  function restoreVoiceControls() {
    if (document.hidden) return;
    if (!root.isConnected) document.documentElement.append(root);
    reflowViewport();syncPetMotion();
    if (voiceOrigin()) ensureVoiceControls();
  }
  window.addEventListener('pageshow', restoreVoiceControls);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) restoreVoiceControls(); });
  // Load saved appearance without reading the article or starting the microphone.
  if (voiceOrigin()) ensureVoiceControls();
})();

})();
