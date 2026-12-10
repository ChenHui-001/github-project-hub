import './style.css'
import { collectRepoContext, parseGithubUrl } from './analyzer'
import { CloudflareBackend } from './backend/cloudflare'
import { StaticBackend } from './backend/static'
import { detectEnv, type Backend } from './backend/interface'
import { DEFAULT_LLM, mergeEnhancement, requestLlm, type ChatMessage } from './llm-core'
import { hasLocalLlm, loadLlmConfig, requestProxy, saveLlmConfig } from './llm'
import type { AnalyzeSource, AuthUser, EnvInfo, Favorite, ProjectAnalysis } from './types'

const app = document.querySelector<HTMLDivElement>('#app')!

const SOURCE_LABEL: Record<AnalyzeSource, string> = {
  heuristic: '本地规则分析',
  'llm-server': 'AI 分析 · 服务端',
  'llm-local': 'AI 分析 · 本地',
}

let backend: Backend = new StaticBackend()
let envInfo: EnvInfo = { mode: 'static', llmConfigured: false }
let user: AuthUser | null = null
let current: ProjectAnalysis | null = null
let source: AnalyzeSource = 'heuristic'
let favorites: Favorite[] = []
let view: 'favorites' | 'about' = 'favorites'
let layout: 'card' | 'list' = 'card'
let search = ''
let busy = false
let busyText = ''
let askFav: Favorite | null = null
let askBusy = false
let askQuestion = ''
let askHistory: ChatMessage[] = []
let askForce = false
const ASK_KEY = 'gph.askHistory'
let settingsOpen = false

/* ── 主题：深色 / 浅色，存 localStorage ── */
const THEME_KEY = 'gph.theme'
type Theme = 'dark' | 'light'
let theme: Theme = (() => {
  try {
    return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
})()

function applyTheme(): void {
  document.documentElement.dataset.theme = theme
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (meta) meta.content = theme === 'light' ? '#f6f8fa' : '#0d1117'
}

function toggleTheme(): void {
  theme = theme === 'dark' ? 'light' : 'dark'
  try {
    localStorage.setItem(THEME_KEY, theme)
  } catch {
    /* 隐私模式忽略 */
  }
  applyTheme()
}

applyTheme()

function esc(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  )
}

