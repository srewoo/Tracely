export type Editor = 'vscode' | 'cursor' | 'antigravity' | 'jetbrains' | 'claude-code';

export const EDITOR_LABELS: Readonly<Record<Editor, string>> = {
  vscode: 'Visual Studio Code',
  cursor: 'Cursor',
  antigravity: 'Antigravity IDE',
  jetbrains: 'JetBrains IDE (via Toolbox)',
  'claude-code': 'Claude Code (terminal, prompt pre-filled)',
};

/** What the evidence button says: Claude Code starts a session about the line instead of opening a file. */
export const editorAction = (editor: Editor): string => (editor === 'claude-code' ? 'Ask Claude Code' : 'Open in editor');

export function editorLink(editor: Editor, repoPath: string, file: string, line: number): string {
  // A Windows path (C:\code\shop) works as /C:/code/shop in these links.
  const root = repoPath.replaceAll('\\', '/').replace(/\/+$/, '').replace(/^(?=[A-Za-z]:)/, '/');
  const relative = file.replace(/^\/+/, '');
  if (editor === 'jetbrains') {
    // Toolbox resolves the project by folder name; the path is relative to it.
    const project = root.split('/').pop() ?? '';
    return `jetbrains://idea/navigate/reference?project=${encodeURIComponent(project)}&path=${encodeURIComponent(relative)}:${line}`;
  }
  if (editor === 'claude-code') {
    // claude-cli://open starts a terminal session in `cwd` with `q` in the prompt box; nothing is sent until
    // the user presses Enter. It can't open a file at a line, so the prompt names it.
    const prompt = `Look at ${relative} around line ${line} (flagged by Tracely) and explain what it does and whether it is a bug.`;
    return `claude-cli://open?cwd=${encodeURIComponent(root.replace(/^\/(?=[A-Za-z]:)/, ''))}&q=${encodeURIComponent(prompt)}`;
  }
  // VS Code and its forks open `<scheme>://file/<absolute path>:<line>`. Antigravity IDE (2.x) registers
  // antigravity-ide://, not antigravity://.
  const scheme = editor === 'antigravity' ? 'antigravity-ide' : editor;
  return `${scheme}://file${encodeURI(`${root}/${relative}`)}:${line}`;
}
