// identproof · L1 模块：规格解析与规范化
// import：errors / text / chars / rules（全部叶子层）
//
// 规格是纯 JSON，禁用任何「期望值」字段 —— 判据只能由执行长出来（家族铁律 63）。

import { SpecError } from './errors.mjs';
import { stableStringify } from './text.mjs';
import { PROFILE_NAMES } from './chars.mjs';

/** 支持的变换步骤。每个步骤必须能在任何宿主上确定复现。 */
export const STEP_KINDS = Object.freeze([
  'strip', // 去首尾空白
  'trim-ascii', // 只去 ASCII 空白（与 strip 区分：后者用宿主的 White_Space）
  'normalize', // NFC / NFD / NFKC / NFKD
  'lowercase', // 简单小写映射
  'uppercase', // 简单大写映射
  'casefold', // 完整大小写折叠（String.prototype.toLowerCase 的完整形式在 JS 里没有，
  //             所以这里用 toLowerCase + 已知例外表实现，见 fold.mjs）
  'remove', // 删除匹配某集合的字符（charset 或 pattern）
  'replace', // 把匹配的字符换成指定串
  'limit', // 截断到前 N 个码点
]);

export const NORMALIZE_FORMS = Object.freeze(['NFC', 'NFD', 'NFKC', 'NFKD']);

export const INTENT_KEYS = Object.freeze([
  'caseInsensitive',
  'normalizationInsensitive',
  'compatNormalizationInsensitive',
  'ignoreWhitespace',
  'ignorePunctuation',
  'ignoreDefaultIgnorable',
  'asciiOnly',
]);

const DEFAULT_DOMAIN = {
  profile: 'xid',
  minLength: 1,
  maxLength: null,
  extraAllowed: [],
  extraDenied: [],
};

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function requireString(v, path) {
  if (typeof v !== 'string') throw new SpecError('必须是字符串', path);
  return v;
}

function requireNonNegativeInt(v, path) {
  if (!Number.isInteger(v) || v < 0) throw new SpecError('必须是非负整数', path);
  return v;
}

/** 解析一个变换步骤。未知 kind 一律抛错，不静默忽略。 */
function parseStep(raw, path) {
  if (!isPlainObject(raw)) throw new SpecError('步骤必须是对象', path);
  const kind = raw.kind;
  if (typeof kind !== 'string') throw new SpecError('步骤缺少 kind', path);
  if (!STEP_KINDS.includes(kind)) {
    throw new SpecError(`未知步骤 kind：${kind}（可用：${STEP_KINDS.join(', ')}）`, `${path}.kind`);
  }
  const step = { kind };
  switch (kind) {
    case 'normalize': {
      const form = raw.form ?? 'NFC';
      if (!NORMALIZE_FORMS.includes(form)) {
        throw new SpecError(`未知规范化形式：${form}（可用：${NORMALIZE_FORMS.join(', ')}）`, `${path}.form`);
      }
      step.form = form;
      break;
    }
    case 'remove': {
      const source = raw.charset ?? raw.pattern;
      if (typeof source !== 'string' || source === '') {
        throw new SpecError('remove 需要非空的 charset 或 pattern', path);
      }
      step.charset = source;
      step.mode = raw.charset !== undefined ? 'charset' : 'pattern';
      break;
    }
    case 'replace': {
      const source = raw.charset ?? raw.pattern;
      if (typeof source !== 'string' || source === '') {
        throw new SpecError('replace 需要非空的 charset 或 pattern', path);
      }
      step.charset = source;
      step.mode = raw.charset !== undefined ? 'charset' : 'pattern';
      step.to = requireString(raw.to ?? '', `${path}.to`);
      break;
    }
    case 'limit': {
      step.count = requireNonNegativeInt(raw.count, `${path}.count`);
      break;
    }
    default:
      break;
  }
  return step;
}

/** 解析声明域。 */
function parseDomain(raw, path) {
  if (raw === undefined) return { ...DEFAULT_DOMAIN };
  if (!isPlainObject(raw)) throw new SpecError('domain 必须是对象', path);
  const profile = raw.profile ?? DEFAULT_DOMAIN.profile;
  if (!PROFILE_NAMES.includes(profile)) {
    throw new SpecError(`未知域 profile：${profile}（可用：${PROFILE_NAMES.join(', ')}）`, `${path}.profile`);
  }
  const minLength = raw.minLength === undefined ? DEFAULT_DOMAIN.minLength : requireNonNegativeInt(raw.minLength, `${path}.minLength`);
  let maxLength = DEFAULT_DOMAIN.maxLength;
  if (raw.maxLength !== undefined && raw.maxLength !== null) {
    maxLength = requireNonNegativeInt(raw.maxLength, `${path}.maxLength`);
  }
  if (maxLength !== null && maxLength < minLength) {
    throw new SpecError('maxLength 不能小于 minLength', path);
  }
  const extraAllowed = raw.extraAllowed === undefined ? [] : requireStringArray(raw.extraAllowed, `${path}.extraAllowed`);
  const extraDenied = raw.extraDenied === undefined ? [] : requireStringArray(raw.extraDenied, `${path}.extraDenied`);
  // 分隔符挂进 domain：inDomain 要按段判定，而 domain 是唯一被传进域判定的对象。
  // 复制一份而不是引用，避免解析结果里两个字段共享同一可变值。
  const separator = raw.separator === undefined ? null : requireString(raw.separator, `${path}.separator`);
  return { profile, minLength, maxLength, extraAllowed, extraDenied, separator };
}

