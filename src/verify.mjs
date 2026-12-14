// identproof · L3 模块：核心验证流程
// import：enumerate / attribute / intent / domain / fold / spec / rules / verdict / text / chars
//
// 三条义务：
//   O1 幂等性   —— 策略作用两次 == 作用一次，且键仍在域内
//   O2 域内单射 —— 域内两个不同标识符不会落到同一把键（**归因后**仍解释不了）
//   O3 意图一致 —— 声明的合并维度与实现的合并维度一致
//
// 证据模型（本项目的核心）：
//   M1 穷举     —— 域可穷举且规模在预算内时给出**完整**结论；否则明确不可用。
//   M2 结构推导 —— 从折叠函数构造见证，永远可用、每个见证被重新验证（sound），
//                  但不保证完整。
//   「没找到碰撞」只在 M1 完整时才算证明；M2 只能提供「这里有一个」，
//   不能提供「没有」。这两件事在报告里必须分开（铁律 95）。

import {
  enumerateAll, structuralWitnesses, pairsToCollisions, groupByKey,
  checkIdempotence, checkFixedPoint, crossCheck, minimizePair, nearCollisions,
  exhaustiveFeasible, DEFAULT_BUDGET, splitSegments, separatorConflict,
} from './enumerate.mjs';
import { attributeCollisions, attributeCollision, minimizeUndeclared, mergeClasses } from './attribute.mjs';
import { checkIntent, checkAsciiOnly } from './intent.mjs';
import { inDomain, isBounded, domainSize, allowedCharSet } from './domain.mjs';
import { foldKey, foldSegment } from './fold.mjs';
import { describePolicy } from './spec.mjs';
import { RULES, SEVERITY, LAYERS, VERDICTS } from './rules.mjs';
import { makeFinding, synthesize, worstVerdict } from './verdict.mjs';
import { stableStringify, fingerprint, hex, codePoints } from './text.mjs';
import { UNICODE_VERSION, classify } from './chars.mjs';

function rule(code) {
  const r = RULES.find((x) => x.code === code);
  if (!r) throw new Error(`未知规则码 ${code}`);
  return r;
}

function finding(code, message, evidence) {
  const r = rule(code);
  return makeFinding(code, { severity: r.severity, layer: r.layer, message, evidence });
}

/**
 * 主验证流程。
 * opts.budget 控制枚举上限；opts.sample 控制近似碰撞的样本数。
 */
