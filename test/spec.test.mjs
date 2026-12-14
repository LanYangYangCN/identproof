// identproof · 测试：规格解析（spec.mjs）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseSpec, describePolicy, domainFingerprint, policyFingerprint, specFingerprint,
  STEP_KINDS, NORMALIZE_FORMS, INTENT_KEYS,
} from '../src/spec.mjs';
import { SpecError } from '../src/errors.mjs';

test('parseSpec 填充默认域（xid / 长度 1–∞）', () => {
  const s = parseSpec({ name: 'x' });
  assert.equal(s.domain.profile, 'xid');
  assert.equal(s.domain.minLength, 1);
  assert.equal(s.domain.maxLength, null);
  assert.deepEqual(s.steps, []);
  assert.deepEqual(s.intent, {});
  assert.equal(s.separator, null);
});

test('parseSpec 拒绝未知顶层字段（静默忽略 = 用户意图被丢掉）', () => {
  assert.throws(() => parseSpec({ name: 'x', expected: 'sound' }), SpecError);
  assert.throws(() => parseSpec({ name: 'x', expected: 'sound' }), /未知规格字段/);
});

test('parseSpec 拒绝未知步骤 kind，并列出可用值', () => {
  assert.throws(() => parseSpec({ steps: [{ kind: 'nope' }] }), /未知步骤 kind/);
  const err = (() => { try { parseSpec({ steps: [{ kind: 'nope' }] }); } catch (e) { return e; } })();
  for (const k of STEP_KINDS) assert.match(err.message, new RegExp(k));
});

test('parseSpec 拒绝未知意图键', () => {
  assert.throws(() => parseSpec({ intent: { caseSensitive: true } }), /未知意图键/);
});

test('parseSpec 拒绝未知域 profile 并列出可用值', () => {
  assert.throws(() => parseSpec({ domain: { profile: 'nope' } }), /未知域 profile/);
});

test('parseSpec 要求意图值是布尔', () => {
  assert.throws(() => parseSpec({ intent: { caseInsensitive: 'yes' } }), /必须是布尔/);
});

test('parseSpec 要求 maxLength 不小于 minLength', () => {
  assert.throws(() => parseSpec({ domain: { minLength: 5, maxLength: 3 } }), /maxLength 不能小于 minLength/);
});

test('parseSpec 拒绝非对象规格', () => {
  assert.throws(() => parseSpec(null), /必须是 JSON 对象/);
  assert.throws(() => parseSpec([]), /必须是 JSON 对象/);
  assert.throws(() => parseSpec('x'), /必须是 JSON 对象/);
});

test('parseSpec：normalize 默认形式是 NFC', () => {
  const s = parseSpec({ steps: [{ kind: 'normalize' }] });
  assert.equal(s.steps[0].form, 'NFC');
});

test('parseSpec 拒绝未知规范化形式', () => {
  assert.throws(() => parseSpec({ steps: [{ kind: 'normalize', form: 'NFX' }] }), /未知规范化形式/);
  for (const f of NORMALIZE_FORMS) {
    assert.equal(parseSpec({ steps: [{ kind: 'normalize', form: f }] }).steps[0].form, f);
  }
});

test('parseSpec：remove 需要非空 charset 或 pattern', () => {
  assert.throws(() => parseSpec({ steps: [{ kind: 'remove' }] }), /非空的 charset 或 pattern/);
  assert.throws(() => parseSpec({ steps: [{ kind: 'remove', charset: '' }] }), /非空/);
});

test('parseSpec：charset 与 pattern 的 mode 判定（charset 优先）', () => {
  assert.equal(parseSpec({ steps: [{ kind: 'remove', charset: '-' }] }).steps[0].mode, 'charset');
  assert.equal(parseSpec({ steps: [{ kind: 'remove', pattern: '\\d' }] }).steps[0].mode, 'pattern');
  assert.equal(
    parseSpec({ steps: [{ kind: 'remove', charset: '-', pattern: '\\d' }] }).steps[0].mode,
    'charset',
    '两者都写时 charset 赢（显式字面集合优先于正则）',
  );
});

