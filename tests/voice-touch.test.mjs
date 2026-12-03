import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../voice/studio.js',import.meta.url),'utf8');
const flush=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
function harness({deferMic=false,audioSession="supported",socketOpenDelay=0,serverReadyDelay=0,autoReady=true,workletError=null,replyToContextRequest=true}={}){
 const h={now:0,active:false,audios:[],processors:[],streams:[],messages:[],sent:[],micRequests:0,sockets:[],sounds:[],routeEvents:[],grants:[]};
 let audioMode="auto";
 const liveTracks=()=>h.streams.filter(stream=>stream.granted).flatMap(stream=>stream.getAudioTracks()).filter(track=>track.readyState==="live").map(track=>track.id);
 h.audioMode=()=>audioMode;
 const timers=new Map();let timerID=0;
 const later=(fn,ms=0)=>{timers.set(++timerID,{fn,at:h.now+ms});return timerID;};
 h.advance=async ms=>{const end=h.now+ms;while(true){const item=[...timers].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!item)break;timers.delete(item[0]);h.now=item[1].at;item[1].fn();await flush();}h.now=end;await flush();};
 class Hub{constructor(){this.events=new Map();}addEventListener(k,f){if(!this.events.has(k))this.events.set(k,[]);this.events.get(k).push(f);}emit(k,e={}){for(const f of this.events.get(k)||[])f(e);}}
 class Element extends Hub{constructor(){super();this.value='';this.dataset={};this.attrs={};this.classList={add(){},remove(){}};}setAttribute(k,v){this.attrs[k]=v;}getAttribute(k){return this.attrs[k];}setPointerCapture(id){this.capture=id;}hasPointerCapture(id){return this.capture===id;}releasePointerCapture(){this.capture=null;}getBoundingClientRect(){return{height:52};}focus(){}reportValidity(){}}
 const elements=new Map();const el=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id);};
 const document=new Hub();document.hidden=false;document.documentElement=new Element();document.body=new Element();document.getElementById=el;document.querySelector=()=>el('main');document.permissionsPolicy={allowsFeature:()=>true};
 const window=new Hub();window.isSecureContext=true;window.GOOD_BOT_CONFIG={voiceOrigin:'https://voice.example'};
 window.GoodBotState={getPreferences:()=>({name:'good bot',color:'#000000',volume:.8,haptics:false}),subscribe(){},savePreferences(){}};
 const nonce='a'.repeat(32),origin='https://product.example';
 h.message=data=>window.emit('message',{source:parent,origin,data:{nonce,...data}});
 const parent={postMessage(data){h.messages.push(data);if(data.type==='momo-voice-ready'||(data.type==='momo-voice-context-request'&&replyToContextRequest))queueMicrotask(()=>h.message({type:'momo-voice-context',title:'Article',article:'A readable article.'}));}};window.parent=parent;
 const node=()=>({connect(target){return target;},disconnect(){},gain:{value:1}});
 class AudioContext{
  constructor(){this.state='suspended';this.waiters=[];this.destination=node();this.audioWorklet={addModule:async()=>{if(workletError)throw new Error(workletError);}};h.audios.push(this);}
  resume(){if(h.active||this.unlocked){this.unlocked=true;this.state='running';this.waiters.splice(0).forEach(r=>r());return Promise.resolve();}return new Promise(r=>this.waiters.push(r));}
  close(){this.state='closed';this.waiters.splice(0).forEach(r=>r());return Promise.resolve();}
  createGain(){return node();}createMediaStreamSource(){return node();}
  get currentTime(){return h.now/1000;}
  createBuffer(channels,frames,rate){const data=new Float32Array(frames);return{duration:frames/rate,getChannelData:()=>data};}
  createBufferSource(){const sound={...node(),started:false,ended:false,stopped:false,
    start(){this.started=true;h.routeEvents.push({type:'play-start',mode:audioMode,liveTracks:liveTracks()});},
    stop(){this.stopped=true;},
    end(){if(this.ended||this.stopped)return;this.ended=true;this.onended?.();}
   };h.sounds.push(sound);return sound;}
 }
 class Worklet{constructor(){this.port={close(){}};h.processors.push(this);}connect(target){return target;}disconnect(){}}
 class Socket{
  static OPEN=1;constructor(){this.readyState=0;this.bufferedAmount=0;h.sockets.push(this);const open=()=>{if(this.readyState===3)return;this.readyState=1;this.openedAt=h.now;this.onopen?.();};if(socketOpenDelay)later(open,socketOpenDelay);else queueMicrotask(open);}
  send(data){assert.equal(this.readyState,1,'send requires an open socket');h.sent.push(data);if(typeof data!=='string')return;const message=JSON.parse(data);if(message.type==='start'&&autoReady){const ready=()=>{if(this.readyState===1)this.onmessage?.({data:JSON.stringify({type:'ready'})});};if(serverReadyDelay)later(ready,serverReadyDelay);else queueMicrotask(ready);}if(message.type==='context-update')queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({type:'context-updated',requestId:message.requestId})}));}
  close(){this.readyState=3;this.closedAt=h.now;}
 }
 window.AudioContext=AudioContext;window.AudioWorkletNode=Worklet;
 h.grant=(index=h.grants.length-1)=>h.grants[index]?.();
 const navigator={mediaDevices:{getUserMedia(){
  const id=++h.micRequests;h.routeEvents.push({type:'mic-request',mode:audioMode,id});
  const track={id,readyState:'live',stop(){if(this.readyState==='ended')return;this.readyState='ended';h.routeEvents.push({type:'track-stop',mode:audioMode,id});}};
  const stream={granted:!deferMic,getTracks:()=>[track],getAudioTracks:()=>[track]};h.streams.push(stream);
  return deferMic?new Promise(resolve=>{h.grants.push(()=>{stream.granted=true;resolve(stream);});}):Promise.resolve(stream);
 }}};
 if(audioSession!=='missing')navigator.audioSession={get type(){return audioMode;},set type(value){
  h.routeEvents.push({type:'audio-mode',mode:value,liveTracks:liveTracks(),rejected:audioSession==='throws'});
  if(audioSession==='throws')throw new Error('AudioSession unavailable');audioMode=value;
 }};
 h.context=vm.createContext({window,document,navigator,location:new URL(origin+'/voice/?compact=1&satellite=1&ptt=1#'+nonce),URL,URLSearchParams,DOMException,AudioWorkletNode:Worklet,WebSocket:Socket,ResizeObserver:class{observe(){}},setTimeout:later,clearTimeout:id=>timers.delete(id),performance:{now:()=>h.now}});
 el('trial-token').value='test-trial-token-0123456789';
 vm.runInContext(source,h.context);
 h.document=document;h.el=el;
 h.pointer=async(type,fields={})=>{h.active=type==='pointerup';el('ptt-pad').emit(type,{isTrusted:true,isPrimary:true,button:0,pointerId:1,pointerType:'touch',screenX:0,screenY:0,preventDefault(){},stopPropagation(){},...fields});h.active=false;await flush();};
 h.frame=async()=>{h.processors.at(-1).port.onmessage?.({data:vm.runInContext('new ArrayBuffer(640)',h.context)});await flush();};
 h.state=()=>document.documentElement.dataset.voiceState;
 h.notices=()=>h.messages.filter(m=>m.type==='momo-voice-notice').map(m=>m.message);
 h.blur=async()=>{window.emit('blur');await flush();};
 h.hide=async()=>{document.hidden=true;document.emit('visibilitychange');await flush();};
 h.receive=async message=>{h.sockets.at(-1).onmessage?.({data:JSON.stringify(message)});await flush();};
 h.reply=async(bytes=4800)=>{h.sockets.at(-1).onmessage?.({data:vm.runInContext(`new ArrayBuffer(${bytes})`,h.context)});await flush();};
 h.endReply=async(index=0)=>{h.sounds[index].end();await flush();};
 return h;
}
test('touch tap unlocks audio without opening microphone; next hold captures and sends',async()=>{
 const h=harness();await flush();await h.pointer('pointerdown');await h.pointer('pointerup');
 assert.equal(h.micRequests,0);assert.equal(h.audios[0].state,'running');
 await h.pointer('pointerdown');await h.advance(300);
 assert.equal(h.audios.length,1);assert.equal(h.micRequests,1);assert.equal(h.processors.length,1);
 assert.notEqual(h.state(),'listening','permission alone must not claim capture');
 await h.frame();assert.equal(h.state(),'listening');assert.ok(h.notices().includes('收音中，松手发送。'));
 await h.pointer('pointerup');await h.advance(50);
 assert.equal(h.streams[0].getAudioTracks()[0].readyState,'ended');
 assert.ok(h.sent.some(x=>typeof x!=='string'&&x.byteLength===640));
 assert.ok(h.sent.some(x=>typeof x==='string'&&JSON.parse(x).type==='input-end'));
});
test('first hold before touch activation can recover on release without closing unlocked audio',async()=>{
 const h=harness();await flush();await h.pointer('pointerdown');await h.advance(300);
 assert.equal(h.audios[0].state,'suspended');assert.equal(h.processors.length,0);
 await h.pointer('pointerup');assert.equal(h.audios[0].state,'running');
 await h.pointer('pointerdown');await h.advance(300);assert.equal(h.audios.length,1);assert.equal(h.processors.length,1);
 await h.frame();assert.equal(h.state(),'listening');
});
test('permission granted after a blur never records until a new hold',async()=>{
 const h=harness({deferMic:true});await flush();await h.pointer('pointerdown');await h.advance(300);
 await h.blur();h.grant();await flush();
 assert.equal(h.streams[0].getAudioTracks()[0].readyState,'ended');assert.equal(h.processors.length,0);
 assert.ok(h.notices().includes('麦克风已允许，再按住说话。'));
});
test('small finger movement does not turn a stationary hold into drag',async()=>{
 const h=harness();await flush();await h.pointer('pointerdown');await h.pointer('pointerup');await h.pointer('pointerdown');
 await h.pointer('pointermove',{screenX:7,screenY:5});await h.advance(300);assert.equal(h.micRequests,1);
});
test('no audio frames produces an actionable error and releases the microphone',async()=>{
 const h=harness();await flush();await h.pointer('pointerdown');await h.pointer('pointerup');await h.pointer('pointerdown');await h.advance(300);await h.advance(1800);
 assert.equal(h.state(),'error');assert.equal(h.streams[0].getAudioTracks()[0].readyState,'ended');
 assert.ok(h.notices().some(n=>n.includes('没有收到音频')));
});
test('a muted pet explains why holding does not record',async()=>{
 const h=harness();await flush();h.message({type:'momo-voice-enabled',enabled:false});await h.pointer('pointerdown');await h.advance(300);
 assert.equal(h.micRequests,0);assert.ok(h.notices().some(n=>n.includes('麦克风已关闭')));
});

