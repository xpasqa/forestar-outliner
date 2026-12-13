const pad = (n: number) => String(n).padStart(2, "0");

export function toISO(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function todayISO(): string {
  return toISO(new Date());
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return toISO(new Date(y, m - 1, d + days));
}

export function fromISO(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function diffDays(iso: string, base = todayISO()): number {
  return Math.round((fromISO(iso).getTime() - fromISO(base).getTime()) / 86_400_000);
}

const DAYS: Record<string, number> = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
};

/** Next date with the given weekday (today counts if it matches). */
function nextWeekday(day: number, from = todayISO()): string {
  const now = fromISO(from).getDay();
  return addDays(from, (day - now + 7) % 7);
}

/** Relative keywords. "nextweek" = next Monday, "nextmonth" = 1st of next month. */
const KEYWORDS: Record<string, () => string> = {
  today: () => todayISO(),
  tod: () => todayISO(),
  tom: () => addDays(todayISO(), 1),
  tmr: () => addDays(todayISO(), 1),
  tomorrow: () => addDays(todayISO(), 1),
  yesterday: () => addDays(todayISO(), -1),
  weekend: () => {
    const now = new Date().getDay();
    return now === 0 ? todayISO() : nextWeekday(6);
  },
  nextweek: () => nextWeekday(1, addDays(todayISO(), 1)),
  nextmonth: () => {
    const d = new Date();
    return toISO(new Date(d.getFullYear(), d.getMonth() + 1, 1));
  },
};

export function resolveKeyword(k: keyof typeof KEYWORDS): string {
  return KEYWORDS[k]();
}

/** Turn a date token (without "@") into an ISO date, or null if it is not a date. */
export function parseDateToken(raw: string): string | null {
  const t = raw.toLowerCase().replace(/[-_]/g, "");
  if (t in KEYWORDS) return KEYWORDS[t]();
  if (t in DAYS) return nextWeekday(DAYS[t]);
  const today = todayISO();
  let m = /^\+(\d{1,3})d?$/.exec(t);
  if (m) return addDays(today, Number(m[1]));
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(t) ?? /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw);
  if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = /^(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?$/.exec(t);
  if (m) {
    const day = +m[1], month = +m[2];
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    let year = m[3] ? +m[3] : new Date().getFullYear();
    if (year < 100) year += 2000;
    let iso = `${year}-${pad(month)}-${pad(day)}`;
    if (!m[3] && diffDays(iso) < 0) iso = `${year + 1}-${pad(month)}-${pad(day)}`;
    return iso;
  }
  return null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_NAMES_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Monday of the week containing `iso` (weeks run Monday to Sunday). */
export function weekStart(iso = todayISO()): string {
  const dow = fromISO(iso).getDay();
  return addDays(iso, -((dow + 6) % 7));
}

/** "Today", "Tomorrow", or "Wednesday, 10 Dec" for week headings. */
export function formatDay(iso: string): string {
  const d = diffDays(iso);
  const date = fromISO(iso);
  const long = `${DAY_NAMES_LONG[date.getDay()]}, ${date.getDate()} ${MONTHS[date.getMonth()]}`;
  if (d === 0) return `Today · ${long}`;
  if (d === 1) return `Tomorrow · ${long}`;
  return long;
}

export type DueTone = "overdue" | "today" | "soon" | "later";

export function formatDue(iso: string): { label: string; tone: DueTone } {
  const d = diffDays(iso);
  const date = fromISO(iso);
  let label: string;
  if (d === 0) label = "Today";
  else if (d === 1) label = "Tomorrow";
  else if (d === -1) label = "Yesterday";
  else if (d > 1 && d < 7) label = DAY_NAMES[date.getDay()];
  else {
    label = `${MONTHS[date.getMonth()]} ${date.getDate()}`;
    if (date.getFullYear() !== new Date().getFullYear()) label += ` ${date.getFullYear()}`;
  }
  const tone: DueTone = d < 0 ? "overdue" : d === 0 ? "today" : d <= 3 ? "soon" : "later";
  return { label, tone };
}
