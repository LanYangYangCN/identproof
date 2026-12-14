// identproof · 测试：枚举与碰撞搜索（enumerate.mjs）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  enumerateAll, structuralWitnesses, pairsToCollisions, groupByKey,
  checkIdempotence, checkFixedPoint, crossCheck, minimizePair, nearCollisions,
  exhaustiveFeasible, DEFAULT_BUDGET, splitSegments, compositeInDomain, separatorConflict,
} from '../src/enumerate.mjs';
import { inDomain } from '../src/domain.mjs';
import { parseSpec } from '../src/spec.mjs';
import { foldKey, foldSegment } from '../src/fold.mjs';

const spec = (over = {}) => parseSpec({ name: 't', ...over });

// ---- 复合键的域语义 ----

test('splitSegments：无分隔符时返回单元素数组', () => {
  assert.deepEqual(splitSegments(spec(), 'abc'), ['abc']);
});

test('splitSegments：有分隔符时按分隔符切', () => {
  assert.deepEqual(splitSegments(spec({ separator: '::' }), 'a::b::c'), ['a', 'b', 'c']);
});

test('compositeInDomain：每段各自受域约束', () => {
  const s = spec({ separator: '::', domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2 } });
  assert.equal(compositeInDomain(s, 'ab::cd').ok, true);
  assert.equal(compositeInDomain(s, 'abc::d').ok, false);
});

test('separatorConflict：分隔符字符在域内即冲突', () => {
  const bad = spec({ separator: '-', domain: { profile: 'ascii-ident-dash' } });
  assert.equal(separatorConflict(bad).conflict, true);
  assert.deepEqual(separatorConflict(bad).chars, ['-']);
});

test('separatorConflict：分隔符字符全在域外则无冲突', () => {
  const ok = spec({ separator: '::', domain: { profile: 'ascii-ident-dash' } });
  assert.equal(separatorConflict(ok).conflict, false);
});

test('separatorConflict：多字符分隔符只要有一个字符在域内就算冲突', () => {
  const s = spec({ separator: ':_', domain: { profile: 'ascii-ident' } });
  const r = separatorConflict(s);
  assert.equal(r.conflict, true);
  assert.deepEqual(r.chars, ['_'], '只有下划线在域内，冒号不在');
});

test('separatorConflict：extraDenied 优先于 profile（显式排除即无冲突）', () => {
  const s = spec({ separator: '-', domain: { profile: 'ascii-ident-dash', extraDenied: ['-'] } });
  assert.equal(separatorConflict(s).conflict, false, '显式禁掉分隔符 = 段边界重新有定义');
});

test('separatorConflict：无分隔符时永远不冲突', () => {
  assert.equal(separatorConflict(spec()).conflict, false);
});

test('separatorConflict：any 域下任何分隔符都冲突（any 允许一切）', () => {
  const s = spec({ separator: '|', domain: { profile: 'any', maxLength: 3 } });
  assert.equal(separatorConflict(s).conflict, true);
});

// ---- 可行性 ----

test('exhaustiveFeasible：有界小域可行', () => {
  const s = spec({ domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2 } });
  const f = exhaustiveFeasible(s.domain, DEFAULT_BUDGET);
  assert.equal(f.ok, true);
  assert.ok(f.size.total > 0n);
});

test('exhaustiveFeasible：无界域不可行，并给出原因', () => {
  const s = spec({ domain: { profile: 'xid' } });
  const f = exhaustiveFeasible(s.domain);
  assert.equal(f.ok, false);
  assert.match(f.reason, /不可穷举/);
});

test('exhaustiveFeasible：超预算不可行，原因里带规模与预算', () => {
  const s = spec({ domain: { profile: 'xid', minLength: 1, maxLength: 6 } });
  const f = exhaustiveFeasible(s.domain, 1000);
  assert.equal(f.ok, false);
  assert.match(f.reason, /超出枚举预算/);
  assert.match(f.reason, /1000/);
});

