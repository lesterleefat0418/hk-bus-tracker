import { Injectable } from '@angular/core';

export interface CurrentWeather {
  location: string;
  temperature: number;
  description: string;
}

interface WeatherObservation {
  place: string;
  value: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseObservation(value: unknown): WeatherObservation | null {
  if (!isRecord(value)) return null;
  const place = value['place'];
  const temperature = value['value'];
  if (
    typeof place !== 'string' ||
    typeof temperature !== 'number' ||
    !Number.isFinite(temperature)
  ) {
    return null;
  }
  return { place, value: temperature };
}

@Injectable({ providedIn: 'root' })
export class WeatherService {
  async getCurrentWeather(): Promise<CurrentWeather> {
    const response = await fetch(
      'https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=rhrread&lang=tc',
    );
    if (!response.ok) {
      throw new Error(`香港天文台天氣 API 回應 ${response.status}。`);
    }

    const data: unknown = await response.json();
    if (!isRecord(data) || !Array.isArray(data['icon'])) {
      throw new TypeError('香港天文台天氣資料格式不正確。');
    }

    const temperatureData = isRecord(data['temperature']) ? data['temperature']['data'] : null;
    const observations = Array.isArray(temperatureData)
      ? temperatureData.map(parseObservation).filter((item) => item !== null)
      : [];
    const observation = observations.find((item) => item.place === '香港天文台') ?? observations[0];
    const icon = data['icon'][0];

    if (!observation || typeof icon !== 'number' || !Number.isFinite(icon)) {
      throw new TypeError('香港天文台未提供有效的天氣或氣溫資料。');
    }

    return {
      location: observation.place,
      temperature: observation.value,
      description: this.getDescription(icon),
    };
  }

  private getDescription(icon: number): string {
    const descriptions: Record<number, string> = {
      50: '天晴',
      51: '短暫陽光',
      52: '間有陽光',
      53: '短暫陽光有驟雨',
      54: '間有陽光有驟雨',
      60: '多雲',
      61: '密雲',
      62: '微雨',
      63: '有雨',
      64: '大雨',
      65: '雷暴',
    };
    return descriptions[icon] ?? '香港天氣';
  }
}
