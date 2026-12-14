// identproof · L1 模块：声明域
// import：chars / text（叶子层）
//
// 「域」= 规格声明的合法标识符集合。它的作用是**把"证明"限定在一个有限的、
// 可枚举的集合上**。域不可穷举时，任何"没找到碰撞"都只是"没找到"。

import { charInProfile, classify, rejectReason, PROFILE_NAMES } from './chars.mjs';
import { codePoints, fromCodePoints } from './text.mjs';

/** 域是否有限（可穷举）。`any` 无长度上限 → 无限。 */
export function isBounded(domain) {
  if (domain.maxLength === null) return false;
  if (domain.profile === 'any' && domain.extraAllowed.length === 0) return false;
  return true;
}

/** 域允许的字符集合（`printable`/`any` 这类宽域直接返回 null，表示"不能靠字面表枚举"）。 */
export function allowedCharSet(domain, position) {
  if (domain.profile === 'any' || domain.profile === 'printable') return null;
  const denied = new Set(codePoints(domain.extraDenied.join('')));
  const extraAllowed = new Set(codePoints(domain.extraAllowed.join('')));
  const set = new Set(extraAllowed);
  // 常用 ASCII 必扫（否则 xid 域里连 a-z 都不会被枚举到）
  for (let cp = 0x20; cp <= 0x7e; cp += 1) set.add(String.fromCodePoint(cp));
  // 拉丁补充 + 常见折叠活跃区
  for (let cp = 0xa0; cp <= 0x2ff; cp += 1) set.add(String.fromCodePoint(cp));
  for (let cp = 0x370; cp <= 0x3ff; cp += 1) set.add(String.fromCodePoint(cp)); // 希腊
  for (let cp = 0x400; cp <= 0x4ff; cp += 1) set.add(String.fromCodePoint(cp)); // 西里尔
  for (let cp = 0x1e00; cp <= 0x1eff; cp += 1) set.add(String.fromCodePoint(cp)); // 拉丁扩展附加
  for (let cp = 0x2000; cp <= 0x206f; cp += 1) set.add(String.fromCodePoint(cp)); // 常用标点 + 不可见
  for (let cp = 0x3000; cp <= 0x30ff; cp += 1) set.add(String.fromCodePoint(cp)); // CJK 标点 + 假名
  for (let cp = 0x4e00; cp <= 0x4e20; cp += 1) set.add(String.fromCodePoint(cp)); // CJK 起始一小段
  for (let cp = 0xfb00; cp <= 0xfb06; cp += 1) set.add(String.fromCodePoint(cp)); // 连字
  for (let cp = 0xff00; cp <= 0xffef; cp += 1) set.add(String.fromCodePoint(cp)); // 全角
  for (let cp = 0xfe00; cp <= 0xfe0f; cp += 1) set.add(String.fromCodePoint(cp)); // 变体选择符
  const out = [];
  for (const ch of set) {
    if (denied.has(ch)) continue;
    // extraAllowed 是**用户显式允许**的字符，优先级高于 profile。
    // 踩过的坑：初版只按 profile 过滤，于是 extraAllowed 里那些不在 profile 里的
    // 字符（例如往 ascii-ident 域里加 'ß'）**不会**进入枚举集，
    // 而 inDomain 却判它们合法 —— 两边对「域里有什么」给出不同答案。
    // 后果是 M1 自称「完整」却漏掉了合法候选：IP011/IP020 系统性漏报，
    // 而且是静默的（屏幕上看不出少了谁）。
    if (extraAllowed.has(ch)) { out.push(ch); continue; }
    if (charInProfile(ch, domain.profile, position)) out.push(ch);
  }
  out.sort((a, b) => a.codePointAt(0) - b.codePointAt(0));
  return out;
}

