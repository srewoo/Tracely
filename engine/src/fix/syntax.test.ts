import { describe, expect, it } from 'vitest';
import { checkSyntax } from './syntax';

const change = (file: string, before: string, after: string) => [{ file, before, after }];
const broken = { code: 'MODEL_OUTPUT_INVALID', message: expect.stringContaining('breaks the syntax') as string };

describe('checkSyntax', () => {
  const GO = 'package a\n\nfunc f(x int) int {\n\tif x > 1 {\n\t\treturn 1\n\t}\n\treturn 0\n}\n';

  it('rejects an extra or a missing brace', async () => {
    await expect(checkSyntax(change('a.go', GO, GO.replace('\treturn 0', '\t}\n\treturn 0')))).rejects.toMatchObject(broken);
    await expect(checkSyntax(change('a.go', GO, GO.replace('\t}\n\treturn 0', '\treturn 0')))).rejects.toMatchObject(broken);
    await expect(checkSyntax(change('a.py', 'def f():\n    return (1)\n', 'def f():\n    return (1\n'))).rejects.toMatchObject(broken);
  });

  it('accepts a valid change, and a file that was already unparsable and got no worse', async () => {
    await expect(checkSyntax(change('a.go', GO, GO.replace('x > 1', 'x >= 1')))).resolves.toBeUndefined();
    const odd = 'function f() { return 1; }\n}\n';
    await expect(checkSyntax(change('a.js', odd, odd.replace('1', '2')))).resolves.toBeUndefined();
  });

  it('does not judge languages Tracely cannot parse', async () => {
    await expect(checkSyntax(change('a.kt', 'fun f() {}', 'fun f() {'))).resolves.toBeUndefined();
  });
});