// AudioSession expresses recording/playback intent; these tests cannot assert
// the physical speaker route chosen by iOS or override a connected headset.
async function unlockedHold(h){
 await flush();await h.pointer('pointerdown');await h.pointer('pointerup');
 await h.pointer('pointerdown');await h.advance(300);
}
async function sentTurn(h){
 await unlockedHold(h);await h.frame();await h.pointer('pointerup');await h.advance(50);
}
test('release stops every microphone track before playback mode and the first reply',async()=>{
 const h=harness();await unlockedHold(h);assert.equal(h.audioMode(),'play-and-record');
 await h.frame();await h.reply();assert.equal(h.sounds.length,0,'reply received during a hold must wait');
 await h.pointer('pointerup');await h.advance(50);
 const stopped=h.routeEvents.findIndex(event=>event.type==='track-stop');
 const playback=h.routeEvents.findIndex(event=>event.type==='audio-mode'&&event.mode==='playback');
 const firstSound=h.routeEvents.find(event=>event.type==='play-start');
 assert.ok(stopped>=0&&playback>stopped,'playback routing starts only after the microphone is stopped');
 assert.deepEqual(h.routeEvents[playback].liveTracks,[]);
 assert.equal(firstSound?.mode,'playback');assert.deepEqual(firstSound.liveTracks,[]);
 assert.equal(h.audios.length,1,'preserve the unlocked AudioContext');
});
test('response-done keeps playback until the last scheduled audio chunk ends',async()=>{
 const h=harness();await sentTurn(h);await h.reply();await h.reply();await h.receive({type:'response-done'});
 assert.equal(h.sounds.length,2);assert.equal(h.audioMode(),'playback');
 await h.endReply(0);assert.equal(h.audioMode(),'playback','the second chunk is still audible');
 await h.endReply(1);assert.equal(h.audioMode(),'auto');
});
test('a new hold leaves playback before acquiring the microphone again',async()=>{
 const h=harness();await sentTurn(h);await h.reply();assert.equal(h.audioMode(),'playback');
 await h.pointer('pointerdown');await h.advance(300);
 const requests=h.routeEvents.filter(event=>event.type==='mic-request');
 assert.equal(requests.length,2);assert.equal(requests[1].mode,'auto');
 assert.equal(h.audioMode(),'play-and-record');assert.equal(h.audios.length,1);
 await h.frame();assert.equal(h.state(),'listening');
});
test('a stale microphone permission result cannot change the active turn audio mode',async()=>{
 const h=harness({deferMic:true});await unlockedHold(h);assert.equal(h.micRequests,1);
 await h.pointer('pointerup');
 await h.pointer('pointerdown');await h.advance(300);assert.equal(h.micRequests,2);
 h.grant(1);await flush();assert.equal(h.audioMode(),'play-and-record');
 h.grant(0);await flush();
 assert.equal(h.streams[0].getAudioTracks()[0].readyState,'ended');
 assert.equal(h.streams[1].getAudioTracks()[0].readyState,'live');
 assert.equal(h.audioMode(),'play-and-record');await h.frame();assert.equal(h.state(),'listening');
});
test('cancelling a held recording restores automatic audio routing',async()=>{
 const h=harness();await unlockedHold(h);await h.frame();assert.equal(h.audioMode(),'play-and-record');
 await h.pointer('pointercancel');
 assert.equal(h.audioMode(),'auto');assert.equal(h.streams[0].getAudioTracks()[0].readyState,'ended');
});
test('hiding the page stops a reply and restores automatic audio routing',async()=>{
 const h=harness();await sentTurn(h);await h.reply();assert.equal(h.audioMode(),'playback');
 await h.hide();assert.equal(h.audioMode(),'auto');assert.equal(h.sounds[0].stopped,true);
});
for(const audioSession of ['missing','throws'])test(`recording and reply still work when AudioSession is ${audioSession}`,async()=>{
 const h=harness({audioSession});await sentTurn(h);await h.reply();
 assert.ok(h.sent.some(value=>typeof value==='string'&&JSON.parse(value).type==='input-end'));
 assert.equal(h.sounds.length,1);assert.equal(h.state(),'speaking');
 await h.receive({type:'response-done'});await h.endReply();assert.equal(h.state(),'idle');
 assert.equal(h.streams[0].getAudioTracks()[0].readyState,'ended');
});