/** 复制文本到剪贴板；非安全上下文或旧浏览器回退到 execCommand */
async function copyText(text: string): Promise<boolean> {
  if (!text) return false
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* 继续尝试回退方案 */
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.top = '-1000px'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    ta.setSelectionRange(0, text.length)
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

/** 复制按钮：图标式，点击后短暂显示「已复制」 */
function copyButton(url: string, label = '⧉', size: 'sm' | 'md' = 'sm'): string {
  return `<button class="icon-copy ${size}" data-act="copy-url" data-url="${esc(url)}" title="复制项目地址" aria-label="复制项目地址">${label}</button>`
}

function uuid(): string {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/** 按项目 URL 读取/保存对话历史（localStorage，最多 20 条） */
function loadAskHistory(url: string): ChatMessage[] {
  try {
    const all = JSON.parse(localStorage.getItem(ASK_KEY) || '{}') as Record<string, ChatMessage[]>
    const arr = all[url]
    return Array.isArray(arr) ? arr.slice(-20) : []
  } catch {
    return []
  }
}
function saveAskHistory(url: string, history: ChatMessage[]): void {
  try {
    const all = JSON.parse(localStorage.getItem(ASK_KEY) || '{}') as Record<string, ChatMessage[]>
    all[url] = history.slice(-20)
    localStorage.setItem(ASK_KEY, JSON.stringify(all))
  } catch {
    /* 隐私模式忽略 */
  }
}

async function init() {
  // 先出界面，避免等接口导致空白期显得卡
  render()
  envInfo = await detectEnv()
  backend = envInfo.mode === 'cloudflare' ? new CloudflareBackend() : new StaticBackend()

  // 用户信息与收藏并行拉取，减少一次往返
  const [u, favs] = await Promise.all([backend.currentUser(), backend.listFavorites()])
  user = u
  favorites = favs

  // 登录跳转回来后，继续完成之前请求的 Star
  const pending = sessionStorage.getItem('gph.pendingStar')
  if (pending && user) {
    sessionStorage.removeItem('gph.pendingStar')
    void doStar(pending)
  }
  render()

  // Star 状态校正放到后台，不阻塞首屏
  if (user)
    void syncStarred().then(() => {
      if (!refreshFavoritesView()) render()
    })
}

/** 用 GitHub 上真实的 Star 列表校正收藏夹状态（解决「已 Star 仍显示未 Star」） */
async function syncStarred() {
  if (!user) return
  const names = await backend.listStarred()
  if (!names) return
  const set = new Set(names.map((n) => n.toLowerCase()))
  knownStarred.clear()
  for (const n of set) knownStarred.add(n)
  let changed = false
  for (const f of favorites) {
    const parsed = parseGithubUrl(f.url)
    if (!parsed) continue
    const isStarred = set.has(`${parsed.owner}/${parsed.repo}`.toLowerCase())
    if (f.starred !== isStarred) {
      f.starred = isStarred
      if (isStarred) f.starError = undefined
      await backend.addFavorite(f)
      changed = true
    }
  }
  if (changed) favorites = await backend.listFavorites()
}

function render() {
  // 重建 DOM 会丢滚动位置，先记住再恢复，避免看起来像整页刷新
  const scrollY = window.scrollY
  app.innerHTML = `
    <header class="topbar">
      <div class="brand" data-act="home">
        <span class="logo">GH</span>
        <div><strong>项目分析 · 收藏夹</strong><small>GitHub Project Hub</small></div>
      </div>
      <div class="nav">
        <button class="nav-btn ${view === 'favorites' ? 'active' : ''}" data-act="view-favorites">收藏夹 <span class="badge">${favorites.length}</span></button>
        <button class="nav-btn ${view === 'about' ? 'active' : ''}" data-act="view-about">说明</button>
      </div>
      <div class="auth">
        <button class="icon-btn" data-act="toggle-theme" title="${theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}" aria-label="切换主题">${theme === 'dark' ? '☀' : '🌙'}</button>
        <button class="icon-btn" data-act="settings-open" title="AI 分析设置" aria-label="AI 分析设置">⚙</button>
        <span class="mode-tag">${envInfo.mode === 'cloudflare' ? 'Cloudflare' : '静态站'}</span>
        ${
          user
            ? `
          <img class="avatar" src="${esc(user.avatarUrl)}" alt="" />
          <span class="uname">${esc(user.login)}</span>
          <button class="btn ghost sm" data-act="logout">退出</button>
        `
            : `<button class="btn sm" data-act="login">登录 GitHub</button>`
        }
      </div>
    </header>

    <main>
      ${view === 'favorites' ? renderAnalyze() : renderAbout()}
      ${view === 'favorites' ? renderResult() : ''}
      ${view === 'favorites' ? renderFavorites() : ''}
    </main>

    ${renderSettings()}
    ${renderAskDialog()}
    <div id="toast" class="toast" aria-live="polite"></div>
  `
  bind()
  if (scrollY > 0) window.scrollTo(0, scrollY)
}

/** 只重绘收藏列表区域与角标，不重建整页（Star 切换等局部状态变化用） */
function refreshFavoritesView(): boolean {
  const panel = document.querySelector('.favorites')
  if (!panel) return false
  const tmp = document.createElement('div')
  tmp.innerHTML = renderFavorites()
  const next = tmp.firstElementChild
  if (!next) return false
  panel.replaceWith(next)
  const badge = document.querySelector('.nav-btn .badge')
  if (badge) badge.textContent = String(favorites.length)
  bind()
  return true
}

function renderAnalyze() {
  return `
    <section class="panel analyze">
      <h1>分析一个 GitHub 项目</h1>
      <p class="muted">粘贴项目地址，生成项目名、分类、主要功能、适用场景与亮点${envInfo.llmConfigured || hasLocalLlm(loadLlmConfig()) ? '（AI 增强）' : ''}</p>
      <div class="search-row">
        <input id="url-input" type="url" placeholder="https://github.com/owner/repo 或 owner/repo" autocomplete="off" />
        <button class="btn primary" data-act="analyze" ${busy ? 'disabled' : ''}>${busy ? busyText || '分析中…' : '分析项目'}</button>
      </div>
      <div class="examples muted">示例：
        <button class="link" data-act="example" data-url="facebook/react">facebook/react</button>
        <button class="link" data-act="example" data-url="vitejs/vite">vitejs/vite</button>
        <button class="link" data-act="example" data-url="Minglink/dsh-jailbreak-workflow">Minglink/dsh-jailbreak-workflow</button>
      </div>
    </section>
  `
}

function renderResult() {
  if (!current) return ''
  const a = current
  return `
    <section class="panel result">
      <div class="result-head">
        <div class="result-title">
          <span class="chip">${esc(a.category)}</span>
          <span class="chip ghost">${SOURCE_LABEL[source]}</span>
          <h2>${esc(a.name)} <small>${esc(a.fullName)}</small></h2>
        </div>
        <div class="result-actions">
          <button class="btn primary" data-act="save" ${busy ? 'disabled' : ''}>收藏</button>
          <button class="btn" data-act="star" ${busy ? 'disabled' : ''} title="${user ? '点亮 Star' : '需要登录 GitHub'}">⭐ 点亮 Star</button>
        </div>
      </div>
      <p class="desc">${esc(a.description)}</p>
      <div class="grid2">
        <div><h3>主要功能</h3><ul>${a.features.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div>
        <div><h3>适用场景</h3><ul>${a.scenarios.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></div>
      </div>
      <div class="highlights"><h3>简要亮点</h3><div>${a.highlights.map((h) => `<span class="tag">${esc(h)}</span>`).join('')}</div></div>
      <div class="fc-linkrow">
        <a class="repo-link" href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.url)} ↗</a>
        ${copyButton(a.url, '⧉ 复制地址', 'md')}
      </div>
    </section>
  `
}

function renderFavorites() {
  const kw = search.trim().toLowerCase()
  const list = favorites.filter(
    (f) =>
      !kw || [f.name, f.category, f.description, f.url].some((v) => v.toLowerCase().includes(kw)),
  )
  return `
    <section class="panel favorites">
      <div class="fav-head">
        <div><h2>我的收藏夹</h2><span class="muted">共 ${favorites.length} 个项目</span></div>
        <div class="tools">
          <input id="fav-search" class="sm-input" placeholder="搜索项目名 / 分类 / 地址" value="${esc(search)}" />
          <div class="seg">
            <button class="${layout === 'card' ? 'on' : ''}" data-act="layout-card">卡片</button>
            <button class="${layout === 'list' ? 'on' : ''}" data-act="layout-list">列表</button>
          </div>
        </div>
      </div>
      ${
        list.length === 0
          ? `<div class="empty">${favorites.length ? '没有匹配的收藏' : '还没有收藏。分析项目后点击「收藏」即可加入。'}</div>`
          : layout === 'card'
            ? `<div class="cards">${list.map(cardHtml).join('')}</div>`
            : `<div class="table">${list.map(listHtml).join('')}</div>`
      }
    </section>
  `
}

function starBadge(f: Favorite): string {
  if (f.starred) return '<span class="star ok">已 Star</span>'
  if (f.starError) return `<span class="star err" title="${esc(f.starError)}">Star 未成功</span>`
  return '<span class="star none">未 Star</span>'
}

function starButton(f: Favorite): string {
  const label = f.starred ? '取消 Star' : '点亮 Star'
  return `<button class="btn act ${f.starred ? 'btn-unstar' : 'btn-star'}" data-act="star-fav" data-id="${esc(f.id)}">${label}</button>`
}

function aiButton(f: Favorite): string {
  return `<button class="btn act btn-ai" data-act="ask-open" data-id="${esc(f.id)}" title="向 AI 提问这个项目">✦ 问 AI</button>`
}

function deleteButton(f: Favorite): string {
  return `<button class="btn act btn-del" data-act="delete" data-id="${esc(f.id)}" title="从收藏夹移除">删除</button>`
}

function actionsHtml(f: Favorite): string {
  return `<div class="fc-actions">${aiButton(f)}${starButton(f)}${deleteButton(f)}</div>`
}

function cardHtml(f: Favorite): string {
  return `
    <article class="fav-card">
      <div class="fc-top">
        <h3 title="${esc(f.name)}">${esc(f.name)}</h3>
        ${starBadge(f)}
      </div>
      <div class="fc-tags"><span class="chip sm">${esc(f.category)}</span></div>
      <p class="fc-desc">${esc(f.description)}</p>
      <div class="fc-meta">
        <span>主要功能：${esc(f.features.slice(0, 3).join('、') || '—')}</span>
        <span>适用场景：${esc(f.scenarios.slice(0, 2).join('、') || '—')}</span>
      </div>
      <div class="fc-linkrow">
        <a class="fc-link" href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.url.replace(/^https?:\/\//, ''))} ↗</a>
        ${copyButton(f.url)}
      </div>
      ${f.starError ? `<div class="star-msg">${esc(f.starError)}</div>` : ''}
      ${actionsHtml(f)}
    </article>
  `
}

function listHtml(f: Favorite): string {
  return `
    <div class="tr">
      <div class="td name">${esc(f.name)}</div>
      <div class="td" data-label="分类">${esc(f.category)}</div>
      <div class="td desc-cell" data-label="介绍">${esc(f.description)}</div>
      <div class="td" data-label="Star">${starBadge(f)}</div>
      <div class="td" data-label="链接"><div class="link-row"><a href="${esc(f.url)}" target="_blank" rel="noopener">打开 ↗</a>${copyButton(f.url)}</div></div>
      <div class="td action-cell">${actionsHtml(f)}</div>
    </div>
  `
}

function renderAbout() {
  return `
    <section class="panel about">
      <h2>关于这个工具</h2>
      <ol>
        <li><strong>分析</strong>：输入 GitHub 地址，读取公开仓库信息生成结构化分析；配置 AI 后由模型生成更准确的功能/场景/亮点。</li>
        <li><strong>收藏</strong>：无需登录，确认有用后点「收藏」即可加入收藏夹。</li>
        <li><strong>点亮 Star</strong>：需要登录 GitHub；与收藏相互独立，Star 失败不影响已收藏的记录。</li>
        <li><strong>查看</strong>：收藏夹保存项目名、分类、地址与介绍，支持卡片 / 列表切换与搜索。</li>
      </ol>
      <h3>部署模式</h3>
      <ul>
        <li><strong>Cloudflare Pages + D1</strong>：GitHub OAuth 登录、服务端点 Star、D1 持久化收藏；AI 分析可用环境变量配置。</li>
        <li><strong>GitHub Pages</strong>：纯静态；Token 仅存 sessionStorage，收藏存 localStorage（换设备不同步）。</li>
      </ul>
      <p class="muted">AI 分析为可选：服务端环境变量（Cloudflare）或浏览器本地设置均可，未配置时自动使用本地规则分析。</p>
    </section>
  `
}

function renderAskDialog() {
  if (!askFav) return ''
  const bubbles = askHistory
    .map(
      (m) => `
        <div class="chat-bubble ${m.role}">
          <div class="chat-who">${m.role === 'user' ? '你' : '✦ AI'}</div>
          <div class="chat-text">${esc(m.content).replace(/\n/g, '<br>')}</div>
        </div>`,
    )
    .join('')
  return `
    <div class="overlay" data-act="ask-close">
      <div class="settings-card ask-card" role="dialog" aria-modal="true" aria-label="问 AI">
        <div class="settings-head">
          <h2>✦ 问 AI · ${esc(askFav.name)}</h2>
          <div class="ask-head-actions">
            <button class="link" data-act="ask-refresh" title="跳过缓存重新抓取仓库资料">${askForce ? '✓ 将重新抓取' : '刷新资料'}</button>
            ${askHistory.length ? '<button class="link" data-act="ask-clear">清空对话</button>' : ''}
            <button class="icon-btn" data-act="ask-close" aria-label="关闭">✕</button>
          </div>
        </div>
        <p class="muted small">可以连续追问（如「它呢？」「展开第二点」），AI 会记住上下文。每次提问都会读取最新项目资料（10 分钟内走缓存）。</p>
        <div class="chat-log" id="chat-log">${bubbles || '<div class="chat-empty">还没有对话，问第一个问题吧。</div>'}${askBusy ? '<div class="chat-bubble assistant"><div class="chat-who">✦ AI</div><div class="chat-text muted">思考中…</div></div>' : ''}</div>
        <div class="ask-compose">
          <textarea id="ask-question" class="ask-input" rows="2" placeholder="输入你的问题，Enter 发送 / Shift+Enter 换行">${esc(askQuestion)}</textarea>
          <button class="btn primary" data-act="ask-send" ${askBusy ? 'disabled' : ''}>${askBusy ? '…' : '发送'}</button>
        </div>
      </div>
    </div>
  `
}

function renderSettings() {
  if (!settingsOpen) return ''
  const cfg = loadLlmConfig()
  return `
    <div class="overlay" data-act="settings-close">
      <div class="settings-card" role="dialog" aria-modal="true" aria-label="AI 分析设置">
        <div class="settings-head">
          <h2>AI 分析设置</h2>
          <button class="icon-btn" data-act="settings-close" aria-label="关闭">✕</button>
        </div>
        ${
          envInfo.llmConfigured
            ? '<p class="muted">服务端已配置 AI（Cloudflare 环境变量），将优先使用服务端分析；下面的本地设置仅在服务端不可用时生效。</p>'
            : '<p class="muted">填写 OpenAI 兼容接口即可启用 AI 分析；留空则使用本地规则分析。</p>'
        }
        <div class="field">
          <label for="llm-base">Base URL</label>
          <input id="llm-base" type="url" value="${esc(cfg.baseUrl)}" placeholder="https://api.openai.com/v1" />
        </div>
        <div class="field">
          <label for="llm-model">模型</label>
          <input id="llm-model" type="text" value="${esc(cfg.model)}" placeholder="gpt-4o-mini" />
        </div>
        <div class="field">
          <label for="llm-key">API Key</label>
          <input id="llm-key" type="password" value="${esc(cfg.apiKey)}" placeholder="sk-..." autocomplete="off" />
        </div>
        <div class="field">
          <label for="llm-proxy">分析代理地址（可选，推荐）</label>
          <input id="llm-proxy" type="url" value="${esc(cfg.proxy || '')}" placeholder="https://你的-worker.workers.dev/analyze" />
        </div>
        <p class="muted small">浏览器直连 LLM 接口常被 CORS 拦截；填写代理地址后由服务端代为请求。密钥仅存本机 localStorage，不上传到本工具服务器。</p>
        <div class="settings-foot">
          <button class="btn ghost" data-act="settings-clear">清除配置</button>
          <span class="spacer"></span>
          <button class="btn" data-act="settings-close">取消</button>
          <button class="btn primary" data-act="settings-save">保存</button>
        </div>
      </div>
    </div>
  `
}

let delegatesBound = false

function bind() {
  // 事件委托只挂一次：局部重绘后不会重复绑定，避免一次点击触发多次
  if (!delegatesBound) {
    delegatesBound = true
    app.addEventListener('click', (e) => {
      const target = e.target as HTMLElement
      const el = target.closest<HTMLElement>('[data-act]')
      if (!el) return
      // 点击弹窗内容不触发遮罩关闭
      if (el.classList.contains('overlay') && target.closest('.settings-card')) return
      void onAction(el.dataset.act!, el)
    })
  }
  const input = document.querySelector<HTMLInputElement>('#url-input')
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') analyze()
  })
  const askInput = document.querySelector<HTMLTextAreaElement>('#ask-question')
  askInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void sendAsk()
    }
  })
  const chatLog = document.querySelector<HTMLDivElement>('#chat-log')
  if (chatLog) chatLog.scrollTop = chatLog.scrollHeight
  const favSearch = document.querySelector<HTMLInputElement>('#fav-search')
  favSearch?.addEventListener('input', (e) => {
    search = (e.target as HTMLInputElement).value
    refreshFavoritesView()
    const fresh = document.querySelector<HTMLInputElement>('#fav-search')
    fresh?.focus()
    fresh?.setSelectionRange(fresh.value.length, fresh.value.length)
  })
}