export function verify(spec, opts = {}) {
  const budget = opts.budget ?? DEFAULT_BUDGET;
  const findings = [];
  const bounded = isBounded(spec.domain);
  const size = domainSize(spec.domain);
  const feasible = exhaustiveFeasible(spec.domain, budget);

  // ---- 域层：先判域能不能穷举（IP001/IP002），后面的结论都建立在它之上 ----
  //
  // 复合键（separator ≠ null）时，域作用于**每一段**，枚举出来的候选是段候选。
  // 依据一条可证明的归约定理：
  //   foldKey(a₁::a₂) = foldKey(a₁)\u0000foldKey(a₂)
  // （分隔符被换成 U+0000 拼接，而 U+0000 不在任何段的字符集里）
  // 于是「复合键有碰撞」⟺「某一段有碰撞」，不需要枚举组合。
  // 该定理的**前提**由 IP003/IP004 两条规则守住；前提破了就整条降级。
  const composite = spec.separator !== null;
  const sepConflict = separatorConflict(spec);

  if (sepConflict.conflict) {
    findings.push(finding('IP003', `分隔符 ${JSON.stringify(spec.separator)} 的字符 ${sepConflict.chars.map((c) => classify(c).hex).join('、')} 在域内合法：复合键的段边界没有定义，「段级单射 ⟺ 复合键单射」的归约前提不成立。`, {
      separator: spec.separator,
      conflictingChars: sepConflict.chars.map((c) => classify(c).hex),
      profile: spec.domain.profile,
    }));
  }

  const sentinelConflict = inDomain(spec.domain, '\u0000').ok
    || (spec.domain.extraAllowed.length > 0 && codePoints(spec.domain.extraAllowed.join('')).includes('\u0000'));
  if (composite && sentinelConflict) {
    findings.push(finding('IP004', `域允许 U+0000 出现，而键正是用 U+0000 拼接各段：段边界与内容边界无法区分，两把不同的复合键可能算出同一个字符串。`, {
      profile: spec.domain.profile,
      sentinel: 'U+0000',
    }));
  }

  const m1 = enumerateAll(spec, { budget });
  const m1Complete = m1.complete && !sepConflict.conflict;

  if (m1Complete && m1.candidates.length === 0) {
    findings.push(finding('IP002', '声明域内没有任何合法标识符：单射性「对所有元素成立」是真空真，不能给绿灯。', {
      profile: spec.domain.profile,
      minLength: spec.domain.minLength,
      maxLength: spec.domain.maxLength,
    }));
  }
  if (!bounded) {
    findings.push(finding('IP001', `声明域不可穷举（profile=${spec.domain.profile}${spec.domain.maxLength === null ? '，无长度上限' : ''}）：域内单射性只能弃权。`, {
      profile: spec.domain.profile,
      maxLength: spec.domain.maxLength,
    }));
  }

  // ---- M2：结构化见证（永远可用）----
  const m2 = structuralWitnesses(spec, { budget });
  const collisionsM2 = pairsToCollisions(m2.pairs);

  // ---- M1：完整枚举（可行时）----
  const collisionsM1 = m1Complete ? groupByKey(spec, m1.candidates).collisions : [];
  const xcheck = crossCheck(collisionsM1, collisionsM2, { m1Complete });

  // 幂等性与固定点：M1 可用时用全集，否则用 M2 见证 + 一个基础候选集
  const baseCandidates = m1Complete
    ? m1.candidates
    : [...new Set([...m2.pairs.flatMap((p) => [p.a, p.b]), ...smallBaseSample(spec)])];

  const idem = checkIdempotence(spec, baseCandidates);
  const seenIdem = new Set();
  for (const v of idem.violations) {
    const sig = `${v.id}\u0001${v.once}\u0001${v.twice}`;
    if (seenIdem.has(sig)) continue;
    seenIdem.add(sig);
    if (seenIdem.size > 5) break;
    findings.push(finding('IP010', `策略不幂等：${JSON.stringify(v.id)} 作用一次得到 ${JSON.stringify(v.once)}，作用两次得到 ${JSON.stringify(v.twice)}。`, {
      id: v.id, once: v.once, twice: v.twice,
    }));
  }

  const fixed = checkFixedPoint(spec, baseCandidates, inDomain);
  const seenFixed = new Set();
  for (const e of fixed.escapes) {
    if (seenFixed.size >= 5) break;
    // 归因：同一个「原因」只报一次，否则 5 条用例全是同一句话
    const sig = e.reasons.join('|');
    if (seenFixed.has(sig)) continue;
    seenFixed.add(sig);
    findings.push(finding('IP011', `策略把合法标识符 ${JSON.stringify(e.id)} 映到域外（键 ${JSON.stringify(e.key)}）：${e.reasons[0]}。`, {
      id: e.id, key: e.key, reasons: e.reasons,
    }));
  }

  // ---- 义务 O2：域内单射性（先归因，再最小化）----
  const allCollisions = m1Complete ? collisionsM1 : collisionsM2;
  const attribution = attributeCollisions(spec, allCollisions);
  const unexplained = attribution.undeclared;

  const minimized = minimizeUndeclared(spec, unexplained, minimizePair);
  for (const m of minimized) {
    // 复合键：把段级反例提升成**用户能直接粘贴**的复合标识符。
    // 归约定理说段级碰撞必然提升为复合键碰撞，这里把它显式构造出来并再验证一次
    // ——「定理说成立」与「这一对真的共用键」是两件事，后者才是交付物。
    const lifted = composite ? liftToComposite(spec, m) : null;
    findings.push(finding('IP020', `未声明的键碰撞：${JSON.stringify(m.left)} 与 ${JSON.stringify(m.right)} 折叠成同一把键 ${JSON.stringify(m.key)}，而声明的合并维度解释不了这个差异。${lifted ? `复合键实例：${JSON.stringify(lifted.a)} 与 ${JSON.stringify(lifted.b)}。` : ''}`, {
      left: m.left, right: m.right, key: m.key,
      leftHex: codePoints(m.left).map(hex), rightHex: codePoints(m.right).map(hex),
      original: m.original,
      composite: lifted,
    }));
    if (m.left.length !== m.right.length) {
      const longer = m.left.length > m.right.length ? m.left : m.right;
      const shorter = m.left.length > m.right.length ? m.right : m.left;
      if (isSubsequence(shorter, longer)) {
        findings.push(finding('IP021', `删除类变换造成碰撞：${JSON.stringify(shorter)} 是 ${JSON.stringify(longer)} 删掉字符后的结果，两者共用键 ${JSON.stringify(m.key)}。`, {
          shorter, longer, key: m.key,
        }));
      }
    }
  }
  if (minimized.length > 0) {
    const shortest = minimized.reduce((acc, m) => (codePoints(m.left).length + codePoints(m.right).length < codePoints(acc.left).length + codePoints(acc.right).length ? m : acc), minimized[0]);
    findings.push(finding('IP041', `已把 ${minimized.length} 组未声明碰撞最小化，最短反例 ${codePoints(shortest.left).length}+${codePoints(shortest.right).length} 个码点。`, {
      count: minimized.length, shortest: { left: shortest.left, right: shortest.right, key: shortest.key },
    }));
  }

  // 近似碰撞只在未解释的候选上找
  const near = nearCollisions(spec, m1Complete ? m1.candidates : m2.pairs.flatMap((p) => [p.a, p.b]), opts.sample ?? 300)
    .filter((n) => !attributeCollision(spec, n.a, n.b).explained);
  for (const n of near.slice(0, 3)) {
    findings.push(finding('IP022', `近似碰撞：${JSON.stringify(n.a)} 与 ${JSON.stringify(n.b)} 的键只差一个易误输入字符 ${n.inserted}。`, n));
  }

  // ---- 义务 O3：意图一致性 ----
  // 注入「声明维度能否解释这一对」的判据：与 IP020 的归因共用同一定义，
  // 否则两处会漂移成自相矛盾的报告（见 intent.mjs 的说明）。
  const intentCheck = checkIntent(spec, {
    isExplained: (a, b) => attributeCollision(spec, a, b).explained,
  });
  for (const d of intentCheck.declared) {
    findings.push(finding('IP030', `声明「${d.label}不敏感」，但 ${JSON.stringify(d.a)} 与 ${JSON.stringify(d.b)} 的键不同（${JSON.stringify(d.keyA)} vs ${JSON.stringify(d.keyB)}）：声明与实现相反。`, d));
  }
  for (const a of intentCheck.achieved) {
    findings.push(finding('IP031', `未声明「${a.label}不敏感」，但策略把 ${JSON.stringify(a.a)} 与 ${JSON.stringify(a.b)} 合并成同一把键 ${JSON.stringify(a.key)}：用户以为不同，系统当同一个。`, a));
  }
  for (const u of intentCheck.unreachable) {
    findings.push(finding('IP032', `声明「${u.label}不敏感」，但这条声明永远不会被触发：${u.reason}。永不触发的规则比没有规则更糟 —— 它让人以为已经防住了。`, u));
  }
  const asciiViolations = checkAsciiOnly(spec, m1Complete ? m1.candidates : baseCandidates);
  for (const v of asciiViolations.slice(0, 3)) {
    findings.push(finding('IP030', `声明 asciiOnly，但键 ${JSON.stringify(v.key)} 含非 ASCII 码点 ${v.bad.join('、')}。`, v));
  }

  // ---- 证据层：两方法不一致 ----
  if (!xcheck.agree) {
    findings.push(finding('IP040', `两条独立方法不一致：结构推导报告了 ${xcheck.onlyInM2.length} 对碰撞，而完整枚举里没有。不一致时不挑一边信。`, {
      onlyInM2: xcheck.onlyInM2.slice(0, 5),
      pairCountM1: xcheck.pairCountM1,
      pairCountM2: xcheck.pairCountM2,
    }));
  }
  // 前提被破时 IP042 是冗余的：IP003/IP004 已经说明了「为什么枚举不可用」，
  // 再报一条「没找到碰撞但枚举不可用」会让读者以为有两个独立问题（铁律 4）。
  if (!m1Complete && !sepConflict.conflict && unexplained.length === 0) {
    findings.push(finding('IP042', `域内未找到未声明碰撞，但完整枚举不可用（${enumerationGap(spec, feasible, m1, sepConflict)}）：这是「没找到」而不是「不存在」。`, {
      reason: enumerationGap(spec, feasible, m1, sepConflict),
      structuralPairs: m2.pairs.length,
    }));
  }

  // ---- 合成结论 ----
  const evidenceComplete = m1Complete && xcheck.agree && (m1.candidates.length > 0 || !m1Complete === false);
  const o1 = (idem.violations.length > 0 || fixed.escapes.length > 0)
    ? VERDICTS.unsound
    : (m1Complete ? VERDICTS.sound : VERDICTS.unproven);
  const o2 = unexplained.length > 0
    ? VERDICTS.unsound
    : (m1Complete && xcheck.agree ? VERDICTS.sound : VERDICTS.unproven);
  const o3 = (intentCheck.declared.length > 0 || intentCheck.achieved.length > 0 || asciiViolations.length > 0)
    ? VERDICTS.unsound
    : (intentCheck.unreachable.length > 0 ? VERDICTS.unproven : VERDICTS.sound);

  const verdict = synthesize({ findings, evidenceComplete, obligationVerdicts: [o1, o2, o3] });

  return {
    verdict,
    obligations: { idempotence: o1, injectivity: o2, intent: o3 },
    findings,
    evidence: {
      bounded,
      evidenceComplete,
      completeEnumeration: m1Complete,
      completeReason: m1Complete ? null : (feasible.reason ?? m1.reason),
      unicodeVersion: UNICODE_VERSION,
      domain: {
        profile: spec.domain.profile,
        minLength: spec.domain.minLength,
        maxLength: spec.domain.maxLength,
        separator: spec.domain.separator ?? null,
        size: size ? size.total.toString() : null,
        startCount: size ? size.startCount : null,
        continueCount: size ? size.continueCount : null,
      },
      enumeration: {
        m1Count: m1.candidates.length,
        m1Complete,
        m1Reason: m1.reason,
        m2Pairs: m2.pairs.length,
        m2Reason: m2.reason,
        groupCount: m1Complete ? groupByKey(spec, m1.candidates).groupCount : null,
        collisionsM1: collisionsM1.length,
        collisionsM2: collisionsM2.length,
        pairCountM1: xcheck.pairCountM1,
        pairCountM2: xcheck.pairCountM2,
        crossCheckInconclusive: xcheck.inconclusive,
      },
      attribution: {
        declaredPairs: attribution.declared.length,
        undeclaredPairs: attribution.undeclared.length,
        mergeClasses: mergeClasses(spec, allCollisions),
      },
      intent: {
        declared: [...intentCheck.declaredSet].sort(),
        achieved: intentCheck.achieved.map((a) => a.dimension).sort(),
        unreachable: intentCheck.unreachable.map((u) => u.dimension).sort(),
      },
    },
    minimized,
    spec: { name: spec.name, description: spec.description, policy: describePolicy(spec) },
    fingerprint: fingerprint(stableStringify({
      domain: spec.domain, steps: spec.steps, separator: spec.separator, intent: spec.intent,
    })),
  };
}