for(const serverReadyDelay of [6000,13000])test(`a ${serverReadyDelay/1000}s service handshake preserves the open socket and sends the recorded turn once ready`,async()=>{
 const h=harness({serverReadyDelay});await sentTurn(h);
 const first=h.sockets[0];
 await h.advance(serverReadyDelay-100);
 assert.equal(h.sockets.length,1,'an open connection must not be replaced after five seconds');
 assert.equal(first.readyState,1);
 assert.equal(h.sent.filter(value=>typeof value==='string'&&JSON.parse(value).type==='input-end').length,0);
 await h.advance(100);
 assert.equal(h.sockets.length,1);
 assert.ok(h.sent.some(value=>typeof value!=='string'&&value.byteLength===640));
 assert.equal(h.sent.filter(value=>typeof value==='string'&&JSON.parse(value).type==='input-end').length,1);
 assert.notEqual(h.state(),'error');
});

test('a late transport open receives a separate service ready budget',async()=>{
 const h=harness({socketOpenDelay:8000,serverReadyDelay:26000});await sentTurn(h);
 await h.advance(34100);
 assert.equal(h.sockets.length,1,'transport and model initialization must not share a short deadline');
 assert.equal(h.sockets[0].readyState,1);
 assert.ok(h.sent.some(value=>typeof value==='string'&&JSON.parse(value).type==='input-end'));
 assert.notEqual(h.state(),'error');
});

