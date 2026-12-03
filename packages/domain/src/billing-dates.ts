import {
  diffCalendarDays,
  getLocalDateString,
  isValidDateString,
  normalizeDateString,
  resolveTimeZone,
} from "./time-zone";

export const BILLING_CYCLES = ["monthly", "quarterly", "yearly"] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];

const monthsPerCycle: Record<BillingCycle, 1 | 3 | 12> = {
  monthly: 1,
  quarterly: 3,
  yearly: 12,
};

export const billingIntervalForCycle = (cycle: string) =>
  monthsPerCycle[cycle as BillingCycle];

export const isBillingCycle = (value: string): value is BillingCycle =>
  BILLING_CYCLES.includes(value as BillingCycle);

const monthIndex = (value: string) => {
  const [year, month] = value.split("-").map(Number);
  return year * 12 + month - 1;
};

function scheduleFromInitialDate(date: string, cycle: string): BillingSchedule {
  const first = normalizeDateString(date);
  return toBillingSchedule({
    firstScheduledBillingDate: first,
    cycle,
    billingDay: Number(first.slice(-2)),
  });
}

export const nextBillingDateOnOrAfter = (
  first: string,
  cycle: string,
  date: string,
) => getNextBillingDate(scheduleFromInitialDate(first, cycle), date);

export const billingDatesBetween = (
  first: string,
  cycle: string,
  start: string,
  end: string,
) => getBillingDatesBetween(scheduleFromInitialDate(first, cycle), start, end);

export const computeNextBilling = (
  firstPaymentDate: string,
  cycle: string,
  options: { timeZone?: string; now?: Date } = {},
) => {
  const today = getLocalDateString(
    options.now ?? new Date(),
    resolveTimeZone(options.timeZone),
  );
  const next = nextBillingDateOnOrAfter(firstPaymentDate, cycle, today);
  // Preserve malformed historic data rather than silently inventing a monthly schedule.
  // Callers deciding whether to notify must use the nullable occurrence helper.
  if (next === null)
    return { nextBillingAt: firstPaymentDate, daysUntilNextBilling: 0 };
  return {
    nextBillingAt: next,
    daysUntilNextBilling: diffCalendarDays(next, today),
  };
};

export type BillingDayRule =
  | { type: "fixed_day"; day: number }
  | { type: "last_day" };
export type BillingSchedule = {
  firstScheduledBillingDate: string;
  intervalMonths: 1 | 3 | 12;
  dayRule: BillingDayRule;
};

export type BillingScheduleFields = {
  firstScheduledBillingDate: string;
  cycle: string;
  billingDay: number | null;
};

export function toBillingSchedule(
  fields: BillingScheduleFields,
): BillingSchedule {
  return {
    firstScheduledBillingDate: fields.firstScheduledBillingDate,
    intervalMonths: monthsPerCycle[fields.cycle as BillingCycle],
    dayRule:
      fields.billingDay === null
        ? { type: "last_day" }
        : { type: "fixed_day", day: fields.billingDay },
  };
}

function occurrence(schedule: BillingSchedule, period: number) {
  const first = schedule.firstScheduledBillingDate;
  if (period === 0) return first;
  const day = schedule.dayRule.type === "last_day" ? 31 : schedule.dayRule.day;
  const target = monthIndex(first) + period * schedule.intervalMonths;
  const year = Math.floor(target / 12);
  const month = (target % 12) + 1;
  if (year > 9999) return null;
  const prefix = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
  for (let candidate = day; candidate >= 1; candidate--) {
    const date = `${prefix}-${String(candidate).padStart(2, "0")}`;
    if (isValidDateString(date)) return date;
  }
  return null;
}

export function getNextBillingDate(
  schedule: BillingSchedule,
  date: string,
): string | null {
  const first = schedule.firstScheduledBillingDate;
  if (
    !isValidDateString(first) ||
    !isValidDateString(date) ||
    ![1, 3, 12].includes(schedule.intervalMonths)
  )
    return null;
  if (
    schedule.dayRule.type === "fixed_day" &&
    (!Number.isInteger(schedule.dayRule.day) ||
      schedule.dayRule.day < 1 ||
      schedule.dayRule.day > 31)
  )
    return null;
  const period = Math.max(
    0,
    Math.floor(
      (monthIndex(date) - monthIndex(first)) / schedule.intervalMonths,
    ),
  );
  const next = occurrence(schedule, period);
  return next !== null && next < date ? occurrence(schedule, period + 1) : next;
}

export function getBillingDatesBetween(
  schedule: BillingSchedule,
  start: string,
  end: string,
): string[] {
  const dates: string[] = [];
  if (!isValidDateString(end)) return dates;
  let next = getNextBillingDate(schedule, start);
  while (next && next <= end) {
    dates.push(next);
    const period =
      (monthIndex(next) - monthIndex(schedule.firstScheduledBillingDate)) /
      schedule.intervalMonths;
    next = occurrence(schedule, period + 1);
  }
  return dates;
}

export function computeScheduledBilling(
  fields: BillingScheduleFields,
  options: { timeZone?: string; now?: Date } = {},
) {
  const today = getLocalDateString(
    options.now ?? new Date(),
    resolveTimeZone(options.timeZone),
  );
  const next = getNextBillingDate(toBillingSchedule(fields), today);
  return {
    nextBillingAt: next ?? fields.firstScheduledBillingDate,
    daysUntilNextBilling: next ? diffCalendarDays(next, today) : 0,
  };
}

export function matchesBillingDay(date: string, rule: string) {
  if (!isValidDateString(date)) return true;
  const day = Number(date.slice(-2));
  return (
    (rule !== "last_day" && day === Number(rule)) ||
    ((rule === "last_day" || day < Number(rule)) &&
      !isValidDateString(date.slice(0, 8) + String(day + 1).padStart(2, "0")))
  );
}
