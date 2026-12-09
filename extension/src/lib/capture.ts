// These functions run inside the web page through chrome.scripting.executeScript,
// so each must be self-contained: no imports, no closures over module scope.

export interface CapturedIssue {
  readonly title: string;
  readonly body: string;
  readonly stack: string;
}

/**
 * Reads an issue's title, description, and stack trace. Runs only when the user clicks. `site` comes
 * from the URL check, so self-managed GitLab, Jira, and Sentry instances read like the public ones.
 */
export function extractIssue(site: string): CapturedIssue {
  const text = (selector: string): string => document.querySelector<HTMLElement>(selector)?.innerText.trim() ?? '';
  const first = (selectors: readonly string[]): string => {
    for (const selector of selectors) {
      const found = text(selector);
      if (found) return found;
    }
    return '';
  };
  const cap = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}…` : s);
  let title = '';
  let body = '';
  let stack = '';
  if (site === 'GitHub') {
    title = first(['[data-testid="issue-title"]', 'bdi.js-issue-title', '.js-issue-title', 'h1']);
    body = first(['[data-testid="issue-body"] .markdown-body', '.js-comment-body', '.comment-body']);
  } else if (site === 'GitLab') {
    title = first(['[data-testid="issue-title"]', '[data-testid="work-item-title"]', 'h1.title', 'h1']);
    body = first(['[data-testid="work-item-description"] .md', '.detail-page-description .md', '.description .md', '.description']);
  } else if (site === 'Jira') {
    // Jira Cloud first, then Data Center.
    title = first(['[data-testid="issue.views.issue-base.foundation.summary.heading"]', '#summary-val', 'h1']);
    body = first(['[data-testid="issue.views.field.rich-text.description"]', '[data-testid*="description"]', '#description-val', '.user-content-block']);
  } else if (site === 'Sentry') {
    title = first(['[data-test-id="event-title"]', 'header h1', 'h1']);
    body = first(['[data-test-id="event-message"]', '[data-test-id="error-message"]']);
    stack = first(['[data-test-id="exception"]', '[data-test-id="stack-trace"]', '.traceback', '[data-test-id="event-entries"]']);
  }
  return { title: cap(title || document.title, 300), body: cap(body || first(['main', 'article']), 8000), stack: cap(stack, 8000) };
}

export interface RecorderSnapshot {
  readonly installed: boolean;
  readonly entries: readonly string[];
}

/** Reads the in-page buffer kept by recorder.js. Runs in the page's MAIN world, on click only. */
export function readRecorder(): RecorderSnapshot {
  const value: unknown = Reflect.get(window, '__tracelyRecorder');
  if (typeof value !== 'object' || value === null || !('entries' in value) || !Array.isArray(value.entries)) {
    return { installed: false, entries: [] };
  }
  return { installed: true, entries: value.entries.filter((e): e is string => typeof e === 'string') };
}
