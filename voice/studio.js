'use strict';
(() => {
  const el = id => document.getElementById(id);
  const apiOrigin = (() => {
    try {
      const u=new URL(window.GOOD_BOT_CONFIG?.voiceOrigin || location.origin);
      if((u.protocol==='https:' || (u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname))) && u.pathname==='/' && !u.search && !u.hash && !u.username && !u.password)return u.origin;
    } catch {}
    return '';
  })();
  const tokenInput = el('trial-token');
  const status = el('status');
  const embedded = window.parent !== window;
  if (embedded) document.documentElement.classList.add('embedded');
  const params = new URLSearchParams(location.search);
  const compact = embedded && params.get('compact') === '1';
  const satellite = compact && params.get('satellite') === '1';
  const ptt = satellite && params.get('ptt') === '1';
  const pad = el('ptt-pad');
  if (ptt) { document.documentElement.classList.add('ptt'); pad.hidden = false; }
  if (compact) {
    document.documentElement.classList.add('compact');
  }
  if (satellite) document.documentElement.classList.add('satellite');

  const caller = embedded ? window.parent : window.opener;
  const nonce = location.hash.slice(1);
  const expectsContext = Boolean(caller && /^[a-f\d-]{16,96}$/i.test(nonce));
  let context = {};
  let contextReceived = false;
  let callerOrigin = '*';
  let call = null;
  let voiceState = 'idle';
  let pendingContext = null;
  let contextTimer = 0;
  let retainedToken = '';
  const mediaMemory = window.GoodBotMediaMemory?.create({endpoint:new URL('/media/analyze',apiOrigin||location.origin).href,getToken:() => tokenInput.value.trim() || retainedToken, notify:message => reportNotice(message,'info')});
  let mediaJob=null,mediaRouting={};
  let voiceEnabled = true, padGesture = null, gestureSequence = 0, lastPadActivation = 0;
  let preparedAudio = null, cancellationEpoch = 0;
  const AudioEngine = window.AudioContext || window.webkitAudioContext;
  function syncAudioSession() {
    // iOS can retain its recording route after the microphone tracks stop.
    // Describe the current task; the OS still chooses speakers or headphones.
    const capturing = call && (!call.ptt || call.turn?.held);
    const liveMic = call?.stream?.getAudioTracks().some(track => track.readyState === 'live');
    const replying = call?.ptt && ((call.awaitingReply && !call.responseDone) ||
      call.playing.size || call.replyQueue.length);
    const type = capturing ? (liveMic ? 'play-and-record' : 'auto') : replying ? 'playback' : 'auto';
    try {
      const session = navigator.audioSession;
      if (session && session.type !== type) session.type = type;
    } catch {} // Unsupported browsers retain their normal audio behavior.
  }
  const clip = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
  const stateStore = window.GoodBotState;
  const states = new Set(['idle', 'connecting', 'listening', 'speaking', 'error']);
  let preferences = stateStore.getPreferences();
  // Local diagnostics contain only counters and state, never audio or credentials.
  const localVoiceDebug = false;
  let debugGesture = null, debugLastSession = null, debugFailure = '';
  function newVoiceCounters() {
    return {micState:'not-requested',micError:'',framesCaptured:0,peak:0,rms:0,maxPeak:0,maxRms:0,nonSilentFrames:0,
      receivedReplyBytes:0,playbackScheduled:0,playbackEnded:0};
  }
  function debugSessionSnapshot(session) {
    if (!session) return null;
    return { ...session.voiceCounters,
      audioState:session.audio?.state || 'none',
      micTracks:session.stream?.getAudioTracks().filter(track => track.readyState === 'live').length || 0,
      connectAttempt:session.connectAttempt || 0,
      socketState:session.socket?.readyState ?? null,
      ready:Boolean(session.ready),
      sentFrames:session.turn?.sent || 0,
      queuedFrames:session.turn?.queue.length || 0,
      held:Boolean(session.turn?.held),
      captureDone:Boolean(session.turn?.captureDone),
      endSent:Boolean(session.turn?.endSent),
      cancelled:Boolean(session.turn?.cancelled),
      awaitingReply:Boolean(session.awaitingReply),responseDone:Boolean(session.responseDone),
      playing:session.playing?.size || 0,finishReason:session.finishReason || ''};
  }
  function debugCapture(session, data) {
    if (!localVoiceDebug || !session.voiceCounters) return;
    const counters = session.voiceCounters, samples = new DataView(data);
    let peak = 0, squares = 0;
    for (let i = 0; i < samples.byteLength; i += 2) {
      const value = samples.getInt16(i, true) / 32768;
      peak = Math.max(peak, Math.abs(value)); squares += value * value;
    }
    counters.framesCaptured++;
    counters.peak = Math.round(peak * 100000) / 100000;
    counters.rms = Math.round(Math.sqrt(squares / (samples.byteLength / 2)) * 100000) / 100000;
    counters.maxPeak = Math.max(counters.maxPeak, counters.peak);
    counters.maxRms = Math.max(counters.maxRms, counters.rms);
    if (counters.rms > .002) counters.nonSilentFrames++;
  }
  if (localVoiceDebug) Object.defineProperty(window, 'GoodBotVoiceDebug', {value:Object.freeze({
    snapshot() {
      const gesture = debugGesture ? {...debugGesture,
        durationMs:Math.round((debugGesture.endedAt || performance.now()) - debugGesture.startedAt)} : null;
      if (gesture) { delete gesture.startedAt; delete gesture.endedAt; }
      return JSON.parse(JSON.stringify({gesture,voiceEnabled,voiceState,contextReceived,
        failure:debugFailure,session:call?.ptt ? debugSessionSnapshot(call) : debugLastSession}));
    }
  }), configurable:true});
  function tellCaller(type, fields = {}) {
    if (expectsContext) caller.postMessage({type, nonce, ...fields}, callerOrigin);
  }
  function reportNotice(message, kind = 'error') {
    if (localVoiceDebug && kind === 'error') debugFailure = message;
    tellCaller('momo-voice-notice', {message, kind});
  }
  function failureNotice(message) {
    if (/^轻点|麦克风已允许|当前网页禁止/.test(message)) return message;
    if (/麦克风权限|未获得麦克风/.test(message)) return '请允许麦克风后再试。';
    if (/没有找到可用麦克风|麦克风正在被占用|麦克风已断开|音频采集/.test(message)) return '麦克风暂时不可用，请检查后再试。';
    if (/未收到当前网页内容|读取当前内容超时|阅读资料更新超时/.test(message)) return '没有读到这页内容，请刷新网页后再试（V101）。';
    if (/语音采集组件加载失败/.test(message)) return '语音采集组件加载失败，请刷新网页后再试（V102）。';
    if (/声音启动超时|语音准备超时/.test(message)) return '声音尚未启动，请轻点 BOT 再按住说话（V103）。';
    if (/口令|先连接语音|尚未激活/.test(message)) return '语音授权已失效，请重新打开完整测试链接（V301）。';
    if (/密钥无效|验证失败|尚未获授权|403|配置/.test(message)) return '语音服务配置异常，请联系发布者修复（V302）。';
    if (/限流|额度|权限、额度|请求过多|语音服务拒绝/.test(message)) return '语音服务繁忙或额度不足，请稍后再试（V303）。';
    if (/语音网络连接超时/.test(message)) return '连接语音服务器超时，请检查网络（V202）。';
    if (/语音服务准备超时|语音连接超时|连接等待超时/.test(message)) return '服务器未能准备好语音，请稍后再试（V203）。';
    if (/连接|网络/.test(message)) return '语音连接已中断，请检查网络后重试（V201）。';
    if (/没有听清/.test(message)) return '没有听清这句话，请再按住说一次。';
    return '语音启动失败，请刷新网页后再试（V199）。';
  }
  function reportState(state, force = false) {
    if (!states.has(state) || (!force && voiceState === state)) return;
    voiceState = state;
    document.documentElement.dataset.voiceState = state;
    tellCaller('momo-voice-state', {state});
  }
  function sendPreferences() {
    tellCaller('momo-voice-preferences', {preferences: {...preferences}});
  }
  function refreshPreferences() {
    const previousName = preferences.name;
    preferences = stateStore.getPreferences();
    // The provider's session identity is fixed at creation. PTT replaces it on
    // the next trusted press; continuous calls must be started again explicitly.
    if (call && !call.ptt && preferences.name !== previousName) finish(call, '昵称已更新，请重新开启语音。');
    if (call?.output) call.output.gain.value = preferences.volume;
    updatePadLabel();
    sendPreferences();
  }
  stateStore.subscribe(event => {
    if (event.type === 'preferences') refreshPreferences();
    if (event.type === 'storage') tellCaller('momo-voice-storage', {storage: event.storage});
  });
  function setCallingUI(active) {
    el('call-form').hidden = active;
    el('start').hidden = active;
    el('hangup').hidden = !active;
  }
  function acceptContext(data) {
    const selection = clip(data.selection, 4000);
    return {
      title: clip(data.title, 180), author: clip(data.author, 160), published: clip(data.published, 100),
      article: selection ? '' : clip(data.article, 8000), selection,
      media: data.media && typeof data.media === 'object' ? data.media : null
    };
  }
  async function enrichContext(page) {
    const {media,...text} = page;
    if (!mediaMemory || !media) return {...text,mediaContext:'',mediaMemory:''};
    const prepared=await mediaMemory.prepare(media,{analyzeMedia:false});
    if(prepared.mediaContext){try{
      const meta=JSON.parse(prepared.mediaContext);meta.routing=mediaRouting;
      if(mediaMemory.catalogMetadata)meta.candidates=mediaMemory.catalogMetadata(meta.candidates);
      let packed=JSON.stringify(meta);
      for(const key of ['captions','observations','discussion'])while(packed.length>23000&&meta[key]?.length){meta[key].shift();packed=JSON.stringify(meta);}
      prepared.mediaContext=packed;
    }catch{}}
    return {...text,...prepared};
  }
  function cancelMediaJob(){
    const job=mediaJob;mediaJob=null;
    if(job){job.controller.abort();clearTimeout(job.timer);tellCaller('momo-media-cancel',{requestId:job.requestId});}
  }
  async function acceptMediaResult(data){
    const job=mediaJob;if(!job||job.requestId!==data.requestId)return;
    try{
      if(data.error)throw new Error(clip(data.error,240));
      if(data.media?.sourceId!==job.sourceId)throw new Error('媒体目标发生了变化，请再问一次。');
      const prepared=job.mode==='whole'?await mediaMemory.prepareScan(data.media,{signal:job.controller.signal}):await mediaMemory.prepare(data.media);
      if(mediaJob===job&&!job.controller.signal.aborted&&job.session.socket===job.socket&&job.socket.readyState===WebSocket.OPEN){
        job.socket.send(JSON.stringify({type:'media-result',requestId:job.requestId,...prepared}));
      }
    }catch(error){if(mediaJob===job&&!job.controller.signal.aborted&&job.socket.readyState===WebSocket.OPEN)job.socket.send(JSON.stringify({type:'media-result',requestId:job.requestId,error:clip(error.message,240)||'这次没有读到视频。'}));}
    finally{if(mediaJob===job){clearTimeout(job.timer);mediaJob=null;}}
  }
  function requestMediaForTurn(session,socket,message){
    cancelMediaJob();
    if(!expectsContext||!mediaMemory){socket.send(JSON.stringify({type:'media-result',requestId:message.requestId,error:'请回到视频所在的网页里按住我提问。'}));return;}
    const cached=message.mode==='whole'?mediaMemory.cached(message.sourceId,'whole'):null;
    if(cached){socket.send(JSON.stringify({type:'media-result',requestId:message.requestId,...cached}));return;}
    const job={...message,session,socket,controller:new AbortController(),timer:0};mediaJob=job;
    job.timer=setTimeout(()=>{if(mediaJob===job){cancelMediaJob();if(socket.readyState===WebSocket.OPEN)socket.send(JSON.stringify({type:'media-result',requestId:job.requestId,error:'这个视频读取时间较长，这次没能完成。'}));}},125000);
    reportState('connecting');
    tellCaller('momo-media-request',{requestId:job.requestId,sourceId:job.sourceId,mode:job.mode});
  }
  function contextIdentity(page) {
    try { const media=JSON.parse(page.mediaContext || '{}');if(media.candidates?.length)return 'media-page:'+page.title;if(media.sourceId)return media.sourceId; } catch {}
    return 'text:'+page.title;
  }
  function cancelContextRequest() {
    const pending = pendingContext;
    pendingContext = null;
    if (!pending) return;
    clearTimeout(pending.timer);
    pending.reject(new DOMException('已停止', 'AbortError'));
  }
  function freshContext() {
    if (!expectsContext) return Promise.resolve(context);
    if (pendingContext) return pendingContext.promise;
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    const pending = {promise, resolve, reject, timer: 0};
    pendingContext = pending;
    pending.timer = setTimeout(() => {
      if (pendingContext !== pending) return;
      pendingContext = null;
      reject(new Error('未收到当前网页内容，请重新开始。'));
    }, 6000);
    tellCaller('momo-voice-context-request');
    return promise;
  }

  if (compact && expectsContext) {
    let lastHeight = 0;
    const reportHeight = () => {
      const height = ptt ? Math.round(pad.getBoundingClientRect().height) : satellite ? 32 : Math.ceil(document.querySelector('main').getBoundingClientRect().height) + 2;
      if (height === lastHeight) return;
      lastHeight = height;
      tellCaller('momo-voice-size', {height});
    };
    new ResizeObserver(reportHeight).observe(document.querySelector('main'));
  }

  if (expectsContext) {
    el('start').disabled = true;
    status.textContent = '正在读取这一页…';
    contextTimer = setTimeout(() => {
      if (!contextReceived) {
        status.textContent = '未收到本页内容，请重新打开。';
        reportState('error');
      }
    }, 6000);
    window.addEventListener('message', event => {
      if (event.source !== caller || !event.data || event.data.nonce !== nonce ||
          (callerOrigin !== '*' && event.origin !== callerOrigin)) return;
      const data = event.data;
      if (data.type === 'momo-voice-ping') {
        tellCaller('momo-voice-ready', {ptt});
        return;
      }
      if(data.type==='momo-product-access'){
        if(typeof data.token==='string'&&/^[A-Za-z0-9._~-]{24,256}$/.test(data.token)){retainedToken=data.token;tokenInput.value=data.token;}
        return;
      }
      if(data.type==='momo-product-preferences'){
        if(data.preferences&&typeof data.preferences==='object')stateStore.savePreferences(data.preferences);
        return;
      }
      if(data.type==='momo-media-result'){void acceptMediaResult(data);return;}
      if (data.type === 'momo-media-sample') { if (voiceEnabled) mediaMemory?.ingest(data.media); return; }
      if (data.type === 'momo-media-stop') { mediaMemory?.stop(); return; }
      if (ptt && data.type === 'momo-pet-focus') { pad.focus({preventScroll:true}); return; }
      if (ptt && data.type === 'momo-pet-menu' && typeof data.expanded === 'boolean') {
        pad.setAttribute('aria-expanded', String(data.expanded));
        return;
      }
      if (ptt && data.type === 'momo-voice-enabled' && typeof data.enabled === 'boolean') {
        voiceEnabled = data.enabled;
        if (!voiceEnabled) { mediaMemory?.stop(); cancelPadGesture(); if (call) finish(call, '麦克风已关闭。'); }
        else mediaMemory?.resume();
        updatePadLabel();
        return;
      }
      if (data.type === 'momo-voice-stop') {
        if (ptt) cancelPadGesture();
        if (call) finish(call, '通话已结束。');
        else { cancelContextRequest(); setCallingUI(false); if (voiceState !== 'error') reportState('idle'); }
            return;
      }
      if (data.type !== 'momo-voice-context' || (call && !pendingContext)) return;
      const pending = pendingContext;
      pendingContext = null;
      if (pending) clearTimeout(pending.timer);
      contextReceived = true;
      callerOrigin = event.origin;
      clearTimeout(contextTimer);
      context = acceptContext(data);
      const unavailable = problem();
      el('start').disabled = !satellite && Boolean(unavailable);
      if (!call && !['connecting', 'listening', 'speaking', 'error'].includes(voiceState)) {
        status.textContent = unavailable;
        reportState(unavailable && !satellite ? 'error' : 'idle', true);
      }
      sendPreferences();
      pending?.resolve(context);
    });
    tellCaller('momo-voice-ready', {ptt});
    sendPreferences();
    reportState('idle', true);
  }

  function problem() {
    if (!apiOrigin) return '语音服务尚未连接，请重新打开完整测试链接。';
    if (!window.isSecureContext) return '使用麦克风需要 HTTPS，或本机 localhost。';
    if (!AudioEngine || !window.AudioWorkletNode || !navigator.mediaDevices?.getUserMedia) {
      return '当前浏览器无法采集实时语音。可以用系统浏览器打开通话页。';
    }
    const policy = document.permissionsPolicy || document.featurePolicy;
    if (policy?.allowsFeature && !policy.allowsFeature('microphone')) {
      return '当前网页禁止使用麦克风，无法在这一页按住说话。';
    }
    return '';
  }

  function clearPlayback(session) {
    session.replyQueue = []; session.replyBytes = 0;
    for (const node of session.playing) {
      node.onended = null;
      try { node.stop(); } catch {}
      node.disconnect();
    }
    session.playing.clear();
    session.nextSound = 0;
  }

  function finish(session, message, failed = false, reason = '') {
    if (call !== session) return;
    if (localVoiceDebug && session.ptt && failed) debugFailure = failureNotice(message);
    call = null;
    cancelMediaJob();
    session.finishReason = reason || (failed ? 'error' : 'stopped');
    clearTimeout(session.connectTimer);
    cancelContextRequest();
    clearTimeout(session.timer);
    clearTimeout(session.pumpTimer);
    clearTimeout(session.contextTimer);
    clearTimeout(session.captureTimer);
    if (session.turn) { session.turn.held = false; session.turn.cancelled = true; session.turn.queue = []; }
    if (session.processor) {
      session.processor.port.onmessage = null;
      session.processor.port.close();
      session.processor.disconnect();
    }
    session.source?.disconnect();
    session.silent?.disconnect();
    for (const track of session.stream?.getTracks() || []) {
      track.onended = null;
      track.stop();
    }
    clearPlayback(session);
    session.output?.disconnect();
    // A touch unlocks audio on release, not on pointerdown. Keep this unlocked
    // context after an empty first hold so the next hold can actually capture.
    const keepAudio=session.ptt && reason==='empty-release' && voiceEnabled && !document.hidden;
    if(keepAudio && session.audio.state!=='closed'){
      closePreparedAudio();
      preparedAudio={audio:session.audio,error:null,resumed:Promise.resolve()};
    } else if (session.audio.state !== 'closed') session.audio.close().catch(() => {});
    syncAudioSession();
    if (session.socket) {
      const socket = session.socket;
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
      if (socket.readyState === WebSocket.OPEN) {
        try { socket.send(JSON.stringify({type: 'stop'})); } catch {}
      }
      try { socket.close(); } catch {}
    }
    if (localVoiceDebug && session.ptt) debugLastSession = debugSessionSnapshot(session);
    document.body.classList.remove('live');
    setCallingUI(false);
    status.textContent = message;
    reportState(failed ? 'error' : 'idle');
    if (failed) reportNotice(failureNotice(message));
    else if (reason === 'empty-release') reportNotice('这次还没录到声音。请再按住，看到“收音中”后说话。', 'info');
  }

  function play(session, bytes) {
    const frames = bytes.byteLength / 2;
    if (!frames || !Number.isInteger(frames) || frames > 24000 * 10) {
      throw new Error('收到了无效的语音片段，请重新通话。');
    }
    const audio = session.audio;
    if (session.nextSound > audio.currentTime + 20) throw new Error('音频播放积压，请重新通话。');
    const sound = audio.createBuffer(1, frames, 24000);
    const pcm = new DataView(bytes);
    const channel = sound.getChannelData(0);
    for (let i = 0; i < frames; i++) channel[i] = pcm.getInt16(i * 2, true) / 32768;
    const node = audio.createBufferSource();
    node.buffer = sound;
    node.connect(session.output);
    node.onended = () => {
      if (localVoiceDebug && session.voiceCounters) session.voiceCounters.playbackEnded++;
      session.playing.delete(node); node.disconnect();
      syncAudioSession();
      if (call === session && !session.playing.size) reportState(session.ptt ? pttState(session) : session.stream ? 'listening' : 'connecting');
    };
    const startAt = Math.max(session.nextSound, audio.currentTime + .018);
    session.playing.add(node);
    syncAudioSession();
    node.start(startAt);
    if (localVoiceDebug && session.voiceCounters) session.voiceCounters.playbackScheduled++;
    session.nextSound = startAt + sound.duration;
    reportState('speaking');
  }

  async function attachMic(session) {
    syncAudioSession();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {channelCount: 1, echoCancellation: true, noiseSuppression: true},
      video: false
    });
    if (call !== session) { stream.getTracks().forEach(track => track.stop()); syncAudioSession(); return; }
    session.stream = stream;
    syncAudioSession();
    for (const track of stream.getAudioTracks()) {
      track.onended = () => finish(session, '麦克风已断开。', true);
    }
    const audio = session.audio;
    session.source = audio.createMediaStreamSource(stream);
    session.processor = new AudioWorkletNode(audio, 'momo-recorder', {
      channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1]
    });
    session.processor.onprocessorerror = () => finish(session, '音频采集已中断，请重新通话。', true);
    session.processor.port.onmessage = event => {
      if (call !== session || session.socket.readyState !== WebSocket.OPEN) return;
      if (session.socket.bufferedAmount > 64000) {
        finish(session, '网络上传积压，通话已结束。请检查网络后重试。', true);
        return;
      }
      try { session.socket.send(event.data); }
      catch { finish(session, '语音连接已断开。', true); }
    };
    session.silent = audio.createGain();
    session.silent.gain.value = 0;
    session.source.connect(session.processor).connect(session.silent).connect(audio.destination);
    document.body.classList.add('live');
    status.textContent = compact ? '我在听…' : '麦克风已开启，可以和 good bot 说话了。';
    reportState(session.playing.size ? 'speaking' : 'listening');
  }

  function failureText(error) {
    if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') {
      return '未获得麦克风权限。请在当前网站的设置里允许麦克风，然后重新按住 BOT 说话。';
    }
    if (error?.name === 'NotFoundError') return '没有找到可用麦克风。';
    if (error?.name === 'NotReadableError') return '麦克风正在被占用，或暂时无法读取。';
    return error?.message || '通话失败，请重试。';
  }

  async function begin(event) {
    event.preventDefault();
    if (!event.isTrusted || call) return;
    if (expectsContext && !contextReceived) { status.textContent = '正在读取这一页，请稍候。'; return; }
    const token = tokenInput.value.trim() || retainedToken;
    const unavailable = problem();
    if (satellite && (!token || unavailable)) { status.textContent=unavailable||'语音尚未激活，请重新打开完整测试链接。';reportState('error');reportNotice(status.textContent);return; }
    if (unavailable) { status.textContent = unavailable; reportState('error'); return; }
    if (!token) { tokenInput.focus(); tokenInput.reportValidity(); return; }
    let audio;
    try { audio = new AudioEngine({latencyHint: 'interactive'}); }
    catch { status.textContent = '当前设备无法启动音频，请换用系统浏览器。'; reportState('error'); return; }
    const session = {audio, botName: preferences.name, socket: null, ready: false, playing: new Set(), nextSound: 0, output: null};
    call = session;
    retainedToken = token;
    setCallingUI(true);
    tokenInput.value = '';
    status.textContent = '正在连接…';
    reportState('connecting');
    session.timer = setTimeout(() => finish(session, '连接超时，请确认网关已部署且网络可用。', true), 18000);
    try {
      // Resume inside the user's click so Safari can play the first reply.
      if (!audio.audioWorklet) throw new Error('当前浏览器缺少实时音频采集能力，请换用系统浏览器。');
      const resumed = audio.resume();
      session.output = audio.createGain();
      session.output.gain.value = preferences.volume;
      session.output.connect(audio.destination);
      const [page] = await Promise.all([freshContext().then(enrichContext), resumed, audio.audioWorklet.addModule('./capture.js')]);
      if (call !== session) return;
      const url = new URL('/realtime', apiOrigin);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(url);
      session.socket = socket;
      socket.binaryType = 'arraybuffer';
      socket.onopen = () => {
        if (call === session) socket.send(JSON.stringify({type: 'start', token, botName: session.botName, ...page}));
      };
      socket.onerror = () => finish(session, '连不上语音网关。请确认服务已部署并支持 WebSocket。', true);
      socket.onclose = () => finish(session, '语音连接已关闭。', true);
      socket.onmessage = async ({data}) => {
        if (call !== session) return;
        try {
          if (data instanceof ArrayBuffer) {
            if (session.ready) play(session, data);
            return;
          }
          const message = JSON.parse(data);
          switch (message.type) {
            case 'ready':
              if (session.ready) return;
              session.ready = true;
              clearTimeout(session.timer);
              status.textContent = '已连线，正在请求麦克风权限…';
              await attachMic(session);
              break;
            case 'interrupt':
              clearPlayback(session);
              reportState(session.stream ? 'listening' : 'connecting');
              break;
            case 'error':
              finish(session, clip(message.message, 200) || '实时语音服务返回了错误。', true);
              break;
          }
        } catch (error) { finish(session, failureText(error), true); }
      };
    } catch (error) { finish(session, failureText(error), true); }
  }

  function updatePadLabel() {
    if (!ptt) return;
    pad.setAttribute('aria-label', preferences.name + (voiceEnabled ? '，按住说话，轻点展开操作，可拖动' : '，麦克风已关闭，轻点展开操作，可拖动'));
  }
  function closePreparedAudio() {
    const prepared = preparedAudio;
    preparedAudio = null;
    if (prepared && prepared.audio !== call?.audio && prepared.audio.state !== 'closed') prepared.audio.close().catch(() => {});
  }
  function preparePttAudio() {
    if (!voiceEnabled || problem()) return;
    // Recreate under user activation, so a rename takes effect on the very next
    // utterance without losing Safari's permission to play the response.
    if (call?.ptt && call.botName !== preferences.name) finish(call, '昵称已更新。');
    if (call?.ptt && (!call.turn || call.turn.endSent)) {
      call.audio.resume().catch(error => { if (call) status.textContent = failureText(error); });
      return;
    }
    if (preparedAudio?.audio.state==='closed') preparedAudio=null;
    if (preparedAudio) {
      const prepared=preparedAudio;
      prepared.resumed=prepared.audio.resume().catch(error=>{prepared.error=error;});
      return;
    }
    try {
      const audio = new AudioEngine({latencyHint:'interactive'});
      const prepared = {audio, error:null, resumed:null};
      prepared.resumed = audio.resume().catch(error => { prepared.error = error; });
      preparedAudio = prepared;
    } catch (error) { status.textContent = failureText(error); }
  }
  function pttState(session) {
    if (session.turn?.held) return session.turn.captured ? 'listening' : 'connecting';
    if (session.playing.size) return 'speaking';
    return session.awaitingReply && !session.responseDone ? 'connecting' : 'idle';
  }
  function stopPttMic(session) {
    clearTimeout(session.captureTimer);
    if (session.processor) {
      session.processor.port.onmessage = null;
      session.processor.onprocessorerror = null;
      session.processor.port.close();
      session.processor.disconnect();
      session.processor = null;
    }
    session.source?.disconnect(); session.source = null;
    session.silent?.disconnect(); session.silent = null;
    for (const track of session.stream?.getTracks() || []) { track.onended = null; track.stop(); }
    session.stream = null;
    document.body.classList.remove('live');
  }
  function flushPttReply(session) {
    if (call !== session || session.turn?.held) return;
    const pending = session.replyQueue;
    session.replyQueue = []; session.replyBytes = 0;
    for (const bytes of pending) play(session, bytes);
    if (!session.playing.size) reportState(pttState(session));
  }
  function receivePttAudio(session, bytes) {
    if (!session.ready) return;
    if (localVoiceDebug && session.voiceCounters) session.voiceCounters.receivedReplyBytes += bytes.byteLength;
    if (session.turn?.held) {
      session.replyBytes += bytes.byteLength;
      if (session.replyBytes > 24000 * 2 * 20) throw new Error('待播放语音过长，请松手后重新说话。');
      session.replyQueue.push(bytes);
    } else play(session, bytes);
  }
  function pumpPttAudio(session) {
    if (call !== session || !session.ready || session.pumpTimer || !session.turn) return;
    const turn = session.turn;
    if (turn.cancelled || turn.endSent || !turn.contextReady) return;
    const socket = session.socket;
    if (socket?.readyState !== WebSocket.OPEN) return;
    try {
      if (turn.queue.length) {
        if (socket.bufferedAmount > 64000) throw new Error('网络上传积压，请重新说话。');
        if (!turn.started) {
          socket.send(JSON.stringify({type:'input-start'}));
          turn.started = true;
        }
        socket.send(turn.queue.shift());
        turn.sent++;
        // Pace buffered microphone frames at their capture rate. A slow handshake
        // never turns into a burst that exceeds the gateway's audio rate budget.
        session.pumpTimer = setTimeout(() => {
          session.pumpTimer = 0;
          pumpPttAudio(session);
        }, 20);
      } else if (!turn.held && turn.captureDone) {
        turn.endSent = true;
        if (turn.started) {
          socket.send(JSON.stringify({type:'input-end'}));
          session.awaitingReply = true;
          flushPttReply(session);
        } else finish(session, '未收到语音，请重新按住说话。');
      }
    } catch (error) { finish(session, failureText(error), true); }
  }
  async function acquirePttMic(session, turn) {
    let stream;
    if (localVoiceDebug) session.voiceCounters.micState = 'requesting';
    try {
      // Permission is requested only after the hold threshold. Releasing while
      // the permission sheet is open invalidates this turn before it can record.
      syncAudioSession();
      stream = await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true},video:false});
      if (localVoiceDebug) session.voiceCounters.micState = 'granted';
      if (call !== session || session.turn !== turn || !turn.held || turn.cancelled) {
        stream.getTracks().forEach(track => track.stop());
        syncAudioSession();
        if (localVoiceDebug) debugLastSession = debugSessionSnapshot(session);
        if (['empty-release','gesture-cancelled'].includes(session.finishReason) && turn.gestureId === gestureSequence &&
            voiceEnabled && !document.hidden && !call) {
          reportNotice('麦克风已允许，再按住说话。', 'info');
        }
        return;
      }
      session.stream = stream;
      syncAudioSession();
      for (const track of stream.getAudioTracks()) track.onended = () => finish(session, '麦克风已断开。', true);
      // getUserMedia can interrupt an already unlocked context on mobile.
      // Resume after permission too, and never wait silently for audio startup.
      let startupTimer;
      try {
        await Promise.race([
          session.audio.resume(),
          new Promise((_,reject)=>{startupTimer=setTimeout(()=>reject(new Error('轻点 BOT 一次启用声音，再按住说话。')),1800);})
        ]);
      } finally {clearTimeout(startupTimer);}
      await session.workletReady;
      if (call !== session || session.turn !== turn || !turn.held || turn.cancelled) {
        stream.getTracks().forEach(track => { track.onended = null; track.stop(); });
        syncAudioSession();
        return;
      }
      session.source = session.audio.createMediaStreamSource(stream);
      session.processor = new AudioWorkletNode(session.audio, 'momo-recorder', {channelCount:1,channelCountMode:'explicit',outputChannelCount:[1]});
      session.processor.onprocessorerror = () => finish(session, '音频采集已中断，请重新说话。', true);
      session.processor.port.onmessage = ({data}) => {
        if (call !== session || session.turn !== turn || !turn.held || turn.cancelled) return;
        if (!(data instanceof ArrayBuffer) || data.byteLength !== 640) { finish(session, '音频采集格式异常。', true); return; }
        turn.captured=(turn.captured||0)+1;
        if(turn.captured===1){
          clearTimeout(session.captureTimer);
          reportState('listening');
          reportNotice('收音中，松手发送。','info');
        }
        debugCapture(session, data);
        if (turn.queue.length >= 1000) { finish(session, '连接较慢，请松手后重新说话。', true); return; }
        turn.queue.push(data);
        pumpPttAudio(session);
      };
      session.silent = session.audio.createGain(); session.silent.gain.value = 0;
      session.source.connect(session.processor).connect(session.silent).connect(session.audio.destination);
      document.body.classList.add('live');
      session.captureTimer=setTimeout(()=>{
        if(call===session&&session.turn===turn&&turn.held&&!turn.captured)
          finish(session,'麦克风已允许，但没有收到音频。请轻点 BOT 后再按住。',true);
      },1800);
    } catch (error) {
      if (localVoiceDebug && session.voiceCounters.micState === 'requesting') {
        session.voiceCounters.micState = 'rejected';
        session.voiceCounters.micError = ['NotAllowedError','SecurityError','NotFoundError','NotReadableError','AbortError','InvalidStateError'].includes(error?.name) ? error.name : 'Error';
      }
      stream?.getTracks().forEach(track => { track.onended = null; track.stop(); });
      syncAudioSession();
      if (localVoiceDebug && call !== session) debugLastSession = debugSessionSnapshot(session);
      if (call === session && session.turn === turn && turn.held) finish(session, failureText(error), true);
    }
  }
  async function connectPttSession(session, token, pagePromise) {
    try {
      const [page] = await Promise.all([pagePromise, session.workletReady]);
      if (call !== session) return;
      // The preparation deadline ends here. Network and provider readiness
      // have separate budgets; a slow open must not consume the ready budget.
      clearTimeout(session.timer); session.timer = 0;
      session.contextIdentity = contextIdentity(page);
      const url = new URL('/realtime', apiOrigin);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      session.connectAttempt = 0;
      const retryable = message => [
        '语音连接超时，请稍后重试。', '语音连接已关闭。',
        '语音连接中断。', '连接语音服务失败，请稍后重试。'
      ].includes(message);
      function startAttempt() {
        if (call !== session || session.ready || session.turn?.cancelled) return;
        const attempt = ++session.connectAttempt;
        let socket;
        try { socket = new WebSocket(url); }
        catch (error) { finish(session, failureText(error), true); return; }
        session.socket = socket;
        socket.binaryType = 'arraybuffer';
        const current = () => call === session && session.socket === socket && session.connectAttempt === attempt;
        function detachSocket() {
          socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
          try { socket.close(); } catch {}
        }
        function connectionFailed(message, canRetry = true) {
          if (!current()) return;
          clearTimeout(session.connectTimer); session.connectTimer = 0;
          if (canRetry && !session.ready && !session.turn?.started && attempt === 1 && !session.turn?.cancelled) {
            detachSocket();
            reportState('connecting');
            reportNotice('连接没成功，正在重试…', 'info');
            startAttempt();
          } else finish(session, message, true);
        }
        session.connectTimer = setTimeout(() => connectionFailed('语音网络连接超时。'), 12000);
        socket.onopen = () => {
          if (!current()) return;
          clearTimeout(session.connectTimer);
          // The gateway allows 15s for the provider and 10s for page context.
          // Never tear down an open, healthy connection after only 5 seconds.
          session.connectTimer = setTimeout(() => connectionFailed('语音服务准备超时。'), 28000);
          try { socket.send(JSON.stringify({type:'start',mode:'push-to-talk',token,botName:session.botName,...page})); }
          catch { connectionFailed('连接语音服务失败，请稍后重试。'); }
        };
        socket.onerror = () => connectionFailed('连接语音服务失败，请稍后重试。');
        socket.onclose = () => connectionFailed('语音连接已关闭。');
        socket.onmessage = ({data}) => {
          if (!current()) return;
          try {
            if (data instanceof ArrayBuffer) { receivePttAudio(session, data); return; }
            const message = JSON.parse(data);
            if (message.type === 'ready') {
              if (session.ready) return;
              session.ready = true;
              if (session.turn) session.turn.contextReady = true;
              clearTimeout(session.timer); clearTimeout(session.connectTimer); session.connectTimer = 0;
              pumpPttAudio(session);
              reportState(pttState(session));
            } else if (message.type === 'context-updated') {
              if (session.turn?.contextRequestId === message.requestId) {
                clearTimeout(session.contextTimer); session.turn.contextReady = true; pumpPttAudio(session);
              }
            } else if (message.type === 'media-request') {
              requestMediaForTurn(session,socket,message);
            } else if (message.type === 'media-cancel') {
              if(mediaJob?.requestId===message.requestId)cancelMediaJob();
            } else if (message.type === 'media-route-state') {
              if(message.routing&&typeof message.routing==='object')mediaRouting=message.routing;
            } else if (message.type === 'media-discussion') {
              mediaMemory?.rememberDiscussion(message);
              if(mediaRouting.lastSourceId===message.sourceId)mediaRouting={...mediaRouting,lastQuestion:message.question,lastAnswer:message.answer};
            } else if (message.type === 'transcript' && message.role === 'user' && message.final) {
              tellCaller('momo-voice-user-utterance',{text:clip(message.text,400)});
            } else if (message.type === 'interrupt') {
              clearPlayback(session); session.responseDone = false;
              reportState(pttState(session));
            } else if (message.type === 'response-done') {
              session.responseDone = true;
              syncAudioSession();
              if (!session.playing.size && !session.turn?.held) reportState(pttState(session));
            } else if (message.type === 'error') {
              const messageText = clip(message.message,200) || '语音服务暂不可用。';
              connectionFailed(messageText, retryable(messageText));
            }
          } catch (error) { finish(session, failureText(error), true); }
        };
      }
      startAttempt();
    } catch (error) { if (call === session) finish(session, failureText(error), true); }
  }
  function beginPttHold(gesture) {
    if(padGesture !== gesture)return;
    if(!voiceEnabled){reportNotice('麦克风已关闭，请点旁边的麦克风图标开启。','info');return;}
    cancelMediaJob();
    const token = tokenInput.value.trim() || retainedToken;
    const unavailable = problem();
    if (!token || unavailable) {
      status.textContent = unavailable || '语音尚未激活，请重新打开完整测试链接。';
      reportState('error');
      reportNotice(status.textContent);
      return;
    }
    if (!contextReceived && expectsContext) { status.textContent = '正在连接，请重新按住说话。'; reportState('error'); reportNotice('正在读取这页内容，请稍后再按住说话（V101）。'); return; }
    let session = call;
    let newSession = false;
    if (session && (!session.ptt || (session.turn && !session.turn.endSent))) {
      finish(session, '已取消上一段输入。'); session = null;
    }
    if (!session) {
      const prepared = preparedAudio; preparedAudio = null;
      if (!prepared) { status.textContent = '声音尚未准备好，请重新按住说话。'; reportState('error'); reportNotice('声音还没准备好，请再按住试一次。'); return; }
      const audio = prepared.audio;
      session = {ptt:true,botName:preferences.name,audio,socket:null,ready:false,playing:new Set(),nextSound:0,output:null,
        turn:null,pumpTimer:0,connectTimer:0,connectAttempt:0,replyQueue:[],replyBytes:0,awaitingReply:false,responseDone:false};
      call = session; retainedToken = token; tokenInput.value = '';
      newSession = true;
      session.output = audio.createGain(); session.output.gain.value = preferences.volume; session.output.connect(audio.destination);
      session.workletReady = prepared.resumed.then(() => {
        if (prepared.error) throw prepared.error;
        if (!audio.audioWorklet) throw new Error('当前浏览器无法采集实时语音。');
        return audio.audioWorklet.addModule('./capture.js').catch(() => { throw new Error('语音采集组件加载失败。'); });
      });
      // Both connect and acquisition await this promise and handle its rejection.
      session.timer = setTimeout(() => finish(session, '语音准备超时。', true), 12000);
      setCallingUI(true); reportState('connecting');
    }
    clearPlayback(session);
    if (!newSession && session.ready && session.socket?.readyState === WebSocket.OPEN) session.socket.send(JSON.stringify({type:'response-cancel'}));
    session.awaitingReply = false; session.responseDone = false;
    const turn = {gestureId:gesture.id,cancelEpoch:cancellationEpoch,held:true,cancelled:false,captureDone:false,queue:[],started:false,sent:0,endSent:false,contextReady:false,contextRequestId:gesture.id};
    if (localVoiceDebug) { session.voiceCounters = newVoiceCounters(); debugFailure = ''; }
    session.turn = turn; gesture.session = session; gesture.turn = turn;
    reportNotice('正在开启麦克风…','info');
    acquirePttMic(session, turn);
    const pagePromise = freshContext().then(enrichContext);
    if (newSession) connectPttSession(session, token, pagePromise);
    else {
      session.contextTimer = setTimeout(() => { if (call === session && session.turn === turn && !turn.contextReady) finish(session,'读取当前内容超时，请重新说话。',true); },22000);
      pagePromise.then(page => {
        if (call !== session || session.turn !== turn || turn.cancelled) return;
        if (session.contextIdentity !== contextIdentity(page)) {
          clearTimeout(session.contextTimer);
          const previous=session.socket;
          previous.onopen=previous.onmessage=previous.onerror=previous.onclose=null;
          try {previous.send(JSON.stringify({type:'stop'}));previous.close();}catch{}
          session.ready=false;session.connectAttempt=0;
          connectPttSession(session,token,Promise.resolve(page));
          return;
        }
        session.socket.send(JSON.stringify({type:'context-update',requestId:turn.contextRequestId,...page}));
      }).catch(error => { if(call===session && session.turn===turn)finish(session,failureText(error),true); });
    }
  }
  function releasePttHold(gesture, cancelled) {
    const session = gesture.session, turn = gesture.turn;
    if (!session || call !== session || session.turn !== turn) return;
    turn.held = false; turn.captureDone = true;
    stopPttMic(session);
    if (cancelled) { turn.cancelled = true; finish(session, '已取消。',false,'gesture-cancelled'); return; }
    if (!turn.started && !turn.queue.length) { turn.releaseWithoutAudio = true; finish(session, '未收到语音，请重新按住说话。', false, 'empty-release'); return; }
    session.awaitingReply = true;
    // Tracks are already stopped. Switch category before queued/live PCM plays,
    // and resume the same unlocked context within the release gesture.
    syncAudioSession();
    session.audio.resume().catch(error => {
      if (call === session) finish(session, failureText(error), true);
    });
    pumpPttAudio(session);
    flushPttReply(session);
    reportState(pttState(session));
    if(call===session)reportNotice('正在回复…','info');
  }
  function emitPadGesture(phase, gesture) {
    if (localVoiceDebug) {
      if (phase === 'down') debugGesture = {id:gesture.id,lastPhase:phase,startedAt:performance.now(),endedAt:0,held:false,moved:false,pointerType:gesture.pointerType};
      if (debugGesture?.id === gesture.id) {
        debugGesture.lastPhase = phase; debugGesture.held = gesture.held; debugGesture.moved = gesture.moved;
        if (['up','cancel','tap'].includes(phase)) debugGesture.endedAt = performance.now();
      }
    }
    tellCaller('momo-pet-gesture', {phase,gestureId:gesture.id,dx:gesture.dx,dy:gesture.dy,
      pointerType:gesture.pointerType,held:gesture.held,moved:gesture.moved});
  }
  function beginPadGesture(event, key = '') {
    if (!event.isTrusted || padGesture) return;
    if (!key && (!event.isPrimary || event.button !== 0)) return;
    const gesture = {id:++gestureSequence,pointerId:key ? null : event.pointerId,key,
      pointerType:key ? 'keyboard' : event.pointerType,sx:event.screenX || 0,sy:event.screenY || 0,
      dx:0,dy:0,held:false,moved:false,timer:0};
    padGesture = gesture;
    if (!key) {try{pad.setPointerCapture(event.pointerId);}catch{}}
    preparePttAudio();
    emitPadGesture('down',gesture);
    gesture.timer = setTimeout(() => {
      if (padGesture !== gesture || gesture.moved || document.hidden) return;
      gesture.held = true; emitPadGesture('hold',gesture); beginPttHold(gesture);
    },300);
    event.preventDefault(); event.stopPropagation();
  }
  function endPadGesture(event, cancelled = false) {
    const gesture = padGesture;
    if (!gesture) return;
    if (event && !event.isTrusted) return;
    padGesture = null; clearTimeout(gesture.timer);
    lastPadActivation = performance.now();
    // Touch pointerup is an activation-triggering event. Do this before ending
    // an empty turn and retain the result across the next press.
    if(!cancelled&&!gesture.moved){
      const audio=call?.audio;
      if(audio)audio.resume().catch(()=>{});
      else preparePttAudio();
    }
    releasePttHold(gesture, cancelled);
    if(cancelled||gesture.moved)closePreparedAudio();
    emitPadGesture(cancelled ? 'cancel' : 'up',gesture);
    if (!cancelled && !gesture.held && !gesture.moved) emitPadGesture('tap',gesture);
    if (gesture.pointerId !== null && pad.hasPointerCapture(gesture.pointerId)) pad.releasePointerCapture(gesture.pointerId);
    event?.preventDefault(); event?.stopPropagation();
  }
  function cancelPadGesture() { cancellationEpoch++; if (padGesture) endPadGesture(null,true); closePreparedAudio(); }
  if (ptt) {
    updatePadLabel();
    pad.addEventListener('pointerdown', event => beginPadGesture(event));
    pad.addEventListener('pointermove', event => {
      const gesture = padGesture;
      if (!event.isTrusted || !gesture || gesture.pointerId !== event.pointerId || gesture.held) return;
      gesture.dx = event.screenX - gesture.sx; gesture.dy = event.screenY - gesture.sy;
      if (!Number.isFinite(gesture.dx) || !Number.isFinite(gesture.dy)) return;
      gesture.moved ||= Math.hypot(gesture.dx,gesture.dy) > (gesture.pointerType==='touch'?12:8);
      if (gesture.moved) { clearTimeout(gesture.timer); emitPadGesture('move',gesture); }
      event.preventDefault(); event.stopPropagation();
    });
    pad.addEventListener('pointerup', event => { if (padGesture?.pointerId === event.pointerId) endPadGesture(event); });
    pad.addEventListener('pointercancel', event => { if (padGesture?.pointerId === event.pointerId) endPadGesture(event,true); });
    pad.addEventListener('lostpointercapture', event => { if (padGesture?.pointerId === event.pointerId) endPadGesture(event,true); });
    pad.addEventListener('contextmenu', event => event.preventDefault());
    pad.addEventListener('touchend',event=>{
      if(!event.isTrusted||document.hidden||!voiceEnabled)return;
      if(call?.audio)call.audio.resume().catch(()=>{});
      else preparePttAudio();
    },{passive:true});
    pad.addEventListener('keydown', event => {
      if (!event.isTrusted) return;
      if (event.key === 'Escape') { cancelPadGesture(); tellCaller('momo-pet-dismiss'); event.preventDefault(); return; }
      if (![' ','Enter'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.repeat) { event.preventDefault(); return; }
      beginPadGesture(event,event.key);
    });
    pad.addEventListener('keyup', event => { if (padGesture?.key === event.key) endPadGesture(event); });
    pad.addEventListener('blur', cancelPadGesture);
    window.addEventListener('blur', cancelPadGesture);
    pad.addEventListener('click', event => {
      event.preventDefault(); event.stopPropagation();
      if (!event.isTrusted || event.detail !== 0 || performance.now() - lastPadActivation < 500 || padGesture) return;
      const gesture = {id:++gestureSequence,dx:0,dy:0,pointerType:'keyboard',held:false,moved:false};
      emitPadGesture('down',gesture); emitPadGesture('up',gesture); emitPadGesture('tap',gesture);
      lastPadActivation = performance.now();
    });
  }

  el('call-form').addEventListener('submit', event => event.preventDefault());
  el('start').addEventListener('click', begin);
  el('hangup').addEventListener('click', event => {
    if (!event.isTrusted) return;
    if (call) finish(call, '通话已结束，麦克风已释放。');
    else { setCallingUI(false); reportState('idle'); }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) mediaMemory?.stop();
    else if(voiceEnabled)mediaMemory?.resume();
    if (document.hidden && ptt) cancelPadGesture();
    if (document.hidden && call) finish(call, '离开通话页面，麦克风已释放。');
  });
  window.addEventListener('pagehide', () => {
    mediaMemory?.dispose();
    if (ptt) cancelPadGesture();
    tokenInput.value = ''; retainedToken = '';
    closePreparedAudio();
    clearTimeout(contextTimer);
    cancelContextRequest();
    if (call) finish(call, '通话已结束。');
  });
  const unavailable = problem();
  if (unavailable && !satellite) {
    el('start').disabled = true;
    tokenInput.disabled = true;
    status.textContent = unavailable;
    reportState('error');
  }
})();
