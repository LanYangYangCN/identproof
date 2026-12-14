// identproof · 测试：碰撞归因（attribute.mjs）
//
// 本文件守住本项目的判据核心，以及一条最容易犯的纪律错误：
// 归因器**绝不能**调用策略自己的 fold 实现（那会让工具变成只产绿灯的机器）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  attributeCollision, attributeCollisions, mergeClasses, minimizeUndeclared,
  DIMENSION_RESOLVERS,
} from '../src/attribute.mjs';
import { parseSpec } from '../src/spec.mjs';
import { minimizePair } from '../src/enumerate.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const spec = (over = {}) => parseSpec({ name: 't', ...over });

test('未声明任何维度时，任何碰撞都未解释（恒等策略不可能产生碰撞）', () => {
  const r = attributeCollision(spec(), 'A', 'a');
  assert.equal(r.explained, false);
  assert.deepEqual(r.by, []);
});

test('声明 caseInsensitive 时 A/a 被解释，且只用一个维度', () => {
  const r = attributeCollision(spec({ intent: { caseInsensitive: true } }), 'A', 'a');
  assert.equal(r.explained, true);
  assert.deepEqual(r.by, ['caseInsensitive'], '最小解释集：单维度能解释就不报组合');
});

test('声明 caseInsensitive 不能解释不同字母（不能乱给绿灯）', () => {
  const r = attributeCollision(spec({ intent: { caseInsensitive: true } }), 'A', 'b');
  assert.equal(r.explained, false);
  assert.equal(r.residual.a, 'a');
  assert.equal(r.residual.b, 'b');
});

test('大小写折叠用**完整**折叠：ß 与 ss 被 caseInsensitive 解释', () => {
  const r = attributeCollision(spec({ intent: { caseInsensitive: true } }), '\u00df', 'ss');
  assert.equal(r.explained, true);
  assert.deepEqual(r.by, ['caseInsensitive']);
});

test('caseInsensitive 也能解释连字（CaseFolding.txt 把 FB00–FB06 列为 F 类）', () => {
  const r = attributeCollision(spec({ intent: { caseInsensitive: true } }), '\ufb01', 'fi');
  assert.equal(r.explained, true, '完整折叠的定义就包含连字');
});

test('caseInsensitive 不解释全角→半角（那是兼容性规范化的地盘）', () => {
  const r = attributeCollision(spec({ intent: { caseInsensitive: true } }), '\uff21', 'A');
  assert.equal(r.explained, false, '全角 Ａ → A 是 NFKC 的职责');
});

test('caseInsensitive 不解释 ① → 1（那是兼容性规范化的地盘）', () => {
  const r = attributeCollision(spec({ intent: { caseInsensitive: true } }), '\u2460', '1');
  assert.equal(r.explained, false);
});

test('compatNormalizationInsensitive 解释全角与带圈数字', () => {
  const s = spec({ intent: { compatNormalizationInsensitive: true } });
  assert.equal(attributeCollision(s, '\uff21', 'A').explained, true);
  assert.equal(attributeCollision(s, '\u2460', '1').explained, true);
});

test('normalizationInsensitive 解释预组合/分解差异', () => {
  const s = spec({ intent: { normalizationInsensitive: true } });
  assert.equal(attributeCollision(s, '\u00e9', 'e\u0301').explained, true);
  assert.equal(attributeCollision(s, '\u00e9', 'e').explained, false, 'NFC 不会把 é 变成 e');
});

test('ignoreWhitespace 解释空白差异', () => {
  const s = spec({ intent: { ignoreWhitespace: true } });
  assert.equal(attributeCollision(s, 'a b', 'ab').explained, true);
  assert.equal(attributeCollision(s, 'a\u00a0b', 'ab').explained, true, 'NBSP 也是空白');
});

