import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
// @ts-ignore plain JS Vercel Function logic
import { accountStatus, handleCheckout, handlePortal, handleWebhook, planFromLookupKey, verifyStripeSignature } from "../site/lib/billing.js";

const env = {
  STRIPE_SECRET_KEY: "sk_test_x",
  STRIPE_WEBHOOK_SECRET: "whsec_test",
  SUPABASE_URL: "https://db.supabase.co",
  SUPABASE_SECRET_KEY: "sb_secret_x",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x",
};

const account = (over: object = {}) => ({ id: "acc-1", kind: "business", status: "trialing", trial_ends_at: "2026-12-07T10:00:00Z", billing_customer_id: null, billing_subscription_id: null, ...over });

function fakeFetch(acc: object | null, sub?: object) {
  const calls: { url: string; init: any }[] = [];
  const f = vi.fn(async (url: string, init: any = {}) => {
    calls.push({ url, init });
    const ok = (b: unknown) => new Response(JSON.stringify(b));
    if (url.endsWith("/auth/v1/user")) return init.headers.authorization === "Bearer good" ? ok({ id: "user-1", email: "ana@shop.bg" }) : new Response("{}", { status: 401 });
    if (url.includes("/rest/v1/account_members")) return ok(acc ? [{ accounts: acc }] : []);
    if (url.includes("/rest/v1/rpc/set_account_plan")) return ok(null);
    if (url.includes("api.stripe.com/v1/prices")) return ok({ data: [{ id: "price_123" }] });
    if (url.includes("api.stripe.com/v1/checkout/sessions")) return ok({ url: "https://checkout.stripe.com/c/s1" });
    if (url.includes("api.stripe.com/v1/billing_portal/configurations")) return ok({ data: [{ id: "bpc_agency", metadata: { compspy_kind: "agency" } }, { id: "bpc_biz", metadata: { compspy_kind: "business" } }] });
    if (url.includes("api.stripe.com/v1/billing_portal/sessions")) return ok({ url: "https://billing.stripe.com/p/s1" });
    if (url.includes("api.stripe.com/v1/subscriptions/")) return ok(sub);
    return new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;
  return { f, calls };
}

const post = (body: unknown, token = "good") =>
  new Request("https://compspy.com/api/billing/checkout", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });

describe("checkout", () => {
  it("opens Stripe Checkout for the owner, keeping the trial's remaining days", async () => {
    const { f, calls } = fakeFetch(account());
    const res = await handleCheckout(post({ plan: "spy_plus", period: "year" }), env, f, Date.parse("2026-11-23T10:00:00Z"));
    expect(res.status).toBe(200);
    expect((await res.json()).url).toBe("https://checkout.stripe.com/c/s1");
    expect(calls.find((c) => c.url.includes("/prices"))!.url).toContain("lookup_keys%5B%5D=spy_plus_year");
    const body = new URLSearchParams(calls.find((c) => c.url.includes("/checkout/sessions"))!.init.body);
    expect(body.get("mode")).toBe("subscription");
    expect(body.get("line_items[0][price]")).toBe("price_123");
    expect(body.get("client_reference_id")).toBe("acc-1");
    expect(body.get("customer_email")).toBe("ana@shop.bg");
    expect(body.get("subscription_data[metadata][account_id]")).toBe("acc-1");
    expect(body.get("subscription_data[trial_end]")).toBe(String(Date.parse("2026-12-07T10:00:00Z") / 1000));
    expect(body.get("success_url")).toBe("https://compspy.com/app/#/plans?paid");
  });

  it("charges right away when the trial has ended", async () => {
    const { f, calls } = fakeFetch(account({ trial_ends_at: "2026-11-20T00:00:00Z" }));
    await handleCheckout(post({ plan: "spy", period: "month" }), env, f, Date.parse("2026-11-23T10:00:00Z"));
    const body = new URLSearchParams(calls.find((c) => c.url.includes("/checkout/sessions"))!.init.body);
    expect(body.get("subscription_data[trial_end]")).toBeNull();
  });

  it("refuses strangers, the wrong kind of plan, and a second subscription", async () => {
    expect((await handleCheckout(post({ plan: "spy", period: "month" }, "bad"), env, fakeFetch(account()).f)).status).toBe(401);
    expect((await handleCheckout(post({ plan: "spy", period: "month" }), env, fakeFetch(null).f)).status).toBe(403);
    expect((await handleCheckout(post({ plan: "agency", period: "month" }), env, fakeFetch(account()).f)).status).toBe(400);
    expect((await handleCheckout(post({ plan: "ai_agency", period: "month" }), env, fakeFetch(account()).f)).status).toBe(400);
    expect((await handleCheckout(post({ plan: "ai_basic", period: "month" }), env, fakeFetch(account({ kind: "agency" })).f)).status).toBe(400);
    expect((await handleCheckout(post({ plan: "gold", period: "month" }), env, fakeFetch(account()).f)).status).toBe(400);
    const paying = account({ status: "active", billing_subscription_id: "sub_1", billing_customer_id: "cus_1" });
    expect((await handleCheckout(post({ plan: "spy_plus", period: "month" }), env, fakeFetch(paying).f)).status).toBe(409);
  });

  it("is off without Stripe keys", async () => {
    expect((await handleCheckout(post({ plan: "spy", period: "month" }), { ...env, STRIPE_SECRET_KEY: "" }, fakeFetch(account()).f)).status).toBe(503);
  });
});

describe("portal", () => {
  it("opens the portal set up for the account's kind", async () => {
    const { f, calls } = fakeFetch(account({ kind: "agency", status: "active", billing_customer_id: "cus_1" }));
    const res = await handlePortal(post({ lang: "en" }), env, f);
    expect((await res.json()).url).toBe("https://billing.stripe.com/p/s1");
    const body = new URLSearchParams(calls.find((c) => c.url.includes("/billing_portal/sessions"))!.init.body);
    expect(body.get("customer")).toBe("cus_1");
    expect(body.get("configuration")).toBe("bpc_agency");
    expect(body.get("locale")).toBe("en");
  });
});

describe("webhook", () => {
  const sign = (body: string, t = 1_800_000_000, secret = env.STRIPE_WEBHOOK_SECRET) =>
    `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
  const hook = (event: object, sig?: string) => {
    const body = JSON.stringify(event);
    return new Request("https://compspy.com/api/billing/webhook", { method: "POST", headers: { "stripe-signature": sig ?? sign(body) }, body });
  };
  const sub = (over: object = {}) => ({
    id: "sub_1", status: "active", customer: "cus_1", metadata: { account_id: "acc-1" },
    items: { data: [{ price: { lookup_key: "spy_plus_year" }, current_period_end: 1_830_000_000 }] }, ...over,
  });

  it("sets the paid plan in Supabase from the subscription as it is now", async () => {
    const { f, calls } = fakeFetch(null, sub());
    const res = await handleWebhook(hook({ type: "checkout.session.completed", data: { object: { subscription: "sub_1", client_reference_id: "acc-1" } } }), env, f, 1_800_000_000);
    expect(res.status).toBe(200);
    const rpc = calls.find((c) => c.url.includes("set_account_plan"))!;
    expect(rpc.init.headers.apikey).toBe("sb_secret_x");
    expect(JSON.parse(rpc.init.body)).toEqual({
      account: "acc-1", plan_id: "spy_plus", period: "year", new_status: "active",
      period_end: new Date(1_830_000_000 * 1000).toISOString(), provider: "stripe", customer_ref: "cus_1", subscription_ref: "sub_1",
    });
  });

  it("pauses the account when the subscription ends", async () => {
    const { f, calls } = fakeFetch(null, sub({ status: "canceled" }));
    await handleWebhook(hook({ type: "customer.subscription.deleted", data: { object: { id: "sub_1" } } }), env, f, 1_800_000_000);
    expect(JSON.parse(calls.find((c) => c.url.includes("set_account_plan"))!.init.body).new_status).toBe("canceled");
  });

  it("rejects a forged or stale signature", async () => {
    const { f, calls } = fakeFetch(null, sub());
    const event = { type: "customer.subscription.updated", data: { object: { id: "sub_1" } } };
    expect((await handleWebhook(hook(event, sign("x", 1_800_000_000, "whsec_other")), env, f, 1_800_000_000)).status).toBe(400);
    expect((await handleWebhook(hook(event), env, f, 1_800_000_000 + 3600)).status).toBe(400);
    expect(calls.some((c) => c.url.includes("set_account_plan"))).toBe(false);
  });

  it("ignores prices that aren't compspy plans and events it doesn't need", async () => {
    const { f, calls } = fakeFetch(null, sub({ items: { data: [{ price: { lookup_key: "something_else" } }] } }));
    await handleWebhook(hook({ type: "customer.subscription.updated", data: { object: { id: "sub_1" } } }), env, f, 1_800_000_000);
    await handleWebhook(hook({ type: "invoice.paid", data: { object: {} } }), env, f, 1_800_000_000);
    expect(calls.some((c) => c.url.includes("set_account_plan"))).toBe(false);
  });
});

describe("billing helpers", () => {
  it("maps Stripe to plans and statuses", () => {
    expect(planFromLookupKey("agency_month")).toEqual({ plan: "agency", period: "month" });
    expect(planFromLookupKey("spy_plus_year")).toEqual({ plan: "spy_plus", period: "year" });
    expect(planFromLookupKey("ai_basic_year")).toEqual({ plan: "ai_basic", period: "year" });
    expect(planFromLookupKey("ai_agency_month")).toEqual({ plan: "ai_agency", period: "month" });
    expect(planFromLookupKey("gold_month")).toBeNull();
    expect(accountStatus("trialing")).toBe("active");
    expect(accountStatus("unpaid")).toBe("past_due");
    expect(accountStatus("incomplete")).toBeNull();
    expect(accountStatus("incomplete_expired")).toBe("canceled");
    expect(verifyStripeSignature("{}", undefined, "s")).toBe(false);
  });
});
