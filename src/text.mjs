// identproof · L0 叶子模块：码点级文本工具
// 本模块不 import 任何内部模块。
//
// 铁律：所有位置一律用「UTF-16 码元下标」（与 JS 字符串索引一致），
// 因为策略管道作用于 JS 字符串。码点下标只在展示层转换。

/** 把字符串切成码点数组（代理对算一个元素）。 */
export function codePoints(s) {
  return [...s];
}

/**
 * 码点数组 → 字符串。
 *
 * 接受两种输入，因为「码点数组」在两种场景下含义不同，而这个函数名两者都叫得出：
 *   · 数字数组（真·码点值）：String.fromCodePoint 逐个数转字符
 *   · 字符串数组（`[...s]` 的结果）：直接拼接
 * 踩过的坑：只写 `arr.join('')` 时，数字数组会按十进制字面量拼成 `"97"`，
 * 于是 'A' 折叠后变成 "97"（看起来像数字，实际是十进制字符串）——
 * 静默产出错误答案，没有任何报错。
 */
export function fromCodePoints(arr) {
  if (arr.length === 0) return '';
  if (typeof arr[0] === 'number') {
    let out = '';
    for (const cp of arr) out += String.fromCodePoint(cp);
    return out;
  }
  return arr.join('');
}

/** 单个码点的十六进制表示：U+XXXX（补充平面用 5-6 位）。 */
export function hex(cp) {
  return 'U+' + cp.codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
}

/** 一段文本的码点列表表示。 */
export function hexList(s) {
  return codePoints(s).map(hex);
}

/** 是否为代理对的低位码元（说明前一位是高位，索引落在码点中间）。 */
function isLowSurrogate(ch) {
  const c = ch.charCodeAt(0);
  return c >= 0xdc00 && c <= 0xdfff;
}

/** 码元下标 → 码点下标。落在代理对中间时向下取整到该码点起点。 */
export function toCodePointIndex(s, utf16Index) {
  let cpIndex = 0;
  let i = 0;
  while (i < utf16Index && i < s.length) {
    const size = s.codePointAt(i) > 0xffff ? 2 : 1;
    i += size;
    cpIndex += 1;
  }
  return cpIndex;
}

/**
 * 首个差异位置。返回 { index, a, b } 或 null（完全相同）。
 * index 是「码元下标」，同时给出码点下标便于人类阅读。
 */
export function firstDifference(a, b) {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i += 1;
  if (i === n && a.length === b.length) return null;
  // 若落在代理对中间，回退到码点起点，避免把半个字符报给用户
  let idx = i;
  while (idx > 0 && isLowSurrogate(a[idx] ?? '')) idx -= 1;
  return {
    index: idx,
    utf16Index: idx,
    codePointIndex: toCodePointIndex(a, idx),
    a: a.slice(idx, idx + 2) || null,
    b: b.slice(idx, idx + 2) || null,
    aHex: a.slice(idx, idx + 2) ? hex(a.slice(idx, idx + 2).charAt(0)) : null,
    bHex: b.slice(idx, idx + 2) ? hex(b.slice(idx, idx + 2).charAt(0)) : null,
  };
}

/** 渲染一个字符为可读形式：可见 ASCII 原样，其余给 U+XXXX 与名称提示。 */
export function renderChar(ch) {
  if (ch === '') return '（空）';
  const cp = ch.codePointAt(0);
  if (cp === 0x20) return '␠ U+0020';
  if (cp >= 0x21 && cp <= 0x7e) return `${ch} U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
  return hex(ch);
}

/** 稳定序列化：对象键排序后 JSON。用于所有指纹/比较。 */
export function stableStringify(value) {
  return JSON.stringify(sortValue(value));
}

function sortValue(value) {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = sortValue(value[key]);
    return out;
  }
  return value;
}

/** 简单确定性哈希（FNV-1a 64 位，十六进制）。不用于安全，只用于指纹。 */
export function fingerprint(text) {
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < text.length; i += 1) {
    h ^= BigInt(text.charCodeAt(i));
    h = (h * prime) & mask;
  }
  return h.toString(16).padStart(16, '0');
}
