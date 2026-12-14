// identproof · L2 模块：候选枚举与碰撞搜索
// import：domain / fold / spec / text / chars
//
// 两条独立方法（互证）：
//   M1「穷举」—— 域可穷举时**完整**枚举（在域内，无碰撞 ⟹ 真的无碰撞）。
//                  域规模超出预算时，M1 **明确不可用**，不做任意截断
//                  （任意截断产出的"没找到"与"不存在"无法区分）。
//   M2「结构」—— 从折叠函数本身推导见证：碰撞必然由折叠产生，所以见证可以
//                  被**构造**而不是被撞出来。M2 永远可用、每个见证都被重新
//                  fold 验证（sound），但**不保证完整**。
//
// 互证规则：M2 说"这里有碰撞"而 M1（完整时）说"没有" ⟹ 真不一致 → IP040。
// 反向（M1 找到 M2 没找到）是正常的 —— M2 只保证 sound，不保证 complete。

import { allowedCharSet, isBounded, domainSize, inDomain } from './domain.mjs';
import { foldKey, foldSegment, structurallyIdempotent } from './fold.mjs';
import { codePoints } from './text.mjs';
import { classify, charInProfile } from './chars.mjs';

export const DEFAULT_BUDGET = 300000;

/**
 * 复合键的域语义：分隔符存在时，**域作用于每一段**，不是整串。
 *
 * 旧版把整串拿去 inDomain（`shop::Alice` 长度 11 > maxLength 3 → 判定非法），
 * 于是复合键规格一律被判成空域。这是域语义的定义错误，不是实现细节。
 *
 * 配套一条可证明的定理（见 verify.mjs）：因为分隔符被替换成 `\u0000` 拼接、
 * 而 `\u0000` 不在任何段的字符集里，所以
 *   foldKey(a₁::a₂) = foldKey(a₁)::foldKey(a₂)
 * 于是「复合键有碰撞」⟺「某一段有碰撞」。复合键的单射性判定可以
 * **完全归约到段级**，不需要枚举组合。
 */
export function splitSegments(spec, identifier) {
  if (spec.separator === null) return [identifier];
  return identifier.split(spec.separator);
}

export function compositeInDomain(spec, identifier) {
  const segs = splitSegments(spec, identifier);
  const reasons = [];
  segs.forEach((seg, i) => {
    const r = inDomain(spec.domain, seg);
    if (!r.ok) reasons.push(`第 ${i + 1} 段：${r.reasons[0]}`);
  });
  return { ok: reasons.length === 0, reasons };
}

/**
 * 分隔符与域字符集冲突检测（IP003）。
 *
 * 上面那条归约定理的**前提**是「分隔符不可能出现在任何一段里」。
 * 如果域允许分隔符的组成字符，`split` 就有歧义：
 *   `a::b` 可能是一段（含 `::`）也可能是两段。
 * 此时「段级单射 ⟺ 复合键单射」不成立 —— 因为「段」这个概念本身没定义。
 *
 * 这类规格在真实系统里并不罕见（把 `:` 写进允许字符集，同时用 `:` 做分隔符），
 * 而它的后果是**静默**的：键看起来算出来了，但键空间与用户以为的不同。
 */
export function separatorConflict(spec) {
  if (spec.separator === null) return { conflict: false, chars: [] };
  const extraAllowed = new Set(codePoints(spec.domain.extraAllowed.join('')));
  const extraDenied = new Set(codePoints(spec.domain.extraDenied.join('')));
  const chars = [];
  for (const ch of codePoints(spec.separator)) {
    if (extraDenied.has(ch)) continue; // 显式排除优先于一切
    const ok = extraAllowed.has(ch)
      || charInProfile(ch, spec.domain.profile, 'start')
      || charInProfile(ch, spec.domain.profile, 'continue');
    if (ok) chars.push(ch);
  }
  return { conflict: chars.length > 0, chars };
}

/** M1 是否可行：域可穷举且规模在预算内。 */
export function exhaustiveFeasible(domain, budget = DEFAULT_BUDGET) {
  if (!isBounded(domain)) return { ok: false, reason: '域不可穷举（无长度上限或 profile 过宽）' };
  const size = domainSize(domain);
  if (!size) return { ok: false, reason: '域允许集无法字面枚举' };
  if (size.total > BigInt(budget)) {
    return { ok: false, reason: `域规模 ${size.total} 超出枚举预算 ${budget}`, size };
  }
  return { ok: true, size };
}

