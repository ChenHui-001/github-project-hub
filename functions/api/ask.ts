import { currentUser, json, type Env } from '../_lib'
import { getDossier } from '../_repo'
import { askLlmMessages, type ChatMessage } from '../../src/llm-core'
import type { Favorite } from '../../src/types'

/**
 * 针对某个收藏项目回答用户的问题。
 * 每次提问都会实时获取项目详情（元数据 / 顶层结构 / package.json / Release / README），
 * 结果做短时缓存（10 分钟）避免重复抓取。
 */
export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.LLM_API_KEY) {
    return json({ answer: '服务端未配置 AI，暂时无法回答。请在 Cloudflare 配置 LLM_API_KEY。' })
  }
  let body: { fav?: Favorite; question?: string; history?: ChatMessage[]; force?: boolean }
  try {
    body = (await request.json()) as {
      fav?: Favorite
      question?: string
      history?: ChatMessage[]
      force?: boolean
    }
  } catch {
    return json({ answer: '请求体错误' }, 400)
  }
  const fav = body.fav
  const question = String(body.question || '').trim()
  if (!fav?.name || !fav.url) return json({ answer: '缺少项目信息' }, 400)
  if (!question) return json({ answer: '请输入你的问题' }, 400)
  if (question.length > 1000) return json({ answer: '问题太长，请控制在 1000 字以内' }, 400)

  // 实时获取项目详情（带缓存）
  const { token } = await currentUser(request, env)
  const dossier = await getDossier(fav.url, token || env.GITHUB_TOKEN, { force: body.force })

  const summary = [
    `收藏时名称：${fav.name}`,
    `分类：${fav.category}`,
    `地址：${fav.url}`,
    `收藏时摘要：${fav.description}`,
    `收藏时功能：${(fav.features || []).join('、')}`,
    `收藏时场景：${(fav.scenarios || []).join('、')}`,
  ].join('\n')

  const system = [
    '你是 GitHub 项目分析助手。请严格基于下面提供的项目资料回答问题。',
    '用中文、简洁、分点作答（≤ 400 字）；优先引用资料中的事实（版本、依赖、目录、脚本、README 内容），',
    '资料未覆盖的内容明确说明「资料中未提及」，不要凭印象编造。',
    '用户可能追问（如「它呢」「第二个呢」），请结合对话历史理解指代。',
    '',
    '=== 收藏记录摘要 ===',
    summary,
    '',
    dossier
      ? `=== 实时项目资料（获取于 ${dossier.fetchedAt}${dossier.cached ? '，来自缓存' : ''}）===\n${dossier.text}`
      : '（本次未能获取到仓库详情，只能依据上面的收藏摘要作答，请说明信息可能过时）',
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
      { signal: AbortSignal.timeout(40000) },
    )
    return json({
      answer: answer || 'AI 未返回内容，请换个问法再试。',
      cached: dossier?.cached ?? false,
      fetchedAt: dossier?.fetchedAt ?? null,
    })
  } catch (e) {
    return json({ answer: `AI 回答失败：${(e as Error).message}` }, 502)
  }
}
