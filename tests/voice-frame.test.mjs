import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

const source = await readFile(new URL('../momo-reader.user.js', import.meta.url), 'utf8');
// Exercise the actual frame lifecycle functions with a small DOM/message model.
// Browser navigation checks separately cover real iframe and BFCache behavior.
const dispose = source.slice(source.indexOf('  function disposeVoicePeer()'), source.indexOf('  function leaveVoiceDock()'));
const controls = source.slice(source.indexOf('  function ensureVoiceControls('), source.indexOf('  let opened = false, menuOpened = false'));
const lifecycle = source.slice(source.indexOf('  const navigationTimer = setInterval(checkNavigation, 900);'), source.lastIndexOf('})();'));

function harness() {
  const h = {frames: [], notices: [], messages: [], accessSent: 0, disposedMedia: 0, clearedIntervals: 0};
  const timers = new Map(); let timerId = 0, nonceId = 0, now = 0;
  class Hub {
    constructor() { this.events = new Map(); }
    addEventListener(name, fn) { if (!this.events.has(name)) this.events.set(name, []); this.events.get(name).push(fn); }
    async emit(name, event = {}) { for (const fn of this.events.get(name) || []) await fn(event); }
  }
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) {
      const classes = new Set();
      elements.set(id, {textContent: '', attributes: {}, classList: {add: value => classes.add(value), remove: value => classes.delete(value), contains: value => classes.has(value)},
        setAttribute(name, value) { this.attributes[name] = value; }, removeAttribute(name) { delete this.attributes[name]; }});
    }
    return elements.get(id);
  }
  const window = new Hub(), document = new Hub();
  window.GoodBotProduct = {voicePageURL: 'https://product.example/voice/?v=test'};
  const root = {isConnected: true};
  document.hidden = false; document.documentElement = {append(node) { node.isConnected = true; }};
  document.createElement = () => {
    const frame = new Hub(); frame.isConnected = false;
    frame.contentWindow = {postMessage(data, origin) { h.messages.push({frame, data, origin}); }};
    frame.remove = () => { frame.isConnected = false; };
    return frame;
  };
  element('pet-gesture-slot').append = frame => { frame.isConnected = true; h.frames.push(frame); };
  const c = vm.createContext({window, document, root, URL, Uint8Array, crypto: {getRandomValues: array => array.fill(++nonceId)},
    $: element, launcher: element('launcher'), voiceOrigin: () => 'https://voice.example', trusted: event => Boolean(event.isTrusted),
    clearVoiceNotice() {}, updateVoiceState() {}, showVoiceNotice: text => h.notices.push(text), sendProductAccess: () => h.accessSent++,
    setTimeout: (fn, delay) => { timers.set(++timerId, {fn, at: now + delay}); return timerId; }, clearTimeout: id => timers.delete(id),
    setInterval: () => 1, clearInterval: () => h.clearedIntervals++, checkNavigation() {}, mediaJob: null, stopMediaWatching() {},
    mediaSampler: {dispose: () => h.disposedMedia++}, mediaAudio: {dispose: () => h.disposedMedia++}, resetPetMotion() {}, closeBubble() {}, reflowViewport() {}, syncPetMotion() {}});
  vm.runInContext('let voicePeer=null, accessToken="", voiceEnabled=true, menuOpened=false;\n' + dispose + controls + lifecycle, c);
  h.peer = () => vm.runInContext('voicePeer', c);
  h.ensure = retry => vm.runInContext(`ensureVoiceControls({retry:${Boolean(retry)}})`, c);
  h.advance = async delay => {
    now += delay;
    for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); await timer.fn(); }
  };
  h.ready = (overrides = {}, peer = h.peer()) => window.emit('message', {isTrusted: true, source: peer.target, origin: peer.origin,
    data: {type: 'momo-voice-ready', nonce: peer.nonce, ptt: true}, ...overrides});
  h.window = window; h.document = document; h.root = root; h.element = element;
  return h;
}

