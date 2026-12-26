import { execFile } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { TracelyError } from '@tracely/shared';
import { gitBaseEnv, which } from '../exec-env';
import { harmless } from './config-allowlist';

// Filters, includes and the like can't be switched off with -c (their names aren't known in advance), so a
// repository is refused unless every setting of its own is one known to be harmless.

// A character that could split a line differently for another reader, or hide part of a name.
// eslint-disable-next-line no-control-regex
const UNPRINTABLE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

interface Entry { readonly key: string; readonly value: string }

/** `scope NUL key LF value NUL` records; only the repository's own scopes are kept. */
function repoEntries(output: string): Entry[] {
  const fields = output.split('\0');
  const entries: Entry[] = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    if (fields[i] !== 'local' && fields[i] !== 'worktree') continue;
    const [key = '', ...value] = (fields[i + 1] ?? '').split('\n');
    entries.push({ key, value: value.join('\n') });
  }
  return entries;
}

/** A git command that reads configuration and paths but runs nothing. */
function gitOutput(cwd: string, args: readonly string[]): Promise<string> {
  const bin = which('git');
  if (!bin) return Promise.reject(new TracelyError('INTERNAL', 'git was not found on PATH.'));
  // The same environment as every other call, so safe.directory applies here too.
  return new Promise((done, fail) => {
    execFile(bin, ['-c', 'core.fsmonitor=false', ...args], { cwd, env: gitBaseEnv(), maxBuffer: 10 * 1024 * 1024 }, (err, stdout) => {
      if (err) fail(new TracelyError('INTERNAL', "Tracely couldn't read this repository's Git configuration."));
      else done(stdout);
    });
  });
}

/** The folder holding the .git entry that applies to `dir`. */
function checkoutOf(dir: string): string {
  return existsSync(join(dir, '.git')) || dir === dirname(dir) ? dir : checkoutOf(dirname(dir));
}

/**
 * core.worktree is how submodules find their files; anything pointing elsewhere redirects reads and
 * writes. Git is asked where it really works, since a symlink makes the value's spelling meaningless.
 */
async function redirectsWorktree(cwd: string): Promise<boolean> {
  try {
    const top = (await gitOutput(cwd, ['rev-parse', '--show-toplevel'])).replace(/\n$/, '');
    return realpathSync(top) !== checkoutOf(realpathSync(cwd));
  } catch {
    // Git works somewhere this folder isn't inside.
    return true;
  }
}

async function offends(cwd: string, { key, value }: Entry): Promise<boolean> {
  if (UNPRINTABLE.test(key) || UNPRINTABLE.test(value)) return true;
  if (key === 'core.worktree') return redirectsWorktree(cwd);
  return !harmless(key, value);
}

const shown = (key: string): string => key.replace(new RegExp(UNPRINTABLE, 'g'), '?').slice(0, 80);

/** Refuses a repository whose own config has a setting not known to be harmless. Read without following includes. */
export async function assertSafeRepoConfig(cwd: string): Promise<void> {
  const entries = repoEntries(await gitOutput(cwd, ['config', '--list', '--show-scope', '--no-includes', '-z']));
  const bad: string[] = [];
  for (const entry of entries) if (await offends(cwd, entry)) bad.push(shown(entry.key));
  if (bad.length === 0) return;
  const unique = [...new Set(bad)];
  const names = `${unique.slice(0, 6).join(', ')}${unique.length > 6 ? ` and ${unique.length - 6} more` : ''}`;
  throw new TracelyError('BAD_REQUEST', `Tracely won't use this repository: its Git config (.git/config) sets ${names}, which Tracely doesn't accept, because settings like these can make Git run programs or read other places. Remove each with "git config --local --unset <name>", or move it to your global Git config, then try again.`);
}
