import { describe, expect, it } from 'vitest';
import { parseRemoteUrl } from './remote';
import { hiddenChars, showHidden } from './hidden-chars';
import { isLocalProvider } from './providers';

describe('parseRemoteUrl', () => {
  it('rejects URLs whose host a second reader could take to be another one', () => {
    for (const bad of [
      'https://evil.example#@github.com/o/r', 'https://evil.example?@github.com/o/r', 'https://github.com@evil.example/o/r',
      'https://u:p@h/r', 'https://evil.example\\@github.com/o/r', 'https://git%68ub.com/o/r', 'https://h/r\n', 'https://h/r#x',
      'https://h/r?x=1', 'ext::sh -c id', 'http://h/r', 'git://h/r', '-oProxyCommand=x@h:y', 'ssh://-oProxyCommand=x/r', 'ssh://u:p@h/r',
      'https://\u0000h/r', 'h/r',
    ]) expect(parseRemoteUrl(bad.trim() === bad ? bad : `${bad}x`), bad).toBeNull();
  });

  it('normalises the host and keeps the path', () => {
    expect(parseRemoteUrl('https://GitHub.com:443/Acme/Shop.git')).toEqual({ host: 'github.com', url: 'https://github.com/Acme/Shop.git' });
    expect(parseRemoteUrl('https://bücher.example/r')?.host).toBe('xn--bcher-kva.example');
    expect(parseRemoteUrl('https://git.acme.io:8443/r')?.host).toBe('git.acme.io:8443');
    expect(parseRemoteUrl('git@GitHub.com:acme/shop.git')).toEqual({ host: 'github.com', url: 'https://github.com/acme/shop.git' });
    expect(parseRemoteUrl('ssh://git@host/acme/shop.git')).toEqual({ host: 'host', url: 'https://host/acme/shop.git' });
    expect(parseRemoteUrl('ssh://git@host:2222/acme/shop.git')?.url).toBe('https://host/acme/shop.git');
    expect(parseRemoteUrl('file:///tmp/r')).toBeNull();
  });
});

describe('hidden characters', () => {
  it('finds bidi, zero-width and control characters and writes them out', () => {
    const text = 'a\u202eb\u200bc\u0007d\ufeff\te';
    expect(hiddenChars(text)).toHaveLength(4);
    expect(showHidden(text)).toBe('a\\u{202E}b\\u{200B}c\\u{0007}d\\u{FEFF}\te');
    expect(hiddenChars('plain é 中 🎉\r\n\t')).toEqual([]);
  });
});

describe('characters drawn as nothing', () => {
  it.each([0xfe00, 0xfe0f, 0xe0100, 0xe01ef, 0xe0000, 0xe0041, 0xe007f, 0x3164, 0x115f, 0x1160, 0xffa0, 0x034f, 0x2065, 0x17b4, 0x17b5,
    0x180e, 0x00ad, 0x061c, 0x200b, 0x200e, 0x202e, 0x2066, 0x2028, 0xfeff, 0x0085])('counts U+%s', (code) => {
    const ch = String.fromCodePoint(code);
    expect(hiddenChars(`a${ch}b`)).toEqual([ch]);
    expect(showHidden(ch)).toMatch(/^\\u\{[0-9A-F]{4,}\}$/);
  });
});

describe('isLocalProvider', () => {
  it('treats Ollama cloud models as remote, also through a loopback compatible endpoint', () => {
    const ollama = { kind: 'ollama' as const };
    expect(isLocalProvider(ollama, 'qwen2.5-coder:latest')).toBe(true);
    for (const cloud of ['gpt-oss:120b-cloud', 'glm-4.6:cloud', 'x:CLOUD']) expect(isLocalProvider(ollama, cloud)).toBe(false);
    expect(isLocalProvider({ kind: 'compatible', baseUrl: 'http://localhost:11434/v1' }, 'gpt-oss:20b-cloud')).toBe(false);
    expect(isLocalProvider(ollama, undefined)).toBe(true);
  });
});