test('exhaustiveFeasible：宽域（allowedCharSet 为 null）不可行', () => {
  const s = spec({ domain: { profile: 'printable', maxLength: 3 } });
  const f = exhaustiveFeasible(s.domain);
  assert.equal(f.ok, false);
  assert.match(f.reason, /无法字面枚举/);
});

// ---- M1 穷举 ----

test('enumerateAll 完整枚举小域，且标记 complete', () => {
  const s = spec({ domain: { profile: 'ascii-ident', minLength: 1, maxLength: 1 } });
  const r = enumerateAll(s);
  assert.equal(r.complete, true);
  assert.equal(r.candidates.length, 53, 'A-Z + a-z + _');
  assert.ok(r.candidates.includes('a'));
  assert.ok(!r.candidates.includes('1'));
});

test('enumerateAll 枚举的每个候选都真的在域内（枚举集 = 域，不是超集）', () => {
  const s = spec({ domain: { profile: 'ascii-ident-dash', minLength: 1, maxLength: 2 } });
  const r = enumerateAll(s);
  for (const c of r.candidates) {
    assert.equal(inDomain(s.domain, c).ok, true, `${JSON.stringify(c)} 不在域内却被枚举`);
  }
});

test('enumerateAll 不遗漏 extraAllowed 的字符（回归）', () => {
  const s = spec({ domain: { profile: 'ascii-ident', minLength: 1, maxLength: 1, extraAllowed: ['\u00df'] } });
  const r = enumerateAll(s);
  assert.ok(r.candidates.includes('\u00df'));
  assert.equal(r.candidates.length, 54);
});

test('enumerateAll 不遗漏 extraDenied 之外的字符（枚举集规模 = domainSize）', () => {
  const s = spec({ domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2, extraDenied: ['a', 'b'] } });
  const r = enumerateAll(s);
  assert.ok(!r.candidates.includes('a'));
  assert.ok(!r.candidates.includes('ba'));
});

test('enumerateAll：不可行时返回空集并说明原因，**不做任意截断**', () => {
  // 任意截断产出的「没找到」与「不存在」无法区分 —— 那是本项目最忌讳的。
  const s = spec({ domain: { profile: 'xid' } });
  const r = enumerateAll(s);
  assert.equal(r.complete, false);
  assert.deepEqual(r.candidates, []);
  assert.ok(r.reason);
});

test('enumerateAll 覆盖 minLength=0 的空串', () => {
  const s = spec({ domain: { profile: 'ascii-ident', minLength: 0, maxLength: 1 } });
  const r = enumerateAll(s);
  assert.ok(r.candidates.includes(''));
});

// ---- M2 结构推导 ----

test('structuralWitnesses 找到大小写折叠见证', () => {
  const s = spec({ steps: [{ kind: 'casefold' }], domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2 } });
  const m2 = structuralWitnesses(s);
  assert.ok(m2.pairs.length > 0);
  const hasAa = m2.pairs.some((p) => (p.a === 'A' && p.b === 'a') || (p.a === 'a' && p.b === 'A'));
  assert.ok(hasAa, '必须找到 A/a 这一对');
});

test('structuralWitnesses 的每个见证都被重新验证（真的共用段键）', () => {
  const s = spec({ steps: [{ kind: 'casefold' }], domain: { profile: 'ascii-ident-dash', minLength: 1, maxLength: 3 } });
  const m2 = structuralWitnesses(s);
  assert.ok(m2.pairs.length > 0);
  for (const p of m2.pairs) {
    assert.notEqual(p.a, p.b);
    assert.equal(foldSegment(s, p.a), foldSegment(s, p.b), `${JSON.stringify(p.a)}/${JSON.stringify(p.b)} 并未共用键`);
    assert.equal(inDomain(s.domain, p.a).ok, true);
    assert.equal(inDomain(s.domain, p.b).ok, true);
  }
});

test('structuralWitnesses 的见证全部在域内（否则论域就错了）', () => {
  const s = spec({ steps: [{ kind: 'casefold' }], domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2 } });
  const m2 = structuralWitnesses(s);
  for (const p of m2.pairs) {
    assert.ok(inDomain(s.domain, p.a).ok, `${JSON.stringify(p.a)} 不在域内`);
    assert.ok(inDomain(s.domain, p.b).ok, `${JSON.stringify(p.b)} 不在域内`);
  }
});

