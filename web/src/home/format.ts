export function ago(stamp: string): string {
  const seconds = (Date.now() - new Date(stamp).getTime()) / 1000;
  if (seconds < 60) return 'Just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 172800) return 'Yesterday';
  if (seconds < 2592000) return `${Math.floor(seconds / 86400)}d ago`;
  return new Date(stamp).toLocaleDateString();
}

/** "-12.4%": the sign stays, so that more tokens never reads as a saving. */
export const percent = (value: number, digits = 0) => `${value > 0 ? '+' : ''}${value.toFixed(digits)}%`;
