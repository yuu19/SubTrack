type Schedule = {
  firstPaymentDate?: string | null;
  lastPaymentDate?: string | null;
  nextBillingDate?: string | null;
  billingDay?: number | "last_day" | null;
};

// Confirmation depends on the original evidence even after the user fills the gaps.
export function needsScheduleConfirmation(original: Schedule) {
  return Boolean(
    original.lastPaymentDate &&
    (!original.nextBillingDate || !original.billingDay),
  );
}

export function reviewPaymentDates(
  {
    firstPaymentDate: first,
    lastPaymentDate: last,
    nextBillingDate: next,
  }: Schedule,
  today: string,
) {
  const fields: string[] = [];
  if (last && last > today) fields.push("lastPaymentDate");
  if (next && (next < today || (last && next <= last)))
    fields.push("nextBillingDate");
  if (first && ((last && first > last) || (next && first > next)))
    fields.push("firstPaymentDate");
  return fields;
}
