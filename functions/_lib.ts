// Env 与 D1 类型（供 Pages Functions 使用）
export interface Env {
  DB: D1Database
  GITHUB_CLIENT_ID: string
  GITHUB_CLIENT_SECRET: string
  SESSION_SECRET: string
  CALLBACK_URL: string
  /** 可选：OpenAI 兼容接口，配置后启用服务端 AI 分析 */
  LLM_BASE_URL?: string
  LLM_API_KEY?: string
  LLM_MODEL?: string
  /** 可选：服务端抓取 GitHub 用的 token（提升限流额度） */
  GITHUB_TOKEN?: string
}

import type { AuthUser, Favorite } from '../src/types'

export function json<T = unknown>(
  body: T,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  })
}

/** 极简 HMAC 签名 Cookie（Web Crypto） */
async function hmac(data: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data))
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export async function setSession(token: string, env: Env): Promise<string> {
  const sig = await hmac(token, env.SESSION_SECRET)
  const value = `${token}.${sig}`
  return `gph_session=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800`
}

export async function readSession(request: Request, env: Env): Promise<string | null> {
  const cookie = request.headers.get('Cookie') || ''
  const m = cookie.match(/(?:^|;\s*)gph_session=([^;]+)/)
  if (!m) return null
  const value = decodeURIComponent(m[1])
  const idx = value.lastIndexOf('.')
  if (idx < 0) return null
  const token = value.slice(0, idx)
  const sig = value.slice(idx + 1)
  if ((await hmac(token, env.SESSION_SECRET)) !== sig) return null
  return token
}

export async function currentUser(
  request: Request,
  env: Env,
): Promise<{ user: AuthUser | null; token: string | null }> {
  const token = await readSession(request, env)
  if (!token) return { user: null, token: null }
  const res = await fetch('https://api.github.com/user', {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'gph',
    },
  })
  if (!res.ok) return { user: null, token: null }
  const u = (await res.json()) as { login: string; avatar_url: string; name: string | null }
  return { user: { login: u.login, avatarUrl: u.avatar_url, name: u.name }, token }
}

/** 把 D1 行转成 Favorite */
export function rowToFavorite(row: Record<string, unknown>): Favorite {
  return {
    id: String(row.id),
    name: String(row.name),
    category: String(row.category),
    url: String(row.url),
    description: String(row.description),
    features: JSON.parse(String(row.features || '[]')) as string[],
    scenarios: JSON.parse(String(row.scenarios || '[]')) as string[],
    highlights: JSON.parse(String(row.highlights || '[]')) as string[],
    collection: String(row.collection || '默认收藏夹'),
    starred: row.starred === 1,
    starError: row.star_error ? String(row.star_error) : undefined,
    createdAt: String(row.created_at),
  }
}
