import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderArtifact, startsRaw } from './artifact-render.ts';

const OUT = 'target="_blank" rel="noopener noreferrer"';

test('renderArtifact: raw HTML, block or inline, shows as text', () => {
  for (const md of ['<script>alert(1)</script>', 'hi <img src=x onerror=alert(1)> there', '<!-- note -->', '| a |\n|---|\n| <i>1</i> |', '[a <b>bold</b>](https://e.com)'])
    assert.doesNotMatch(renderArtifact(md), /<(script|img|i|b|!--)[\s>]/, md);
  assert.equal(renderArtifact('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
});

test('renderArtifact: text after an inline <pre>, <code>, <kbd> or <script> is escaped too', () => {
  for (const open of ['<pre>', '<code>', '<kbd>', '<script>']) {
    for (const bad of ['<img/src=x onerror=alert(1)>', '<details/open/ontoggle=alert(1)>']) {
      const html = renderArtifact(`Notes ${open} ${bad}`);
      assert.doesNotMatch(html, /<(img|details)[\s/>]/, open + bad);
      assert.match(html, /&lt;(img|details)/, open + bad);
    }
  }
});

test('renderArtifact: only http(s) and mailto stay links, and they open outside the app; any other target keeps its text', () => {
  for (const md of ['[x](javascript:alert(1))', '[x](JaVaScRiPt:alert(1))', '[x](&#106;avascript:alert(1))', '[x](data:text/html,hi)', '[x](src/foo.ts)', '[x][r]\n\n[r]: javascript:alert(1)'])
    assert.equal(renderArtifact(md), '<p>x</p>\n', md);
  assert.equal(renderArtifact('[ok](https://e.com/a)'), `<p><a href="https://e.com/a" ${OUT}>ok</a></p>\n`);
  assert.match(renderArtifact('[q](https://e.com/a?b="c")'), /href="https:\/\/e\.com\/a\?b=&quot;c&quot;"/);
  assert.match(renderArtifact('see https://e.com/x'), new RegExp(`<a href="https://e\\.com/x" ${OUT}>`));
  assert.match(renderArtifact('[mail](mailto:a@b.c)'), /href="mailto:a@b\.c"/);
});

test('renderArtifact: an image is a link to it, never loaded', () => {
  assert.equal(renderArtifact('![chart](https://e.com/c.png)'), `<p><a href="https://e.com/c.png" ${OUT}>chart</a></p>\n`);
  assert.equal(renderArtifact('![local](c.png)'), '<p>local</p>\n');
  // A linked image (a badge) is one link to the link's target, never a link inside a link.
  assert.equal(renderArtifact('[![CI <b>](https://e.com/b.svg)](https://e.com/ci)'), `<p><a href="https://e.com/ci" ${OUT}>CI &lt;b&gt;</a></p>\n`);
});

test('renderArtifact: markdown still renders: headings, task lists, tables and escaped code', () => {
  const html = renderArtifact('# Plan\n\n- [x] one\n\n| a |\n|---|\n| 1 |\n\n```html\n<b>x</b>\n```');
  assert.match(html, /<h1>Plan<\/h1>/);
  assert.match(html, /<input checked="" disabled="" type="checkbox">/);
  assert.match(html, /<td>1<\/td>/);
  assert.match(html, /<code class="language-html">&lt;b&gt;x&lt;\/b&gt;/);
  for (const md of ['- [x] one\n- [ ] two', '- [x] one\n\n- [ ] two']) assert.match(renderArtifact(md), /<input checked="" disabled="" type="checkbox">/, md);
});

test("startsRaw: a shell step's output and JSON open as text; prose opens formatted", () => {
  assert.equal(startsRaw('shell', '# FAIL'), true);
  assert.equal(startsRaw('ai', '{"findings":[]}'), true);
  assert.equal(startsRaw('ai', ' [1, 2]\n'), true);
  assert.equal(startsRaw('ai', '# Plan'), false);
  assert.equal(startsRaw(undefined, '42'), false); // JSON, but not an object or array
  assert.equal(startsRaw('ai', '{ not json'), false);
});
