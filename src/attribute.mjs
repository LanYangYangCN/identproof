// identproof · L2 模块：碰撞归因
// import：text / chars
//
// 本模块是项目的判据核心。
//
// 一个碰撞**是不是缺陷**，取决于它能不能被「声明的合并维度」解释：
//   声明了 caseInsensitive，则 A 与 a 合并是**目标**，不是 bug；
//   没声明，则它是「用户以为不同、系统当同一个」的事故。
//
// ⚠️ 关键纪律：消解器**绝不能**调用策略自己的 fold 实现（fold.mjs）。
// 初版 `caseInsensitive` 的消解器直接调 `fold.casefold()` —— 那正是策略可能
// 用到的同一个函数。结果是：只要策略含 casefold，任何碰撞都会被"解释"掉，
// 工具变成**只产绿灯的机器**（铁律 110）。
//
// 消解器用的是 chars.mjs 的 `unicodeCaseFold` —— 那是**大小写折叠这条 Unicode
// 标准的定义**（CaseFolding.txt 的 F 类映射），与策略是否实现它无关。
// 策略里的 casefold 步骤可以**碰巧**用同一原语，但判据是「这一对能不能被
// 大小写折叠解释」，不是「策略调没调那个函数」。

import { unicodeCaseFold } from './chars.mjs';

/**
 * 声明的维度 → 消解器。
 *
 * caseInsensitive 用完整大小写折叠（含 ß→ss、ẞ→ss、ϴ→θ，**也含连字**：
 * CaseFolding.txt 把 FB00–FB06 列为 F 类，所以「完整折叠」的定义就包含它们）。
 * 用 `toLowerCase` 会漏掉 108 条 C 类映射 → 假阳性。
 *
 * 与 caseInsensitive 的**边界**：NFKC 会把「全角 Ａ」映射成「A」、
 * 把「①」映射成「1」，这些**不是**大小写折叠，所以不会被 caseInsensitive
 * 解释，必须由 compatNormalizationInsensitive 解释。
 * 但连字（ﬁ→fi）**两者都能解释** —— 这是标准的重叠，不是工具的错误；
 * 归因按「最小解释集」报，单维度能解释就不报组合。
 *
 * 组合维度按**全排列**试，不只按固定顺序：NFKC 与小写**不交换**
 * （`'ª'` 先小写再 NFKC 与先 NFKC 再小写在部分码点上结果不同），
 * 固定顺序会漏掉真实的解释。
 */
export const DIMENSION_RESOLVERS = Object.freeze({
  caseInsensitive: (a, b) => [unicodeCaseFold(a), unicodeCaseFold(b)],
  normalizationInsensitive: (a, b) => [a.normalize('NFC'), b.normalize('NFC')],
  compatNormalizationInsensitive: (a, b) => [a.normalize('NFKC'), b.normalize('NFKC')],
  ignoreWhitespace: (a, b) => [a.replace(/\s+/gu, ''), b.replace(/\s+/gu, '')],
  ignorePunctuation: (a, b) => [a.replace(/[\p{P}\p{S}]/gu, ''), b.replace(/[\p{P}\p{S}]/gu, '')],
  ignoreDefaultIgnorable: (a, b) => [
    a.replace(/[\p{Default_Ignorable_Code_Point}]/gu, ''),
    b.replace(/[\p{Default_Ignorable_Code_Point}]/gu, ''),
  ],
});

/** 全部排列（维度数最多 7 → 5040，可接受）。 */
function permutations(arr) {
  if (arr.length <= 1) return [arr];
  const out = [];
  for (let i = 0; i < arr.length; i += 1) {
    const rest = [...arr.slice(0, i), ...arr.slice(i + 1)];
    for (const p of permutations(rest)) out.push([arr[i], ...p]);
  }
  return out;
}

