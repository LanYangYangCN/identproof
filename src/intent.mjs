// identproof · L2 模块：声明意图与实现的一致性
// import：fold / domain / chars / text
//
// 每个意图都用一个**可执行见证**去测，而不是读步骤名猜。
// 「声明了」与「做到了」是两件事；两个方向都要报（铁律 14）。
//
// 关键设计：见证必须**自适应域**。
// 旧版把见证写死成 'AbC' / 'café' 这种 3-4 字符的串，域设了 maxLength=2 时
// 它们全在域外 → 于是「大小写不敏感」被报成「不可达」（IP032）。
// 那是**假阳性**：A 与 a 明明在域内，这条声明完全可达。
// 一个会误报「你的声明是死的」的工具，比不报更糟 —— 用户会去删一条正确的声明。

import { foldKey, foldSegment } from './fold.mjs';
import { inDomain } from './domain.mjs';
import { codePoints } from './text.mjs';
import { classify } from './chars.mjs';

/**
 * 生成一对「若该维度被实现则应折叠到一起」的候选，且**两个都必须落在域内**。
 * 返回 null 表示这个域里找不到这样的对（此时才真该报 IP032）。
 *
 * 生成策略：先用最短的可能对（长度 1），不行再逐级加长到域的 maxLength。
 */
function caseWitness(domain) {
  for (const [a, b] of [['A', 'a'], ['B', 'b'], ['Z', 'z'], ['K', 'k'], ['Ä', 'ä']]) {
    if (inDomain(domain, a).ok && inDomain(domain, b).ok) return { a, b };
  }
  return null;
}

function normalizationWitness(domain) {
  // é 预组合 vs e + U+0301 组合尖音符
  const pairs = [['\u00e9', 'e\u0301'], ['\u00e8', 'e\u0300'], ['\u00fc', 'u\u0308'], ['\u00c9', 'E\u0301']];
  for (const [a, b] of pairs) {
    if (inDomain(domain, a).ok && inDomain(domain, b).ok) return { a, b };
  }
  return null;
}

function compatNormalizationWitness(domain) {
  // 连字 vs 其兼容分解：ﬁ vs fi
  for (const [a, b] of [['\ufb01', 'fi'], ['\ufb02', 'fl'], ['\ufb00', 'ff']]) {
    if (inDomain(domain, a).ok && inDomain(domain, b).ok) return { a, b };
  }
  return null;
}

function whitespaceWitness(domain) {
  // 找一个域内字符 c，使 "c c" 与 "cc" 都在域内（域须允许空白）
  for (const c of ['a', 'A', 'x', '1']) {
    const a = `${c} ${c}`;
    const b = `${c}${c}`;
    if (inDomain(domain, a).ok && inDomain(domain, b).ok) return { a, b };
  }
  return null;
}

function punctuationWitness(domain) {
  for (const c of ['a', 'A', 'x']) {
    for (const [p, q] of [['-', '.'], ['_', '.'], ['-', '_']]) {
      const a = `${c}${p}${c}`;
      const b = `${c}${q}${c}`;
      if (inDomain(domain, a).ok && inDomain(domain, b).ok) return { a, b };
    }
  }
  return null;
}

function defaultIgnorableWitness(domain) {
  for (const c of ['a', 'A', 'x']) {
    const a = `${c}\u200b${c}`; // ZWSP
    const b = `${c}${c}`;
    if (inDomain(domain, a).ok && inDomain(domain, b).ok) return { a, b };
  }
  return null;
}

function asciiWitness(domain) {
  for (const [a, b] of [['\u00e9', 'e'], ['\u00fc', 'u'], ['\u00f1', 'n']]) {
    if (inDomain(domain, a).ok) return { a, b };
  }
  return null;
}

/**
 * 见证必须能**显示成文字**。
 *
 * 踩过的坑：`compatNormalizationWitness` 找不到域内的连字对时返回 null，
 * 而 IP032 的渲染层读 `u.a` / `u.b` —— 于是屏幕上打出
 * 「域不允许 undefined 这类标识符出现」。那是把「找不到见证」这件事
 * 渲染成了「有一个叫 undefined 的标识符」，用户会以为工具坏了（铁律 16）。
 *
 * 修法：unreachable 记录必须带上**可读的说明**，而不是靠字段恰好存在。
 */
function describeWitnessGap(key, domain) {
  switch (key) {
    case 'compatNormalizationWitness':
    case 'compatNormalizationInsensitive':
      return '域内没有连字（ﬀ/ﬁ 等）与它兼容分解后形成的字符串这一对';
    case 'normalizationInsensitive':
      return '域内没有「预组合字符」与「基字符+组合记号」这一对';
    case 'caseInsensitive':
      return '域内没有大小写不同但同字母的两个字符';
    case 'ignoreWhitespace':
      return '域不允许空白字符出现';
    case 'ignorePunctuation':
      return '域不允许标点字符出现';
    case 'ignoreDefaultIgnorable':
      return '域不允许默认可忽略字符出现';
    case 'asciiOnly':
      return '域内没有非 ASCII 字符';
    default:
      return '域内找不到能触发这个维度的标识符';
  }
}

export const INTENT_WITNESSES = Object.freeze({
  caseInsensitive: { build: caseWitness, label: '大小写' },
  normalizationInsensitive: { build: normalizationWitness, label: '规范化形式' },
  compatNormalizationInsensitive: { build: compatNormalizationWitness, label: '兼容性规范化' },
  ignoreWhitespace: { build: whitespaceWitness, label: '空白' },
  ignorePunctuation: { build: punctuationWitness, label: '标点' },
  ignoreDefaultIgnorable: { build: defaultIgnorableWitness, label: '默认可忽略字符' },
  asciiOnly: { build: asciiWitness, label: 'ASCII 化' },
});

