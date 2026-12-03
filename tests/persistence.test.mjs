import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const state=await readFile(new URL('../shared/state.js',import.meta.url),'utf8');
const bootstrap=await readFile(new URL('../safari/bootstrap.js',import.meta.url),'utf8');
const product=await readFile(new URL('../home/product.js',import.meta.url),'utf8');
const siteURL='https://imzyc99.github.io/good-bot/',voiceOrigin='https://voice.example';
function storage(values=new Map()){return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,String(value))};}
function scope({url=siteURL,local=storage(),gm=new Map()}={}){
 const events=new Map();const window={addEventListener:(k,v)=>events.set(k,v),dispatchEvent:()=>{}};window.top=window.self=window;
 const document={hidden:false,documentElement:{dataset:{}},addEventListener:(k,v)=>events.set('document:'+k,v)};
 const c=vm.createContext({window,document,location:new URL(url),localStorage:local,sessionStorage:storage(),URL,URLSearchParams,Event,Date,setInterval:()=>{},setTimeout,clearTimeout,AbortController,GM:{getValue:async(k,d)=>gm.get(k)??d,setValue:async(k,v)=>gm.set(k,v)}});
 c.window.localStorage=c.localStorage;c.window.sessionStorage=c.sessionStorage;return {c,events,gm};
}
test('preferences survive a new page and preserve false/zero values',()=>{
 const local=storage();const first=scope({local});vm.runInContext(state,first.c);
 first.c.window.GoodBotState.savePreferences({name:'小黑',color:'#3264e8',volume:0,haptics:false});
 const reopened=scope({local});vm.runInContext(state,reopened.c);assert.deepEqual(JSON.parse(JSON.stringify(reopened.c.window.GoodBotState.getPreferences())),{name:'小黑',color:'#3264e8',volume:0,haptics:false});
});
test('storage errors do not claim a successful save',()=>{
 const local=storage();local.setItem=()=>{throw new Error('blocked');};const {c}=scope({local});vm.runInContext(state,c);c.window.GoodBotState.savePreferences({name:'小黑'});assert.equal(c.window.GoodBotState.getStorageStatus().ok,false);
});
test('trial access survives a new tab without exposing a provider key',()=>{
 const local=storage();local.setItem('good-bot-trial-access',JSON.stringify({origin:voiceOrigin,token:'test-trial-token-0123456789',expiresAt:Date.now()+10000}));
 const {c}=scope({local});c.window.GOOD_BOT_CONFIG={voiceOrigin};vm.runInContext(product,c);assert.equal(c.window.GoodBotProduct.getToken(),'test-trial-token-0123456789');
});
test('trusted home syncs preferences and access across sites using extension storage',async()=>{
 const local=storage(),gm=new Map(),token='test-trial-token-0123456789';local.setItem('good-bot-trial-access',JSON.stringify({origin:voiceOrigin,token,expiresAt:Date.now()+10000}));local.setItem('good-bot-preferences',JSON.stringify({name:'小黑',color:'#3264e8',volume:.4,haptics:false}));
 const home=scope({local,gm});vm.runInContext(bootstrap,home.c);assert.equal(await home.c.configureGoodBotSafari({siteURL,voiceOrigin}),false);assert.equal(home.c.document.documentElement.dataset.goodBotSafari,'connected');
 const article=scope({url:'https://article.example/story',gm});vm.runInContext(bootstrap,article.c);assert.equal(await article.c.configureGoodBotSafari({siteURL,voiceOrigin}),true);assert.equal(article.c.window.GoodBotProduct.getToken(),token);assert.equal(article.c.window.GoodBotState.getPreferences().name,'小黑');assert.equal(article.c.localStorage.getItem('good-bot-trial-access'),null);
 const record=gm.get('good-bot-safari-profile-v1');record.preferences.name='新的名字';await article.events.get('focus')();assert.equal(article.c.window.GoodBotState.getPreferences().name,'新的名字');
});
test('untrusted websites cannot overwrite extension settings from their localStorage',async()=>{
 const gm=new Map(),local=storage();local.setItem('good-bot-trial-access',JSON.stringify({origin:voiceOrigin,token:'attacker-controlled-token-01234',expiresAt:Date.now()+10000}));
 const {c}=scope({url:'https://imzyc99.github.io.evil.example/good-bot/',gm,local});vm.runInContext(bootstrap,c);await c.configureGoodBotSafari({siteURL,voiceOrigin});assert.equal(gm.size,0);assert.equal(c.window.GoodBotProduct.getToken(),'');
});
test('Safari setup page syncs access without injecting the pet over installation steps',async()=>{
 const local=storage(),gm=new Map();
 local.setItem('good-bot-trial-access',JSON.stringify({origin:voiceOrigin,token:'test-trial-token-0123456789',expiresAt:Date.now()+10000}));
 const {c}=scope({url:siteURL+'safari/',local,gm});vm.runInContext(bootstrap,c);
 assert.equal(await c.configureGoodBotSafari({siteURL,voiceOrigin}),false);
 assert.equal(c.document.documentElement.dataset.goodBotSafari,'connected');
 assert.equal(c.document.documentElement.dataset.goodBotSafariVersion,'0.15.3');
 assert.ok(gm.get('good-bot-safari-profile-v1').access);
});
test('another project on the same Pages domain cannot overwrite extension access',async()=>{
 const gm=new Map(),local=storage();
 local.setItem('good-bot-trial-access',JSON.stringify({origin:voiceOrigin,token:'test-trial-token-0123456789',expiresAt:Date.now()+10000}));
 const {c}=scope({url:'https://imzyc99.github.io/other/',gm,local});vm.runInContext(bootstrap,c);
 await c.configureGoodBotSafari({siteURL,voiceOrigin});assert.equal(gm.size,0);
 assert.equal(c.window.GoodBotProduct.getToken(),'');
});
test('expired grants do not travel to a new article',async()=>{
 const gm=new Map([['good-bot-safari-profile-v1',{origin:voiceOrigin,preferences:{name:'小黑'},access:{origin:voiceOrigin,token:'test-trial-token-0123456789',expiresAt:Date.now()-1}}]]);
 const {c}=scope({url:'https://article.example/story',gm});vm.runInContext(bootstrap,c);await c.configureGoodBotSafari({siteURL,voiceOrigin});assert.equal(c.window.GoodBotProduct.getToken(),'');assert.equal(c.window.GoodBotState.getPreferences().name,'小黑');
});
