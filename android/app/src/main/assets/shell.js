/* Ajouté par l'appli Android avant le site : le micro, la voix et les fichiers du téléphone, avec les mêmes
   noms que dans un navigateur. Le site n'a rien à changer. */
(function () {
  if (window.top !== window || window.FinPilotAndroid) return;
  var port = null, next = 1, sessions = {}, says = {}, voices = [];
  function post(m) {
    if (!port) { port = window.FinPilotPont; if (!port) return; port.onmessage = function (e) { hear(JSON.parse(e.data)); }; }
    port.postMessage(JSON.stringify(m));
  }
  window.FinPilotAndroid = { version: '__VERSION__', openSortie: function () { post({ t: 'sortie' }); } };

  // ---------------------------------------------------------------- écoute
  function fire(o, type, extra) {
    var e = new Event(type); for (var k in extra || {}) Object.defineProperty(e, k, { value: extra[k] });
    o.dispatchEvent(e); if (typeof o['on' + type] === 'function') o['on' + type](e);
  }
  function result(alts, final) { var r = alts.map(function (t) { return { transcript: t, confidence: 0.9 }; }); r.isFinal = final; return r; }
  var listening = false; // un mode (Commerce…) écoute en continu
  class Reco extends EventTarget {
    constructor() { super(); this.lang = 'fr-FR'; this.continuous = false; this.interimResults = false; this.maxAlternatives = 1; this._id = 0; this._done = []; }
    start() {
      if (this._id) throw new DOMException('déjà démarrée', 'InvalidStateError');
      this._id = next++; this._begun = false; this._done = []; sessions[this._id] = this;
      if (listening) post({ t: 'mode', on: true });
      post({ t: 'stt.start', id: this._id, continuous: !!this.continuous });
    }
    stop() { if (this._id) post({ t: 'stt.stop', id: this._id }); }
    abort() { if (this._id) post({ t: 'stt.abort', id: this._id }); }
  }
  Object.defineProperty(window, 'SpeechRecognition', { value: Reco, configurable: true, writable: true });
  Object.defineProperty(window, 'webkitSpeechRecognition', { value: Reco, configurable: true, writable: true });
  // Les modes préviennent quand ils commencent et finissent d'écouter : l'écoute continue alors écran éteint.
  window.addEventListener('finpilot-wake-pause', function (e) { listening = !!e.detail; if (!listening) post({ t: 'mode', on: false }); });

  // ---------------------------------------------------------------- lecture à voix haute
  class Utterance extends EventTarget {
    constructor(text) { super(); this.text = text || ''; this.lang = ''; this.voice = null; this.rate = 1; this.pitch = 1; this.volume = 1; }
  }
  var synth = new EventTarget(); var queue = [];
  synth.paused = false; synth.pause = function () {}; synth.resume = function () {};
  synth.getVoices = function () { return voices.slice(); };
  Object.defineProperty(synth, 'speaking', { get: function () { return queue.length > 0; } });
  Object.defineProperty(synth, 'pending', { get: function () { return queue.length > 1; } });
  synth.speak = function (u) { var id = next++; says[id] = u; queue.push(id); post({ t: 'tts.speak', id: id, text: u.text, rate: u.rate, pitch: u.pitch, voice: u.voice ? u.voice.voiceURI : '' }); };
  synth.cancel = function () {
    var old = queue; queue = []; post({ t: 'tts.cancel' });
    old.forEach(function (id) { var u = says[id]; delete says[id]; setTimeout(function () { fire(u, 'error', { error: 'canceled' }); }, 0); });
  };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: Utterance, configurable: true, writable: true });

  // ---------------------------------------------------------------- réponses du téléphone
  function hear(m) {
    if (m.t === 'tts.voices') { voices = m.voices; fire(synth, 'voiceschanged'); return; }
    if (m.t === 'mode.stop') { listening = false; window.dispatchEvent(new Event('finpilot-listen-stop')); return; }
    if (m.t.indexOf('tts.') === 0) {
      var u = says[m.id]; if (!u) return;
      if (m.t === 'tts.start') fire(u, 'start');
      if (m.t === 'tts.word') fire(u, 'boundary', { charIndex: m.at });
      if (m.t === 'tts.end' || m.t === 'tts.error') { delete says[m.id]; queue = queue.filter(function (x) { return x !== m.id; }); if (m.t === 'tts.end') fire(u, 'end'); else fire(u, 'error', { error: 'synthesis-failed' }); }
      return;
    }
    var r = sessions[m.id]; if (!r) return;
    if (m.t === 'stt.begin' && !r._begun) { r._begun = true; fire(r, 'start'); } // Google puis le téléphone : un seul début
    if (m.t === 'stt.text') {
      var at = r._done.length, res = result(m.alts, m.final);
      if (m.final) r._done.push(res);
      fire(r, 'result', { resultIndex: at, results: m.final ? r._done.slice() : r._done.concat([res]) });
    }
    if (m.t === 'stt.error') fire(r, 'error', { error: m.error, message: '' });
    if (m.t === 'stt.end') { delete sessions[m.id]; r._id = 0; fire(r, 'end'); }
  }

  // ---------------------------------------------------------------- fichiers et impression
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('a[href^="blob:"]'); if (!a) return;
    e.preventDefault();
    fetch(a.href).then(function (r) { return r.blob(); }).then(function (b) {
      var f = new FileReader();
      f.onload = function () { post({ t: a.hasAttribute('download') ? 'save' : 'open', name: a.download || 'document', mime: b.type, data: String(f.result).split(',')[1] || '' }); };
      f.readAsDataURL(b);
    });
  }, true);
  window.print = function () { post({ t: 'print' }); };
  post({ t: 'hello' });
})();
