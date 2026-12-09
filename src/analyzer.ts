import type { ProjectAnalysis } from './types'

/** 从各种 GitHub 地址里解析出 owner/repo */
export function parseGithubUrl(input: string): { owner: string; repo: string } | null {
  const raw = input.trim()
  if (!raw) return null
  const short = raw.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/)
  if (short) return { owner: short[1], repo: short[2].replace(/\.git$/, '') }
  let u: URL
  try {
    u = new URL(raw.startsWith('http') ? raw : `https://${raw}`)
  } catch {
    return null
  }
  if (!/(^|\.)github\.com$/i.test(u.hostname)) return null
  const parts = u.pathname.split('/').filter(Boolean)
  if (parts.length < 2) return null
  return { owner: parts[0], repo: parts[1].replace(/\.git$/, '') }
}

export interface GithubRepoResponse {
  name: string
  full_name: string
  html_url: string
  description: string | null
  language: string | null
  stargazers_count: number
  forks_count: number
  topics?: string[]
  license: { spdx_id: string } | null
  default_branch: string
  archived: boolean
}

const CATEGORY_RULES: { label: string; keywords: string[] }[] = [
  {
    label: 'AI / 大模型',
    keywords: [
      'ai',
      'llm',
      'agent',
      'machine-learning',
      'deep-learning',
      'gpt',
      'transformer',
      'rag',
      'prompt',
      '大模型',
      '人工智能',
    ],
  },
  {
    label: '开发工具',
    keywords: [
      'cli',
      'tool',
      'tooling',
      'developer-tools',
      'editor',
      'vscode',
      'compiler',
      'build',
      'devtools',
    ],
  },
  {
    label: 'Web 框架',
    keywords: ['framework', 'react', 'vue', 'nextjs', 'frontend', 'web', 'http', 'api'],
  },
  {
    label: '数据库 / 存储',
    keywords: ['database', 'db', 'sql', 'nosql', 'storage', 'cache', 'redis'],
  },
  {
    label: 'DevOps / 云原生',
    keywords: [
      'devops',
      'kubernetes',
      'docker',
      'cloud',
      'ci',
      'cd',
      'terraform',
      'infrastructure',
    ],
  },
  {
    label: '安全',
    keywords: ['security', 'red-team', 'pentest', 'vulnerability', 'encryption', '安全', '渗透'],
  },
  {
    label: '数据 / 可视化',
    keywords: ['data', 'visualization', 'chart', 'analytics', 'dashboard', 'bi'],
  },
  { label: '效率工具', keywords: ['productivity', 'note', 'todo', 'automation', 'workflow'] },
]

function classify(text: string, topics: string[]): string {
  const hay = `${text} ${topics.join(' ')}`.toLowerCase()
  let best = '其他'
  let bestScore = 0
  for (const rule of CATEGORY_RULES) {
    const score = rule.keywords.reduce((n, k) => n + (hay.includes(k) ? 1 : 0), 0)
    if (score > bestScore) {
      bestScore = score
      best = rule.label
    }
  }
  return best
}

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
}

interface CleanPoint {
  text: string
  kind: 'bullet' | 'plain' | 'table'
}

const HEADER_WORDS =
  /^(维度|名称|功能|特性|说明|项目|模块|能力|用途|场景|类型|Feature|Features|Name|Description|Capability|Capabilities)$/i

/** 取「核心短语」：去掉解释性从句、括号补充、序号，控制长度 */
function corePhrase(text: string, allowLong: boolean): string | null {
  let t = text
    .replace(/（[^）]*）/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/【[^】]*】/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  // 去掉行首序号、项目符号
  t = t.replace(/^\s*(?:[0-9]+[.)、）]|[①-⑳⓪❶-❿]|[•·▪◦])\s*/, '').trim()

  // 「名称：解释」取名称
  const colon = t.search(/[：:]/)
  if (colon >= 3) {
    const head = t.slice(0, colon).trim()
    if (head.length >= 4) t = head
  }
  // 破折号前
  const dash = t.search(/[—–]/)
  if (dash >= 6) t = t.slice(0, dash).trim()
  // 第一句
  const stop = t.search(/[。.!?！？]/)
  if (stop >= 4) t = t.slice(0, stop).trim()

  const hasCjk = /[\u4e00-\u9fa5]/.test(t)
  const max = hasCjk ? 26 : 48
  if (t.length > max) {
    if (!allowLong) return null
    const cut = t.slice(0, max)
    const at = Math.max(cut.lastIndexOf('，'), cut.lastIndexOf(','), cut.lastIndexOf(' '))
    t = (at > 8 ? cut.slice(0, at) : cut).trim()
  }
  t = t.replace(/[，,；;、\s]+$/, '').trim()
  if (t.length < 4) return null
  // 至少包含字母/汉字/数字，纯符号或纯 emoji 丢弃
  if (!/[\p{L}\p{N}]/u.test(t)) return null
  return t
}

