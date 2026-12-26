/**
 * Characters that change how code reads without showing: everything Unicode says to draw as nothing
 * (zero-width and format characters, variation selectors, tag characters, blank Hangul fillers),
 * bidirectional controls, line separators, and C0/C1 controls except tab, LF and CR.
 */
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\p{Default_Ignorable_Code_Point}\p{Bidi_Control}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029\ufff9-\ufffb]/gu;

export const hiddenChars = (text: string): string[] => text.match(HIDDEN) ?? [];

const escaped = (ch: string): string => `\\u{${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}}`;

/** The text with every invisible character written out, so a reviewer can see it. */
export const showHidden = (text: string): string => text.replace(HIDDEN, escaped).replace(/\r(?!$)/g, '\\u{000D}');
