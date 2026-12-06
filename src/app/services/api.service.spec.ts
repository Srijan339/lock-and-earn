import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ApiService } from './api.service';
import { formatLocalDateKey } from '../components/analytics-panel.component';

describe('ApiService configuration & timezone', () => {
  afterEach(() => {
    delete window.__LOCK_AND_EARN_CONFIG__;
  });

  it('uses configured production apiBaseUrl dynamically in apiBaseUrl and offline error message', async () => {
    window.__LOCK_AND_EARN_CONFIG__ = {
      apiBaseUrl: 'https://lock-and-earn-api.onrender.com/api'
    };

    TestBed.configureTestingModule({
      providers: [ApiService, provideHttpClient(), provideHttpClientTesting()]
    });

    const api = TestBed.inject(ApiService);
    const httpMock = TestBed.inject(HttpTestingController);

    expect(api.apiBaseUrl).toBe('https://lock-and-earn-api.onrender.com/api');

    const healthPromise = api.checkHealth();
    const req = httpMock.expectOne('https://lock-and-earn-api.onrender.com/api/health');
    req.error(new ProgressEvent('error'));
    await healthPromise;

    expect(api.lastError()).toContain('https://lock-and-earn-api.onrender.com/api');
    expect(api.lastError()).not.toContain('localhost:4001');
    httpMock.verify();
  });

  it('passes client timezone on dashboard and analytics requests and formats local date keys', async () => {
    window.__LOCK_AND_EARN_CONFIG__ = {
      apiBaseUrl: 'http://localhost:4001/api'
    };

    TestBed.configureTestingModule({
      providers: [ApiService, provideHttpClient(), provideHttpClientTesting()]
    });

    const api = TestBed.inject(ApiService);
    const httpMock = TestBed.inject(HttpTestingController);

    const dashPromise = api.getDashboard('u1');
    const dashReq = httpMock.expectOne((r) => r.url.startsWith('http://localhost:4001/api/users/u1/dashboard?tz='));
    dashReq.flush({ user: { id: 'u1' }, analytics: {}, missions: [], recentUnlocks: [], recentSessions: [], disciplineHistory: [] });
    await dashPromise;

    expect(formatLocalDateKey(new Date(2026, 0, 5))).toBe('2026-01-05');
    httpMock.verify();
  });
});
