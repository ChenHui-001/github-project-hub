/** 仓库资料包：把散落的仓库信息整理成给模型用的上下文文本 */
export interface RepoDossier {
  fullName: string
  text: string
  fetchedAt: string
  /** 是否来自缓存 */
  cached: boolean
}

/** 缓存有效期（秒）：10 分钟内复用，避免每次提问都轰炸 GitHub */
const CACHE_TTL = 600

const ghHeaders = (token?: string): Record<string, string> => {
  const h: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'github-project-hub',
  }
  if (token) h.Authorization = `Bearer ${token}`
  return h
}

async function ghJson<T>(path: string, token?: string, signal?: AbortSignal): Promise<T | null> {
  try {
    const res = await fetch(`https://api.github.com${path}`, { headers: ghHeaders(token), signal })
    if (!res.ok) return null
    return (await res.json()) as T
  } catch {
    return null
  }
}

function b64ToUtf8(b64: string): string {
  const bin = atob(b64.replace(/\s/g, ''))
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

interface RepoMeta {
  full_name: string
  description: string | null
  language: string | null
  stargazers_count: number
  forks_count: number
  open_issues_count: number
  topics?: string[]
  license: { spdx_id: string } | null
  default_branch: string
  archived: boolean
  pushed_at: string
  created_at: string
  size: number
  homepage: string | null
}

interface ContentItem {
  name: string
  type: string
  size?: number
}

interface FileContent {
  content?: string
  encoding?: string
}

/** 真正去 GitHub 抓资料，组装成可读文本 */
async function fetchDossier(
  owner: string,
  repo: string,
  token?: string,
): Promise<{ fullName: string; text: string } | null> {
  const signal = AbortSignal.timeout(15000)
  const meta = await ghJson<RepoMeta>(`/repos/${owner}/${repo}`, token, signal)
  if (!meta) return null

  // 并发抓取其余资料，任一失败不影响整体
  const [readme, contents, pkg, release] = await Promise.all([
    ghJson<FileContent>(`/repos/${owner}/${repo}/readme`, token, signal),
    ghJson<ContentItem[]>(`/repos/${owner}/${repo}/contents`, token, signal),
    ghJson<FileContent>(`/repos/${owner}/${repo}/contents/package.json`, token, signal),
    ghJson<{ tag_name?: string; name?: string; published_at?: string }>(
      `/repos/${owner}/${repo}/releases/latest`,
      token,
      signal,
    ),
  ])

  const lines: string[] = []
  lines.push('=== 仓库元数据 ===')
  lines.push(`全名：${meta.full_name}`)
  if (meta.description) lines.push(`描述：${meta.description}`)
  lines.push(
    `语言：${meta.language || '未知'}｜Star：${meta.stargazers_count}｜Fork：${meta.forks_count}｜未关闭 Issue：${meta.open_issues_count}`,
  )
  if (meta.license?.spdx_id && meta.license.spdx_id !== 'NOASSERTION') {
    lines.push(`许可证：${meta.license.spdx_id}`)
  }
  lines.push(`默认分支：${meta.default_branch}｜仓库大小：${Math.round(meta.size / 1024)} MB`)
  lines.push(`创建于 ${meta.created_at?.slice(0, 10)}｜最近推送 ${meta.pushed_at?.slice(0, 10)}`)
  if (meta.archived) lines.push('注意：仓库已归档（停止维护）')
  if (meta.homepage) lines.push(`主页：${meta.homepage}`)
  if (meta.topics?.length) lines.push(`Topics：${meta.topics.join(', ')}`)
  if (release?.tag_name) {
    lines.push(
      `最新 Release：${release.tag_name}${release.name ? `（${release.name}）` : ''} ${release.published_at?.slice(0, 10) || ''}`,
    )
  }

  if (contents?.length) {
    const dirs = contents.filter((c) => c.type === 'dir').map((c) => `${c.name}/`)
    const files = contents.filter((c) => c.type === 'file').map((c) => c.name)
    lines.push('', '=== 顶层结构 ===')
    if (dirs.length) lines.push(`目录：${dirs.slice(0, 30).join(' ')}`)
    if (files.length) lines.push(`文件：${files.slice(0, 40).join(' ')}`)
  }

  if (pkg?.content) {
    try {
      const json = JSON.parse(b64ToUtf8(pkg.content)) as {
        name?: string
        version?: string
        description?: string
        scripts?: Record<string, string>
        dependencies?: Record<string, string>
        devDependencies?: Record<string, string>
      }
      lines.push('', '=== package.json ===')
      if (json.name) lines.push(`name：${json.name}${json.version ? `@${json.version}` : ''}`)
      if (json.description) lines.push(`description：${json.description}`)
      const scripts = Object.keys(json.scripts || {})
      if (scripts.length) lines.push(`scripts：${scripts.slice(0, 12).join(', ')}`)
      const deps = Object.keys(json.dependencies || {})
      if (deps.length) lines.push(`dependencies（${deps.length}）：${deps.slice(0, 25).join(', ')}`)
      const devDeps = Object.keys(json.devDependencies || {})
      if (devDeps.length)
        lines.push(`devDependencies（${devDeps.length}）：${devDeps.slice(0, 20).join(', ')}`)
    } catch {
      /* package.json 解析失败忽略 */
    }
  }

  if (readme?.content) {
    try {
      const text = b64ToUtf8(readme.content).slice(0, 7000)
      lines.push('', '=== README（节选） ===', text)
    } catch {
      /* 解码失败忽略 */
    }
  }

  if (lines.length <= 2) return null
  return { fullName: meta.full_name, text: lines.join('\n') }
}

/** 取仓库资料：优先命中边缘缓存，未命中再抓 GitHub 并写回缓存 */
export async function getDossier(
  url: string,
  token: string | undefined,
  opts: { force?: boolean } = {},
): Promise<RepoDossier | null> {
  const m = url.match(/github\.com\/([^/\s]+)\/([^/\s#?]+)/)
  if (!m) return null
  const owner = m[1]
  const repo = m[2].replace(/\.git$/, '')
  const fullName = `${owner}/${repo}`
  const now = new Date().toISOString()

  const cache = (globalThis as { caches?: { default: Cache } }).caches?.default
  const cacheKey = new Request(`https://gph-cache.internal/repo/${fullName}`)

  if (cache && !opts.force) {
    try {
      const hit = await cache.match(cacheKey)
      if (hit) {
        const data = (await hit.json()) as { text: string; fetchedAt: string }
        return { fullName, text: data.text, fetchedAt: data.fetchedAt, cached: true }
      }
    } catch {
      /* 缓存不可用，继续抓取 */
    }
  }

  const fresh = await fetchDossier(owner, repo, token)
  if (!fresh) return null

  if (cache) {
    try {
      await cache.put(
        cacheKey,
        new Response(JSON.stringify({ text: fresh.text, fetchedAt: now }), {
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': `public, max-age=${CACHE_TTL}`,
          },
        }),
      )
    } catch {
      /* 写缓存失败不影响返回 */
    }
  }

  return { fullName, text: fresh.text, fetchedAt: now, cached: false }
}
