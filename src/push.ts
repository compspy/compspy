/**
 * Web push for the installable app (free: browsers deliver it, no paid service).
 * Needs a VAPID key pair: VAPID_PUBLIC_KEY (also given to the app) and VAPID_PRIVATE_KEY (GitHub secret only).
 * Make one with: npm run vapid
 */
import webpush from "web-push";
import type { PushTarget } from "./app-store.js";
import type { PushMessage } from "./app-worker.js";

export function pushSender(publicKey: string, privateKey: string, subject = "mailto:hello@compspy.com") {
  webpush.setVapidDetails(subject, publicKey, privateKey);
  return async (t: PushTarget, msg: PushMessage): Promise<"ok" | "gone"> => {
    try {
      await webpush.sendNotification({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } }, JSON.stringify(msg), {
        TTL: 12 * 3600,
        urgency: "normal",
      });
      return "ok";
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) return "gone";
      throw new Error(`push ${status ?? ""}: ${(e as Error).message.slice(0, 100)}`);
    }
  };
}

export function newVapidKeys() {
  return webpush.generateVAPIDKeys();
}
