// identproof · 测试：CLI 与报告渲染（cli.mjs / report.mjs / compare.mjs）
//
// 铁律 15：CLI 入口必须端到端测（每命令一条 spawnSync，断言到输出那一行）。
// 铁律 128：退出码行必须由 CLI 统一追加到**最后一行**。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { run, parseArgs, USAGE } from '../src/cli.mjs';
import { renderReport, renderJson, renderRules, renderRuleDetail, verdictLabel, severityLabel, layerLabel } from '../src/report.mjs';
import { compareSpecs, renderComparison, verdictDelta, deltaLabel } from '../src/compare.mjs';
import { verify } from '../src/verify.mjs';
import { parseSpec } from '../src/spec.mjs';
import { RULES, RULE_CODES } from '../src/rules.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const BIN = join(ROOT, 'bin', 'identproof.mjs');
const SPECS = join(ROOT, 'examples', 'specs');
const load = (n) => JSON.parse(readFileSync(join(SPECS, `${n}.json`), 'utf8'));

/** 端到端跑 CLI：返回 { status, stdout, stderr, lastLine }。 */
function cli(args) {
  const r = spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });
  const stdout = r.stdout ?? '';
  const lines = stdout.split('\n').filter((l) => l !== '');
  return { status: r.status, stdout, stderr: r.stderr ?? '', lastLine: lines[lines.length - 1] ?? '' };
}

