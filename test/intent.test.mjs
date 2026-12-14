// identproof · 测试：意图一致性（intent.mjs）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkIntent, checkAsciiOnly, INTENT_WITNESSES, INTENT_SUBSUMES, expandDeclared } from '../src/intent.mjs';
import { attributeCollision } from '../src/attribute.mjs';
import { parseSpec } from '../src/spec.mjs';

const spec = (over = {}) => parseSpec({ name: 't', ...over });
const check = (s) => checkIntent(s, { isExplained: (a, b) => attributeCollision(s, a, b).explained });

test('声明的维度都实现了 → declared/achieved 都为空', () => {
  const s = spec({ steps: [{ kind: 'casefold' }], intent: { caseInsensitive: true }, domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2 } });
  const r = check(s);
  assert.deepEqual(r.declared, []);
  assert.deepEqual(r.achieved, []);
});

test('声明了但没实现 → declared（IP030）', () => {
  const s = spec({ steps: [{ kind: 'normalize', form: 'NFC' }], intent: { caseInsensitive: true }, domain: { profile: 'ascii-ident', minLength: 1, maxLength: 3 } });
  const r = check(s);
  assert.equal(r.declared.length, 1);
  assert.equal(r.declared[0].dimension, 'caseInsensitive');
  assert.equal(r.declared[0].a, 'A');
  assert.equal(r.declared[0].b, 'a');
});

test('实现了但没声明 → achieved（IP031）', () => {
  const s = spec({ steps: [{ kind: 'lowercase' }], domain: { profile: 'ascii-ident', minLength: 1, maxLength: 3 } });
  const r = check(s);
  assert.equal(r.achieved.length, 1);
  assert.equal(r.achieved[0].dimension, 'caseInsensitive');
});

test('声明了但域里找不到能触发的标识符 → unreachable（IP032）', () => {
  const s = spec({ steps: [{ kind: 'trim-ascii' }], intent: { ignoreWhitespace: true }, domain: { profile: 'ascii-ident', minLength: 1, maxLength: 3 } });
  const r = check(s);
  assert.equal(r.unreachable.length, 1);
  assert.equal(r.unreachable[0].dimension, 'ignoreWhitespace');
});

test('unreachable 必须带可读原因（屏幕上不许出现 undefined）', () => {
  // 回归测试：初版 IP032 的渲染层读 u.a / u.b，见证为 null 时
  // 屏幕上打出「域不允许 undefined 这类标识符出现」。
  const s = spec({ steps: [{ kind: 'trim-ascii' }], intent: { ignoreWhitespace: true }, domain: { profile: 'ascii-ident', minLength: 1, maxLength: 3 } });
  const r = check(s);
  for (const u of r.unreachable) {
    assert.equal(typeof u.reason, 'string');
    assert.ok(u.reason.length > 0, '原因不能是空串');
    assert.ok(!u.reason.includes('undefined'), '原因里不许出现 undefined');
  }
});

test('INTENT_SUBSUMES：声明 compatNormalizationInsensitive 蕴含 normalizationInsensitive', () => {
  // 假阳性防线：NFKC 的合并力严格强于 NFC，声明了后者再说「未声明前者」是错的。
  const expanded = expandDeclared(new Set(['compatNormalizationInsensitive']));
  assert.ok(expanded.has('normalizationInsensitive'));
});

test('expandDeclared 传递闭包（多级蕴含）', () => {
  const expanded = expandDeclared(new Set(['compatNormalizationInsensitive']));
  assert.equal(expanded.size, 2);
});

test('expandDeclared 不动没有蕴含关系的键', () => {
  assert.deepEqual([...expandDeclared(new Set(['caseInsensitive']))], ['caseInsensitive']);
});

test('蕴含关系生效：声明 NFKC 时不再报 NFC 的 achieved（回归）', () => {
  // 回归测试：初版没做蕴含扣除，声明 compatNormalizationInsensitive 时
  // 会把 normalizationInsensitive 报成「未声明但已实现」—— 用户会去补一条
  // 本来就成立的声明，然后对整份报告失去信任。
  const s = spec({
    steps: [{ kind: 'normalize', form: 'NFKC' }],
    intent: { compatNormalizationInsensitive: true },
    domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2 },
  });
  const r = check(s);
  assert.deepEqual(r.achieved.map((a) => a.dimension), [], '蕴含的维度不该被报成 achieved');
});

test('声明的维度若被**任何**声明维度解释，就不再报 achieved（回归：连字）', () => {
  // 回归测试：完整大小写折叠按标准就包含连字，所以策略声明 caseInsensitive
  // 且真做完整折叠时，ﬁ/fi 合并是声明过的行为。若只按「有没有声明
  // compatNormalizationInsensitive 这个键」判，会报 IP031 假阳性。
  const s = spec({
    steps: [{ kind: 'casefold' }],
    intent: { caseInsensitive: true },
    domain: { profile: 'xid', minLength: 1, maxLength: 3, extraAllowed: ['\ufb01'] },
  });
  const r = check(s);
  assert.deepEqual(r.achieved, [], '连字合并在 caseInsensitive 下是声明过的行为');
});