/**
 * 枚举为什么不可用 —— 屏幕上的原因必须是真原因（铁律 16）。
 *
 * 旧版写 `feasible.reason ?? m1.reason`：域其实可穷举、只是归约前提被 IP003 破了时，
 * 两个 reason 都是 null，屏幕上就打出「完整枚举不可用（null）」——
 * 那让用户以为工具坏了，而真实原因是「分隔符在域内，段边界没定义」。
 */
function enumerationGap(spec, feasible, m1, sepConflict) {
  if (sepConflict.conflict) {
    return `分隔符 ${JSON.stringify(spec.separator)} 在域内合法，段边界未定义（见 IP003），段级单射无法提升为复合键单射`;
  }
  return feasible.reason ?? m1.reason ?? '未知原因';
}

/** M1 不可用时，取一小撮代表候选（用于幂等性/固定点检查）。 */
function smallBaseSample(spec) {
  const out = [];
  const seeds = ['a', 'A', 'z', 'Z', '0', '_', '-', '.', ' ', '\u00e9', 'e\u0301', '\u00df', '\u0130', '\u200b'];
  for (const s of seeds) if (inDomain(spec.domain, s).ok) out.push(s);
  return out;
}

/**
 * 把段级反例提升成复合键实例。
 *
 * 归约定理给出存在性，但用户要的是**能粘贴的东西**。构造方式：
 * 把两个段放在同一个位置，其余位置填同一个「垫片」段，
 * 于是两把复合键只有那一段不同 —— 而折叠后它们相等。
 * 构造完必须**再 fold 一次验证**：定理说成立，与这一对真的共用键，是两件事。
 *
 * 垫片段必须**本身不是碰撞对**，否则构造出来的实例可能把两个段都换了，
 * 用户看到的 `A::a` vs `A-::b` 里有两处差异，无法判断哪一处是原因。
 * 返回 null 表示垫片段凑不出来（域太窄），此时只报段级反例，不编造复合实例。
 */
