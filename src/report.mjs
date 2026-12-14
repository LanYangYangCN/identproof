// identproof · L4 模块：报告渲染
// import：rules / text / errors
//
// 铁律 131：机器可读值（exitCode / code）与人类可读值必须分两层，
// 中间必须有翻译函数 —— 否则屏幕上会出现 `unproven` 这种机器码让用户去查源码。

import { RULES, VERDICTS, SEVERITY } from './rules.mjs';
import { exitCodeForVerdict } from './errors.mjs';

/** 结论 → 人类可读标签。 */
export const VERDICT_LABELS = Object.freeze({
  sound: '健全',
  unsound: '不健全',
  unproven: '未能证明',
  usage: '用法错误',
});

/** 结论 → 一句话解释（屏幕上必须能看懂"为什么不是绿灯"）。 */
export const VERDICT_EXPLANATIONS = Object.freeze({
  sound: '三条义务全部证明成立。',
  unsound: '至少一条义务被反例证伪 —— 反例是已发生的事实。',
  unproven: '没找到反例，但也没证明：域不可穷举或两方法不一致。',
  usage: '规格或用法有误，工具没有开始判定。',
});

export const SEVERITY_LABELS = Object.freeze({
  error: '错误',
  warn: '警告',
  info: '提示',
});

export const LAYER_LABELS = Object.freeze({
  idempotence: '幂等性',
  injectivity: '单射性',
  intent: '意图一致',
  domain: '声明域',
  evidence: '证据',
});

export function verdictLabel(v) {
  return VERDICT_LABELS[v] ?? `未知结论(${v})`;
}

export function severityLabel(s) {
  return SEVERITY_LABELS[s] ?? `未知严重度(${s})`;
}

export function layerLabel(l) {
  return LAYER_LABELS[l] ?? `未知层(${l})`;
}

/** 终端显示宽度：CJK 宽字符按 2 列计（铁律 107）。 */
export function displayWidth(text) {
  let w = 0;
  for (const ch of String(text)) {
    w += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1;
  }
  return w;
}

function pad(text, width) {
  const w = displayWidth(text);
  const s = String(text);
  return w >= width ? s : s + ' '.repeat(width - w);
}

/** 渲染主报告（人类可读）。 */
export function renderReport(result, { verbose = false } = {}) {
  const lines = [];
  lines.push('identproof · 标识符折叠策略健全性证明');
  lines.push('='.repeat(60));
  lines.push(`规格名：${result.spec.name}`);
  if (result.spec.description) lines.push(`说明：${result.spec.description}`);
  lines.push(`策略：${result.spec.policy}`);
  lines.push(`策略指纹：${result.fingerprint}`);
  lines.push(`Unicode 版本：${result.evidence.unicodeVersion}`);
  lines.push('');

  // 结论
  lines.push(`结论：${verdictLabel(result.verdict)}（退出码 ${exitCodeForVerdict(result.verdict)}）`);
  lines.push(`  ${VERDICT_EXPLANATIONS[result.verdict] ?? ''}`);
  lines.push('');

  // 三条义务
  lines.push('三条义务：');
  const ob = result.obligations;
  lines.push(`  O1 幂等性：${verdictLabel(ob.idempotence)}`);
  lines.push(`  O2 域内单射：${verdictLabel(ob.injectivity)}`);
  lines.push(`  O3 意图一致：${verdictLabel(ob.intent)}`);
  lines.push('');

  // 证据
  const e = result.evidence;
  lines.push('证据：');
  const sepNote = e.domain.separator ? `，分隔符 ${JSON.stringify(e.domain.separator)}（域作用于每一段）` : '';
  lines.push(`  声明域：profile=${e.domain.profile}，长度 ${e.domain.minLength}–${e.domain.maxLength ?? '∞'}${sepNote}`);
  lines.push(`  域规模：${e.domain.size ?? '不可穷举'}${e.domain.startCount !== null ? `（每段：首字符 ${e.domain.startCount} × 后续 ${e.domain.continueCount}）` : ''}`);
  lines.push(`  M1 完整枚举：${e.completeEnumeration ? `可用，枚举 ${e.enumeration.m1Count} 个候选` : `不可用（${e.completeReason}）`}`);
  lines.push(`  M2 结构推导：${e.enumeration.m2Pairs} 对见证`);
  lines.push(`  碰撞归因：声明维度解释 ${e.attribution.declaredPairs} 对，未解释 ${e.attribution.undeclaredPairs} 对`);
  if (e.attribution.mergeClasses.length > 0) {
    for (const mc of e.attribution.mergeClasses) {
      lines.push(`    · ${mc.dimension}：${mc.pairs} 对（涉及 ${mc.keys} 把键）`);
    }
  }
  if (e.intent.declared.length) lines.push(`  声明维度：${e.intent.declared.join('、')}`);
  if (e.intent.achieved.length) lines.push(`  未声明但已实现：${e.intent.achieved.join('、')}`);
  if (e.intent.unreachable.length) lines.push(`  声明但不可达：${e.intent.unreachable.join('、')}`);
  lines.push('');

  // 问题清单
  // 同一规则码最多列 MAX_PER_CODE 条，其余折叠成一行计数 —— 枚举域大时
  // 一个策略能产出上万条同形 finding，全打印会把屏幕变成噪声墙，
  // 读者反而看不到后面那些**不同**的问题（铁律 4：噪声会淹没信号）。
  const MAX_PER_CODE = 5;
  const counts = { error: 0, warn: 0, info: 0 };
  for (const f of result.findings) counts[f.severity] += 1;
  lines.push(`问题：${counts.error} 个错误 / ${counts.warn} 个警告 / ${counts.info} 个提示`);
  if (result.findings.length === 0) {
    lines.push('  （无）');
  } else {
    const order = { error: 0, warn: 1, info: 2 };
    const sorted = [...result.findings].sort((a, b) => order[a.severity] - order[b.severity] || (a.code < b.code ? -1 : 1));
    const shown = new Map();
    const suppressed = new Map();
    for (const f of sorted) {
      const n = (shown.get(f.code) ?? 0) + 1;
      shown.set(f.code, n);
      if (n > MAX_PER_CODE) {
        suppressed.set(f.code, (suppressed.get(f.code) ?? 0) + 1);
        continue;
      }
      lines.push(`  [${severityLabel(f.severity)}] ${f.code} ${layerLabel(f.layer)}：${f.message}`);
      if (verbose && f.evidence && Object.keys(f.evidence).length) {
        lines.push(`        证据：${JSON.stringify(f.evidence)}`);
      }
    }
    for (const [code, n] of [...suppressed.entries()].sort()) {
      lines.push(`  … 另有 ${n} 条同形 ${code} 未逐条列出（同一规则码最多列 ${MAX_PER_CODE} 条，--json 可取全量）`);
    }
  }
  lines.push('');

  // 未验证的维度必须写在屏幕上（不能只藏在 README 里）
  lines.push('未验证的维度：');
  if (!e.completeEnumeration) {
    lines.push('  · 域内单射性未获完整证明（完整枚举不可用）：报告的是「没找到」，不是「不存在」');
  } else {
    lines.push('  · 无（完整枚举覆盖了声明域的全部候选）');
  }
  lines.push('  · 本工具只判策略的代数性质，不判策略是否符合业务预期 —— 那是人的决定');
  return lines.join('\n');
}

