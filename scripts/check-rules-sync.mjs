#!/usr/bin/env node
// 文档 ↔ 实现对账。
//
// 设计纪律（家族铁律）：
//   1. 只有**一个**问题列表：全部打印、全部影响退出码。分成「硬失败 / 软问题」
//      两个数组会造出「查得出但看不见」的错误。
//   2. 「数出来」的事实要问权威来源：用例数问测试运行器的 `# tests N`，
//      导出数问模块本身，规则触发问 verify 的实跑结果。正则只当兜底。
//   3. 三向核对（铁律 127）：文档声明 = 静态计数 = 实跑取值。单向核对拦不住口径分叉。
//   4. 检查脚本绝不能改变被检查对象（铁律 126/134）：跑前跑后算一遍项目树 sha256。
//
// 本项目的核心检查是第 1 项：每条规则的 `witness` 必须**真的能触发它**。
// 「永不触发的规则比没有规则更糟」（铁律 24），而靠人读代码是看不出来的。
//
// 退出码：0 全部一致 / 1 有不一致 / 2 脚本自身用法或环境问题。

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const checks = [];

function fail(name, detail) {
  problems.push({ name, detail });
  checks.push({ name, ok: false });
}
function pass(name, detail) {
  checks.push({ name, ok: true, detail });
}
function read(rel) {
  return readFileSync(resolve(ROOT, rel), 'utf8');
}

// ── 0. 项目树指纹（证明本脚本没改动被检查对象）────────────────────────────────
function treeDigest() {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      if (name === '.git' || name === 'node_modules' || name === '.DS_Store') continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else files.push(full);
    }
  };
  walk(ROOT);
  const h = createHash('sha256');
  for (const f of files.sort()) h.update(f.slice(ROOT.length)).update(readFileSync(f));
  return { digest: h.digest('hex'), count: files.length };
}

const digestBefore = treeDigest();

// ── 1. 每条规则的 witness 必须真的触发它（本项目最重要的一项）──────────────────
async function checkWitnesses() {
  const { RULES } = await import(resolve(ROOT, 'src/rules.mjs'));
  const { parseSpec } = await import(resolve(ROOT, 'src/spec.mjs'));
  const { verify } = await import(resolve(ROOT, 'src/verify.mjs'));
  const mutateSrc = read('scripts/mutate.mjs');

  const dead = [];
  const onlyMutation = [];
  for (const rule of RULES) {
    if (rule.witness.startsWith('mutation:')) {
      // 「只靠变异」必须真的在变异表里有一条同名条目，否则这个逃生口是空的
      const id = rule.witness.slice('mutation:'.length);
      if (!new RegExp(`id: '${id}'`).test(mutateSrc)) {
        dead.push(`${rule.code}（声明 witness=mutation:${id}，但 mutate.mjs 里没有这个 id）`);
      } else {
        onlyMutation.push(rule.code);
      }
      continue;
    }
    const file = resolve(ROOT, 'examples', 'specs', `${rule.witness}.json`);
    let spec;
    try {
      spec = parseSpec(JSON.parse(readFileSync(file, 'utf8')));
    } catch (err) {
      dead.push(`${rule.code}（夹具 ${rule.witness} 读不到或解析失败：${err.message}）`);
      continue;
    }
    const r = verify(spec);
    if (!r.findings.some((f) => f.code === rule.code)) {
      dead.push(`${rule.code}（实跑夹具 ${rule.witness} 没有产生这个规则码）`);
    }
  }
  if (dead.length > 0) fail('规则见证', `永不触发：${dead.join('、')}`);
  else {
    const real = RULES.length - onlyMutation.length;
    pass('规则见证', `${real} 条由夹具实跑触发${onlyMutation.length ? `，${onlyMutation.join('/')} 只靠变异` : ''}`);
  }
}

// ── 2. 反向：夹具产出的每个规则码都必须已注册（不许有野码）────────────────────
async function checkOrphanCodes() {
  const { RULES } = await import(resolve(ROOT, 'src/rules.mjs'));
  const { parseSpec } = await import(resolve(ROOT, 'src/spec.mjs'));
  const { verify } = await import(resolve(ROOT, 'src/verify.mjs'));
  const registered = new Set(RULES.map((r) => r.code));
  const dir = resolve(ROOT, 'examples', 'specs');
  const orphans = new Set();
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const r = verify(parseSpec(JSON.parse(readFileSync(join(dir, f), 'utf8'))));
    for (const finding of r.findings) if (!registered.has(finding.code)) orphans.add(finding.code);
  }
  if (orphans.size > 0) fail('规则码注册', `夹具产出了未注册的码：${[...orphans].join('、')}`);
  else pass('规则码注册', '夹具产出的码全部在规则表里');
}

