// identproof · 测试：核心验证流程（verify.mjs）
//
// 本文件把「三条义务 × 三值结论」的矩阵钉住，并逐条核对夹具的预期结论。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { verify, worstVerdict } from '../src/verify.mjs';
import { parseSpec } from '../src/spec.mjs';
import { exitCodeForVerdict } from '../src/errors.mjs';
import { foldKey } from '../src/fold.mjs';
import { RULE_CODES, ruleByCode } from '../src/rules.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SPECS = join(HERE, '..', 'examples', 'specs');
const spec = (over = {}) => parseSpec({ name: 't', ...over });
const load = (name) => parseSpec(JSON.parse(readFileSync(join(SPECS, `${name}.json`), 'utf8')));
const codes = (r) => [...new Set(r.findings.map((f) => f.code))];

// ---- 三值结论与退出码 ----

test('恒等策略 + 有界域 → sound / 退出码 0', () => {
  const r = verify(spec({ domain: { profile: 'ascii-ident', minLength: 1, maxLength: 1 } }));
  assert.equal(r.verdict, 'sound');
  assert.equal(exitCodeForVerdict(r.verdict), 0);
  assert.deepEqual(r.findings, []);
  assert.deepEqual(r.obligations, { idempotence: 'sound', injectivity: 'sound', intent: 'sound' });
});

test('未声明的折叠碰撞 → unsound / 退出码 1', () => {
  const r = verify(spec({ steps: [{ kind: 'casefold' }], domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2 } }));
  assert.equal(r.verdict, 'unsound');
  assert.equal(exitCodeForVerdict(r.verdict), 1);
  assert.ok(codes(r).includes('IP020'));
});

test('无界域 → unproven / 退出码 3（不是绿灯）', () => {
  const r = verify(spec({ domain: { profile: 'xid' } }));
  assert.equal(r.verdict, 'unproven');
  assert.equal(exitCodeForVerdict(r.verdict), 3);
  assert.ok(codes(r).includes('IP001'));
  assert.equal(r.evidence.bounded, false);
});

test('unsound 优先于 unproven（反例是已发生的事实，缺前提不能推翻事实）', () => {
  // 域无界（本该 unproven）但同时有确定的碰撞 → 必须报 unsound
  const r = verify(spec({ steps: [{ kind: 'casefold' }], domain: { profile: 'xid' } }));
  assert.equal(r.verdict, 'unsound');
  assert.ok(codes(r).includes('IP001'), '无界这件事仍要报出来');
});

// 上面那条走的是 synthesize 的「有 error 直接 unsound」快路径，
// 所以它抓不到优先级表本身写反。worstVerdict 的次序必须单独钉住。
test('worstVerdict 的次序是 unsound > unproven > sound，空集合弃权', () => {
  assert.equal(worstVerdict(['sound', 'unproven']), 'unproven');
  assert.equal(worstVerdict(['unproven', 'unsound']), 'unsound');
  assert.equal(worstVerdict(['unsound', 'unproven']), 'unsound', '顺序不能影响结果');
  assert.equal(worstVerdict(['sound']), 'sound');
  assert.equal(worstVerdict([]), 'unproven', '空集合不能伪装成「全部成立」');
  assert.equal(worstVerdict(['sound', 'usage']), 'sound', 'usage 不参与义务比较');
});

// ---- 空域：真空真必须弃权 ----

test('空域 → unsound 且报 IP002（真空真不能给绿灯）', () => {
  const r = verify(load('empty-domain'));
  assert.equal(r.verdict, 'unsound');
  assert.ok(codes(r).includes('IP002'));
  assert.match(r.findings.find((f) => f.code === 'IP002').message, /真空真/);
});

// ---- 幂等性 ----

test('非幂等策略 → unsound 且报 IP010', () => {
  const r = verify(load('non-idempotent-replace'));
  assert.equal(r.verdict, 'unsound');
  assert.ok(codes(r).includes('IP010'));
  assert.equal(r.obligations.idempotence, 'unsound');
});

test('IP010 的每条都给出 once/twice 两个具体值（不是笼统的「不幂等」）', () => {
  const r = verify(load('non-idempotent-replace'));
  const f = r.findings.find((x) => x.code === 'IP010');
  assert.equal(typeof f.evidence.once, 'string');
  assert.equal(typeof f.evidence.twice, 'string');
  assert.notEqual(f.evidence.once, f.evidence.twice);
});

test('折叠出域 → 报 IP011（键不再是合法标识符）', () => {
  const r = verify(load('folds-out-of-domain'));
  assert.equal(r.verdict, 'unsound');
  assert.ok(codes(r).includes('IP011'));
});

