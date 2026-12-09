import { sql } from "drizzle-orm";
import {
  APP_LOCALES,
  DEFAULT_NOTIFY_TIME,
  CANCELLATION_METHODS,
  DEFAULT_LOCALE,
  DEFAULT_SUBSCRIPTION_CURRENCY,
  DEFAULT_TIME_ZONE,
  NOTIFICATION_METHODS,
  PUSH_PREVIEW_MODES,
  PAYMENT_METHOD_TYPES,
  ROLE,
  SUBSCRIPTION_CATEGORY_KEYS,
  SUPPORTED_CURRENCIES,
  THEMES,
  TRACKED_SUBSCRIPTION_STATUSES,
} from "@subtrack/domain/constant";
import {
  defaultSubscriptionColor,
  subscriptionColors,
} from "@subtrack/domain/subscription-colors";
import {
  defaultSubscriptionIconType,
  defaultSubscriptionIconValue,
} from "@subtrack/domain/subscription-icons";
import {
  primaryKey,
  sqliteTable,
  text,
  integer,
  real,
  index,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
export const timestamps = {
  updatedAt: integer("updated_at", {
    mode: "timestamp_ms",
  })
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .notNull()
    .$onUpdate(() => new Date()),
  createdAt: integer("created_at", {
    mode: "timestamp_ms",
  })
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .notNull(),
};
export function array<T>(name: string) {
  return text(name, { mode: "json" }).$type<T[]>();
}

export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", {
    mode: "boolean",
  })
    .default(false)
    .notNull(),
  image: text("image"),
  createdAt: integer("created_at", {
    mode: "timestamp_ms",
  })
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .notNull(),
  updatedAt: integer("updated_at", {
    mode: "timestamp_ms",
  })
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .$onUpdate(() => new Date())
    .notNull(),
  role: text("role", { enum: ROLE }).default("user"),
  locale: text("locale", { enum: APP_LOCALES })
    .notNull()
    .default(DEFAULT_LOCALE),
  timeZone: text("time_zone").notNull().default(DEFAULT_TIME_ZONE),
  activeTheme: text("active_theme", { enum: THEMES }).notNull().default("rose"),
  defaultNotifyDaysBefore: integer("default_notify_days_before")
    .notNull()
    .default(3),
  defaultNotifyTime: text("default_notify_time")
    .notNull()
    .default(DEFAULT_NOTIFY_TIME),
  notificationMethod: text("notification_method", {
    enum: NOTIFICATION_METHODS,
  })
    .notNull()
    .default("email"),
  pushPreviewMode: text("push_preview_mode", { enum: PUSH_PREVIEW_MODES }).notNull().default("summary"),
  notificationPreferenceReviewed: integer("notification_preference_reviewed", { mode: "boolean" }).notNull().default(false),
  onboardingCompleted: integer("onboarding_completed", {
    mode: "boolean",
  })
    .notNull()
    .default(false),
  subscriptionManagementItemsSeeded: integer(
    "subscription_management_items_seeded",
    {
      mode: "boolean",
    },
  )
    .notNull()
    .default(false),
  banned: integer("banned", {
    mode: "boolean",
  }).default(false),
  banReason: text("ban_reason"),
  banExpires: integer("ban_expires", {
    mode: "timestamp_ms",
  }),
  twoFactorEnabled: integer("two_factor_enabled", {
    mode: "boolean",
  })
    .notNull()
    .default(false),
  stripeCustomerId: text("stripe_customer_id"),
});

export const session = sqliteTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: integer("expires_at", {
      mode: "timestamp_ms",
    }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: integer("created_at", {
      mode: "timestamp_ms",
    })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", {
      mode: "timestamp_ms",
    })
      .$onUpdate(() => new Date())
      .notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    impersonatedBy: text("impersonated_by"),
  },
  (table) => [index("session_userId_idx").on(table.userId)],
);

export const account = sqliteTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: integer("access_token_expires_at", {
      mode: "timestamp_ms",
    }),
    refreshTokenExpiresAt: integer("refresh_token_expires_at", {
      mode: "timestamp_ms",
    }),
    scope: text("scope"),
    password: text("password"),
    createdAt: integer("created_at", {
      mode: "timestamp_ms",
    })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", {
      mode: "timestamp_ms",
    })
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("account_userId_idx").on(table.userId)],
);

