// Cloudflare Pages Functions 环境类型（D1 + 环境变量）
interface Env {
  DB: D1Database
  GITHUB_CLIENT_ID: string
  GITHUB_CLIENT_SECRET: string
  SESSION_SECRET: string
  CALLBACK_URL: string
  LLM_BASE_URL?: string
  LLM_API_KEY?: string
  LLM_MODEL?: string
}

interface D1Database {
  prepare(query: string): D1PreparedStatement
  batch(statements: D1PreparedStatement[]): Promise<unknown[]>
}

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement
  first<T = unknown>(colName?: string): Promise<T | null>
  all<T = unknown>(): Promise<{ results: T[] }>
  run(): Promise<{ success: boolean }>
}

/** Pages Functions 的处理器上下文（最小可用声明，避免依赖 @cloudflare/workers-types） */
interface PagesFunctionCtx<E = Env> {
  request: Request
  env: E
  params: Record<string, string>
  waitUntil(promise: Promise<unknown>): void
  next: (input?: Request | string, init?: RequestInit) => Promise<Response>
}
type PagesFunction<E = Env> = (context: PagesFunctionCtx<E>) => Response | Promise<Response>
