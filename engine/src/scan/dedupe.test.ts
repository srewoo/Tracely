import { describe, expect, it } from 'vitest';
import type { Finding } from '@tracely/shared';
import { groupAndRank, problemWords } from './dedupe';

let n = 0;
function finding(title: string, line: number, excerpt: string, over: Partial<Finding> = {}): Finding {
  n += 1;
  return {
    id: `f${n}`, title, summary: 'Summary.', trigger: 't', severity: 'medium', severityRationale: '', confidence: 'low', confidenceRationale: '',
    flow: { name: 'x', inferred: true, steps: [] }, verify: 'v',
    evidence: [{ file: 'src/humanize/number.py', startLine: line, endLine: line + 2, excerpt, type: 'model-inferred' }],
    ...over,
  };
}

describe('scan finding grouping', () => {
  it('ignores the function name a finding leads with', () => {
    const f = finding('intcomma crashes on integers too large for float conversion', 154, 'def intcomma(value):\n    float(value)');
    expect([...problemWords(f)]).toEqual(['crashes', 'integers', 'large', 'float', 'conversion']);
  });

  it('merges one problem reported once per function into one finding citing each place', () => {
    const out = groupAndRank([
      finding('intcomma crashes on integers too large for float conversion', 154, 'def intcomma(value):'),
      finding('ordinal crashes on integers too large for float conversion', 103, 'def ordinal(value):'),
      finding('intword crashes on integers too large for float conversion', 231, 'def intword(value):'),
      finding('intcomma rejects negative ndigits with a formatting exception', 170, 'def intcomma(value, ndigits):'),
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]?.evidence.map((e) => e.startLine)).toEqual([154, 103, 231]);
    expect(out[0]?.summary).toContain('2 more places: ordinal (line 103), intword (line 231)');
  });

  it('keeps the same title in different files apart, and model findings apart from rule hits', () => {
    const a = finding('Error is caught and silently ignored', 3, 'catch {}');
    const b = finding('Error is caught and silently ignored', 9, 'catch {}', { evidence: [{ file: 'other.ts', startLine: 9, endLine: 9, excerpt: 'catch {}', type: 'model-inferred' }] });
    const c = finding('Error is caught and silently ignored', 20, 'catch {}', { evidence: [{ file: 'src/humanize/number.py', startLine: 20, endLine: 20, excerpt: 'catch {}', type: 'static' }] });
    expect(groupAndRank([a, b, c])).toHaveLength(3);
  });

  it('puts higher severity, then higher confidence, then double-checked findings first', () => {
    const low = finding('Low one has several words', 1, 'x', { severity: 'low' });
    const high = finding('High one has several words', 2, 'y', { severity: 'high' });
    const checked = finding('Checked medium finding here', 3, 'z', { confidence: 'medium', doubleChecked: true });
    const plain = finding('Plain medium finding there', 4, 'w', { confidence: 'medium' });
    expect(groupAndRank([low, plain, checked, high]).map((f) => f.id)).toEqual([high.id, checked.id, plain.id, low.id]);
  });
});
