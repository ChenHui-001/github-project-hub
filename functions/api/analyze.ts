import { json, type Env } from '../_lib'
import { requestLlm, type RepoMetaForLlm } from '../../src/llm-core'

/**
 * 服务端 AI 分析（仅当配置了 LLM_API_KEY 时可用）。
 * 使用服务端密钥调用 OpenAI 兼容接口，避免把密钥暴露给浏览器。
 */
export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.LLM_API_KEY) {
    return json({ ok: false, error: '服务端未配置 LLM' }, 400)
  }
  let body: { meta?: RepoMetaForLlm; readme?: string }
  try {
    body = (await request.json()) as { meta?: RepoMetaForLlm; readme?: string }
  } catch {
    return json({ ok: false, error: '请求体错误' }, 400)
  }
  if (!body.meta || !body.meta.fullName) {
    return json({ ok: false, error: '缺少项目信息' }, 400)
  }

  try {
    const enhancement = await requestLlm(
      {
        baseUrl: env.LLM_BASE_URL || 'https://api.openai.com/v1',
        apiKey: env.LLM_API_KEY,
        model: env.LLM_MODEL || 'gpt-4o-mini',
      },
      body.meta,
      String(body.readme || '').slice(0, 12000),
    )
    if (!enhancement) return json({ ok: false, error: 'LLM 返回无法解析' }, 502)
    return json({ ok: true, enhancement })
  } catch (e) {
    return json({ ok: false, error: (e as Error).message }, 502)
  }
}