/**
 * M1：完整枚举域内全部候选。
 * 只在 exhaustiveFeasible 通过时调用；否则返回空集并说明原因（不截断）。
 *
 * 复合键时枚举的是**段**（单段候选），由 verify 层把段级结论提升到复合键。
 */
export function enumerateAll(spec, { budget = DEFAULT_BUDGET } = {}) {
  const feasible = exhaustiveFeasible(spec.domain, budget);
  if (!feasible.ok) {
    return { candidates: [], complete: false, reason: feasible.reason };
  }
  const startSet = allowedCharSet(spec.domain, 'start');
  const contSet = allowedCharSet(spec.domain, 'continue');
  const out = [];
  const maxLen = spec.domain.maxLength === null ? spec.domain.minLength : spec.domain.maxLength;
  for (let len = Math.max(0, spec.domain.minLength); len <= maxLen; len += 1) {
    if (len === 0) { out.push(''); continue; }
    const walk = (prefix) => {
      if (prefix.length === len) { out.push(prefix); return; }
      const pool = prefix.length === 0 ? startSet : contSet;
      for (const ch of pool) walk(prefix + ch);
    };
    walk('');
  }
  const valid = out.filter((c) => inDomain(spec.domain, c).ok);
  return { candidates: valid, complete: true, reason: null };
}

/**
 * M2：结构化见证推导。
 *
 * 三类构造（每一类都被重新 fold 验证，不做假设）：
 *   ① 单字符折叠等价类 —— 两个不同字符折成同一把键。
 *   ② 折叠到不同长度 —— ß → ss，字符与其折叠结果都是合法标识符。
 *   ③ 删除/截断类 —— 某个字符被策略抹掉或截掉，base+c 与 base 共用键。
 *
 * 长度上限取 3：更长的见证只是这三类的重复（前后缀对碰撞不改变等价关系），
 * 但 ③ 需要一个 base，所以最长为 1+1=2；3 用于覆盖组合折叠。
 *
 * 复合键时全部在**段域**上构造：见证的每一段都必须是合法段，
 * 否则「段内碰撞」这个结论的论域就不对了。
 */
export function structuralWitnesses(spec, { budget = DEFAULT_BUDGET } = {}) {
  const domain = spec.domain;
  const startSet = allowedCharSet(domain, 'start');
  const contSet = allowedCharSet(domain, 'continue');
  if (startSet === null || contSet === null) {
    return { pairs: [], reason: '域允许集无法字面枚举', truncated: false };
  }
  const pairs = [];
  const seen = new Set();
  const push = (a, b) => {
    if (a === b) return;
    const k = [a, b].sort().join('\u0001');
    if (seen.has(k)) return;
    if (!inDomain(domain, a).ok || !inDomain(domain, b).ok) return;
    if (foldSegment(spec, a) !== foldSegment(spec, b)) return; // 见证必须真的共用段键
    seen.add(k);
    pairs.push({ a, b, key: foldSegment(spec, a) });
  };

  // ① 单字符等价类
  const byFold = new Map();
  for (const ch of new Set([...startSet, ...contSet])) {
    const k = foldSegment(spec, ch);
    if (!byFold.has(k)) byFold.set(k, []);
    byFold.get(k).push(ch);
  }
  for (const group of byFold.values()) {
    if (group.length < 2) continue;
    for (let i = 1; i < group.length; i += 1) push(group[0], group[i]);
  }

  // ② 折叠到不同长度（字符 vs 其折叠结果）
  for (const ch of new Set([...startSet, ...contSet])) {
    const k = foldSegment(spec, ch);
    if (k !== ch) push(ch, k);
  }

  // ③ 删除/截断类：找一个 base，让 base + c 与 base 共用键
  const base = startSet[0];
  if (base !== undefined) {
    for (const ch of new Set([...contSet])) {
      if (ch === base) continue;
      const withCh = base + ch;
      if (foldSegment(spec, withCh) === foldSegment(spec, base)) push(base, withCh);
    }
    // 前导字符被抹掉的情形
    for (const ch of new Set([...startSet])) {
      const lead = ch + base;
      if (foldSegment(spec, lead) === foldSegment(spec, base)) push(base, lead);
    }
  }

  return { pairs, reason: null, truncated: false, activeCount: byFold.size };
}