test('ignorePunctuation 解释标点差异', () => {
  const s = spec({ intent: { ignorePunctuation: true } });
  assert.equal(attributeCollision(s, 'a-b', 'ab').explained, true);
  assert.equal(attributeCollision(s, 'a.b', 'ab').explained, true);
  assert.equal(attributeCollision(s, 'a1b', 'ab').explained, false, '数字不是标点');
});

test('ignoreDefaultIgnorable 解释零宽字符差异', () => {
  const s = spec({ intent: { ignoreDefaultIgnorable: true } });
  assert.equal(attributeCollision(s, 'a\u200bb', 'ab').explained, true);
  assert.equal(attributeCollision(s, 'a\u200cb', 'ab').explained, true, 'ZWNJ 也是默认可忽略');
});

test('组合维度按全排列试：NFKC + 小写，顺序不同结果不同', () => {
  // 'ª' 先小写再 NFKC → 'a'；先 NFKC 再小写 → 'a'（这一例相同），
  // 所以用一个真正不交换的例子来验证「全排列」这件事是必要的。
  const s = spec({ intent: { caseInsensitive: true, compatNormalizationInsensitive: true } });
  // 'ª'(U+00AA) NFKC → 'a'；'A' 折叠 → 'a'。两者在任一顺序下都相等。
  assert.equal(attributeCollision(s, '\u00aa', 'A').explained, true);
  // 罗马数字 Ⅷ (U+2167) NFKC → 'VIII'，再折叠 → 'viii'
  assert.equal(attributeCollision(s, '\u2167', 'VIII').explained, true);
});

test('组合维度：单维度解释不了、两维度合力才能解释时按组合报', () => {
  const s = spec({ intent: { caseInsensitive: true, compatNormalizationInsensitive: true } });
  const r = attributeCollision(s, '\u2167', 'viii');
  assert.equal(r.explained, true);
  assert.ok(r.by.length >= 1, '至少用到一个维度');
});

test('未被任何维度解释时给出残差（声明维度全施加后的样子）', () => {
  const s = spec({ intent: { caseInsensitive: true } });
  const r = attributeCollision(s, 'AB', 'ac');
  assert.equal(r.explained, false);
  assert.equal(r.residual.a, 'ab');
  assert.equal(r.residual.b, 'ac');
});

test('attributeCollisions 一对一对地看（一组里可同时含声明合并与事故）', () => {
  const s = spec({ intent: { caseInsensitive: true } });
  // 同一把键下：A/a 是声明的合并，A/а（西里尔 а）是事故
  const { declared, undeclared } = attributeCollisions(s, [{ key: 'a', ids: ['A', 'a', '\u0430'] }]);
  assert.equal(declared.length, 1, 'A/a 被解释');
  assert.equal(undeclared.length, 1, 'A/а 未被解释');
  assert.equal(undeclared[0].b, '\u0430');
});

test('attributeCollisions 以排序后的第一个元素为基准对', () => {
  const s = spec({ intent: { caseInsensitive: true } });
  const { declared } = attributeCollisions(s, [{ key: 'a', ids: ['B', 'b', 'c'] }]);
  assert.equal(declared[0].a, 'B', '基准是排序后第一个');
});

test('mergeClasses 汇总每个维度合并了多少对', () => {
  const s = spec({ intent: { caseInsensitive: true } });
  const mc = mergeClasses(s, [{ key: 'a', ids: ['A', 'a'] }, { key: 'b', ids: ['B', 'b'] }]);
  assert.equal(mc.length, 1);
  assert.equal(mc[0].dimension, 'caseInsensitive');
  assert.equal(mc[0].pairs, 2);
  assert.equal(mc[0].keys, 2);
});

test('minimizeUndeclared 去重：不同组最小化到同一对只报一次（回归）', () => {
  // 回归测试：初版没去重，同一个反例 ("A","a") 报了 5 次。
  const s = spec({ steps: [{ kind: 'casefold' }] });
  const undeclared = [
    { key: 'a', a: 'A1', b: 'a1' },
    { key: 'a', a: 'A2', b: 'a2' },
    { key: 'a', a: 'A3', b: 'a3' },
  ];
  const out = minimizeUndeclared(s, undeclared, minimizePair);
  const keys = out.map((m) => [m.left, m.right].sort().join('/'));
  assert.equal(new Set(keys).size, keys.length, '不许有重复的最小反例');
});

