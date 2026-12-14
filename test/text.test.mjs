// identproof · 测试：文本与码点工具（叶子层）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  codePoints, fromCodePoints, hex, hexList, firstDifference,
  renderChar, stableStringify, fingerprint, toCodePointIndex,
} from '../src/text.mjs';

test('codePoints 把代理对算作一个码点', () => {
  assert.deepEqual(codePoints('a\u{1f600}b'), ['a', '\u{1f600}', 'b']);
  assert.equal(codePoints('a\u{1f600}b').length, 3);
  assert.equal('a\u{1f600}b'.length, 4, 'JS 字符串长度按码元算，所以是 4');
});

test('fromCodePoints 接受数字数组（真码点值）', () => {
  // 这条是回归测试：初版实现是 arr.join('')，数字数组会按十进制字面量
  // 拼成 "97" 而不是 "a"，静默产出错误答案。
  assert.equal(fromCodePoints([0x61, 0x62]), 'ab');
  assert.equal(fromCodePoints([0x41]), 'A');
  assert.equal(fromCodePoints([0x00df]), '\u00df');
  assert.equal(fromCodePoints([0x1f600]), '\u{1f600}');
});

test('fromCodePoints 接受字符串数组（[...s] 的结果）', () => {
  assert.equal(fromCodePoints(['a', 'b']), 'ab');
  assert.equal(fromCodePoints([]), '');
  assert.equal(fromCodePoints(codePoints('a\u{1f600}')), 'a\u{1f600}');
});

test('fromCodePoints 数字数组绝不能被当成十进制字面量拼接', () => {
  const wrong = [0x41, 0x42].join('');
  assert.equal(wrong, '6566', '这是 join("") 的错误结果');
  assert.notEqual(fromCodePoints([0x41, 0x42]), wrong);
});

test('hex 补零到至少 4 位，补充平面保留 5 位', () => {
  assert.equal(hex('a'), 'U+0061');
  assert.equal(hex('\u0000'), 'U+0000');
  assert.equal(hex('\u{1f600}'), 'U+1F600');
});

test('hexList 逐个码点给十六进制', () => {
  assert.deepEqual(hexList('a\u00e9'), ['U+0061', 'U+00E9']);
});

test('firstDifference 找首个差异码元并回退到码点起点', () => {
  assert.equal(firstDifference('abc', 'abc'), null);
  const d = firstDifference('abc', 'abd');
  assert.equal(d.index, 2);
  assert.equal(d.a, 'c');
  assert.equal(d.b, 'd');
});

test('firstDifference 落在代理对中间时回退到码点起点', () => {
  // '\u{1f600}' 是 2 个码元；与另一个补充平面字符比较时差异落在高位码元
  const d = firstDifference('a\u{1f600}', 'a\u{1f601}');
  assert.equal(d.codePointIndex, 1, '报的是码点下标，不是码元下标');
});

test('firstDifference 长度不同时也能定位', () => {
  const d = firstDifference('ab', 'abc');
  assert.equal(d.index, 2);
  assert.equal(d.b, 'c');
});

test('renderChar 把空格与不可见字符渲染成可读形式', () => {
  assert.equal(renderChar(' '), '␠ U+0020');
  assert.equal(renderChar('a'), 'a U+0061');
  assert.equal(renderChar('\u200b'), 'U+200B');
  assert.equal(renderChar(''), '（空）');
});

test('stableStringify 键排序后序列化，与插入顺序无关', () => {
  assert.equal(stableStringify({ b: 1, a: 2 }), stableStringify({ a: 2, b: 1 }));
  assert.equal(stableStringify({ a: 2, b: 1 }), '{"a":2,"b":1}');
});

test('stableStringify 递归排序嵌套对象与数组内对象', () => {
  const x = { z: { b: 1, a: 2 }, a: [{ d: 1, c: 2 }] };
  const y = { a: [{ c: 2, d: 1 }], z: { a: 2, b: 1 } };
  assert.equal(stableStringify(x), stableStringify(y));
});

test('fingerprint 确定性且不同输入不同输出', () => {
  assert.equal(fingerprint('abc'), fingerprint('abc'));
  assert.notEqual(fingerprint('abc'), fingerprint('abd'));
  assert.match(fingerprint('x'), /^[0-9a-f]{16}$/);
});

test('fingerprint 对空串也有稳定值', () => {
  assert.equal(fingerprint(''), 'cbf29ce484222325');
});

test('toCodePointIndex 处理代理对', () => {
  assert.equal(toCodePointIndex('a\u{1f600}b', 0), 0);
  assert.equal(toCodePointIndex('a\u{1f600}b', 1), 1);
  assert.equal(toCodePointIndex('a\u{1f600}b', 3), 2, '码元 3 落在第二个码点');
  assert.equal(toCodePointIndex('a\u{1f600}b', 4), 3);
});
