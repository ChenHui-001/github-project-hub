import { DEFAULT_LLM, type LlmConfig } from './llm-core'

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

/** 是否配置了可用的本地 LLM（有 key 即视为启用） */
export function hasLocalLlm(config: LlmConfig): boolean {
  return Boolean(config.apiKey.trim())
}