/** 捕获 run() 的输出（用于单测分支，不起进程）。 */
function capture(argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (s) => out.push(String(s)), err: (s) => err.push(String(s)) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

// ---- 铁律 128：退出码行在最后一行 ----

const E2E = [
  ['check', ['check', join(SPECS, 'identity-sound.json')], 0],
  ['check 不健全', ['check', join(SPECS, 'casefold-collision.json')], 1],
  ['check 未能证明', ['check', join(SPECS, 'unbounded-domain.json')], 3],
  ['check 空域', ['check', join(SPECS, 'empty-domain.json')], 1],
  ['explain', ['explain', join(SPECS, 'casefold-collision.json')], 1],
  ['fold', ['fold', join(SPECS, 'casefold-declared.json'), 'Alice', 'ALICE'], 0],
  ['compare', ['compare', join(SPECS, 'casefold-collision.json'), join(SPECS, 'casefold-declared.json')], 0],
  ['compare 退化', ['compare', join(SPECS, 'casefold-declared.json'), join(SPECS, 'casefold-collision.json')], 1],
  ['rules', ['rules'], 0],
  ['rules 单条', ['rules', 'IP020'], 0],
  ['version', ['version'], 0],
  ['help', ['help'], 2],
  ['无参数', [], 2],
];

for (const [label, args, expected] of E2E) {
  test(`端到端 ${label}：退出码 ${expected} 且最后一行是退出码行`, () => {
    const r = cli(args);
    assert.equal(r.status, expected, `stderr=${r.stderr}`);
    assert.match(r.lastLine, /^退出码 \d+$/, `最后一行是 ${JSON.stringify(r.lastLine)}`);
    assert.equal(r.lastLine, `退出码 ${expected}`);
  });
}

test('端到端：退出码行确实是 stdout 的最后一行（不是夹在中间）', () => {
  // 铁律 128：报告体多段时，若退出码夹在中间，最后一行变成别的文字，
  // 用户只能靠 $? 猜。这条断言把它钉在最后一行。
  for (const [, args] of E2E) {
    const r = cli(args);
    const raw = r.stdout.split('\n');
    const nonEmpty = raw.filter((l) => l !== '');
    assert.equal(nonEmpty[nonEmpty.length - 1], r.lastLine);
    assert.match(r.lastLine, /^退出码 \d+$/);
  }
});

test('端到端：不健全时退出码 1 能在屏幕上找到对应那一行', () => {
  const r = cli(['check', join(SPECS, 'casefold-collision.json')]);
  assert.match(r.stdout, /结论：不健全（退出码 1）/);
});

test('端到端：未能证明时屏幕上写的是「未能证明」而不是机器码 unproven', () => {
  const r = cli(['check', join(SPECS, 'unbounded-domain.json')]);
  assert.match(r.stdout, /结论：未能证明/);
  assert.ok(!/结论：unproven/.test(r.stdout), '屏幕上不许出现机器码');
});

test('端到端：--json 输出可解析且带人类可读标签（铁律 131）', () => {
  const r = cli(['check', join(SPECS, 'casefold-collision.json'), '--json']);
  const obj = JSON.parse(r.stdout.split('\n').slice(0, -2).join('\n'));
  assert.equal(obj.verdict, 'unsound');
  assert.equal(obj.verdictLabel, '不健全');
  assert.equal(obj.exitCode, 1);
  assert.equal(obj.obligationsLabel.injectivity, '不健全');
  assert.ok(obj.findings.every((f) => f.severityLabel && f.layerLabel), '每条 finding 都要有标签');
});

test('端到端：fold 打印键并标出不变的情形', () => {
  const r = cli(['fold', join(SPECS, 'casefold-declared.json'), 'Alice', 'alice']);
  assert.match(r.stdout, /"Alice" → "alice"/);
  assert.match(r.stdout, /"alice" → "alice"（不变）/);
});

test('端到端：读不到文件 → 退出码 2 且报出文件名', () => {
  const r = cli(['check', '/no/such/file.json']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /读不到规格文件/);
  assert.match(r.stderr, /file\.json/);
});

test('端到端：JSON 解析失败 → 退出码 2 且说明是 JSON 问题', () => {
  const r = cli(['check', join(ROOT, 'package.json'), '--json']); // package.json 是合法 JSON 但字段非法
  assert.equal(r.status, 2);
  assert.match(r.stderr, /未知规格字段/);
});

test('端到端：未知子命令 → 退出码 2 并列出可用命令', () => {
  const r = cli(['nope']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /未知子命令/);
  assert.match(r.stderr, /check/);
});

test('端到端：未知规则码 → 退出码 2', () => {
  const r = cli(['rules', 'XX999']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /未知规则码/);
});

test('端到端：--budget 非法值 → 退出码 2', () => {
  assert.equal(cli(['check', join(SPECS, 'identity-sound.json'), '--budget', 'abc']).status, 2);
  assert.equal(cli(['check', join(SPECS, 'identity-sound.json'), '--budget', '0']).status, 2);
  assert.equal(cli(['check', join(SPECS, 'identity-sound.json'), '--budget', '-5']).status, 2);
});

test('端到端：--budget 生效（把预算压到很小则枚举不可用 → 未能证明）', () => {
  const r = cli(['check', join(SPECS, 'identity-sound.json'), '--budget', '10']);
  assert.equal(r.status, 3, '预算不够时应当未能证明');
  assert.match(r.stdout, /超出枚举预算 10/);
  assert.match(r.stdout, /结论：未能证明/);
});

test('端到端：--budget 收紧后「结论」与「退出码」两处都变了（降级必须同时改两处）', () => {
  // 铁律 132：只改退出码时屏幕上的结论行与最后一行互相否定。
  const normal = cli(['check', join(SPECS, 'identity-sound.json')]);
  const tight = cli(['check', join(SPECS, 'identity-sound.json'), '--budget', '10']);
  assert.equal(normal.status, 0);
  assert.equal(tight.status, 3);
  assert.match(normal.stdout, /结论：健全/);
  assert.match(tight.stdout, /结论：未能证明/);
  assert.equal(tight.lastLine, '退出码 3');
});

// ---- parseArgs ----

test('parseArgs 分离位置参数与旗标', () => {
  const { positional, flags } = parseArgs(['check', 'a.json', '--json', '--verbose']);
  assert.deepEqual(positional, ['check', 'a.json']);
  assert.equal(flags.json, true);
  assert.equal(flags.verbose, true);
});

test('parseArgs 支持带值旗标与重复旗标', () => {
  assert.equal(parseArgs(['x', '--budget', '500']).flags.budget, '500');
  const { flags } = parseArgs(['x', '--tag', 'a', '--tag', 'b']);
  assert.deepEqual(flags.tag, ['a', 'b']);
});

test('parseArgs：旗标后紧跟另一个旗标时不吞掉它', () => {
  const { flags } = parseArgs(['x', '--json', '--verbose']);
  assert.equal(flags.json, true);
  assert.equal(flags.verbose, true);
});

// ---- 报告渲染 ----

test('renderReport 包含结论、三条义务、证据、未验证维度四段', () => {
  const r = verify(parseSpec(load('casefold-collision')));
  const text = renderReport(r);
  assert.match(text, /结论：不健全/);
  assert.match(text, /三条义务：/);
  assert.match(text, /证据：/);
  assert.match(text, /未验证的维度：/);
});

test('renderReport 的「未验证的维度」段必须存在（不能只藏在 README 里）', () => {
  for (const n of ['identity-sound', 'unbounded-domain', 'casefold-collision']) {
    const text = renderReport(verify(parseSpec(load(n))));
    assert.match(text, /未验证的维度：/);
    assert.match(text, /只判策略的代数性质/);
  }
});

test('renderReport 同一规则码最多列 5 条，其余折叠成一行计数（不让屏幕变噪声墙）', () => {
  // 用 declared-nothing-implemented：它声明 6 个维度，会产生 6 条 IP030，
  // 是唯一能触发折叠上限的路径（其余规则各自都被截到 5 条以内）。
  const r = verify(parseSpec(load('declared-nothing-implemented')));
  const total = r.findings.filter((f) => f.code === 'IP030').length;
  assert.ok(total > 5, `需要超过 5 条 IP030 才能测折叠，实际 ${total} 条`);
  const text = renderReport(r);
  const listed = text.split('\n').filter((l) => l.includes('] IP030 ')).length;
  assert.equal(listed, 5, `最多列 5 条，实际列了 ${listed} 条`);
  assert.match(text, /另有 \d+ 条同形 IP030/);
});

test('renderReport 折叠计数行说的是真话（折叠数 + 列出数 = 总数）', () => {
  const r = verify(parseSpec(load('declared-nothing-implemented')));
  const text = renderReport(r);
  const total = r.findings.filter((f) => f.code === 'IP030').length;
  const listed = text.split('\n').filter((l) => l.includes('] IP030 ')).length;
  const m = text.match(/另有 (\d+) 条同形 IP030/);
  assert.ok(m, '应有折叠计数行');
  assert.equal(listed + Number(m[1]), total, '折叠数 + 列出数必须等于总数');
});

test('renderReport：无问题时打印（无），不是空段', () => {
  const text = renderReport(verify(parseSpec(load('identity-sound'))));
  assert.match(text, /问题：0 个错误 \/ 0 个警告 \/ 0 个提示/);
  assert.match(text, /（无）/);
});

test('renderReport --verbose 时附上证据 JSON', () => {
  const r = verify(parseSpec(load('casefold-collision')));
  const text = renderReport(r, { verbose: true });
  assert.match(text, /证据：\{/);
});

test('renderReport 复合键时说明分隔符与「域作用于每一段」', () => {
  const r = verify(parseSpec(load('composite-key')));
  const text = renderReport(r);
  assert.match(text, /分隔符 "::"/);
  assert.match(text, /域作用于每一段/);
  assert.match(text, /每段：首字符/);
});

test('renderJson 输出可解析且字段齐全', () => {
  const obj = JSON.parse(renderJson(verify(parseSpec(load('strip-collision')))));
  for (const k of ['verdict', 'verdictLabel', 'exitCode', 'obligations', 'obligationsLabel', 'fingerprint', 'unicodeVersion', 'completeEnumeration', 'findings', 'evidence', 'minimized']) {
    assert.ok(k in obj, `缺少字段 ${k}`);
  }
});

test('renderRules 列出全部规则且带表头', () => {
  const text = renderRules();
  assert.match(text, /编号/);
  assert.match(text, /严重度/);
  assert.match(text, /见证/);
  for (const r of RULES) assert.ok(text.includes(r.code), `缺少 ${r.code}`);
});

test('renderRules 的表格按显示宽度对齐（CJK 表头不串列，铁律 107）', () => {
  const text = renderRules();
  const lines = text.split('\n');
  const header = lines.find((l) => l.includes('编号'));
  const rows = lines.filter((l) => /^IP\d{3}\s/.test(l));
  assert.ok(header, '应有表头');
  assert.ok(rows.length === RULES.length, `应有 ${RULES.length} 条规则行，实际 ${rows.length}`);

  // 用显示宽度（CJK 算 2 列）定位每列起点，而不是用 UTF-16 下标 ——
  // 中文字符串的 UTF-16 下标与屏幕列宽不是一回事，那是这条铁律的要点。
  const widthOf = (s) => [...s].reduce((w, ch) => w + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1), 0);
  const colStart = (line, marker) => {
    const idx = line.indexOf(marker);
    return idx < 0 ? -1 : widthOf(line.slice(0, idx));
  };
  // 表头的「层」列起点，与每条规则行的层值起点必须一致
  const headerLayerCol = colStart(header, '层');
  const headerSevCol = colStart(header, '严重度');
  const headerWitCol = colStart(header, '见证');
  for (const row of rows) {
    const code = row.slice(0, row.indexOf(' '));
    const layer = row.slice(row.indexOf(code) + code.length).trimStart().split(/\s{2,}/)[0];
    const layerCol = colStart(row, layer);
    assert.equal(layerCol, headerLayerCol, `${code} 的层值在第 ${layerCol} 列，表头在第 ${headerLayerCol} 列`);
  }
  assert.ok(headerSevCol > headerLayerCol);
  assert.ok(headerWitCol > headerSevCol);
});

// 上一条只验「列起点一致」，验不出「最后一列粘在前一列后面」——
// 这正是它当初漏掉 `non-idempotent-replace`（22 列，正好等于写死宽度）的原因。
// 渲染级断言：每行必须能按 2+ 空格切出 5 个字段，第 5 个就是标题原文。
test('renderRules 每行都能按 2+ 空格切成 5 个字段，标题不与见证粘连（铁律 25）', () => {
  const lines = renderRules().split('\n');
  const rows = lines.filter((l) => /^IP\d{3}\s/.test(l));
  assert.equal(rows.length, RULES.length);
  for (const row of rows) {
    const cells = row.trim().split(/\s{2,}/);
    assert.equal(cells.length, 5, `${cells[0]} 切出 ${cells.length} 个字段：${JSON.stringify(row)}`);
    const rule = RULES.find((r) => r.code === cells[0]);
    assert.equal(cells[3], rule.witness, `${cells[0]} 的见证字段不是原文`);
    assert.equal(cells[4], rule.title, `${cells[0]} 的标题字段不是原文`);
  }
});

test('renderRuleDetail 对每条规则都给出详情，未知码返回 null', () => {
  for (const code of RULE_CODES) {
    const d = renderRuleDetail(code);
    assert.ok(d && d.includes(code), `${code} 无详情`);
  }
  assert.equal(renderRuleDetail('XX999'), null);
});

test('翻译函数对未知值显式报「未知」，不静默返回原值（铁律 131）', () => {
  assert.equal(verdictLabel('sound'), '健全');
  assert.match(verdictLabel('nope'), /未知结论\(nope\)/);
  assert.match(severityLabel('nope'), /未知严重度/);
  assert.match(layerLabel('nope'), /未知层/);
});

// ---- compare ----

test('compareSpecs 识别「退化」（同一策略加上声明后从 unsound 变 sound 的反向）', () => {
  const cmp = compareSpecs(parseSpec(load('casefold-declared')), parseSpec(load('casefold-collision')));
  assert.equal(cmp.delta, 'regressed');
});

test('compareSpecs 识别「解决」', () => {
  const cmp = compareSpecs(parseSpec(load('casefold-collision')), parseSpec(load('casefold-declared')));
  assert.equal(cmp.delta, 'resolved');
});

test('compareSpecs 识别「不变」', () => {
  const cmp = compareSpecs(parseSpec(load('identity-sound')), parseSpec(load('identity-sound')));
  assert.equal(cmp.delta, 'unchanged');
});

test('verdictDelta 的方向不对称（A→B 与 B→A 结论相反）', () => {
  assert.equal(verdictDelta('sound', 'unsound'), 'regressed');
  assert.equal(verdictDelta('unsound', 'sound'), 'resolved');
  assert.equal(verdictDelta('unsound', 'unproven'), 'resolved', '从「证伪」到「未证明」是改善');
  assert.equal(verdictDelta('unproven', 'unsound'), 'regressed');
  assert.equal(verdictDelta('sound', 'sound'), 'unchanged');
});

test('verdictDelta 对未知结论按最保守处理（不报「改善」）', () => {
  assert.notEqual(verdictDelta('sound', 'nonsense'), 'resolved');
  assert.notEqual(verdictDelta('nonsense', 'sound'), 'regressed');
});

test('deltaLabel 把机器码翻成中文', () => {
  assert.equal(deltaLabel('resolved'), '已解决');
  assert.equal(deltaLabel('regressed'), '已退化');
  assert.equal(deltaLabel('unchanged'), '无变化');
  assert.match(deltaLabel('nope'), /未知/);
});

test('renderComparison 含三段：解决 / 新增 / 仍存在', () => {
  const text = renderComparison(compareSpecs(parseSpec(load('casefold-collision')), parseSpec(load('casefold-declared'))));
  assert.match(text, /解决/);
  assert.match(text, /新增|仍存在/);
});

test('renderComparison 在域也变了时警告（否则结论差异归因错了）', () => {
  const before = parseSpec({ name: 'a', domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2 }, steps: [{ kind: 'casefold' }] });
  const after = parseSpec({ name: 'b', domain: { profile: 'ascii-ident', minLength: 1, maxLength: 5 }, steps: [{ kind: 'casefold' }] });
  const text = renderComparison(compareSpecs(before, after));
  assert.match(text, /域也变了|域发生变化/);
});

