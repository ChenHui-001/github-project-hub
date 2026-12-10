import { json, currentUser, type Env } from '../_lib'
import type { SaveResult } from '../../src/types'

/** 为项目点亮 Star；未授权 / 失败返回明确状态，不抛错给前端收藏流程 */
export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const { token } = await currentUser(request, env)
  if (!token) {
    return json<SaveResult['star']>({ status: 'unauthorized', message: '未授权：请先登录 GitHub' })
  }
  let owner = ''
  let repo = ''
  let unstar = false
  try {
    const body = (await request.json()) as { owner?: string; repo?: string; unstar?: boolean }
    owner = body.owner || ''
    repo = body.repo || ''
    unstar = body.unstar === true
  } catch {
    return json<SaveResult['star']>({ status: 'failed', message: '请求参数错误' })
  }
  if (!owner || !repo) {
    return json<SaveResult['star']>({ status: 'failed', message: '缺少 owner / repo' })
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'gph',
  }
  try {
    const check = await fetch(`https://api.github.com/user/starred/${owner}/${repo}`, { headers })
    const isStarred = check.status === 204
    if (unstar) {
      if (!isStarred) {
        return json<SaveResult['star']>({
          status: 'starred',
          message: '该项目此前未 Star，无需取消',
        })
      }
      const del = await fetch(`https://api.github.com/user/starred/${owner}/${repo}`, {
        method: 'DELETE',
        headers,
      })
      if (del.status === 204) {
        return json<SaveResult['star']>({ status: 'unstarred', message: '已取消 Star' })
      }
      if (del.status === 401 || del.status === 403) {
        return json<SaveResult['star']>({
          status: 'unauthorized',
          message: 'Token 权限不足，未能取消 Star',
        })
      }
      return json<SaveResult['star']>({
        status: 'failed',
        message: `取消 Star 失败（HTTP ${del.status}）`,
      })
    }
    if (isStarred) {
      return json<SaveResult['star']>({ status: 'already', message: '该项目此前已 Star' })
    }
    const put = await fetch(`https://api.github.com/user/starred/${owner}/${repo}`, {
      method: 'PUT',
      headers,
    })
    if (put.status === 204) {
      return json<SaveResult['star']>({ status: 'starred', message: '已点亮 Star ⭐' })
    }
    if (put.status === 401 || put.status === 403) {
      return json<SaveResult['star']>({
        status: 'unauthorized',
        message: 'Token 权限不足，未能点亮 Star',
      })
    }
    return json<SaveResult['star']>({
      status: 'failed',
      message: `Star 失败（HTTP ${put.status}）`,
    })
  } catch (e) {
    return json<SaveResult['star']>({
      status: 'failed',
      message: `Star 请求异常：${(e as Error).message}`,
    })
  }
}