export const verification = sqliteTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: integer("expires_at", {
      mode: "timestamp_ms",
    }).notNull(),
    createdAt: integer("created_at", {
      mode: "timestamp_ms",
    })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", {
      mode: "timestamp_ms",
    })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)],
);

export const twoFactor = sqliteTable(
  "twoFactor",
  {
    id: text("id").primaryKey(),
    secret: text("secret").notNull(),
    backupCodes: text("backupCodes").notNull(),
    // Migration backfills legacy enrollment state; new enrollments are explicitly pending.
    verified: integer("verified", { mode: "boolean" }).notNull().default(true),
    failedVerificationCount: integer("failedVerificationCount")
      .notNull()
      .default(0),
    lockedUntil: integer("lockedUntil", { mode: "timestamp_ms" }),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [index("twoFactor_userId_idx").on(table.userId)],
);

export const adminLoginAttemptTable = sqliteTable("admin_login_attempt", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  failedCount: integer("failed_count").notNull().default(0),
  lockedUntil: integer("locked_until", {
    mode: "timestamp_ms",
  }),
  updatedAt: integer("updated_at", {
    mode: "timestamp_ms",
  })
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .notNull()
    .$onUpdate(() => new Date()),
  createdAt: integer("created_at", {
    mode: "timestamp_ms",
  })
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .notNull(),
});

export const subscription = sqliteTable("subscription", {
  id: text("id").primaryKey(),
  plan: text("plan").notNull(),
  referenceId: text("reference_id").notNull(),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  status: text("status").default("incomplete"),
  periodStart: integer("period_start", { mode: "timestamp_ms" }),
  periodEnd: integer("period_end", { mode: "timestamp_ms" }),
  trialStart: integer("trial_start", { mode: "timestamp_ms" }),
  trialEnd: integer("trial_end", { mode: "timestamp_ms" }),
  cancelAtPeriodEnd: integer("cancel_at_period_end", {
    mode: "boolean",
  }).default(false),
  cancelAt: integer("cancel_at", { mode: "timestamp_ms" }),
  canceledAt: integer("canceled_at", { mode: "timestamp_ms" }),
  endedAt: integer("ended_at", { mode: "timestamp_ms" }),
  seats: integer("seats"),
  billingInterval: text("billing_interval"),
  stripeScheduleId: text("stripe_schedule_id"),
});

export const userEntitlement = sqliteTable(
  "user_entitlement",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    source: text("source").notNull(),
    stripeSessionId: text("stripe_session_id"),
    stripePaymentIntentId: text("stripe_payment_intent_id"),
    grantedAt: integer("granted_at", { mode: "timestamp_ms" }).notNull(),
    revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
    metadata: text("metadata", { mode: "json" }),
    ...timestamps,
  },
  (table) => ({
    userIdx: index("user_entitlement_user_idx").on(table.userId),
    keyIdx: index("user_entitlement_key_idx").on(table.key),
    sessionIdx: uniqueIndex("user_entitlement_stripe_session_idx").on(
      table.stripeSessionId,
    ),
    paymentIntentIdx: uniqueIndex("user_entitlement_payment_intent_idx").on(
      table.stripePaymentIntentId,
    ),
  }),
);

