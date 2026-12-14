// identproof · L1 模块：身份键（fold）计算
// import：text / chars（叶子层）
//
// 这是整个项目的**唯一**键计算实现。任何「第二条路径」都不得复制这里的逻辑，
// 否则互证就变成自己和自己比（铁律 110）。

import { codePoints } from './text.mjs';
import { classify, unicodeCaseFold } from './chars.mjs';

/**
 * 策略里的 casefold 步骤 = Unicode 完整大小写折叠。
 * 直接用 chars.mjs 的原语：那是这条 Unicode 标准的定义，
 * 不允许策略层另写一份（另写一份 = 两处会漂移，而漂移会让归因层与实现层
 * 对同一份数据说不同的话）。
 */
export function casefold(s) {
  return unicodeCaseFold(s);
}


/** 删除匹配字符集的字符（charset 模式：字面集合；pattern 模式：正则）。 */
function applyRemove(s, step) {
  if (step.mode === 'charset') {
    const set = new Set(codePoints(step.charset));
    return codePoints(s).filter((ch) => !set.has(ch)).join('');
  }
  const re = new RegExp(step.charset, 'gu');
  return s.replace(re, '');
}

function applyReplace(s, step) {
  if (step.mode === 'charset') {
    const set = new Set(codePoints(step.charset));
    return codePoints(s).map((ch) => (set.has(ch) ? step.to : ch)).join('');
  }
  const re = new RegExp(step.charset, 'gu');
  return s.replace(re, step.to);
}

/** 施加单个步骤。未知 kind 抛错（不静默跳过）。 */
export function applyStep(s, step) {
  switch (step.kind) {
    case 'strip':
      return s.trim();
    case 'trim-ascii':
      return s.replace(/^[\t\n\v\f\r ]+/, '').replace(/[\t\n\v\f\r ]+$/, '');
    case 'normalize':
      return s.normalize(step.form);
    case 'lowercase':
      return s.toLowerCase();
    case 'uppercase':
      return s.toUpperCase();
    case 'casefold':
      return casefold(s);
    case 'remove':
      return applyRemove(s, step);
    case 'replace':
      return applyReplace(s, step);
    case 'limit':
      return codePoints(s).slice(0, step.count).join('');
    default:
      throw new Error(`未知步骤 kind：${step.kind}`);
  }
}

/**
 * 施加整条策略到**一个段**（不切分）。复合键的段级判定全部走这个函数。
 *
 * 为什么必须分开：复合键的域作用于每一段、折叠也作用于每一段，
 * 如果把整串 `shop::Alice` 交给 foldKey，它会切分再拼 —— 那算的是**键**，
 * 不是「段」。「段级单射性」这个概念的论域是段，所以键函数也必须是段函数。
 * 混用两者的后果是把「段」当成「整串」判长度与字符集 → 复合键规格一律空域。
 */
export function foldSegment(spec, segment) {
  let s = segment;
  for (const step of spec.steps) s = applyStep(s, step);
  return s;
}

/**
 * 施加整条策略，得到身份键。
 * 分隔符存在时：对每一段分别施加策略，再用 `\u0000` 拼回
 * （零宽分隔符不会与内容冲突 —— 这个前提由 IP004 守住）。
 */
export function foldKey(spec, identifier) {
  if (spec.separator === null) return foldSegment(spec, identifier);
  return identifier.split(spec.separator).map((part) => foldSegment(spec, part)).join('\u0000');
}

/** 施加 k 次策略（用于幂等性判定）。 */
export function foldKeyTimes(spec, identifier, times) {
  let s = identifier;
  for (let i = 0; i < times; i += 1) s = foldKey(spec, s);
  return s;
}

/**
 * 判断一个步骤序列是否「结构上不可能非幂等」。
 * 这条是**快速通道**：只有当所有步骤都是幂等算子时才能短路；
 * 有任一存疑步骤就必须真跑验证。
 */
const IDEMPOTENT_KINDS = new Set(['strip', 'trim-ascii', 'normalize', 'lowercase', 'uppercase', 'casefold', 'limit']);

export function structurallyIdempotent(steps) {
  return steps.every((s) => IDEMPOTENT_KINDS.has(s.kind));
}

/**
 * 键是否可能是「非法标识符」—— 用于 IP011。
 * 判定用宿主属性，与域校验共用同一套分类（不另写一份）。
 */
export function looksLikeIdentifier(key, separator) {
  const sample = separator === null ? key : key.split('\u0000').join('');
  if (sample === '') return false;
  return classify(sample).ascii || [...sample].every((ch) => !classify(ch).control);
}
