# BusBuddy — 香港巴士到站追蹤

Angular 單頁巴士追蹤 demo，直接讀取政府／營運商公開 API，支援九巴／龍運、城巴及嶼巴路線搜尋、站點選擇、訂閱，以及查看最多三班即時預計到站時間。使用者訂閱保存在瀏覽器 local storage。

到站時間會受實際交通狀況影響；公開資料來源偶爾可能暫時無法連線。綠色專線小巴及港鐵巴士目前不在支援範圍。

## 公開資料 API

- 九巴／龍運：`https://data.etabus.gov.hk/v1/transport/kmb`
- 城巴：`https://rt.data.gov.hk/v2/transport/citybus`
- 嶼巴：`https://rt.data.gov.hk/v2/transport/nlb`

路線清單會於開啟網站時載入；選擇路線後才查詢該方向的站點及所選站的到站時間。

## 本機開發

```bash
npm ci
npm start
```

瀏覽 `http://localhost:4200/`。

## 測試與建置

```bash
npm test
npm run build
```

## 部署到 GitHub Pages

此專案已包含 `.github/workflows/deploy.yml`。將分支推送到 GitHub，並在 repository 的 **Settings → Pages → Build and deployment** 選擇 **GitHub Actions**，workflow 便會建置並發布網站。部署網址會顯示在 repository 的 Pages 設定頁。

未連接 Drive 時，訂閱資料及每條路線上次選擇的上車站儲存在瀏覽器的 local storage；連接 Google Drive 後可跨裝置同步。API 請求由使用者瀏覽器直接送往公開資料來源。

### 跨裝置同步 Google Drive

使用者可選擇連接自己的 Google 帳戶，將訂閱路線及上車站偏好同步到該帳戶的 Drive `appDataFolder`。每部裝置都要由使用者自行登入及授權；OAuth Client ID 識別應用程式，不會綁定特定 Google 帳戶。存取權杖只保留在目前頁面記憶體中。

設定方式：

1. 在 Google Cloud 建立 OAuth Web client、啟用 Google Drive API，並將 `https://lesterleefat0418.github.io` 及本機開發用的 `http://localhost:4200` 加入 Authorized JavaScript origins。若 OAuth consent screen 仍處於 Testing，須將要測試的 Google 帳戶加入 Test users。
2. 在 GitHub repository **Settings → Secrets and variables → Actions → Variables** 新增 `GOOGLE_OAUTH_CLIENT_ID`，值為 OAuth Client ID（不是 Client Secret）。
3. 重新執行 **Deploy to GitHub Pages** workflow。

Client ID 是公開的應用程式識別碼；不可將 Client Secret 放入前端或 GitHub Pages。使用者首次同步時會由 Google 顯示帳戶選擇及授權畫面。
