import { useState } from 'preact/hooks';
import { analysisPrefill, scanPrefill, sheetOpen } from '../state';
import { InvestigateForm } from './InvestigateForm';
import { ScanForm } from './ScanForm';
import { Sheet } from './Sheet';

const close = (): void => { sheetOpen.value = false; };

/** One sheet, two jobs: investigate a reported symptom, or scan a scope for risks. */
export function AnalysisSheet() {
  // A rescan opens straight on the scan form.
  const [intent, setIntent] = useState<'investigate' | 'scan'>(scanPrefill.peek() ? 'scan' : 'investigate');
  const prefilled = analysisPrefill.peek() !== null || scanPrefill.peek() !== null;
  return (
    <Sheet title={intent === 'investigate' ? 'Investigate a bug' : 'Scan for risks'} onClose={close}>
      {!prefilled && (
        <div class="mode-tabs" role="radiogroup" aria-label="What to do">
          <button type="button" role="radio" aria-checked={intent === 'investigate'} onClick={() => setIntent('investigate')}>Investigate</button>
          <button type="button" role="radio" aria-checked={intent === 'scan'} onClick={() => setIntent('scan')}>Scan</button>
        </div>
      )}
      {intent === 'investigate' ? <InvestigateForm /> : <ScanForm />}
    </Sheet>
  );
}