// ── 3. 规则表结构：唯一性 / 枚举值 / 因果顺序 ────────────────────────────────
async function checkRuleShape() {
  const { RULES, SEVERITY, LAYERS } = await import(resolve(ROOT, 'src/rules.mjs'));
  const severities = new Set(Object.values(SEVERITY));
  const layers = new Set(Object.values(LAYERS));

  const seen = new Set();
  const dup = RULES.filter((r) => (seen.has(r.code) ? true : (seen.add(r.code), false)));
  if (dup.length > 0) {
    fail('规则唯一性', `重复的码：${dup.map((r) => r.code).join('、')}`);
    return;
  }
  const bad = RULES.filter((r) => !r.title || !r.detail || !r.witness || !severities.has(r.severity) || !layers.has(r.layer));
  if (bad.length > 0) {
    fail('规则字段', `缺字段或枚举值非法：${bad.map((r) => r.code).join('、')}`);
    return;
  }
  // 因果顺序（铁律 20）：码升序，且层顺序必须是 域 → 幂等 → 单射 → 意图 → 证据 单调不减
  const order = ['domain', 'idempotence', 'injectivity', 'intent', 'evidence'];
  const codes = RULES.map((r) => r.code);
  const sorted = [...codes].sort();
  if (codes.join() !== sorted.join()) {
    fail('因果顺序', `规则码不是升序：${codes.join(' ')}`);
    return;
  }
  for (let i = 1; i < RULES.length; i += 1) {
    if (order.indexOf(RULES[i].layer) < order.indexOf(RULES[i - 1].layer)) {
      fail('因果顺序', `${RULES[i - 1].code}(${RULES[i - 1].layer}) 排在 ${RULES[i].code}(${RULES[i].layer}) 之前，层顺序倒退`);
      return;
    }
  }
  pass('规则结构', `${RULES.length} 条规则，码升序且层顺序单调`);
}

// ── 4. README 规则表两向一致 ────────────────────────────────────────────────
async function checkReadmeRules() {
  const { RULES } = await import(resolve(ROOT, 'src/rules.mjs'));
  const readme = read('README.md');
  const inReadme = new Set();
  for (const line of readme.split('\n')) {
    const m = /^\|\s*`(IP\d{3})`\s*\|/.exec(line.trim());
    if (m) inReadme.add(m[1]);
  }
  const codeIds = new Set(RULES.map((r) => r.code));
  const missing = [...codeIds].filter((c) => !inReadme.has(c)).sort();
  const extra = [...inReadme].filter((c) => !codeIds.has(c)).sort();
  if (missing.length > 0) fail('README 规则表', `代码有而文档没有：${missing.join('、')}`);
  else if (extra.length > 0) fail('README 规则表', `文档有而代码没有：${extra.join('、')}`);
  else pass('README 规则表', `${codeIds.size} 条两向一致`);
}

