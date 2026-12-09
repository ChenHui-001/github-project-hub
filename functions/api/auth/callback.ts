import { json, setSession, type Env } from '../../_lib'

/** GitHub OAuth 回调：code 换 token，写签名会话 Cookie */
export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url)
  const code = url.searchParams.get('code')
  const state = url.searchParams.get('state')
  const cookie = request.headers.get('Cookie') || ''
  const savedState = cookie.match(/(?:^|;\s*)gph_oauth_state=([^;]+)/)?.[1]

  if (!code) return json({ error: '缺少 code' }, 400)
  if (state && savedState && state !== savedState) return json({ error: 'state 校验失败' }, 400)

  const res = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      redirect_uri: env.CALLBACK_URL,
      code,
    }),
  })
  const data = (await res.json()) as { access_token?: string; error?: string }
  if (!data.access_token) return json({ error: data.error || '换取 token 失败' }, 400)

  const sessionCookie = await setSession(data.access_token, env)
  return new Response(
    `<!doctype html><meta charset="utf-8"><p>登录成功，正在返回…</p><script>location.replace('/')</script>`,
    {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': sessionCookie },
    },
  )
}
