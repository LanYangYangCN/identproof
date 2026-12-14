// identproof · 测试：Unicode 事实层（chars.mjs）与权威表一致性
//
// 本文件是本项目「基准必须是外部事实」铁律的执行者：
// 自带折叠表必须与 vendor 的权威 CaseFolding.txt 逐条一致，
// 且与宿主能力**在宿主覆盖范围内**逐条一致。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  classify, scriptOf, scriptsOf, charInProfile, rejectReason,
  unicodeCaseFold, caseFoldUpper, PROFILE_NAMES, UNICODE_VERSION,
} from '../src/chars.mjs';
import { CASEFOLD_SINGLE, CASEFOLD_FULL, CASEFOLD_SOURCE_VERSION } from '../src/casefold-data.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

// ---- 权威表解析（测试侧独立解析一份，不复用 src 的生成器）----

function parseAuthoritative() {
  const text = readFileSync(join(HERE, '..', 'vendor', `CaseFolding-${CASEFOLD_SOURCE_VERSION}.txt`), 'utf8');
  const single = new Map();
  const full = new Map();
  let version = null;
  for (const raw of text.split('\n')) {
    const vm = raw.match(/CaseFolding-([\d.]+)\.txt/);
    if (vm) version = vm[1];
    const line = raw.split('#')[0].trim();
    if (line === '') continue;
    const p = line.split(';').map((x) => x.trim());
    if (p.length < 3) continue;
    const cp = parseInt(p[0], 16);
    const mapped = p[2].split(/\s+/).map((h) => parseInt(h, 16));
    if (p[1] === 'C') single.set(cp, mapped);
    else if (p[1] === 'F') full.set(cp, mapped);
  }
  return { single, full, version };
}

const AUTH = parseAuthoritative();

test('自带的 C 类折叠表与权威表逐条一致（条数与内容）', () => {
  assert.equal(CASEFOLD_SINGLE.size, AUTH.single.size, 'C 类条数必须与权威表一致');
  let checked = 0;
  for (const [cp, mapped] of AUTH.single) {
    assert.ok(CASEFOLD_SINGLE.has(cp), `缺少 C 类 U+${cp.toString(16)}`);
    assert.deepEqual(CASEFOLD_SINGLE.get(cp), mapped, `U+${cp.toString(16)} 映射不一致`);
    checked += 1;
  }
  assert.equal(checked, AUTH.single.size);
});

test('自带的 F 类折叠表与权威表逐条一致（条数与内容）', () => {
  assert.equal(CASEFOLD_FULL.size, AUTH.full.size, 'F 类条数必须与权威表一致');
  for (const [cp, mapped] of AUTH.full) {
    assert.ok(CASEFOLD_FULL.has(cp), `缺少 F 类 U+${cp.toString(16)}`);
    assert.deepEqual(CASEFOLD_FULL.get(cp), mapped, `U+${cp.toString(16)} 映射不一致`);
  }
});

test('C 类与 F 类无重叠（权威表保证），所以查找顺序不会造成歧义', () => {
  const overlap = [...CASEFOLD_SINGLE.keys()].filter((cp) => CASEFOLD_FULL.has(cp));
  assert.deepEqual(overlap, [], 'C/F 交集必须为空，否则 F 优先这件事就有了可观测后果');
});

test('折叠表版本与本机 ICU 的 Unicode 版本一致', () => {
  // 版本号粒度不同：CaseFolding.txt 是 17.0.0，process.versions.unicode 是 17.0
  const majorMinor = (v) => v.split('.').slice(0, 2).join('.');
  assert.equal(
    majorMinor(CASEFOLD_SOURCE_VERSION),
    majorMinor(UNICODE_VERSION),
    `自带表是 ${CASEFOLD_SOURCE_VERSION}，而宿主是 ${UNICODE_VERSION}：`
    + '不一致意味着「证明」是对另一个版本做的',
  );
});

test('连字（FB00–FB06）按标准属于 F 类，必须被折叠', () => {
  // 初版手写表刻意剔除了连字，理由是「那是 NFKC 的职责」—— 那个理由是错的。
  for (const [ch, expected] of [['\ufb00', 'ff'], ['\ufb01', 'fi'], ['\ufb02', 'fl'], ['\ufb03', 'ffi'], ['\ufb06', 'st']]) {
    assert.equal(unicodeCaseFold(ch), expected, `${ch} 必须折成 ${expected}`);
  }
});

