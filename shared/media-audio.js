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
