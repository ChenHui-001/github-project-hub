import type { ChatMessage, LlmEnhancement, RepoMetaForLlm } from '../llm-core'
import type {
  AuthUser,
  DeployMode,
  Favorite,
  EnvInfo,
  ProjectAnalysis,
  SaveResult,
  StarTarget,
} from '../types'

/**
 * 后端抽象：两种部署模式共用同一套接口。
 * - cloudflare：OAuth + Star + D1 收藏，全部走 /api
 * - static：PAT（仅 sessionStorage）+ localStorage 收藏，纯前端
 */
export interface Backend {
  readonly mode: DeployMode
  currentUser(): Promise<AuthUser | null>
  /** 触发登录（Cloudflare 跳转 OAuth；static 弹出 PAT 输入） */
  login(): Promise<AuthUser | null>
  logout(): Promise<void>
  /** 服务端 LLM 分析（仅 Cloudflare 且已配置时可用，否则返回 null） */
  analyzeServer(meta: RepoMetaForLlm, readme: string): Promise<LlmEnhancement | null>
  /** 服务端完整分析：抓取 GitHub + 规则分析 + AI 增强；不可用返回 null */
  analyzeUrl(url: string): Promise<{ analysis: ProjectAnalysis; source: string } | null>
  /** 为项目点亮/取消 Star（需要登录）；返回状态与说明 */
  star(target: StarTarget): Promise<SaveResult['star']>
  /** 就某个收藏项目向 AI 提问（支持多轮历史；force 跳过缓存重新抓取资料） */
  askProject(
    fav: Favorite,
    question: string,
    history?: ChatMessage[],
    force?: boolean,
  ): Promise<string>
  /** 当前登录用户已 Star 的 full_name 列表；未登录/不可用返回 null */
  listStarred(): Promise<string[] | null>
  listFavorites(): Promise<Favorite[]>
  addFavorite(fav: Favorite): Promise<Favorite>
  deleteFavorite(id: string): Promise<void>
}

/** 探测部署模式与服务端能力 */
export async function detectEnv(): Promise<EnvInfo> {
  try {
    const res = await fetch('./api/config', { headers: { Accept: 'application/json' } })
    if (res.ok) {
      const data = (await res.json()) as { mode?: DeployMode; llm?: boolean }
      if (data.mode === 'cloudflare') {
        return { mode: 'cloudflare', llmConfigured: Boolean(data.llm) }
      }
    }
  } catch {
    /* 静态站点没有 /api，属正常 */
  }
  return { mode: 'static', llmConfigured: false }
}
