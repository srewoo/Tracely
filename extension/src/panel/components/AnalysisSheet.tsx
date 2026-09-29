import { useState } from 'preact/hooks';
import { analysisPrefill, sheetOpen } from '../state';
import { InvestigateForm } from './InvestigateForm';
import { ScanForm } from './ScanForm';
import { Sheet } from './Sheet';

const close = (): void => { sheetOpen.value = false; };

/** One sheet, two jobs: investigate a reported symptom, or scan a scope for risks. */
export function AnalysisSheet() {
  const [intent, setIntent] = useState<'investigate' | 'scan'>('investigate');
  const prefilled = analysisPrefill.peek() !== null;
  return (
    <Sheet title={intent === 'investigate' ? 'Investigate an issue' : 'Find risks'} onClose={close}>
      {!prefilled && (
        <div class="segmented" role="radiogroup" aria-label="What to do">
          <button type="button" role="radio" aria-checked={intent === 'investigate'} onClick={() => setIntent('investigate')}>Investigate</button>
          <button type="button" role="radio" aria-checked={intent === 'scan'} onClick={() => setIntent('scan')}>Find risks</button>
        </div>
      )}
      {intent === 'investigate' ? <InvestigateForm /> : <ScanForm />}
    </Sheet>
  );
}
