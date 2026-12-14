// identproof · 测试：声明域（domain.mjs）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inDomain, isBounded, allowedCharSet, domainSize, interestingChars } from '../src/domain.mjs';

const dom = (over = {}) => ({
  profile: 'ascii-ident',
  minLength: 1,
  maxLength: 3,
  extraAllowed: [],
  extraDenied: [],
  separator: null,
  ...over,
});

test('isBounded：无长度上限即无界', () => {
  assert.equal(isBounded(dom({ maxLength: null })), false);
  assert.equal(isBounded(dom()), true);
  assert.equal(isBounded(dom({ maxLength: 0 })), true, 'maxLength=0 是有界的（只有空串）');
});

test('isBounded：any 域无额外允许字符时无界', () => {
  assert.equal(isBounded(dom({ profile: 'any', maxLength: 10 })), false);
  assert.equal(isBounded(dom({ profile: 'any', maxLength: 10, extraAllowed: ['a'] })), true);
});

test('inDomain 接受合法 ASCII 标识符', () => {
  assert.equal(inDomain(dom(), 'abc').ok, true);
  assert.equal(inDomain(dom(), '_x1').ok, true);
});

test('inDomain 报出可读原因（不是布尔）', () => {
  const r = inDomain(dom(), 'a b');
  assert.equal(r.ok, false);
  assert.match(r.reasons[0], /不在域内/);
});

test('inDomain 检查长度上下限', () => {
  assert.match(inDomain(dom(), '').reasons[0], /minLength/);
  assert.match(inDomain(dom(), 'abcd').reasons[0], /maxLength/);
});

test('inDomain 的数字不能开头规则生效', () => {
  assert.equal(inDomain(dom(), '1a').ok, false);
  assert.equal(inDomain(dom(), 'a1').ok, true);
});

test('inDomain：extraDenied 优先于 profile（显式禁止必须赢）', () => {
  // 回归测试：初版 inDomain 完全不看 extraDenied，
  // 于是「显式禁止的字符」被判为合法标识符。
  const d = dom({ extraDenied: ['a'] });
  const r = inDomain(d, 'abc');
  assert.equal(r.ok, false);
  assert.match(r.reasons[0], /extraDenied 显式排除/);
  assert.equal(inDomain(d, 'bcd').ok, true, '只禁了 a');
});

test('inDomain：extraAllowed 优先于 profile（显式允许必须赢）', () => {
  const d = dom({ extraAllowed: ['\u00e9'] });
  assert.equal(inDomain(d, 'a\u00e9b').ok, true);
  assert.equal(inDomain(d, 'a\u00fcb').ok, false, '没允许 ü');
});

test('inDomain：extraDenied 与 extraAllowed 同时命中时，禁止赢', () => {
  const d = dom({ extraAllowed: ['\u00e9'], extraDenied: ['\u00e9'] });
  assert.equal(inDomain(d, '\u00e9').ok, false);
});

test('inDomain：复合键按段判定，不是整串', () => {
  // 回归测试：初版把 "shop::Alice"（长度 11）拿去判 maxLength 3 → 复合键规格一律空域。
  const d = dom({ separator: '::' });
  const r = inDomain(d, 'sho::Ali');
  assert.equal(r.ok, true, '两段各 3 个字符，各自在域内');
  assert.equal(inDomain(d, 'shopper::Ali').ok, false, '第一段超长');
  assert.equal(inDomain(d, 'sho::Alias').ok, false, '第二段超长');
});

test('inDomain：复合键的失败原因指出是哪一段', () => {
  const d = dom({ separator: '::' });
  const r = inDomain(d, 'shopper::Ali');
  assert.equal(r.ok, false);
  assert.match(r.reasons[0], /第 1 段/);
});

test('inDomain：分隔符为空串时不切分（避免 split("") 把每个字符都当一段）', () => {
  const d = dom({ separator: '' });
  assert.equal(inDomain(d, 'ab').ok, true);
});

