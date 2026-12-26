# doupod-api

豆荚商店的个人后端：抓取并解析**豌豆荚公开页面**，为 Android 客户端提供搜索、应用详情、历史版本与下载跳转接口。
运行在 **Vercel（Node.js / Express）**，零数据库、零构建步骤。

> 仅用于个人自用 / 学习演示，与豌豆荚官方无关，也不使用任何非公开接口。
> 下载地址全部来自豌豆荚公开页面；不要把接口公开给大量用户，也不要转发 APK 文件。

## 接口

统一响应格式：

```json
{ "code": 0, "data": {} }
```

错误时返回对应 HTTP 状态码：`{ "code": 404, "error": "APP_NOT_FOUND", "message": "未找到该应用" }`。

| 方法 | 路径 | 说明 | CDN 缓存 |
| --- | --- | --- | --- |
| GET | `/api/health` | 健康检查 | no-store |
| GET | `/api/search?key=网易云音乐&limit=30&offset=0` | 搜索应用 / 游戏，`limit` 最大 60 | 30 分钟 |
| GET | `/api/apps/:id` | 应用详情：图标、截图、版本、大小、安装量、好评率、评论数、简介、权限、开发者、标签等 | 6 小时 |
| GET | `/api/apps/:id/versions?limit=100&offset=0` | 历史版本列表，`limit` 最大 500；含 `downloadable` 标记 | 6 小时 |
| GET | `/api/apps/:id/versions/:vcode` | 单个历史版本详情：更新日期、大小、md5、minSDK、是否可直下 | 12 小时 |
| GET | `/api/download/:id` | 最新版下载：302 跳官网 CDN（带 md5 / vcode 参数） | no-store |
| GET | `/api/download/:id/:vcode` | 历史版本下载：非游戏 302 到 APK；游戏返回 409 + `officialUrl` | no-store |

### 关键约定

- **最新版下载**：`GET /api/download/:id` 会先 HEAD 官方下载入口解析最终 CDN 地址，再 302 返回；解析失败时回退到官方 `/apps/:id/download`。
- **非游戏历史版本**：历史版本页带 `data-href` 直链（如网易云音乐 `293217` 的 `9006040`），`/api/download/:id/:vcode` 直接 302。
- **游戏历史版本**：豌豆荚只提供“需在豌豆荚 App 内下载”的绑定页，没有直链。接口返回：

  ```json
  {
    "code": 409,
    "error": "OLD_VERSION_UNAVAILABLE",
    "message": "游戏的历史版本不提供直接下载，请在豌豆荚 App 内下载",
    "data": { "officialUrl": "https://www.wandoujia.com/apps/8014349/history_v1223", "...": "..." }
  }
  ```

  客户端应结合列表中的 `downloadable: false` 提前展示“去豌豆荚查看”，不要发起下载。
- **响应中的站内相对地址**（`downloadUrl`、`versionsUrl`、`detailUrl`）需要拼上后端域名使用。
- 所有解析均来自公开 HTML；豌豆荚改版时可能需要更新 `src/wandoujia.js` 里的解析逻辑。解析失败返回 502 `UPSTREAM_FORMAT_CHANGED` 等错误，不会编造数据。

### 示例

```bash
curl http://127.0.0.1:3000/api/search?key=网易云音乐&limit=2
curl http://127.0.0.1:3000/api/apps/293217
curl http://127.0.0.1:3000/api/apps/293217/versions?limit=3
curl http://127.0.0.1:3000/api/apps/293217/versions/9006040
curl -I http://127.0.0.1:3000/api/download/293217            # 302 -> ucdl.25pp.com/*.apk
curl -I http://127.0.0.1:3000/api/download/293217/9006040    # 302 -> android-apps.pp.cn/*.apk
curl -i http://127.0.0.1:3000/api/download/8014349/1223      # 409 OLD_VERSION_UNAVAILABLE
```

## 本地运行

需要 Node.js 22（`fetch` 为内置能力）。

```bash
npm install
npm start
# http://127.0.0.1:3000
npm test
```

环境变量（都可选）：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 本地监听端口 |
| `UPSTREAM_TIMEOUT_MS` | `12000` | 抓取豌豆荚页面的超时时间 |

## 部署到 Vercel

Vercel 会自动识别根目录 `server.js` 中的 Express 应用（`module.exports = app`），整个服务作为一个 Vercel Function 运行，**不需要 `vercel.json`、不需要 build 命令、不需要数据库**。

1. 把本目录推到 GitHub / GitLab / Bitbucket；
2. Vercel → **New Project** → 导入仓库；
3. Framework Preset 选 `Other`（或让 Vercel 自动识别 Express），Node.js Version 选 **22.x**，直接 Deploy；
4. 访问 `https://<project>.vercel.app/api/health` 确认返回 `{"code":0,"data":{"status":"ok"}}`；
5. 可选：Project Settings → **Functions → Function Region** 选 `hkg1`（香港）或 `sin1`（新加坡），抓豌豆荚和回源更快；
6. 国内访问 `*.vercel.app` 可能不稳定，建议绑定自己的域名（Hobby 个人非商业使用）。

部署后把 Android 客户端的 API Base URL 指向 `https://<你的域名>`，接口路径保持不变即可。

## 缓存与稳定性

- **双层缓存**：每个响应带 `Cache-Control: public, s-maxage=..., stale-while-revalidate=...`，让 Vercel 边缘节点缓存；函数实例内再用 `src/cache.js` 做内存缓存兜底。
- 内存缓存保留过期数据：上游临时超时 / 5xx 时会回退到旧数据（冷启动时没有旧数据，会返回 502/504）。
- 页面请求带正常桌面 User-Agent、12 秒超时、5xx 自动重试一次；未做高频抓取，请不要把 `limit` / 并发拉得太高。
- 下载 302 不经过函数转发：Vercel 函数响应体只有 4.5 MB 上限，大 APK 一律直连官方 CDN。

## 目录

```
.
├── server.js              # Express 应用与路由（Vercel 入口）
├── src/
│   ├── wandoujia.js       # 页面抓取与解析（cheerio）
│   ├── http.js            # 上游 fetch、超时重试、域名白名单
│   └── cache.js           # 进程内 TTL 缓存 + 过期回退
├── test/parsers.test.js   # 解析单测（node --test）
└── package.json
```

## 已知限制

- 没有官方开放 API，全部基于公开 HTML；若页面改版，接口会报错，需要更新选择器。
- 搜索使用的是豌豆荚站内搜索结果，包含部分相关推荐，不是严格过滤。
- 游戏历史版本不提供直接下载（官方限制），只保留版本列表与官方页面链接。
- 数据（安装量、好评率、版本号、大小、md5 等）来自豌豆荚页面展示值，仅供个人参考。
