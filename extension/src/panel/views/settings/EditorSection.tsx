import { updateSettings } from '../../actions/settings';
import { Section } from '../../components/Section';
import { EDITOR_LABELS, type Editor } from '../../editor';
import { settings } from '../../state';

const EDITORS = Object.keys(EDITOR_LABELS) as Editor[];

export function EditorSection() {
  return (
    <Section title="Editor" hint="Evidence links open files in this editor. JetBrains links need JetBrains Toolbox.">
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