test('parseSpec：limit 需要非负整数 count', () => {
  assert.equal(parseSpec({ steps: [{ kind: 'limit', count: 0 }] }).steps[0].count, 0);
  assert.throws(() => parseSpec({ steps: [{ kind: 'limit' }] }), /非负整数/);
  assert.throws(() => parseSpec({ steps: [{ kind: 'limit', count: -1 }] }), /非负整数/);
  assert.throws(() => parseSpec({ steps: [{ kind: 'limit', count: 1.5 }] }), /非负整数/);
});

test('parseSpec：separator 镜像进 domain（域判定与键计算必须用同一切分规则）', () => {
  const s = parseSpec({ separator: '::', domain: { profile: 'ascii-ident' } });
  assert.equal(s.separator, '::');
  assert.equal(s.domain.separator, '::');
});

test('parseSpec：无 separator 时 domain.separator 也是 null（不是 undefined）', () => {
  const s = parseSpec({});
  assert.equal(s.domain.separator, null);
});

test('describePolicy 渲染恒等策略', () => {
  assert.equal(describePolicy(parseSpec({})), '（恒等：无任何步骤）');
});

test('describePolicy 逐步渲染，最后附 split', () => {
  const s = parseSpec({
    steps: [
      { kind: 'normalize', form: 'NFKC' },
      { kind: 'casefold' },
      { kind: 'remove', charset: '-' },
      { kind: 'limit', count: 64 },
    ],
    separator: '::',
  });
  const d = describePolicy(s);
  assert.match(d, /normalize\(NFKC\)/);
  assert.match(d, /casefold/);
  assert.match(d, /remove\("-"\)/);
  assert.match(d, /limit\(64\)/);
  assert.match(d, /split\("::"\)/);
  assert.equal(d.indexOf('split'), d.lastIndexOf('split'), 'split 只出现一次');
});

test('domainFingerprint 与字段顺序无关，与内容有关', () => {
  const a = parseSpec({ domain: { profile: 'xid', minLength: 1, maxLength: 3 } });
  const b = parseSpec({ domain: { maxLength: 3, minLength: 1, profile: 'xid' } });
  const c = parseSpec({ domain: { profile: 'xid', minLength: 1, maxLength: 4 } });
  assert.equal(domainFingerprint(a.domain), domainFingerprint(b.domain));
  assert.notEqual(domainFingerprint(a.domain), domainFingerprint(c.domain));
});

test('domainFingerprint 含 separator（分隔符改变段语义，属于域）', () => {
  const a = parseSpec({ separator: '::' });
  const b = parseSpec({});
  assert.notEqual(domainFingerprint(a.domain), domainFingerprint(b.domain));
});

test('domainFingerprint 与 extraAllowed 的顺序无关', () => {
  const a = parseSpec({ domain: { extraAllowed: ['a', 'b'] } });
  const b = parseSpec({ domain: { extraAllowed: ['b', 'a'] } });
  assert.equal(domainFingerprint(a.domain), domainFingerprint(b.domain));
});

test('policyFingerprint 只含步骤与分隔符，不含 name/description', () => {
  const a = parseSpec({ name: 'one', description: 'x', steps: [{ kind: 'casefold' }] });
  const b = parseSpec({ name: 'two', description: 'y', steps: [{ kind: 'casefold' }] });
  assert.equal(policyFingerprint(a), policyFingerprint(b));
});

test('policyFingerprint 对步骤顺序敏感（顺序有语义）', () => {
  const a = parseSpec({ steps: [{ kind: 'casefold' }, { kind: 'normalize', form: 'NFKC' }] });
  const b = parseSpec({ steps: [{ kind: 'normalize', form: 'NFKC' }, { kind: 'casefold' }] });
  assert.notEqual(policyFingerprint(a), policyFingerprint(b));
});

test('specFingerprint 含域、策略与意图三者', () => {
  const base = parseSpec({ domain: { profile: 'xid' }, steps: [{ kind: 'casefold' }] });
  const withIntent = parseSpec({ domain: { profile: 'xid' }, steps: [{ kind: 'casefold' }], intent: { caseInsensitive: true } });
  assert.notEqual(specFingerprint(base), specFingerprint(withIntent));
});

test('INTENT_KEYS 与 parseSpec 的接受集合一致（无未文档化的键）', () => {
  for (const k of INTENT_KEYS) {
    assert.doesNotThrow(() => parseSpec({ intent: { [k]: true } }), `${k} 应被接受`);
  }
});