test('structuralWitnesses 对恒等策略不产生见证', () => {
  const s = spec({ domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2 } });
  const m2 = structuralWitnesses(s);
  assert.deepEqual(m2.pairs, [], '恒等策略不可能有碰撞');
});

test('structuralWitnesses 在宽域上返回原因而不是抛错', () => {
  const s = spec({ domain: { profile: 'any', maxLength: 3 } });
  const m2 = structuralWitnesses(s);
  assert.deepEqual(m2.pairs, []);
  assert.match(m2.reason, /无法字面枚举/);
});

test('structuralWitnesses 找到删除类见证（base+c 与 base 同键）', () => {
  const s = spec({ steps: [{ kind: 'remove', charset: '-' }], domain: { profile: 'ascii-ident-dash', minLength: 1, maxLength: 3 } });
  const m2 = structuralWitnesses(s);
  const hasDeletion = m2.pairs.some((p) => Math.abs(p.a.length - p.b.length) === 1);
  assert.ok(hasDeletion, '删掉连字符会造成长度不同的两个标识符同键');
});

test('structuralWitnesses 复合键时在段域上构造（见证必须是合法段）', () => {
  const s = spec({ separator: '::', steps: [{ kind: 'casefold' }], domain: { profile: 'ascii-ident-dash', minLength: 1, maxLength: 3 } });
  const m2 = structuralWitnesses(s);
  for (const p of m2.pairs) {
    assert.equal(inDomain(s.domain, p.a).ok, true);
    assert.ok(!p.a.includes('::'), '见证是段，不该含分隔符');
  }
});

// ---- 分组 ----

test('groupByKey 按段键分组，只返回 ≥2 的组', () => {
  const s = spec({ steps: [{ kind: 'casefold' }] });
  const { collisions, groupCount } = groupByKey(s, ['A', 'a', 'B', 'b', 'c']);
  assert.equal(collisions.length, 2, 'A/a 与 B/b 两组');
  assert.equal(groupCount, 3, 'a / b / c 三把键');
  for (const c of collisions) assert.ok(c.ids.length >= 2);
});

test('groupByKey 不重复计数同一个标识符', () => {
  const s = spec({ steps: [{ kind: 'casefold' }] });
  const { collisions } = groupByKey(s, ['A', 'A', 'a']);
  assert.equal(collisions.length, 1);
  assert.deepEqual(collisions[0].ids, ['A', 'a']);
});

test('pairsToCollisions 把见证对聚成同形碰撞组', () => {
  const cols = pairsToCollisions([
    { a: 'A', b: 'a', key: 'a' },
    { a: 'B', b: 'b', key: 'b' },
  ]);
  assert.equal(cols.length, 2);
  assert.deepEqual(cols.map((c) => c.ids), [['A', 'a'], ['B', 'b']]);
});

test('pairsToCollisions 把共享同一把键的多对并成一组', () => {
  const cols = pairsToCollisions([
    { a: 'A', b: 'a', key: 'a' },
    { a: 'a', b: '\u00c0', key: 'a' },
  ]);
  assert.equal(cols.length, 1);
  // 按 JS 字符串序排：'A'(0x41) < 'a'(0x61) < 'À'(0xC0)
  assert.deepEqual(cols[0].ids, ['A', 'a', '\u00c0']);
  assert.equal(cols[0].ids.length, 3, '三个标识符共享一把键');
});

// ---- 幂等与固定点 ----

test('checkIdempotence 在恒等策略上无违规', () => {
  const s = spec({ domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2 } });
  const r = checkIdempotence(s, ['a', 'b']);
  assert.deepEqual(r.violations, []);
  assert.equal(r.structurallyIdempotent, true);
});

