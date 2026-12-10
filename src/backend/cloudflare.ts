import type { ChatMessage, LlmEnhancement, RepoMetaForLlm } from '../llm-core'
import type { AuthUser, Favorite, ProjectAnalysis, SaveResult, StarTarget } from '../types'
import type { Backend } from './interface'

/** Cloudflare 模式：所有状态与操作由 Pages Functions 提供 */
export class CloudflareBackend implements Backend {
  readonly mode = 'cloudflare' as const

  private async api<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`./api${path}`, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json', ...(init?.headers || {}) },
      ...init,
    })
    const body = (await res.json().catch(() => ({}))) as T & { error?: string }
    if (!res.ok) throw new Error(body?.error || `请求失败（HTTP ${res.status}）`)
    return body
  }

  async currentUser(): Promise<AuthUser | null> {
    const r = await this.api<{ user: AuthUser | null }>('/me')
    return r.user
  }

  async login(): Promise<AuthUser | null> {
    const r = await this.api<{ url: string }>('/auth/url')
    window.location.href = r.url
    return null
  }

  async logout(): Promise<void> {
    await this.api('/auth/logout', { method: 'POST' })
  }

  async analyzeServer(meta: RepoMetaForLlm, readme: string): Promise<LlmEnhancement | null> {
    try {
      const r = await this.api<{ ok: boolean; enhancement?: LlmEnhancement }>('/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ meta, readme }),
      })
      return r.enhancement ?? null
    } catch {
      return null
    }
  }

  async analyzeUrl(url: string): Promise<{ analysis: ProjectAnalysis; source: string } | null> {
    try {
      const r = await this.api<{ ok: boolean; analysis?: ProjectAnalysis; source?: string }>(
        '/analyze',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url }),
        },
      )
      if (!r.ok || !r.analysis) return null
      return { analysis: r.analysis, source: r.source || 'heuristic' }
    } catch {
      return null
    }
  }

  async star(target: StarTarget): Promise<SaveResult['star']> {
    try {
      const r = await this.api<SaveResult['star']>('/star', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(target),
      })
      return r
    } catch (e) {
      return { status: 'failed', message: (e as Error).message }
    }
  }

  async askProject(
    fav: Favorite,
    question: string,
    history: ChatMessage[] = [],
    force = false,
  ): Promise<string> {
    try {
      const r = await this.api<{ answer?: string }>('/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fav, question, history, force }),
      })
      return r.answer || 'AI 未返回内容'
    } catch (e) {
      return `AI 回答失败：${(e as Error).message}`
    }
  }

  async listStarred(): Promise<string[] | null> {
    try {
      const r = await this.api<{ fullNames: string[] | null }>('/starred')
      return r.fullNames
    } catch {
      return null
    }
  }

  async listFavorites(): Promise<Favorite[]> {
    const r = await this.api<{ favorites: Favorite[] }>('/favorites')
    return r.favorites
  }

  async addFavorite(fav: Favorite): Promise<Favorite> {
    const r = await this.api<{ favorite: Favorite }>('/favorites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fav),
    })
    return r.favorite
  }

  async deleteFavorite(id: string): Promise<void> {
    await this.api(`/favorites?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
  }
}
