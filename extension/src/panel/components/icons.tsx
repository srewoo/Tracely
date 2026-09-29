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
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="2.2" stroke="currentColor" stroke-width="1.3" />
      <path d="M8 1.8v1.6M8 12.6v1.6M14.2 8h-1.6M3.4 8H1.8M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1M12.4 12.4l-1.1-1.1M4.7 4.7 3.6 3.6"
        stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
    </svg>
  );
}
