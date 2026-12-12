# 游戏运行服标准接口契约（GAME_SERVER_API v1）

> 对应决策 #52。
> **系统边界**：本文档定义的是 **「已导出游戏运行时对接的游戏运营/运行服务端」** 标准 REST 契约，与「叙事工坊创作平台服务端」完全隔离。
> 后端（如 .NET 8 ASP.NET Core）按本契约实现一套通用游戏运行服后，所有从叙事工坊导出的 Web、桌面/Steam、微信小游戏、抖音小游戏只需在 `config.js` 中填写 `apiBase` 和 `gameId` 即可直接接入，无需修改游戏代码。

---

## 1. 通用约定

- **基础路径**：`{apiBase}/v1/games/{gameId}/...`
- **编码与格式**：`Content-Type: application/json; charset=utf-8`
- **跨域（CORS）**：Web 端会跨域请求运行服，须返回 `Access-Control-Allow-Origin`、`Access-Control-Allow-Headers: Content-Type, Authorization`、`Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS`。
- **鉴权方式**：登录成功后通过请求头携带 `Authorization: Bearer <token>`。
- **错误响应**：统一返回非 2xx HTTP 状态码及 JSON：`{ "code": "ERROR_CODE", "message": "中文错误提示" }`。
  - `401 Unauthorized`：Token 缺失或已过期，客户端将自动重登或引导登录。
  - `403 Forbidden`：章节未解锁或无权访问素材。

---

## 2. 启动配置与公告（Bootstrap）

### `GET /v1/games/{gameId}/bootstrap`

游戏启动时首先调用（无需登录），用于检测停服维护、版本强更、公告以及动态覆盖素材基地址。

**响应 `200 OK`：**

```json
{
  "gameId": "qingwu",
  "maintenance": false,
  "maintenanceMessage": "",
  "announcement": "欢迎试玩！第一章免费体验。",
  "minClientVersion": "0.1.0",
  "latestVersion": "1.0.0",
  "mediaBase": "https://cdn.example.com/qingwu/media",
  "mediaAuthRequired": true,
  "freeChapters": ["ch1"]
}
```

| 字段 | 类型 | 说明 |
|---|---|---|
| `maintenance` | boolean | 为 `true` 时客户端拦截进入并展示 `maintenanceMessage` |
| `announcement` | string? | 非空时在游戏内展示顶部公告条 |
| `minClientVersion` | string? | 低于该版本时提示更新 |
| `mediaBase` | string? | 服务端动态下发的素材基地址（优先级高于 `config.js` 默认值） |
| `mediaAuthRequired` | boolean? | 为 `true` 时客户端对远端素材调用 `/media/sign` 获取短期签名 URL |
| `freeChapters` | string[]? | 免费开放的章节 ID 列表（未列出的章节需在 `/entitlements` 中解锁） |

---

## 3. 账号登录与 Token 认证

### `POST /v1/games/{gameId}/auth/login`

支持五种渠道登录，统一签发 Bearer Token。

**请求体（按 `provider` 区分）：**

```json
// 1. 游客登录（自动生成/复用 deviceId）
{ "provider": "guest", "deviceId": "dev_abc123" }

// 2. 账号密码登录
{ "provider": "account", "username": "player1", "password": "******" }

// 3. 微信小游戏（wx.login 换取的临时 code）
{ "provider": "wechat", "code": "0a1b2c..." }

// 4. 抖音小游戏（tt.login 换取的临时 code）
{ "provider": "douyin", "code": "9x8y7z..." }

// 5. Steam（Steamworks Auth Session Ticket）
{ "provider": "steam", "ticket": "..." }
```

**响应 `200 OK`：**

```json
{
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "expiresIn": 86400,
  "player": {
    "id": "p_10001",
    "nickname": "游客10001",
    "provider": "guest"
  }
}
```

---

## 4. 云存档同步（需要 Bearer Token）

客户端把自动存档（`slot = "save"`）与跨周目永久档案（`slot = "profile"`）通过以下三个接口与云端同步，并保留本地存储作离线兜底。

### `GET /v1/games/{gameId}/storage/{slot}`

- **响应 `200 OK`**：`{ "value": "<序列化 JSON 字符串>", "updatedAt": "2026-12-06T14:00:00Z" }`
- **响应 `404 Not Found`**：该槽位尚无云端记录（客户端视为首次游玩或回退本地）。

