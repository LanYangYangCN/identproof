// identproof · 公开 API
// 唯一的对外入口。所有导出都必须在这里出现，否则外部用不了。

export { parseSpec, describePolicy, domainFingerprint, policyFingerprint, specFingerprint, STEP_KINDS, NORMALIZE_FORMS, INTENT_KEYS } from './spec.mjs';
export { verify } from './verify.mjs';
export { compareSpecs, verdictDelta, renderComparison, deltaLabel } from './compare.mjs';
export {
  renderReport, renderJson, renderRules, renderRuleDetail,
  verdictLabel, severityLabel, layerLabel,
  VERDICT_LABELS, VERDICT_EXPLANATIONS, SEVERITY_LABELS, LAYER_LABELS,
} from './report.mjs';
export { run, parseArgs, USAGE } from './cli.mjs';
export { foldKey, foldKeyTimes, foldSegment, applyStep, casefold, structurallyIdempotent, looksLikeIdentifier } from './fold.mjs';
export {
  enumerateAll, structuralWitnesses, pairsToCollisions, groupByKey,
  checkIdempotence, checkFixedPoint, crossCheck, minimizePair, nearCollisions,
  exhaustiveFeasible, DEFAULT_BUDGET, splitSegments, compositeInDomain, separatorConflict,
} from './enumerate.mjs';
export {
  attributeCollision, attributeCollisions, mergeClasses, minimizeUndeclared,
  DIMENSION_RESOLVERS,
} from './attribute.mjs';
export { checkIntent, checkAsciiOnly, INTENT_WITNESSES, INTENT_SUBSUMES, expandDeclared } from './intent.mjs';
export { inDomain, isBounded, allowedCharSet, domainSize } from './domain.mjs';
export {
  classify, scriptOf, scriptsOf, charInProfile, rejectReason,
  PROFILE_NAMES, UNICODE_VERSION, unicodeCaseFold, caseFoldUpper,
} from './chars.mjs';
export { CASEFOLD_SINGLE, CASEFOLD_FULL, CASEFOLD_SOURCE_VERSION } from './casefold-data.mjs';
export { codePoints, fromCodePoints, hex, hexList, firstDifference, renderChar, stableStringify, fingerprint, toCodePointIndex } from './text.mjs';
export { makeFinding, synthesize, worstVerdict } from './verdict.mjs';
export { RULES, RULE_CODES, ruleByCode, SEVERITY, LAYERS, VERDICTS } from './rules.mjs';
export { SpecError, UsageError, EXIT_CODES, exitCodeForVerdict } from './errors.mjs';
export { VERSION } from './version.mjs';
