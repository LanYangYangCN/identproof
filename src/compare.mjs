// identproof · L4 模块：规格对比
// import：spec / verify / report / text
//
// 「改这条策略会让结论变好还是变坏」—— 两个规格并排跑，报出差异。
// 这是迭代场景的核心工具：调策略时不该靠猜。
//
// 铁律 131：对比报告里也会出现结论码与义务名，必须翻成人类可读 ——
// 屏幕上出现 `sound → unsound` 等于让用户去查源码。

import { specFingerprint, describePolicy, domainFingerprint, policyFingerprint } from './spec.mjs';
import { verify } from './verify.mjs';
import { verdictLabel } from './report.mjs';
import { stableStringify, fingerprint } from './text.mjs';

/**
 * 结论的「坏」程度。数值越大越坏。
 * 顺序必须是 unsound > unproven > sound：
 *   反例是已发生的事实；「没找到反例」比「已被反例证伪」好，但比「已证明」差。
 */
const RANK = { unsound: 3, unproven: 2, sound: 1, usage: 0 };

/**
 * 结论方向：变好 / 变坏 / 不变。
 *
 * 踩过的坑：初版把 `a < b` 判成 regressed —— 方向整个反了，
 * unsound(3) → sound(1) 是**改善**却被报成「退化」，
 * 于是「我改好了策略」和「我改坏了策略」在屏幕上长得一模一样。
 * 现在显式用 RANK 比较，并把两个方向的用例都写进测试。
 */
export function verdictDelta(before, after) {
  const b = RANK[before];
  const a = RANK[after];
  if (b === undefined || a === undefined) return 'unknown'; // 未知结论不猜方向
  if (a < b) return 'resolved'; // 数值变小 = 变好
  if (a > b) return 'regressed';
  return 'unchanged';
}

const DELTA_LABELS = Object.freeze({
  resolved: '已解决',
  regressed: '已退化',
  unchanged: '无变化',
  unknown: '未知（结论码无法比较）',
});

export function deltaLabel(d) {
  // 未知值必须显式报「未知」，不能静默返回原值（铁律 131）
  return DELTA_LABELS[d] ?? `未知（${d}）`;
}

const OBLIGATION_LABELS = Object.freeze({
  idempotence: 'O1 幂等性',
  injectivity: 'O2 域内单射',
  intent: 'O3 意图一致',
});

/** 对比两个规格。 */
export function compareSpecs(before, after, opts = {}) {
  const rBefore = verify(before, opts);
  const rAfter = verify(after, opts);

  const codesBefore = new Set(rBefore.findings.map((f) => f.code));
  const codesAfter = new Set(rAfter.findings.map((f) => f.code));
  const resolved = [...codesBefore].filter((c) => !codesAfter.has(c)).sort();
  const introduced = [...codesAfter].filter((c) => !codesBefore.has(c)).sort();
  const persisted = [...codesBefore].filter((c) => codesAfter.has(c)).sort();

  return {
    before: { verdict: rBefore.verdict, fingerprint: rBefore.fingerprint, findings: rBefore.findings.length, obligations: rBefore.obligations },
    after: { verdict: rAfter.verdict, fingerprint: rAfter.fingerprint, findings: rAfter.findings.length, obligations: rAfter.obligations },
    delta: verdictDelta(rBefore.verdict, rAfter.verdict),
    resolved,
    introduced,
    persisted,
    policyChanged: policyFingerprint(before) !== policyFingerprint(after),
    domainChanged: domainFingerprint(before.domain) !== domainFingerprint(after.domain),
    policyBefore: describePolicy(before),
    policyAfter: describePolicy(after),
  };
}

/** 渲染对比报告。 */
export function renderComparison(cmp) {
  const lines = ['identproof · 策略对比', '='.repeat(60)];
  lines.push(`策略（改前）：${cmp.policyBefore}`);
  lines.push(`策略（改后）：${cmp.policyAfter}`);
  lines.push('');
  lines.push(`结论：${verdictLabel(cmp.before.verdict)} → ${verdictLabel(cmp.after.verdict)}（${deltaLabel(cmp.delta)}）`);
  lines.push(`问题数：${cmp.before.findings} → ${cmp.after.findings}`);
  lines.push('');
  lines.push(`已解决（${cmp.resolved.length}）：${cmp.resolved.length ? cmp.resolved.join('、') : '无'}`);
  lines.push(`新引入（${cmp.introduced.length}）：${cmp.introduced.length ? cmp.introduced.join('、') : '无'}`);
  lines.push(`仍存在（${cmp.persisted.length}）：${cmp.persisted.length ? cmp.persisted.join('、') : '无'}`);
  lines.push('');
  lines.push('三条义务对照：');
  for (const key of ['idempotence', 'injectivity', 'intent']) {
    const b = cmp.before.obligations[key];
    const a = cmp.after.obligations[key];
    lines.push(`  ${OBLIGATION_LABELS[key]}：${verdictLabel(b)} → ${verdictLabel(a)}${b !== a ? '  ← 变化' : ''}`);
  }
  // 归因警告：结论差异可能不是策略改动的功劳
  const notes = [];
  if (cmp.domainChanged) notes.push('声明域也变了，结论差异可能来自域的变化而不是策略的变化');
  if (cmp.policyChanged) notes.push('策略本身也变了，结论差异可能来自策略的变化');
  if (notes.length > 0) {
    lines.push('');
    lines.push('注意：');
    for (const n of notes) lines.push(`  · ${n}`);
  }
  return lines.join('\n');
}

export { specFingerprint, fingerprint, stableStringify, verdictLabel };