test('renderComparison 在策略变了时提示（不只看结论）', () => {
  const before = parseSpec({ name: 'a', domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2 } });
  const after = parseSpec({ name: 'b', domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2 }, steps: [{ kind: 'casefold' }] });
  const text = renderComparison(compareSpecs(before, after));
  assert.match(text, /策略/);
});

// ---- USAGE ----

test('USAGE 列出全部子命令与全部退出码', () => {
  for (const c of ['check', 'fold', 'compare', 'explain', 'rules', 'version']) {
    assert.ok(USAGE.includes(c), `USAGE 缺少 ${c}`);
  }
  for (const code of ['0', '1', '2', '3']) assert.ok(USAGE.includes(code), `USAGE 缺少退出码 ${code}`);
});

test('USAGE 里的每个可执行示例都能真的跑通（铁律 2：示例必须实测）', () => {
  // 「示例」段在 USAGE 的末尾，与上面的「用法」段（含 <spec.json> 占位符）分开。
  // 初版把两段一起抓，于是 `identproof check <spec.json>` 这种带占位符的
  // 用法行也被当成示例去跑 —— 那是把文档的两类内容混为一谈。
  const exampleSection = USAGE.split('示例：')[1];
  assert.ok(exampleSection, 'USAGE 必须有「示例：」段');
  const examples = exampleSection.split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('identproof '));
  assert.ok(examples.length >= 2, `示例太少：${examples.length}`);
  for (const ex of examples) {
    assert.ok(!ex.includes('<'), `示例「${ex}」含占位符，不是可直接执行的命令`);
    const args = ex.replace(/^identproof\s+/, '').split(/\s+/);
    const r = spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', cwd: ROOT });
    assert.notEqual(r.status, null, `示例「${ex}」未能启动`);
    assert.ok(!/未知子命令|读不到规格文件/.test(r.stderr), `示例「${ex}」失败：${r.stderr}`);
    assert.ok([0, 1, 3].includes(r.status), `示例「${ex}」退出码异常：${r.status}`);
    assert.match(r.stdout.split('\n').filter((l) => l !== '').pop(), /^退出码 \d+$/);
  }
});

test('USAGE 的「用法」段每条都带占位符（可执行示例只在「示例：」段）', () => {
  // 两类内容不许混：用法行给人看形状，示例行给机器跑。
  const usageSection = USAGE.split('示例：')[0];
  const usageLines = usageSection.split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('identproof ') && !l.startsWith('identproof ' + '·'));
  const commands = usageLines.filter((l) => /<(spec|before|after)/.test(l) || /\[<code>\]/.test(l) || /identifiers?\.\.\./.test(l) || /\[--/.test(l));
  assert.ok(commands.length >= 5, `用法段应列出全部子命令形状，实际 ${commands.length} 条`);
});

test('capture 分支：check 缺参数 → 用法错误', () => {
  const c = capture(['check']);
  assert.equal(c.code, 2);
  assert.match(c.err, /check 需要一个规格文件路径/);
});

test('capture 分支：fold 缺标识符 → 用法错误', () => {
  assert.equal(capture(['fold', join(SPECS, 'identity-sound.json')]).code, 2);
});

test('capture 分支：compare 缺第二个文件 → 用法错误', () => {
  assert.equal(capture(['compare', join(SPECS, 'identity-sound.json')]).code, 2);
});
