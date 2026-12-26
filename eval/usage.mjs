// What an eval run really cost: the companion logs the token counts the provider billed for each request.
import { existsSync, readFileSync } from 'node:fs';

/** Sums the companion log's "model usage" lines. Log details are JSON strings. */
export function readUsage(logFile) {
  const total = { requests: 0, input: 0, cached: 0, cacheWrite: 0, output: 0, reasoning: 0 };
  if (!existsSync(logFile)) return total;
  for (const line of readFileSync(logFile, 'utf8').split('\n').filter(Boolean)) {
    const entry = JSON.parse(line);
    if (entry.message !== 'model usage') continue;
    const u = JSON.parse(entry.detail);
    total.requests += 1;
    for (const key of ['input', 'cached', 'cacheWrite', 'output', 'reasoning']) total[key] += u[key];
  }
  return total;
}

/**
 * Dollars at `price` (per 1M tokens), or null for a model with no listed price. Reasoning is part of output;
 * tokens read from or written to the cache are part of input, each at its own rate.
 */
export function costOf(usage, price) {
  if (!price) return null;
  const plain = usage.input - usage.cached - usage.cacheWrite;
  return (plain * price.input + usage.cached * price.cached + usage.cacheWrite * (price.cacheWrite ?? price.input) + usage.output * price.output) / 1e6;
}

export function usageLine(usage, cost, model) {
  if (usage.requests === 0) return 'Billed tokens: the provider reported none.';
  const n = (v) => v.toLocaleString('en-US');
  const dollars = cost === null ? `no price for ${model} in the case file` : `$${cost.toFixed(cost < 0.1 ? 3 : 2)}`;
  return `Billed: ${n(usage.input)} input (${n(usage.cached)} cached, ${n(usage.cacheWrite)} cache writes) + ${n(usage.output)} output (${n(usage.reasoning)} reasoning) in ${n(usage.requests)} requests · ${dollars}`;
}
