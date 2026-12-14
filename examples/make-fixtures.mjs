// identproof · 夹具生成器
// 每个夹具都对应一条规则的**真实见证**（scripts/check-rules-sync.mjs 会实跑核对）。
// 重跑本脚本必须产出逐字节相同的结果（幂等）。

import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = join(HERE, 'specs');
mkdirSync(DIR, { recursive: true });

const SPECS = {
  // ① 大小写折叠但未声明 → IP020 + IP031（经典账号接管场景）
  'casefold-collision': {
    name: '用户名折叠（未声明大小写不敏感）',
    description: 'ASCII 标识符，策略做完整大小写折叠，但 intent 里没声明大小写不敏感。',
    domain: { profile: 'ascii-ident-dash', minLength: 1, maxLength: 2 },
    steps: [{ kind: 'casefold' }],
    intent: {},
  },
  // ② 同样的策略，但**声明了** → 应 sound（合并是目标）
  'casefold-declared': {
    name: '用户名折叠（已声明大小写不敏感）',
    description: '与 casefold-collision 同一策略，但 intent 声明了 caseInsensitive —— 合并是设计目标。',
    domain: { profile: 'ascii-ident-dash', minLength: 1, maxLength: 2 },
    steps: [{ kind: 'casefold' }],
    intent: { caseInsensitive: true },
  },
  // ③ 恒等策略，有界域 → 应 sound
  'identity-sound': {
    name: '恒等策略',
    description: '无任何步骤，域有界。三条义务都该成立。',
    domain: { profile: 'ascii-ident', minLength: 1, maxLength: 1 },
    steps: [],
    intent: {},
  },
  // ④ 域不可穷举 → IP001 + IP042（弃权，不是绿灯）
  'unbounded-domain': {
    name: '无界域',
    description: 'profile=xid 且无长度上限 —— 域不可穷举，单射性只能弃权。',
    domain: { profile: 'xid' },
    steps: [{ kind: 'lowercase' }],
    intent: { caseInsensitive: true },
  },
  // ⑤ 删除类变换 → IP021（删除比折叠更危险：它把长度也抹平了）
  // 域收窄到 {a,b,-}：这个夹具要证明的是「删除造成碰撞」，不是「能不能枚举 22 万个候选」。
  // 域越窄，门禁跑得越快，而见证强度不变（铁律 18 的反面：跑得太慢也是信号）。
  'strip-collision': {
    name: '删除连字符',
    description: '策略删掉连字符 —— "a-b" 与 "ab" 共用键，长度差异被抹平。',
    domain: {
      profile: 'ascii-ident-dash',
      minLength: 1,
      maxLength: 3,
      extraDenied: 'cdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.'.split(''),
    },
    steps: [{ kind: 'remove', charset: '-' }],
    intent: {},
  },
  // ⑥ 域内没有任何合法标识符 → IP002（真空真，必须弃权）
  'empty-domain': {
    name: '空域',
    description: '域把全部 ASCII 标识符字符都显式排除 —— 域内没有合法标识符。',
    domain: {
      profile: 'ascii-ident',
      minLength: 1,
      maxLength: 1,
      extraDenied: 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_'.split(''),
    },
    steps: [],
    intent: {},
  },
  // ⑦ 策略把合法标识符映到域外 → IP011（键不再是合法标识符）
  // 域上限 2 个码点；ß 必须显式放进域（否则这条规则的触发路径根本走不到：
  // ascii-ident 域里连 ß 都不合法，IP011 永远不会被触发 —— 铁律 24）。
  'folds-out-of-domain': {
    name: '折叠出域',
    description: '域上限 2 个码点且显式允许 "ß"，策略做完整大小写折叠 —— "ß" 折成 "ss"，键长度 2 但 "aß" 折成 "ass" 超出上限。',
    domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2, extraAllowed: ['\u00df'] },
    steps: [{ kind: 'casefold' }],
    intent: { caseInsensitive: true },
  },
  // ⑧ 声明「忽略空白」但域不允许空白 → IP032（永不触发的声明）
  'unreachable-intent': {
    name: '不可达的声明',
    description: '声明 ignoreWhitespace，但域 profile=ascii-ident 不允许空格 —— 这条声明永远不会被触发。',
    domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2 },
    steps: [{ kind: 'trim-ascii' }],
    intent: { ignoreWhitespace: true },
  },
  // ⑨ 声明「大小写不敏感」但策略没折叠 → IP030（声明与实现相反）
  'declared-case-insensitive': {
    name: '声明了但没实现',
    description: '声明 caseInsensitive，策略只有 normalize(NFC) —— 声明与实现相反。',
    domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2 },
    steps: [{ kind: 'normalize', form: 'NFC' }],
    intent: { caseInsensitive: true },
  },
  // ⑩ 未声明但实现了大小写折叠 → IP031
  'undeclared-case-fold': {
    name: '实现了但没声明',
    description: '策略折叠大小写，但 intent 为空 —— 用户以为 "A" 与 "a" 不同，系统当同一个。',
    domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2 },
    steps: [{ kind: 'lowercase' }],
    intent: {},
  },
  // ⑪ 全声明且实现一致 → sound（演示"正确配置长什么样"）
  // 这里撞到一条**真实约束**，值得写进文档：在有限长度域里，
  // 只要域含连字（ﬁ→fi 一字符变两字符）或 ß（→ss），键就会超出长度上限 → IP011。
  // 所以「声明了兼容性规范化」+「有限域」几乎必然不 sound —— 这不是工具的毛病，
  // 而是「声明域的长度上限」与「折叠会加长」之间的真实矛盾。
  // 要 sound，就必须让域里**不含会加长的字符**（ASCII 就没有）。
  // 因此 sound-full 演示的是：ASCII 域 + NFC + 完整折叠 + 只声明可达的维度。
  'sound-full': {
    name: '完整正确配置',
    description: '域 = ASCII 标识符（含 - . _），长度 ≤2；策略 = NFC + 完整大小写折叠，只声明 caseInsensitive（该域里唯一可达的合并维度）。三条义务全部成立。',
    domain: { profile: 'ascii-ident-dash', minLength: 1, maxLength: 2 },
    steps: [{ kind: 'normalize', form: 'NFC' }, { kind: 'casefold' }],
    intent: { caseInsensitive: true },
  },
  // ⑫ 复合键（分隔符）场景
  'composite-key': {
    name: '复合键（租户::用户名）',
    description: '分隔符 "::"，两段分别折叠。域不允许 ":"，所以两段各自受域约束。',
    domain: { profile: 'ascii-ident-dash', minLength: 1, maxLength: 2 },
    separator: '::',
    steps: [{ kind: 'casefold' }],
    intent: { caseInsensitive: true },
  },
  // ⑬ 分隔符本身在域内 → IP003（归约前提破了）
  'separator-in-domain': {
    name: '分隔符与域冲突',
    description: '分隔符 "-" 在 ascii-ident-dash 域内合法：`a-b` 既可能是一段也可能是两段，段边界没有定义。',
    domain: { profile: 'ascii-ident-dash', minLength: 1, maxLength: 2 },
    separator: '-',
    steps: [{ kind: 'casefold' }],
    intent: { caseInsensitive: true },
  },
  // ⑭ 域允许 U+0000（键拼接哨兵）→ IP004
  'sentinel-in-domain': {
    name: '域允许键拼接哨兵',
    description: '域显式允许 U+0000，而键正是用 U+0000 拼接各段 —— 段边界与内容边界无法区分。',
    domain: {
      profile: 'ascii-ident',
      minLength: 1,
      maxLength: 2,
      extraAllowed: ['\u0000'],
    },
    separator: '::',
    steps: [{ kind: 'casefold' }],
    intent: { caseInsensitive: true },
  },
  // ⑮ 复合键上的段级碰撞 → IP020 且带可粘贴的复合实例
  'composite-collision': {
    name: '复合键段级碰撞',
    description: '域允许 "-"，策略删掉 "-"：段 "a-b" 与 "ab" 共用键，提升到复合键就是 "a::a-b" 与 "a::ab"。',
    domain: {
      profile: 'ascii-ident-dash',
      minLength: 1,
      maxLength: 3,
      extraDenied: 'cdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.'.split(''),
    },
    separator: '::',
    steps: [{ kind: 'remove', charset: '-' }],
    intent: {},
  },
  // ⑯ 近似碰撞：键只差一个易误输入字符，且非前后缀关系 → IP022
  'near-collision': {
    name: '近似碰撞',
    description: '域限制到 {a,b,-} 三个字符，恒等策略：键 "ab" 与 "a-b" 只差一个连字符，人工评审几乎看不出来。',
    domain: {
      profile: 'ascii-ident-dash',
      minLength: 1,
      maxLength: 3,
      extraDenied: 'cdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.'.split(''),
    },
    steps: [],
    intent: {},
  },
  // ⑰ 非幂等策略 → IP010（replace 把 'a' 变成 'aa'，二次施加继续膨胀）
  'non-idempotent-replace': {
    name: '非幂等替换',
    description: '策略把每个 "a" 换成 "aa"：作用一次 "a"→"aa"，作用两次 →"aaaa"。同一份输入在不同轮次得到不同键。',
    domain: { profile: 'ascii-ident', minLength: 1, maxLength: 2 },
    steps: [{ kind: 'replace', pattern: 'a', to: 'aa' }],
    intent: {},
  },
  // ⑱ 全声明但一个都没实现 → 多条 IP030
  // 这个夹具是「同一规则码超过 5 条」的唯一可达路径：
  // IP010/IP011/IP020/IP021 都各自被截到 5 条以内，只有 IP030 会随
  // 声明维度数量增长。它同时也是真实场景：有人把 intent 一次填满，却没写对应的步骤。
  // 域必须用 printable：唯一能让全部 6 个维度的见证**同时可达**的 profile
  // （xid 不含空白/标点/ZWSP，ascii-ident 连连字都没有 → 那些声明会变成 IP032 不可达）。
  'declared-nothing-implemented': {
    name: '全声明但全没实现',
    description: 'intent 声明了 6 个合并维度，而策略是恒等 —— 每一条声明都与实现相反。',
    domain: { profile: 'printable', minLength: 1, maxLength: 4 },
    steps: [],
    intent: {
      caseInsensitive: true,
      normalizationInsensitive: true,
      compatNormalizationInsensitive: true,
      ignoreWhitespace: true,
      ignorePunctuation: true,
      ignoreDefaultIgnorable: true,
    },
  },
};

for (const [name, spec] of Object.entries(SPECS)) {
  writeFileSync(join(DIR, `${name}.json`), JSON.stringify(spec, null, 2) + '\n');
}
console.log(`写入 ${Object.keys(SPECS).length} 个夹具 → examples/specs/`);
