import { currentUser, json, type Env } from '../_lib'
import { mergeEnhancement, requestLlm, type RepoMetaForLlm } from '../../src/llm-core'
import { collectRepoContext } from '../../src/analyzer'

interface AnalyzeBody {
  url?: string
  meta?: RepoMetaForLlm
  readme?: string
}

function toMeta(a: {
  name: string
  fullName: string
  description: string
  language: string | null
  topics: string[]
  stars: number
  forks: number
  license: string | null
}): RepoMetaForLlm {
  return {
    name: a.name,
    fullName: a.fullName,
    description: a.description,
    language: a.language,
    topics: a.topics,
    stars: a.stars,
    forks: a.forks,
    license: a.license,
  }
}

async function enhance(env: Env, meta: RepoMetaForLlm, readme: string) {
  return requestLlm(
    {
      baseUrl: env.LLM_BASE_URL || 'https://api.deepseek.com',
      apiKey: env.LLM_API_KEY || '',
      model: env.LLM_MODEL || 'deepseek-flash',
    },
    meta,
    readme,
    { signal: AbortSignal.timeout(30000) },
  )
}

/**
 * 分析接口，支持两种协议：
 * 1. { url }        —— 服务端完成 GitHub 抓取 + 规则分析 + AI 增强（推荐，手机端不受网络限制）
 * 2. { meta, readme } —— 仅做 AI 增强（兼容旧版前端）
 */
export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  let body: AnalyzeBody
  try {
    body = (await request.json()) as AnalyzeBody
  } catch {
    return json({ ok: false, error: '请求体错误' }, 400)
  }

  // 协议 2：旧版，只做 AI 增强
  if (body.meta?.fullName) {
    if (!env.LLM_API_KEY) return json({ ok: false, error: '服务端未配置 LLM' }, 400)
    try {
      const enhancement = await enhance(env, body.meta, String(body.readme || '').slice(0, 12000))
      if (!enhancement) return json({ ok: false, error: 'LLM 返回无法解析' }, 502)
      return json({ ok: true, enhancement })
    } catch (e) {
      return json({ ok: false, error: (e as Error).message }, 502)
    }
  }

  // 协议 1：服务端抓取 + 分析
  const url = String(body.url || '').trim()
  if (!url) return json({ ok: false, error: '缺少 url' }, 400)

  try {
    const { token } = await currentUser(request, env)
    const ctx = await collectRepoContext(url, AbortSignal.timeout(20000), token || env.GITHUB_TOKEN)
    let analysis = ctx.heuristic
    let source = 'heuristic'

    if (env.LLM_API_KEY) {
      try {
        const enhancement = await enhance(env, toMeta(analysis), ctx.readme)
        if (enhancement) {
          analysis = mergeEnhancement(analysis, enhancement)
          source = 'llm-server'
        }
      } catch {
        /* AI 失败时保留规则分析 */
      }
    }

    return json({ ok: true, analysis, source, tokenConfigured: Boolean(env.GITHUB_TOKEN) })
  } catch (e) {
    return json(
      { ok: false, error: (e as Error).message, tokenConfigured: Boolean(env.GITHUB_TOKEN) },
      502,
    )
  }
}
