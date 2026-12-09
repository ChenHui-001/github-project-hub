import { DEFAULT_LLM, type LlmConfig, type LlmEnhancement, type RepoMetaForLlm } from './llm-core'

const LLM_KEY = 'gph.llm'

/** 本地设置（仅存浏览器 localStorage，不上传） */
export function loadLlmConfig(): LlmConfig {
  try {
    const raw = localStorage.getItem(LLM_KEY)
    if (!raw) return { ...DEFAULT_LLM }
    const parsed = JSON.parse(raw) as Partial<LlmConfig>
    return {
      baseUrl: parsed.baseUrl?.trim() || DEFAULT_LLM.baseUrl,
      apiKey: parsed.apiKey || '',
      model: parsed.model?.trim() || DEFAULT_LLM.model,
      proxy: parsed.proxy?.trim() || '',
    }
  } catch {
    return { ...DEFAULT_LLM }
  }
}

export function saveLlmConfig(config: LlmConfig): void {
  try {
    localStorage.setItem(LLM_KEY, JSON.stringify(config))
  } catch {
    /* 隐私模式可能禁用 localStorage，忽略 */
  }
}

/** 是否配置了可用的本地 LLM：有代理地址，或填了 key 直连 */
export function hasLocalLlm(config: LlmConfig): boolean {
  return Boolean(config.proxy?.trim() || config.apiKey.trim())
}

/**
 * 通过代理分析（服务端持有密钥），彻底绕开浏览器直连的 CORS 限制。
 * 代理需接受 { meta, readme }，返回 { enhancement } 或直接返回 enhancement。
 */
export async function requestProxy(
  proxyUrl: string,
  meta: RepoMetaForLlm,
  readme: string,
  signal?: AbortSignal,
): Promise<LlmEnhancement | null> {
  const res = await fetch(proxyUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ meta, readme }),
    signal,
  })
  const text = await res.text()
  if (!res.ok)
    throw new Error(`分析代理失败（HTTP ${res.status}）${text ? `：${text.slice(0, 160)}` : ''}`)
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('分析代理返回的不是 JSON')
  }
  const obj = data as { enhancement?: LlmEnhancement } & Partial<LlmEnhancement>
  const enhancement = obj.enhancement ?? (obj.category ? (obj as LlmEnhancement) : null)
  if (!enhancement || typeof enhancement.category !== 'string') return null
  return {
    category: enhancement.category,
    description: enhancement.description || '',
    features: Array.isArray(enhancement.features) ? enhancement.features : [],
    scenarios: Array.isArray(enhancement.scenarios) ? enhancement.scenarios : [],
    highlights: Array.isArray(enhancement.highlights) ? enhancement.highlights : [],
  }
}
