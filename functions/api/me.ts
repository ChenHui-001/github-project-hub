import { json, currentUser, type Env } from '../_lib'

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const { user } = await currentUser(request, env)
  return json({ user })
}
