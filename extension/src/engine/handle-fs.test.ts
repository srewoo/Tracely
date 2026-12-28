// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { fakeFolder } from './fake-handles';
import { handleFileSystem } from './handle-fs';

const text = (b: Uint8Array): string => new TextDecoder().decode(b);
const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);

function setup() {
  const own = fakeFolder('');
  const shop = fakeFolder('shop', { 'src/a.ts': 'hello', '.git/HEAD': 'ref' });
  const fs = handleFileSystem({ own: async () => own.handle, picked: async (path) => (path.startsWith('/folders/1/') ? shop.handle : null) });
  return { fs, own, shop };
}

describe('handleFileSystem', () => {
  it('reads files, ranges, and folder listings in a picked folder', async () => {
    const { fs } = setup();
    expect(text(await fs.readFile('/folders/1/shop/src/a.ts'))).toBe('hello');
    expect(text(await fs.readRange('/folders/1/shop/src/a.ts', 1, 3))).toBe('el');
    expect(await fs.readdir('/folders/1/shop')).toEqual([{ name: 'src', kind: 'directory' }, { name: '.git', kind: 'directory' }]);
    expect(await fs.stat('/folders/1/shop')).toMatchObject({ kind: 'directory' });
    expect(await fs.stat('/folders/1/shop/src')).toMatchObject({ kind: 'directory' });
    expect(await fs.stat('/folders/1/shop/src/a.ts')).toEqual({ kind: 'file', size: 5, mtimeMs: 5 });
    expect(await fs.realpath('/folders/1/shop/src/a.ts')).toBe('/folders/1/shop/src/a.ts');
  });

  it('reports what is missing as ENOENT, including impossible names and unknown folders', async () => {
    const { fs } = setup();
    for (const path of ['/folders/1/shop/nope', '/folders/1/shop/src/a.ts/x', '/folders/1/shop/../x', '/folders/2/other/a']) {
      await expect(fs.stat(path)).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(fs.readFile(path)).rejects.toMatchObject({ code: 'ENOENT' });
    }
  });

  it("keeps Tracely's own data apart, creating folders as needed", async () => {
    const { fs } = setup();
    await fs.writeFile('/tracely/runs/a.json', bytes('{}'));
    expect(text(await fs.readFile('/tracely/runs/a.json'))).toBe('{}');
    await fs.remove('/tracely/runs');
    await expect(fs.stat('/tracely/runs/a.json')).rejects.toMatchObject({ code: 'ENOENT' });
    await fs.remove('/tracely/runs');
    // A folder that was removed and made again must not be read through its old handle.
    await fs.writeFile('/tracely/runs/a.json', bytes('new'));
    expect(text(await fs.readFile('/tracely/runs/a.json'))).toBe('new');
  });

  it('says a folder needs permission rather than that it is empty', async () => {
    const { fs, shop } = setup();
    shop.broken = 'NotAllowedError';
    await expect(fs.stat('/folders/1/shop/src/a.ts')).rejects.toMatchObject({ code: 'FOLDER_ACCESS' });
    await expect(fs.readdir('/folders/1/shop')).rejects.toMatchObject({ code: 'FOLDER_ACCESS' });
    shop.broken = null;
    expect(text(await fs.readFile('/folders/1/shop/src/a.ts'))).toBe('hello');
  });

  it('turns a full disk into a clear error', async () => {
    const { fs, own } = setup();
    await fs.writeFile('/tracely/a', bytes('1'));
    own.broken = 'QuotaExceededError';
    await expect(fs.writeFile('/tracely/a', bytes('2'))).rejects.toMatchObject({ code: 'DISK' });
  });

  it('never shows a reader a file that is missing or empty because it is being saved', async () => {
    const { fs } = setup();
    const path = '/tracely/runs/a.json';
    const seen: string[] = [];
    let saving = true;
    const first = fs.writeFile(path, bytes('0'));
    const reader = (async () => {
      while (saving) {
        const [data, info] = await Promise.all([fs.readFile(path), fs.stat(path)]);
        expect(info.size).toBe(1);
        seen.push(text(data));
      }
    })();
    await first;
    for (let i = 1; i < 10; i++) await fs.writeFile(path, bytes(String(i)));
    saving = false;
    await reader;
    expect(seen).not.toContain('');
    expect(seen.length).toBeGreaterThan(1);
  });

  it('saves in the order it was asked to, and goes on after a save fails', async () => {
    const { fs, own } = setup();
    await Promise.all(['1', '2', '3'].map((v) => fs.writeFile('/tracely/a', bytes(v))));
    expect(text(await fs.readFile('/tracely/a'))).toBe('3');
    own.broken = 'QuotaExceededError';
    await expect(fs.writeFile('/tracely/a', bytes('4'))).rejects.toMatchObject({ code: 'DISK' });
    own.broken = null;
    expect(text(await fs.readFile('/tracely/a'))).toBe('3');
  });
});
