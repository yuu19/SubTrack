import { zValidator } from "@hono/zod-validator";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import {
  subscriptionIdSchema,
  subscriptionPatchSchema,
  subscriptionWriteSchema,
} from "@subtrack/schemas/subscription-command";
import { createAuth } from "../../auth";
import type { Bindings, Db } from "../../request-context";
import { readAnalysis } from "../../services/views/analysis";
import { readCalendar } from "../../services/views/calendar";
import {
  SubscriptionCommandError,
  cancelSubscription,
  createSubscription,
  deleteSubscription,
  getSubscription,
  listSubscriptions,
  patchSubscription,
  reactivateSubscription,
} from "../../services/views/subscriptions";
import {
  analyticsDto,
  categoryDto,
  paymentMethodDto,
  subscriptionDto,
} from "./dto";

type NativeEnv = {
  Bindings: Bindings;
  Variables: { db: () => Db; userId: string };
};

export const nativeError = (code: string, message: string) => ({
  error: { code, message },
});

const requireUser = createMiddleware<NativeEnv>(async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  c.header("Vary", "Cookie", { append: true });
  const auth = createAuth(c.get("db")(), {
    requestOrigin: new URL(c.req.url).origin,
  });
  const { response: session, headers } = await auth.api.getSession({
    headers: c.req.raw.headers,
    returnHeaders: true,
  });
  for (const cookie of headers.getSetCookie()) {
    c.header("Set-Cookie", cookie, { append: true });
  }
  if (!session?.user.id) {
    return c.json(nativeError("unauthorized", "Sign in is required."), 401);
  }
  c.set("userId", session.user.id);
  await next();
});

const requireJson = createMiddleware<NativeEnv>(async (c, next) => {
  const mediaType = c.req.header("Content-Type")?.split(";")[0].trim();
  if (!/^application\/(?:[\w.+-]+\+)?json$/i.test(mediaType ?? "")) {
    return c.json(
      nativeError("unsupported_media_type", "Send a JSON request body."),
      415,
    );
  }
  await next();
});

const limitJson = bodyLimit({
  maxSize: 64 * 1024,
  onError: (c) =>
    c.json(
      nativeError("body_too_large", "The request body is too large."),
      413,
    ),
});

const invalidInput = (issues: ReadonlyArray<z.ZodIssue>) => ({
  error: {
    code: "validation_failed",
    message: "The request contains invalid fields.",
    issues: issues.map((issue) => ({
      path: issue.path.map(String).join("."),
      message: issue.message,
    })),
  },
});

const idParams = z.object({
  id: z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(subscriptionIdSchema),
});

const validateId = zValidator("param", idParams, (result, c) => {
  if (!result.success) return c.json(invalidInput(result.error.issues), 400);
});
const validateCreate = zValidator(
  "json",
  subscriptionWriteSchema,
  (result, c) => {
    if (!result.success) return c.json(invalidInput(result.error.issues), 400);
  },
);
const validatePatch = zValidator(
  "json",
  subscriptionPatchSchema,
  (result, c) => {
    if (!result.success) return c.json(invalidInput(result.error.issues), 400);
  },
);

const command = async <T>(c: Context<NativeEnv>, execute: () => Promise<T>) => {
  try {
    return await execute();
  } catch (error) {
    if (!(error instanceof SubscriptionCommandError)) throw error;
    if (error.status === 404) {
      return c.json(
        nativeError("subscription_not_found", "Subscription not found."),
        404,
      );
    }
    const code = error.code.replace(
      /[A-Z]/g,
      (part) => `_${part.toLowerCase()}`,
    );
    if (error.status === 403) {
      return c.json(
        nativeError(code, "Your plan does not allow this operation."),
        403,
      );
    }
    return c.json(
      nativeError(code, "The subscription fields are invalid."),
      400,
    );
  }
};

export const nativeRoutes = new Hono<NativeEnv>()
  .use("*", requireUser)
  .get("/subscriptions", async (c) => {
    const subscriptions = await listSubscriptions(
      c.get("db")(),
      c.get("userId"),
    );
    return c.json({ subscriptions: subscriptions.map(subscriptionDto) }, 200);
  })
  .get("/subscriptions/:id", validateId, (c) =>
    command(c, async () => {
      const item = await getSubscription(
        c.get("db")(),
        c.get("userId"),
        c.req.valid("param").id,
      );
      return c.json({ subscription: subscriptionDto(item) }, 200);
    }),
  )
  .post("/subscriptions", requireJson, limitJson, validateCreate, (c) =>
    command(c, async () => {
      const item = await createSubscription(
        c.get("db")(),
        c.get("userId"),
        c.req.valid("json"),
      );
      c.header("Location", `/api/v1/subscriptions/${item.id}`);
      return c.json({ subscription: subscriptionDto(item) }, 201);
    }),
  )
  .patch(
    "/subscriptions/:id",
    validateId,
    requireJson,
    limitJson,
    validatePatch,
    (c) =>
      command(c, async () => {
        const item = await patchSubscription(
          c.get("db")(),
          c.get("userId"),
          c.req.valid("param").id,
          c.req.valid("json"),
          c.env.BUCKET,
        );
        return c.json({ subscription: subscriptionDto(item) }, 200);
      }),
  )
  .delete("/subscriptions/:id", validateId, (c) =>
    command(c, async () => {
      await deleteSubscription(
        c.get("db")(),
        c.get("userId"),
        c.req.valid("param").id,
        c.env.BUCKET,
      );
      return c.body(null, 204);
    }),
  )
  .post("/subscriptions/:id/cancel", validateId, (c) =>
    command(c, async () => {
      const item = await cancelSubscription(
        c.get("db")(),
        c.get("userId"),
        c.req.valid("param").id,
      );
      return c.json({ subscription: subscriptionDto(item) }, 200);
    }),
  )
  .post("/subscriptions/:id/reactivate", validateId, (c) =>
    command(c, async () => {
      const item = await reactivateSubscription(
        c.get("db")(),
        c.get("userId"),
        c.req.valid("param").id,
      );
      return c.json({ subscription: subscriptionDto(item) }, 200);
    }),
  )
  .get("/calendar", async (c) => {
    const data = await readCalendar(c.get("db")(), c.get("userId"));
    return c.json(
      {
        subscriptions: data.subscriptions.map(subscriptionDto),
        categories: data.categories.map(categoryDto),
        paymentMethods: data.paymentMethods.map(paymentMethodDto),
      },
      200,
    );
  })
  .get("/analysis", async (c) => {
    const { analytics } = await readAnalysis(c.get("db")(), c.get("userId"));
    return c.json({ analytics: analyticsDto(analytics) }, 200);
  })
  .onError((error, c) => {
    // Hono detects malformed JSON before the Zod hook runs.
    if (error instanceof HTTPException && error.status === 400) {
      return c.json(
        nativeError("invalid_json", "The JSON body is malformed."),
        400,
      );
    }
    throw error;
  });