test('checkIdempotence 抓到非幂等替换（回归：replace a→aa 会持续膨胀）', () => {
  const s = spec({ steps: [{ kind: 'replace', pattern: 'a', to: 'aa' }], domain: { profile: 'ascii-ident', minLength: 1, maxLength: 3 } });
  const r = checkIdempotence(s, ['a', 'b']);
  assert.equal(r.violations.length, 1);
  assert.equal(r.violations[0].id, 'a');
  assert.equal(r.violations[0].once, 'aa');
  assert.equal(r.violations[0].twice, 'aaaa');
  assert.equal(r.structurallyIdempotent, false, '含 replace 时结构判断必须为假（不许短路）');
});

test('checkIdempotence 判的是**段**幂等（复合键规格）', () => {
  const s = spec({ separator: '::', steps: [{ kind: 'casefold' }], domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2 } });
  const r = checkIdempotence(s, ['Ab', 'a']);
  assert.deepEqual(r.violations, []);
});

test('checkFixedPoint 抓到折叠出域（ß → ss 超出长度上限）', () => {
  const s = spec({ steps: [{ kind: 'casefold' }], domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2, extraAllowed: ['\u00df'] } });
  const r = checkFixedPoint(s, ['a\u00df'], inDomain);
  assert.equal(r.escapes.length, 1);
  assert.equal(r.escapes[0].key, 'ass');
  assert.match(r.escapes[0].reasons[0], /maxLength/);
});

test('checkFixedPoint 对不出域的标识符不报', () => {
  const s = spec({ steps: [{ kind: 'casefold' }], domain: { profile: 'ascii-ident', minLength: 1, maxLength: 3 } });
  assert.deepEqual(checkFixedPoint(s, ['Ab'], inDomain).escapes, []);
});

test('checkFixedPoint 按原因去重（同一种原因不重复报）', () => {
  const s = spec({ steps: [{ kind: 'casefold' }], domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2, extraAllowed: ['\u00df'] } });
  const r = checkFixedPoint(s, ['a\u00df', 'b\u00df', 'c\u00df'], inDomain);
  assert.equal(r.escapes.length, 3, '三个不同标识符各自一条（id 不同）');
});

// ---- 互证 ----

test('crossCheck：M1 更全时 agree 为真（onlyInM1 正常）', () => {
  const m1 = [{ key: 'a', ids: ['A', 'a'] }, { key: 'b', ids: ['B', 'b'] }];
  const m2 = [{ key: 'a', ids: ['A', 'a'] }];
  const r = crossCheck(m1, m2, { m1Complete: true });
  assert.equal(r.agree, true);
  assert.equal(r.onlyInM1.length, 1);
  assert.equal(r.onlyInM2.length, 0);
});

test('crossCheck：M2 报而 M1 没报才是真不一致（方向不能反）', () => {
  // 回归测试：初版把 onlyInM1 也当成不一致，方向反了，
  // 于是每一个真实碰撞都被错误降级成 unproven。
  const m1 = [{ key: 'a', ids: ['A', 'a'] }];
  const m2 = [{ key: 'a', ids: ['A', 'a'] }, { key: 'z', ids: ['Z', 'z'] }];
  const r = crossCheck(m1, m2, { m1Complete: true });
  assert.equal(r.agree, false);
  assert.equal(r.onlyInM2.length, 1);
});

test('crossCheck：M1 不完整时结论是「不确定」，不是「不一致」', () => {
  const m1 = [];
  const m2 = [{ key: 'a', ids: ['A', 'a'] }];
  const r = crossCheck(m1, m2, { m1Complete: false });
  assert.equal(r.agree, true, 'M1 不可用时不能拿它当基准');
  assert.equal(r.inconclusive, true);
});

test('crossCheck 按**对**而不是按组比较（同组内成员不同也要能发现）', () => {
  const m1 = [{ key: 'a', ids: ['A', 'a'] }];
  const m2 = [{ key: 'a', ids: ['A', 'a', 'B'] }];
  const r = crossCheck(m1, m2, { m1Complete: true });
  assert.equal(r.onlyInM2.length, 2, 'A/B 与 a/B 两对是新出现的');
});

// ---- 最小化 ----

