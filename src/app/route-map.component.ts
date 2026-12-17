import {
  AfterViewInit,
  Component,
  ElementRef,
  inject,
  Input,
  OnChanges,
  OnDestroy,
  ViewChild,
  signal,
} from '@angular/core';
import * as L from 'leaflet';
import { BusRoute, BusStop } from './bus-data.service';
import { RouteGeometryService, RouteShape } from './route-geometry.service';

@Component({
  selector: 'app-route-map',
  templateUrl: './route-map.component.html',
  styleUrl: './route-map.component.css',
})
export class RouteMapComponent implements AfterViewInit, OnChanges, OnDestroy {
  @Input({ required: true }) route!: BusRoute;
  @Input() stops: BusStop[] = [];

  @ViewChild('mapHost') private mapHost?: ElementRef<HTMLDivElement>;

  protected readonly loadingPath = signal(true);
  protected readonly routeError = signal('');
  protected readonly trackingLocation = signal(false);
  protected readonly hasUserLocation = signal(false);
  protected readonly locationError = signal('');

  private readonly routeGeometry = inject(RouteGeometryService);
  private map: L.Map | null = null;
  private stopLayer: L.LayerGroup | null = null;
  private routeLine: L.Polyline | null = null;
  private userMarker: L.CircleMarker | null = null;
  private locationWatchId: number | null = null;
  private pathRequest = 0;
  private routePath: RouteShape = [];

  ngOnChanges(): void {
    if (this.stops.length) void this.loadPath();
  }

  ngAfterViewInit(): void {
    if (!this.mapHost) return;
    this.map = L.map(this.mapHost.nativeElement, { zoomControl: true }).setView(
      [22.3193, 114.1694],
      11,
    );
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(this.map);
    this.stopLayer = L.layerGroup().addTo(this.map);
    this.renderRoute();
    this.requestInitialLocation();
    requestAnimationFrame(() => this.map?.invalidateSize());
  }

  ngOnDestroy(): void {
    this.stopLocationTracking();
    this.map?.remove();
    this.map = null;
  }

  protected toggleLocationTracking(): void {
    if (this.locationWatchId !== null) {
      this.stopLocationTracking();
      this.locationError.set('');
      return;
    }

    const geolocation = this.getGeolocation();
    if (!geolocation) return;

    this.locationError.set('正在取得定位…');
    try {
      this.locationWatchId = geolocation.watchPosition(
        (position) => this.updateUserLocation(position),
        (error) => this.handleLocationError(error),
        { enableHighAccuracy: true, maximumAge: 5_000, timeout: 15_000 },
      );
      this.trackingLocation.set(true);
    } catch (error) {
      console.error('Unable to start browser geolocation.', error);
      this.locationError.set('無法啟動定位，請檢查瀏覽器的位置權限。');
    }
  }

  private async loadPath(): Promise<void> {
    const request = ++this.pathRequest;
    this.loadingPath.set(true);
    this.routeError.set('');
    try {
      const path = await this.routeGeometry.getRoadPath(this.route, this.stops);
      if (request !== this.pathRequest) return;
      this.routePath = path;
      this.renderRoute();
    } catch (error) {
      console.error(
        `Unable to load road path for ${this.route?.operator} ${this.route?.code}.`,
        error,
      );
      if (request === this.pathRequest) {
        this.routeError.set(error instanceof Error ? error.message : '無法載入此路線的地圖資料。');
      }
    } finally {
      if (request === this.pathRequest) this.loadingPath.set(false);
    }
  }

  private renderRoute(): void {
    const map = this.map;
    const stopLayer = this.stopLayer;
    if (!map || !stopLayer) return;
    this.routeLine?.remove();
    stopLayer.clearLayers();

    if (this.routePath.length) {
      this.routeLine = L.polyline(this.routePath, {
        color: this.route.color,
        weight: 5,
        opacity: 0.85,
      }).addTo(map);
      this.stops.forEach((stop) => {
        if (typeof stop.latitude !== 'number' || typeof stop.longitude !== 'number') return;
        L.circleMarker([stop.latitude, stop.longitude], {
          radius: 3.5,
          color: '#ffffff',
          weight: 1.5,
          fillColor: this.route.color,
          fillOpacity: 1,
        })
          .bindTooltip(`${stop.sequence}. ${stop.name}`)
          .addTo(stopLayer);
      });
      if (!this.userMarker) {
        map.fitBounds(this.routeLine.getBounds(), { padding: [18, 18] });
      }
    }
    requestAnimationFrame(() => this.map?.invalidateSize());
  }

  private requestInitialLocation(): void {
    const geolocation = this.getGeolocation();
    if (!geolocation) return;

    this.locationError.set('正在取得定位…');
    try {
      geolocation.getCurrentPosition(
        (position) => this.updateUserLocation(position),
        (error) => this.handleLocationError(error),
        { enableHighAccuracy: true, maximumAge: 60_000, timeout: 15_000 },
      );
    } catch (error) {
      console.error('Unable to request browser geolocation.', error);
      this.locationError.set('無法取得定位，請檢查瀏覽器的位置權限。');
    }
  }

  private getGeolocation(): Geolocation | null {
    if (navigator.geolocation) return navigator.geolocation;

    this.locationError.set(
      window.isSecureContext
        ? '此瀏覽器不支援 GPS 定位，請改用 Safari 或 Chrome。'
        : 'GPS 定位需要 HTTPS 網址；請使用 https:// 開頭的網站連結。透過手機 IP 開啟的 http:// 網址無法定位。',
    );
    return null;
  }

  private updateUserLocation(position: GeolocationPosition): void {
    const point: L.LatLngExpression = [position.coords.latitude, position.coords.longitude];
    this.locationError.set('');
    this.hasUserLocation.set(true);
    if (!this.map) return;

    if (this.userMarker) {
      this.userMarker.setLatLng(point);
      return;
    }

    this.userMarker = L.circleMarker(point, {
      radius: 8,
      color: '#ffffff',
      weight: 3,
      fillColor: '#2678e5',
      fillOpacity: 1,
    })
      .bindTooltip('你的位置')
      .addTo(this.map);

    this.map.setView(point, 15);
  }

  private handleLocationError(error: GeolocationPositionError): void {
    const messages: Record<number, string> = {
      1: '定位權限未獲允許。請在手機系統設定開啟定位，並在瀏覽器的此網站設定中允許位置，然後重新載入。',
      2: '無法取得位置，請確認手機的定位服務已開啟，並允許瀏覽器使用位置。',
      3: '定位逾時，請確認手機定位已開啟，或稍後再試。',
    };
    this.locationError.set(messages[error.code] ?? '無法取得 GPS 位置。');
    if (error.code === error.PERMISSION_DENIED) this.stopLocationTracking();
  }

  private stopLocationTracking(): void {
    if (this.locationWatchId !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(this.locationWatchId);
      this.locationWatchId = null;
    }
    this.trackingLocation.set(false);
    this.hasUserLocation.set(false);
    this.userMarker?.remove();
    this.userMarker = null;
  }
}