test('allowedCharSet 只含 profile 允许的字符', () => {
  const s = allowedCharSet(dom({ profile: 'ascii-ident' }), 'start');
  assert.ok(s.includes('a'));
  assert.ok(s.includes('_'));
  assert.ok(!s.includes('1'), '数字不能作首字符');
  assert.ok(!s.includes('-'));
});

test('allowedCharSet：extraAllowed 里的字符必须在枚举集里（回归）', () => {
  // 回归测试：初版只按 profile 过滤，extraAllowed 里不在 profile 的字符
  // （如往 ascii-ident 域加 ß）不会进枚举集，而 inDomain 却判它合法 ——
  // 两边对「域里有什么」给出不同答案，M1 自称完整却漏掉合法候选。
  const d = dom({ extraAllowed: ['\u00df'] });
  const cont = allowedCharSet(d, 'continue');
  const start = allowedCharSet(d, 'start');
  assert.ok(cont.includes('\u00df'), 'extraAllowed 必须进后续字符集');
  assert.ok(start.includes('\u00df'), 'extraAllowed 必须进首字符集');
});

test('allowedCharSet：extraDenied 的字符必须不在枚举集里', () => {
  const d = dom({ extraDenied: ['a', 'b'] });
  const s = allowedCharSet(d, 'continue');
  assert.ok(!s.includes('a'));
  assert.ok(!s.includes('b'));
  assert.ok(s.includes('c'));
});

test('allowedCharSet 对宽域返回 null（不能靠字面表枚举）', () => {
  assert.equal(allowedCharSet(dom({ profile: 'any' }), 'start'), null);
  assert.equal(allowedCharSet(dom({ profile: 'printable' }), 'start'), null);
});

test('domainSize 与 allowedCharSet 一致（枚举集就是算规模用的那个集合）', () => {
  const d = dom({ profile: 'ascii-ident-dash', minLength: 1, maxLength: 2 });
  const size = domainSize(d);
  const start = allowedCharSet(d, 'start');
  const cont = allowedCharSet(d, 'continue');
  assert.equal(size.startCount, start.length);
  assert.equal(size.continueCount, cont.length);
  // 1 位：start；2 位：start × cont
  assert.equal(size.total, BigInt(start.length) + BigInt(start.length) * BigInt(cont.length));
});

test('domainSize 在 extraAllowed 影响下也自洽（回归）', () => {
  const d = dom({ profile: 'ascii-ident', minLength: 1, maxLength: 1, extraAllowed: ['\u00df'] });
  const size = domainSize(d);
  const start = allowedCharSet(d, 'start');
  assert.equal(size.total, BigInt(start.length));
  // ascii-ident 首字符 = A-Z(26) + a-z(26) + _(1) = 53；加显式允许的 ß = 54
  assert.equal(size.total, BigInt(54), '53 个 ASCII 标识符首字符 + 1 个 extraAllowed');
});

test('domainSize 对不可字面枚举的域返回 null', () => {
  assert.equal(domainSize(dom({ profile: 'any', maxLength: 5 })), null);
  assert.equal(domainSize(dom({ maxLength: null })), null);
});

test('domainSize 的 minLength=0 计入空串', () => {
  const d = dom({ minLength: 0, maxLength: 1 });
  const size = domainSize(d);
  const start = allowedCharSet(d, 'start');
  assert.equal(size.total, 1n + BigInt(start.length), '空串 + 1 位');
});

test('interestingChars 返回首字符与后续字符两套', () => {
  const { start, cont } = interestingChars(dom());
  assert.ok(start.length > 0);
  assert.ok(cont.length >= start.length, '后续字符集不会比首字符集小');
});

test('interestingChars 对宽域退回一张常用字符表（不返回 null）', () => {
  const { start, cont } = interestingChars(dom({ profile: 'any' }));
  assert.ok(start.length > 0);
  assert.ok(cont.length > 0);
});
