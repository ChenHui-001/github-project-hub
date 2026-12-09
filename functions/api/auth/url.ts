import { json, type Env } from '../../_lib'

/** 返回 GitHub OAuth 授权地址（前端据此跳转） */
export const onRequest: PagesFunction<Env> = async ({ env }) => {
  if (!env.GITHUB_CLIENT_ID || !env.CALLBACK_URL) {
    return json({ error: '服务端未配置 GITHUB_CLIENT_ID / CALLBACK_URL' }, 500)
  }
  const state = crypto.randomUUID()
  const url = new URL('https://github.com/login/oauth/authorize')
  url.searchParams.set('client_id', env.GITHUB_CLIENT_ID)
  url.searchParams.set('redirect_uri', env.CALLBACK_URL)
  url.searchParams.set('scope', 'public_repo read:user')
  url.searchParams.set('state', state)
  // 简单 state 校验：临时写入 Cookie（正式场景可存 KV）
  const headers = {
    'Set-Cookie': `gph_oauth_state=${state}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
  }
  return json({ url: url.toString() }, 200, headers)
}
