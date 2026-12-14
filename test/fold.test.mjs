// identproof · 测试：键计算（fold.mjs）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foldKey, foldSegment, foldKeyTimes, applyStep, casefold, structurallyIdempotent, looksLikeIdentifier } from '../src/fold.mjs';
import { parseSpec } from '../src/spec.mjs';

const spec = (over = {}) => parseSpec({ name: 't', ...over });

test('无步骤时 foldKey 是恒等', () => {
  assert.equal(foldKey(spec(), 'AbC'), 'AbC');
});

test('foldSegment 与 foldKey 在无分隔符时等价', () => {
  const s = spec({ steps: [{ kind: 'casefold' }] });
  assert.equal(foldSegment(s, 'AbC'), foldKey(s, 'AbC'));
});

test('foldSegment 对复合键规格施加到单段，不做切分', () => {
  // 这条是「段」这个概念的基础：复合键的段级判定必须能用段函数表达。
  const s = spec({ separator: '::', steps: [{ kind: 'casefold' }] });
  assert.equal(foldSegment(s, 'Alice'), 'alice');
  assert.equal(foldSegment(s, 'A::B'), 'a::b', '段函数不切分，所以分隔符原样留下');
});

test('foldKey 复合键：各段分别折叠后用 U+0000 拼接', () => {
  const s = spec({ separator: '::', steps: [{ kind: 'casefold' }] });
  assert.equal(foldKey(s, 'Shop::Alice'), 'shop\u0000alice');
});

test('foldKey 复合键满足归约定理 foldKey(a::b) = foldKey(a)\\u0000foldKey(b)', () => {
  const s = spec({ separator: '::', steps: [{ kind: 'casefold' }, { kind: 'remove', charset: '-' }] });
  for (const [a, b] of [['Shop', 'Alice'], ['A-B', 'C'], ['x', 'y-z']]) {
    const segA = foldSegment(s, a);
    const segB = foldSegment(s, b);
    assert.equal(foldKey(s, `${a}::${b}`), `${segA}\u0000${segB}`);
  }
});

test('foldKey 复合键：段级碰撞必然提升为复合键碰撞', () => {
  const s = spec({ separator: '::', steps: [{ kind: 'casefold' }] });
  // 'A' 与 'a' 段键相同 ⇒ 任意同一垫片下复合键也相同
  assert.equal(foldKey(s, 'A::x'), foldKey(s, 'a::x'));
  assert.equal(foldKey(s, 'x::A'), foldKey(s, 'x::a'));
});

test('applyStep：casefold 用完整折叠（含 ß 展开与连字）', () => {
  assert.equal(applyStep('\u00df', { kind: 'casefold' }), 'ss');
  assert.equal(applyStep('\ufb01', { kind: 'casefold' }), 'fi');
  assert.equal(applyStep('AbC', { kind: 'casefold' }), 'abc');
});

test('applyStep：lowercase 与 casefold 在特殊码点上给出不同答案', () => {
  // 这条把两个步骤的**语义差异**钉住：lowercase 是简单小写，casefold 是完整折叠。
  assert.notEqual(applyStep('\u00df', { kind: 'lowercase' }), applyStep('\u00df', { kind: 'casefold' }));
  assert.equal(applyStep('\u00df', { kind: 'lowercase' }), '\u00df');
  assert.equal(applyStep('\u00df', { kind: 'casefold' }), 'ss');
});

test('applyStep：strip 与 trim-ascii 的差别（前者用宿主 White_Space）', () => {
  const nbsp = '\u00a0x\u00a0';
  assert.equal(applyStep(nbsp, { kind: 'strip' }), 'x', '宿主把 NBSP 当空白');
  assert.equal(applyStep(nbsp, { kind: 'trim-ascii' }), nbsp, 'ASCII 空白表不含 NBSP');
});

test('applyStep：normalize 四种形式', () => {
  assert.equal(applyStep('e\u0301', { kind: 'normalize', form: 'NFC' }), '\u00e9');
  assert.equal(applyStep('\u00e9', { kind: 'normalize', form: 'NFD' }), 'e\u0301');
  assert.equal(applyStep('\ufb01', { kind: 'normalize', form: 'NFKC' }), 'fi');
  assert.equal(applyStep('\u2460', { kind: 'normalize', form: 'NFKC' }), '1', '① → 1 是兼容分解');
  assert.equal(applyStep('\u2460', { kind: 'normalize', form: 'NFC' }), '\u2460', 'NFC 不做兼容分解');
});

