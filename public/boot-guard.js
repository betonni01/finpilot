/* Filet de sécurité au démarrage : jamais d'écran blanc après une mise à jour.
   Si un fichier de l'app manque (ancienne page gardée en cache qui réclame des fichiers
   remplacés), on efface la copie hors ligne et on recharge, une seule fois. */
(function () {
  var KEY = 'finpilot.bootRescue';
  function recent() { try { return Date.now() - Number(sessionStorage.getItem(KEY) || 0) < 60000; } catch (e) { return false; } }
  function rescue() {
    if (recent()) { showButton(); return; }
    try { sessionStorage.setItem(KEY, String(Date.now())); } catch (e) { /* */ }
    var jobs = [];
    try { if (navigator.serviceWorker) jobs.push(navigator.serviceWorker.getRegistrations().then(function (rs) { return Promise.all(rs.map(function (r) { return r.unregister(); })); })); } catch (e) { /* */ }
    try { if (window.caches) jobs.push(caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k.indexOf('workbox-precache') === 0; }).map(function (k) { return caches.delete(k); })); })); } catch (e) { /* */ }
    Promise.all(jobs).catch(function () {}).then(function () { location.reload(); });
  }
  function showButton() {
    var root = document.getElementById('root');
    if (!root || root.hasChildNodes() || document.getElementById('boot-rescue')) return;
    var box = document.createElement('div');
    box.id = 'boot-rescue';
    box.style.cssText = 'font-family:system-ui,sans-serif;max-width:320px;margin:30vh auto 0;text-align:center;color:#0f172a;padding:0 16px';
    box.innerHTML = '<p style="font-size:16px;margin:0 0 14px">FinPilot met du temps à s’ouvrir.</p>';
    var b = document.createElement('button');
    b.textContent = 'Recharger l’app';
    b.style.cssText = 'font-size:16px;font-weight:600;padding:12px 20px;border:0;border-radius:12px;background:#0f172a;color:#fff';
    b.onclick = function () { try { sessionStorage.removeItem(KEY); } catch (e) { /* */ } rescue(); };
    box.appendChild(b);
    document.body.appendChild(box);
  }
  window.addEventListener('error', function (e) {
    var t = e.target;
    if (!t || t === window) return;
    var url = (t.tagName === 'SCRIPT' && t.src) || (t.tagName === 'LINK' && t.href) || '';
    if (/\/assets\//.test(url)) rescue();
  }, true);
  setTimeout(showButton, 15000);
  // Le bouton disparaît dès que l'app s'affiche.
  var obs = new MutationObserver(function () { var r = document.getElementById('root'); var b = document.getElementById('boot-rescue'); if (r && r.hasChildNodes() && b) b.remove(); });
  document.addEventListener('DOMContentLoaded', function () { var r = document.getElementById('root'); if (r) obs.observe(r, { childList: true }); });
})();
