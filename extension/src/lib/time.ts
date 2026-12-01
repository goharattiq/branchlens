/** "just now", "5m ago", "2h ago", "3d ago", "2mo ago", "1y ago". Future timestamps read as "just now". */
export function relativeTime(unixSeconds: number, nowMs: number): string {
  const sec = Math.floor(nowMs / 1000 - unixSeconds);
  if (sec < 60) return 'just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

/** `YYYY-MM-DD` in the reader's own timezone, so "today" means today where they are. */
export function dayKey(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** "Today", "Yesterday", else a short date such as "Mon 24 Nov" (or with the year, if not this one). */
export function dayLabel(dayKeyValue: string, nowMs: number): string {
  const now = new Date(nowMs);
  if (dayKeyValue === dayKey(nowMs / 1000)) return 'Today';
  if (dayKeyValue === dayKey(nowMs / 1000 - 86400)) return 'Yesterday';
  const d = new Date(`${dayKeyValue}T00:00:00`);
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString(undefined, {
    weekday: 'short', day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }),
  });
}
