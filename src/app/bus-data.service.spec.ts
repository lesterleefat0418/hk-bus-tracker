import { afterEach, describe, expect, it, vi } from 'vitest';
import { BusDataService, BusRoute, BusStop } from './bus-data.service';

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

const stop: BusStop = { id: 'stop-2', name: '葵聯邨', sequence: 2 };

const fareRecord = {
  company: 'KMB',
  code: '38',
  from: '葵盛(東)',
  to: '平田',
  fullFare: 10,
  updatedAt: '2026-05-11',
  variants: [
    {
      sequence: 1,
      lastStopSequence: 39,
      updatedAt: '2026-05-11',
      fares: { '1': 10, '2': 7.7 },
      stopNames: { '1': '葵盛東巴士總站', '2': '葵聯邨' },
    },
    {
      sequence: 2,
      lastStopSequence: 41,
      updatedAt: '2026-05-11',
      fares: { '1': 9.4 },
      stopNames: { '1': '平田' },
    },
  ],
};

function installFareSnapshot(extraRoutes: object[] = []): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      routes: [fareRecord, ...extraRoutes],
    }),
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('BusDataService fares', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('looks up the selected boarding-stop fare and calculates the half-fare estimate', async () => {
    const fetchMock = installFareSnapshot();
    const service = new BusDataService();

    await expect(service.getFare(route, stop)).resolves.toEqual({
      adult: 7.7,
      half: 3.9,
      updatedAt: '2026-05-11',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('uses the reverse route sequence for the opposite direction', async () => {
    installFareSnapshot();
    const service = new BusDataService();

    await expect(
      service.getFare(
        { ...route, from: '平田', to: '葵盛（東）', bound: 'I' },
        {
          ...stop,
          sequence: 1,
        },
      ),
    ).resolves.toEqual({
      adult: 9.4,
      half: 4.7,
      updatedAt: '2026-05-11',
    });
  });

  it('returns no fare when no exact route match exists', async () => {
    installFareSnapshot();
    const service = new BusDataService();

    await expect(service.getFare({ ...route, to: '藍田' }, stop)).resolves.toBeNull();
  });

  it('uses the matching stop name to select between same-number route variants', async () => {
    installFareSnapshot([
      {
        ...fareRecord,
        from: '葵盛東',
        variants: [
          {
            sequence: 1,
            lastStopSequence: 39,
            updatedAt: '2026-05-11',
            fares: { '2': 5.6 },
            stopNames: { '2': '林護紀念中學' },
          },
        ],
      },
    ]);
    const service = new BusDataService();

    await expect(service.getFare(route, { ...stop, name: '林護紀念中學' })).resolves.toEqual({
      adult: 5.6,
      half: 2.8,
      updatedAt: '2026-05-11',
    });
  });

  it('retries loading the fare snapshot after a failed request', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ routes: [fareRecord] }),
      });
    vi.stubGlobal('fetch', fetchMock);
    const service = new BusDataService();

    await expect(service.getFare(route, stop)).rejects.toThrow('票價資料 API 回應 503');
    await expect(service.getFare(route, stop)).resolves.toEqual({
      adult: 7.7,
      half: 3.9,
      updatedAt: '2026-05-11',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
