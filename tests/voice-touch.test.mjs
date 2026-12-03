import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../voice/studio.js',import.meta.url),'utf8');
const flush=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
function harness({deferMic=false}={}){
 const h={now:0,active:false,audios:[],processors:[],streams:[],messages:[],sent:[],micRequests:0};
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
 const parent={postMessage(data){h.messages.push(data);if(['momo-voice-ready','momo-voice-context-request'].includes(data.type))queueMicrotask(()=>h.message({type:'momo-voice-context',title:'Article',article:'A readable article.'}));}};window.parent=parent;
 const node=()=>({connect(target){return target;},disconnect(){},gain:{value:1}});
 class AudioContext{
  constructor(){this.state='suspended';this.waiters=[];this.destination=node();this.audioWorklet={addModule:async()=>{}};h.audios.push(this);}
  resume(){if(h.active||this.unlocked){this.unlocked=true;this.state='running';this.waiters.splice(0).forEach(r=>r());return Promise.resolve();}return new Promise(r=>this.waiters.push(r));}
  close(){this.state='closed';this.waiters.splice(0).forEach(r=>r());return Promise.resolve();}
  createGain(){return node();}createMediaStreamSource(){return node();}
 }
 class Worklet{constructor(){this.port={close(){}};h.processors.push(this);}connect(target){return target;}disconnect(){}}
 class Socket{
  static OPEN=1;constructor(){this.readyState=1;this.bufferedAmount=0;queueMicrotask(()=>this.onopen?.());}
  send(data){h.sent.push(data);if(typeof data==='string'&&JSON.parse(data).type==='start')queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({type:'ready'})}));}
  close(){this.readyState=3;}
 }
 window.AudioContext=AudioContext;window.AudioWorkletNode=Worklet;
 let grantMic;h.grant=()=>grantMic?.();
 const navigator={mediaDevices:{getUserMedia(){h.micRequests++;const track={readyState:'live',stop(){this.readyState='ended';}};const stream={getTracks:()=>[track],getAudioTracks:()=>[track]};h.streams.push(stream);return deferMic?new Promise(resolve=>{grantMic=()=>resolve(stream);}):Promise.resolve(stream);}}};
 h.context=vm.createContext({window,document,navigator,location:new URL(origin+'/voice/?compact=1&satellite=1&ptt=1#'+nonce),URL,URLSearchParams,DOMException,AudioWorkletNode:Worklet,WebSocket:Socket,ResizeObserver:class{observe(){}},setTimeout:later,clearTimeout:id=>timers.delete(id),performance:{now:()=>h.now}});
 el('trial-token').value='test-trial-token-0123456789';
 vm.runInContext(source,h.context);
 h.document=document;h.el=el;
 h.pointer=async(type,fields={})=>{h.active=type==='pointerup';el('ptt-pad').emit(type,{isTrusted:true,isPrimary:true,button:0,pointerId:1,pointerType:'touch',screenX:0,screenY:0,preventDefault(){},stopPropagation(){},...fields});h.active=false;await flush();};
 h.frame=async()=>{h.processors.at(-1).port.onmessage?.({data:vm.runInContext('new ArrayBuffer(640)',h.context)});await flush();};
 h.state=()=>document.documentElement.dataset.voiceState;
 h.notices=()=>h.messages.filter(m=>m.type==='momo-voice-notice').map(m=>m.message);
 h.blur=async()=>{window.emit('blur');await flush();};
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
