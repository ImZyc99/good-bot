'use strict';
(()=>{
  const version='0.15.7';
  const $=id=>document.getElementById(id);
  const began=Date.now();
  const wrongBrowser=/CriOS|FxiOS|EdgiOS/.test(navigator.userAgent);
  if(wrongBrowser)$('browser-note').textContent='请复制本页链接到 Safari。这个安装步骤无法在当前浏览器完成。';
  function update(){
    const {goodBotSafari:state,goodBotSafariVersion:installedVersion}=document.documentElement.dataset;
    const authorized=Boolean(window.GoodBotProduct?.getToken());
    const current=installedVersion===version;
    const connected=state==='connected'&&current&&authorized&&!wrongBrowser;
    $('extension-status').textContent=state==='error'?'脚本已运行，但设置同步失败':state?(current?'BOT 脚本已运行 · '+version:'检测到旧版脚本，请更新'):Date.now()-began<3000?'正在检查 BOT 脚本…':'还没检测到 BOT 脚本';
    $('access-status').textContent=authorized?'本页语音授权已就绪':'本页没有有效的语音授权';
    $('setup-hint').textContent=connected?'已连接。现在可以打开下面的文章，测试悬浮和语音。':state==='error'?'请确认 Userscripts 的脚本目录可用，再刷新。':!state?'请完成上面的安装，并允许 Userscripts 访问本站。':!current?'点上面的“打开 BOT 安装脚本”，在 Userscripts 中更新后刷新。':!authorized?'请用 Safari 重新打开收到的完整私密测试链接。':'正在把语音授权同步到扩展…';
    $('open-test').setAttribute('aria-disabled',String(!connected));
  }
  $('reload-setup').addEventListener('click',()=>location.reload());
  $('open-test').addEventListener('click',event=>{if(event.currentTarget.getAttribute('aria-disabled')==='true'){event.preventDefault();$('setup-hint').focus();}});
  window.addEventListener('good-bot-access',update);
  window.addEventListener('focus',update);
  document.addEventListener('visibilitychange',update);
  setInterval(()=>{if(!document.hidden)update();},1000);
  update();
})();