test('IP011 按原因去重（不让同一句话刷满屏幕）', () => {
  const r = verify(load('folds-out-of-domain'));
  const reasons = r.findings.filter((f) => f.code === 'IP011').map((f) => f.evidence.reasons.join('|'));
  assert.equal(new Set(reasons).size, reasons.length, '同一原因只报一次');
  assert.ok(reasons.length <= 5, '有上限');
});

// ---- 归因后的单射性 ----

test('声明的合并是目标不是缺陷 → 同一个策略声明后变 sound（回归）', () => {
  // casefold-collision 与 casefold-declared 是同一个策略，只差 intent。
  const bad = verify(load('casefold-collision'));
  const good = verify(load('casefold-declared'));
  assert.equal(bad.verdict, 'unsound');
  assert.equal(good.verdict, 'sound', '声明了大小写不敏感，A/a 合并就是设计目标');
});

test('未声明但实现了折叠 → 同时报 IP020 与 IP031（两个方向都要报）', () => {
  const r = verify(load('undeclared-case-fold'));
  assert.ok(codes(r).includes('IP020'), '域内碰撞');
  assert.ok(codes(r).includes('IP031'), '未声明的合并');
});

test('删除类碰撞额外报 IP021（删除比折叠危险：把长度也抹平了）', () => {
  const r = verify(load('strip-collision'));
  assert.ok(codes(r).includes('IP020'));
  assert.ok(codes(r).includes('IP021'));
});

test('IP021 只在「短的是长的删掉字符后的结果」时报', () => {
  const r = verify(load('strip-collision'));
  for (const f of r.findings.filter((x) => x.code === 'IP021')) {
    assert.ok(f.evidence.shorter.length < f.evidence.longer.length);
    assert.equal(foldKey(load('strip-collision'), f.evidence.shorter), foldKey(load('strip-collision'), f.evidence.longer));
  }
});

test('IP041 报最小化后的最短反例（越短越能直接当回归用例）', () => {
  const r = verify(load('casefold-collision'));
  const f = r.findings.find((x) => x.code === 'IP041');
  assert.ok(f, '有未声明碰撞就该有 IP041');
  assert.ok(f.evidence.count > 0);
  assert.ok(f.evidence.shortest.left.length <= 2);
  assert.ok(f.evidence.shortest.right.length <= 2);
});

test('minimized 里的每一对都真的共用键（交付物必须自洽）', () => {
  const s = load('strip-collision');
  const r = verify(s);
  assert.ok(r.minimized.length > 0);
  for (const m of r.minimized) {
    assert.notEqual(m.left, m.right);
    assert.equal(foldKey(s, m.left), foldKey(s, m.right), '最小反例必须真的共用键');
  }
});

test('minimized 里的反例互不相同（不许重复报同一个）', () => {
  const r = verify(load('strip-collision'));
  const keys = r.minimized.map((m) => [m.left, m.right].sort().join('\u0001'));
  assert.equal(new Set(keys).size, keys.length);
});

// ---- 意图一致性 ----

test('声明了但没实现 → IP030', () => {
  const r = verify(load('declared-case-insensitive'));
  assert.equal(r.obligations.intent, 'unsound');
  assert.ok(codes(r).includes('IP030'));
});

test('声明了但不可达 → IP032 且结论是 unproven 不是 unsound', () => {
  const r = verify(load('unreachable-intent'));
  assert.equal(r.verdict, 'unproven');
  assert.equal(r.obligations.intent, 'unproven');
  assert.ok(codes(r).includes('IP032'));
});

test('IP032 的屏幕文案不许出现 undefined（回归）', () => {
  const r = verify(load('unreachable-intent'));
  for (const f of r.findings) {
    assert.ok(!f.message.includes('undefined'), `文案里有 undefined：${f.message}`);
  }
});

// ---- 证据层 ----

test('枚举不可用且未找到碰撞 → IP042（「没找到」不是「不存在」）', () => {
  const r = verify(load('unbounded-domain'));
  assert.ok(codes(r).includes('IP042'));
  const f = r.findings.find((x) => x.code === 'IP042');
  assert.match(f.message, /没找到/);
  assert.match(f.message, /不存在/);
});

test('IP042 的原因不是 null（回归：屏幕上不许出现「不可用（null）」）', () => {
  const r = verify(load('unbounded-domain'));
  const f = r.findings.find((x) => x.code === 'IP042');
  assert.equal(typeof f.evidence.reason, 'string');
  assert.ok(f.evidence.reason.length > 0);
  assert.ok(!f.message.includes('null'), `文案里有 null：${f.message}`);
});