/** 把一行 README 转成干净的功能短语；不合适返回 null */
function cleanPoint(raw: string): CleanPoint | null {
  const original = raw.trim()
  if (!original) return null
  if (/!\[[^\]]*\]\([^)]*\)/.test(original)) return null

  // 表格行：首列通常是能力名
  if (original.startsWith('|')) {
    const cells = original
      .split('|')
      .map((c) => c.trim())
      .filter(Boolean)
    if (cells.length < 2) return null
    if (cells.every((c) => /^:?-{2,}:?$/.test(c))) return null
    const first = decodeEntities(
      cells[0]
        .replace(/<[^>]+>/g, '')
        .replace(/[*_`]/g, '')
        .trim(),
    )
    if (!first || HEADER_WORDS.test(first)) return null
    const phrase = corePhrase(first, true)
    return phrase ? { text: phrase, kind: 'table' } : null
  }

  const isHeading = /^#{1,6}\s+/.test(original)
  const isQuote = /^>/.test(original)
  const isBullet = /^[-*+]\s+/.test(original)
  if (isHeading || isQuote) return null
  if (/<[a-z!/][^>]*>/i.test(original)) return null
  if (/^[<`]/.test(original)) return null

  let t = original
    .replace(/^[-*+]\s+/, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|~~|`/g, '')
  t = decodeEntities(t).replace(/\s+/g, ' ').trim()
  t = t.replace(/^[\d]+[.)、]\s*/, '').replace(/^[•·▪◦]\s*/, '')
  if (/^(install|usage|license|contributing|installation|overview|features?|quick start)$/i.test(t))
    return null

  const phrase = corePhrase(t, isBullet)
  if (!phrase) return null
  return { text: phrase, kind: isBullet ? 'bullet' : 'plain' }
}

/** 收集功能要点：优先「核心优势/功能特性」章节，表格只在该章节采用 */
function readmePoints(readme: string, limit: number, fallback: string[]): string[] {
  const preferred: string[] = []
  const bullets: string[] = []
  const plain: string[] = []
  let section = ''
  const goodSection =
    /核心|优势|功能|特性|亮点|特点|能力|简介|概览|feature|highlight|capabilities|about/i
  const badSection =
    /社区|合规|安装|常见|FAQ|贡献|许可|交流|声明|调试|开发|更新日志|版本|兼容|上手|实战|步骤|changelog|community|contribut|install|license|faq/i

  let inCode = false
  for (const line of readme.split('\n')) {
    const trimmed = line.trim()
    // 跟踪代码围栏，围栏内一律跳过
    if (/^(```|~~~)/.test(trimmed)) {
      inCode = !inCode
      continue
    }
    if (inCode) continue

    const heading = line.match(/^#{1,6}\s+(.+)$/)
    if (heading) {
      section = heading[1].replace(/[*_`]/g, '').trim()
      continue
    }
    // 代码行（import/function/const、箭头、花括号等）跳过
    if (
      /(?:^|[^:])\/\/|=>|;\s*$|\b(import|function|const|let|var|return|export|class)\b/.test(line)
    )
      continue
    // 命令、URL、安装脚本整行跳过；表格行只看首列，不受影响
    const isTableLine = trimmed.startsWith('|')
    if (!isTableLine && /https?:\/\//i.test(line)) continue
    if (!isTableLine && /\b(npx|npm|pnpm|yarn|git clone|curl|wget)\b/i.test(line)) continue
    const point = cleanPoint(line)
    if (!point) continue
    if (badSection.test(section)) continue
    if (point.kind === 'table' && !goodSection.test(section)) continue
    if (/QQ|群|论坛|群号/i.test(point.text)) continue
    if (/重启|侧边栏|点击「|安装|下载|命令行|重启后/.test(point.text) && !goodSection.test(section))
      continue

    if (goodSection.test(section)) preferred.push(point.text)
    else if (point.kind !== 'plain') bullets.push(point.text)
    else plain.push(point.text)
  }
  const collected = dedupe([...preferred, ...bullets, ...plain]).slice(0, limit)
  return collected.length >= 2 ? collected : dedupe([...fallback, ...collected]).slice(0, limit)
}

/** 去掉重复与高度相似的条目 */
function dedupe(arr: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of arr) {
    const key = item.toLowerCase().replace(/[\s\p{P}]/gu, '')
    if (!key || seen.has(key)) continue
    // 前缀包含视为重复（保留更短的一条）
    let dup = false
    for (const k of seen) {
      if (k.includes(key) || key.includes(k)) {
        dup = true
        break
      }
    }
    if (dup) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

function unique(arr: string[]): string[] {
  return Array.from(new Set(arr.filter(Boolean)))
}

/** 常见 GitHub topics 的中文对照，用于兜底功能点 */
const TOPIC_CN: Record<string, string> = {
  declarative: '声明式',
  'component-based': '组件化',
  frontend: '前端',
  backend: '后端',
  ui: '交互界面',
  ux: '用户体验',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  python: 'Python',
  rust: 'Rust',
  go: 'Go',
  cli: '命令行',
  api: '接口',
  framework: '框架',
  library: '基础库',
  plugin: '插件',
  theme: '主题',
  editor: '编辑器',
  parser: '解析器',
  runtime: '运行时',
  compiler: '编译器',
  database: '数据库',
  storage: '存储',
  security: '安全',
  testing: '测试',
  visualization: '可视化',
  automation: '自动化',
  productivity: '效率',
  'machine-learning': '机器学习',
  'deep-learning': '深度学习',
  'large-language-model': '大语言模型',
  llm: '大模型',
  agent: '智能体',
  workflow: '工作流',
  'react-flow': '流程图',
  'self-hosted': '可自托管',
  'developer-tools': '开发工具',
  docker: '容器化',
  kubernetes: '容器编排',
  serverless: '无服务器',
}

function translateTopic(topic: string): string {
  const key = topic.toLowerCase()
  if (TOPIC_CN[key]) return TOPIC_CN[key]
  // 未收录时把连字符换成空格，保留原文
  return topic.replace(/-/g, ' ')
}

/** 纯规则分析：LLM 不可用时的兜底 */
export function buildHeuristic(repo: GithubRepoResponse, readme: string): ProjectAnalysis {
  const desc = repo.description || ''
  const topics = repo.topics || []
  const category = classify(`${repo.name} ${desc}`, topics)
  const points = dedupe(readmePoints(readme, 12, []))
  const features =
    points.length >= 3
      ? points.slice(0, 4)
      : unique([...points, ...topics.slice(0, 4).map((t) => `标签：${translateTopic(t)}`)]).slice(
          0,
          4,
        )
  if (features.length === 0) features.push(desc || '未提供功能描述')

  const scenarioMap: Record<string, string> = {
    'AI / 大模型': 'AI 应用开发、模型评测与智能体构建',
    开发工具: '日常开发提效、工程自动化',
    'Web 框架': 'Web 应用与 API 服务开发',
    '数据库 / 存储': '数据持久化、缓存与查询场景',
    'DevOps / 云原生': 'CI/CD、容器编排与基础设施管理',
    安全: '安全评测、红队演练与漏洞研究',
    '数据 / 可视化': '数据分析、报表与可视化大屏',
    效率工具: '个人与团队协作提效',
    其他: '通用软件开发与学习研究',
  }
  const scenarios = [scenarioMap[category] || scenarioMap['其他']]
  if (repo.language) scenarios.push(`使用 ${repo.language} 技术栈的项目`)

  const highlights: string[] = []
  highlights.push(
    `⭐ ${repo.stargazers_count.toLocaleString()} · 🍴 ${repo.forks_count.toLocaleString()}`,
  )
  if (repo.language) highlights.push(`主要语言：${repo.language}`)
  if (repo.license && repo.license.spdx_id !== 'NOASSERTION')
    highlights.push(`许可证：${repo.license.spdx_id}`)
  if (topics.length) highlights.push(`热门标签：${topics.slice(0, 4).join(' / ')}`)
  if (repo.stargazers_count >= 1000) highlights.push('社区关注度较高（1k+ stars）')
  if (repo.archived) highlights.push('⚠️ 仓库已归档，维护停滞')

  return {
    name: repo.name,
    fullName: repo.full_name,
    category,
    url: repo.html_url,
    description: desc || points[0] || '暂无项目介绍',
    features,
    scenarios,
    highlights,
    language: repo.language,
    stars: repo.stargazers_count,
    forks: repo.forks_count,
    topics,
    license:
      repo.license?.spdx_id && repo.license.spdx_id !== 'NOASSERTION' ? repo.license.spdx_id : null,
    analyzedAt: new Date().toISOString(),
  }
}

export interface RepoContext {
  meta: GithubRepoResponse
  readme: string
  heuristic: ProjectAnalysis
}

/** 拉取仓库元数据 + README，并生成规则分析 */
export async function collectRepoContext(
  input: string,
  signal?: AbortSignal,
  token?: string,
): Promise<RepoContext> {
  const parsed = parseGithubUrl(input)
  if (!parsed) throw new Error('无法识别 GitHub 地址，请输入 github.com/owner/repo 或 owner/repo')

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    // GitHub 要求请求必须带 User-Agent，缺失会直接 403（Workers 里默认没有）
    'User-Agent': 'github-project-hub',
  }
  if (token) headers.Authorization = `Bearer ${token}`
  const repoRes = await fetch(`https://api.github.com/repos/${parsed.owner}/${parsed.repo}`, {
    headers,
    signal,
  })
  if (repoRes.status === 404) throw new Error('仓库不存在或为私有仓库')
  if (!repoRes.ok) {
    if (repoRes.status === 403) {
      const remaining = repoRes.headers.get('x-ratelimit-remaining')
      if (remaining === '0') throw new Error('GitHub API 请求频率超限，请稍后重试')
      throw new Error('GitHub 拒绝了请求（403）：可能是 token 权限不足或网络受限')
    }
    if (repoRes.status === 401) throw new Error('GitHub token 无效或已过期')
    throw new Error(`获取仓库信息失败（HTTP ${repoRes.status}）`)
  }
  const repo = (await repoRes.json()) as GithubRepoResponse

  let readme = ''
  try {
    const rawRes = await fetch(
      `https://raw.githubusercontent.com/${parsed.owner}/${parsed.repo}/${repo.default_branch}/README.md`,
      { signal, headers: { 'User-Agent': 'github-project-hub' } },
    )
    if (rawRes.ok) {
      const buf = await rawRes.arrayBuffer()
      let text = new TextDecoder('utf-8').decode(buf)
      // 少数中文仓库 README 是 GBK 编码，UTF-8 解码会出现大量替换字符
      if ((text.match(/\uFFFD/g) || []).length > 5) {
        try {
          const gbk = new TextDecoder('gbk').decode(buf)
          if ((gbk.match(/\uFFFD/g) || []).length < (text.match(/\uFFFD/g) || []).length) text = gbk
        } catch {
          /* 环境不支持 gbk 时保留 UTF-8 结果 */
        }
      }
      readme = text.slice(0, 20000)
    }
  } catch {
    /* README 获取失败不影响主流程 */
  }

  return { meta: repo, readme, heuristic: buildHeuristic(repo, readme) }
}

/** 兼容旧调用：只返回规则分析 */
export async function analyzeGithubProject(
  input: string,
  signal?: AbortSignal,
): Promise<ProjectAnalysis> {
  return (await collectRepoContext(input, signal)).heuristic
}
