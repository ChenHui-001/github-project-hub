import { json, currentUser, type Env } from '../_lib'

/**
 * 返回当前登录用户已 Star 的仓库 full_name 列表（最多 300 个）。
 * 未登录返回 401；前端据此校正收藏夹里的 starred 状态。
 */
export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const { token } = await currentUser(request, env)
  if (!token) return json({ fullNames: null, error: '未授权' }, 401)

  const fullNames: string[] = []
  try {
    for (let page = 1; page <= 3; page++) {
      const res = await fetch(`https://api.github.com/user/starred?per_page=100&page=${page}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'gph',
        },
      })
      if (!res.ok) return json({ fullNames: null, error: `GitHub ${res.status}` }, 502)
      const arr = (await res.json()) as { full_name?: string }[]
      if (!Array.isArray(arr) || arr.length === 0) break
      for (const item of arr) if (item.full_name) fullNames.push(item.full_name)
      if (arr.length < 100) break
    }
  } catch (e) {
    return json({ fullNames: null, error: (e as Error).message }, 502)
  }

  return json({ fullNames })
}
