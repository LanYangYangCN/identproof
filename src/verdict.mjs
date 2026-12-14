// identproof · L3 模块：结论合成
// import：rules / errors（叶子层）
//
// 三值判定：sound / unsound / unproven。
//   反例是「已发生的事实」→ unsound，优先于 unproven。
//   没找到反例但域不可穷举或两实现不一致 → unproven。
//   三条义务全部证明成立 → sound。

import { SEVERITY, LAYERS, VERDICTS } from './rules.mjs';

/** 单条 finding。 */
export function makeFinding(code, { severity, layer, message, evidence = {} }) {
  return { code, severity, layer, message, evidence };
}

const RANK = { unsound: 3, unproven: 2, sound: 1, usage: 0 };

/** 取最严重的结论（unsound > unproven > sound）。 */
export function worstVerdict(verdicts) {
  const list = verdicts.filter((v) => Object.prototype.hasOwnProperty.call(RANK, v));
  if (list.length === 0) return VERDICTS.unproven; // 空集合不能伪装成"全部成立"
  return list.reduce((acc, v) => (RANK[v] > RANK[acc] ? v : acc), VERDICTS.sound);
}

/**
 * 由 findings + 证据完备性合成结论。
 * `evidenceComplete` 为 false 表示：域不可穷举、或两实现不一致、或域为空。
 */
export function synthesize({ findings, evidenceComplete, obligationVerdicts }) {
  const hasError = findings.some((f) => f.severity === SEVERITY.error);
  if (hasError) return VERDICTS.unsound;
  const obligations = worstVerdict(obligationVerdicts);
  if (obligations === VERDICTS.unsound) return VERDICTS.unsound;
  if (!evidenceComplete) return VERDICTS.unproven;
  if (obligations === VERDICTS.unproven) return VERDICTS.unproven;
  return VERDICTS.sound;
}

export { SEVERITY, LAYERS, VERDICTS };