### `PUT /v1/games/{gameId}/storage/{slot}`

- **请求体**：`{ "value": "<序列化 JSON 字符串>", "contentHash": "sha256..." }`
- **响应 `200 OK`**：`{ "ok": true, "updatedAt": "2026-12-06T14:00:01Z" }`

### `DELETE /v1/games/{gameId}/storage/{slot}`

- **响应 `200 OK`**：`{ "ok": true }`

---

## 5. 章节付费解锁与权益校验（需要 Bearer Token）

### `GET /v1/games/{gameId}/entitlements`

查询当前玩家已拥有的章节/商品权益。

**响应 `200 OK`：**

```json
{
  "allUnlocked": false,
  "chapters": ["ch1", "ch2"],
  "products": ["chapter_ch2"]
}
```

### `POST /v1/games/{gameId}/orders`

玩家点击解锁未购付费章节时发起下单（正式接入可返回支付参数由渠道拉起支付，支付回调后更新权益；Mock 服务与测试环境可直接返回 `status: "paid"`）。

**请求体：**

```json
{
  "chapterId": "ch2",
  "channel": "web"
}
```

**响应 `200 OK`：**

```json
{
  "orderId": "ord_20261206_001",
  "status": "paid",
  "payUrl": "",
  "entitlements": {
    "allUnlocked": false,
    "chapters": ["ch1", "ch2"],
    "products": ["chapter_ch2"]
  }
}
```

---

## 6. 鉴权素材分发（需要 Bearer Token）

当 `bootstrap.mediaAuthRequired === true` 时，客户端请求远端素材前先批量或按需换取短期预签名地址（防止直接暴露公开桶被盗刷流量，也可在签名前校验章节权益）。

### `POST /v1/games/{gameId}/media/sign`

**请求体：**

```json
{
  "paths": ["bg/room.jpg", "video/sc01.mp4"]
}
```

**响应 `200 OK`：**

```json
{
  "urls": {
    "bg/room.jpg": "https://cdn.example.com/qingwu/media/bg/room.jpg?sign=...",
    "video/sc01.mp4": "https://cdn.example.com/qingwu/media/video/sc01.mp4?sign=..."
  },
  "expiresIn": 300
}
```

---

## 7. 选项与结局统计上报（需要 Bearer Token）

### `POST /v1/games/{gameId}/telemetry/events`

玩家做出选择、达成结局或通关章节时异步上报（失败不阻断游玩）。

**请求体：**

```json
{
  "events": [
    {
      "type": "choice",
      "key": "dock/c1",
      "optionIndex": 0,
      "contentHash": "abc123...",
      "at": "2026-12-06T14:20:00Z"
    }
  ]
}
```

- `type`：`session_start` | `choice` | `ending` | `chapter_clear`

### `GET /v1/games/{gameId}/stats/choices?key={flowId/nodeId}`

查询该选项节点的全服玩家选择分布，供播放器展示「全服 XX% 的玩家也选了这一项」。

**响应 `200 OK`：**

```json
{
  "key": "dock/c1",
  "total": 1280,
  "options": {
    "0": 806,
    "1": 474
  }
}
```

---

## 8. 导出包 `config.js` 运行时配置字段

所有导出包（Web、桌面/Steam、微信/抖音小游戏）的 `config.js` 均支持以下字段，可在部署后直接修改：

```js
window.STUDIO_CONFIG = {
  mediaBase: 'https://cdn.example.com/media',
  apiBase: 'https://game-api.example.com',
  gameId: 'qingwu',
  authMode: 'guest',          // 'guest' | 'account' | 'platform'
  enableCloudSave: true,
  enableTelemetry: true,
  freeChapters: ['ch1'],      // 留空数组表示全部章节免费
};
```

> 留空 `apiBase` 时，游戏自动以纯单机/本地模式运行，不发起任何游戏服务端请求。

---

## 9. 本地联调 Mock 游戏运行服

仓库内置了一份完全符合本契约的本地 Mock 服务（可用于验证导出包的登录、云存档、付费解锁、签名素材与全服选择比例）：

```powershell
pnpm game-server:mock --port 4700
```

导出游戏时将「游戏运行服地址」填为 `http://127.0.0.1:4700` 即可端到端联调。
