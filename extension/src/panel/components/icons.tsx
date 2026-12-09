export function Mark({ size = 18 }: { readonly size?: number }) {
  return (
    // Same drawing as icons/icon-small.svg, the toolbar icon.
    <svg class="mark" width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#212B35" />
      <path d="M8.5 10 H13 Q17 10 17 14 V18 Q17 22 21 22" stroke="#DCE3EA" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="8.5" cy="10" r="2.6" fill="#DCE3EA" />
      <circle cx="22.5" cy="22" r="4" fill="#7FA6EE" />
    </svg>
  );
}

export function LockGlyph() {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <rect x="2" y="5.5" width="8" height="5.5" rx="1.5" stroke="currentColor" stroke-width="1.2" />
      <path d="M4 5.5V4a2 2 0 1 1 4 0v1.5" stroke="currentColor" stroke-width="1.2" />
    </svg>
  );
}

export function CloudGlyph() {
  return (
    <svg width="12" height="11" viewBox="0 0 14 12" fill="none" aria-hidden="true">
      <path d="M4 10h6.5a2.5 2.5 0 0 0 .4-5A3.5 3.5 0 0 0 4.2 4.3 2.9 2.9 0 0 0 4 10Z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" />
    </svg>
  );
}

export function GearGlyph() {
  return (
    // A toothed cog, so it can't be mistaken for a sun (theme toggle). Shape from Lucide's "settings" icon (ISC licence).
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}
