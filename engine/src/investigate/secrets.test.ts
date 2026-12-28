import { describe, expect, it } from 'vitest';
import { redact } from '../log';
import { redactSecretLines, redactSecretText } from './secrets';

describe('secret redaction', () => {
  it('redacts well-known token formats', () => {
    const text = [
      'aws = "AKIAIOSFODNN7EXAMPLE"',
      'gh = ghp_abcdefghijklmnopqrstuvwxyz0123456789',
      'gl = glpat-abcdefghijklmnopqrst',
      'slack = xoxb-1234567890-abcdefghij',
      'stripe = sk_live_abcdefghijklmnopqrstuvwx',
      'google = AIzaSyA-abcdefghijklmnopqrstuvwxyz0123456',
      'jwt = eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcDEF123_-xyz',
    ].join('\n');
    const { text: out, count } = redactSecretText(text);
    for (const leak of ['AKIAIOSFODNN7', 'ghp_', 'glpat-', 'xoxb-', 'sk_live_', 'AIzaSy', 'eyJhbGci']) expect(out).not.toContain(leak);
    expect(count).toBe(7);
  });

  it('redacts quoted values assigned to secret-looking names but keeps the code shape', () => {
    const { text: out } = redactSecretText(`const password = "hunter2hunter2";\nDB_TOKEN: 'abcd1234efgh'\nconst title = "hello world";`);
    expect(out).toContain('const password = "[REDACTED]";');
    expect(out).toContain("DB_TOKEN: '[REDACTED]'");
    expect(out).toContain('const title = "hello world";');
  });

  it('blanks private key blocks line by line so line numbers stay aligned', () => {
    const lines = ['a', '-----BEGIN RSA PRIVATE KEY-----', 'MIIEowIBAAKCAQEA', 'abc', '-----END RSA PRIVATE KEY-----', 'b'];
    const { lines: out, count } = redactSecretLines(lines);
    expect(out).toHaveLength(lines.length);
    expect(out.slice(1, 5).every((l) => l === '[REDACTED PRIVATE KEY]')).toBe(true);
    expect(out[0]).toBe('a');
    expect(count).toBe(1);
  });

  // Built from parts so that this file holds no string a secret scanner would report.
  const fake = (prefix: string, body: string): string => `${prefix}${body}`;
  const A = 'abcdefghij1234567890ABCDEFGHIJ1234567890';

  it.each([
    ['env file', 'DB_PASSWORD=hunter2secret', 'hunter2secret'],
    ['env file, letters only', 'export API_KEY=correcthorsebattery', 'correcthorse'],
    ['properties', 'spring.datasource.password=s3cretvalue', 's3cretvalue'],
    ['yaml', '  password: supersecretvalue', 'supersecretvalue'],
    ['yaml with symbols', '- client_secret: a9!x#kf0Qz', 'a9!x#kf0Qz'],
    ['aws ini', 'aws_secret_access_key = wJalrXUtnFEMI/K7MDENG+bPxRfiCY', 'wJalrXUtnFEMI'],
    ['url userinfo', 'const db = "postgres://admin:p4ssw0rd@db.internal:5432/x";', 'p4ssw0rd'],
    ['github fine-grained', fake('github_pat_', A), A],
    ['gitlab deploy', fake('gldt-', A), A],
    ['npm', fake('npm_', A), A],
    ['sendgrid', fake('SG.', `${A.slice(0, 22)}.${A}`), A],
    ['slack webhook', fake('https://hooks.slack.com/', 'services/T000/B000/XXXXXXXXXXXX'), 'XXXXXXXXXXXX'],
    ['stripe restricted', fake('rk_live_', A), A],
    ['google oauth', fake('GOCSPX-', A), A],
    ['azure storage', fake('AccountName=a;AccountKey=', `${A}==;x`), A],
    ['twilio', fake('SK', '0123456789abcdef0123456789abcdef'), '0123456789abcdef'],
    ['bearer header', `headers = { Authorization: 'Bearer ${A}' }`, A],
    ['bare bearer', `curl -H "x: Bearer ${A}"`, A],
  ])('redacts %s', (_name, line, secret) => {
    const { text, count } = redactSecretText(line);
    expect(text).not.toContain(secret);
    expect(count).toBeGreaterThan(0);
  });

  it.each([
    'password = get_password()', 'token: string', 'token: string;', '  token: str', 'password: Optional[str] = None', 'passwordField.value',
    'const password = passwordField.value;', 'const apiKey = process.env.API_KEY;', 'API_KEY = os.environ["API_KEY"]', 'password = user_password',
    'password=password,', '  secret: userSecret', 'token = token', 'token = self.token', 'password: ${DB_PASSWORD}', 'API_KEY=$OTHER_KEY',
    'PASSWORD=abc', 'max_tokens: 4096', 'token_url: https://auth.example/token', 'secretName: my-app-tls', 'tokenizer: bert-base-uncased',
    'interface A { readonly secret: SecretRef }', 'url = `postgres://${user}:${password}@db`', 'if (!token) return;', 'auth: Bearer token',
    '// Send the Bearer credential with each request', 'const next_page_token = response.nextPageToken',
  ])('leaves code alone: %s', (line) => {
    expect(redactSecretText(line)).toEqual({ text: line, count: 0 });
  });

  it.each([
    ['Go short declaration', 'password := "Sup3rS3cretValue"', 'Sup3rS3cret'],
    ['Go typed variable', 'var apiKey string = "k9Lm2nQ8rT5v"', 'k9Lm2nQ8'],
    ['backtick string', 'const token = `t0ken-V4lue-998877`;', 'V4lue'],
    ['npmrc', '//registry.npmjs.org/:_authToken=abcd1234-ef56-7890', 'ef56'],
    ['DB_PASS', 'DB_PASS=hunter2x9', 'hunter2x9'],
    ['inline environment', 'PGPASSWORD=s3cretpw psql -h db', 's3cretpw'],
    ['ADO connection string', '"Server=db;User ID=sa;Password=Zx9!qqpw;Encrypt=true"', 'Zx9!qqpw'],
    ['JDBC url', 'jdbc:mysql://db/x?user=root&password=Zx9qqpw1', 'Zx9qqpw1'],
    ['kubeconfig key', '    client-key-data: LS0tLS1CRUdJTiBSU0Eg0123', 'LS0tLS1'],
    ['kubeconfig token', '    token: abcdef.0123456789abcdef', '0123456789'],
    ['getenv default', 'key = os.getenv("SECRET_KEY", "dj4ng0-fallback-91")', 'dj4ng0'],
    ['env fallback', "const s = process.env.JWT_SECRET || 'fallback-s1gning'", 's1gning'],
    ['XML password', '<password>Tr0ub4dor</password>', 'Tr0ub4dor'],
    ['curl user', 'curl -s -u admin:Tr0ub4dor https://h/x', 'Tr0ub4dor'],
    ['URL password holding @', 'redis://app:pa@ss@w0rd@cache:6379', 'w0rd'],
    ['auth as a word', 'basic_auth: "dXNlcjpwYXNzMTIz"', 'dXNlcj'],
  ])('redacts %s', (_name, line, secret) => {
    expect(redactSecretText(line).text).not.toContain(secret);
  });

  it('blanks a PGP private key block', () => {
    const { lines } = redactSecretLines(['-----BEGIN PGP PRIVATE KEY BLOCK-----', 'lQdGBGabc', '-----END PGP PRIVATE KEY BLOCK-----', 'x']);
    expect(lines).toEqual(['[REDACTED PRIVATE KEY]', '[REDACTED PRIVATE KEY]', '[REDACTED PRIVATE KEY]', 'x']);
  });

  it('removes the whole of a URL password holding @ from logs', () => {
    expect(redact('fetch //u:pa@ssw0rd@host/x failed')).not.toContain('ssw0rd');
  });

  it.each([
    'AUTH_URL = "https://x.example/y"', 'tokenType = "refresh_token"', 'passwordField: "#password-input"', 'PASSWORD_HEADER = "x-password"',
    'authorEmail: "a@b.c.example"', 'author = "Jane Doe Smith"', 'password: hashedpassword', 'const tokenHeader = "Authorization";',
    'secretName = "userSecretKey"', 'TOKEN_ENV = "GITHUB_TOKEN"', 'token_path = "/var/run/token"', 'key = os.getenv("SECRET_KEY")',
    'curl -u "$USER:$PASS" https://h', 'curl -u admin https://h', '<password>${env.PASSWORD}</password>', 'url = "?token=" + token',
    'if token := r.Header.Get("x"); token != "" {', 'PWD=/usr/src/app make build', 'DEBUG_TOKEN=false node x.js', 'bypass = "enabled-now-1"',
  ])('leaves alone: %s', (line) => {
    expect(redactSecretText(line)).toEqual({ text: line, count: 0 });
  });

  it.each([
    ['hyphenated words', 'password: "correct-horse-battery-staple"', 'battery'],
    ['camelCase', 'DB_PASSWORD="myDogSpot"', 'myDogSpot'],
    ['capitalised with a hyphen', 'password = "Blue-Green"', 'Blue-Green'],
    ['snake_case', 'password: "prod_admin_pw"', 'prod_admin'],
    ['value with &', 'DB_PASSWORD=abc&Def12345', 'Def12345'],
    ['value with a comma', 'password: Summer2024!,x', 'Summer2024'],
    ['value with braces', 'SECRET_KEY=a{b}c9f8e7d6', 'c9f8e7'],
    ['temporary AWS key', 'aws = "ASIAABCDEFGHIJKLMNOP"', 'ASIAABCD'],
    ['Hugging Face token', 'HF="hf_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"', 'hf_AAAA'],
    ['auth call', 'client.auth("admin", "s3cretPassw0rd!")', 's3cret'],
    ['auth tuple', 'requests.get(u, auth=("admin", "hunterTwo"))', 'hunterTwo'],
    ['quoted value inside another string', `sql = "SET password='Zx9qqpw1'"`, 'Zx9qqpw1'],
  ])('redacts %s', (_name, line, secret) => {
    expect(redactSecretText(line).text).not.toContain(secret);
  });

  it.each(['password: userSecret,', 'password=password,', 'token: string,', 'secret: config.secret,', 'password={password}', 'password: data[index],'])(
    'leaves code with trailing punctuation alone: %s', (line) => {
      expect(redactSecretText(line)).toEqual({ text: line, count: 0 });
    });

  it('does not let a lone key marker blank the rest of a file', () => {
    const code = ['// -----BEGIN PRIVATE KEY-----', 'function transfer(req){ db.query("SELECT " + req.q) }', 'export { transfer };'];
    expect(redactSecretLines(code).lines.slice(1)).toEqual(code.slice(1));
  });

  const BODY = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQ';
  it.each([
    ['indented', ['    -----BEGIN PRIVATE KEY-----', `    ${BODY}`, '    q83vEjRWeJA=', '    -----END PRIVATE KEY-----']],
    ['concatenated strings', ['const k = "-----BEGIN PRIVATE KEY-----\\n" +', `  "${BODY}\\n" +`, '  "q83vEjRWeJA=\\n" +', '  "-----END PRIVATE KEY-----";']],
    ['appended', ['k = "-----BEGIN PRIVATE KEY-----"', `k += "${BODY}"`, 'k += "-----END PRIVATE KEY-----"']],
    ['with headers', ['-----BEGIN RSA PRIVATE KEY-----', 'Proc-Type: 4,ENCRYPTED', 'DEK-Info: AES-128-CBC,ABCDEF', '', BODY, 'ab+/', '-----END RSA PRIVATE KEY-----']],
  ])('blanks a whole %s key', (_name, key) => {
    const { lines } = redactSecretLines([...key, 'after()']);
    expect(lines.slice(0, key.length).every((l) => l === '[REDACTED PRIVATE KEY]'), lines.join('\n')).toBe(true);
    expect(lines.at(-1)).toBe('after()');
  });

  it.each(['pass', 'eyJ-', 'sk-', 'A_PASS', 'a://', 'password="', "token='x", ' ', '-u curl ', '.auth("a",', 'process.env.KEY', 'getenv("KEY', 'Bearer ', 'a=', 'AccountKey='])(
    'stays fast on a long line of %j, and still finds a secret at its end', (piece) => {
      const line = `${piece.repeat(Math.ceil(80_000 / piece.length))} ghp_abcdefghijklmnopqrstuvwxyz0123456789`;
      const started = Date.now();
      const { text } = redactSecretText(line);
      expect(Date.now() - started).toBeLessThan(1500);
      expect(text).not.toContain('ghp_abc');
    });
});