// ── 5. README 子命令表 ↔ cli.mjs 的 KNOWN_COMMANDS ──────────────────────────
// 权威来源是 `KNOWN_COMMANDS`（它才是校验用的那张表）；switch 里的 case 只是实现。
function checkCommands() {
  const src = read('src/cli.mjs');
  const block = /KNOWN_COMMANDS\s*=\s*\[([\s\S]*?)\]/.exec(src);
  if (!block) {
    fail('子命令', 'src/cli.mjs 里找不到 KNOWN_COMMANDS 表');
    return;
  }
  const dispatched = new Set([...block[1].matchAll(/'([a-z][a-z-]*)'/g)].map((m) => m[1]));
  // 每个命令都必须真的有落点：要么 switch 的 case，要么提前返回的 if。
  // 表里写了但两处都没有 = 屏幕上的谎言（用户看到命令名，跑起来是「未知子命令」）。
  const missingImpl = [...dispatched].filter(
    (c) => c !== 'help' && !src.includes(`case '${c}':`) && !src.includes(`command === '${c}'`),
  );

  const section = sliceSection(read('README.md'), '子命令');
  const documented = new Set();
  for (const line of section.split('\n')) {
    const cells = line.split('|').map((c) => c.trim());
    if (cells.length < 3) continue;
    const first = cells[1].replace(/`/g, '');
    if (/^[a-z][a-z-]*$/.test(first)) documented.add(first);
  }
  const missing = [...dispatched].filter((c) => !documented.has(c)).sort();
  const extra = [...documented].filter((c) => !dispatched.has(c)).sort();
  if (missingImpl.length > 0) fail('子命令', `表里有但 switch 没实现：${missingImpl.join('、')}`);
  else if (missing.length > 0) fail('子命令', `代码有而 README 没有：${missing.join('、')}`);
  else if (extra.length > 0) fail('子命令', `README 有而代码没有：${extra.join('、')}`);
  else pass('子命令', `${dispatched.size} 个两向一致，且都有 switch 落点`);
}

// ── 6. 用例数：文档 = 实跑；静态站点只作上界守卫 ─────────────────────────────
//
// 这里**不能**要求「静态 test( 数 == 实跑数」：本项目有两处 test() 写在循环里
// （18 个夹具 + 13 条 CLI 用例），静态站点 280 个，实跑 311 条。
// 把 280 当成"应该等于 311"的口径，是检查口径错，不是代码错（铁律 34）。
// 真正会出事的方向是：文档数字漂移，或某个 test() 站点根本没跑起来 ——
// 所以守卫写成「静态站点 ≤ 实跑条数」，并强制 README == 实跑。
function staticTestSites() {
  const dir = resolve(ROOT, 'test');
  let sites = 0;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.test.mjs'))) {
    const src = readFileSync(join(dir, f), 'utf8');
    sites += [...src.matchAll(/^\s*test\(/gm)].length;
  }
  return sites;
}

function checkTestCount() {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT; // 变量存在就不打 `# tests N`
  const run = spawnSync(process.execPath, ['--test', 'test/*.test.mjs'], { cwd: ROOT, encoding: 'utf8', env });
  const out = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  const num = (label) => {
    const m = new RegExp(`^# ${label} (\\d+)$`, 'm').exec(out);
    return m ? Number(m[1]) : null;
  };
  const actual = num('tests');
  if (actual === null) {
    fail('用例数', '跑不出 `# tests N`（测试运行器可能崩了）');
    return;
  }
  if (run.status !== 0) {
    fail('用例数', `测试未全绿（退出码 ${run.status}），先修测试再对账`);
    return;
  }
  const passed = num('pass');
  const skipped = num('skipped');
  const todo = num('todo');
  if (passed !== actual || skipped !== 0 || todo !== 0) {
    fail('用例数', `实跑 ${actual} 条但 pass=${passed} skipped=${skipped} todo=${todo}（有没跑到的用例）`);
    return;
  }

  const readme = stripHistory(read('README.md'));
  const declared = [...readme.matchAll(/用例[^\n]{0,12}?\*\*(\d+)\*\*/g)].map((x) => Number(x[1]));
  if (declared.length === 0) {
    fail('用例数', 'README 里找不到加粗声明的用例数（用例：**N**）');
    return;
  }
  const wrongDoc = declared.filter((n) => n !== actual);
  if (wrongDoc.length > 0) {
    fail('用例数', `README 写 ${wrongDoc.join('/')}，实跑 ${actual}`);
    return;
  }
  const sites = staticTestSites();
  if (sites > actual) {
    fail('用例数', `静态 test( 站点 ${sites} 个，实跑只有 ${actual} 条 —— 有站点没跑起来`);
    return;
  }
  pass('用例数', `${actual}（README = 实跑；静态站点 ${sites} 个，其余由循环生成）`);
}

// ── 7. 导出数（问模块，不问正则）────────────────────────────────────────────
async function checkExports() {
  const mod = await import(resolve(ROOT, 'src/index.mjs'));
  const actual = Object.keys(mod).length;
  const undef = Object.entries(mod).filter(([, v]) => v === undefined).map(([k]) => k);
  if (undef.length > 0) {
    fail('导出', `导出了 undefined：${undef.join('、')}`);
    return;
  }
  const readme = stripHistory(read('README.md'));
  const declared = [...readme.matchAll(/导出[^\n]{0,12}?\*\*(\d+)\*\*/g)].map((x) => Number(x[1]));
  if (declared.length === 0) {
    fail('导出', 'README 里找不到加粗声明的导出数（导出 **N** 个）');
    return;
  }
  const wrong = declared.filter((n) => n !== actual);
  if (wrong.length > 0) fail('导出', `README 写 ${wrong.join('/')}，实测 ${actual}`);
  else pass('导出', `${actual} 个，无 undefined`);
}

// ── 8. 退出码：常量 ↔ 映射函数 ↔ 真正的赋值点 ────────────────────────────────
// 只看 `process.exitCode = 3` 这种字面量是查不出问题的：本项目写的是
// `process.exitCode = exitCodeForVerdict(verdict)`。所以三层都要核：
//   ① 常量表里有 0/1/2/3 且互不相同；
//   ② 映射函数对四个结论**实跑**后返回的正是常量表里的值（往返）；
//   ③ cli 与 bin 里真的存在赋值点（否则再对的映射也到不了进程）。
async function checkExitCodes() {
  const { EXIT_CODES, exitCodeForVerdict } = await import(resolve(ROOT, 'src/errors.mjs'));
  const values = Object.values(EXIT_CODES);
  const expected = [0, 1, 2, 3];
  if (values.length !== 4 || [...values].sort().join() !== expected.join()) {
    fail('退出码', `EXIT_CODES 应是 0/1/2/3 四个互不相同的码，实际 ${JSON.stringify(EXIT_CODES)}`);
    return;
  }
  const roundTrip = Object.keys(EXIT_CODES).filter((v) => exitCodeForVerdict(v) !== EXIT_CODES[v]);
  if (roundTrip.length > 0) {
    fail('退出码', `映射函数与常量表不一致：${roundTrip.map((v) => `${v}→${exitCodeForVerdict(v)}≠${EXIT_CODES[v]}`).join('、')}`);
    return;
  }
  if (exitCodeForVerdict('nope') !== EXIT_CODES.usage) {
    fail('退出码', '未知结论没有按 usage 处理（宁可报用法错，也不给绿灯）');
    return;
  }
  // 赋值点只需要一个，但必须是「run() 的返回值 → process.exitCode」这条链：
  // cli 只返回码，bin 才写进进程。要求两处都写反而会漏掉真正该核的东西。
  const binSrc = read('bin/identproof.mjs');
  if (!/process\.exitCode\s*=\s*\w+/.test(binSrc)) {
    fail('退出码', 'bin 入口没有把 run() 的返回值写进 process.exitCode');
    return;
  }
  if (!/return\s+(EXIT_CODES\.\w+|exitCodeForVerdict\()/.test(read('src/cli.mjs'))) {
    fail('退出码', 'cli.mjs 没有返回退出码（全是字面量或什么都没返回）');
    return;
  }
  pass('退出码', `0/1/2/3 全部有落点（常量 → 映射 → cli 返回 → bin 写入进程）`);
}

// ── 9. 零运行时依赖 ─────────────────────────────────────────────────────────
function checkZeroDep() {
  const pkg = JSON.parse(read('package.json'));
  const deps = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.peerDependencies ?? {})];
  if (deps.length > 0) {
    fail('零依赖', `出现了运行时依赖：${deps.join('、')}`);
    return;
  }
  const offenders = [];
  for (const rel of listFiles('src').concat(listFiles('bin'))) {
    const src = read(rel);
    for (const m of src.matchAll(/^\s*import\s[^'"]*from\s+['"]([^'"]+)['"]/gm)) {
      const spec = m[1];
      if (spec.startsWith('node:') || spec.startsWith('.')) continue;
      offenders.push(`${rel} → ${spec}`);
    }
  }
  if (offenders.length > 0) fail('零依赖', `源码 import 了外部模块：${offenders.join('；')}`);
  else pass('零依赖', 'package.json 无 dependencies，src/bin 只 import node: 与相对路径');
}

// ── 11. ARCHITECTURE 依赖分层表 ↔ 真实 import 语句 ──────────────────────────
// 表一旦与代码脱节就红。分层表只是散文（铁律 118）—— 这里把它变成断言。
// 表格式：| L0 | `a.mjs` `b.mjs` | 职责 |（OUT 层视为最高，允许依赖全部）。
function parseLayerTable() {
  const text = read('ARCHITECTURE.md');
  const map = new Map();
  const order = [];
  for (const line of text.split('\n')) {
    // 只认形如 | L0 | `x.mjs` `y.mjs` | ... | 的表行
    const m = /^\|\s*(L[0-9]+|OUT)\s*\|([^|]+)\|/.exec(line);
    if (!m) continue;
    const layer = m[1];
    if (!order.includes(layer)) order.push(layer);
    for (const f of m[2].matchAll(/`([a-z0-9-]+\.mjs)`/g)) map.set(f[1], layer);
  }
  return { map, order };
}

function checkLayerTable() {
  const { map, order } = parseLayerTable();
  const rank = new Map(order.map((l, i) => [l, i]));
  if (map.size === 0) {
    fail('依赖分层', 'ARCHITECTURE.md 里找不到可解析的分层表（| L0 | `x.mjs` | … |）');
    return;
  }
  // 每个 src/*.mjs 都必须在表里
  const files = listFiles('src').map((p) => p.replace('src/', ''));
  const untabled = files.filter((f) => f !== 'index.mjs' && !map.has(f));
  if (untabled.length > 0) {
    fail('依赖分层', `src 里有模块没进分层表：${untabled.join('、')}`);
    return;
  }
  // 逐条 import 断言 layer(被依赖) <= layer(依赖方)
  const violations = [];
  for (const f of files) {
    const fromLayer = map.get(f) ?? 'OUT';
    const src = read(`src/${f}`);
    for (const im of src.matchAll(/from\s+'\.\/([a-z0-9-]+\.mjs)'/g)) {
      const dep = im[1];
      const depLayer = map.get(dep) ?? 'OUT';
      if (rank.get(depLayer) > rank.get(fromLayer)) {
        violations.push(`${f}(${fromLayer}) → ${dep}(${depLayer})`);
      }
    }
  }
  if (violations.length > 0) fail('依赖分层', `依赖方向违反分层：${violations.join('；')}`);
  else pass('依赖分层', `${map.size} 个模块，${order.join(' < ')}，全部 import 向下`);
}

// ── 工具函数 ────────────────────────────────────────────────────────────────
function listFiles(dir) {
  return readdirSync(resolve(ROOT, dir))
    .filter((f) => f.endsWith('.mjs'))
    .sort()
    .map((f) => `${dir}/${f}`);
}

/** 剥离「历史 / 对比 / 变更」小节：否则对账会把历史值当成当前声明。 */
function stripHistory(text) {
  const kept = [];
  let skipping = false;
  for (const line of text.split('\n')) {
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) skipping = /对比|历史|变更记录|优化前/.test(h[2]);
    if (!skipping) kept.push(line);
  }
  return kept.join('\n');
}

function sliceSection(text, keyword) {
  const lines = text.split('\n');
  let start = -1;
  let level = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const h = /^(#{1,6})\s+(.*)$/.exec(lines[i]);
    if (h && h[2].includes(keyword)) {
      start = i;
      level = h[1].length;
      break;
    }
  }
  if (start < 0) return '';
  const out = [lines[start]];
  for (let i = start + 1; i < lines.length; i += 1) {
    const h = /^(#{1,6})\s+/.exec(lines[i]);
    if (h && h[1].length <= level) break;
    out.push(lines[i]);
  }
  return out.join('\n');
}

// ── 主流程 ──────────────────────────────────────────────────────────────────
await checkWitnesses();
await checkOrphanCodes();
await checkRuleShape();
await checkReadmeRules();
checkCommands();
checkTestCount();
await checkExports();
await checkExitCodes();
checkZeroDep();
checkLayerTable();

// 树指纹：跑前跑后必须一致（检查脚本不许改动被检查对象）
const digestAfter = treeDigest();
if (digestBefore.digest !== digestAfter.digest || digestBefore.count !== digestAfter.count) {
  fail('自检：项目树未被改动', `跑前 ${digestBefore.digest.slice(0, 8)}(${digestBefore.count} 文件) → 跑后 ${digestAfter.digest.slice(0, 8)}(${digestAfter.count} 文件)`);
} else {
  pass('自检：项目树未被改动', `${digestAfter.count} 个文件 sha256 一致（${digestAfter.digest.slice(0, 8)}）`);
}

for (const c of checks) {
  process.stdout.write(`${c.ok ? '  ok  ' : ' FAIL '} ${c.name}${c.detail ? `  — ${c.detail}` : ''}\n`);
}
if (problems.length === 0) {
  process.stdout.write(`\n${checks.length}/${checks.length} 项一致\n`);
  process.exitCode = 0;
} else {
  process.stdout.write(`\n${problems.length} 项不一致：\n`);
  for (const p of problems) process.stdout.write(`  - ${p.name}：${p.detail}\n`);
  process.exitCode = 1;
}
process.stdout.write(`退出码 ${process.exitCode}\n`);
