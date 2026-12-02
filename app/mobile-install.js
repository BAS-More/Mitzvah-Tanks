let mobileInstallPrompt = null;
let mobileInstallPending = false;
let mobileAppInstalled = false;

function mobileInstallAvailable() {
  return !mobileAppInstalled &&
    window.top === window.self &&
    !!document.querySelector('link[rel="manifest"]') &&
    !window.matchMedia('(display-mode: standalone)').matches &&
    navigator.standalone !== true;
}

function mobileInstallButton() {
  return mobileInstallAvailable()
    ? '<button type="button" class="secondary" data-install-app onclick="mobileInstall()">Install app</button>'
    : '';
}

function mobileInstallHelp() {
  const ua = navigator.userAgent;
  const appleMobile = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  let steps;
  if (appleMobile) {
    steps = 'Open this page in Safari. Tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>. Turn on <strong>Open as Web App</strong> if shown, then tap <strong>Add</strong>.';
  } else if (/Android/i.test(ua)) {
    steps = 'Open this page in Chrome. Tap <strong>More</strong> (⋮), then <strong>Install and create shortcut</strong> or <strong>Add to Home screen</strong>, and choose <strong>Install</strong> when offered.';
  } else {
    steps = 'In Microsoft Edge or Chrome, select the install icon in the address bar when available, then choose <strong>Install</strong>. You can also send the workspace link to your phone.';
  }
  dialog('Install app', '<div class="stack"><p>'+steps+'</p>'+
    field('Workspace link', '<input type="url" readonly value="'+e(new URL('/', location.href).href)+'" onfocus="this.select()">')+
    '<p class="muted">People opening this link need access to this workspace.</p></div>');
}

async function mobileInstall() {
  if (!mobileInstallAvailable() || mobileInstallPending) return;
  if (!mobileInstallPrompt) {
    mobileInstallHelp();
    return;
  }
  const request = mobileInstallPrompt;
  mobileInstallPrompt = null;
  mobileInstallPending = true;
  try {
    await request.prompt();
    await request.userChoice;
  } catch {
    mobileInstallHelp();
  } finally {
    mobileInstallPending = false;
  }
}

window.addEventListener('beforeinstallprompt', event => {
  if (!mobileInstallAvailable()) return;
  event.preventDefault();
  mobileInstallPrompt = event;
});
window.addEventListener('appinstalled', () => {
  mobileAppInstalled = true;
  mobileInstallPrompt = null;
  document.querySelectorAll('[data-install-app]').forEach(button => button.hidden = true);
});
