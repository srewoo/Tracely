import { updateSettings } from '../../actions/settings';
import { Section } from '../../components/Section';
import { formatTokens } from '../../components/Locality';
import { settings } from '../../state';
import { ModelPicker } from '../../components/ModelPicker';

const LINES = [50_000, 100_000, 250_000, 500_000, 1_000_000] as const;
const MINUTES = [5, 10, 15, 30, 60] as const;
const REQUEST_TOKENS = [32_000, 64_000, 100_000, 200_000, 500_000, 1_000_000] as const;
const SCAN_TOKENS = [100_000, 250_000, 500_000, 1_000_000, 2_000_000, 5_000_000] as const;

export function AnalysisSection() {
  const a = settings.value.analysis;
  const set = (patch: Partial<typeof a>): void => updateSettings((s) => ({ ...s, analysis: { ...s.analysis, ...patch } }));
  return (
    <>
    <Section title="Model limits" hint="Remote providers bill by token. A request never exceeds the model's own context limit either; local models stay at 32k so they fit in memory.">
      <div class="stack">
        <label class="field"><span>Maximum tokens per request</span>
          <select class="input" value={String(a.maxRequestTokens)} onChange={(e) => set({ maxRequestTokens: Number(e.currentTarget.value) })}>
            {REQUEST_TOKENS.map((n) => <option key={n} value={n}>{formatTokens(n)} tokens</option>)}
          </select>
        </label>
        <label class="field"><span>Maximum tokens per scan (all requests together)</span>
          <select class="input" value={String(a.maxScanTokens)} onChange={(e) => set({ maxScanTokens: Number(e.currentTarget.value) })}>
            {SCAN_TOKENS.map((n) => <option key={n} value={n}>{formatTokens(n)} tokens</option>)}
          </select>
        </label>
      </div>
    </Section>
    <Section title="Second review" hint="Every model finding gets a second, skeptical review before it is shown. A stronger model here tells real bugs from false alarms better, at little extra cost: it reads a few short excerpts per finding, not the whole scope. Its provider needs your consent like the analysis model's.">
      <label class="check">
        <input type="checkbox" checked={a.reviewModel !== null} onChange={(e) => set({ reviewModel: e.currentTarget.checked ? (settings.value.defaultModel ?? null) : null })} />
        <span>Use a different model for the second review</span>
      </label>
      {a.reviewModel !== null && <ModelPicker label="Second-review model" value={a.reviewModel} onChange={(choice) => set({ reviewModel: choice })} />}
    </Section>
    <Section title="Scan limits" hint="Scans larger than the line limit ask before they start. A scan that runs past the time limit stops and keeps the results it has.">
      <div class="stack">
        <label class="field"><span>Maximum lines of code per scan</span>
          <select class="input" value={String(a.maxLines)} onChange={(e) => set({ maxLines: Number(e.currentTarget.value) })}>
            {LINES.map((n) => <option key={n} value={n}>{n.toLocaleString()} lines</option>)}
          </select>
        </label>
        <label class="field"><span>Maximum scan time</span>
          <select class="input" value={String(a.maxMinutes)} onChange={(e) => set({ maxMinutes: Number(e.currentTarget.value) })}>
            {MINUTES.map((m) => <option key={m} value={m}>{m} minutes</option>)}
          </select>
        </label>
      </div>
    </Section>
    </>
  );
}
