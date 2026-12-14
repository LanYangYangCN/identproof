// identproof · L0 叶子模块：码点属性分类
// 本模块只 import text.mjs（同为叶子层）。
//
// 全部属性都问宿主（ECMA-262 的正则属性转义 / String.prototype.normalize），
// 不自带任何 Unicode 表 —— 自带表就必然与宿主的 normalize 版本不一致，
// 那种不一致会让"证明"变成对错误版本的证明。

import { hex, fromCodePoints } from './text.mjs';
import { CASEFOLD_SINGLE, CASEFOLD_FULL } from './casefold-data.mjs';

/** 宿主携带的 Unicode 版本。证明结论必须带上它，否则跨机器不可复现。 */
export const UNICODE_VERSION = process.versions.unicode ?? 'unknown';

const RE = {
  defaultIgnorable: /\p{Default_Ignorable_Code_Point}/u,
  whitespace: /\p{White_Space}/u,
  xidStart: /\p{XID_Start}/u,
  xidContinue: /\p{XID_Continue}/u,
  idStart: /\p{ID_Start}/u,
  idContinue: /\p{ID_Continue}/u,
  ascii: /^[\x00-\x7f]$/,
  control: /\p{Cc}/u,
  format: /\p{Cf}/u,
  unassigned: /\p{Cn}/u,
  surrogage: /\p{Cs}/u,
  privateUse: /\p{Co}/u,
  uppercase: /\p{Uppercase}/u,
  lowercase: /\p{Lowercase}/u,
  caseless: /\p{Cased_Letter}/u,
  mark: /\p{M}/u,
  common: /\p{Script=Common}/u,
  inherited: /\p{Script=Inherited}/u,
};

function test(re, ch) {
  try {
    return re.test(ch);
  } catch {
    return false;
  }
}

/**
 * 单个码点的属性包。
 * `script` 是 `Script` 属性（单值），`scriptExtensions` 用一张探测表逼近 ——
 * ECMA-262 没有 `Script_Extensions` 转义，所以只能对已知脚本逐个试。
 * 这张探测表**只用于分类展示与可选检查**，不参与核心证明判据，
 * 避免"表不全 → 结论错"。
 */
export function classify(ch) {
  const cp = ch.codePointAt(0);
  return {
    ch,
    hex: hex(ch),
    codePoint: cp,
    ascii: test(RE.ascii, ch),
    defaultIgnorable: test(RE.defaultIgnorable, ch),
    whitespace: test(RE.whitespace, ch),
    xidStart: test(RE.xidStart, ch),
    xidContinue: test(RE.xidContinue, ch),
    idStart: test(RE.idStart, ch),
    idContinue: test(RE.idContinue, ch),
    control: test(RE.control, ch),
    format: test(RE.format, ch),
    unassigned: test(RE.unassigned, ch),
    surrogate: test(RE.surrogage, ch),
    privateUse: test(RE.privateUse, ch),
    uppercase: test(RE.uppercase, ch),
    lowercase: test(RE.lowercase, ch),
    cased: test(RE.caseless, ch),
    mark: test(RE.mark, ch),
    scriptCommon: test(RE.common, ch),
    scriptInherited: test(RE.inherited, ch),
  };
}

/** 常见脚本探测表（顺序即探测顺序）。仅用于分类展示。 */
const SCRIPT_PROBES = [
  ['Latin', 'Latin'],
  ['Greek', 'Greek'],
  ['Cyrillic', 'Cyrillic'],
  ['Han', 'Han'],
  ['Hiragana', 'Hiragana'],
  ['Katakana', 'Katakana'],
  ['Hangul', 'Hangul'],
  ['Arabic', 'Arabic'],
  ['Hebrew', 'Hebrew'],
  ['Thai', 'Thai'],
  ['Devanagari', 'Devanagari'],
  ['Armenian', 'Armenian'],
  ['Georgian', 'Georgian'],
];

const SCRIPT_RE = new Map();
for (const [name, value] of SCRIPT_PROBES) {
  try {
    SCRIPT_RE.set(name, new RegExp(`\\p{Script=${value}}`, 'u'));
  } catch {
    /* 宿主不支持该脚本名则跳过 */
  }
}

/** 码点的脚本名（Common / Inherited 单独报）。 */
export function scriptOf(ch) {
  const info = classify(ch);
  if (info.scriptCommon) return 'Common';
  if (info.scriptInherited) return 'Inherited';
  for (const [name, re] of SCRIPT_RE) {
    if (re.test(ch)) return name;
  }
  return 'Unknown';
}

/**
 * 一个字符串用到了哪些脚本（忽略 Common / Inherited）。
 * 这是 UTS #39 的简化版；用于「混写脚本」提示，不用于安全裁决。
 */
export function scriptsOf(s) {
  const set = new Set();
  for (const ch of s) {
    const name = scriptOf(ch);
    if (name !== 'Common' && name !== 'Inherited' && name !== 'Unknown') set.add(name);
  }
  return [...set].sort();
}

/**
 * 字符在「域」里是否可作首个字符 / 后续字符。
 * profile 与模式名一一对应，避免把 UAX #31 与自定义约定混为一谈。
 */