/** 按段键分组，返回碰撞组（组内 ≥ 2 个不同段）。 */
export function groupByKey(spec, candidates) {
  const map = new Map();
  for (const id of candidates) {
    const key = foldSegment(spec, id);
    let bucket = map.get(key);
    if (!bucket) { bucket = []; map.set(key, bucket); }
    bucket.push(id);
  }
  const collisions = [];
  for (const [key, ids] of map.entries()) {
    const unique = [...new Set(ids)];
    if (unique.length >= 2) collisions.push({ key, ids: unique });
  }
  collisions.sort((a, b) => (a.ids[0] < b.ids[0] ? -1 : a.ids[0] > b.ids[0] ? 1 : (a.key < b.key ? -1 : 1)));
  return { collisions, groupCount: map.size, candidateCount: candidates.length };
}

/** 把结构化见证对转成与 groupByKey 同形的碰撞组。 */
export function pairsToCollisions(pairs) {
  const map = new Map();
  for (const p of pairs) {
    if (!map.has(p.key)) map.set(p.key, new Set());
    map.get(p.key).add(p.a);
    map.get(p.key).add(p.b);
  }
  const collisions = [];
  for (const [key, ids] of map.entries()) collisions.push({ key, ids: [...ids].sort() });
  collisions.sort((a, b) => (a.ids[0] < b.ids[0] ? -1 : a.ids[0] > b.ids[0] ? 1 : 0));
  return collisions;
}

/**
 * 幂等性检查（段级）。
 * 复合键时判的是「段策略施加两次 == 一次」—— 整串的幂等性由段级幂等性推出，
 * 因为拼接是单射（前提由 IP004 守住）。
 */
export function checkIdempotence(spec, candidates) {
  const violations = [];
  for (const id of candidates) {
    const once = foldSegment(spec, id);
    const twice = foldSegment(spec, once);
    if (once !== twice) violations.push({ id, once, twice });
  }
  return { violations, structurallyIdempotent: structurallyIdempotent(spec.steps) };
}

