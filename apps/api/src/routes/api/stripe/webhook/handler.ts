import type { ApiHandler } from "../../../../request-context";
import { httpError } from "../../../../http";
import Stripe from "stripe";
import { handlePremiumLifetimeCheckoutSessionCompleted } from "../../../../services/stripe-lifetime";
import {
  getStripeClient,
  getStripeWebhookSecret,
} from "../../../../services/stripe";
import { constructStripeWebhookEvent } from "../../../../services/stripe-webhook";

export const POST: ApiHandler = async ({ request, locals }) => {
  const stripeClient = getStripeClient();
  const webhookSecret = getStripeWebhookSecret();

  if (!stripeClient || !webhookSecret) {
    httpError(500, "stripe webhook not configured");
  }

  const signature = request.headers.get("stripe-signature");
  if (!signature) {
    httpError(400, "missing stripe signature");
  }

  const payload = await request.text();
  let event: Stripe.Event;

  try {
    event = await constructStripeWebhookEvent(
      stripeClient,
      payload,
      signature,
      webhookSecret,
    );
  } catch {
    // Stripe signature errors can contain the submitted payload and header.
    console.warn("[stripe-webhook] invalid signature");
    httpError(400, "invalid stripe signature");
  }

  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;
    await handlePremiumLifetimeCheckoutSessionCompleted(locals.db, session);
  }

  return Response.json({ received: true });
};
