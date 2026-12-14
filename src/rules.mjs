// identproof · L0 叶子模块：规则表
// 本模块不 import 任何内部模块。
//
// 每条规则都必须有 `witness` 字段：一条能真实触发它的夹具名，
// 或显式写 `mutation:<id>` 表示只靠变异测试触发（铁律 24 / 96）。
// scripts/check-rules-sync.mjs 会拿 witness 去**实跑**，断言 code 真的出现在 findings 里。

export const SEVERITY = Object.freeze({
  error: 'error',
  warn: 'warn',
  info: 'info',
});

export const LAYERS = Object.freeze({
  idempotence: 'idempotence',
  injectivity: 'injectivity',
  intent: 'intent',
  domain: 'domain',
  evidence: 'evidence',
});

/**
 * 规则编号按**因果顺序**排，不按发现顺序（铁律 20：第一个问题的位置就是归因）。
 * IP001 域不可判定 → 后面所有结论都不成立，所以它排第一。
 */
export const RULES = Object.freeze([
  {
    code: 'IP001',
    layer: LAYERS.domain,
    severity: SEVERITY.info,
    title: '声明域不可穷举',
    detail: '域被声明为无界（profile=any 且无长度上限）时，域内单射性只能弃权，不能报成立。',
    witness: 'unbounded-domain',
  },
  {
    code: 'IP002',
    layer: LAYERS.domain,
    severity: SEVERITY.error,
    title: '声明域为空',
    detail: '域内没有任何合法标识符时，单射性「对所有元素成立」是真空真（vacuously true）。空输入必须弃权，不能给绿灯。',
    witness: 'empty-domain',
  },
  {
    code: 'IP003',
    layer: LAYERS.domain,
    severity: SEVERITY.error,
    title: '复合键分隔符与域冲突',
    detail: '域允许分隔符的组成字符出现，于是「一段」这个概念本身没定义：`a::b` 既可能是一段、也可能是两段。段级单射性到复合键单射性的归约前提不成立，此时任何「复合键安全」的结论都无效。',
    witness: 'separator-in-domain',
  },
  {
    code: 'IP004',
    layer: LAYERS.domain,
    severity: SEVERITY.error,
    title: '域允许键拼接哨兵',
    detail: '键由各段用 U+0000 拼成，而域允许 U+0000 出现。段边界与内容边界无法区分，`a\\u0000b` 与 `a::b` 会算出同一把键。',
    witness: 'sentinel-in-domain',
  },
  {
    code: 'IP010',
    layer: LAYERS.idempotence,
    severity: SEVERITY.error,
    title: '策略不幂等',
    detail: '对某个合法标识符施加两次策略，结果与施加一次不同。重复规范化、二次折叠会持续改写键，同一份输入在不同调用轮次得到不同键。',
    witness: 'non-idempotent-replace',
  },
  {
    code: 'IP011',
    layer: LAYERS.idempotence,
    severity: SEVERITY.error,
    title: '策略无固定点',
    detail: '策略把一个合法标识符映到域外。键不再是合法标识符，后续任何依赖「键也是标识符」的环节都会失效。',
    witness: 'folds-out-of-domain',
  },
  {
    code: 'IP020',
    layer: LAYERS.injectivity,
    severity: SEVERITY.error,
    title: '域内键碰撞',
    detail: '两个不同的合法标识符折叠成同一把键。这是「注册 A 却能登录 B」这类账号接管的根因。',
    witness: 'casefold-collision',
  },
  {
    code: 'IP021',
    layer: LAYERS.injectivity,
    severity: SEVERITY.error,
    title: '删除类变换造成碰撞',
    detail: '策略里的删除/替换步骤让两个长度不同的标识符落到同一把键。删除比折叠危险：它把「不同长度」也抹平了。',
    witness: 'strip-collision',
  },
  {
    code: 'IP022',
    layer: LAYERS.injectivity,
    severity: SEVERITY.warn,
    title: '近似碰撞（差一个码点）',
    detail: '两个合法标识符的键只差一个码点。它不一定是缺陷，但值得复核：这类对在人工评审里几乎看不出来。',
    witness: 'near-collision',
  },
  {
    code: 'IP030',
    layer: LAYERS.intent,
    severity: SEVERITY.error,
    title: '声明的合并维度未实现',
    detail: '规格声明「大小写不敏感」，但策略里没有折叠步骤 —— 声明与实现相反。声明是给人和下游系统看的，不一致会让下游按错误假设去重。',
    witness: 'declared-case-insensitive',
  },
  {
    code: 'IP031',
    layer: LAYERS.intent,
    severity: SEVERITY.error,
    title: '未声明的维度被合并',
    detail: '规格没声明「大小写不敏感」，策略却折叠了大小写 —— 用户以为两个标识符不同，系统却把它们当同一个。方向与 IP030 相反，同样致命。',
    witness: 'undeclared-case-fold',
  },
  {
    code: 'IP032',
    layer: LAYERS.intent,
    severity: SEVERITY.warn,
    title: '声明了不可达的维度',
    detail: '规格声明「忽略空白」，但域不允许空白字符出现 —— 这条声明永远不会被触发。永不触发的规则比没有规则更糟：它让人以为已经防住了。',
    witness: 'unreachable-intent',
  },
  {
    code: 'IP040',
    layer: LAYERS.evidence,
    severity: SEVERITY.warn,
    title: '两实现不一致',
    detail: '穷举枚举与随机采样两条独立路径对同一策略给出不同答案。不一致时必须降级为 unproven，不挑一边信。',
    witness: 'mutation:IP040',
  },
  {
    code: 'IP041',
    layer: LAYERS.evidence,
    severity: SEVERITY.info,
    title: '反例已最小化',
    detail: '碰撞对经 ddmin 式最小化到不能再删。最小反例是给用户的交付物：越短越能直接当回归用例。',
    witness: 'casefold-collision',
  },
  {
    code: 'IP042',
    layer: LAYERS.evidence,
    severity: SEVERITY.warn,
    title: '枚举上限内未找到反例，但域不可穷举',
    detail: '在枚举上限内没撞到碰撞，但域本身不可穷举。这是「没找到」而不是「不存在」，必须显式说出来。',
    witness: 'unbounded-domain',
  },
]);

export const RULE_CODES = Object.freeze(RULES.map((r) => r.code));

export function ruleByCode(code) {
  return RULES.find((r) => r.code === code) ?? null;
}

/** 结论码（与退出码一一对应，但语义独立）。 */
export const VERDICTS = Object.freeze({
  sound: 'sound',
  unsound: 'unsound',
  unproven: 'unproven',
  usage: 'usage',
});