test('a timed-out voice frame can be replaced by an explicit retry', async () => {
  const h = harness(), first = h.peer();
  h.ensure(true); assert.equal(h.frames.length, 1, 'do not restart a frame that is still loading');
  await h.advance(10000);
  h.ensure(true);
  assert.equal(h.frames.length, 2); assert.equal(first.frame.isConnected, false);
  assert.notEqual(h.peer().nonce, first.nonce); assert.equal(h.peer().failed, false);
});

test('a late ready message recovers the timed-out frame without a reload', async () => {
  const h = harness(); await h.advance(10000); await h.ready(); h.ensure(true);
  assert.equal(h.peer().ready, true); assert.equal(h.peer().failed, false); assert.equal(h.frames.length, 1);
  assert.ok(h.element('pet-gesture-slot').classList.contains('ready'));
});

test('ready frames are reused and a second handshake resends context and access', async () => {
  const h = harness(), frame = h.peer().frame;
  await h.ready(); h.ensure(true); await h.advance(10000);
  assert.equal(h.frames.length, 1); assert.equal(h.notices.length, 0);
  await frame.emit('load');
  assert.ok(h.messages.some(message => message.data.type === 'momo-voice-ping'));
  await h.ready();
  assert.equal(h.messages.filter(message => message.data.type === 'momo-voice-context').length, 2);
  assert.equal(h.accessSent, 2); assert.equal(h.peer().frame, frame);
});

test('ready requires the trusted frame source, exact origin and current nonce', async () => {
  const h = harness(), peer = h.peer();
  const invalid = [{isTrusted: false}, {source: {}}, {origin: 'https://untrusted.example'},
    {data: {type: 'momo-voice-ready', nonce: 'wrong', ptt: true}}];
  for (const event of invalid) { await h.ready(event); assert.notEqual(peer.ready, true); }
  assert.equal(h.accessSent, 0);
  await h.ready(); assert.equal(peer.ready, true); assert.equal(h.accessSent, 1);
});

test('a reloaded frame that never answers loses ready state and can be retried', async () => {
  const h = harness(), frame = h.peer().frame;
  await h.ready(); await frame.emit('load');
  assert.equal(h.peer().ready, false);
  assert.equal(h.element('pet-gesture-slot').classList.contains('ready'), false);
  await h.advance(10000); h.ensure(true);
  assert.equal(frame.isConnected, false); assert.equal(h.frames.length, 2);
  await h.ready(); assert.equal(h.peer().ready, true);
});

test('ready from a replaced frame cannot authorize the new frame', async () => {
  const h = harness(), old = h.peer(); await h.advance(10000); h.ensure(true);
  await h.ready({}, old); assert.notEqual(h.peer().ready, true); assert.equal(h.accessSent, 0);
  await h.ready(); assert.equal(h.peer().ready, true);
});

test('BFCache return recreates the voice frame while retaining media helpers', async () => {
  const h = harness(), old = h.peer(); await h.ready();
  await h.window.emit('pagehide', {persisted: true});
  assert.equal(h.peer(), null); assert.equal(old.frame.isConnected, false);
  assert.equal(h.disposedMedia, 0); assert.equal(h.clearedIntervals, 0);
  await h.window.emit('pageshow', {persisted: true});
  assert.equal(h.frames.length, 2); await h.ready(); assert.equal(h.peer().ready, true);
  assert.notEqual(h.peer().nonce, old.nonce);
});

test('permanent navigation releases media resources and visibility restoration remounts a lost frame', async () => {
  const h = harness(); h.peer().frame.remove();
  await h.document.emit('visibilitychange'); assert.equal(h.frames.length, 2);
  await h.window.emit('pagehide', {persisted: false});
  assert.equal(h.disposedMedia, 2); assert.equal(h.clearedIntervals, 1);
});

test('a frame load error allows retry and unrelated policy reports do not fail it', async () => {
  const h = harness();
  await h.document.emit('securitypolicyviolation', {effectiveDirective: 'frame-src', blockedURI: 'https://other.example/frame'});
  assert.equal(h.peer().failed, false);
  await h.peer().frame.emit('error'); assert.equal(h.peer().failed, true);
  h.ensure(true); assert.equal(h.frames.length, 2);
});
