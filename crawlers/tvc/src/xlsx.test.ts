import assert from 'node:assert/strict';
import test from 'node:test';
import { xmlText } from './xlsx.ts';

test('XML references are code points, never halves of a UTF-16 pair', () => {
  for (const raw of ['&#xD800;', '&#57343;', '&#55357;&#xDE00;', '&#0;', '&#x110000;', '&#9999999999;']) {
    assert.equal(xmlText(raw), raw);
  }
  assert.equal(xmlText('&#55295;&#xE000;&#x20000;&#128512;&#x10FFFF;'), '\ud7ff\ue000𠀀😀\u{10ffff}');
});

test('OOXML escapes preserve NUL and lone surrogates as written but decode valid pairs', () => {
  assert.equal(xmlText('_x0000_甲_xd800_乙_xDc00_'), '_x0000_甲_xd800_乙_xDc00_');
  assert.equal(xmlText('𠀀_xD800__xD83D__xde00__xDfFf_'), '𠀀_xD800_😀_xDfFf_');
  assert.equal(xmlText('_xD800__xDC00__xDBFF__xDFFF_'), '\u{10000}\u{10ffff}');
});

test('escaped underscores stay literal and cannot supply half a surrogate pair', () => {
  assert.equal(xmlText('_x005F_xD800__xDC00_'), '_xD800__xDC00_');
  assert.equal(xmlText('_xD83D__x005F_xDE00_'), '_xD83D__xDE00_');
  assert.equal(xmlText('A&amp;B_x000D__x000A__x005F_x0041_'), 'A&B\r\n_x0041_');
});