test('未声明且**无**任何维度能解释时，才报 achieved', () => {
  const s = spec({ steps: [{ kind: 'casefold' }], domain: { profile: 'ascii-ident', minLength: 1, maxLength: 3 } });
  const r = check(s);
  assert.equal(r.achieved.length, 1);
});

test('域自适应见证：maxLength=1 时大小写见证仍能构造（回归：不许报假 IP032）', () => {
  // 回归测试：初版把见证写死成 'AbC' 这种 3-4 字符的串，
  // 域设 maxLength=1 时它们全在域外 → 「大小写不敏感」被报成不可达。
  const s = spec({ steps: [{ kind: 'casefold' }], intent: { caseInsensitive: true }, domain: { profile: 'ascii-ident', minLength: 1, maxLength: 1 } });
  const r = check(s);
  assert.deepEqual(r.unreachable, [], 'A 与 a 都在域内，这条声明完全可达');
  assert.deepEqual(r.declared, [], '而且确实实现了');
});

test('域自适应见证：声明大小写但域只有数字 → 真的不可达', () => {
  const s = spec({
    steps: [{ kind: 'casefold' }],
    intent: { caseInsensitive: true },
    domain: { profile: 'ascii-ident', minLength: 1, maxLength: 1, extraDenied: 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_'.split('') },
  });
  const r = check(s);
  assert.deepEqual(r.unreachable.map((u) => u.dimension), ['caseInsensitive']);
});

test('checkIntent 报告 declaredSet（供报告层展示）', () => {
  const s = spec({ intent: { caseInsensitive: true, ignoreWhitespace: true } });
  const r = check(s);
  assert.deepEqual([...r.declaredSet].sort(), ['caseInsensitive', 'ignoreWhitespace']);
});

test('INTENT_WITNESSES 覆盖全部合并维度加 asciiOnly', () => {
  const keys = Object.keys(INTENT_WITNESSES).sort();
  assert.deepEqual(keys, [
    'asciiOnly',
    'caseInsensitive',
    'compatNormalizationInsensitive',
    'ignoreDefaultIgnorable',
    'ignorePunctuation',
    'ignoreWhitespace',
    'normalizationInsensitive',
  ]);
});

test('每个见证构造器都能在宽域上给出见证（无死见证）', () => {
  // 铁律 24：永不触发的见证比没有见证更糟。
  const wide = parseSpec({ domain: { profile: 'any', maxLength: 8 } }).domain;
  for (const [key, w] of Object.entries(INTENT_WITNESSES)) {
    const wit = w.build(wide);
    assert.ok(wit !== null, `${key} 在 any 域上构造不出见证`);
    assert.equal(typeof wit.a, 'string');
    assert.equal(typeof wit.b, 'string');
  }
});

// ---- asciiOnly ----

test('checkAsciiOnly：未声明时直接返回空（不做无用的扫描）', () => {
  const s = spec({ domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2 } });
  assert.deepEqual(checkAsciiOnly(s, ['a', 'b']), []);
});

test('checkAsciiOnly 抓到键里的非 ASCII 码点', () => {
  const s = spec({ intent: { asciiOnly: true }, domain: { profile: 'xid', minLength: 1, maxLength: 2 } });
  const v = checkAsciiOnly(s, ['\u00e9']);
  assert.equal(v.length, 1);
  assert.equal(v[0].key, '\u00e9');
  assert.deepEqual(v[0].bad, ['U+00E9']);
});

test('checkAsciiOnly：纯 ASCII 候选无违规', () => {
  const s = spec({ intent: { asciiOnly: true }, domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2 } });
  assert.deepEqual(checkAsciiOnly(s, ['a', 'Z', 'x1']), []);
});

test('checkAsciiOnly 复合键时判**段**键，不把拼接符当内容', () => {
  const s = spec({ separator: '::', intent: { asciiOnly: true }, domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2 } });
  assert.deepEqual(checkAsciiOnly(s, ['ab', 'cd']), [], '段键是纯 ASCII');
});

test('checkAsciiOnly 按违规字符去重（同一类问题不刷屏）', () => {
  const s = spec({ intent: { asciiOnly: true }, domain: { profile: 'xid', minLength: 1, maxLength: 2 } });
  const v = checkAsciiOnly(s, ['\u00e9', '\u00e9\u00e9', '\u00fc']);
  const sigs = v.map((x) => x.bad.join(''));
  assert.equal(new Set(sigs).size, sigs.length);
});

test('checkAsciiOnly 有上限（最多 5 条）', () => {
  const s = spec({ intent: { asciiOnly: true }, domain: { profile: 'xid', minLength: 1, maxLength: 2 } });
  const many = ['\u00e9', '\u00fc', '\u00f1', '\u00e7', '\u00e5', '\u00f8', '\u0101'];
  assert.ok(checkAsciiOnly(s, many).length <= 5);
});
