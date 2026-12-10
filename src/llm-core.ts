/**
 * LLM 分析核心：不依赖浏览器 API，浏览器与 Cloudflare Functions 共用。
 */

import type { ProjectAnalysis } from './types'

export interface LlmConfig {
  baseUrl: string
  apiKey: string
  model: string
  /** 可选：分析代理地址（同源 /api/analyze 或自建 Worker），用于规避浏览器直连的 CORS 限制 */
  proxy?: string
}

/** 送给模型的仓库元数据（与 GitHub 返回解耦，便于复用） */
export interface RepoMetaForLlm {
  name: string
  fullName: string
  description: string
  language: string | null
  topics: string[]
  stars: number
  forks: number
  license: string | null
}

export interface LlmEnhancement {
  category: string
  description: string
  features: string[]
  scenarios: string[]
  highlights: string[]
}

export const DEFAULT_LLM: LlmConfig = {
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'gpt-4o-mini',
}

export const CATEGORIES = [
  'AI / 大模型',
  '开发工具',
  'Web 框架',
  '数据库 / 存储',
  'DevOps / 云原生',
  '安全',
  '数据 / 可视化',
  '效率工具',
  '其他',
] as const

export function buildMessages(meta: RepoMetaForLlm, readme: string) {
  const system = [
    '你是严谨的 GitHub 项目分析助手。根据仓库元数据与 README 摘要输出中文分析。',
    '只输出 JSON，不要 Markdown 代码块，不要任何解释文字。',
    'JSON 结构：{"category":"分类","description":"一句话介绍","features":[],"scenarios":[],"highlights":[]}',
    `category 必须从这些里选一个：${CATEGORIES.join('、')}。`,
    'description：一句话中文介绍，≤ 40 字。',
    'features：3-4 条核心功能，每条 ≤ 18 字，用动宾短语或短名词短语（如「跨宿主统一编排」「一键生成报告」），不要整句、不要解释、不要英文（专有名词除外）。',
    'scenarios：1-3 条，每条 ≤ 18 字。',
    'highlights：2-4 条，每条 ≤ 18 字，可写 star/语言/许可证等事实。',
  ].join('')
  const user = [
    `项目：${meta.fullName}`,
    `描述：${meta.description || '（无）'}`,
    `语言：${meta.language || '未知'}｜Stars：${meta.stars}｜Forks：${meta.forks}`,
    `Topics：${meta.topics.join(', ') || '（无）'}`,
    `许可证：${meta.license || '未知'}`,
    '',
    'README 摘要：',
    readme.slice(0, 6000),
  ].join('\n')
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ]
}

/** 从模型输出里抽取 JSON（兼容 ```json 代码块与前后废话） */
export function parseEnhancement(text: string): LlmEnhancement | null {
  if (!text) return null
  try {
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    const obj = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>
    if (typeof obj.category !== 'string' || typeof obj.description !== 'string') return null
    const arr = (v: unknown): string[] =>
      Array.isArray(v)
        ? v
            .map((x) => String(x).trim())
            .filter(Boolean)
            .slice(0, 8)
        : []
    return {
      category: obj.category.trim(),
      description: obj.description.trim(),
      features: arr(obj.features),
      scenarios: arr(obj.scenarios),
      highlights: arr(obj.highlights),
    }
  } catch {
    return null
  }
}

/** OpenAI 兼容 /chat/completions 调用；失败抛出可读错误 */
export async function requestLlm(
  config: LlmConfig,
  meta: RepoMetaForLlm,
  readme: string,
  opts: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<LlmEnhancement | null> {
  const doFetch = opts.fetchImpl ?? fetch
  const base = config.baseUrl.replace(/\/+$/, '')
  const res = await doFetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      messages: buildMessages(meta, readme),
      temperature: 0.3,
      stream: false,
    }),
    signal: opts.signal,
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(
      `LLM 请求失败（HTTP ${res.status}）${detail ? `：${detail.slice(0, 200)}` : ''}`,
    )
  }
  const data = (await res.json()) as {
    choices?: { message?: { content?: unknown } }[]
  }
  const content = data.choices?.[0]?.message?.content
  const text = Array.isArray(content)
    ? content
        .map((c) =>
          typeof c === 'object' && c && 'text' in c ? String((c as { text: unknown }).text) : '',
        )
        .join('')
    : typeof content === 'string'
      ? content
      : ''
  return parseEnhancement(text)
}

/** 通用文本问答：返回模型原文，不做结构化解析 */
/** 对话消息（OpenAI 格式） */
export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

/** 多轮对话：带系统提示 + 历史消息，返回模型原文 */
export async function askLlmMessages(
  config: LlmConfig,
  system: string,
  messages: ChatMessage[],
  opts: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<string> {
  const doFetch = opts.fetchImpl ?? fetch
  const base = config.baseUrl.replace(/\/+$/, '')
  const res = await doFetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
    body: JSON.stringify({
      model: config.model,
      messages: [{ role: 'system', content: system }, ...messages],
      temperature: 0.4,
      stream: false,
    }),
    signal: opts.signal,
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(
      `LLM 请求失败（HTTP ${res.status}）${detail ? `：${detail.slice(0, 200)}` : ''}`,
    )
  }
  const data = (await res.json()) as { choices?: { message?: { content?: unknown } }[] }
  const content = data.choices?.[0]?.message?.content
  const text = Array.isArray(content)
    ? content
        .map((c) =>
          typeof c === 'object' && c && 'text' in c ? String((c as { text: unknown }).text) : '',
        )
        .join('')
    : typeof content === 'string'
      ? content
      : ''
  return text.trim()
}

export async function askLlm(
  config: LlmConfig,
  system: string,
  user: string,
  opts: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<string> {
  return askLlmMessages(config, system, [{ role: 'user', content: user }], opts)
}

/** 用 AI 结果覆盖规则分析中可优化的字段，其余（名称/地址/star 等）保持 GitHub 事实 */
export function mergeEnhancement(base: ProjectAnalysis, e: LlmEnhancement): ProjectAnalysis {
  return {
    ...base,
    category: e.category || base.category,
    description: e.description || base.description,
    features: e.features.length ? e.features : base.features,
    scenarios: e.scenarios.length ? e.scenarios : base.scenarios,
    highlights: e.highlights.length ? e.highlights : base.highlights,
  }
}
