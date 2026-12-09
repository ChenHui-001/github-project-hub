import { json, type Env } from '../_lib'

export const onRequest: PagesFunction<Env> = async ({ env }) => {
  return json({
    mode: 'cloudflare',
    llm: Boolean(env.LLM_API_KEY),
  })
}
