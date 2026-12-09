import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Env } from "../app";
import { endpoint } from "../transport";
import * as exportSubscriptions from "./(storeFront)/subscriptions/export/handler";
import * as importTemplate from "./(storeFront)/subscriptions/import-template/handler";
import * as verifyAdminTotp from "./api/admin/security/verify-totp/handler";
import * as billingE2e from "./api/e2e/billing/sync/handler";
import * as changeLocale from "./api/locale/handler";
import * as dispatchNotifications from "./api/notifications/dispatch/handler";
import * as testNotifications from "./api/notifications/test/handler";
import * as finishOnboarding from "./api/onboarding/handler";
import * as pushSubscriptions from "./api/push-subscriptions/handler";
import * as localR2 from "./api/r2/[...file]/handler";
import * as lifetimeCheckout from "./api/stripe/lifetime-checkout/handler";
import * as stripeWebhook from "./api/stripe/webhook/handler";
import * as subscriptionCategories from "./api/subscription-categories/handler";
import * as subscriptionIcons from "./api/subscription-icons/[id]/handler";
import * as paymentMethod from "./api/subscription-payment-methods/[id]/handler";
import * as paymentMethods from "./api/subscription-payment-methods/handler";
import * as emailDraft from "./api/subscriptions/email-draft/handler";
import * as imageDraft from "./api/subscriptions/image-draft/handler";
import * as csvImport from "./api/subscriptions/import/handler";
import * as csvPreview from "./api/subscriptions/import/preview/handler";
import * as templateIcons from "./api/template-icons/[id]/handler";
import * as userConfig from "./api/user-config/handler";
import { Hono } from "hono";

const testNotificationBodyLimit = bodyLimit({
  maxSize: 1024,
  onError: (c) =>
    c.json({ code: "body_too_large" }, 413, {
      "cache-control": "private, no-store",
    }),
});

const pushDeviceBodyLimit = bodyLimit({
  maxSize: 4096,
  onError: (c) => c.json({ code: "body_too_large" }, 413, { "cache-control": "private, no-store" }),
});

export const publicRoutes = new Hono<Env>()
  .get("/subscriptions/export", (c: Context<Env>) =>
    endpoint(c, exportSubscriptions.GET),
  )
  .get("/subscriptions/import-template", (c: Context<Env>) =>
    endpoint(c, importTemplate.GET),
  )
  .post("/api/admin/security/verify-totp", (c: Context<Env>) =>
    endpoint(c, verifyAdminTotp.POST),
  )
  .post("/api/e2e/billing/sync", (c: Context<Env>) =>
    endpoint(c, billingE2e.POST),
  )
  .post("/api/locale", (c: Context<Env>) => endpoint(c, changeLocale.POST))
  .post("/api/notifications/dispatch", (c: Context<Env>) =>
    endpoint(c, dispatchNotifications.POST),
  )
  .post("/api/notifications/test", testNotificationBodyLimit, (c: Context<Env>) =>
    endpoint(c, testNotifications.POST),
  )
  .post("/api/notifications/test/confirm", testNotificationBodyLimit, (c: Context<Env>) =>
    endpoint(c, testNotifications.CONFIRM),
  )
  .post("/api/onboarding", (c: Context<Env>) =>
    endpoint(c, finishOnboarding.POST),
  )
  .post("/api/push-subscriptions", pushDeviceBodyLimit, (c: Context<Env>) =>
    endpoint(c, pushSubscriptions.POST),
  )
  .post("/api/push-subscriptions/status", pushDeviceBodyLimit, (c: Context<Env>) =>
    endpoint(c, pushSubscriptions.STATUS),
  )
  .delete("/api/push-subscriptions", pushDeviceBodyLimit, (c: Context<Env>) =>
    endpoint(c, pushSubscriptions.DELETE),
  )
  .get("/api/r2/*", (c: Context<Env>) =>
    endpoint(c, localR2.GET, (c) => ({
      file: decodeURIComponent(c.req.path.slice("/api/r2/".length)),
    })),
  )
  .post("/api/stripe/lifetime-checkout", (c: Context<Env>) =>
    endpoint(c, lifetimeCheckout.POST),
  )
  .post("/api/stripe/webhook", (c: Context<Env>) =>
    endpoint(c, stripeWebhook.POST),
  )
  .post("/api/subscription-categories", (c: Context<Env>) =>
    endpoint(c, subscriptionCategories.POST),
  )
  .get("/api/subscription-icons/:id", (c: Context<Env>) =>
    endpoint(c, subscriptionIcons.GET),
  )
  .post("/api/subscription-icons/:id", (c: Context<Env>) =>
    endpoint(c, subscriptionIcons.POST),
  )
  .patch("/api/subscription-payment-methods/:id", (c: Context<Env>) =>
    endpoint(c, paymentMethod.PATCH),
  )
  .delete("/api/subscription-payment-methods/:id", (c: Context<Env>) =>
    endpoint(c, paymentMethod.DELETE),
  )
  .post("/api/subscription-payment-methods", (c: Context<Env>) =>
    endpoint(c, paymentMethods.POST),
  )
  .post("/api/subscriptions/email-draft", (c: Context<Env>) =>
    endpoint(c, emailDraft.POST),
  )
  .post("/api/subscriptions/image-draft", (c: Context<Env>) =>
    endpoint(c, imageDraft.POST),
  )
  .post("/api/subscriptions/import", (c: Context<Env>) =>
    endpoint(c, csvImport.POST),
  )
  .post("/api/subscriptions/import/preview", (c: Context<Env>) =>
    endpoint(c, csvPreview.POST),
  )
  .get("/api/template-icons/:id", (c: Context<Env>) =>
    endpoint(c, templateIcons.GET),
  )
  .on("HEAD", "/api/template-icons/:id", (c: Context<Env>) =>
    endpoint(c, templateIcons.HEAD),
  )
  .post("/api/user-config", (c: Context<Env>) => endpoint(c, userConfig.POST));
