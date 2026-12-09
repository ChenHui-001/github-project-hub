import { json, type Env } from '../../_lib'

export const onRequest: PagesFunction<Env> = async () => {
  return json({ ok: true }, 200, {
    'Set-Cookie': 'gph_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0',
  })
}
