export const maxSubscriptionAmount = 1_000_000;

export const hasAtMostTwoDecimalPlaces = (value: number): boolean =>
  Math.abs(Math.round(value * 100) - value * 100) < 1e-8;
