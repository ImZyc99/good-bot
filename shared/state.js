'use strict';
(() => {
  if (window.GoodBotState) return;
  const preferenceKey = 'good-bot-preferences';
  const defaults = {name: 'good bot', color: '#000000', volume: .8, haptics: true};
  const errors = new Map(), subscribers = new Set();
  let cachedPreferences = {...defaults}, pendingPreferences = {}, lastStorageStatus = '';
  const copy = value => JSON.parse(JSON.stringify(value));
  const plain = value => value && typeof value === 'object' && !Array.isArray(value);
  const cleanName = value => Array.from(value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '').trim()).slice(0, 24).join('') || defaults.name;
  function normalizePreferences(value, base = defaults) {
    const next = {...base};
    if (!plain(value)) return next;
    if (typeof value.name === 'string') next.name = cleanName(value.name);
    if (typeof value.color === 'string' && /^#[0-9a-f]{6}$/i.test(value.color)) next.color = value.color.toLowerCase();
    if (typeof value.volume === 'number' && Number.isFinite(value.volume) && value.volume >= 0 && value.volume <= 1) next.volume = value.volume;
    if (typeof value.haptics === 'boolean') next.haptics = value.haptics;
    return next;
  }
  function getStorageStatus() {
    const unsavedCount = Number(Object.keys(pendingPreferences).length > 0);
    return {ok: errors.size === 0 && unsavedCount === 0, error: errors.values().next().value || '', unsavedCount};
  }
  function notify(type, detail = {}) {
    const event = {type, ...detail, storage: getStorageStatus()};
    for (const fn of subscribers) { try { fn(copy(event)); } catch {} }
  }
  function reportStorage() {
    const serialized = JSON.stringify(getStorageStatus());
    if (serialized === lastStorageStatus) return;
    lastStorageStatus = serialized;
    notify('storage');
  }
  function storageFailure(key, error) {
    errors.set(key, error?.name === 'QuotaExceededError'
      ? '浏览器存储已满，设置暂时仅在当前页面生效。'
      : '浏览器暂时无法保存或读取，设置暂时仅在当前页面生效。');
    reportStorage();
  }
  function readJSON(key) {
    try {
      const value = localStorage.getItem(key);
      return {ok: true, value: value === null ? null : JSON.parse(value)};
    } catch (error) { storageFailure(key, error); return {ok: false, value: null}; }
  }
  function getPreferences() {
    const result = readJSON(preferenceKey);
    if (result.ok) cachedPreferences = normalizePreferences(pendingPreferences, normalizePreferences(result.value));
    return {...cachedPreferences};
  }
  function savePreferences(patch = {}) {
    const result = readJSON(preferenceKey);
    const raw = result.ok && plain(result.value) ? result.value : {};
    const base = result.ok ? normalizePreferences(pendingPreferences, normalizePreferences(raw)) : cachedPreferences;
    const next = normalizePreferences(patch, base);
    for (const key of Object.keys(defaults)) {
      if (plain(patch) && Object.hasOwn(patch, key)) pendingPreferences[key] = next[key];
    }
    cachedPreferences = next;
    try {
      localStorage.setItem(preferenceKey, JSON.stringify({...raw, ...next}));
      pendingPreferences = {}; errors.delete(preferenceKey);
    } catch (error) { storageFailure(preferenceKey, error); }
    notify('preferences', {preferences: {...next}}); reportStorage();
    return {...next};
  }
  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    subscribers.add(fn);
    return () => subscribers.delete(fn);
  }
  window.addEventListener('storage', event => {
    if (event.key === preferenceKey || event.key === null) {
      notify('preferences', {preferences: getPreferences()});
    }
  });
  window.GoodBotState = Object.freeze({getPreferences, savePreferences, subscribe, getStorageStatus});
})();
