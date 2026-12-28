import { updateSettings } from '../../actions/settings';
import { Section } from '../../components/Section';
import { EDITOR_LABELS, type Editor } from '../../editor';
import { settings } from '../../state';

const EDITORS = Object.keys(EDITOR_LABELS) as Editor[];

export function EditorSection() {
  return (
    <Section title="Editor" hint="Evidence links open files in this editor once you set the repository's folder path under Manage on the Overview tab; until then, links to cloned repositories open on their Git host. JetBrains links need JetBrains Toolbox. Claude Code opens a terminal session in the repository with a prompt about that line, ready for you to edit and send; run claude once on this machine first so its link handler is registered.">
      <label class="field">
        <span>Open files in</span>
        <select class="input" value={settings.value.editor} onChange={(e) => {
          const editor = EDITORS.find((x) => x === e.currentTarget.value) ?? 'vscode';
          updateSettings((s) => ({ ...s, editor }));
        }}>
          {EDITORS.map((e) => <option key={e} value={e}>{EDITOR_LABELS[e]}</option>)}
        </select>
      </label>
    </Section>
  );
}
