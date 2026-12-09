import { json, rowToFavorite, type Env } from '../_lib'
import type { Favorite } from '../../src/types'

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  if (request.method === 'GET') {
    const { results } = await env.DB.prepare(
      'SELECT * FROM favorites ORDER BY created_at DESC',
    ).all<Record<string, unknown>>()
    return json({ favorites: results.map(rowToFavorite) })
  }

  if (request.method === 'POST') {
    let fav: Favorite
    try {
      fav = (await request.json()) as Favorite
    } catch {
      return json({ error: '请求体错误' }, 400)
    }
    if (!fav.name || !fav.url) return json({ error: '缺少项目名或地址' }, 400)
    await env.DB.prepare(
      `INSERT INTO favorites (id, name, category, url, description, features, scenarios, highlights, collection, starred, star_error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(url) DO UPDATE SET
         name=excluded.name, category=excluded.category, description=excluded.description,
         features=excluded.features, scenarios=excluded.scenarios, highlights=excluded.highlights,
         starred=excluded.starred, star_error=excluded.star_error, created_at=excluded.created_at`,
    )
      .bind(
        fav.id,
        fav.name,
        fav.category,
        fav.url,
        fav.description,
        JSON.stringify(fav.features || []),
        JSON.stringify(fav.scenarios || []),
        JSON.stringify(fav.highlights || []),
        fav.collection || '默认收藏夹',
        fav.starred ? 1 : 0,
        fav.starError || null,
        fav.createdAt,
      )
      .run()
    return json({ favorite: fav })
  }

  if (request.method === 'DELETE') {
    const id = new URL(request.url).searchParams.get('id')
    if (!id) return json({ error: '缺少 id' }, 400)
    await env.DB.prepare('DELETE FROM favorites WHERE id = ?').bind(id).run()
    return json({ ok: true })
  }

  return json({ error: '不支持的方法' }, 405)
}
