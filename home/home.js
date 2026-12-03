'use strict';
(() => {
  const store = window.GoodBotState;
  const byId = id => document.getElementById(id);
  const name = byId('name-input');
  const color = byId('custom-color');
  const volume = byId('volume');
  const haptics = byId('haptics');
  const status = byId('save-status');
  const swatches = [...byId('color-options').querySelectorAll('button[data-color]')];
  let preferences = {name:'good bot',color:'#000000',volume:.8,haptics:true};
  let statusTimer;

  function showStatus(message, error = false) {
    clearTimeout(statusTimer);
    status.textContent = message;
    status.dataset.state = error ? 'error' : 'saved';
    if (!error) statusTimer = setTimeout(() => { status.textContent = ''; }, 1800);
  }
  function render() {
    preferences = store.getPreferences();
    byId('bot-name').textContent = preferences.name;
    document.title = '设置 · ' + preferences.name;
    document.documentElement.style.setProperty('--bot-color', preferences.color);
    if (document.activeElement !== name) name.value = preferences.name;
    color.value = preferences.color;
    let preset = false;
    for (const button of swatches) {
      const selected = button.dataset.color === preferences.color.toLowerCase();
      button.setAttribute('aria-pressed', String(selected));
      preset ||= selected;
    }
    byId('custom-color-label').dataset.selected = String(!preset);
    const percent = Math.round(preferences.volume * 100);
    volume.value = String(percent);
    volume.setAttribute('aria-valuetext', percent + '%');
    volume.style.setProperty('--volume-fill', percent + '%');
    byId('volume-value').textContent = percent + '%';
    haptics.checked = preferences.haptics;
  }
  function storageError() {
    return store.getStorageStatus().ok === false;
  }
  function save(patch) {
    try {
      store.savePreferences(patch);
      render();
      const failed = storageError();
      showStatus(failed ? '更改尚未保存，请检查浏览器存储权限。' : '已保存', failed);
      return !failed;
    } catch {
      showStatus('暂时无法保存，请稍后再试。', true);
      return false;
    }
  }
  function saveName() {
    const next = name.value.trim();
    if (!next) {
      name.value = preferences.name;
      showStatus('名字不能为空。', true);
      return;
    }
    if (next !== preferences.name) save({name:next});
    name.value = preferences.name;
  }

  if (!store) {
    for (const element of [name,color,volume,haptics,...swatches]) element.disabled = true;
    showStatus('设置未能载入，请刷新重试。', true);
    return;
  }
  byId('name-form').addEventListener('submit', event => {
    event.preventDefault();
    saveName();
    name.blur();
  });
  name.addEventListener('change', saveName);
  const saveTypedName = event => {
    if (!event.isComposing && name.value.trim()) save({name:name.value.trim()});
  };
  name.addEventListener('input', saveTypedName);
  name.addEventListener('compositionend', saveTypedName);
  window.addEventListener('pagehide', () => {
    if (name.value.trim()) store.savePreferences({name:name.value.trim()});
  });
  byId('save-settings').addEventListener('click', () => {
    if (!name.value.trim()) { showStatus('名字不能为空。', true); name.focus(); return; }
    if (save({name:name.value.trim(),color:color.value,volume:Number(volume.value)/100,haptics:haptics.checked})) {
      name.value = preferences.name;
      name.blur();
      showStatus('设置已保存到这台设备');
    }
  });
  name.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      name.value = preferences.name;
      name.blur();
    }
  });
  for (const button of swatches) button.addEventListener('click', () => save({color:button.dataset.color}));
  color.addEventListener('input', () => save({color:color.value}));
  haptics.addEventListener('change', () => save({haptics:haptics.checked}));
  volume.addEventListener('input', () => save({volume:Number(volume.value) / 100}));
  store.subscribe(event => {
    if (event.type === 'preferences') render();
    if (event.type === 'storage') {
      if (!event.storage.ok) showStatus('更改尚未保存，请检查浏览器存储权限。', true);
      else if (status.dataset.state === 'error') showStatus('已保存');
    }
  });
  render();
  if (storageError()) showStatus('设置暂时无法读取或保存，请检查浏览器存储权限。', true);
})();