function liftToComposite(spec, m) {
  const segs = splitSegments(spec, m.left);
  if (segs.length !== 1) return null; // 段级反例必须本身就是单段
  for (const pad of padCandidates(spec)) {
    if (foldSegment(spec, pad) === foldSegment(spec, m.left)) continue; // 垫片不得与左段同键
    if (foldSegment(spec, pad) === foldSegment(spec, m.right)) continue;
    const a = [m.left, pad].join(spec.separator);
    const b = [m.right, pad].join(spec.separator);
    if (a === b) continue;
    if (foldKey(spec, a) !== foldKey(spec, b)) continue; // 提升后必须真的共用键
    return { a, b, key: foldKey(spec, a), pad };
  }
  return null;
}

/**
 * 垫片段候选：域内最短的合法段。
 *
 * 初版是一个写死的短表（a/A/x/z/0/_/1）。域一旦收窄（例如只剩 {a,b,-}），
 * 表里没有一个字符在域内，`liftToComposite` 就永远返回 null ——
 * 屏幕上明明报了段级碰撞，却给不出复合实例。这不是「域太窄凑不出来」，
 * 是候选表没跟着域走。所以候选必须从**域本身**长出来。
 */
function padCandidates(spec) {
  const out = [];
  const seen = new Set();
  const push = (s) => {
    if (s === '' || seen.has(s)) return;
    if (!inDomain(spec.domain, s).ok) return;
    seen.add(s);
    out.push(s);
  };
  for (const s of ['a', 'A', 'x', 'z', '0', '_', '1']) push(s);
  const startSet = allowedCharSet(spec.domain, 'start') ?? [];
  for (const ch of startSet) {
    if (out.length >= 16) break;
    push(ch);
  }
  return out;
}

function isSubsequence(shorter, longer) {
  let i = 0;
  for (const ch of longer) {
    if (i < shorter.length && shorter[i] === ch) i += 1;
  }
  return i === shorter.length;
}

export { VERDICTS, SEVERITY, LAYERS, worstVerdict };