function requireStringArray(v, path) {
  if (!Array.isArray(v)) throw new SpecError('必须是数组', path);
  return v.map((s, i) => requireString(s, `${path}[${i}]`));
}

/** 解析声明意图（下游系统会按它去重，所以它与实现必须一致）。 */
function parseIntent(raw, path) {
  if (raw === undefined) return {};
  if (!isPlainObject(raw)) throw new SpecError('intent 必须是对象', path);
  const intent = {};
  for (const key of Object.keys(raw)) {
    if (!INTENT_KEYS.includes(key)) {
      throw new SpecError(`未知意图键：${key}（可用：${INTENT_KEYS.join(', ')}）`, `${path}.${key}`);
    }
    if (typeof raw[key] !== 'boolean') throw new SpecError('意图值必须是布尔', `${path}.${key}`);
    intent[key] = raw[key];
  }
  return intent;
}

/**
 * 解析整份规格。
 * 返回规范化后的对象；任何未知字段都会抛错（静默忽略未知字段 = 用户的意图被丢掉）。
 */
export function parseSpec(raw) {
  if (!isPlainObject(raw)) throw new SpecError('规格必须是 JSON 对象', '$');
  const known = new Set(['name', 'description', 'domain', 'steps', 'intent', 'separator']);
  for (const key of Object.keys(raw)) {
    if (!known.has(key)) throw new SpecError(`未知规格字段：${key}（可用：${[...known].join(', ')}）`, `$.${key}`);
  }
  const name = raw.name === undefined ? 'unnamed' : requireString(raw.name, '$.name');
  const description = raw.description === undefined ? '' : requireString(raw.description, '$.description');
  const separator = raw.separator === undefined ? null : requireString(raw.separator, '$.separator');
  const steps = raw.steps === undefined ? [] : (() => {
    if (!Array.isArray(raw.steps)) throw new SpecError('steps 必须是数组', '$.steps');
    return raw.steps.map((s, i) => parseStep(s, `$.steps[${i}]`));
  })();
  const domain = parseDomain(raw.domain, '$.domain');
  // 顶层 separator 是权威；同时镜像进 domain，供 inDomain 做段级判定。
  // 两处不一致会让「域判定」与「键计算」对同一份规格用不同的切分规则。
  domain.separator = separator;
  return {
    name,
    description,
    separator,
    domain,
    steps,
    intent: parseIntent(raw.intent, '$.intent'),
  };
}

/** 域的稳定指纹（用于比较两个规格是不是同一个域）。分隔符改变段语义，所以必须算进域指纹。 */
export function domainFingerprint(domain) {
  return stableStringify({
    profile: domain.profile,
    minLength: domain.minLength,
    maxLength: domain.maxLength,
    extraAllowed: [...domain.extraAllowed].sort(),
    extraDenied: [...domain.extraDenied].sort(),
    separator: domain.separator ?? null,
  });
}
/** 策略（步骤序列 + 分隔符）的稳定指纹。不含 name / description / 时间戳。 */
export function policyFingerprint(spec) {
  return stableStringify({ steps: spec.steps, separator: spec.separator });
}

/** 整份规格的指纹（含域与意图），用于 baseline 绑定。 */
export function specFingerprint(spec) {
  return stableStringify({
    domain: domainFingerprint(spec.domain),
    policy: policyFingerprint(spec),
    intent: spec.intent,
  });
}

/** 可读的策略描述，用于报告头部。 */
export function describePolicy(spec) {
  const parts = spec.steps.map((s) => {
    switch (s.kind) {
      case 'normalize': return `normalize(${s.form})`;
      case 'remove': return `remove(${s.mode === 'charset' ? JSON.stringify(s.charset) : `/${s.charset}/`})`;
      case 'replace': return `replace(${s.mode === 'charset' ? JSON.stringify(s.charset) : `/${s.charset}/`} → ${JSON.stringify(s.to)})`;
      case 'limit': return `limit(${s.count})`;
      default: return s.kind;
    }
  });
  if (spec.separator !== null) parts.push(`split(${JSON.stringify(spec.separator)})`);
  return parts.length ? parts.join(' → ') : '（恒等：无任何步骤）';
}