/**
 * 维度蕴含：声明了 key 就**已经**蕴含了列表里的维度。
 *
 * 例：NFKC 的合并力严格强于 NFC —— 声明了 compatNormalizationInsensitive，
 * 再说「未声明 normalizationInsensitive」是假阳性。工具若报这种假阳性，
 * 用户会去补一条本来就成立的声明，然后对整份报告失去信任。
 */
export const INTENT_SUBSUMES = Object.freeze({
  compatNormalizationInsensitive: ['normalizationInsensitive'],
  normalizationInsensitive: [],
  caseInsensitive: [],
  ignoreWhitespace: [],
  ignorePunctuation: [],
  ignoreDefaultIgnorable: [],
  asciiOnly: [],
});

/** 展开蕴含后的声明集合。 */
export function expandDeclared(declaredSet) {
  const out = new Set(declaredSet);
  let changed = true;
  while (changed) {
    changed = false;
    for (const key of [...out]) {
      for (const implied of INTENT_SUBSUMES[key] ?? []) {
        if (!out.has(implied)) { out.add(implied); changed = true; }
      }
    }
  }
  return out;
}

/**
 * 逐意图检查。
 * 返回 { declared, achieved, unreachable, declaredSet } 三个数组 + 声明集合。
 *
 * declared   —— 声明了但实现没做到（IP030）
 * achieved   —— 没声明但实现做到了（IP031），蕴含关系已扣除
 * unreachable—— 声明了但域里找不到能触发它的标识符（IP032）
 *
 * `opts.isExplained(a, b)` 由调用方注入，用于扣除「已被**任何**声明维度解释」的合并。
 *
 * 为什么需要它：完整大小写折叠**按标准就包含**连字（CaseFolding.txt 把
 * FB00–FB06 列为 F 类），所以策略声明了 caseInsensitive 并真做了完整折叠时，
 * `ﬁ` 与 `fi` 合并是**声明过的**行为。若只按「有没有声明 compatNormalization-
 * Insensitive 这个键」判，就会报 IP031 假阳性 —— 用户会去补一条本来就成立的声明，
 * 然后对整份报告失去信任（与 IP032 同一类错误）。
 *
 * 与 IP020 共用同一个「声明能否解释这一对」的定义，是有意的：两处若各写一份，
 * 迟早漂移成「IP020 说已解释、IP031 说未声明」这种自相矛盾的报告。
 * 本项目要求独立的是 **M1 与 M2 两条证据方法**，不是两条规则。
 */
export function checkIntent(spec, opts = {}) {
  const isExplained = opts.isExplained ?? (() => false);
  const declared = [];
  const achieved = [];
  const unreachable = [];
  const declaredSet = new Set(Object.keys(spec.intent).filter((k) => spec.intent[k] === true));
  const effective = expandDeclared(declaredSet);

  for (const key of Object.keys(INTENT_WITNESSES)) {
    const w = INTENT_WITNESSES[key];
    const witness = w.build(spec.domain);
    const isDeclared = declaredSet.has(key);

    if (witness === null) {
      // 域里根本找不到能触发这个维度的标识符。
      // 必须带上可读说明：屏幕上不能出现 "undefined"（铁律 16）。
      if (isDeclared) unreachable.push({ dimension: key, label: w.label, reason: describeWitnessGap(key, spec.domain) });
      continue;
    }
    const { a, b } = witness;
    const keyA = foldKey(spec, a);
    const keyB = foldKey(spec, b);
    const keysEqual = keyA === keyB;

    if (isDeclared) {
      if (!keysEqual) declared.push({ dimension: key, label: w.label, a, b, keyA, keyB });
    } else if (keysEqual && !effective.has(key) && !isExplained(a, b)) {
      // 字段名必须是 dimension 而不是 key：初版写 `{ key, label, a, b, key: keyA }`，
      // `key` 出现两次、后者胜出，于是**维度名被折叠后的键覆盖**。
      // 报告里「未声明但已实现：a」的那个 "a" 就是被覆盖后的键值，
      // 读者会以为工具在说一个叫 "a" 的维度。
      achieved.push({ dimension: key, label: w.label, a, b, key: keyA });
    }
  }

  return { declared, achieved, unreachable, declaredSet };
}

/**
 * asciiOnly 的真实判据：域内候选的键都必须只含 ASCII。
 * 单独一个函数，因为它作用于候选集而不是见证对。
 *
 * 复合键时判的是**每一段**的段键 —— 整串键里含有 U+0000 拼接符，
 * 拿整串去判「是否 ASCII」会命中 U+0000（它是 ASCII 控制字符）之外还
 * 会把拼接符当成内容。段键才是用户与下游系统看到的东西。
 */
export function checkAsciiOnly(spec, candidates) {
  if (spec.intent.asciiOnly !== true) return [];
  const violations = [];
  const seen = new Set();
  for (const id of candidates) {
    const key = foldSegment(spec, id);
    const bad = codePoints(key).filter((ch) => ch.codePointAt(0) > 0x7f);
    if (bad.length) {
      const sig = bad.join('');
      if (seen.has(sig)) continue;
      seen.add(sig);
      violations.push({ id, key, bad: bad.map((c) => classify(c).hex) });
    }
    if (violations.length >= 5) break;
  }
  return violations;
}
