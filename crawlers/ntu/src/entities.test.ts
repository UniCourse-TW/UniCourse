import assert from 'node:assert/strict';
import test from 'node:test';
import { htmlBlockText, htmlText } from './parse.ts';

test('keep invalid NTU references literal instead of producing NUL or unpaired surrogates', () => {
  for (const raw of ['&#0;', '&#xD800;', '&#56319;', '&#Xdc00;', '&#57343;', '&#xD83D;&#xDE00;', '&#x110000;', '&#9999999999;']) {
    assert.equal(htmlText(`<b>課${raw}程</b>`), `課${raw}程`);
    assert.equal(htmlBlockText(`說明<br>${raw}`), `說明\n${raw}`);
  }
});

test('NTU decodes valid scalar references and named entities exactly once', () => {
  assert.equal(htmlText('&#55295;&#xE000;&#x20000;&#128512;&#x10ffff;'), '\ud7ff\ue000𠀀😀\u{10ffff}');
  assert.equal(htmlText('A&nbsp;&amp;#xD800;&lt;br&gt;'), 'A &#xD800;<br>');
});
