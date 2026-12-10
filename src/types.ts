/** 分析结果：一次 GitHub 项目分析的产物 */
export interface ProjectAnalysis {
  /** 项目名（仓库名） */
  name: string
  /** owner/repo */
  fullName: string
  /** 项目分类 */
  category: string
  /** 项目地址 */
  url: string
  /** 项目介绍（一句话） */
  description: string
  /** 主要功能 */
  features: string[]
  /** 适用场景 */
  scenarios: string[]
  /** 简要亮点 */
  highlights: string[]
  /** 主语言 */
  language: string | null
  /** star 数 */
  stars: number
  /** fork 数 */
  forks: number
  /** topics 标签 */
  topics: string[]
  /** 许可证 */
  license: string | null
  /** 分析时间 ISO */
  analyzedAt: string
}

/** 收藏记录：收藏夹里保存的字段 */
export interface Favorite {
  id: string
  /** 项目名 */
  name: string
  /** 项目分类 */
  category: string
  /** 项目地址 */
  url: string
  /** 项目介绍 */
  description: string
  /** 主要功能 */
  features: string[]
  /** 适用场景 */
  scenarios: string[]
  /** 简要亮点 */
  highlights: string[]
  /** 收藏夹名称 */
  collection: string
  /** 是否已点亮 Star */
  starred: boolean
  /** Star 失败原因（未授权 / API 失败等） */
  starError?: string
  /** 收藏时间 ISO */
  createdAt: string
}

/** 收藏操作结果 */
export interface SaveResult {
  favorite: Favorite
  star: {
    status: 'starred' | 'already' | 'unstarred' | 'unauthorized' | 'failed' | 'skipped'
    message: string
  }
}

/** 运行时部署模式 */
export type DeployMode = 'cloudflare' | 'static'

/** 分析来源 */
export type AnalyzeSource = 'heuristic' | 'llm-server' | 'llm-local'

/** 部署环境探测结果 */
export interface EnvInfo {
  mode: DeployMode
  /** Cloudflare 服务端是否配置了 LLM（环境变量） */
  llmConfigured: boolean
}

/** Star 目标 */
export interface StarTarget {
  owner: string
  repo: string
  /** true = 取消 Star（DELETE），默认点亮（PUT） */
  unstar?: boolean
}

/** AI 问答结果 */
export interface AskAnswer {
  answer: string
  source: 'ai' | 'error'
}

/** 当前用户（Cloudflare OAuth 下） */
export interface AuthUser {
  login: string
  avatarUrl: string
  name: string | null
}

/** 后端 API 响应通用包装 */
export interface ApiOk<T> {
  ok: true
  data: T
}
export interface ApiErr {
  ok: false
  error: string
  code?: string
}
export type ApiResponse<T> = ApiOk<T> | ApiErr