/**
 * 渲染 JSON（机器可读）。
 *
 * 铁律 131：机器可读值必须**同时**带人类可读值，否则下游拿 `unproven`
 * 这种机器码只能去翻源码。两层用同一个翻译函数，所以新增一个结论码
 * 不会漏译 —— `verdictLabel` 对未知值会显式报「未知结论(x)」而不是静默返回原值。
 */
export function renderJson(result) {
  return JSON.stringify({
    verdict: result.verdict,
    verdictLabel: verdictLabel(result.verdict),
    exitCode: exitCodeForVerdict(result.verdict),
    obligations: result.obligations,
    obligationsLabel: {
      idempotence: verdictLabel(result.obligations.idempotence),
      injectivity: verdictLabel(result.obligations.injectivity),
      intent: verdictLabel(result.obligations.intent),
    },
    fingerprint: result.fingerprint,
    unicodeVersion: result.evidence.unicodeVersion,
    completeEnumeration: result.evidence.completeEnumeration,
    findings: result.findings.map((f) => ({
      code: f.code,
      severity: f.severity,
      severityLabel: severityLabel(f.severity),
      layer: f.layer,
      layerLabel: layerLabel(f.layer),
      message: f.message,
      evidence: f.evidence,
    })),
    evidence: result.evidence,
    minimized: result.minimized,
  }, null, 2);
}

/** 渲染规则表。 */
export function renderRules() {
  // 列宽必须由**数据**算出来，不能写死：写死 22 时 witness `non-idempotent-replace`
  // 正好 22 列，pad 返回原文不带空格，标题直接粘在见证后面（铁律 25 / 107）。
  // 另外每列之间强制留 2 空格 —— 这样「按 2+ 空格切分」永远是合法的解析方式。
  const GAP = 2;
  const headers = ['编号', '层', '严重度', '见证'];
  const rows = RULES.map((r) => [r.code, layerLabel(r.layer), severityLabel(r.severity), r.witness]);
  const widths = headers.map((h, i) => Math.max(displayWidth(h), ...rows.map((row) => displayWidth(row[i]))) + GAP);

  const lines = ['identproof 规则表（按因果顺序）', '='.repeat(60)];
  const renderRow = (cells, last) => cells.map((c, i) => pad(c, widths[i])).join('') + last;
  lines.push(renderRow(headers, '标题'));
  lines.push('-'.repeat(60));
  for (let i = 0; i < RULES.length; i += 1) lines.push(renderRow(rows[i], RULES[i].title));
  return lines.join('\n');
}

/** 渲染单条规则的详情。 */
export function renderRuleDetail(code) {
  const r = RULES.find((x) => x.code === code);
  if (!r) return null;
  return [
    `${r.code} · ${r.title}`,
    `层：${layerLabel(r.layer)}`,
    `严重度：${severityLabel(r.severity)}`,
    `见证：${r.witness}`,
    '',
    r.detail,
  ].join('\n');
}

export { RULES, VERDICTS, SEVERITY };
