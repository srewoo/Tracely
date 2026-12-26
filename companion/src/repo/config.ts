import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { Finding } from '@tracely/shared';
import { isNotFound } from '../fsutil';
import { log } from '../log';
import { readRepoText } from '../repo-read';

/**
 * `.tracely/config.json`, committed by the team that owns the repository: which paths scans skip, and
 * findings the team has already judged not to be bugs, with the reason. It comes from the repository, so
 * it is untrusted: a strict schema, size limits, globs and plain text only. Nothing in it is executed.
 *
 * {
 *   "exclude": ["legacy/**", "**\/*.generated.ts"],
 *   "include": ["src/**"],
 *   "dismissed": [{ "path": "src/pricing/**", "title": "rounding", "reason": "Prices are whole cents; rounding is intended." }]
 * }
 */
export const CONFIG_PATH = '.tracely/config.json';
const MAX_BYTES = 64 * 1024;

const Glob = z.string().trim().min(1).max(200);
const DismissalSchema = z.object({
  /** Glob over the finding's primary file. */
  path: Glob.optional(),
  /** Case-insensitive text the finding's title contains. */
  title: z.string().trim().min(3).max(200).optional(),
  reason: z.string().trim().min(1).max(500),
}).strict().refine((d) => d.path !== undefined || d.title !== undefined, { message: 'a dismissal needs a path or a title' });

const ConfigSchema = z.object({
  version: z.literal(1).optional(),
  exclude: z.array(Glob).max(100).default([]),
  include: z.array(Glob).max(100).default([]),
  dismissed: z.array(DismissalSchema).max(200).default([]),
}).strict();

export type RepoConfig = z.infer<typeof ConfigSchema>;
export type Dismissal = z.infer<typeof DismissalSchema>;
export interface LoadedConfig {
  readonly config: RepoConfig;
  /** none: no file; loaded; invalid: present but rejected, so nothing in it applies. */
  readonly status: 'none' | 'loaded' | 'invalid';
  readonly error?: string;
}

const EMPTY: RepoConfig = { exclude: [], include: [], dismissed: [] };

export async function loadRepoConfig(repoPath: string): Promise<LoadedConfig> {
  const path = join(repoPath, CONFIG_PATH);
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink() || !info.isFile()) return { config: EMPTY, status: 'invalid', error: `${CONFIG_PATH} must be a regular file.` };
    if (info.size > MAX_BYTES) return { config: EMPTY, status: 'invalid', error: `${CONFIG_PATH} is larger than 64 KB.` };
    const text = await readRepoText(repoPath, CONFIG_PATH);
    if (text === null) return { config: EMPTY, status: 'invalid', error: `${CONFIG_PATH} must be inside the repository.` };
    const parsed = ConfigSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      const error = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.') || 'file'}: ${i.message}`).join('; ');
      log('warn', `ignoring ${CONFIG_PATH}: ${error}`);
      return { config: EMPTY, status: 'invalid', error };
    }
    return { config: parsed.data, status: 'loaded' };
  } catch (err) {
    if (isNotFound(err)) return { config: EMPTY, status: 'none' };
    log('warn', `ignoring unreadable ${CONFIG_PATH}`, err);
    return { config: EMPTY, status: 'invalid', error: `${CONFIG_PATH} is not valid JSON.` };
  }
}

/**
 * Glob to RegExp, gitignore-style: `*` and `?` stay within one path segment, `**` spans segments, a
 * pattern without a slash matches at any depth, and a trailing slash means everything under a directory.
 */
export function globToRegExp(glob: string): RegExp {
  let g = glob.trim().replace(/^\.\//, '');
  if (g.endsWith('/')) g += '**';
  const anywhere = !g.includes('/');
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i] ?? '';
    if (c === '*' && g[i + 1] === '*') {
      if (g[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i += 1; }
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${anywhere ? '(?:.*/)?' : ''}${re}$`);
}

const matcher = (globs: readonly string[]): ((file: string) => boolean) => {
  const res = globs.map(globToRegExp);
  return (file) => res.some((r) => r.test(file));
};

/** Whether a file is in scope: inside `include` when it is set, and never inside `exclude`. */
export function scopeFilter(config: RepoConfig): (file: string) => boolean {
  const included = config.include.length > 0 ? matcher(config.include) : () => true;
  const excluded = matcher(config.exclude);
  return (file) => included(file) && !excluded(file);
}

/** The team dismissal a finding falls under, if any. */
export function dismissalFor(config: RepoConfig, f: Pick<Finding, 'title' | 'evidence'>): Dismissal | undefined {
  const file = f.evidence[0]?.file ?? '';
  const title = f.title.toLowerCase();
  return config.dismissed.find((d) => (d.path === undefined || globToRegExp(d.path).test(file)) && (d.title === undefined || title.includes(d.title.toLowerCase())));
}
