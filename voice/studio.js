'use strict';
(() => {
  const el = id => document.getElementById(id);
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
  let authPeer = null;
  let retainedToken = '';
  const mediaMemory = window.GoodBotMediaMemory?.create({getToken:() => tokenInput.value.trim() || retainedToken, notify:message => reportNotice(message,'info')});
  let mediaJob=null,mediaRouting={};
  let voiceEnabled = true, padGesture = null, gestureSequence = 0, lastPadActivation = 0;
  let preparedAudio = null, cancellationEpoch = 0;
  const AudioEngine = window.AudioContext || window.webkitAudioContext;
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
    if (/麦克风权限|未获得麦克风/.test(message)) return '请允许麦克风后再试。';
    if (/没有找到可用麦克风|麦克风正在被占用|麦克风已断开|音频采集/.test(message)) return '麦克风暂时不可用，请检查后再试。';
    if (/口令|先连接语音/.test(message)) return '请先连接语音，再按住说话。';
    if (/限流|额度|权限、额度|请求过多|语音服务拒绝/.test(message)) return '语音服务暂时不可用，请稍后再试。';
    return '连接没成功，请再按住试一次。';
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
      const height = ptt ? 52 : satellite ? 32 : Math.ceil(document.querySelector('main').getBoundingClientRect().height) + 2;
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
        stopAuthPeer();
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

  function stopAuthPeer() {
    if (!authPeer) return;
    try { authPeer.target.postMessage({type: 'momo-voice-stop', nonce: authPeer.nonce}, location.origin); } catch {}
  }
  function sendAuthContext(peer) {
    if (authPeer === peer && peer.ready && peer.context) {
      peer.target.postMessage({type: 'momo-voice-context', nonce: peer.nonce, ...peer.context}, location.origin);
      peer.context = null;
    }
  }
  function openAuthWindow() {
    if (authPeer && !authPeer.target.closed) { authPeer.target.focus(); return; }
    const popupNonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
    // Open synchronously from the real button click; credentials stay in this origin's popup.
    const target = window.open(new URL('/voice/#' + popupNonce, location.href).href, '_blank', 'popup,width=430,height=650');
    if (!target) { status.textContent = '请允许打开独立通话窗口。'; reportState('error'); return; }
    const peer = {target, nonce: popupNonce, ready: false, context: null, timer: 0};
    authPeer = peer;
    peer.timer = setInterval(() => {
      if (authPeer !== peer || !target.closed) return;
      clearInterval(peer.timer); authPeer = null;
      if (!call) { setCallingUI(false); if (voiceState !== 'error') reportState('idle'); }
    }, 800);
    freshContext().then(page => {
      if (authPeer !== peer) return;
      peer.context = page; sendAuthContext(peer);
    }).catch(error => {
      if (authPeer === peer && error.name !== 'AbortError') { status.textContent = error.message; reportState('error'); }
    });
  }
  window.addEventListener('message', event => {
    const peer = authPeer, data = event.data;
    if (!peer || event.source !== peer.target || event.origin !== location.origin || data?.nonce !== peer.nonce) return;
    if (data.type === 'momo-voice-ready') {
      peer.ready = true; sendAuthContext(peer);
    } else if (data.type === 'momo-voice-context-request') {
      freshContext().then(page => {
        if (authPeer !== peer) return;
        peer.context = page; sendAuthContext(peer);
      }).catch(error => {
        if (authPeer === peer && error.name !== 'AbortError') { status.textContent = error.message; reportState('error'); }
      });
    } else if (data.type === 'momo-voice-state' && states.has(data.state) && !call) {
      setCallingUI(['connecting', 'listening', 'speaking'].includes(data.state));
      if (data.state !== 'idle' || voiceState !== 'error') reportState(data.state);
    }
  });

  function problem() {
    if (location.hostname.endsWith('.github.io') || location.hostname === 'github.io') {
      return '这个地址用于预览。请从部署好的语音网关进入通话。';
    }
    if (!window.isSecureContext) return '使用麦克风需要 HTTPS，或本机 localhost。';
    if (!AudioEngine || !window.AudioWorkletNode || !navigator.mediaDevices?.getUserMedia) {
      return '当前浏览器无法采集实时语音。可以用系统浏览器打开通话页。';
    }
    const policy = document.permissionsPolicy || document.featurePolicy;
    if (policy?.allowsFeature && !policy.allowsFeature('microphone')) {
      return '这篇网页限制了内嵌麦克风。请在独立窗口打开通话页。';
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
    if (session.audio.state !== 'closed') session.audio.close().catch(() => {});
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
    else if (reason === 'empty-release') reportNotice('没有录到声音，请按住说完再松手。', 'info');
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
      if (call === session && !session.playing.size) reportState(session.ptt ? pttState(session) : session.stream ? 'listening' : 'connecting');
    };
    const startAt = Math.max(session.nextSound, audio.currentTime + .018);
    node.start(startAt);
    if (localVoiceDebug && session.voiceCounters) session.voiceCounters.playbackScheduled++;
    session.playing.add(node);
    session.nextSound = startAt + sound.duration;
    reportState('speaking');
  }

  async function attachMic(session) {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {channelCount: 1, echoCancellation: true, noiseSuppression: true},
      video: false
    });
    if (call !== session) { stream.getTracks().forEach(track => track.stop()); return; }
    session.stream = stream;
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
      return '未获得麦克风权限。可以允许浏览器使用麦克风；网页内受限时请用独立窗口。';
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
    if (satellite && (!token || unavailable)) { openAuthWindow(); return; }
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
      const url = new URL('/realtime', location.href);
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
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
    if (preparedAudio) return;
    try {
      const audio = new AudioEngine({latencyHint:'interactive'});
      const prepared = {audio, error:null, resumed:null};
      prepared.resumed = audio.resume().catch(error => { prepared.error = error; });
      preparedAudio = prepared;
    } catch (error) { status.textContent = failureText(error); }
  }
  function pttState(session) {
    if (session.turn?.held && session.stream) return 'listening';
    if (session.playing.size) return 'speaking';
    return session.awaitingReply && !session.responseDone ? 'connecting' : 'idle';
  }
  function stopPttMic(session) {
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
      stream = await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true},video:false});
      if (localVoiceDebug) session.voiceCounters.micState = 'granted';
      if (call !== session || session.turn !== turn || !turn.held || turn.cancelled) {
        stream.getTracks().forEach(track => track.stop());
        if (localVoiceDebug) debugLastSession = debugSessionSnapshot(session);
        if (session.finishReason === 'empty-release' && turn.releaseWithoutAudio &&
            turn.cancelEpoch === cancellationEpoch && turn.gestureId === gestureSequence &&
            voiceEnabled && !document.hidden && !call) {
          reportNotice('麦克风已允许，再按住说话。', 'info');
        }
        return;
      }
      session.stream = stream;
      for (const track of stream.getAudioTracks()) track.onended = () => finish(session, '麦克风已断开。', true);
      await session.workletReady;
      if (call !== session || session.turn !== turn || !turn.held || turn.cancelled) {
        stream.getTracks().forEach(track => { track.onended = null; track.stop(); });
        return;
      }
      session.source = session.audio.createMediaStreamSource(stream);
      session.processor = new AudioWorkletNode(session.audio, 'momo-recorder', {channelCount:1,channelCountMode:'explicit',outputChannelCount:[1]});
      session.processor.onprocessorerror = () => finish(session, '音频采集已中断，请重新说话。', true);
      session.processor.port.onmessage = ({data}) => {
        if (call !== session || session.turn !== turn || !turn.held || turn.cancelled) return;
        if (!(data instanceof ArrayBuffer) || data.byteLength !== 640) { finish(session, '音频采集格式异常。', true); return; }
        debugCapture(session, data);
        if (turn.queue.length >= 1000) { finish(session, '连接较慢，请松手后重新说话。', true); return; }
        turn.queue.push(data);
        pumpPttAudio(session);
      };
      session.silent = session.audio.createGain(); session.silent.gain.value = 0;
      session.source.connect(session.processor).connect(session.silent).connect(session.audio.destination);
      document.body.classList.add('live');
      reportState('listening');
    } catch (error) {
      if (localVoiceDebug && session.voiceCounters.micState === 'requesting') {
        session.voiceCounters.micState = 'rejected';
        session.voiceCounters.micError = ['NotAllowedError','SecurityError','NotFoundError','NotReadableError','AbortError','InvalidStateError'].includes(error?.name) ? error.name : 'Error';
      }
      stream?.getTracks().forEach(track => { track.onended = null; track.stop(); });
      if (localVoiceDebug && call !== session) debugLastSession = debugSessionSnapshot(session);
      if (call === session && session.turn === turn && turn.held) finish(session, failureText(error), true);
    }
  }
  async function connectPttSession(session, token, pagePromise) {
    try {
      const [page] = await Promise.all([pagePromise, session.workletReady]);
      if (call !== session) return;
      session.contextIdentity = contextIdentity(page);
      const url = new URL('/realtime', location.href);
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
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
        session.connectTimer = setTimeout(() => connectionFailed('语音连接超时，请稍后重试。'), attempt === 1 ? 5000 : 12000);
        socket.onopen = () => {
          if (current()) socket.send(JSON.stringify({type:'start',mode:'push-to-talk',token,botName:session.botName,...page}));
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
    if (!voiceEnabled || padGesture !== gesture) return;
    cancelMediaJob();
    const token = tokenInput.value.trim() || retainedToken;
    const unavailable = problem();
    if (!token || unavailable) {
      gesture.needsAuth = true;
      status.textContent = unavailable || '请先连接语音。';
      reportState('error');
      reportNotice(failureNotice(status.textContent));
      return;
    }
    if (!contextReceived && expectsContext) { status.textContent = '正在连接，请重新按住说话。'; reportState('error'); reportNotice('连接没成功，请再按住试一次。'); return; }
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
        return audio.audioWorklet.addModule('./capture.js');
      });
      // Both connect and acquisition await this promise and handle its rejection.
      session.timer = setTimeout(() => finish(session, '连接超时，请稍后重试。', true), 30000);
      setCallingUI(true); reportState('connecting');
    }
    clearPlayback(session);
    if (!newSession && session.ready && session.socket?.readyState === WebSocket.OPEN) session.socket.send(JSON.stringify({type:'response-cancel'}));
    session.awaitingReply = false; session.responseDone = false;
    const turn = {gestureId:gesture.id,cancelEpoch:cancellationEpoch,held:true,cancelled:false,captureDone:false,queue:[],started:false,sent:0,endSent:false,contextReady:false,contextRequestId:gesture.id};
    if (localVoiceDebug) { session.voiceCounters = newVoiceCounters(); debugFailure = ''; }
    session.turn = turn; gesture.session = session; gesture.turn = turn;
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
          session.timer=setTimeout(()=>finish(session,'连接超时，请重新说话。',true),20000);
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
    if (cancelled) { turn.cancelled = true; finish(session, '已取消。'); return; }
    if (!turn.started && !turn.queue.length) { turn.releaseWithoutAudio = true; finish(session, '未收到语音，请重新按住说话。', false, 'empty-release'); return; }
    session.awaitingReply = true;
    pumpPttAudio(session);
    flushPttReply(session);
    reportState(pttState(session));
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
      dx:0,dy:0,held:false,moved:false,timer:0,needsAuth:false};
    padGesture = gesture;
    if (!key) pad.setPointerCapture(event.pointerId);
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
    releasePttHold(gesture, cancelled);
    closePreparedAudio();
    emitPadGesture(cancelled ? 'cancel' : 'up',gesture);
    if (!cancelled && !gesture.held && !gesture.moved) emitPadGesture('tap',gesture);
    if (gesture.pointerId !== null && pad.hasPointerCapture(gesture.pointerId)) pad.releasePointerCapture(gesture.pointerId);
    // This fallback runs on the real pointer/keyboard release, never a timer or
    // parent message, so browsers can grant the popup user activation.
    if (!cancelled && gesture.needsAuth && event?.isTrusted) openAuthWindow();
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
      gesture.moved ||= Math.abs(gesture.dx) + Math.abs(gesture.dy) > 8;
      if (gesture.moved) { clearTimeout(gesture.timer); emitPadGesture('move',gesture); }
      event.preventDefault(); event.stopPropagation();
    });
    pad.addEventListener('pointerup', event => { if (padGesture?.pointerId === event.pointerId) endPadGesture(event); });
    pad.addEventListener('pointercancel', event => { if (padGesture?.pointerId === event.pointerId) endPadGesture(event,true); });
    pad.addEventListener('lostpointercapture', event => { if (padGesture?.pointerId === event.pointerId) endPadGesture(event,true); });
    pad.addEventListener('contextmenu', event => event.preventDefault());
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
    else { stopAuthPeer(); setCallingUI(false); reportState('idle'); }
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
    stopAuthPeer();
    if (authPeer) { clearInterval(authPeer.timer); authPeer = null; }
  });
  const unavailable = problem();
  if (unavailable && !satellite) {
    el('start').disabled = true;
    tokenInput.disabled = true;
    status.textContent = unavailable;
    reportState('error');
  }
})();