async function onAction(act: string, el: HTMLElement) {
  switch (act) {
    case 'home':
    case 'view-favorites':
      view = 'favorites'
      render()
      break
    case 'view-about':
      view = 'about'
      render()
      break
    case 'layout-card':
      layout = 'card'
      render()
      break
    case 'layout-list':
      layout = 'list'
      render()
      break
    case 'example': {
      const input = document.querySelector<HTMLInputElement>('#url-input')
      if (input) {
        input.value = el.dataset.url || ''
        input.focus()
      }
      break
    }
    case 'login':
      user = await backend.login()
      if (backend.mode === 'static') {
        user = (await backend.currentUser()) ?? user
      }
      await syncStarred()
      render()
      break
    case 'logout':
      await backend.logout()
      user = null
      toast('已退出登录')
      render()
      break
    case 'analyze':
      await analyze()
      break
    case 'save':
      await save(el)
      break
    case 'star':
      if (current) await doStar(current.url, undefined, el)
      break
    case 'star-fav': {
      const fav = favorites.find((f) => f.id === el.dataset.id)
      if (fav) await doStar(fav.url, { unstar: fav.starred }, el)
      break
    }
    case 'ask-open': {
      askFav = favorites.find((f) => f.id === el.dataset.id) || null
      askQuestion = ''
      askHistory = askFav ? loadAskHistory(askFav.url) : []
      render()
      break
    }
    case 'ask-close':
      askFav = null
      askBusy = false
      render()
      break
    case 'ask-refresh':
      askForce = true
      toast('下次提问将跳过缓存重新抓取项目资料')
      render()
      break
    case 'ask-clear':
      if (askFav) {
        saveAskHistory(askFav.url, [])
        askHistory = []
        render()
        toast('已清空该项目的对话')
      }
      break
    case 'ask-send':
      await sendAsk()
      break
    case 'copy-url': {
      const url = el.dataset.url || ''
      const ok = await copyText(url)
      if (ok) {
        const original = el.innerHTML
        el.innerHTML = '✓ 已复制'
        el.classList.add('copied')
        window.setTimeout(() => {
          el.innerHTML = original
          el.classList.remove('copied')
        }, 1500)
        toast('已复制项目地址')
      } else {
        toast('复制失败，请长按地址手动复制', true)
      }
      break
    }
    case 'delete': {
      const id = el.dataset.id!
      await backend.deleteFavorite(id)
      // 本地移除，不整页重绘
      favorites = favorites.filter((f) => f.id !== id)
      if (!refreshFavoritesView()) render()
      toast('已删除收藏')
      break
    }
    case 'toggle-theme':
      toggleTheme()
      render()
      toast(theme === 'light' ? '已切换到浅色主题' : '已切换到深色主题')
      break
    case 'settings-open':
      settingsOpen = true
      render()
      break
    case 'settings-close':
      settingsOpen = false
      render()
      break
    case 'settings-clear': {
      saveLlmConfig({ ...DEFAULT_LLM })
      settingsOpen = false
      toast('已清除 AI 配置，将使用本地规则')
      render()
      break
    }
    case 'settings-save': {
      const baseUrl = (document.querySelector<HTMLInputElement>('#llm-base')?.value || '').trim()
      const model = (document.querySelector<HTMLInputElement>('#llm-model')?.value || '').trim()
      const apiKey = (document.querySelector<HTMLInputElement>('#llm-key')?.value || '').trim()
      const proxy = (document.querySelector<HTMLInputElement>('#llm-proxy')?.value || '').trim()
      saveLlmConfig({ baseUrl, model, apiKey, proxy })
      settingsOpen = false
      toast(proxy || apiKey ? '已保存，下次分析将使用 AI' : '已清除 AI 配置，将使用本地规则')
      render()
      break
    }
  }
}