/**
 * 一个字符串是否属于域。
 * 返回 { ok, reasons } —— reasons 是**可读的原因**，不是布尔（铁律 16）。
 *
 * 检查顺序即因果顺序：extraDenied 先于 profile —— 用户显式禁掉的字符，
 * 即使 profile 允许也必须在域外。旧版漏了这一步：规格里写了 extraDenied
 * 但 inDomain 完全不看它，于是「显式禁止的字符」被判为合法标识符，
 * 所有依赖域的结论（尤其是空域判定）一起失效。
 *
 * 复合键（domain.separator ≠ null）：域作用于**每一段**，不是整串。
 * 旧版把 `shop::Alice`（长度 11）拿去判 maxLength 3 → 复合键规格一律被判空域。
 * 那是域语义的定义错误：用户声明的长度上限针对的是「租户名」「用户名」，
 * 不是「租户名::用户名」这个拼接结果。
 */
export function inDomain(domain, s) {
  if (domain.separator != null && domain.separator !== '' && s.includes(domain.separator)) {
    const segs = s.split(domain.separator);
    const reasons = [];
    segs.forEach((seg, i) => {
      const r = inDomain(domain, seg);
      if (!r.ok) reasons.push(`第 ${i + 1} 段：${r.reasons[0]}`);
    });
    return { ok: reasons.length === 0, reasons };
  }
  const reasons = [];
  const chars = codePoints(s);
  if (chars.length < domain.minLength) reasons.push(`长度 ${chars.length} < minLength ${domain.minLength}`);
  if (domain.maxLength !== null && chars.length > domain.maxLength) {
    reasons.push(`长度 ${chars.length} > maxLength ${domain.maxLength}`);
  }
  const extraAllowed = new Set(codePoints(domain.extraAllowed.join('')));
  const extraDenied = new Set(codePoints(domain.extraDenied.join('')));
  chars.forEach((ch, i) => {
    const position = i === 0 ? 'start' : 'continue';
    if (extraDenied.has(ch)) {
      reasons.push(`第 ${i} 个字符 ${classify(ch).hex} 被 extraDenied 显式排除`);
      return;
    }
    if (extraAllowed.has(ch)) return;
    if (charInProfile(ch, domain.profile, position)) return;
    reasons.push(`第 ${i} 个字符 ${classify(ch).hex} 不在域内：${rejectReason(ch, domain.profile, position)}`);
  });
  return { ok: reasons.length === 0, reasons };
}

/** 域中「可能造成键碰撞」的候选字符（折叠活跃字符）。 */
export function interestingChars(domain) {
  const pool = allowedCharSet(domain, 'continue') ?? allowedCharsFallback();
  const startPool = allowedCharSet(domain, 'start') ?? pool;
  return { start: startPool, cont: pool };
}

function allowedCharsFallback() {
  const out = [];
  for (let cp = 0x20; cp <= 0x7e; cp += 1) out.push(String.fromCodePoint(cp));
  for (let cp = 0xa0; cp <= 0x2ff; cp += 1) out.push(String.fromCodePoint(cp));
  for (let cp = 0x370; cp <= 0x4ff; cp += 1) out.push(String.fromCodePoint(cp));
  for (let cp = 0x1e00; cp <= 0x1eff; cp += 1) out.push(String.fromCodePoint(cp));
  for (let cp = 0x2000; cp <= 0x206f; cp += 1) out.push(String.fromCodePoint(cp));
  return out;
}

/** 域的规模上界（`n^len` 形式）；不可穷举时返回 null。 */
export function domainSize(domain) {
  const startSet = allowedCharSet(domain, 'start');
  const contSet = allowedCharSet(domain, 'continue');
  if (startSet === null || contSet === null) return null;
  if (domain.maxLength === null) return null;
  const n = startSet.length;
  const c = contSet.length;
  let total = 0n;
  for (let len = domain.minLength; len <= domain.maxLength; len += 1) {
    if (len === 0) { total += 1n; continue; }
    total += BigInt(n) * BigInt(c) ** BigInt(len - 1);
  }
  return { startCount: n, continueCount: c, total };
}

export { PROFILE_NAMES, fromCodePoints };