test('events already queued by a failed socket cannot complete or close its replacement',async()=>{
 const h=harness({autoReady:false});await sentTurn(h);
 const first=h.sockets[0];const lateReady=first.onmessage,lateError=first.onerror,lateClose=first.onclose;
 first.onerror();await flush();
 assert.equal(h.sockets.length,2);assert.equal(first.readyState,3);
 assert.equal(first.onmessage,null);assert.equal(first.onerror,null);assert.equal(first.onclose,null);
 lateReady({data:JSON.stringify({type:'ready'})});lateError();lateClose();await flush();
 assert.equal(h.sockets.length,2);assert.equal(h.sockets[1].readyState,1);
 assert.equal(h.sent.filter(value=>typeof value==='string'&&JSON.parse(value).type==='input-end').length,0,'stale ready must not release queued recording');
 await h.receive({type:'ready'});await h.advance(25);
 assert.equal(h.sent.filter(value=>typeof value==='string'&&JSON.parse(value).type==='input-end').length,1);
 assert.notEqual(h.state(),'error');
});

test('network failures retry once then show a network-stage code and stop capture',async()=>{
 const h=harness({autoReady:false});await unlockedHold(h);await h.frame();
 h.sockets[0].onerror();await flush();
 assert.equal(h.sockets.length,2);
 h.sockets[1].onerror();await flush();
 assert.equal(h.sockets.length,2);assert.equal(h.state(),'error');
 assert.ok(h.notices().at(-1).includes('V201'));
 assert.ok(h.sockets.every(socket=>socket.readyState===3));
 assert.ok(h.streams.every(stream=>stream.getAudioTracks().every(track=>track.readyState==='ended')));
 await h.advance(50000);assert.equal(h.sockets.length,2,'no delayed third attempt after terminal failure');
});

