import { currentUser, json, type Env } from '../_lib'
import { askLlmMessages, type ChatMessage } from '../../src/llm-core'
import { collectRepoContext } from '../../src/analyzer'
import type { Favorite } from '../../src/types'

/**
 * 针对某个收藏项目回答用户的问题。
 * 除了收藏里已有的摘要，还会实时抓取仓库 README 作为真实上下文；
 * 密钥与抓取都在服务端完成。
 */
export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.LLM_API_KEY) {
    return json({ answer: '服务端未配置 AI，暂时无法回答。请在 Cloudflare 配置 LLM_API_KEY。' })
  }
  let body: { fav?: Favorite; question?: string; history?: ChatMessage[] }
  try {
    body = (await request.json()) as { fav?: Favorite; question?: string; history?: ChatMessage[] }
  } catch {
    return json({ answer: '请求体错误' }, 400)
  }
  const fav = body.fav
  const question = String(body.question || '').trim()
  if (!fav?.name || !fav.url) return json({ answer: '缺少项目信息' }, 400)
  if (!question) return json({ answer: '请输入你的问题' }, 400)
  if (question.length > 1000) return json({ answer: '问题太长，请控制在 1000 字以内' }, 400)

  // 实时抓取仓库信息与 README，让 AI 基于真实内容回答
  let readme = ''
  let live: { description?: string; topics?: string[]; language?: string | null; stars?: number } =
    {}
  try {
    const { token } = await currentUser(request, env)
    const ctx = await collectRepoContext(
      fav.url,
      AbortSignal.timeout(15000),
      token || env.GITHUB_TOKEN,
    )
    readme = ctx.readme.slice(0, 8000)
    live = {
      description: ctx.meta.description || undefined,
      topics: ctx.meta.topics,
      language: ctx.meta.language,
      stars: ctx.meta.stargazers_count,
    }
  } catch {
    /* 抓取失败时退回仅用收藏摘要 */
  }

  const context = [
    `项目名：${fav.name}`,
    `分类：${fav.category}`,
    `地址：${fav.url}`,
    `收藏时的介绍：${fav.description}`,
    live.description && live.description !== fav.description
      ? `仓库最新描述：${live.description}`
      : '',
    live.language ? `主语言：${live.language}` : '',
    typeof live.stars === 'number' ? `当前 Star：${live.stars}` : '',
    live.topics?.length ? `Topics：${live.topics.join(', ')}` : '',
    `主要功能：${(fav.features || []).join('、')}`,
    `适用场景：${(fav.scenarios || []).join('、')}`,
    `简要亮点：${(fav.highlights || []).join('、')}`,
  ]
    .filter(Boolean)
    .join('\n')

  const system = [
    '你是 GitHub 项目分析助手。请基于下面提供的项目信息与 README 内容回答问题。',
    '用中文、简洁、分点作答（≤ 400 字）；优先引用 README 与项目信息中的事实，信息不足时明确说明不确定，不要编造。',
    '用户可能追问（如「它呢」「第二个呢」），请结合对话历史理解指代。',
    '',
    '=== 项目信息 ===',
    context,
    ...(readme
      ? ['', '=== README（节选） ===', readme]
      : ['', '（未能获取到 README，仅依据上面的摘要作答）']),
  ].join('\n')

  // 只保留合法的历史消息，最多 20 条（10 轮），防止 token 爆炸
  const history: ChatMessage[] = Array.isArray(body.history)
    ? body.history
        .filter(
          (m): m is ChatMessage =>
            (m?.role === 'user' || m?.role === 'assistant') && typeof m?.content === 'string',
        )
        .slice(-20)
        .map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }))
    : []

  try {
    const answer = await askLlmMessages(
      {
        baseUrl: env.LLM_BASE_URL || 'https://api.deepseek.com',
        apiKey: env.LLM_API_KEY,
        model: env.LLM_MODEL || 'deepseek-flash',
      },
      system,
      [...history, { role: 'user', content: question }],
      { signal: AbortSignal.timeout(30000) },
    )
    return json({ answer: answer || 'AI 未返回内容，请换个问法再试。' })
  } catch (e) {
    return json({ answer: `AI 回答失败：${(e as Error).message}` }, 502)
  }
}
