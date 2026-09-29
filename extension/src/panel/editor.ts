export type Editor = 'vscode' | 'cursor' | 'jetbrains';

export const EDITOR_LABELS: Readonly<Record<Editor, string>> = {
  vscode: 'Visual Studio Code',
  cursor: 'Cursor',
  jetbrains: 'JetBrains IDE (via Toolbox)',
};

export function editorLink(editor: Editor, repoPath: string, file: string, line: number): string {
  const root = repoPath.replace(/\/+$/, '');
  const relative = file.replace(/^\/+/, '');
  if (editor === 'jetbrains') {
    // Toolbox resolves the project by folder name; the path is relative to it.
    const project = root.split('/').pop() ?? '';
    return `jetbrains://idea/navigate/reference?project=${encodeURIComponent(project)}&path=${encodeURIComponent(relative)}:${line}`;
  }
  return `${editor}://file${encodeURI(`${root}/${relative}`)}:${line}`;
}
