import { isTestFile } from './tests';
import type { SourceFile } from './files';
import type { StaticIssue } from './rules';

/**
 * Certificate checks switched off in code. One line each, so they are matched on text like the
 * hard-coded secret rule; every pattern names the setting that disables verification, not merely TLS.
 */
const TLS_OFF: readonly RegExp[] = [
  /rejectUnauthorized\s*:\s*false\b/,
  /NODE_TLS_REJECT_UNAUTHORIZED['"]?\]?\s*=\s*['"]?0/,
  /\bverify\s*=\s*False\b/,
  /\bcheck_hostname\s*=\s*False\b/,
  /\bssl\.CERT_NONE\b|cert_reqs\s*=\s*['"]CERT_NONE['"]/,
  /\bInsecureSkipVerify\s*:\s*true\b/,
  /OpenSSL::SSL::VERIFY_NONE\b/,
  /CURLOPT_SSL_VERIFY(?:PEER|HOST)\s*,\s*(?:false|0)\b/,
  /ServerCertificate(?:Custom)?ValidationCallback\s*=.*=>\s*true\b/,
  /\bNoopHostnameVerifier\b|ALLOW_ALL_HOSTNAME_VERIFIER/,
];
/** `jwt.decode(token, verify=False)` skips a signature check, which is not a TLS certificate. */
const TOKEN_CHECK = /\bjwt\b|\bdecode\s*\(/i;
const COMMENT = /^\s*(\/\/|#|\*|\/\*|--)/;
/** A line that is only a regex literal, e.g. a list of these very patterns. */
const REGEX_LITERAL = /^\s*\/.+\/[dgimsuy]*,?\s*$/;
const GENERATED_PATH = /(^|\/)(dist[^/]*|build|out|vendor|third_party|node_modules)\/|\.min\.[cm]?js$/i;
const FIXTURE_PATH = /(^|\/)(test|tests|spec|__tests__|fixtures?|examples?|samples?|demos?|mocks?|testdata|testsupport)\//i;

export function tlsIssues(file: SourceFile): StaticIssue[] {
  if (FIXTURE_PATH.test(file.path) || GENERATED_PATH.test(file.path) || isTestFile(file.path)) return [];
  return file.text.split('\n').flatMap((line, i) => (!COMMENT.test(line) && !REGEX_LITERAL.test(line) && !TOKEN_CHECK.test(line) && line.length <= 400 && TLS_OFF.some((p) => p.test(line)) ? [{
    rule: 'tls-verification-off', title: 'TLS certificate checks are turned off', severity: 'medium' as const, category: 'security' as const,
    summary: 'This connection accepts any certificate, so anyone on the network path can read or change the traffic (man-in-the-middle).',
    trigger: 'A connection over a network someone else controls, such as public Wi-Fi or a compromised proxy',
    file: file.path, line: i + 1, endLine: i + 1,
    verify: 'Check whether this code path runs outside local development.',
    fix: 'Keep verification on, and trust a specific CA bundle if the server uses a private certificate.',
  }] : []));
}
