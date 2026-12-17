import { afterEach, describe, expect, it, vi } from 'vitest';
import { BusRoute, BusStop } from './bus-data.service';
import { RouteGeometryService } from './route-geometry.service';

const route: BusRoute = {
  id: 'KMB:38:O:1',
  operator: 'KMB',
  operatorName: '九巴／龍運',
  code: '38',
  name: '平田',
  from: '葵盛（東）',
  to: '平田',
  bound: 'O',
  serviceType: '1',
  color: '#3e81e6',
};

const stops: BusStop[] = [
  { id: 'a', name: '上車站', sequence: 1, latitude: 22.3, longitude: 114.1 },
  { id: 'b', name: '終點站', sequence: 2, latitude: 22.31, longitude: 114.11 },
];

function routeFeature(
  routeCode: string,
  coordinates: number[][],
  sequence = 1,
): Record<string, unknown> {
  return {
    type: 'Feature',
    properties: { ROUTE_NAMEE: routeCode, COMPANY_CODE: 'KMB', ROUTE_SEQ: sequence },
    geometry: {
      type: 'MultiLineString',
      coordinates: [coordinates],
    },
  };
}

describe('RouteGeometryService', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uses the direction-matching official route line that follows the route stops', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        type: 'FeatureCollection',
        features: [
          routeFeature('38', [
            [114.2, 22.4],
            [114.21, 22.41],
          ]),
          routeFeature('38', [
            [114.1, 22.3],
            [114.11, 22.31],
          ]),
          routeFeature(
            '38',
            [
              [114.1, 22.3],
              [114.11, 22.31],
            ],
            2,
          ),
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(new RouteGeometryService().getRoadPath(route, stops)).resolves.toEqual([
      [
        [22.3, 114.1],
        [22.31, 114.11],
      ],
    ]);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(String(fetchMock.mock.calls[0][0])).toContain('ROUTE_NAMEE');
  });

  it('does not draw a guessed route when the official route line is missing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ type: 'FeatureCollection', features: [] }),
      }),
    );

    await expect(new RouteGeometryService().getRoadPath(route, stops)).rejects.toThrow(
      '找不到與此路線及方向相符的運輸署官方路線線形',
    );
  });

  it('rejects route data when stop coordinates are missing', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      new RouteGeometryService().getRoadPath(route, [
        { id: 'a', name: '上車站', sequence: 1 },
        stops[1],
      ]),
    ).rejects.toThrow('部分巴士站缺少有效座標');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
