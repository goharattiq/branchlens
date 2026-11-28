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