async function analyze() {
  const input = document.querySelector<HTMLInputElement>('#url-input')
  const value = input?.value.trim() || ''
  if (!parseGithubUrl(value)) {
    toast('请输入有效的 GitHub 地址', true)
    return
  }
  busy = true
  busyText = '分析中…'
  render()
  try {
    // Cloudflare 模式优先走服务端：手机网络访问 GitHub 受限时也能出结果
    if (envInfo.mode === 'cloudflare') {
      busyText = '服务端分析中…'
      render()
      const r = await backend.analyzeUrl(value)
      if (r) {
        current = r.analysis
        source = r.source === 'llm-server' ? 'llm-server' : 'heuristic'
        toast('分析完成')
        return
      }
      toast('服务端分析失败，尝试本地直连…', true)
    }

    busyText = '获取仓库信息…'
    render()
    const ctx = await collectRepoContext(value, AbortSignal.timeout(20000))
    current = ctx.heuristic
    source = 'heuristic'
    const meta = {
      name: ctx.heuristic.name,
      fullName: ctx.heuristic.fullName,
      description: ctx.heuristic.description,
      language: ctx.heuristic.language,
      topics: ctx.heuristic.topics,
      stars: ctx.heuristic.stars,
      forks: ctx.heuristic.forks,
      license: ctx.heuristic.license,
    }

    if (envInfo.mode === 'cloudflare' && envInfo.llmConfigured) {
      const enhanced = await backend.analyzeServer(meta, ctx.readme)
      if (enhanced) {
        current = mergeEnhancement(current, enhanced)
        source = 'llm-server'
      } else {
        toast('AI 分析不可用，已使用本地规则', true)
      }
    } else {
      const cfg = loadLlmConfig()
      if (hasLocalLlm(cfg)) {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 30000)
        try {
          const proxy = cfg.proxy?.trim()
          const enhanced = proxy
            ? await requestProxy(proxy, meta, ctx.readme, controller.signal)
            : await requestLlm(cfg, meta, ctx.readme, { signal: controller.signal })
          if (enhanced) {
            current = mergeEnhancement(current, enhanced)
            source = 'llm-local'
          } else {
            toast('AI 返回无法解析，已使用本地规则', true)
          }
        } catch (err) {
          const msg = (err as Error).message
          const cors = /failed to fetch|networkerror|cors|load failed/i.test(msg)
          toast(
            cors
              ? '浏览器直连被跨域拦截：请在设置里填写「分析代理地址」，或改用 Cloudflare 部署'
              : `AI 分析失败：${msg}，已使用本地规则`,
            true,
          )
        } finally {
          clearTimeout(timer)
        }
      }
    }
    toast('分析完成')
  } catch (e) {
    const msg = (e as Error).message
    if (/abort|timeout|timed out/i.test(msg)) {
      toast('请求超时：当前网络可能无法访问 GitHub，请检查网络后重试', true)
    } else {
      toast(msg, true)
    }
  } finally {
    busy = false
    busyText = ''
    render()
  }
}

