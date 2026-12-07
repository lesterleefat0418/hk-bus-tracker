import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { BusArrival, BusDataService, BusRoute, BusStop } from './bus-data.service';

type Page = 'explore' | 'saved';

const STORAGE_KEY = 'busbuddy-subscriptions';
const STOP_STORAGE_KEY = 'busbuddy-last-stops';
const DEFAULT_ROUTE_CODES = ['970X', '968'];

@Component({
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit {
  private readonly busData = inject(BusDataService);
  private detailRequest = 0;
  private arrivalRequest = 0;
  private readonly lastStopByRoute = new Map<string, string>();

  protected readonly routes = signal<BusRoute[]>([]);
  protected readonly page = signal<Page>('explore');
  protected readonly query = signal('');
  protected readonly selectedRoute = signal<BusRoute | null>(null);
  protected readonly selectedStop = signal<BusStop | null>(null);
  protected readonly routeStops = signal<BusStop[]>([]);
  protected readonly arrivals = signal<BusArrival[]>([]);
  protected readonly subscriptions = signal<string[]>([]);
  protected readonly loadingRoutes = signal(true);
  protected readonly loadingStops = signal(false);
  protected readonly loadingArrivals = signal(false);
  protected readonly routeLoadError = signal('');
  protected readonly arrivalError = signal('');
  protected readonly apiWarning = signal('');
  protected readonly storageWarning = signal('');
  protected readonly arrivalUpdated = signal('');
  protected readonly today = new Intl.DateTimeFormat('zh-HK', {
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  }).format(new Date());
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
    await this.loadRoutes();
  }

  protected setPage(page: Page): void {
    this.page.set(page);
    if (page === 'saved') {
      const current = this.selectedRoute();
      if (!current || !this.subscriptions().includes(current.id)) {
        const firstSaved = this.subscribedRoutes()[0];
        if (firstSaved) this.selectRoute(firstSaved);
        else this.clearSelection();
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
    this.arrivalError.set('');
    this.arrivalUpdated.set('');
    const request = ++this.detailRequest;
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
    const next = current.includes(route.id)
      ? current.filter((id) => id !== route.id)
      : [...current, route.id];
    this.subscriptions.set(next);
    this.storageWarning.set('');
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch (error) {
      console.error('Unable to save bus subscriptions to local storage.', error);
      this.storageWarning.set('無法儲存訂閱；請檢查瀏覽器的本機儲存設定。');
    }
    if (!next.includes(this.selectedRoute()?.id ?? '') && this.page() === 'saved') {
      const firstSaved = this.subscribedRoutes()[0];
      if (firstSaved) this.selectRoute(firstSaved);
      else this.clearSelection();
    }
  }

  protected formatMinutes(minutes: number): string {
    return minutes === 0 ? '即將到站' : `${minutes} 分鐘`;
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
      this.readLastStops();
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
      return [
        ...new Set(
          parsed.flatMap((id: string) => {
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
    this.storageWarning.set('');
    try {
      const stored = Object.fromEntries(this.lastStopByRoute);
      localStorage.setItem(STOP_STORAGE_KEY, JSON.stringify(stored));
    } catch (error) {
      console.error('Unable to save selected bus stops to local storage.', error);
      this.storageWarning.set('無法儲存上車站；請檢查瀏覽器的本機儲存設定。');
    }
  }

  private clearSelection(): void {
    this.selectedRoute.set(null);
    this.selectedStop.set(null);
    this.routeStops.set([]);
    this.arrivals.set([]);
    this.arrivalError.set('');
    this.detailRequest++;
    this.arrivalRequest++;
    this.loadingStops.set(false);
    this.loadingArrivals.set(false);
  }
}
