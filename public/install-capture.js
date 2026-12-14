// Show Tracker (FC-054): catches Chromium's one-off `beforeinstallprompt` as early as the page parses, before the app's own
// scripts have loaded, so the install prompt is not missed and Chrome's mini-infobar stays away. It only keeps the event;
// lib/install/client.ts adopts it (and takes over listening) once it loads. Loaded from the root layout's <head>.
(function () {
  if (window.__showTrackerInstall) return;
  var early = window.__showTrackerInstall = { prompt: null, installed: false, adopted: false };
  window.addEventListener('beforeinstallprompt', function (event) {
    if (early.adopted) return;
    event.preventDefault();
    early.prompt = event;
  });
  window.addEventListener('appinstalled', function () {
    if (early.adopted) return;
    early.prompt = null;
    early.installed = true;
  });
})();
