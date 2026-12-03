'use strict';
(()=>{
 const config=window.GOOD_BOT_CONFIG||{};
 let token=typeof config.localToken==='string'?config.localToken:'';
 const storageKey='good-bot-trial-access';
 const origin=config.voiceOrigin||'';
 for (const area of ['localStorage','sessionStorage']) {
  try { const saved=JSON.parse(window[area].getItem(storageKey)||'null');
   if(saved?.origin===origin&&saved.expiresAt>Date.now()&&/^[A-Za-z0-9._~-]{24,256}$/.test(saved.token||'')){
    token=saved.token;
    try{localStorage.setItem(storageKey,JSON.stringify(saved));}catch{}
    break;
   }
  } catch {}
 }
 const homeURL=document.currentScript?.src?new URL('../',document.currentScript.src):new URL('./',location.href);
 window.GoodBotProduct=Object.freeze({getToken:()=>token,settingsURL:homeURL.href,voicePageURL:new URL('./voice/?v=0.15.6',homeURL).href});
 const hash=new URLSearchParams(location.hash.slice(1));
 const invitation=hash.get('access');
 if(!invitation)return;
 if(!/^[a-f0-9]{64}$/.test(invitation)||!origin)return;
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
 fetch(origin+'/mobile/access',{method:'POST',mode:'cors',credentials:'omit',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({invite:invitation}),signal:controller.signal})
  .then(async response=>{if(!response.ok)throw new Error();const result=await response.json();if(!/^[A-Za-z0-9._~-]{24,256}$/.test(result.token||''))throw new Error();token=result.token;for(const area of ['localStorage','sessionStorage']){try{window[area].setItem(storageKey,JSON.stringify({origin,token,expiresAt:result.expiresAt}));}catch{}}history.replaceState(null,'',location.pathname+location.search);window.dispatchEvent(new Event('good-bot-access'));})
  .catch(()=>{const note=document.getElementById('save-status');if(note){note.textContent='语音连接暂时不可用，请确认电脑上的服务正在运行，再打开完整测试链接。';setTimeout(()=>{note.textContent='';},9000);}})
  .finally(()=>clearTimeout(timer));
})();
