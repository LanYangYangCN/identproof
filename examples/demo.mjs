// identproof · 演示：四个场景，全部实跑，输出即 README 里的那段。
//
// 演示不做"打印假数据"：每一行都是 verify() 这次运行算出来的。
// 想看机器可读版本：node bin/identproof.mjs check <spec> --json

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseSpec } from '../src/spec.mjs';
import { verify } from '../src/verify.mjs';
import { renderReport } from '../src/report.mjs';
import { foldKey } from '../src/fold.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const load = (name) => parseSpec(JSON.parse(readFileSync(join(HERE, 'specs', `${name}.json`), 'utf8')));

const line = (s = '') => process.stdout.write(`${s}\n`);
const hr = () => line('─'.repeat(64));

// ── 场景 1：策略折叠了大小写，intent 也声明了 —— 合并是设计目标 ──────────────
line('场景 1 · 声明了「大小写不敏感」并且真的折叠了');
hr();
{
  const spec = load('casefold-declared');
  const r = verify(spec);
  line(`  结论：${r.verdict}（退出码 ${r.verdict === 'sound' ? 0 : 1}）`);
  line(`  证据：M1 枚举 ${r.evidence.enumeration.m1Count} 个候选，完整=${r.evidence.completeEnumeration}`);
  line(`  归因：声明维度解释 ${r.evidence.attribution.declaredPairs} 对，未解释 ${r.evidence.attribution.undeclaredPairs} 对`);
  line(`  键："Alice" → ${JSON.stringify(foldKey(spec, 'Alice'))}，"ALICE" → ${JSON.stringify(foldKey(spec, 'ALICE'))}`);
  line('  → 两把键相同，而 caseInsensitive 是**声明过的**：这是合并目标，不是缺陷。');
}

// ── 场景 2：同一个策略，intent 是空的 —— 用户以为不同，系统当同一个 ──────────
line();
line('场景 2 · 同一个策略，但 intent 里什么都没声明');
hr();
{
  const r = verify(load('casefold-collision'));
  for (const l of renderReport(r).split('\n')) line(`  ${l}`);
}

// ── 场景 3：复合键（tenant::user），分隔符本身在域内 ────────────────────────
line();
line('场景 3 · 复合键：分隔符 "-" 在域内合法');
hr();
{
  const spec = load('separator-in-domain');
  const r = verify(spec);
  line(`  结论：${r.verdict}`);
  line(`  段级单射：${r.obligations.injectivity}（前提被破，所以不能给 sound）`);
  const ip003 = r.findings.find((f) => f.code === 'IP003');
  line(`  ${ip003.code}：${ip003.message}`);
  const sep = JSON.stringify(spec.separator);
  line(`  为什么这是硬错误：键按 foldKey(a₁ + ${sep} + a₂) = foldKey(a₁)\\u0000foldKey(a₂) 算，`);
  line('  段边界靠分隔符定义；分隔符本身能出现在段里时，「一段」就没有定义，');
  line('  归约定理的前提不成立 —— 于是任何「复合键安全」的结论都无效。');
}

// ── 场景 4：域不可穷举 —— 弃权，不是绿灯 ───────────────────────────────────
line();
line('场景 4 · 域不可穷举（profile=xid，无长度上限）');
hr();
{
  const r = verify(load('unbounded-domain'));
  line(`  结论：${r.verdict}（退出码 3）`);
  line(`  M1 完整枚举：${r.evidence.completeEnumeration ? '可用' : '不可用'} — ${r.evidence.completeReason ?? '—'}`);
  line(`  M2 结构推导：${r.evidence.enumeration.m2Pairs} 对见证（sound 但不完整）`);
  line('  → 「没找到碰撞」不是「不存在碰撞」。这里必须显式说「未能证明」。');
}

// ── 全量夹具一览（18 个，全部实跑）─────────────────────────────────────────
line();
line('全部夹具（每个夹具都是一条规则的真实见证）');
hr();
const NAMES = [
  'casefold-collision', 'casefold-declared', 'identity-sound', 'unbounded-domain',
  'strip-collision', 'empty-domain', 'folds-out-of-domain', 'unreachable-intent',
  'declared-case-insensitive', 'undeclared-case-fold', 'sound-full', 'composite-key',
  'separator-in-domain', 'sentinel-in-domain', 'composite-collision', 'near-collision',
  'non-idempotent-replace', 'declared-nothing-implemented',
];
const EXIT = { sound: 0, unsound: 1, unproven: 3 };
line('  夹具                          结论      退出码  M1   规则码');
for (const name of NAMES) {
  const r = verify(load(name));
  const codes = [...new Set(r.findings.map((f) => f.code))].join(',');
  line(`  ${name.padEnd(28)}  ${r.verdict.padEnd(8)}  ${String(EXIT[r.verdict]).padEnd(6)}  ${(r.evidence.completeEnumeration ? 'yes' : 'no').padEnd(4)}  ${codes}`);
}
line();
line('注：M1=no 的夹具里，结论只能来自 M2 见证或弃权 —— 那正是「证据不足」的形状。');
