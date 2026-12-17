import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { BusArrival, BusDataService, BusRoute, BusStop } from './bus-data.service';
import { GoogleDriveService } from './google-drive.service';
import { WeatherService } from './weather.service';
import { RouteGeometryService } from './route-geometry.service';
import { App } from './app';

const routes: BusRoute[] = [
  {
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
  },
  {
    id: 'KMB:38:I:1',
    operator: 'KMB',
    operatorName: '九巴／龍運',
    code: '38',
    name: '葵盛（東）',
    from: '平田',
    to: '葵盛（東）',
    bound: 'I',
    serviceType: '1',
    color: '#3e81e6',
  },
  {
    id: 'KMB:2:O:1',
    operator: 'KMB',
    operatorName: '九巴／龍運',
    code: '2',
    name: '尖沙咀碼頭',
    from: '中環',
    to: '尖沙咀碼頭',
    bound: 'O',
    serviceType: '1',
    color: '#3e81e6',
  },
];
let requestedStop = '';

const busData = {
  loadRoutes: async () => ({ routes, warnings: [] }),
  getStops: async (): Promise<BusStop[]> => [
    { id: 'stop-1', name: '葵盛東巴士總站', sequence: 1 },
    { id: 'stop-2', name: '葵盛邨', sequence: 2 },
  ],
  getArrivals: async (_route: BusRoute, stop: BusStop): Promise<BusArrival[]> => {
    requestedStop = stop.id;
    return [{ minutes: 3, time: '10:00', destination: '平田', remark: '' }];
  },
  getFare: async (_route: BusRoute, stop: BusStop) => ({
    adult: stop.id === 'stop-1' ? 10 : 7.7,
    half: stop.id === 'stop-1' ? 5 : 3.9,
    updatedAt: '2026-07-23',
  }),
};

