# GitHub 项目分析与收藏整理小项目

输入 GitHub 项目地址 → 分析（项目名 / 分类 / 地址 / 主要功能 / 适用场景 / 简要亮点，可选 AI 增强）→「收藏」加入收藏夹（无需登录）→「点亮 Star」需要登录且与收藏解耦 → 收藏夹支持卡片 / 列表查看。

核心约定：**收藏不需要登录；点 Star 才需要登录；Star 失败只提示，不影响收藏记录。**

## 功能与设计

### 功能模块
- **分析模块**：读取 GitHub 公开仓库信息（无需密钥），生成项目名 / 分类 / 地址 / 主要功能 / 适用场景 / 简要亮点。**主要功能提取**会按章节筛选（核心优势 / 功能特性），支持表格首列与列表要点，自动去掉 HTML/Markdown 标记、代码块、命令与链接，并把长句截断为核心短语；英文项目若无要点则用常见 topics 的中文对照兜底。**可选 AI 增强**：配置 OpenAI 兼容接口后由模型生成更准确的中文分析，未配置或调用失败时自动回退到本地规则。
- **收藏模块**：**不需要登录**，保存项目名 / 分类 / 地址 / 介绍（附功能 / 场景 / 亮点），支持搜索、卡片 / 列表切换、删除。
- **Star 模块**：**需要登录 GitHub**，与收藏完全解耦；Star 失败只提示，不影响收藏记录。
- **双部署**：Cloudflare Pages + Functions + D1（全功能，含服务端 AI）；GitHub Pages 纯静态（localStorage + 本地 AI 设置）。

### 数据结构
```ts
ProjectAnalysis { name, fullName, category, url, description, features[], scenarios[], highlights[], language, stars, forks, topics[], license, analyzedAt }
Favorite { id, name, category, url, description, features[], scenarios[], highlights[], collection, starred, starError?, createdAt }
```

### 交互流程
1. 粘贴地址 →「分析项目」→ 展示分析卡片（标注「本地规则分析 / AI 分析」）。
2. 点「收藏」→ 直接写入收藏夹，**不需要登录**。
3. 点「⭐ 点亮 Star」→ 需要登录 GitHub（未登录会引导登录）；Star 结果只提示，**不影响已收藏记录**。
4. 顶部「收藏夹」→ 卡片 / 列表查看全部收藏，支持搜索、删除，未 Star 的项目可随时补点。

## AI 分析配置（可选）

未配置时使用本地规则分析，功能完全可用。两种配置方式二选一：

### 方式 1：Cloudflare 环境变量（推荐，密钥不进入浏览器）
在 Pages 项目 Settings → Environment variables 配置：

| 变量 | 说明 |
|---|---|
| `LLM_BASE_URL` | OpenAI 兼容接口地址，如 `https://api.openai.com/v1` |
| `LLM_API_KEY` | 接口密钥（建议作为 secret 保存） |
| `LLM_MODEL` | 模型名，如 `gpt-4o-mini` |

配置后 `/api/config` 返回 `llm: true`，前端优先走服务端 `/api/analyze`。

### 方式 2：浏览器本地设置
点顶栏「⚙」→ 填写 Base URL / 模型 / API Key → 保存。配置存在本机 `localStorage`，浏览器直接调用你填写的接口；「清除配置」可恢复本地规则分析。

## 本地开发

```bash
npm install
npm run dev        # http://localhost:5173（默认静态模式：Token + localStorage）
npm run typecheck  # 类型检查
npm run build      # 产出 dist/
```

> 本地开发时没有 `/api/config`，自动进入静态模式，可直接用 Token 体验完整流程。

## 移动端适配

页面按「手机优先」设计，主要适配点：

- 顶栏在手机上分两行（品牌 + 登录 / 全宽导航），并处理刘海屏 `safe-area-inset`。
- 输入框与按钮全宽、高度 ≥ 48px，输入字号 16px 以避免 iOS 聚焦自动放大。
- 分析结果标题与收藏按钮竖排；功能/场景单列。
- 收藏卡片单列；**列表视图在手机上自动变为带字段标签的堆叠卡片**（分类 / 介绍 / Star）。
- 底部提示 Toast 避开安全区，长文本自动限宽换行。