export const subscriptionCategoryTable = sqliteTable(
  "subscription_category",
  {
    id: integer("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    key: text("key", { enum: SUBSCRIPTION_CATEGORY_KEYS }),
    name: text("name").notNull(),
    color: text("color", { enum: subscriptionColors })
      .notNull()
      .default(defaultSubscriptionColor),
    ...timestamps,
  },
  (table) => ({
    userIdx: index("subscription_category_user_idx").on(table.userId),
    userNameIdx: uniqueIndex("subscription_category_user_name_idx").on(
      table.userId,
      table.name,
    ),
    userKeyIdx: uniqueIndex("subscription_category_user_key_idx").on(
      table.userId,
      table.key,
    ),
  }),
);

export const subscriptionPaymentMethodTable = sqliteTable(
  "subscription_payment_method",
  {
    id: integer("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    type: text("type", { enum: PAYMENT_METHOD_TYPES })
      .notNull()
      .default("other"),
    ...timestamps,
  },
  (table) => ({
    userIdx: index("subscription_payment_method_user_idx").on(table.userId),
    userNameIdx: uniqueIndex("subscription_payment_method_user_name_idx").on(
      table.userId,
      table.name,
    ),
  }),
);

export const trackedSubscriptionTable = sqliteTable(
  "tracked_subscription",
  {
    id: integer("id").primaryKey(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    categoryId: integer("category_id").references(
      () => subscriptionCategoryTable.id,
      {
        onDelete: "set null",
      },
    ),
    paymentMethodId: integer("payment_method_id").references(
      () => subscriptionPaymentMethodTable.id,
      {
        onDelete: "set null",
      },
    ),
    serviceName: text("service_name").notNull(),
    serviceTemplateId: text("service_template_id"),
    planName: text("plan_name"),
    serviceUrl: text("service_url"),
    priceEditedByUser: integer("price_edited_by_user", { mode: "boolean" })
      .notNull()
      .default(false),
    status: text("status", { enum: TRACKED_SUBSCRIPTION_STATUSES })
      .notNull()
      .default("active"),
    color: text("color").notNull().default(defaultSubscriptionColor),
    iconType: text("icon_type").notNull().default(defaultSubscriptionIconType),
    iconValue: text("icon_value")
      .notNull()
      .default(defaultSubscriptionIconValue),
    billingIntervalMonths: integer("billing_interval_months")
      .$type<1 | 3 | 12>()
      .notNull(),
    cycle: text("cycle")
      .notNull()
      .generatedAlwaysAs(
        sql`case billing_interval_months when 1 then 'monthly' when 3 then 'quarterly' when 12 then 'yearly' end`,
      ),
    amount: real("amount").notNull(),
    currency: text("currency", { enum: SUPPORTED_CURRENCIES })
      .notNull()
      .default(DEFAULT_SUBSCRIPTION_CURRENCY),
    firstPaymentDate: text("first_payment_date"),
    firstScheduledBillingDate: text("first_scheduled_billing_date").notNull(),
    billingDay: integer("billing_day"),
    notifyDaysBefore: integer("notify_days_before").notNull().default(1),
    lastNotifiedAt: integer("last_notified_at", { mode: "timestamp_ms" }),
    lastNotifiedDate: text("last_notified_date"),
    lastNotifiedBillingDate: text("last_notified_billing_date"),
    canceledAt: integer("canceled_at", { mode: "timestamp_ms" }),
    cancellationUrl: text("cancellation_url"),
    cancellationMethod: text("cancellation_method", {
      enum: CANCELLATION_METHODS,
    }),
    cancellationMemo: text("cancellation_memo"),
    cancellationDeadlineMemo: text("cancellation_deadline_memo"),
    tags: array<string>("tags").notNull(),
    createIdempotencyKey: text("create_idempotency_key"),
    createIdempotencyHash: text("create_idempotency_hash"),
    ...timestamps,
  },
  (t) => [index("tracked_subscription_user_status_idx").on(t.userId, t.status)],
);

export type PublicTrackedSubscription = Omit<
  typeof trackedSubscriptionTable.$inferSelect,
  "createIdempotencyKey" | "createIdempotencyHash"
>;

// No subscription FK: keys survive subscription deletion to prevent re-creation.
export const subscriptionCreateKeyTable = sqliteTable(
  "subscription_create_key",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    requestHash: text("request_hash").notNull(),
    subscriptionId: integer("subscription_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);

export const pushSubscriptionTable = sqliteTable(
  "push_subscription",
  {
    id: integer("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    expirationTime: integer("expiration_time", { mode: "timestamp_ms" }),
    userAgent: text("user_agent"),
    ...timestamps,
  },
  (t) => ({
    userIdx: index("push_subscription_user_idx").on(t.userId),
    endpointIdx: uniqueIndex("push_subscription_endpoint_unique").on(t.endpoint),
  }),
);

export const subscriptionImageDailyUsage = sqliteTable(
  "subscription_image_daily_usage",
  {
    day: text("day").notNull(),
    accountKey: text("account_key").notNull(),
    attempts: integer("attempts").notNull(),
  },
  (table) => [primaryKey({ columns: [table.day, table.accountKey] })],
);

export const pushNotificationTest = sqliteTable(
  "push_notification_test",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    requestedAt: integer("requested_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
    confirmedAt: integer("confirmed_at"),
  },
  (table) => [
    index("push_notification_test_account_requested_idx").on(
      table.userId,
      table.requestedAt,
    ),
  ],
);
