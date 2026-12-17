import { vi } from 'vitest';
import { WeatherService } from './weather.service';

describe('WeatherService', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('should parse current temperature and condition from the Observatory response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          temperature: {
            data: [
              { place: '京士柏', value: 20 },
              { place: '香港天文台', value: 21 },
            ],
          },
          icon: [60],
        }),
      }),
    );

    await expect(new WeatherService().getCurrentWeather()).resolves.toEqual({
      location: '香港天文台',
      temperature: 21,
      description: '多雲',
    });
  });

  it('should report invalid Observatory responses instead of returning placeholder weather', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ temperature: { data: [] }, icon: [] }),
      }),
    );

    await expect(new WeatherService().getCurrentWeather()).rejects.toThrow(
      '香港天文台未提供有效的天氣或氣溫資料。',
    );
  });
});
