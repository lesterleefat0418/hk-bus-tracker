import { Injectable } from '@angular/core';

export type BusOperator = 'KMB' | 'CTB' | 'NLB';

export interface BusRoute {
  id: string;
  operator: BusOperator;
  operatorName: string;
  code: string;
  name: string;
  from: string;
  to: string;
  bound: 'O' | 'I';
  serviceType: string;
  color: string;
}

export interface BusStop {
  id: string;
  name: string;
  sequence: number;
  latitude?: number;
  longitude?: number;
}

export interface BusArrival {
  minutes: number;
  time: string;
  destination: string;
  remark: string;
}

export interface BusFare {
  adult: number;
  half: number;
  updatedAt: string;
}

interface RouteFareVariant {
  sequence: number;
  lastStopSequence: number;
  updatedAt: string;
  fares: Record<string, number>;
  stopNames: Record<string, string>;
}

interface RouteFareRecord {
  company: string;
  code: string;
  from: string;
  to: string;
  fullFare: number;
  updatedAt: string;
  variants: RouteFareVariant[];
}

interface RouteFareSnapshot {
  routes: RouteFareRecord[];
}

interface KmbRoute {
  route: string;
  bound: 'O' | 'I';
  service_type: string;
  orig_tc: string;
  dest_tc: string;
}

interface CtbRoute {
  route: string;
  orig_tc: string;
  dest_tc: string;
}

interface NlbRoute {
  routeId: number;
  routeNo: string;
  routeName_c: string;
}

interface KmbRouteStop {
  seq: string;
  stop: string;
}

interface CtbRouteStop {
  seq: number;
  stop: string;
}

interface KmbStop {
  stop: string;
  name_tc: string;
  lat: string;
  long: string;
}

interface CtbStop {
  stop: string;
  name_tc: string;
  lat: string;
  long: string;
}

interface NlbStop {
  stopId: number;
  stopName_c: string;
  latitude: string;
  longitude: string;
}

type StopCoordinates = Pick<BusStop, 'latitude' | 'longitude'>;

interface EtaRecord {
  eta?: string | null;
  dir?: 'O' | 'I';
  dest_tc?: string;
  rmk_tc?: string;
  estimatedArrivalTime?: string;
  routeVariantName?: string;
}

const KMB_API = 'https://data.etabus.gov.hk/v1/transport/kmb';
const CTB_API = 'https://rt.data.gov.hk/v2/transport/citybus';
const NLB_API = 'https://rt.data.gov.hk/v2/transport/nlb';
const ROUTE_COLORS: Record<BusOperator, string> = {
  KMB: '#3e81e6',
  CTB: '#36a486',
  NLB: '#9a72cf',
};
const OPERATOR_NAMES: Record<BusOperator, string> = {
  KMB: '九巴／龍運',
  CTB: '城巴',
  NLB: '嶼巴',
};

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`API 回應 ${response.status}: ${url}`);
  }
  return response.json() as Promise<T>;
}