describe('App', () => {
  beforeEach(async () => {
    localStorage.removeItem('busbuddy-subscriptions');
    localStorage.removeItem('busbuddy-subscription-sync');
    localStorage.removeItem('busbuddy-drive-linked');
    localStorage.removeItem('busbuddy-last-stops');
    localStorage.removeItem('busbuddy-stop-sync');
    requestedStop = '';
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        { provide: BusDataService, useValue: busData },
        {
          provide: GoogleDriveService,
          useValue: {
            initialize: async () => false,
            connectAndSync: async (backup: unknown) => backup,
            syncWithCurrentToken: async (backup: unknown) => backup,
            disconnect: () => undefined,
          },
        },
        {
          provide: WeatherService,
          useValue: {
            getCurrentWeather: async () => ({
              location: '中環',
              temperature: 27,
              description: '大致天晴',
            }),
          },
        },
        {
          provide: RouteGeometryService,
          useValue: {
            getRoadPath: async () => [
              [
                [22.3, 114.1],
                [22.31, 114.11],
              ],
            ],
          },
        },
      ],
    }).compileComponents();
  });

  it('should load and render live route entries', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('h1')?.textContent).toContain('下一班車');
    expect(fixture.nativeElement.querySelectorAll('.route-card').length).toBe(3);
    expect(fixture.nativeElement.textContent).toContain('葵盛（東）');
  });

  it('should show current Hong Kong time and weather data', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.today')?.textContent).toMatch(/\d{1,2}:\d{2}/);
    expect(fixture.nativeElement.querySelector('.weather')?.textContent).toContain('27°');
    expect(fixture.nativeElement.querySelector('.weather')?.textContent).toContain('大致天晴');
  });

  it('should automatically refresh selected stop arrivals every minute', async () => {
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    let fixture: ReturnType<typeof TestBed.createComponent<App>> | undefined;
    try {
      const getArrivals = vi.spyOn(busData, 'getArrivals');
      fixture = TestBed.createComponent(App);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      (fixture.nativeElement.querySelector('.route-card') as HTMLElement).click();
      await fixture.whenStable();
      fixture.detectChanges();
      getArrivals.mockClear();

      const callbacks = setIntervalSpy.mock.calls
        .filter(([, delay]) => delay === 60_000)
        .map(([callback]) => callback);
      callbacks.forEach((callback) => {
        if (typeof callback === 'function') callback();
      });
      await fixture.whenStable();
      fixture.detectChanges();

      expect(getArrivals).toHaveBeenCalledTimes(1);
    } finally {
      fixture?.destroy();
      setIntervalSpy.mockRestore();
    }
  });

  it('should filter routes as the user types', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const input = fixture.nativeElement.querySelector('input[type="search"]') as HTMLInputElement;

    input.value = '38';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.route-card').length).toBe(2);
  });

  it('should search by route number and alternative destination names', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const input = fixture.nativeElement.querySelector('input[type="search"]') as HTMLInputElement;

    input.value = '38->平田/藍田';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.route-card').length).toBe(1);
    expect(fixture.nativeElement.querySelector('.route-card')?.textContent).toContain('葵盛（東）');
  });

  it('should scroll to the top when switching pages', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const savedButton = Array.from(
      fixture.nativeElement.querySelectorAll('.nav-item') as NodeListOf<HTMLButtonElement>,
    ).find((button) => button.textContent?.includes('我的巴士'));
    savedButton?.click();

    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    scrollTo.mockRestore();
  });

  it('should remember a previous Drive connection and request reconnection after reload', async () => {
    localStorage.setItem('busbuddy-drive-linked', 'true');
    vi.spyOn(TestBed.inject(GoogleDriveService), 'initialize').mockResolvedValue(true);

    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.drive-status')?.textContent).toContain(
      '此裝置曾連接 Drive',
    );
    expect(fixture.nativeElement.querySelector('.drive-connect-button')?.textContent).toContain(
      '重新連接 Drive',
    );
    expect(fixture.nativeElement.querySelector('.drive-switch-button')).toBeNull();
  });

  it('should remember the Drive link after a successful sync', async () => {
    vi.spyOn(TestBed.inject(GoogleDriveService), 'initialize').mockResolvedValue(true);

    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    (fixture.nativeElement.querySelector('.drive-connect-button') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(localStorage.getItem('busbuddy-drive-linked')).toBe('true');
    expect(fixture.nativeElement.querySelector('.drive-connect-button')?.textContent).toContain(
      '同步 Drive',
    );
  });

  it('should show adult and half fares for the selected stop in saved routes', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const routeCard = Array.from(
      fixture.nativeElement.querySelectorAll('.route-card') as NodeListOf<HTMLElement>,
    ).find((card) => card.textContent?.includes('尖沙咀碼頭'));
    routeCard?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    (
      fixture.nativeElement.querySelector('[aria-label="訂閱 九巴／龍運 2"]') as HTMLButtonElement
    ).click();
    fixture.detectChanges();
    Array.from(fixture.nativeElement.querySelectorAll('.nav-item') as NodeListOf<HTMLButtonElement>)
      .find((button) => button.textContent?.includes('我的巴士'))
      ?.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.route-map-panel')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.fare-prices')?.textContent).toContain('10.00');
    expect(fixture.nativeElement.querySelector('.fare-prices')?.textContent).toContain('5.00');

    const stopSelect = fixture.nativeElement.querySelector(
      '#saved-boarding-stop',
    ) as HTMLSelectElement;
    stopSelect.value = 'stop-2';
    stopSelect.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.fare-prices')?.textContent).toContain('7.70');
    expect(fixture.nativeElement.querySelector('.fare-prices')?.textContent).toContain('3.90');
  });

  it('should add a route and request arrivals for the selected stop', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const routeCard = Array.from(
      fixture.nativeElement.querySelectorAll('.route-card') as NodeListOf<HTMLElement>,
    ).find((card) => card.textContent?.includes('尖沙咀碼頭'));
    routeCard?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    const subscribeButton = fixture.nativeElement.querySelector(
      '[aria-label="訂閱 九巴／龍運 2"]',
    ) as HTMLButtonElement;

    subscribeButton.click();
    fixture.detectChanges();
    expect(localStorage.getItem('busbuddy-subscriptions')).toContain('"KMB:2:O:1"');
    expect(
      fixture.nativeElement.querySelector('[aria-label="取消訂閱 九巴／龍運 2"]'),
    ).toBeTruthy();

    const stationSelect = fixture.nativeElement.querySelector(
      '#boarding-stop',
    ) as HTMLSelectElement;
    stationSelect.value = 'stop-2';
    stationSelect.dispatchEvent(new Event('change'));
    await fixture.whenStable();

    expect(requestedStop).toBe('stop-2');
    expect(localStorage.getItem('busbuddy-last-stops')).toContain('"KMB:2:O:1":"stop-2"');
  });

  it('should restore a route stop preference from browser storage', async () => {
    localStorage.setItem('busbuddy-last-stops', '{"KMB:38:O:1":"stop-2"}');
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    (fixture.nativeElement.querySelector('.route-card') as HTMLElement).click();
    await fixture.whenStable();
    fixture.detectChanges();

    const stationSelect = fixture.nativeElement.querySelector(
      '#boarding-stop',
    ) as HTMLSelectElement;
    expect(stationSelect.options.length).toBe(2);
    expect(stationSelect.value).toBe('stop-2');
    expect(requestedStop).toBe('stop-2');
  });
});
