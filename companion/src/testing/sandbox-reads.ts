import { posix } from 'node:path';

// Toolchains and their download caches kept in the home folder: readable, never writable.
const COMMON = ['.nvm', '.volta', '.fnm', '.asdf', '.sdkman', '.npm', '.cache', '.yarn', '.bun', '.deno', '.pyenv', '.rbenv', '.gem',
  '.cargo', '.rustup', 'go', '.m2', '.gradle', '.nuget/packages', '.composer', '.local/bin', '.local/lib',
  '.local/share/uv', '.local/share/pnpm', '.local/share/mise', '.local/share/virtualenvs'];
const MAC = ['Library/pnpm', 'Library/Python', 'Library/Caches/pip', 'Library/Caches/ms-playwright'];
const LINUX = ['.local/share/fnm'];
const VARS = ['GOPATH', 'GOROOT', 'GOMODCACHE', 'NVM_DIR', 'PYENV_ROOT', 'RBENV_ROOT', 'CARGO_HOME', 'RUSTUP_HOME', 'JAVA_HOME',
  'MAVEN_HOME', 'M2_HOME', 'GRADLE_USER_HOME', 'VIRTUAL_ENV', 'CONDA_PREFIX', 'GEM_HOME', 'DOTNET_ROOT', 'BUNDLE_PATH'] as const;

/** Credentials that sit inside the folders above, or elsewhere under an allowed path. */
export const TOOL_CREDENTIALS = ['.cargo/credentials', '.cargo/credentials.toml', '.m2/settings.xml', '.m2/settings-security.xml',
  '.gradle/gradle.properties', '.gem/credentials', '.composer/auth.json', '.nuget/NuGet', '.cache/huggingface/token'];

/** Folders under home a test may read, before narrowing. PATH entries cover tools installed elsewhere in home. */
export function toolFolders(home: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string[] {
  const listed = [...COMMON, ...(platform === 'darwin' ? MAC : LINUX)].map((d) => posix.join(home, d));
  const named = VARS.flatMap((k) => env[k] ?? []);
  const onPath = (env.PATH ?? '').split(':').filter(posix.isAbsolute);
  return [...listed, ...named, ...onPath];
}
