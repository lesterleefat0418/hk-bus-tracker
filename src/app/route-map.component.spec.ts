import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BusRoute, BusStop } from './bus-data.service';
import { RouteGeometryService, RouteShape } from './route-geometry.service';
import { RouteMapComponent } from './route-map.component';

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

const routeShape: RouteShape = [
  [
    [22.3, 114.1],
    [22.31, 114.11],
  ],
];

describe('RouteMapComponent', () => {
  let fixture: ComponentFixture<RouteMapComponent> | undefined;
  let originalGeolocation: PropertyDescriptor | undefined;

  afterEach(() => {
    fixture?.destroy();
    fixture = undefined;
    if (originalGeolocation) {
      Object.defineProperty(navigator, 'geolocation', originalGeolocation);
    } else {
      Reflect.deleteProperty(navigator, 'geolocation');
    }
    originalGeolocation = undefined;
  });

  it('requests the current location by default and offers tracking after it is found', async () => {
    originalGeolocation = Object.getOwnPropertyDescriptor(navigator, 'geolocation');
    const getCurrentPosition = vi.fn<Geolocation['getCurrentPosition']>();
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition,
        watchPosition: vi.fn<Geolocation['watchPosition']>(),
        clearWatch: vi.fn<Geolocation['clearWatch']>(),
      },
    });

    await TestBed.configureTestingModule({
      imports: [RouteMapComponent],
      providers: [
        {
          provide: RouteGeometryService,
          useValue: { getRoadPath: vi.fn().mockResolvedValue(routeShape) },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(RouteMapComponent);
    fixture.componentRef.setInput('route', route);
    fixture.componentRef.setInput('stops', stops);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(getCurrentPosition).toHaveBeenCalledOnce();
    const position: GeolocationPosition = {
      coords: {
        latitude: 22.3,
        longitude: 114.1,
        accuracy: 10,
        altitude: null,
        altitudeAccuracy: null,
        heading: null,
        speed: null,
        toJSON: () => ({}),
      },
      timestamp: Date.now(),
      toJSON: () => ({}),
    };
    getCurrentPosition.mock.calls[0][0](position);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.location-button')?.textContent).toContain(
      '開始追蹤位置',
    );
  });
});
