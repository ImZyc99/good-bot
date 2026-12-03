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
        document.documentElement.dataset.goodBotSafariVersion='0.15.7';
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
  window.GoodBotProduct=Object.freeze({settingsURL:site.href,voicePageURL:new URL('./voice/?v=0.15.7',site).href,getToken:()=>validAccess(access)?access.token:''});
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
