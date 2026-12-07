# 輪班排班系統

四班二輪（可設計其他班制）的排班工具：拖拉排班、請假、停機、14 天預排。HR 與 LINE 目前是模擬版。

## 啟動

```bash
npm install
npm run dev:server        # API，預設 :3000，資料存在 shift.db / hr-mock.db
npm run dev:web           # 前端，預設 :5173，/api 轉給後端
npm test                  # 單元與 API 測試
```

Node 22 以上（使用內建的 `node:sqlite`，正式環境改用 PostgreSQL）。

## 結構

- `packages/core`：純函式。班制引擎、班組歷史、看板移動規則與問題檢查。沒有 I/O，容易測試。
- `apps/server`：Fastify API + SQLite。HR 介面在 `src/hr/provider.ts`，目前接 `MockHr`。
- `apps/web`：React + dnd-kit。
- `docs/prototype.html`：可點擊的介面原型，視覺參考。
- `e2e/*.e2e.cjs`：瀏覽器端到端腳本（Playwright）。對展示版建置執行：`npm run build:demo -w @shift/web`，在 `apps/web/dist-demo` 開靜態伺服器，再 `URL=... node e2e/stage4.e2e.cjs`。

## 進度

1. 資料模型、模擬 HR、HR 同步 ✅
2. 班制設計引擎（生效日、驗證）✅
3. 拖拉看板、請假、停機、多日總覽 ✅
4. 自動排班、法規檢查、模板、復原 ✅
5. 加班邀請與核准、LINE 模擬
6. 班表圖片、發布通知、報表
7. 帳號權限、修改紀錄