/** 固定点检查：段键是否仍在**段域**内（IP011）。 */
export function checkFixedPoint(spec, candidates, inDomainFn) {
  const escapes = [];
  const seen = new Set();
  for (const id of candidates) {
    const key = foldSegment(spec, id);
    const r = inDomainFn(spec.domain, key);
    if (!r.ok) {
      const sig = `${id}\u0001${key}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      escapes.push({ id, key, reasons: r.reasons });
    }
  }
  return { escapes };
}

/**
 * 互证：M2 报告的碰撞，M1（完整时）必须也能看到。
 * onlyInM1 是正常的（M1 更全）；onlyInM2 是真不一致。
 */
export function crossCheck(collisionsM1, collisionsM2, { m1Complete = true } = {}) {
  const pairsOf = (collisions) => {
    const set = new Map();
    for (const c of collisions) {
      const ids = [...c.ids].sort();
      for (let i = 0; i < ids.length; i += 1) {
        for (let j = i + 1; j < ids.length; j += 1) {
          set.set(`${ids[i]}\u0001${ids[j]}`, { key: c.key, pair: [ids[i], ids[j]] });
        }
      }
    }
    return set;
  };
  const a = pairsOf(collisionsM1);
  const b = pairsOf(collisionsM2);
  const onlyInM1 = [...a.keys()].filter((k) => !b.has(k)).map((k) => a.get(k));
  const onlyInM2 = [...b.keys()].filter((k) => !a.has(k)).map((k) => b.get(k));
  return {
    onlyInM1,
    onlyInM2,
    agree: !m1Complete || onlyInM2.length === 0,
    inconclusive: !m1Complete,
    pairCountM1: a.size,
    pairCountM2: b.size,
  };
}

/**
 * ddmin 式最小化一对碰撞：逐步删掉不改变「段键仍相等且两个段仍不同」的字符。
 * 返回 { left, right, key } —— 最小反例（论域是**段**）。
 */
export function minimizePair(spec, left, right) {
  const sameKey = (a, b) => a !== b && foldSegment(spec, a) === foldSegment(spec, b);
  let l = left;
  let r = right;
  let changed = true;
  while (changed) {
    changed = false;
    const variants = [];
    for (let i = 0; i < l.length; i += 1) {
      if (isLowSurrogateAt(l, i)) continue;
      variants.push([l.slice(0, i) + l.slice(i + 1), r]);
    }
    for (let i = 0; i < r.length; i += 1) {
      if (isLowSurrogateAt(r, i)) continue;
      variants.push([l, r.slice(0, i) + r.slice(i + 1)]);
    }
    for (const [nl, nr] of variants) {
      if (nl === '' || nr === '') continue;
      if (sameKey(nl, nr)) { l = nl; r = nr; changed = true; break; }
    }
    if (changed) continue;
    for (let i = 0; i < Math.min(l.length, r.length); i += 1) {
      if (isLowSurrogateAt(l, i) || isLowSurrogateAt(r, i)) continue;
      const nl = l.slice(0, i) + l.slice(i + 1);
      const nr = r.slice(0, i) + r.slice(i + 1);
      if (nl === '' || nr === '') continue;
      if (sameKey(nl, nr)) { l = nl; r = nr; changed = true; break; }
    }
  }
  return { left: l, right: r, key: foldSegment(spec, l) };
}

function isLowSurrogateAt(s, i) {
  const c = s.charCodeAt(i);
  return c >= 0xdc00 && c <= 0xdfff;
}

/**
 * 易误输入字符：默认可忽略、空白、标点。
 * 近似碰撞只报「多/少了一个易误输入字符」的情形 —— 等长替换是平凡情形
 * （任意两个同长度键都"只差一个码点"），报它等于把整张表打满噪声。
 */
function isNoiseProneChar(ch) {
  const info = classify(ch);
  return info.defaultIgnorable || info.whitespace || /[\p{P}\p{S}]/u.test(ch);
}

/**
 * 近似碰撞：两个**不同长度**的键只差一个码点，且被插入的那个码点是「易误输入」字符
 * （默认可忽略 / 空白 / 标点）。
 *
 * 三条排除规则，每一条都对应一种会淹没信号的噪声：
 *   ① 等长替换（`'A'` vs `'B'`）：任何两个同长度键都"只差一个码点"，报它无意义。
 *   ② 纯前后缀关系（`'A'` vs `'A-'`）：那是"多打了一个标点"，但它其实是
 *      **删除类变换**的证据（IP021 的领域），不是"近似"。两条规则同时报同一对
 *      会让读者以为有两个问题。
 *   ③ 被插入的码点是普通字母/数字：那只是名字不同，不是近似。
 */
export function nearCollisions(spec, candidates, limit = 300) {
  const sample = candidates.slice(0, limit);
  const out = [];
  for (let i = 0; i < sample.length; i += 1) {
    const ka = foldSegment(spec, sample[i]);
    for (let j = i + 1; j < sample.length; j += 1) {
      const kb = foldSegment(spec, sample[j]);
      if (ka === kb) continue;
      if (Math.abs(ka.length - kb.length) !== 1) continue;
      const longer = ka.length > kb.length ? ka : kb;
      const shorter = ka.length > kb.length ? kb : ka;
      // ② 纯前后缀：长键 = 短键 + 一个字符（或反之）
      if (longer.startsWith(shorter) || longer.endsWith(shorter)) continue;
      const inserted = oneCodePointInsertion(shorter, longer);
      if (inserted === null) continue;
      // ③ 只在易误输入字符上报
      if (!isNoiseProneChar(inserted)) continue;
      out.push({
        a: sample[i], b: sample[j], keyA: ka, keyB: kb,
        inserted: classify(inserted).hex,
      });
      if (out.length >= 5) return out;
    }
  }
  return out;
}

/** shorter 是否等于 longer 删掉恰好一个码点；返回被删的码点或 null。 */
function oneCodePointInsertion(shorter, longer) {
  const s = codePoints(shorter);
  const l = codePoints(longer);
  if (l.length !== s.length + 1) return null;
  for (let i = 0; i < l.length; i += 1) {
    const candidate = [...l.slice(0, i), ...l.slice(i + 1)].join('');
    if (candidate === shorter) return l[i];
  }
  return null;
}

export { isBounded };