async function mapWithLimit<T, R>(
  items: T[],
  limit: number,
  mapper: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      results[index] = await mapper(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

function parseStopCoordinates(latitude: unknown, longitude: unknown): StopCoordinates {
  if (
    (typeof latitude !== 'number' && typeof latitude !== 'string') ||
    (typeof longitude !== 'number' && typeof longitude !== 'string') ||
    latitude === '' ||
    longitude === ''
  ) {
    return {};
  }
  const parsedLatitude = Number(latitude);
  const parsedLongitude = Number(longitude);
  if (
    !Number.isFinite(parsedLatitude) ||
    !Number.isFinite(parsedLongitude) ||
    parsedLatitude < -90 ||
    parsedLatitude > 90 ||
    parsedLongitude < -180 ||
    parsedLongitude > 180
  ) {
    return {};
  }
  return { latitude: parsedLatitude, longitude: parsedLongitude };
}

function minutesUntil(time: string): number | null {
  const normalized = time.includes('T') ? time : `${time.replace(' ', 'T')}+08:00`;
  const timestamp = new Date(normalized).getTime();
  if (!Number.isFinite(timestamp)) return null;
  return Math.max(0, Math.ceil((timestamp - Date.now()) / 60_000));
}

@Injectable({ providedIn: 'root' })
export class BusDataService {
  private readonly stopNames = new Map<string, string>();
  private readonly stopCoordinates = new Map<string, StopCoordinates>();
  private fareSnapshot?: Promise<RouteFareSnapshot>;

  async loadRoutes(): Promise<{ routes: BusRoute[]; warnings: string[] }> {
    const sources = await Promise.allSettled([
      this.loadKmbRoutes(),
      this.loadCtbRoutes(),
      this.loadNlbRoutes(),
    ]);
    const routes: BusRoute[] = [];
    const warnings: string[] = [];
    const names: Record<number, string> = { 0: '九巴／龍運', 1: '城巴', 2: '嶼巴' };

    sources.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        routes.push(...result.value);
      } else {
        console.error(`${names[index]} 路線 API 載入失敗。`, result.reason);
        warnings.push(`${names[index]} 路線暫時無法載入`);
      }
    });

    if (routes.length === 0) {
      throw new Error(warnings.join('、') || '暫時無法載入路線資料');
    }

    return { routes, warnings };
  }

  async getStops(route: BusRoute): Promise<BusStop[]> {
    if (route.operator === 'KMB') {
      const direction = route.bound === 'O' ? 'outbound' : 'inbound';
      const result = await getJson<{ data: KmbRouteStop[] }>(
        `${KMB_API}/route-stop/${encodeURIComponent(route.code)}/${direction}/${encodeURIComponent(route.serviceType)}`,
      );
      return mapWithLimit(result.data, 8, async (item) => ({
        id: item.stop,
        name: await this.getStopName('KMB', item.stop),
        sequence: Number(item.seq),
        ...this.getStopCoordinates('KMB', item.stop),
      }));
    }

    if (route.operator === 'CTB') {
      const direction = route.bound === 'O' ? 'outbound' : 'inbound';
      const result = await getJson<{ data: CtbRouteStop[] }>(
        `${CTB_API}/route-stop/CTB/${encodeURIComponent(route.code)}/${direction}`,
      );
      return mapWithLimit(result.data, 8, async (item) => ({
        id: item.stop,
        name: await this.getStopName('CTB', item.stop),
        sequence: item.seq,
        ...this.getStopCoordinates('CTB', item.stop),
      }));
    }

    const result = await getJson<{ stops: NlbStop[] }>(
      `${NLB_API}/stop.php?action=list&routeId=${encodeURIComponent(route.serviceType)}`,
    );
    return result.stops.map((stop, index) => ({
      id: String(stop.stopId),
      name: stop.stopName_c,
      sequence: index + 1,
      ...parseStopCoordinates(stop.latitude, stop.longitude),
    }));
  }

  async getArrivals(route: BusRoute, stop: BusStop): Promise<BusArrival[]> {
    let rows: EtaRecord[];
    if (route.operator === 'KMB') {
      const result = await getJson<{ data: EtaRecord[] }>(
        `${KMB_API}/eta/${encodeURIComponent(stop.id)}/${encodeURIComponent(route.code)}/${encodeURIComponent(route.serviceType)}`,
      );
      rows = result.data.filter((row) => row.dir === route.bound);
    } else if (route.operator === 'CTB') {
      const result = await getJson<{ data: EtaRecord[] }>(
        `${CTB_API}/eta/CTB/${encodeURIComponent(stop.id)}/${encodeURIComponent(route.code)}`,
      );
      rows = result.data.filter((row) => row.dir === route.bound);
    } else {
      const query = new URLSearchParams({
        action: 'estimatedArrivals',
        routeId: route.serviceType,
        stopId: stop.id,
        language: 'zh',
      });
      const result = await getJson<{ estimatedArrivals: EtaRecord[] }>(
        `${NLB_API}/stop.php?${query}`,
      );
      if (!Array.isArray(result.estimatedArrivals)) {
        throw new TypeError('NLB ETA API response is missing estimated-arrival data.');
      }
      rows = result.estimatedArrivals;
    }

    return rows
      .map((row) => {
        const time = row.eta ?? row.estimatedArrivalTime;
        if (!time) return null;
        const minutes = minutesUntil(time);
        if (minutes === null) return null;
        return {
          minutes,
          time: new Intl.DateTimeFormat('zh-HK', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          }).format(new Date(time.includes('T') ? time : `${time.replace(' ', 'T')}+08:00`)),
          destination: row.dest_tc ?? row.routeVariantName ?? route.to,
          remark: row.rmk_tc ?? '',
        };
      })
      .filter((arrival): arrival is BusArrival => arrival !== null)
      .sort((first, second) => first.minutes - second.minutes)
      .slice(0, 3);
  }

  async getFare(route: BusRoute, stop: BusStop): Promise<BusFare | null> {
    const snapshot = await this.loadFareSnapshot();
    const companyCodes: Record<BusOperator, string[]> = {
      KMB: ['KMB', 'LWB', 'KMB+CTB', 'LWB+CTB'],
      CTB: ['CTB', 'KMB+CTB', 'LWB+CTB'],
      NLB: ['NLB'],
    };
    const routeCode = this.normalizeFareLabel(route.code);
    const from = this.normalizeFareLabel(route.from);
    const to = this.normalizeFareLabel(route.to);
    const preferredDirection = route.bound === 'O' ? 1 : 2;
    const directionPriority = route.bound === 'O' ? [1, 2] : [2, 1];
    let bestMatch:
      | { variant: RouteFareVariant; fareRecord: RouteFareRecord; adult: number; score: number }
      | undefined;
    let ambiguous = false;

    for (const candidate of snapshot.routes) {
      if (
        !companyCodes[route.operator].includes(candidate.company) ||
        this.normalizeFareLabel(candidate.code) !== routeCode
      ) {
        continue;
      }

      for (const direction of directionPriority) {
        const candidateFrom = this.normalizeFareLabel(
          direction === 1 ? candidate.from : candidate.to,
        );
        const candidateTo = this.normalizeFareLabel(
          direction === 1 ? candidate.to : candidate.from,
        );
        const fromScore = this.fareLabelMatchScore(from, candidateFrom);
        const toScore = this.fareLabelMatchScore(to, candidateTo);
        if (fromScore === 0 || toScore === 0 || fromScore + toScore < 4) continue;

        const variant = candidate.variants.find((item) => item.sequence === direction);
        if (!variant) continue;
        const boardingSequence = this.findFareBoardingSequence(stop, variant);
        if (boardingSequence === null) continue;
        const adult = variant.fares[String(boardingSequence)];
        if (typeof adult !== 'number' || !Number.isFinite(adult)) continue;

        const stopName = variant.stopNames[String(boardingSequence)];
        const stopScore = stopName
          ? this.fareLabelMatchScore(
              this.normalizeFareLabel(stop.name),
              this.normalizeFareLabel(stopName),
            )
          : 0;
        const score =
          (fromScore + toScore) * 10 + stopScore + (direction === preferredDirection ? 1 : 0);
        if (!bestMatch || score > bestMatch.score) {
          bestMatch = { variant, fareRecord: candidate, adult, score };
          ambiguous = false;
        } else if (score === bestMatch.score && adult !== bestMatch.adult) {
          ambiguous = true;
        }
      }
    }

    if (!bestMatch || ambiguous) return null;
    return {
      adult: bestMatch.adult,
      half: Math.round(bestMatch.adult * 5) / 10,
      updatedAt: bestMatch.variant.updatedAt || bestMatch.fareRecord.updatedAt,
    };
  }

  private async loadKmbRoutes(): Promise<BusRoute[]> {
    const result = await getJson<{ data: KmbRoute[] }>(`${KMB_API}/route`);
    return result.data.map((item) => ({
      id: `KMB:${item.route}:${item.bound}:${item.service_type}`,
      operator: 'KMB',
      operatorName: OPERATOR_NAMES.KMB,
      code: item.route,
      name: item.dest_tc,
      from: item.orig_tc,
      to: item.dest_tc,
      bound: item.bound,
      serviceType: item.service_type,
      color: ROUTE_COLORS.KMB,
    }));
  }

  private async loadCtbRoutes(): Promise<BusRoute[]> {
    const result = await getJson<{ data: CtbRoute[] }>(`${CTB_API}/route/CTB`);
    return result.data.flatMap((item) => [
      {
        id: `CTB:${item.route}:O`,
        operator: 'CTB' as const,
        operatorName: OPERATOR_NAMES.CTB,
        code: item.route,
        name: item.dest_tc,
        from: item.orig_tc,
        to: item.dest_tc,
        bound: 'O' as const,
        serviceType: item.route,
        color: ROUTE_COLORS.CTB,
      },
      {
        id: `CTB:${item.route}:I`,
        operator: 'CTB' as const,
        operatorName: OPERATOR_NAMES.CTB,
        code: item.route,
        name: item.orig_tc,
        from: item.dest_tc,
        to: item.orig_tc,
        bound: 'I' as const,
        serviceType: item.route,
        color: ROUTE_COLORS.CTB,
      },
    ]);
  }

  private async loadNlbRoutes(): Promise<BusRoute[]> {
    const result = await getJson<{ routes: NlbRoute[] }>(`${NLB_API}/route.php?action=list`);
    return result.routes.map((item) => {
      const [from = item.routeName_c, to = item.routeName_c] = item.routeName_c.split(/\s*>\s*/, 2);
      return {
        id: `NLB:${item.routeId}`,
        operator: 'NLB',
        operatorName: OPERATOR_NAMES.NLB,
        code: item.routeNo,
        name: to,
        from,
        to,
        bound: 'O',
        serviceType: String(item.routeId),
        color: ROUTE_COLORS.NLB,
      };
    });
  }

  private async getStopName(operator: 'KMB' | 'CTB', stopId: string): Promise<string> {
    const key = `${operator}:${stopId}`;
    const cached = this.stopNames.get(key);
    if (cached) return cached;

    const url =
      operator === 'KMB'
        ? `${KMB_API}/stop/${encodeURIComponent(stopId)}`
        : `${CTB_API}/stop/${encodeURIComponent(stopId)}`;
    const result = await getJson<{ data: KmbStop | CtbStop }>(url);
    const name = result.data.name_tc;
    this.stopNames.set(key, name);
    const coordinates = parseStopCoordinates(result.data.lat, result.data.long);
    if (coordinates.latitude !== undefined && coordinates.longitude !== undefined) {
      this.stopCoordinates.set(key, coordinates);
    }
    return name;
  }

  private getStopCoordinates(operator: 'KMB' | 'CTB', stopId: string): StopCoordinates {
    return this.stopCoordinates.get(`${operator}:${stopId}`) ?? {};
  }

  private loadFareSnapshot(): Promise<RouteFareSnapshot> {
    if (!this.fareSnapshot) {
      this.fareSnapshot = this.fetchFareSnapshot().catch((error: unknown) => {
        this.fareSnapshot = undefined;
        throw error;
      });
    }
    return this.fareSnapshot;
  }

  private async fetchFareSnapshot(): Promise<RouteFareSnapshot> {
    const url = new URL('bus-route-fares.json', document.baseURI);
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`票價資料 API 回應 ${response.status}。`);
    }
    return (await response.json()) as RouteFareSnapshot;
  }

  private normalizeFareLabel(value: string): string {
    return value
      .normalize('NFKC')
      .replace(/[\s()[\]{}]/g, '')
      .toLowerCase();
  }

  private fareLabelMatchScore(first: string, second: string): number {
    if (first === second) return 4;
    return first.length >= 3 &&
      second.length >= 3 &&
      (first.includes(second) || second.includes(first))
      ? 2
      : 0;
  }

  private findFareBoardingSequence(stop: BusStop, variant: RouteFareVariant): number | null {
    const stopName = this.normalizeFareLabel(stop.name);
    const entries = Object.entries(variant.stopNames).filter(([sequence]) =>
      Object.hasOwn(variant.fares, sequence),
    );
    const nameMatches = entries
      .map(([sequence, name]) => ({
        sequence: Number(sequence),
        score: this.fareLabelMatchScore(stopName, this.normalizeFareLabel(name)),
      }))
      .filter((entry) => entry.score > 0)
      .sort((first, second) => {
        const scoreDifference = second.score - first.score;
        return (
          scoreDifference ||
          Math.abs(first.sequence - stop.sequence) - Math.abs(second.sequence - stop.sequence)
        );
      });

    return (
      nameMatches[0]?.sequence ??
      (Object.hasOwn(variant.fares, String(stop.sequence)) ? stop.sequence : null)
    );
  }
}
