// Cloudflare Pages Functions 的最小类型声明。
// 注意：Env 统一定义在 functions/_lib.ts，这里不再声明同名全局类型，避免重复定义。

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

/** Pages Functions 的处理器上下文（避免依赖 @cloudflare/workers-types） */
interface PagesFunctionCtx<E = Record<string, unknown>> {
  request: Request
  env: E
  params: Record<string, string>
  waitUntil(promise: Promise<unknown>): void
  next: (input?: Request | string, init?: RequestInit) => Promise<Response>
}

type PagesFunction<E = Record<string, unknown>> = (
  context: PagesFunctionCtx<E>,
) => Response | Promise<Response>

/** Cloudflare Cache API（用于仓库资料的短时缓存） */
interface Cache {
  match(request: Request | string): Promise<Response | undefined>
  put(request: Request | string, response: Response): Promise<void>
  delete(request: Request | string): Promise<boolean>
}

interface CacheStorage {
  default: Cache
}

declare const caches: CacheStorage
