const toggle = document.getElementById('language');
const copy = document.getElementById('copy-link');
const status = document.getElementById('copy-status');
function preferredLanguage() {
  try {
    const saved = localStorage.getItem('language');
    if (saved === 'ar' || saved === 'en') return saved;
  } catch { /* The install guide also works when browser storage is unavailable. */ }
  return String(navigator.language || '').startsWith('ar') ? 'ar' : 'en';
}
let language = preferredLanguage();
const APK_SIGNER = '5947bab05b2173ee99fc29a817e94070e71e15f93ae2c6681fcdce5e08403a2c';
let apk = null;
function positiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}
function matches(value, pattern) {
  return typeof value === 'string' && pattern.test(value);
}
function validRelease(info) {
  return matches(info?.version, /^[0-9]+\.[0-9]+\.[0-9]+$/)
    && positiveInteger(info.versionCode) && info.versionCode <= 2100000000
    && info.file === `wind-${info.version}-vc${info.versionCode}.apk`;
}
function validArtifact(info) {
  return validRelease(info) && info.signerSha256 === APK_SIGNER
    && positiveInteger(info.bytes) && matches(info.sha256, /^[0-9a-f]{64}$/);
}
function describeApk() {
  const target = document.getElementById('apk');
  const meta = document.getElementById('apk-meta'), sha = document.getElementById('apk-sha');
  target.download = apk?.file ?? 'wind.apk';
  target.href = '/download/' + target.download;
  sha.textContent = apk ? `SHA-256 ${apk.sha256}` : '';
  meta.textContent = '';
  if (!apk) return;
  const size = Math.max(1, Math.round(apk.bytes / 1048576));
  meta.textContent = language === 'ar'
    ? `الإصدار \u2066${apk.version} (${apk.versionCode})\u2069 · ${size} م.ب · أندرويد 7 أو أحدث`
    : `Version ${apk.version} (${apk.versionCode}) · ${size} MB · Android 7 or newer`;
}
function translate() {
  document.documentElement.lang = language;
  document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
  document.querySelectorAll('[data-ar][data-en]').forEach(node => { node.textContent = node.dataset[language]; });
  toggle.textContent = language === 'ar' ? 'English' : 'العربية';
  toggle.setAttribute('aria-label', language === 'ar' ? 'Read in English' : 'اقرأ بالعربية');
  document.title = document.querySelector('h1').textContent;
  status.textContent = '';
  describeApk();
}
toggle.hidden = false;
toggle.addEventListener('click', () => {
  language = language === 'ar' ? 'en' : 'ar';
  try { localStorage.setItem('language', language); } catch { /* The choice still applies for this visit. */ }
  translate();
});
const link = typeof location === 'undefined' ? '/install.html' : new URL('/install.html', location.origin).href;
const shown = document.getElementById('install-url');
if (shown) shown.textContent = link;
copy.hidden = false;
copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(link);
    status.textContent = language === 'ar' ? 'نُسخ الرابط. أرسله على واتساب: أندرويد يحمّل التطبيق، وآيفون يفتحه في Safari.' : 'Link copied. Send it on WhatsApp: Android downloads the app, iPhone opens it in Safari.';
  } catch {
    status.textContent = language === 'ar' ? 'تعذر النسخ. انسخ الرابط الظاهر أعلاه.' : 'Copy is unavailable. Copy the link shown above.';
  }
});
// The phone's own section comes first; a computer shows both. iPadOS reports a Mac with touch.
const agent = String(navigator.userAgent || '');
const ios = /iPhone|iPad|iPod/i.test(agent) || (/Macintosh/i.test(agent) && navigator.maxTouchPoints > 1);
const android = /Android/i.test(agent);
const platforms = document.getElementById('platforms'), iphone = document.getElementById('iphone'), androidPart = document.getElementById('android');
if (ios && platforms && iphone && platforms.prepend) platforms.prepend(iphone);
if (ios && androidPart) androidPart.classList?.add('other');
if (android && iphone) iphone.classList?.add('other');
const standalone = navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
document.getElementById('installed').hidden = !standalone;
document.getElementById('steps').hidden = standalone;
translate();
async function loadApk() {
  try {
    const response = await fetch('/download/latest.json', { cache: 'no-store' });
    const info = response.ok ? await response.json() : null;
    apk = validArtifact(info) ? info : null;
  } catch {
    apk = null;
  }
  describeApk();
}
if (typeof fetch === 'function') loadApk();
