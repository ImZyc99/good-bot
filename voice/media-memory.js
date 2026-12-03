'use strict';
(() => {
  const clean = (value, max = 500) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim().slice(0, max) : '';
  const seconds = value => Number.isFinite(value) && value >= 0 ? value : null;
  const fingerprint = value => { let hash = 2166136261; for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619); return (hash >>> 0).toString(36); };
  function createMediaMemory({getToken, notify = () => {}, endpoint='/media/analyze'}) {
    const records = new Map();
    let disposed = false, enabled = true, lastNotice = 0;
    function recordFor(sample) {
      if (!sample || !['image','video'].includes(sample.kind) || !/^(image|video):[a-zA-Z0-9_-]{1,80}$/.test(sample.sourceId || '')) return null;
      if (!records.has(sample.sourceId)) {
        if (records.size >= 6) {
          const oldest = records.keys().next().value;
          records.get(oldest).controller?.abort(); records.delete(oldest);
        }
        records.set(sample.sourceId, {sourceId:sample.sourceId, kind:sample.kind, entries:[], captions:[], frames:[], audio:[],discussion:[], lastAnalysis:0, lastImage:'', pending:null, controller:null});
      }
      const record = records.get(sample.sourceId);
      record.candidates = Array.isArray(sample.candidates) ? sample.candidates.slice(0,12) : record.candidates || [];
      record.scope = sample.scope || 'current';
      record.title = clean(sample.title, 240);
      const nextTime = seconds(sample.currentTime);
      if (nextTime !== null && record.currentTime !== null && nextTime < record.currentTime - 1) {
        record.frames = record.frames.filter(frame => frame.time !== null && frame.time <= nextTime);
        record.audio = record.audio.filter(audio => audio.end <= nextTime);
      }
      record.currentTime = nextTime;
      const duration=seconds(sample.duration);
      if(record.duration!=null&&duration!=null&&Math.abs(record.duration-duration)>.5)record.scanned=false;
      record.duration = duration;
      if (sample.availability && typeof sample.availability === 'object') {
        const availability = {...sample.availability};
        if (availability.pixels === 'not-requested') delete availability.pixels;
        record.availability = {...record.availability, ...availability};
      }
      if (sample.coverage) record.coverage = sample.coverage;
      if (sample.memory?.coverage) record.coverage = sample.memory.coverage;
      const captions = [...(Array.isArray(sample.memory?.captions) ? sample.memory.captions : []), ...(Array.isArray(sample.captions) ? sample.captions : [])];
      for (const caption of captions.slice(-400)) {
        const start = seconds(caption.start), end = seconds(caption.end), text = clean(caption.text, 1000);
        if (start === null || end === null || !text || start > (record.currentTime ?? Infinity) + .5) continue;
        const observedEnd = Math.max(start,Math.min(end,record.currentTime ?? end));
        const existing = record.captions.find(cue => cue.start === start && cue.text === text);
        if (!existing) record.captions.push({start,end:observedEnd,text});
        else existing.end = Math.min(existing.end,observedEnd);
      }
      record.captions.sort((a,b) => a.start - b.start);
      if (record.captions.length > 1200) { record.captions.splice(0, record.captions.length - 1200); record.truncated = true; }
      const frame = sample.frame;
      if (frame?.mime === 'image/jpeg' && typeof frame.image === 'string' && frame.image.length <= 500000 && /^[A-Za-z0-9+/]+={0,2}$/.test(frame.image)) {
        const hash = fingerprint(frame.image);
        if (!(record.kind === 'image' && record.lastImage === hash) && !record.frames.some(item => item.hash === hash && item.time === frame.time)) {
          record.frames.push({image:frame.image,mime:'image/jpeg',time:seconds(frame.time),hash});
          record.frames = record.frames.slice(-6);
        }
      }
      const audio = sample.audio;
      if (audio?.format === 'wav' && typeof audio.data === 'string' && audio.data.length <= 1400000 && /^[A-Za-z0-9+/]+={0,2}$/.test(audio.data)) {
        record.audio.push({data:audio.data,format:'wav',start:seconds(audio.start),end:seconds(audio.end)});
        record.audio = record.audio.slice(-2);
        record.availability = {...record.availability,audio:'available'};
      }
      return record;
    }
    function notice(message) {
      if (Date.now() - lastNotice < 15000) return;
      lastNotice = Date.now(); notify(message);
    }
    async function analyze(record) {
      if (record.pending) return record.pending;
      const token = getToken();
      if (!enabled || disposed || !token) return;
      const frames = record.frames.splice(0, 6), audio = record.audio.shift();
      const captions = record.captions.filter(cue => cue.end > (record.lastAnalyzedTime ?? -1)).slice(-40);
      if (!frames.length && !audio && !captions.length) return;
      const controller = new AbortController(); record.controller = controller;
      const deadline = setTimeout(() => controller.abort(), 14000);
      const frameHash = frames.at(-1)?.hash;
      const requestTime = record.currentTime;
      const payload = {kind:record.kind,sourceId:record.sourceId,title:record.title,currentTime:requestTime,duration:record.duration,
        frames:frames.map(({hash,...frame})=>frame), ...(audio ? {audio} : {}), captions,availability:record.availability};
      record.pending = (async () => {
        try {
          const response = await fetch(endpoint, {method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(payload),signal:controller.signal,credentials:'omit',cache:'no-store'});
          const result = await response.json();
          if (!response.ok) throw new Error(clean(result.error,160) || '媒体暂时没有读成功。');
          if (disposed || records.get(record.sourceId) !== record) return;
          const summary = clean(result.summary, 1800);
          if (!summary) throw new Error('没有收到有效的画面分析。');
          const times = [...frames.map(frame=>frame.time), audio?.start, ...captions.map(cue=>cue.start)].filter(value=>value!==null && value!==undefined);
          const endTimes = [...frames.map(frame=>frame.time), audio?.end, ...captions.map(cue=>cue.end)].filter(value=>value!==null && value!==undefined);
          record.entries.push({start:times.length ? Math.min(...times) : requestTime,end:endTimes.length ? Math.max(...endTimes) : requestTime,text:summary,
            evidence:{frames:frames.map(frame=>frame.time),audio:Boolean(audio),captions:captions.length}});
          if (record.entries.length > 1000) { record.entries.shift(); record.truncated = true; }
          record.lastImage = frameHash || record.lastImage;
          record.lastAnalyzedTime = Math.max(record.lastAnalyzedTime ?? -1, requestTime ?? -1);
          record.lastAnalysis = Date.now(); record.error = '';
        } catch (error) {
          if (disposed || !enabled || controller.signal.reason==='cancelled-by-user') return;
          record.error = error.name === 'AbortError' ? '本段媒体分析超时，暂时不能据此描述画面。' : clean(error.message,160);
          record.lastAnalysis = Date.now();
          notice(record.error);
        } finally { clearTimeout(deadline); record.controller = null; record.pending = null; }
      })();
      return record.pending;
    }
    function describe(record) {
      const time = record.currentTime ?? Infinity;
      const entries = record.entries.filter(item => item.end === null || item.end <= time + .1);
      const captions = record.captions.filter(item => item.end <= time + .1);
      const metadata = {sourceId:record.sourceId,kind:record.kind,title:record.title,currentTime:record.currentTime,duration:record.duration,candidates:record.candidates,scope:record.scope,
        userRequestedWholeVideo:record.scope==='whole',
        availability:record.availability || {},coverage:{...record.coverage,complete:false,truncated:Boolean(record.truncated)},error:record.error || '',
        rules:'仅分析实际提供的画面、当前或已看字幕和可采集音轨。抽帧不等于完整看过。不得剧透当前播放进度之后的内容；需要时说明缺失部分。'};
      const recent = { ...metadata,observations:entries.slice(-6),captions:captions.slice(-12),discussion:record.discussion.slice(-6)};
      let mediaContext = JSON.stringify(recent);
      if (mediaContext.length > 23000) { recent.observations=entries.slice(-3);recent.captions=captions.slice(-6);mediaContext=JSON.stringify(recent); }
      while(mediaContext.length>23000&&(recent.observations.length||recent.captions.length)){if(recent.captions.length)recent.captions.shift();else recent.observations.shift();mediaContext=JSON.stringify(recent);}
      const memory = {...metadata,entries:entries.map(({start,end,text})=>({start,end,text})),captions:[...captions]};
      let mediaMemory = JSON.stringify(memory);
      while (mediaMemory.length > 175000 && memory.captions.length) { memory.captions.splice(0,Math.max(1,Math.ceil(memory.captions.length/5)));memory.coverage.truncated=true;mediaMemory=JSON.stringify(memory); }
      for (let limit = 350; mediaMemory.length > 175000 && limit >= 60; limit -= 25) {
        memory.entries = memory.entries.map(entry=>({...entry,text:entry.text.slice(0,limit)}));
        memory.coverage.truncated=true;mediaMemory=JSON.stringify(memory);
      }
      return {mediaContext,mediaMemory};
    }
    return {
      async prepare(sample,{analyzeMedia=true}={}) {
        enabled = true;
        const record = recordFor(sample);
        if (!record) return {mediaContext:sample?.candidates?.length?JSON.stringify({kind:'text',candidates:sample.candidates.slice(0,12)}):'',mediaMemory:''};
        if(!analyzeMedia)return describe(record);
        if (record.pending) await record.pending;
        if (record.frames.length || record.audio.length || !record.entries.length) await analyze(record);
        return describe(record);
      },
      async prepareScan(scan,{signal}={}) {
        enabled=true;
        const samples=Array.isArray(scan.samples)?scan.samples.slice(0,48):[];
        const record=recordFor({...scan,frame:null,captions:[]});
        if(!record)throw new Error('视频来源已失效。');
        if(record.pending)await record.pending;
        record.frames=[];record.audio=[];record.lastAnalyzedTime=-1;
        let start=0;const failures=[];
        const batches=samples.length?Math.ceil(samples.length/6):1;
        for(let i=0;i<batches;i++){
          if(signal?.aborted)throw new DOMException('Aborted','AbortError');
          const group=samples.slice(i*6,i*6+6),end=i===batches-1?scan.duration:group.at(-1).currentTime;
          for(const sample of group)recordFor({...sample,scope:'whole',candidates:scan.candidates});
          recordFor({...scan,currentTime:end,frame:null,captions:(scan.captions||[]).filter(c=>c.start>=start&&c.start<=end),memory:null});
          const abort=()=>record.controller?.abort('cancelled-by-user');signal?.addEventListener('abort',abort,{once:true});
          try{await analyze(record);}finally{signal?.removeEventListener('abort',abort);}
          if(record.error)failures.push(record.error);
          start=end;
        }
        if(signal?.aborted)throw new DOMException('Aborted','AbortError');
        recordFor({...scan,frame:null,captions:scan.captions||[]});
        if(failures.length){record.error=[...new Set(failures)].join(' ');record.coverage={...record.coverage,partial:true,error:record.error};}
        record.scanned=record.entries.length>0&&!failures.length;
        return describe(record);
      },
      cached(sourceId,mode) {
        const record=records.get(sourceId);
        if(!record||!record.entries.length||(mode==='whole'&&!record.scanned))return null;
        if(mode==='whole'){record.currentTime=record.duration;record.scope='whole';}
        return describe(record);
      },
      catalogMetadata(candidates){return (Array.isArray(candidates)?candidates:[]).slice(0,12).map(item=>({...item,wholeAvailable:Boolean(records.get(item.sourceId)?.scanned)}));},
      ingest(sample) {
        if (disposed || !enabled) return;
        const record = recordFor(sample);
        if (record && !record.pending && (record.audio.length || Date.now()-record.lastAnalysis >= 12000)) void analyze(record);
      },
      stop() { enabled=false; for (const record of records.values()) { record.controller?.abort();record.frames=[];record.audio=[]; } },
      resume() { enabled=true; },
      rememberDiscussion({sourceId,question,answer}) {
        const record=records.get(sourceId);
        if(!record || typeof question!=='string' || typeof answer!=='string')return;
        record.discussion.push({question:clean(question,600),answer:clean(answer,900)});
        if(record.discussion.length>6)record.discussion.shift();
      },
      dispose() { disposed=true;enabled=false;for(const record of records.values())record.controller?.abort();records.clear(); },
      snapshot(sourceId) { const record=records.get(sourceId);return record?JSON.parse(JSON.stringify({entries:record.entries,availability:record.availability,error:record.error,sourceId})):null; }
    };
  }
  window.GoodBotMediaMemory = Object.freeze({create:createMediaMemory});
})();
