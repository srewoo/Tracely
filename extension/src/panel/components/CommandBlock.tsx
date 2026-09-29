import { useState } from 'preact/hooks';

export function CommandBlock({ command }: { readonly command: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard access can be denied. The command stays selectable text.
      setCopied(false);
    }
  };
  return (
    <div class="command">
      <code>{command}</code>
      <button class="btn btn-sm" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy'}</button>
    </div>
  );
}
