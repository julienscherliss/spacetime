import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';

/*
 * Some characters are drawn as colour emoji on iPhones and many Android phones
 * (↗ becomes a blue tile, ▶ a play button, ✔ a green tick). In interface text
 * they look off-brand, so components use drawn icons instead (OutArrow and
 * lucide). Comments may still use them.
 */
const EMOJI_PRONE = /[\u2194-\u2199\u21A9\u21AA\u2934\u2935\u25B6\u25C0\u2714\u2716\u27A1\u2B05-\u2B07]/u;

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'test' ? [] : files(p);
    return /\.(tsx|ts)$/.test(e.name) ? [p] : [];
  });
}

/** Lines of code without comments. */
function codeLines(text: string) {
  return text.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .split('\n').map(l => l.replace(/(^|[^:])\/\/.*$/, '$1'));
}

describe('interface text', () => {
  it('has no characters that phones draw as emoji', () => {
    const root = path.resolve(__dirname, '..');
    const hits: string[] = [];
    for (const f of files(root)) {
      codeLines(fs.readFileSync(f, 'utf8')).forEach((line, i) => {
        if (EMOJI_PRONE.test(line)) hits.push(`${path.relative(root, f)}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(hits).toEqual([]);
  });
});
