let mobileInstallPrompt = null;
let mobileInstallPending = false;
let mobileAppInstalled = false;

function mobileInstallAvailable() {
  return !mobileAppInstalled && window.top === window.self &&
    !!document.querySelector('link[rel="manifest"]') &&
    !window.matchMedia('(display-mode: standalone)').matches && navigator.standalone !== true;
}

function mobileInstallButton() {
  return mobileInstallAvailable()
    ? '<button type="button" class="secondary" data-install-app onclick="mobileInstall()">Install app</button>'
    : '';
}

function mobileInstallPlatform() {
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return 'apple';
  if (/Android/i.test(ua) || navigator.userAgentData?.platform === 'Android') return 'android';
  return 'desktop';
}

const mobileInstallInstructions = {
  apple: [
    'Open this workspace in <strong>Safari</strong>.',
    'Tap <strong>Share</strong>. If you see a page menu first, open it and choose <strong>Share</strong>.',
    'Scroll down and tap <strong>Add to Home Screen</strong>. If it is missing, use <strong>Edit Actions</strong> to add it.',
    'Turn on <strong>Open as Web App</strong> if offered, then tap <strong>Add</strong>.'
  ],
  android: [
    'Open this workspace in <strong>Chrome</strong>.',
    'Tap <strong>More</strong> (⋮) beside the address bar.',
    'Choose <strong>Install and create shortcut</strong> or <strong>Add to Home screen</strong>, depending on your Chrome version.',
    'Tap <strong>Install</strong> if offered and confirm the prompt. If Chrome offers only a shortcut, it opens the workspace in your browser.'
  ],
  desktop: [
    'Open this workspace in <strong>Edge or Chrome</strong>.',
    'Look for the <strong>Install</strong> icon in the address bar.',
    'Select it and confirm <strong>Install</strong>. You can continue using the workspace in this tab if installation is unavailable.'
  ]
};

function mobileInstallDisplay(sheet, platform) {
  sheet.querySelector('[data-install-platform]').value = platform;
  sheet.querySelector('[data-install-steps]').innerHTML = mobileInstallInstructions[platform]
    .map(step => '<li style="margin:.45rem 0">'+step+'</li>').join('');
  const note = sheet.querySelector('[data-install-browser-tip]');
  note.textContent = platform === 'desktop'
    ? 'On a phone? Choose iPhone or Android above for home screen instructions.'
    : 'If this page opened inside another app, use its menu to open in '+(platform==='apple'?'Safari':'Chrome')+
      '. If that option is missing, copy the workspace address below and paste it into '+(platform==='apple'?'Safari':'Chrome')+'.';
  sheet.querySelector('[data-install-native]').hidden = !mobileInstallPrompt;
}

function mobileInstallHelp() {
  let sheet = document.getElementById('mobile-install-guide');
  if (!sheet) {
    sheet = document.createElement('dialog');
    sheet.id = 'mobile-install-guide';
    sheet.setAttribute('aria-labelledby','mobile-install-heading');
    sheet.style.cssText = 'width:min(30rem,calc(100% - 1.5rem));max-height:88dvh;overflow:auto;box-sizing:border-box;padding:1.2rem;color:#182c47;background:#fff;border:1px solid #b7c5d5;border-radius:12px;font:1rem/1.45 system-ui,sans-serif';
    sheet.innerHTML = '<div style="display:flex;align-items:center;justify-content:space-between;gap:1rem"><h2 id="mobile-install-heading" style="margin:0">Install on this device</h2>'+
      '<button type="button" data-install-close>Close</button></div>'+
      '<label style="display:grid;gap:.25rem;margin-top:1rem">Device<select data-install-platform style="width:100%;min-height:44px">'+
      '<option value="apple">iPhone or iPad</option><option value="android">Android phone or tablet</option><option value="desktop">Computer</option></select></label>'+
      '<button type="button" data-install-native class="primary" hidden style="margin-top:.65rem">Install now</button>'+
      '<ol data-install-steps style="padding-left:1.4rem;margin:.9rem 0"></ol>'+
      '<p data-install-browser-tip style="margin:.75rem 0"></p>'+
      '<button type="button" data-install-copy>Copy workspace address</button>'+
      '<span data-install-status role="status" aria-live="polite"></span>'+
      '<input type="url" data-install-address aria-label="Workspace address to copy" readonly hidden style="width:100%;margin-top:.5rem">';
    document.body.append(sheet);
    sheet.querySelector('[data-install-close]').addEventListener('click', () => sheet.close());
    sheet.querySelector('[data-install-platform]').addEventListener('change', event => mobileInstallDisplay(sheet, event.target.value));
    sheet.querySelector('[data-install-native]').addEventListener('click', () => mobileInstall());
    sheet.querySelector('[data-install-copy]').addEventListener('click', async () => {
      const address = new URL('/',location.href).href;
      const status = sheet.querySelector('[data-install-status]');
      try {
        await navigator.clipboard.writeText(address);
        status.textContent = ' Address copied.';
      } catch {
        const input = sheet.querySelector('[data-install-address]');
        input.hidden = false; input.value = address; input.focus(); input.select();
        status.textContent = ' Select and copy the address.';
      }
    });
  }
  sheet.querySelector('[data-install-address]').hidden = true;
  sheet.querySelector('[data-install-status]').textContent = '';
  mobileInstallDisplay(sheet,mobileInstallPlatform());
  if (!sheet.open) sheet.showModal();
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
  const sheet = document.getElementById('mobile-install-guide');
  if (sheet?.open) sheet.close();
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
  const native = document.querySelector('#mobile-install-guide [data-install-native]');
  if (native) native.hidden = false;
});
window.addEventListener('appinstalled', () => {
  mobileAppInstalled = true;
  mobileInstallPrompt = null;
  const sheet = document.getElementById('mobile-install-guide');
  if (sheet?.open) sheet.close();
  document.querySelectorAll('[data-install-app]').forEach(button => button.hidden = true);
});