export function charInProfile(ch, profile, position) {
  const info = classify(ch);
  switch (profile) {
    case 'xid':
      return position === 'start' ? info.xidStart : info.xidContinue;
    case 'id':
      return position === 'start' ? info.idStart : info.idContinue;
    case 'ascii-ident':
      return position === 'start'
        ? /^[A-Za-z_]$/.test(ch)
        : /^[A-Za-z0-9_]$/.test(ch);
    case 'ascii-ident-dash':
      return position === 'start'
        ? /^[A-Za-z_]$/.test(ch)
        : /^[A-Za-z0-9_.-]$/.test(ch);
    case 'printable':
      return !info.control && !info.surrogate && !info.unassigned;
    case 'any':
      return true;
    default:
      return false;
  }
}

export const PROFILE_NAMES = Object.freeze([
  'xid',
  'id',
  'ascii-ident',
  'ascii-ident-dash',
  'printable',
  'any',
]);

/**
 * Unicode 完整大小写折叠（full case folding）。
 *
 * 放在 chars.mjs 而不是 fold.mjs：它是**一条 Unicode 事实**，不是策略实现。
 * 「大小写不敏感」这个维度的语义就是它 —— 所以策略里的 casefold 步骤与
 * 归因层的 caseInsensitive 消解器**共用同一个原语**，这是有意的：
 * 如果它们用不同的实现，任何差异都会变成假阳性或假阴性。
 *
 * 不共享的是**判断**：策略有没有真的实现它、以及其它步骤（remove/limit）
 * 造成的碰撞能不能被它解释 —— 那才是本项目要回答的问题。
 *
 * 实现：**只用权威表** `CASEFOLD_FULL` → `CASEFOLD_SINGLE` → 恒等。
 *
 * 为什么不能「toLowerCase() 打底」：实测 toLowerCase 漏掉 108 条 C 类映射
 * （µ→μ、ς→σ、ϑ→θ 等「特殊小写」不参与简单小写），漏掉会让「大小写不敏感」
 * 的判定系统性漏报。更糟的是它还会**折错方向**：切罗基文 U+13A0 在
 * CaseFolding.txt 里没有条目（它就是折叠的**目标**），toLowerCase 却把它折到
 * 小写 U+AB70，而 U+AB70 的 C 类映射正是 U+13A0 —— 于是 fold 变成 2-循环，
 * 幂等性直接破掉（fold(fold(x)) ≠ fold(x)）。CaseFolding.txt 是**完整**的：
 * 任何没有条目的码点折叠到自身。所以回退分支必须是恒等，不是小写。
 *
 * 表由 scripts/gen-casefold.mjs 从权威 CaseFolding.txt 生成。
 *
 * 关于连字：CaseFolding.txt **确实**把 FB00–FB06（ﬀ→ff、ﬁ→fi…）列为 F 类，
 * 所以完整大小写折叠**包含**连字折叠 —— 这是标准的定义，不是可选项。
 * 初版手写表刻意剔除了连字，理由是「那是 NFKC 的职责」；那个理由**是错的**，
 * 它让 caseInsensitive 无法解释连字碰撞，而策略若只声明 caseInsensitive、
 * 实际用 NFKC，漏报就转由意图层兜住：策略没真做折叠时 'A' 与 'a' 不会合并
 * → IP030「声明的合并维度未实现」必然报出来。声明与实现的错配由 IP030 负责，
 * 不需要靠阉割折叠表来兜。
 */
export function unicodeCaseFold(s) {
  let out = '';
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    const full = CASEFOLD_FULL.get(cp);
    if (full !== undefined) { out += fromCodePoints(full); continue; }
    const single = CASEFOLD_SINGLE.get(cp);
    if (single !== undefined) { out += fromCodePoints(single); continue; }
    out += ch; // 表里没有 = 折叠到自身（表是完整的，不是"查不到就猜"）
  }
  return out;
}

/** Unicode 完整大写映射的「折叠等价」代理：用于需要对称比较的场景。 */
export function caseFoldUpper(s) {
  return unicodeCaseFold(s).toUpperCase();
}

/**
 * 为什么一个字符被域拒了 —— 屏幕上的原因必须是真原因（铁律 16）。
 */
export function rejectReason(ch, profile, position) {
  const info = classify(ch);
  if (info.unassigned) return '未分配码点（宿主 Unicode 版本不认识它）';
  if (info.surrogate) return '孤立代理码元（不是合法码点）';
  if (info.control) return '控制字符';
  if (profile === 'ascii-ident' || profile === 'ascii-ident-dash') {
    if (info.defaultIgnorable) return '默认可忽略字符（看起来不存在，但它占了位置）';
    return position === 'start' ? 'ASCII 标识符不能以此开头' : '不在 ASCII 标识符允许集内';
  }
  if (profile === 'xid' || profile === 'id') {
    if (position === 'start') return `${profile.toUpperCase()}_Start 不包含该码点`;
    return `${profile.toUpperCase()}_Continue 不包含该码点`;
  }
  return '不在域允许集内';
}
