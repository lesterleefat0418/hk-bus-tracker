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

訂閱資料及每條路線上次選擇的上車站儲存在瀏覽器的 local storage，不會跨瀏覽器或裝置同步；API 請求由使用者瀏覽器直接送往公開資料來源。
