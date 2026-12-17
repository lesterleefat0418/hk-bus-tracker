import { Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { BusArrival, BusDataService, BusFare, BusRoute, BusStop } from './bus-data.service';
import { DriveBackup, GoogleDriveService, TimestampedSubscription } from './google-drive.service';
import { CurrentWeather, WeatherService } from './weather.service';
import { RouteMapComponent } from './route-map.component';

type Page = 'explore' | 'saved';

const STORAGE_KEY = 'busbuddy-subscriptions';
const SUBSCRIPTION_SYNC_KEY = 'busbuddy-subscription-sync';
const DRIVE_LINKED_KEY = 'busbuddy-drive-linked';
const STOP_STORAGE_KEY = 'busbuddy-last-stops';
const STOP_SYNC_KEY = 'busbuddy-stop-sync';
const DEFAULT_ROUTE_CODES = ['970X', '968'];
const ARRIVAL_REFRESH_INTERVAL_MS = 60_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

@Component({
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.css',
  imports: [RouteMapComponent],
})
export class App implements OnInit {
  private readonly busData = inject(BusDataService);
  private readonly googleDrive = inject(GoogleDriveService);
  private readonly weatherService = inject(WeatherService);
  private readonly destroyRef = inject(DestroyRef);
  private detailRequest = 0;
  private arrivalRequest = 0;
  private fareRequest = 0;
  private readonly lastStopByRoute = new Map<string, string>();
  private readonly subscriptionStateByRoute = new Map<string, TimestampedSubscription>();
  private readonly lastStopUpdatedAt = new Map<string, number>();
  private pendingDriveOperations = 0;

  protected readonly routes = signal<BusRoute[]>([]);
  protected readonly page = signal<Page>('explore');
  protected readonly query = signal('');
  protected readonly selectedRoute = signal<BusRoute | null>(null);
  protected readonly selectedStop = signal<BusStop | null>(null);
  protected readonly routeStops = signal<BusStop[]>([]);
  protected readonly arrivals = signal<BusArrival[]>([]);
  protected readonly routeFare = signal<BusFare | null>(null);
  protected readonly subscriptions = signal<string[]>([]);
  protected readonly loadingRoutes = signal(true);
  protected readonly loadingStops = signal(false);
  protected readonly loadingArrivals = signal(false);
  protected readonly loadingFare = signal(false);
  protected readonly routeLoadError = signal('');
  protected readonly arrivalError = signal('');
  protected readonly fareError = signal('');
  protected readonly apiWarning = signal('');
  protected readonly storageWarning = signal('');
  protected readonly driveConfigured = signal(false);
  protected readonly driveBusy = signal(false);
  protected readonly driveConnected = signal(false);
  protected readonly driveLinked = signal(false);
  protected readonly driveStatus = signal('正在載入 Google Drive 設定…');
  protected readonly arrivalUpdated = signal('');
  protected readonly currentDateTime = signal(this.formatDateTime(new Date()));
  protected readonly currentWeather = signal<CurrentWeather | null>(null);
  protected readonly weatherError = signal('');
  protected readonly matchingRoutes = computed(() => {
    const query = this.query().trim();
    return this.filterRoutes(query).slice(0, query ? 60 : 12);
  });
  protected readonly matchingRouteCount = computed(() => {
    const query = this.query().trim();
    return query ? this.filterRoutes(query).length : this.routes().length;
  });
  protected readonly subscribedRoutes = computed(() =>
    this.routes().filter((route) => this.subscriptions().includes(route.id)),
  );

  async ngOnInit(): Promise<void> {
    const clockInterval = setInterval(() => {
      this.currentDateTime.set(this.formatDateTime(new Date()));
    }, 60_000);
    const arrivalInterval = setInterval(() => {
      if (!this.loadingArrivals()) this.refreshArrivals();
    }, ARRIVAL_REFRESH_INTERVAL_MS);
    const weatherInterval = setInterval(() => void this.updateWeather(), 10 * 60_000);
    this.destroyRef.onDestroy(() => {
      clearInterval(clockInterval);
      clearInterval(arrivalInterval);
      clearInterval(weatherInterval);
    });
    void this.updateWeather();
    void this.initializeGoogleDrive();
    await this.loadRoutes();
  }

  protected weatherIcon(description: string): string {
    if (description.includes('雷')) return '⛈';
    if (description.includes('雨')) return '🌧';
    if (description.includes('晴')) return '☀';
    if (description.includes('雲')) return '☁';
    return '🌤';
  }

  protected setPage(page: Page): void {
    if (this.page() !== page) window.scrollTo(0, 0);
    this.page.set(page);
    if (page === 'saved') {
      const current = this.selectedRoute();
      if (!current || !this.subscriptions().includes(current.id)) {
        const firstSaved = this.subscribedRoutes()[0];
        if (firstSaved) this.selectRoute(firstSaved);
        else this.clearSelection();
      } else {
        const stop = this.selectedStop();
        if (stop) void this.loadFare(current, stop, this.detailRequest);
      }
    }
  }

  protected updateQuery(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
  }

  protected selectRoute(route: BusRoute): void {
    this.selectedRoute.set(route);
    this.selectedStop.set(null);
    this.routeStops.set([]);
    this.arrivals.set([]);
    this.routeFare.set(null);
    this.arrivalError.set('');
    this.fareError.set('');
    this.arrivalUpdated.set('');
    const request = ++this.detailRequest;
    this.fareRequest++;
    void this.loadRouteDetails(route, request);
  }

  protected selectStop(event: Event): void {
    const stopId = (event.target as HTMLSelectElement).value;
    const stop = this.routeStops().find((item) => item.id === stopId);
    const route = this.selectedRoute();
    if (!stop || !route) return;
    this.selectedStop.set(stop);
    this.saveLastStop(route.id, stop.id);
    void this.loadArrivals(route, stop, this.detailRequest);
    if (this.page() === 'saved') void this.loadFare(route, stop, this.detailRequest);
    this.syncDriveIfConnected();
  }

  protected refreshArrivals(): void {
    const route = this.selectedRoute();
    const stop = this.selectedStop();
    if (route && stop) void this.loadArrivals(route, stop, this.detailRequest);
  }

  protected isSubscribed(route: BusRoute): boolean {
    return this.subscriptions().includes(route.id);
  }

  protected toggleSubscription(route: BusRoute): void {
    const current = this.subscriptions();
    const isSubscribed = current.includes(route.id);
    const next = isSubscribed ? current.filter((id) => id !== route.id) : [...current, route.id];
    this.subscriptions.set(next);
    this.storageWarning.set('');
    this.subscriptionStateByRoute.set(route.id, {
      subscribed: !isSubscribed,
      updatedAt: Date.now(),
    });
    this.saveSubscriptions(next);
    if (!next.includes(this.selectedRoute()?.id ?? '') && this.page() === 'saved') {
      const firstSaved = this.subscribedRoutes()[0];
      if (firstSaved) this.selectRoute(firstSaved);
      else this.clearSelection();
    }
    this.syncDriveIfConnected();
  }

  protected async syncGoogleDrive(): Promise<void> {
    if (!this.driveConfigured() || this.driveBusy()) return;
    this.changeDriveOperationCount(1);
    this.driveStatus.set('正在連接並同步 Google Drive…');
    try {
      const backup = await this.googleDrive.connectAndSync(this.createDriveBackup());
      this.applyDriveBackup(backup);
      this.driveConnected.set(true);
      this.driveLinked.set(true);
      this.saveDriveLinked(true);
      this.driveStatus.set('已同步至目前授權的 Google 帳戶');
    } catch (error) {
      console.error('Google Drive sync failed.', error);
      this.driveStatus.set(`同步失敗：${error instanceof Error ? error.message : '請稍後再試。'}`);
    } finally {
      this.changeDriveOperationCount(-1);
    }
  }

  protected switchGoogleAccount(): void {
    this.googleDrive.disconnect();
    this.driveConnected.set(false);
    this.driveLinked.set(false);
    this.saveDriveLinked(false);
    this.driveStatus.set('已中斷；再次連接時可選擇 Google 帳戶');
  }

  protected formatMinutes(minutes: number): string {
    return minutes === 0 ? '即將到站' : `${minutes} 分鐘`;
  }

  protected formatFare(amount: number): string {
    return new Intl.NumberFormat('zh-HK', {
      style: 'currency',
      currency: 'HKD',
      minimumFractionDigits: 2,
    }).format(amount);
  }

  private formatDateTime(date: Date): string {
    return new Intl.DateTimeFormat('zh-HK', {
      timeZone: 'Asia/Hong_Kong',
      month: 'long',
      day: 'numeric',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  }

  private async updateWeather(): Promise<void> {
    try {
      this.currentWeather.set(await this.weatherService.getCurrentWeather());
      this.weatherError.set('');
    } catch (error) {
      console.error('Unable to load current weather.', error);
      this.weatherError.set(
        this.currentWeather() ? '天氣更新失敗，顯示最近一次資料。' : '暫時無法取得天氣資料。',
      );
    }
  }

  private filterRoutes(query: string): BusRoute[] {
    if (!query) return this.routes();

    const directionQuery = query.match(/^(.+?)\s*(?:->|→|＞)\s*(.+)$/);
    if (directionQuery) {
      const routeCode = directionQuery[1].trim().toLowerCase();
      const destinations = directionQuery[2]
        .split(/[\/／,，|]/)
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean);
      return this.routes().filter(
        (route) =>
          route.code.toLowerCase() === routeCode &&
          destinations.some((destination) =>
            [route.to, route.name].some((value) => value.toLowerCase().includes(destination)),
          ),
      );
    }

    const fieldsFor = (route: BusRoute) =>
      [route.code, route.name, route.from, route.to, route.operatorName].map((value) =>
        value.toLowerCase(),
      );
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    return this.routes().filter((route) => {
      const fields = fieldsFor(route);
      return terms.every((term) => fields.some((field) => field.includes(term)));
    });
  }

  private async loadRoutes(): Promise<void> {
    this.loadingRoutes.set(true);
    this.routeLoadError.set('');
    try {
      const result = await this.busData.loadRoutes();
      this.routes.set(result.routes);
      this.apiWarning.set(
        result.warnings.length ? `${result.warnings.join('、')}，其餘路線仍可查詢。` : '',
      );
      this.subscriptions.set(this.readSubscriptions(result.routes));
      this.readSubscriptionSyncState();
      this.readLastStops();
      this.readStopSyncState();
      const preferred =
        result.routes.find(
          (route) => route.operator === 'KMB' && route.code === '38' && route.bound === 'O',
        ) ?? result.routes[0];
      if (preferred) this.selectRoute(preferred);
    } catch (error) {
      console.error('Unable to load bus routes.', error);
      this.routeLoadError.set('暫時無法連接巴士資料 API，請稍後再試。');
    } finally {
      this.loadingRoutes.set(false);
    }
  }

  private async loadRouteDetails(route: BusRoute, request: number): Promise<void> {
    this.loadingStops.set(true);
    try {
      const stops = await this.busData.getStops(route);
      if (request !== this.detailRequest) return;
      this.routeStops.set(stops);
      if (stops.length === 0) {
        this.arrivalError.set('這條路線目前沒有可用的上車站資料。');
        return;
      }
      const lastStopId = this.lastStopByRoute.get(route.id);
      const stop = stops.find((item) => item.id === lastStopId) ?? stops[0];
      this.selectedStop.set(stop);
      if (this.page() === 'saved') void this.loadFare(route, stop, request);
      await this.loadArrivals(route, stop, request);
    } catch (error) {
      console.error(`Unable to load stops for ${route.operator} ${route.code}.`, error);
      if (request === this.detailRequest) {
        this.arrivalError.set('無法載入此路線的站點資料，請稍後再試。');
      }
    } finally {
      if (request === this.detailRequest) this.loadingStops.set(false);
    }
  }

  private async loadArrivals(route: BusRoute, stop: BusStop, request: number): Promise<void> {
    const arrivalRequest = ++this.arrivalRequest;
    this.loadingArrivals.set(true);
    this.arrivalError.set('');
    try {
      const arrivals = await this.busData.getArrivals(route, stop);
      if (request !== this.detailRequest || arrivalRequest !== this.arrivalRequest) return;
      this.arrivals.set(arrivals);
      this.arrivalUpdated.set(
        new Intl.DateTimeFormat('zh-HK', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(new Date()),
      );
    } catch (error) {
      console.error(`Unable to load ETA for ${route.operator} ${route.code}.`, error);
      if (request === this.detailRequest && arrivalRequest === this.arrivalRequest) {
        this.arrivalError.set('無法取得到站時間，請稍後按「更新」重試。');
      }
    } finally {
      if (request === this.detailRequest && arrivalRequest === this.arrivalRequest) {
        this.loadingArrivals.set(false);
      }
    }
  }

  private async loadFare(route: BusRoute, stop: BusStop, request: number): Promise<void> {
    const fareRequest = ++this.fareRequest;
    this.loadingFare.set(true);
    this.routeFare.set(null);
    this.fareError.set('');
    try {
      const fare = await this.busData.getFare(route, stop);
      if (request !== this.detailRequest || fareRequest !== this.fareRequest) return;
      this.routeFare.set(fare);
    } catch (error) {
      console.error(`Unable to load fare for ${route.operator} ${route.code}.`, error);
      if (request === this.detailRequest && fareRequest === this.fareRequest) {
        this.fareError.set('暫時無法載入票價資料，請稍後重試。');
      }
    } finally {
      if (request === this.detailRequest && fareRequest === this.fareRequest) {
        this.loadingFare.set(false);
      }
    }
  }

  private readSubscriptions(routes: BusRoute[]): string[] {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored === null) {
        return routes
          .filter(
            (route) =>
              route.operator === 'KMB' &&
              route.bound === 'O' &&
              DEFAULT_ROUTE_CODES.includes(route.code),
          )
          .map((route) => route.id);
      }
      const parsed: unknown = JSON.parse(stored);
      if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === 'string')) {
        throw new TypeError('Stored bus subscriptions must be an array of route IDs.');
      }
      return this.normalizeSubscriptionIds(parsed, routes);
    } catch (error) {
      console.error('Unable to load bus subscriptions from local storage.', error);
      this.storageWarning.set('無法讀取已儲存的訂閱；目前使用預設路線。');
      return routes
        .filter(
          (route) =>
            route.operator === 'KMB' &&
            route.bound === 'O' &&
            DEFAULT_ROUTE_CODES.includes(route.code),
        )
        .map((route) => route.id);
    }
  }

  private normalizeSubscriptionIds(ids: string[], routes: BusRoute[]): string[] {
    return [
      ...new Set(
        ids.flatMap((id) => {
          const exactRoute = routes.find((route) => route.id === id);
          if (exactRoute) return [exactRoute.id];
          if (id.includes(':')) return [id];
          return routes
            .filter((route) => route.code === id && route.bound === 'O')
            .slice(0, 1)
            .map((route) => route.id);
        }),
      ),
    ];
  }

  private readSubscriptionSyncState(): void {
    this.subscriptionStateByRoute.clear();
    try {
      const stored = localStorage.getItem(SUBSCRIPTION_SYNC_KEY);
      if (stored !== null) {
        const parsed: unknown = JSON.parse(stored);
        if (!isRecord(parsed)) throw new TypeError('Subscription sync state must be an object.');
        for (const [routeId, value] of Object.entries(parsed)) {
          if (
            routeId.length === 0 ||
            !isRecord(value) ||
            typeof value['subscribed'] !== 'boolean' ||
            typeof value['updatedAt'] !== 'number' ||
            !Number.isFinite(value['updatedAt'])
          ) {
            throw new TypeError('Subscription sync state contains an invalid entry.');
          }
          this.subscriptionStateByRoute.set(routeId, {
            subscribed: value['subscribed'],
            updatedAt: value['updatedAt'],
          });
        }
      }

      const ids = new Set(this.subscriptions());
      for (const [routeId, state] of this.subscriptionStateByRoute) {
        if (state.subscribed) ids.add(routeId);
        else ids.delete(routeId);
      }
      for (const routeId of ids) {
        if (!this.subscriptionStateByRoute.has(routeId)) {
          this.subscriptionStateByRoute.set(routeId, { subscribed: true, updatedAt: 0 });
        }
      }
      this.subscriptions.set(this.normalizeSubscriptionIds([...ids], this.routes()));
    } catch (error) {
      console.error('Unable to load subscription sync state.', error);
      this.subscriptionStateByRoute.clear();
      for (const routeId of this.subscriptions()) {
        this.subscriptionStateByRoute.set(routeId, { subscribed: true, updatedAt: 0 });
      }
      this.storageWarning.set('無法讀取訂閱同步資料；仍可使用目前已儲存的訂閱。');
    }
  }

  private saveSubscriptions(ids: string[]): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
      localStorage.setItem(
        SUBSCRIPTION_SYNC_KEY,
        JSON.stringify(Object.fromEntries(this.subscriptionStateByRoute)),
      );
    } catch (error) {
      console.error('Unable to save bus subscriptions to local storage.', error);
      this.storageWarning.set('無法儲存訂閱；請檢查瀏覽器的本機儲存設定。');
    }
  }

  private readLastStops(): void {
    this.lastStopByRoute.clear();
    try {
      const stored = localStorage.getItem(STOP_STORAGE_KEY);
      if (stored === null) return;

      const parsed: unknown = JSON.parse(stored);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new TypeError('Stored stop preferences must be an object of route and stop IDs.');
      }

      const entries = Object.entries(parsed);
      if (!entries.every(([routeId, stopId]) => routeId.length > 0 && typeof stopId === 'string')) {
        throw new TypeError('Stored stop preferences must contain route and stop IDs.');
      }
      for (const [routeId, stopId] of entries) {
        this.lastStopByRoute.set(routeId, stopId);
      }
    } catch (error) {
      console.error('Unable to load saved bus stops from local storage.', error);
      this.storageWarning.set('無法讀取上次選擇的上車站；目前使用第一個站點。');
    }
  }

  private saveLastStop(routeId: string, stopId: string): void {
    this.lastStopByRoute.set(routeId, stopId);
    this.lastStopUpdatedAt.set(routeId, Date.now());
    this.storageWarning.set('');
    try {
      localStorage.setItem(
        STOP_STORAGE_KEY,
        JSON.stringify(Object.fromEntries(this.lastStopByRoute)),
      );
      localStorage.setItem(
        STOP_SYNC_KEY,
        JSON.stringify(Object.fromEntries(this.lastStopUpdatedAt)),
      );
    } catch (error) {
      console.error('Unable to save selected bus stops to local storage.', error);
      this.storageWarning.set('無法儲存上車站；請檢查瀏覽器的本機儲存設定。');
    }
  }

  private readStopSyncState(): void {
    this.lastStopUpdatedAt.clear();
    try {
      const stored = localStorage.getItem(STOP_SYNC_KEY);
      if (stored !== null) {
        const parsed: unknown = JSON.parse(stored);
        if (!isRecord(parsed)) throw new TypeError('Stop sync state must be an object.');
        for (const [routeId, updatedAt] of Object.entries(parsed)) {
          if (
            routeId.length === 0 ||
            typeof updatedAt !== 'number' ||
            !Number.isFinite(updatedAt)
          ) {
            throw new TypeError('Stop sync state contains an invalid entry.');
          }
          this.lastStopUpdatedAt.set(routeId, updatedAt);
        }
      }
      for (const routeId of this.lastStopByRoute.keys()) {
        if (!this.lastStopUpdatedAt.has(routeId)) this.lastStopUpdatedAt.set(routeId, 0);
      }
    } catch (error) {
      console.error('Unable to load stop sync state.', error);
      this.lastStopUpdatedAt.clear();
      for (const routeId of this.lastStopByRoute.keys()) {
        this.lastStopUpdatedAt.set(routeId, 0);
      }
      this.storageWarning.set('無法讀取上車站同步資料；仍可使用本機記錄。');
    }
  }

  private async initializeGoogleDrive(): Promise<void> {
    this.driveLinked.set(this.readDriveLinked());
    try {
      const configured = await this.googleDrive.initialize();
      this.driveConfigured.set(configured);
      this.driveStatus.set(
        configured
          ? this.driveLinked()
            ? '此裝置曾連接 Drive；請重新連接以同步'
            : '尚未連接 Google Drive'
          : '未設定 Google OAuth Client ID',
      );
    } catch (error) {
      console.error('Unable to initialize Google Drive.', error);
      this.driveStatus.set('無法載入 Google Drive 設定');
    }
  }

  private createDriveBackup(): DriveBackup {
    const subscriptions: DriveBackup['subscriptions'] = Object.fromEntries(
      this.subscriptionStateByRoute,
    );
    for (const routeId of this.subscriptions()) {
      if (!subscriptions[routeId]) {
        subscriptions[routeId] = { subscribed: true, updatedAt: 0 };
      }
    }
    const lastStops: DriveBackup['lastStops'] = {};
    for (const [routeId, stopId] of this.lastStopByRoute) {
      lastStops[routeId] = {
        stopId,
        updatedAt: this.lastStopUpdatedAt.get(routeId) ?? 0,
      };
    }
    return { version: 1, subscriptions, lastStops };
  }

  private applyDriveBackup(backup: DriveBackup): void {
    this.subscriptionStateByRoute.clear();
    for (const [routeId, value] of Object.entries(backup.subscriptions)) {
      this.subscriptionStateByRoute.set(routeId, value);
    }
    const subscribedIds = Object.entries(backup.subscriptions)
      .filter(([, value]) => value.subscribed)
      .map(([routeId]) => routeId);
    this.subscriptions.set(this.normalizeSubscriptionIds(subscribedIds, this.routes()));

    this.lastStopByRoute.clear();
    this.lastStopUpdatedAt.clear();
    for (const [routeId, value] of Object.entries(backup.lastStops)) {
      this.lastStopByRoute.set(routeId, value.stopId);
      this.lastStopUpdatedAt.set(routeId, value.updatedAt);
    }
    this.saveSubscriptions(this.subscriptions());
    try {
      localStorage.setItem(
        STOP_STORAGE_KEY,
        JSON.stringify(Object.fromEntries(this.lastStopByRoute)),
      );
      localStorage.setItem(
        STOP_SYNC_KEY,
        JSON.stringify(Object.fromEntries(this.lastStopUpdatedAt)),
      );
    } catch (error) {
      console.error('Unable to save synchronized bus stops to local storage.', error);
      this.storageWarning.set('Drive 已同步，但無法儲存本機站點；請檢查瀏覽器儲存設定。');
    }

    const route = this.selectedRoute();
    const stopId = route ? this.lastStopByRoute.get(route.id) : undefined;
    const stop = this.routeStops().find((item) => item.id === stopId);
    if (route && stop && this.selectedStop()?.id !== stop.id) {
      this.selectedStop.set(stop);
      void this.loadArrivals(route, stop, this.detailRequest);
      if (this.page() === 'saved') void this.loadFare(route, stop, this.detailRequest);
    }
  }

  private syncDriveIfConnected(): void {
    if (!this.driveConnected()) return;
    const backup = this.createDriveBackup();
    this.changeDriveOperationCount(1);
    void this.googleDrive
      .syncWithCurrentToken(backup)
      .then((merged) => {
        this.applyDriveBackup(merged);
        this.driveStatus.set('已同步至目前授權的 Google 帳戶');
      })
      .catch((error: unknown) => {
        console.error('Google Drive background sync failed.', error);
        this.driveStatus.set(
          `本機已儲存；Drive 同步失敗：${error instanceof Error ? error.message : '請重新同步。'}`,
        );
      })
      .finally(() => this.changeDriveOperationCount(-1));
  }

  private changeDriveOperationCount(change: number): void {
    this.pendingDriveOperations += change;
    this.driveBusy.set(this.pendingDriveOperations > 0);
  }

  private readDriveLinked(): boolean {
    try {
      return localStorage.getItem(DRIVE_LINKED_KEY) === 'true';
    } catch (error) {
      console.error('Unable to load Google Drive link state.', error);
      this.storageWarning.set('無法讀取 Drive 連接記錄；請重新連接以同步。');
      return false;
    }
  }

  private saveDriveLinked(linked: boolean): void {
    try {
      if (linked) localStorage.setItem(DRIVE_LINKED_KEY, 'true');
      else localStorage.removeItem(DRIVE_LINKED_KEY);
    } catch (error) {
      console.error('Unable to save Google Drive link state.', error);
      this.storageWarning.set('無法記錄 Drive 連接狀態；重新載入後可能需要再次連接。');
    }
  }

  private clearSelection(): void {
    this.selectedRoute.set(null);
    this.selectedStop.set(null);
    this.routeStops.set([]);
    this.arrivals.set([]);
    this.routeFare.set(null);
    this.arrivalError.set('');
    this.fareError.set('');
    this.detailRequest++;
    this.arrivalRequest++;
    this.fareRequest++;
    this.loadingStops.set(false);
    this.loadingArrivals.set(false);
    this.loadingFare.set(false);
  }
}
