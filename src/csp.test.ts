// M12 slice 3 task 18: the Claude request goes out from Swift (GymClaude plugin), never from the
// web page, so the static CSP must never allow Anthropic for any PWA user.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

describe('Content-Security-Policy (index.html)', () => {
  const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? '';

  it('has a connect-src', () => {
    expect(csp).toMatch(/connect-src /);
  });

  it('never lets the web page reach Anthropic', () => {
    expect(csp.toLowerCase()).not.toContain('anthropic');
    expect(html.toLowerCase()).not.toMatch(/connect-src[^"]*anthropic/);
  });
});