test('完整折叠覆盖 toLowerCase 漏掉的 C 类映射', () => {
  // 实测 toLowerCase 漏掉 108 条 C 类映射，这里挑有代表性的几条
  for (const [ch, expected] of [['\u00b5', '\u03bc'], ['\u03c2', '\u03c3'], ['\u03d1', '\u03b8'], ['\u017f', 's']]) {
    assert.notEqual(ch.toLowerCase(), expected, `${ch} 的 toLowerCase 本来就不等于 ${expected}`);
    assert.equal(unicodeCaseFold(ch), expected, `但完整折叠必须等于 ${expected}`);
  }
});

test('宿主覆盖的 C 类映射与自带表逐条一致（交叉核对，不是自证）', () => {
  // 只核 toLowerCase 真的覆盖到的那些：宿主对它们有独立实现，
  // 两套独立实现给出同一答案才算互证。
  let checked = 0;
  for (const [cp, mapped] of AUTH.single) {
    const ch = String.fromCodePoint(cp);
    const hostLower = ch.toLowerCase();
    if (hostLower.length !== 1) continue; // 宿主做了展开，口径不同，跳过
    if (hostLower.codePointAt(0) !== mapped[0]) continue; // 宿主未覆盖，跳过
    assert.equal(unicodeCaseFold(ch), hostLower, `U+${cp.toString(16)} 自带表与宿主不一致`);
    checked += 1;
  }
  assert.ok(checked > 1000, `交叉核对覆盖面太小（只核了 ${checked} 条），说明跳过条件写宽了`);
});

test('宿主未覆盖的 C 类映射，自带表必须给出不同答案（否则这条测试是空转）', () => {
  const gaps = [];
  for (const [cp, mapped] of AUTH.single) {
    const ch = String.fromCodePoint(cp);
    const hostLower = ch.toLowerCase();
    if (hostLower.length !== 1) continue;
    if (hostLower.codePointAt(0) === mapped[0]) continue;
    gaps.push([cp, hostLower, mapped]);
  }
  assert.ok(gaps.length > 50, `宿主未覆盖的条目只有 ${gaps.length} 条，与实测的 108 条不符`);
  for (const [cp, hostLower, mapped] of gaps.slice(0, 20)) {
    assert.equal(unicodeCaseFold(String.fromCodePoint(cp)), String.fromCodePoint(...mapped));
    assert.notEqual(unicodeCaseFold(String.fromCodePoint(cp)), hostLower);
  }
});

test('unicodeCaseFold 幂等（折叠两次等于一次）', () => {
  const samples = ['AbC', '\u00df', '\u1e9e', '\u0130', '\u1f88', '\u00b5\u03c2', 'a\u0301', '\ufb03', ''];
  for (const s of samples) {
    const once = unicodeCaseFold(s);
    assert.equal(unicodeCaseFold(once), once, `${JSON.stringify(s)} 折叠不幂等`);
  }
});

// 上面那组样本全部来自权威表，所以它**测不出**「表外码点走错分支」这类 bug。
// 实测踩过：初版回退分支写 `toLowerCase()`，切罗基文 U+13A0 在表里没有条目
// （它就是折叠目标），却被折到小写 U+AB70，而 U+AB70 的 C 类映射正是 U+13A0
// —— 2-循环，幂等性当场破掉，上面 9 个样本一个都没红。
// 所以必须全码点扫一遍：表是完整的，任何码点的折叠都必须收敛。
test('全码点扫描：折叠必须幂等（表外码点的回退分支也要收敛）', () => {
  const bad = [];
  let changed = 0;
  for (let cp = 0; cp <= 0x10ffff; cp += 1) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue; // 代理区不是码点
    const ch = String.fromCodePoint(cp);
    const once = unicodeCaseFold(ch);
    if (once === ch) continue;
    changed += 1;
    const twice = unicodeCaseFold(once);
    if (twice !== once) bad.push(`U+${cp.toString(16).padStart(4, '0')} → ${twice}`);
  }
  assert.ok(changed > 1500, `扫到的非恒等折叠太少（${changed} 条），扫描本身可能没生效`);
  assert.deepEqual(bad.slice(0, 5), [], `${bad.length} 个码点折叠不收敛`);
});