test('前提被破（分隔符在域内）时 IP042 不重复报（IP003 已说明原因）', () => {
  const r = verify(load('separator-in-domain'));
  assert.ok(codes(r).includes('IP003'));
  assert.ok(!codes(r).includes('IP042'), 'IP003 已经说明了为什么枚举不可用');
});

test('IP042 的原因在分隔符冲突时指出真正原因（不是笼统的「枚举不可用」）', () => {
  const r = verify(spec({
    separator: '-',
    domain: { profile: 'ascii-ident-dash', minLength: 1, maxLength: 2 },
    steps: [{ kind: 'casefold' }],
  }));
  const f = r.findings.find((x) => x.code === 'IP003');
  assert.ok(f);
  assert.match(f.message, /段边界没有定义/);
});

test('evidence.evidenceComplete 反映证据完备性', () => {
  const complete = verify(spec({ domain: { profile: 'ascii-ident', minLength: 1, maxLength: 1 } }));
  assert.equal(complete.evidence.evidenceComplete, true);
  const partial = verify(spec({ domain: { profile: 'xid' } }));
  assert.equal(partial.evidence.evidenceComplete, false);
});

test('evidence 带上 Unicode 版本（跨机器可复现的前提）', () => {
  const r = verify(spec({ domain: { profile: 'ascii-ident', minLength: 1, maxLength: 1 } }));
  assert.match(r.evidence.unicodeVersion, /^\d+\.\d+/);
});

test('evidence.domain.size 与 startCount/continueCount 自洽', () => {
  const r = verify(spec({ domain: { profile: 'ascii-ident-dash', minLength: 1, maxLength: 2 } }));
  const { size, startCount, continueCount } = r.evidence.domain;
  const expected = BigInt(startCount) + BigInt(startCount) * BigInt(continueCount);
  assert.equal(BigInt(size), expected);
});

// ---- 复合键 ----

test('复合键：分隔符在域内 → IP003（归约前提破了）', () => {
  const r = verify(load('separator-in-domain'));
  assert.equal(r.verdict, 'unsound');
  assert.ok(codes(r).includes('IP003'));
  assert.match(r.findings.find((f) => f.code === 'IP003').message, /U\+002D/);
  // 归约前提破了的时候，段级枚举**不能**给出「域内单射成立」：
  // 同一份报告里写着「分隔符与域冲突（错误）」和「O2 域内单射：健全」，
  // 是两句话互相否定（铁律 104）。这里把 O2 钉死在「不健全」之外。
  assert.notEqual(r.obligations.injectivity, 'sound', '前提被破时 O2 不许报健全');
  assert.equal(r.evidence.completeEnumeration, false, '前提被破时不许声称完整枚举可用');
});

test('复合键：域允许 U+0000 → IP004（段边界与内容边界无法区分）', () => {
  const r = verify(load('sentinel-in-domain'));
  assert.equal(r.verdict, 'unsound');
  assert.ok(codes(r).includes('IP004'));
});

test('复合键：段级碰撞提升成可粘贴的复合实例', () => {
  const r = verify(load('composite-collision'));
  assert.equal(r.verdict, 'unsound');
  const f = r.findings.find((x) => x.code === 'IP020');
  assert.ok(f.evidence.composite, '必须给出复合键实例');
  const { a, b } = f.evidence.composite;
  assert.ok(a.includes('::') && b.includes('::'), '实例是复合键');
  assert.notEqual(a, b);
  assert.equal(foldKey(load('composite-collision'), a), foldKey(load('composite-collision'), b), '实例必须真的共用键');
  assert.match(f.message, /复合键实例/);
});

test('复合键：只差一段的两个复合键（其余段相同）', () => {
  const r = verify(load('composite-collision'));
  const f = r.findings.find((x) => x.code === 'IP020');
  const { a, b, pad } = f.evidence.composite;
  const segsA = a.split('::');
  const segsB = b.split('::');
  assert.equal(segsA.length, segsB.length);
  const diff = segsA.filter((s, i) => s !== segsB[i]);
  assert.equal(diff.length, 1, '只有一段不同，用户才能一眼看出原因');
  assert.ok(a.includes(pad) && b.includes(pad), '垫片段出现在两侧');
});

test('复合键：无冲突的复合键规格可以是 sound', () => {
  const r = verify(load('composite-key'));
  assert.equal(r.verdict, 'sound');
});