test('worklet loading failure has a capture-stage code before any socket is opened',async()=>{
 const h=harness({workletError:'module fetch failed'});await unlockedHold(h);
 assert.equal(h.sockets.length,0);assert.equal(h.state(),'error');
 assert.ok(h.notices().at(-1).includes('V102'));
 assert.ok(h.streams.every(stream=>stream.getAudioTracks().every(track=>track.readyState==='ended')));
});

test('a missing current-page context has its own code and releases the microphone',async()=>{
 const h=harness({replyToContextRequest:false});await sentTurn(h);await h.advance(6000);
 assert.equal(h.sockets.length,0);assert.equal(h.state(),'error');
 assert.ok(h.notices().at(-1).includes('V101'));
 assert.ok(h.streams.every(stream=>stream.getAudioTracks().every(track=>track.readyState==='ended')));
});

test('a transport that never opens times out after one retry with its own stage code',async()=>{
 const h=harness({socketOpenDelay:13000});await sentTurn(h);await h.advance(24100);
 assert.equal(h.sockets.length,2);assert.equal(h.state(),'error');
 assert.ok(h.notices().at(-1).includes('V202'));
 assert.ok(h.sockets.every(socket=>socket.readyState===3));
 assert.ok(h.streams.every(stream=>stream.getAudioTracks().every(track=>track.readyState==='ended')));
 await h.advance(60000);assert.equal(h.sockets.length,2);
});

test('a service that never becomes ready times out after one retry with its own stage code',async()=>{
 const h=harness({autoReady:false});await sentTurn(h);await h.advance(28000);
 assert.equal(h.sockets.length,2,'first service timeout gets one fresh attempt');
 assert.equal(h.sockets[0].readyState,3);assert.equal(h.sockets[1].readyState,1);
 await h.advance(28000);
 assert.equal(h.sockets.length,2);assert.equal(h.state(),'error');
 assert.ok(h.notices().at(-1).includes('V203'));
 assert.ok(h.sockets.every(socket=>socket.readyState===3));
 assert.ok(h.streams.every(stream=>stream.getAudioTracks().every(track=>track.readyState==='ended')));
 await h.advance(60000);assert.equal(h.sockets.length,2);
});
