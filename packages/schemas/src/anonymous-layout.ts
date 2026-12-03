import { userConfigSchema } from "./user-config";

export const anonymousLayout = () => ({
  user: null,
  userConfig: userConfigSchema.parse({}),
  isAdmin: false,
  currentPlan: {
    planName: "Free",
    isPremium: false,
    isPendingCancel: false,
    status: null,
    accessEndsAt: null,
    hasSubscriptionAccess: false,
    hasLifetimeEntitlement: false,
  },
});