/** 项目地址 → 归一化的 owner/repo 键，用于 Star 状态判断 */
function repoKey(url: string): string {
  const parsed = parseGithubUrl(url)
  return parsed ? `${parsed.owner}/${parsed.repo}`.toLowerCase() : url.toLowerCase()
}

/** 本次会话内已知的 Star 集合（避免收藏时再拉一次 GitHub） */
const knownStarred = new Set<string>()

/** 收藏：只发一次写入请求，本地合并，不重绘整页 */
async function save(btn?: HTMLElement) {
  if (!current) return
  const a = current
  const existing = favorites.find((f) => f.url === a.url)
  const fav: Favorite = {
    id: existing?.id || uuid(),
    name: a.name,
    category: a.category,
    url: a.url,
    description: a.description,
    features: a.features,
    scenarios: a.scenarios,
    highlights: a.highlights,
    collection: '默认收藏夹',
    starred: existing?.starred ?? knownStarred.has(repoKey(a.url)),
    starError: existing?.starError,
    createdAt: existing?.createdAt || new Date().toISOString(),
  }

  const originalText = btn?.textContent ?? ''
  if (btn) {
    btn.setAttribute('disabled', '')
    btn.classList.add('is-busy')
    btn.textContent = '收藏中…'
  }
  try {
    await backend.addFavorite(fav)
    // 本地合并，省掉一次列表回读（原来是 POST + GET 两次往返）
    const idx = favorites.findIndex((f) => f.url === fav.url)
    if (idx >= 0) favorites[idx] = fav
    else favorites.unshift(fav)
    if (!refreshFavoritesView()) render()
    toast('已加入收藏夹')
  } catch (e) {
    toast(`收藏写入失败：${(e as Error).message}`, true)
  } finally {
    if (btn) {
      btn.removeAttribute('disabled')
      btn.classList.remove('is-busy')
      btn.textContent = originalText
    }
  }
}