test('applyStep：remove 的 charset 与 pattern 两种模式', () => {
  assert.equal(applyStep('a-b-c', { kind: 'remove', mode: 'charset', charset: '-' }), 'abc');
  assert.equal(applyStep('a1b2c3', { kind: 'remove', mode: 'pattern', charset: '\\d' }), 'abc');
});

test('applyStep：replace 的 charset 与 pattern 两种模式', () => {
  assert.equal(applyStep('a-b', { kind: 'replace', mode: 'charset', charset: '-', to: '_' }), 'a_b');
  assert.equal(applyStep('a1b', { kind: 'replace', mode: 'pattern', charset: '\\d', to: 'X' }), 'aXb');
});

test('applyStep：limit 按**码点**截断，不是按码元', () => {
  const s = 'a\u{1f600}b';
  assert.equal(applyStep(s, { kind: 'limit', count: 2 }), 'a\u{1f600}');
  assert.equal(s.slice(0, 2), 'a\ud83d', '按码元截断会切出半个字符 —— 所以必须用码点');
});

test('applyStep：未知 kind 抛错，不静默跳过', () => {
  assert.throws(() => applyStep('a', { kind: 'no-such-step' }), /未知步骤/);
});

test('foldKeyTimes 施加 k 次', () => {
  const s = spec({ steps: [{ kind: 'casefold' }] });
  assert.equal(foldKeyTimes(s, 'A', 0), 'A');
  assert.equal(foldKeyTimes(s, 'A', 1), 'a');
  assert.equal(foldKeyTimes(s, 'A', 2), 'a');
});

test('structurallyIdempotent：全部步骤都是幂等算子时为真', () => {
  assert.equal(structurallyIdempotent([{ kind: 'casefold' }, { kind: 'normalize', form: 'NFC' }]), true);
  assert.equal(structurallyIdempotent([]), true);
});

test('structurallyIdempotent：含 remove / replace 时为假（必须真跑验证）', () => {
  assert.equal(structurallyIdempotent([{ kind: 'remove', charset: '-' }]), false);
  assert.equal(structurallyIdempotent([{ kind: 'replace', charset: 'a', to: 'aa' }]), false);
});

test('structurallyIdempotent 是快速通道：为真时真跑也必须幂等（通道不许撒谎）', () => {
  // 铁律 12：描述型判断不能与实测矛盾。这里对每条「结构上幂等」的步骤真跑一遍。
  const steps = [
    [{ kind: 'strip' }], [{ kind: 'trim-ascii' }], [{ kind: 'normalize', form: 'NFKC' }],
    [{ kind: 'lowercase' }], [{ kind: 'uppercase' }], [{ kind: 'casefold' }], [{ kind: 'limit', count: 3 }],
  ];
  for (const st of steps) {
    assert.equal(structurallyIdempotent(st), true, `${st[0].kind} 应被判为结构幂等`);
    const s = spec({ steps: st, domain: { profile: 'xid', minLength: 0, maxLength: 6 } });
    for (const input of ['AbC', '\u00df', 'a\u0301', ' a ', '\ufb03']) {
      const once = foldKey(s, input);
      assert.equal(foldKey(s, once), once, `${st[0].kind} 在 ${JSON.stringify(input)} 上不幂等`);
    }
  }
});

test('looksLikeIdentifier：空串为假', () => {
  assert.equal(looksLikeIdentifier('', null), false);
});

test('looksLikeIdentifier：含控制字符为假，普通文本为真', () => {
  assert.equal(looksLikeIdentifier('abc', null), true);
  assert.equal(looksLikeIdentifier('a\u0001b', null), false);
});

test('looksLikeIdentifier：复合键会先把拼接符去掉再判', () => {
  assert.equal(looksLikeIdentifier('a\u0000b', '::'), true, 'U+0000 是拼接符，不是内容');
  assert.equal(looksLikeIdentifier('a\u0001b', '::'), false, 'U+0001 是真的控制字符');
});

test('casefold 导出就是 chars 的完整折叠（不是另写一份）', () => {
  assert.equal(casefold('\u00df'), 'ss');
  assert.equal(casefold('\u1e9e'), 'ss');
});