收藏数据在静态模式存于浏览器 `localStorage`，手机与电脑不互通；若希望手机、电脑同步收藏，请使用 Cloudflare 部署方案（收藏存 D1）。

## 部署方案 A：Cloudflare Pages（推荐，全功能）

OAuth 登录 + 服务端点 Star + D1 持久化收藏，跨设备同步。

1. 创建 D1 数据库并建表：
   ```bash
   npx wrangler d1 create github-project-hub-db
   # 把返回的 database_id 填入 wrangler.toml 的 database_id
   npx wrangler d1 execute github-project-hub-db --file=db/schema.sql --remote
   ```
2. 创建 GitHub OAuth App：Settings → Developer settings → OAuth Apps → New。
   - Homepage URL：站点域名
   - Authorization callback URL：`https://<你的域名>/api/auth/callback`
   - 记下 Client ID 与 Client Secret。
3. 在 Pages 项目 Settings → Environment variables 配置：
   - `GITHUB_CLIENT_ID`
   - `GITHUB_CLIENT_SECRET`
   - `SESSION_SECRET`（随机长字符串）
   - `CALLBACK_URL` = `https://<你的域名>/api/auth/callback`
   - 绑定 D1：变量名 `DB`，选择上面创建的数据库。
4. 部署（二选一）：
   - **GitHub Actions**：在仓库 Secrets 配 `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`，推送 `main` 自动发布（见 `.github/workflows/deploy-cloudflare.yml`）。
   - **手动**：`npm run build && npx wrangler pages deploy dist --project-name=github-project-hub`。
   - 也可在 Cloudflare Dashboard 直接连仓库，构建命令 `npm run build`，输出目录 `dist`，并绑定 D1 与环境变量。
5. 将 `wrangler.toml` 中 `CALLBACK_URL` 的占位域名改成实际域名（Dashboard 部署时以环境变量为准）。

> Cloudflare Functions 源码在 `functions/api/**`， Pages 会自动识别，`base: './'` 不影响 API 路由。

## 部署方案 B：GitHub Pages（纯静态）

无后端：Token 仅存 sessionStorage，收藏存 localStorage（换设备不同步；无服务端 OAuth）。

1. 仓库 Settings → Pages → Source 选 **GitHub Actions**。
2. 推送 `main`，`.github/workflows/deploy-pages.yml` 自动构建发布。
3. 站点内点「登录 GitHub」→ 填入有 `public_repo` 权限的 PAT（[创建地址](https://github.com/settings/tokens)）→ 即可点 Star。
4. 若项目部署在子路径（如 `https://user.github.io/github-project-hub/`），`base: './'` 已兼容。

## 目录结构

```
src/
  types.ts              # 数据结构
  analyzer.ts           # GitHub 项目分析（解析地址/分类/要点）
  backend/
    interface.ts        # 后端抽象 + 模式探测
    cloudflare.ts       # Cloudflare 实现（OAuth + API）
    static.ts           # 静态实现（PAT + localStorage）
  main.ts / style.css   # UI
functions/
  _lib.ts               # 会话签名 / 用户 / D1 工具
  api/config.ts / me.ts / star.ts / favorites.ts
  api/auth/url.ts / callback.ts / logout.ts
db/schema.sql           # D1 建表
wrangler.toml           # Cloudflare 配置
.github/workflows/      # 两种部署工作流
```

## 合规与安全
- 分析走 GitHub 公开 API，无需密钥、无后端转发。
- 静态模式 Token 仅存 sessionStorage，不写入 localStorage、不上传任何第三方。
- OAuth 会话用 HMAC 签名 Cookie（HttpOnly + Secure + SameSite）。
- Star 与收藏解耦：任何 Star 失败都只提示，收藏照常写入。