test('表外码点折叠到自身，不折到小写（切罗基文方向回归）', () => {
  // CaseFolding.txt 没有 U+13A0 的条目，因为 U+13A0 就是折叠**目标**。
  assert.equal(unicodeCaseFold('\u13a0'), '\u13a0');
  // 小写那一侧有条目，折到大写 —— 方向与「小写」相反，这正是不能用 toLowerCase 的原因。
  assert.equal(unicodeCaseFold('\uab70'), '\u13a0');
  assert.equal('\u13a0'.toLowerCase(), '\uab70', '宿主 toLowerCase 折的方向与折叠定义相反');
});

test('caseFoldUpper 在折叠结果上再大写', () => {
  assert.equal(caseFoldUpper('\u00df'), 'SS');
  assert.equal(caseFoldUpper('a'), 'A');
});

test('classify 给出码点属性包', () => {
  const a = classify('a');
  assert.equal(a.ascii, true);
  assert.equal(a.xidStart, true);
  assert.equal(a.hex, 'U+0061');
  const space = classify(' ');
  assert.equal(space.whitespace, true);
  assert.equal(space.xidStart, false);
  const zwsp = classify('\u200b');
  assert.equal(zwsp.defaultIgnorable, true);
});

test('classify 对控制字符与私有区给出正确属性', () => {
  assert.equal(classify('\u0000').control, true);
  assert.equal(classify('\u0007').control, true);
  assert.equal(classify('\ue000').privateUse, true);
});

test('scriptOf 区分 Common / Inherited / 具体脚本', () => {
  assert.equal(scriptOf('a'), 'Latin');
  assert.equal(scriptOf('\u03b1'), 'Greek');
  assert.equal(scriptOf('\u4e2d'), 'Han');
  assert.equal(scriptOf('-'), 'Common');
  assert.equal(scriptOf('\u0301'), 'Inherited');
});

test('scriptsOf 忽略 Common 与 Inherited，返回实际用到的脚本', () => {
  assert.deepEqual(scriptsOf('abc'), ['Latin']);
  assert.deepEqual(scriptsOf('a-b'), ['Latin'], '连字符是 Common，不算一个脚本');
  assert.deepEqual(scriptsOf('a\u03b1'), ['Greek', 'Latin'], '结果排序');
  assert.deepEqual(scriptsOf('a\u0301'), ['Latin'], '组合记号是 Inherited');
});

test('charInProfile 按位置区分首字符与后续字符', () => {
  assert.equal(charInProfile('a', 'ascii-ident', 'start'), true);
  assert.equal(charInProfile('1', 'ascii-ident', 'start'), false, '数字不能开头');
  assert.equal(charInProfile('1', 'ascii-ident', 'continue'), true);
  assert.equal(charInProfile('-', 'ascii-ident', 'continue'), false);
  assert.equal(charInProfile('-', 'ascii-ident-dash', 'continue'), true);
  assert.equal(charInProfile('-', 'ascii-ident-dash', 'start'), false);
});

test('charInProfile 的 any 域接受一切，printable 域排除控制字符', () => {
  assert.equal(charInProfile('\u0000', 'any', 'start'), true);
  assert.equal(charInProfile('\u0000', 'printable', 'start'), false);
  assert.equal(charInProfile('\u0007', 'printable', 'start'), false);
  assert.equal(charInProfile('a', 'printable', 'start'), true);
});

test('PROFILE_NAMES 与 charInProfile 的分支一一对应（无死分支、无漏分支）', () => {
  // 铁律 24：永不触发的分支比没有分支更糟。
  // 用一个「什么都可能」的字符探测每个 profile，任何 profile 都必须能给出确定答案。
  for (const p of PROFILE_NAMES) {
    for (const pos of ['start', 'continue']) {
      const r = charInProfile('a', p, pos);
      assert.equal(typeof r, 'boolean', `${p}/${pos} 未返回布尔`);
    }
  }
  // 未知 profile 必须返回 false，而不是 undefined
  assert.equal(charInProfile('a', 'no-such-profile', 'start'), false);
});

test('rejectReason 给出的原因是真原因（不是笼统的「不合法」）', () => {
  assert.match(rejectReason('1', 'ascii-ident', 'start'), /不能以此开头/);
  assert.match(rejectReason('-', 'ascii-ident', 'continue'), /不在 ASCII 标识符允许集内/);
  assert.match(rejectReason('\u0007', 'any', 'start'), /控制字符/);
  assert.match(rejectReason('\u200b', 'ascii-ident', 'continue'), /默认可忽略/);
  assert.match(rejectReason('a', 'xid', 'start'), /XID_Start/);
});