/**
 * 把一对碰撞归因。
 *
 * 算法：先试单维度（最优先报最小解释集），再试组合。
 * 全部维度都试完仍不相等 ⇒ 未解释 ⇒ 缺陷。
 *
 * **未声明任何维度时，任何碰撞都是未解释的** —— 恒等策略不可能产生碰撞，
 * 所以此时出现碰撞一定是实现 bug。
 */
export function attributeCollision(spec, a, b) {
  const declaredDims = Object.keys(spec.intent)
    .filter((k) => spec.intent[k] === true && DIMENSION_RESOLVERS[k])
    .sort();
  if (declaredDims.length === 0) {
    return { explained: false, by: [], residual: { a, b } };
  }
  for (const dim of declaredDims) {
    const [ra, rb] = DIMENSION_RESOLVERS[dim](a, b);
    if (ra === rb) return { explained: true, by: [dim], residual: null };
  }
  // 组合：按维度数 2..n 递增，每种组合试**全排列**（顺序有语义）
  const subsets = [];
  const build = (start, acc) => {
    if (acc.length >= 2) subsets.push([...acc]);
    for (let i = start; i < declaredDims.length; i += 1) {
      acc.push(declaredDims[i]);
      build(i + 1, acc);
      acc.pop();
    }
  };
  build(0, []);
  subsets.sort((x, y) => x.length - y.length);
  for (const subset of subsets) {
    for (const combo of permutations(subset)) {
      let ra = a;
      let rb = b;
      for (const dim of combo) {
        const r = DIMENSION_RESOLVERS[dim](ra, rb);
        ra = r[0];
        rb = r[1];
      }
      if (ra === rb) return { explained: true, by: combo, residual: null };
    }
  }
  // 未解释：把「声明维度全施加后」的残差报出来，让用户看到差在哪
  let ra = a;
  let rb = b;
  for (const dim of declaredDims) {
    const r = DIMENSION_RESOLVERS[dim](ra, rb);
    ra = r[0];
    rb = r[1];
  }
  return { explained: false, by: [], residual: { a: ra, b: rb } };
}

/**
 * 对一组碰撞做归因，分成两类。
 * `declared` 是声明维度解释得了的（合并是目标）；
 * `undeclared` 是解释不了的（缺陷）。
 */
export function attributeCollisions(spec, collisions) {
  const declared = [];
  const undeclared = [];
  for (const c of collisions) {
    // 一对一对地看，而不是整组：一组里可能既有声明合并也有事故
    const ids = [...c.ids].sort();
    const base = ids[0];
    for (let i = 1; i < ids.length; i += 1) {
      const att = attributeCollision(spec, base, ids[i]);
      const rec = { key: c.key, a: base, b: ids[i], ...att, groupSize: c.ids.length };
      if (att.explained) declared.push(rec);
      else undeclared.push(rec);
    }
  }
  return { declared, undeclared };
}

/** 声明维度的「合并类」摘要：每个维度把多少对并到了一起。 */
export function mergeClasses(spec, collisions) {
  const { declared } = attributeCollisions(spec, collisions);
  const byDim = new Map();
  for (const d of declared) {
    const dim = d.by.join('+');
    if (!byDim.has(dim)) byDim.set(dim, { dimension: dim, pairs: 0, keys: new Set() });
    const rec = byDim.get(dim);
    rec.pairs += 1;
    rec.keys.add(d.key);
  }
  return [...byDim.values()]
    .map((r) => ({ dimension: r.dimension, pairs: r.pairs, keys: r.keys.size }))
    .sort((a, b) => b.pairs - a.pairs);
}

/** 只在未解释的碰撞上做最小化，并去重（不同组常最小化到同一对）。 */
export function minimizeUndeclared(spec, undeclared, minimizePair) {
  const out = [];
  const seen = new Set();
  for (const u of undeclared) {
    if (out.length >= 5) break;
    const m = minimizePair(spec, u.a, u.b);
    const pairKey = [m.left, m.right].sort().join('\u0001');
    if (seen.has(pairKey)) continue;
    seen.add(pairKey);
    out.push({ ...m, original: { a: u.a, b: u.b } });
  }
  return out;
}
