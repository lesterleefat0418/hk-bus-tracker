# BusBuddy｜香港巴士到站追蹤

一個以 Angular 建置的香港巴士即時到站時間 demo。搜尋專營巴士路線、查看上車站及預計到站時間，並保存常搭路線。

**線上 Demo：** [lesterleefat0418.github.io/hk-bus-tracker](https://lesterleefat0418.github.io/hk-bus-tracker/)

## 網頁畫面

| 找巴士                                                                                        | 我的巴士                                                                                              |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| <img src="src/media/IMG_6500.jpg" alt="手機版找巴士頁面：搜尋路線及查看巴士方向" width="300"> | <img src="src/media/IMG_6501.jpg" alt="手機版我的巴士頁面：已訂閱路線、上車站及到站班次" width="300"> |

## Demo 功能

- **搜尋巴士路線：** 支援九巴／龍運、城巴及嶼巴，可按路線號碼、起點、目的地及方向搜尋。
- **查看到站資料：** 選擇路線和上車站後，查看最多三班預計到站時間。
- **我的巴士：** 訂閱常搭路線，從清單快速查看班次。
- **記住上車站：** 每條路線分別保存上次選擇的車站。
- **每程票價：** 在「我的巴士」查看所選上車站至路線終點的成人票價及半價參考。
- **路線地圖與定位：** 在已訂閱路線詳情查看運輸署官方道路路徑及站點；開啟時會請求一次瀏覽器定位，亦可選擇持續追蹤。GPS 定位不會傳送或儲存；定位功能須使用 HTTPS 並允許網站位置權限。
- **跨裝置同步：** 可選擇連接自己的 Google 帳戶，將訂閱及上車站偏好同步至該帳戶 Google Drive 的 `appDataFolder`。未連接 Drive 時，資料仍保存在目前瀏覽器。
- **響應式介面：** 支援桌面及手機版瀏覽。

到站資料取自政府及巴士公司公開 API，實際班次可能受交通狀況影響。綠色專線小巴及港鐵巴士目前不在支援範圍。

## 技術與架構

- **Angular 22、TypeScript：** 單頁應用程式，使用 signals 管理頁面與即時資料狀態。
- **公開交通 API：** 瀏覽器直接呼叫九巴／龍運、城巴及嶼巴 API，不經本專案自建伺服器。
- **地圖：** OpenStreetMap 底圖及運輸署專營巴士路線中心線；瀏覽器 GPS 位置只在本機顯示。
- **運輸署路線票價：** 使用公開路線及分段票價資料，按所選上車站顯示至路線終點的票價；半價為成人票價估算值。
- **瀏覽器儲存：** 使用 `localStorage` 保存本機訂閱及上車站偏好。
- **Google Drive API：** 選用 Google Identity Services OAuth，將同步資料存入使用者自己的 Drive `appDataFolder`。OAuth Client ID 是公開的應用程式識別碼，不代表綁定特定 Google 帳戶。
- **測試：** Angular 測試工具與 Vitest 執行單元測試。
- **CI/CD：** GitHub Actions 在推送至 `main`／`master` 或手動執行時安裝依賴、建置 Angular、上傳 Pages artifact，並部署至 GitHub Pages。

本專案沒有常駐 backend。Google OAuth access token 只保留在目前頁面的記憶體；重新載入後，需按「重新連接 Drive」取得新的短期 token，才可繼續同步。應用程式不會將 OAuth token 存入 `localStorage`。

## 本機開發

需要 Node.js 及 npm。

```bash
npm ci
npm start
```

開啟 `http://localhost:4200/`。

## 測試與建置

```bash
npm test -- --watch=false
npm run build -- --base-href ./
```

## GitHub Pages 部署（CI/CD）

部署 workflow 位於 `.github/workflows/deploy.yml`：

1. 在 GitHub repository **Settings → Pages → Build and deployment** 將來源設為 **GitHub Actions**。
2. 將變更推送至 `main` 或 `master`，或在 **Actions** 手動執行 **Deploy to GitHub Pages**。
3. Actions 會執行 `npm ci`、設定部署用 OAuth Client ID、建置網站，並將 `dist/hk-bus-tracker/browser` 發布至 Pages。

<!--
## Google Drive 同步設定

Drive 同步為選用功能；未設定 OAuth Client ID 時，網站仍可使用本機儲存。

1. 在 Google Cloud 建立 OAuth Web client 並啟用 Google Drive API。Authorized JavaScript origins 加入：
   - `https://lesterleefat0418.github.io`
   - `http://localhost:4200`（本機開發時使用）
2. 在 GitHub repository **Settings → Secrets and variables → Actions → Variables** 新增 `GOOGLE_OAUTH_CLIENT_ID`，值為 OAuth Client ID。**不要**使用或公開 Client Secret。
3. 推送程式碼或手動執行 **Deploy to GitHub Pages** workflow，讓部署流程將 Client ID 寫入部署設定。
4. 若 OAuth consent screen 處於 **Testing**，需將測試 Google 帳戶加入 Test users。要開放給一般使用者，請依 Google Cloud Console 的提示完成所需驗證。

每部裝置都由使用者自行登入及授權；使用相同 Google 帳戶的裝置可同步該帳戶的備份資料。
-->

<!--
## 公開資料來源

- 九巴／龍運：<https://data.etabus.gov.hk/v1/transport/kmb>
- 城巴：<https://rt.data.gov.hk/v2/transport/citybus>
- 嶼巴：<https://rt.data.gov.hk/v2/transport/nlb>
-->
