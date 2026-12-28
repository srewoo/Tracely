/** What a scan asks the model about each batch of functions. Bump VERSION in ledger.ts when these change what a review finds. */

export const RISK_PROMPT = [
  'Review each function shown for bugs. Excerpts marked "context" are functions it calls or places that call it, shown so you can judge it; do not review them on their own.',
  'Report a failure only if an input or state that triggers it can actually arrive: from a caller shown, or because the function is an entry point (an HTTP or gRPC handler, a job, a public API).',
  'If a caller shown validates, defaults, or always sets the value, or a type or framework guarantee rules it out, it is not a bug.',
  'For each function, ask how it can fail: unusual inputs (empty, null, zero, negative, very large, non-integer, unicode, encoded), off-by-one limits, wrong defaults or fallbacks,',
  'ignored errors, values that bypass a check, and state it changes that callers do not expect.',
  'Check enum and status handling too: a switch or if-chain that misses a value the type allows, a default branch that silently accepts an unknown value,',
  'a value compared against a misspelled or wrong-case enum string, and a value read from input or storage used as an enum without checking it is one.',
  'Report every distinct failure the code clearly shows, citing the line where it goes wrong. One function can have several: finding one is not a reason to stop reading it.',
].join(' ');

export const SECURITY_PROMPT = [
  'Also report security failures the code clearly shows, as category "security":',
  'request input reaching a SQL query, shell command, file path, URL fetched by the server, template, HTML inserted into a page, or eval without being bound, escaped, or checked;',
  'a handler that reads or changes a record without checking the caller is signed in and owns it or belongs to its tenant;',
  'secrets, tokens, or personal data written to logs or returned in responses; tokens compared with == instead of a constant-time compare;',
  'weak or misused crypto (MD5 or SHA-1 for passwords, a fixed IV or key, Math.random for tokens); and untrusted data deserialized with pickle, YAML load, or similar.',
  'Name the input that reaches the dangerous call in the trigger.',
].join(' ');

export const PERFORMANCE_PROMPT = 'Also report performance failures the code clearly shows: a database query or network call made once per item of a list that can grow (N+1), a query or read with no limit over data that grows, or a whole table or file loaded into memory.';

/**
 * A second reading with a different question. The first asks "what looks wrong?", which finds what a reader
 * notices; this one makes the model run each function on awkward inputs and compare the result with what the
 * function promises, which finds code that looks right.
 */
export const TRACE_PROMPT = [
  'Test each function shown in your head. Excerpts marked "context" are functions it calls or places that call it; use them, but do not test them on their own.',
  'For each function: say from its name, comments, documented standard, parameters, and sibling functions what it promises.',
  'Then pick the concrete inputs and states most likely to break that promise: empty, zero, one element, exactly at and one past a limit, negative, very large, non-integer, NaN, null inside otherwise valid data, a value given as another accepted type,',
  'encoded or non-ASCII text, optional parts missing or combined, an option used together with another option, the same call made twice, and an error halfway through.',
  'Follow each one through the code line by line and work out what it returns or changes. Report it when that differs from the promise: wrong output, a value lost or counted twice, a check that is skipped, a crash on valid input.',
  'Compare branches and sibling functions that should agree, and report the one that misses a case the others handle.',
  'In the trigger, give the concrete input and the wrong result it produces. Do not report inputs the function is documented not to accept.',
].join(' ');