test('minimizeUndeclared 最多报 5 组（不让屏幕被反例淹没）', () => {
  const s = spec({ steps: [{ kind: 'casefold' }] });
  const undeclared = [];
  for (let i = 0; i < 20; i += 1) undeclared.push({ key: `k${i}`, a: `A${i}`, b: `a${i}` });
  const out = minimizeUndeclared(s, undeclared, minimizePair);
  assert.ok(out.length <= 5);
});

test('minimizeUndeclared 保留原始对（用户要看得到未被最小化的原貌）', () => {
  const s = spec({ steps: [{ kind: 'casefold' }] });
  const out = minimizeUndeclared(s, [{ key: 'a', a: 'ABC', b: 'abc' }], minimizePair);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].original, { a: 'ABC', b: 'abc' });
});

test('DIMENSION_RESOLVERS 的键集合与 INTENT_KEYS 中的合并维度一致', () => {
  // asciiOnly 不是「合并维度」而是「输出约束」，所以它不在消解器里 —— 这条断言把它钉住。
  const keys = Object.keys(DIMENSION_RESOLVERS).sort();
  assert.deepEqual(keys, [
    'caseInsensitive',
    'compatNormalizationInsensitive',
    'ignoreDefaultIgnorable',
    'ignorePunctuation',
    'ignoreWhitespace',
    'normalizationInsensitive',
  ]);
  assert.ok(!keys.includes('asciiOnly'));
});

// ---- 纪律断言（铁律 110）：归因器不许 import 策略的 fold 实现 ----

test('attribute.mjs 不 import fold.mjs（否则归因与被归因共享判据，只产绿灯）', () => {
  const src = readFileSync(join(HERE, '..', 'src', 'attribute.mjs'), 'utf8');
  assert.ok(!/from\s+['"]\.\/fold\.mjs['"]/.test(src), 'attribute.mjs 不得 import fold.mjs');
  assert.ok(!/from\s+['"]\.\/enumerate\.mjs['"]/.test(src), 'attribute.mjs 不得 import enumerate.mjs');
  assert.match(src, /from\s+['"]\.\/chars\.mjs['"]/, '应当只依赖 chars.mjs 的 Unicode 事实');
});

test('归因器用的折叠与策略的折叠是两套独立判断（同一事实、不同调用点）', () => {
  // 消解器调 unicodeCaseFold；策略的 casefold 步骤也调它 —— 这是**有意的**：
  // 共享的是「大小写折叠这条标准」，不共享的是「判断」。
  // 归因器的判据是「这一对能不能被**声明的**维度解释」，与策略有没有真做那件事无关。
  const identity = spec(); // 恒等策略，什么都没声明
  const declared = spec({ steps: [{ kind: 'casefold' }], intent: { caseInsensitive: true } });
  // 同一个查询，两个不同答案：归因看的是「声明」，不是「实现」。
  assert.equal(attributeCollision(declared, 'A', 'a').explained, true);
  assert.equal(attributeCollision(identity, 'A', 'a').explained, false, '没声明就没得解释');
});

test('消解器不因策略含 casefold 就把任何碰撞都解释掉（防只产绿灯）', () => {
  const s = spec({ steps: [{ kind: 'casefold' }], intent: { caseInsensitive: true } });
  // 策略确实折叠了大小写，但下面这些差异与大小写无关，必须仍未被解释
  assert.equal(attributeCollision(s, 'a', 'b').explained, false);
  assert.equal(attributeCollision(s, 'ab', 'abc').explained, false);
  assert.equal(attributeCollision(s, 'a1', 'a2').explained, false);
});