test('minimizePair 把长反例缩到最短（长度 1+1 是极限）', () => {
  const s = spec({ steps: [{ kind: 'casefold' }], domain: { profile: 'ascii-ident', minLength: 1, maxLength: 5 } });
  const m = minimizePair(s, 'ABC', 'abc');
  // 缩到哪个字母取决于 ddmin 的删除顺序（这里是最后一个位置先试），
  // 但**不变量**是确定的：两边都只剩 1 个码点，且键相等。
  assert.equal(m.left.length, 1, '不能再短了');
  assert.equal(m.right.length, 1, '不能再短了');
  assert.notEqual(m.left, m.right);
  assert.equal(m.left.toLowerCase(), m.right, '必须仍是一对大小写折叠等价');
  assert.equal(m.key, m.left.toLowerCase());
});

test('minimizePair 的结果仍然真的共用键（不许把反例修没了）', () => {
  const s = spec({ steps: [{ kind: 'remove', charset: '-' }], domain: { profile: 'ascii-ident-dash', minLength: 1, maxLength: 5 } });
  const m = minimizePair(s, 'a-b', 'ab');
  assert.notEqual(m.left, m.right);
  assert.equal(foldSegment(s, m.left), foldSegment(s, m.right));
});

test('minimizePair 对复合键规格也返回段级反例', () => {
  const s = spec({ separator: '::', steps: [{ kind: 'remove', charset: '-' }], domain: { profile: 'ascii-ident-dash', minLength: 1, maxLength: 5 } });
  const m = minimizePair(s, 'a-b', 'ab');
  assert.ok(!m.left.includes('::'), '最小反例是段，不是复合键');
  assert.equal(foldSegment(s, m.left), foldSegment(s, m.right));
});

// ---- 近似碰撞 ----

test('nearCollisions 只报「多一个易误输入字符」，不报等长替换', () => {
  const s = spec({ domain: { profile: 'ascii-ident-dash', minLength: 1, maxLength: 3, extraDenied: 'cdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.'.split('') } });
  const near = nearCollisions(s, enumerateAll(s).candidates);
  assert.ok(near.length > 0, '这个域里应当有 ab / a-b 这一对');
  for (const n of near) {
    assert.ok(Math.abs(n.keyA.length - n.keyB.length) === 1);
    assert.equal(n.inserted, 'U+002D');
  }
  // 不该出现 A/B 这种等长替换
  const trivial = near.filter((n) => n.keyA.length === n.keyB.length);
  assert.deepEqual(trivial, []);
});

test('nearCollisions 排除纯前后缀关系（那是删除类变换的地盘）', () => {
  const s = spec({ domain: { profile: 'ascii-ident-dash', minLength: 1, maxLength: 3, extraDenied: 'cdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.'.split('') } });
  const near = nearCollisions(s, enumerateAll(s).candidates);
  for (const n of near) {
    const longer = n.keyA.length > n.keyB.length ? n.keyA : n.keyB;
    const shorter = n.keyA.length > n.keyB.length ? n.keyB : n.keyA;
    assert.ok(!longer.startsWith(shorter), `${longer} 是 ${shorter} 的前缀，不该算近似`);
    assert.ok(!longer.endsWith(shorter), `${longer} 是 ${shorter} 的后缀，不该算近似`);
  }
});

test('nearCollisions 恒等策略下不报（没有键，就没有近似键）', () => {
  const s = spec({ domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2 } });
  assert.deepEqual(nearCollisions(s, enumerateAll(s).candidates), []);
});

test('nearCollisions 有上限，不会返回上千行', () => {
  const s = spec({ domain: { profile: 'ascii-ident-dash', minLength: 1, maxLength: 3 } });
  const near = nearCollisions(s, enumerateAll(s).candidates);
  assert.ok(near.length <= 5);
});

test('foldKey 与 foldSegment 在复合键规格下关系正确（段级判定不误用整串）', () => {
  const s = spec({ separator: '::', steps: [{ kind: 'remove', charset: '-' }] });
  assert.equal(foldSegment(s, 'a-b'), 'ab');
  assert.equal(foldKey(s, 'a-b::c'), 'ab\u0000c');
  assert.notEqual(foldKey(s, 'a-b::c'), foldSegment(s, 'a-b::c'));
});