test('复合键：域按段判长度（不是整串）', () => {
  const r = verify(spec({
    separator: '::',
    domain: { profile: 'ascii-ident', minLength: 1, maxLength: 3 },
    steps: [{ kind: 'casefold' }],
    intent: { caseInsensitive: true },
  }));
  assert.equal(r.evidence.completeEnumeration, true, '段域可穷举');
  assert.equal(r.verdict, 'sound');
});

// ---- 近似碰撞 ----

test('近似碰撞报 IP022 但不影响结论为 unsound（是警告）', () => {
  const r = verify(load('near-collision'));
  assert.ok(codes(r).includes('IP022'));
  assert.equal(r.verdict, 'sound', '近似碰撞是警告，不改结论');
  const f = r.findings.find((x) => x.code === 'IP022');
  assert.equal(f.severity, 'warn');
});

// ---- 全量夹具表：结论必须与设计意图一致 ----

const EXPECTED = {
  'casefold-collision': { verdict: 'unsound', must: ['IP020', 'IP031', 'IP041'] },
  'casefold-declared': { verdict: 'sound', must: [] },
  'identity-sound': { verdict: 'sound', must: [] },
  'unbounded-domain': { verdict: 'unproven', must: ['IP001', 'IP042'] },
  'strip-collision': { verdict: 'unsound', must: ['IP020', 'IP021', 'IP041'] },
  'empty-domain': { verdict: 'unsound', must: ['IP002'] },
  'folds-out-of-domain': { verdict: 'unsound', must: ['IP011'] },
  'unreachable-intent': { verdict: 'unproven', must: ['IP032'] },
  'declared-case-insensitive': { verdict: 'unsound', must: ['IP030'] },
  'undeclared-case-fold': { verdict: 'unsound', must: ['IP020', 'IP031'] },
  'sound-full': { verdict: 'sound', must: [] },
  'composite-key': { verdict: 'sound', must: [] },
  'composite-collision': { verdict: 'unsound', must: ['IP020', 'IP021'] },
  'separator-in-domain': { verdict: 'unsound', must: ['IP003'] },
  'sentinel-in-domain': { verdict: 'unsound', must: ['IP004'] },
  'near-collision': { verdict: 'sound', must: ['IP022'] },
  'non-idempotent-replace': { verdict: 'unsound', must: ['IP010', 'IP011'] },
  'declared-nothing-implemented': { verdict: 'unsound', must: ['IP030'] },
};

test('夹具目录与预期表一一对应（无遗漏、无多余）', () => {
  const files = readdirSync(SPECS).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).sort();
  assert.deepEqual(files, Object.keys(EXPECTED).sort());
});

for (const [name, exp] of Object.entries(EXPECTED)) {
  test(`夹具 ${name}：结论 ${exp.verdict} 且必含 ${exp.must.join(',') || '（无问题）'}`, () => {
    const r = verify(load(name));
    assert.equal(r.verdict, exp.verdict, `实际 ${r.verdict}，findings=${JSON.stringify(codes(r))}`);
    for (const c of exp.must) assert.ok(codes(r).includes(c), `缺少 ${c}`);
  });
}

test('每个夹具的每条 finding 都指向已注册的规则码', () => {
  for (const name of Object.keys(EXPECTED)) {
    for (const f of verify(load(name)).findings) {
      assert.ok(RULE_CODES.includes(f.code), `${name} 里出现了未注册的规则码 ${f.code}`);
    }
  }
});

test('每条 finding 的 severity 与规则表声明一致（渲染层不许改写严重度）', () => {
  for (const name of Object.keys(EXPECTED)) {
    for (const f of verify(load(name)).findings) {
      assert.equal(f.severity, ruleByCode(f.code).severity, `${name}/${f.code} 严重度不符`);
      assert.equal(f.layer, ruleByCode(f.code).layer, `${name}/${f.code} 层不符`);
    }
  }
});

test('同一份规格两次验证结果逐字节相同（无隐藏状态）', () => {
  for (const name of Object.keys(EXPECTED)) {
    const a = verify(load(name));
    const b = verify(load(name));
    assert.equal(JSON.stringify(a), JSON.stringify(b), `${name} 两次结果不同`);
  }
});

test('规格指纹对同一份文件稳定，对不同规格不同', () => {
  const a = verify(load('casefold-collision')).fingerprint;
  const b = verify(load('casefold-collision')).fingerprint;
  const c = verify(load('casefold-declared')).fingerprint;
  assert.equal(a, b);
  assert.notEqual(a, c);
});
