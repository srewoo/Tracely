/** Languages Tracely parses. Each name is also its grammar's file name: tree-sitter-<lang>.wasm. */
const LANGS = ['typescript', 'tsx', 'javascript', 'python', 'java', 'go', 'ruby', 'c-sharp', 'php', 'rust', 'cpp'] as const;
export type Lang = (typeof LANGS)[number];

export const grammarFile = (lang: Lang): string => `tree-sitter-${lang}.wasm`;

/** Every file the parser loads, for whoever packages the engine. */
export const GRAMMAR_FILES: readonly string[] = ['tree-sitter.wasm', ...LANGS.map(grammarFile)];
