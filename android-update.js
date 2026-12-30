// BugzVille Android in-app update check.
// Inert everywhere except inside the Capacitor (Android) app: on launch it
// compares this build's version (version.json, stamped at build time) with
// the latest-android.json feed attached to the newest GitHub release, and
// if a newer version exists it shows a slim banner. Tapping the banner
// opens the APK in the system browser, which downloads it; Android then
// offers its normal one-tap install (sideloaded apps cannot install
// silently — that is an Android rule, not an app limit).
(function () {
  if (!window.Capacitor) return;
  var FEED = 'https://github.com/CozmicBugz/bugzville/releases/latest/download/latest-android.json';

  function cmp(a, b) {
    var pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
    for (var i = 0; i < 3; i++) {
      if ((pa[i] || 0) > (pb[i] || 0)) return 1;
      if ((pa[i] || 0) < (pb[i] || 0)) return -1;
    }
    return 0;
  }

  function showBanner(feed) {
    if (document.getElementById('bzUpdateBanner')) return;
    var bar = document.createElement('div');
    bar.id = 'bzUpdateBanner';
    bar.setAttribute('style',
      'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:99999;' +
      'background:#fff7e8;color:#4a3220;border:2px solid #b9824e;border-radius:999px;' +
      'padding:8px 10px 8px 16px;font:600 14px/1.2 system-ui,sans-serif;' +
      'box-shadow:0 4px 18px rgba(0,0,0,.35);display:flex;gap:10px;align-items:center;');
    var txt = document.createElement('span');
    txt.textContent = 'BugzVille ' + feed.version + ' is out!';
    var btn = document.createElement('button');
    btn.textContent = 'Get the update';
    btn.setAttribute('style',
      'background:#7a4fd0;color:#fff;border:0;border-radius:999px;' +
      'padding:7px 14px;font:700 13px system-ui,sans-serif;cursor:pointer;');
    btn.addEventListener('click', function () { window.open(feed.url, '_system'); });
    var x = document.createElement('button');
    x.textContent = '✕';
    x.setAttribute('style',
      'background:transparent;border:0;color:#8a6a4a;font-size:13px;cursor:pointer;padding:2px 4px;');
    x.addEventListener('click', function () { bar.remove(); });
    bar.appendChild(txt); bar.appendChild(btn); bar.appendChild(x);
    document.body.appendChild(bar);
  }

  fetch('version.json', { cache: 'no-store' })
    .then(function (r) { return r.json(); })
    .then(function (v) {
      return fetch(FEED, { cache: 'no-store' })
        .then(function (r) { return r.json(); })
        .then(function (feed) {
          if (feed && feed.version && feed.url && cmp(feed.version, v.version) > 0) showBanner(feed);
        });
    })
    .catch(function () { /* offline or feed missing: stay quiet */ });
})();
