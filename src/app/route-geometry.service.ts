import { Injectable } from '@angular/core';
import { BusRoute, BusStop } from './bus-data.service';

export type MapPoint = [latitude: number, longitude: number];
export type RouteShape = MapPoint[][];

interface RouteCandidate {
  sequence: number;
  shape: RouteShape;
  averageStopDistance: number;
  maximumStopDistance: number;
}

type LocatedBusStop = BusStop & { latitude: number; longitude: number };

const ROUTE_LINES_API =
  'https://portal.csdi.gov.hk/server/rest/services/common/td_rcd_1638844988873_41214/MapServer/0/query';
const COMPANY_CODES: Record<BusRoute['operator'], string[]> = {
  KMB: ['KMB', 'LWB', 'KMB+CTB', 'LWB+CTB'],
  CTB: ['CTB', 'KMB+CTB', 'LWB+CTB'],
  NLB: ['NLB'],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasCoordinates(stop: BusStop): stop is LocatedBusStop {
  return (
    typeof stop.latitude === 'number' &&
    typeof stop.longitude === 'number' &&
    Number.isFinite(stop.latitude) &&
    Number.isFinite(stop.longitude)
  );
}

function parseShape(geometry: unknown): RouteShape {
  if (!isRecord(geometry) || !Array.isArray(geometry['coordinates'])) {
    throw new TypeError('運輸署路線資料缺少有效的路線幾何。');
  }

  const coordinates = geometry['coordinates'];
  const lines =
    geometry['type'] === 'LineString'
      ? [coordinates]
      : geometry['type'] === 'MultiLineString'
        ? coordinates
        : [];
  return lines
    .map((line): MapPoint[] => {
      if (!Array.isArray(line)) throw new TypeError('運輸署路線座標格式不正確。');
      return line.map((coordinate): MapPoint => {
        if (
          !Array.isArray(coordinate) ||
          typeof coordinate[0] !== 'number' ||
          typeof coordinate[1] !== 'number' ||
          !Number.isFinite(coordinate[0]) ||
          !Number.isFinite(coordinate[1])
        ) {
          throw new TypeError('運輸署路線座標格式不正確。');
        }
        return [coordinate[1], coordinate[0]];
      });
    })
    .filter((line) => line.length > 1);
}

function distanceToPath(stop: LocatedBusStop, shape: RouteShape): number {
  const { latitude, longitude } = stop;
  const latitudeScale = 110_540;
  const longitudeScale = 111_320 * Math.cos((latitude * Math.PI) / 180);
  let closest = Number.POSITIVE_INFINITY;

  for (const line of shape) {
    for (let index = 1; index < line.length; index++) {
      const first = line[index - 1];
      const second = line[index];
      const firstX = (first[1] - longitude) * longitudeScale;
      const firstY = (first[0] - latitude) * latitudeScale;
      const deltaX = (second[1] - first[1]) * longitudeScale;
      const deltaY = (second[0] - first[0]) * latitudeScale;
      const lengthSquared = deltaX * deltaX + deltaY * deltaY;
      const projection =
        lengthSquared === 0
          ? 0
          : Math.max(0, Math.min(1, -(firstX * deltaX + firstY * deltaY) / lengthSquared));
      closest = Math.min(
        closest,
        Math.hypot(firstX + projection * deltaX, firstY + projection * deltaY),
      );
    }
  }
  return closest;
}

@Injectable({ providedIn: 'root' })
export class RouteGeometryService {
  private readonly pathCache = new Map<string, Promise<RouteShape>>();

  async getRoadPath(route: BusRoute, stops: BusStop[]): Promise<RouteShape> {
    if (stops.length < 2) {
      throw new Error('此路線的站點不足，無法顯示行車路線。');
    }
    const locatedStops = stops.filter(hasCoordinates);
    if (locatedStops.length !== stops.length) {
      throw new Error('部分巴士站缺少有效座標，無法核對官方行車路線。');
    }

    const cacheKey = `${route.id}|${stops
      .map((stop) => `${stop.id}:${stop.latitude},${stop.longitude}`)
      .join('|')}`;
    const cachedPath = this.pathCache.get(cacheKey);
    if (cachedPath) return cachedPath;

    const pathRequest = this.fetchOfficialRoadPath(route, locatedStops).catch((error: unknown) => {
      this.pathCache.delete(cacheKey);
      throw error;
    });
    this.pathCache.set(cacheKey, pathRequest);
    return pathRequest;
  }

  private async fetchOfficialRoadPath(
    route: BusRoute,
    stops: LocatedBusStop[],
  ): Promise<RouteShape> {
    const companies = COMPANY_CODES[route.operator];
    const routeCode = route.code.replace(/'/g, "''");
    const companyFilter = companies.map((company) => `'${company}'`).join(',');
    const params = new URLSearchParams({
      where: `ROUTE_NAMEE='${routeCode}' AND COMPANY_CODE IN (${companyFilter})`,
      outFields: 'ROUTE_ID,ROUTE_SEQ,COMPANY_CODE,ROUTE_NAMEE,ST_STOP_NAMEC,ED_STOP_NAMEC',
      returnGeometry: 'true',
      outSR: '4326',
      geometryPrecision: '5',
      f: 'geojson',
    });
    const response = await fetch(`${ROUTE_LINES_API}?${params}`);
    if (!response.ok) {
      throw new Error(`運輸署路線地圖 API 回應 ${response.status}，請稍後再試。`);
    }

    const result: unknown = await response.json();
    if (!isRecord(result) || !Array.isArray(result['features'])) {
      throw new TypeError('運輸署未回傳有效的路線資料。');
    }

    const candidates: RouteCandidate[] = result['features'].flatMap((feature) => {
      if (!isRecord(feature) || !isRecord(feature['properties'])) return [];
      const properties = feature['properties'];
      if (
        properties['ROUTE_NAMEE'] !== route.code ||
        typeof properties['COMPANY_CODE'] !== 'string' ||
        !companies.includes(properties['COMPANY_CODE'])
      ) {
        return [];
      }

      const shape = parseShape(feature['geometry']);
      if (!shape.length) return [];
      const distances = stops.map((stop) => distanceToPath(stop, shape));
      return [
        {
          sequence: Number(properties['ROUTE_SEQ']),
          shape,
          averageStopDistance:
            distances.reduce((total, distance) => total + distance, 0) / distances.length,
          maximumStopDistance: Math.max(...distances),
        },
      ];
    });
    const expectedSequence = route.bound === 'O' ? 1 : 2;
    const bestMatch = candidates.sort((first, second) => {
      const firstScore = first.averageStopDistance + (first.sequence === expectedSequence ? 0 : 25);
      const secondScore =
        second.averageStopDistance + (second.sequence === expectedSequence ? 0 : 25);
      return firstScore - secondScore;
    })[0];

    if (!bestMatch || bestMatch.averageStopDistance > 250 || bestMatch.maximumStopDistance > 800) {
      throw new Error('找不到與此路線及方向相符的運輸署官方路線線形，暫不顯示道路路線。');
    }
    return bestMatch.shape;
  }
}