/** 点亮 / 取消 Star：需要登录；与收藏解耦，失败只提示 */
async function doStar(url: string, opts?: { unstar?: boolean }, btn?: HTMLElement) {
  const parsed = parseGithubUrl(url)
  if (!parsed) {
    toast('无法解析项目地址', true)
    return
  }
  const unstar = opts?.unstar === true
  if (!user) {
    sessionStorage.setItem('gph.pendingStar', url)
    const u = await backend.login()
    if (u) {
      user = u
      sessionStorage.removeItem('gph.pendingStar')
    } else if (backend.mode === 'cloudflare') {
      return // 正在跳转 GitHub 授权
    } else {
      const cu = await backend.currentUser()
      if (!cu) {
        toast('请先登录 GitHub 后再点亮 Star', true)
        return
      }
      user = cu
      sessionStorage.removeItem('gph.pendingStar')
    }
  }

  // 按钮进入处理中状态，避免重复点击；不重建整页
  const originalText = btn?.textContent ?? ''
  if (btn) {
    btn.setAttribute('disabled', '')
    btn.classList.add('is-busy')
    btn.textContent = unstar ? '取消中…' : '处理中…'
  }

  let r: { status: string; message: string } = { status: 'failed', message: 'Star 未完成' }
  try {
    r = await backend.star({ owner: parsed.owner, repo: parsed.repo, unstar })
  } catch (e) {
    r = { status: 'failed', message: (e as Error).message }
  } finally {
    if (btn) {
      btn.removeAttribute('disabled')
      btn.classList.remove('is-busy')
      btn.textContent = originalText
    }
  }

  const isStarred = r.status === 'starred' || r.status === 'already'
  const key = `${parsed.owner}/${parsed.repo}`.toLowerCase()
  if (isStarred) knownStarred.add(key)
  else if (r.status === 'unstarred') knownStarred.delete(key)

  const fav = favorites.find((f) => f.url === url)
  if (fav) {
    fav.starred = isStarred
    fav.starError = isStarred || r.status === 'unstarred' ? undefined : r.message
    await backend.addFavorite(fav)
    // 本地已更新，不再回读列表
  }
  // 只重绘收藏列表，保持滚动位置与其他区域不变
  if (!refreshFavoritesView()) render()
  toast(r.message, r.status === 'failed' || r.status === 'unauthorized')
}

async function sendAsk() {
  if (!askFav || askBusy) return
  const q = document.querySelector<HTMLTextAreaElement>('#ask-question')?.value.trim() || ''
  if (!q) {
    toast('请输入你的问题', true)
    return
  }
  const fav = favorites.find((f) => f.id === askFav!.id) || askFav
  const url = fav.url
  // 先把用户问题加入历史并显示
  askQuestion = ''
  askHistory = [...askHistory, { role: 'user', content: q }]
  saveAskHistory(url, askHistory)
  askBusy = true
  render()
  const answer = await backend.askProject(fav, q, askHistory.slice(0, -1), askForce)
  askForce = false
  askBusy = false
  askHistory = [...askHistory, { role: 'assistant', content: answer }]
  saveAskHistory(url, askHistory)
  render()
}

let toastTimer: number | undefined
function toast(msg: string, isError = false) {
  const el = document.querySelector<HTMLDivElement>('#toast')!
  el.textContent = msg
  el.className = `toast show ${isError ? 'error' : ''}`
  window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => (el.className = 'toast'), 3200)
}

init()
