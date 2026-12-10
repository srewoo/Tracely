export const VERSION = '0.4.0';
/** Oldest companion this extension accepts. */
export const MIN_COMPANION = '0.4.0';
/** Oldest extension this companion accepts. */
export const MIN_EXTENSION = '0.4.0';
export const NATIVE_HOST = 'com.tracely.companion';

export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}
