import type { LlmEnhancement } from '../llm-core'
import type { AuthUser, Favorite, SaveResult, StarTarget } from '../types'
import type { Backend } from './interface'

const PAT_KEY = 'gph.pat'
const USER_KEY = 'gph.user'
const FAV_KEY = 'gph.favorites'

/**
 * 纯静态模式（GitHub Pages）：
 * - PAT 只存 sessionStorage，不落盘、不发往任何第三方
 * - 收藏存 localStorage，不需要登录
 * - Star 直接调用 GitHub API（浏览器 CORS 支持）
 */
export class StaticBackend implements Backend {
  readonly mode = 'static' as const

  private get token(): string {
    return sessionStorage.getItem(PAT_KEY) || ''
  }

  async currentUser(): Promise<AuthUser | null> {
    const raw = sessionStorage.getItem(USER_KEY)
    if (!raw || !this.token) return null
    try {
      return JSON.parse(raw) as AuthUser
    } catch {
      return null
    }
  }

  async login(): Promise<AuthUser | null> {
    const token = window.prompt(
      '输入 GitHub Personal Access Token（仅存于本次会话的 sessionStorage，用于点亮 Star）\n需要 public_repo 权限：',
      this.token,
    )
    if (token === null || !token.trim()) return null
    sessionStorage.setItem(PAT_KEY, token.trim())
    try {
      const res = await fetch('https://api.github.com/user', {
        headers: { Authorization: `Bearer ${token.trim()}`, Accept: 'application/vnd.github+json' },
      })
      if (!res.ok) {
        sessionStorage.removeItem(PAT_KEY)
        throw new Error(`Token 验证失败（HTTP ${res.status}），请检查权限`)
      }
      const u = (await res.json()) as { login: string; avatar_url: string; name: string | null }
      const user: AuthUser = { login: u.login, avatarUrl: u.avatar_url, name: u.name }
      sessionStorage.setItem(USER_KEY, JSON.stringify(user))
      return user
    } catch (e) {
      window.alert((e as Error).message)
      return null
    }
  }

  async logout(): Promise<void> {
    sessionStorage.removeItem(PAT_KEY)
    sessionStorage.removeItem(USER_KEY)
  }

  /** 静态模式没有服务端，永远返回 null，由前端走本地 LLM 或规则分析 */
  async analyzeServer(): Promise<LlmEnhancement | null> {
    return null
  }

  /** 静态模式没有服务端抓取能力 */
  async analyzeUrl(): Promise<null> {
    return null
  }

  async star(target: StarTarget): Promise<SaveResult['star']> {
    if (!this.token) {
      return { status: 'unauthorized', message: '未授权：请先登录 GitHub 后再点亮 Star' }
    }
    const { owner, repo } = target
    try {
      const check = await fetch(`https://api.github.com/user/starred/${owner}/${repo}`, {
        headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/vnd.github+json' },
      })
      if (check.status === 204) return { status: 'already', message: '该项目此前已 Star' }
      const res = await fetch(`https://api.github.com/user/starred/${owner}/${repo}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/vnd.github+json' },
      })
      if (res.status === 204) return { status: 'starred', message: '已点亮 Star ⭐' }
      if (res.status === 401 || res.status === 403) {
        return { status: 'unauthorized', message: 'Token 无效或权限不足，未能点亮 Star' }
      }
      return { status: 'failed', message: `Star 失败（HTTP ${res.status}）` }
    } catch (e) {
      return { status: 'failed', message: `Star 请求异常：${(e as Error).message}` }
    }
  }

  async listStarred(): Promise<string[] | null> {
    if (!this.token) return null
    const fullNames: string[] = []
    try {
      for (let page = 1; page <= 3; page++) {
        const res = await fetch(`https://api.github.com/user/starred?per_page=100&page=${page}`, {
          headers: {
            Authorization: `Bearer ${this.token}`,
            Accept: 'application/vnd.github+json',
            'User-Agent': 'gph',
          },
        })
        if (!res.ok) return null
        const arr = (await res.json()) as { full_name?: string }[]
        if (!Array.isArray(arr) || arr.length === 0) break
        for (const item of arr) if (item.full_name) fullNames.push(item.full_name)
        if (arr.length < 100) break
      }
    } catch {
      return null
    }
    return fullNames
  }

  private readFavorites(): Favorite[] {
    try {
      return JSON.parse(localStorage.getItem(FAV_KEY) || '[]') as Favorite[]
    } catch {
      return []
    }
  }

  async listFavorites(): Promise<Favorite[]> {
    return this.readFavorites().sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  async addFavorite(fav: Favorite): Promise<Favorite> {
    const all = this.readFavorites()
    const idx = all.findIndex((f) => f.url === fav.url)
    if (idx >= 0) all[idx] = { ...fav, id: all[idx].id }
    else all.unshift(fav)
    localStorage.setItem(FAV_KEY, JSON.stringify(all))
    return fav
  }

  async deleteFavorite(id: string): Promise<void> {
    localStorage.setItem(FAV_KEY, JSON.stringify(this.readFavorites().filter((f) => f.id !== id)))
  }
}
