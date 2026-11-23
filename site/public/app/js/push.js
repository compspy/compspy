// Installing the app and turning on notifications on this device.
import { dropPush, getConfig, savePush } from './api.js';

let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvent = e;
  window.dispatchEvent(new Event('cs-installable'));
});

export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const canInstall = () => !!installEvent;

export async function install() {
  if (!installEvent) return false;
  installEvent.prompt();
  const { outcome } = await installEvent.userChoice;
  installEvent = null;
  return outcome === 'accepted';
}

export async function registerWorker() {
  if (!('serviceWorker' in navigator)) return null;
  try {
    return await navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' });
  } catch {
    return null;
  }
}

// Never waits on navigator.serviceWorker.ready, which hangs when registration failed.
async function worker() {
  const reg = (await navigator.serviceWorker.getRegistration('/app/')) ?? (await registerWorker());
  if (!reg) throw new Error('no service worker');
  return reg;
}

/** 'unsupported' | 'needs-install' (iPhone outside the installed app) | 'off' | 'on' | 'blocked' | 'not-set-up' */
export async function pushState() {
  if (!getConfig()?.vapidPublicKey) return 'not-set-up';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return isIOS() && !isStandalone() ? 'needs-install' : 'unsupported';
  }
  if (Notification.permission === 'denied') return 'blocked';
  try {
    const sub = await (await worker()).pushManager.getSubscription();
    return sub ? 'on' : 'off';
  } catch {
    return 'unsupported';
  }
}

function keyBytes(base64) {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export async function turnOnPush() {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return false;
  const reg = await worker();
  const sub = (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(getConfig().vapidPublicKey) }));
  await savePush(sub);
  return true;
}

export async function turnOffPush() {
  if (!('serviceWorker' in navigator)) return;
  const reg = await worker();
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  await dropPush(sub.endpoint).catch(() => {});
  await sub.unsubscribe();
}
