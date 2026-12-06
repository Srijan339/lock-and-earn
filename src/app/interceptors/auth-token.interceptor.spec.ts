import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { authTokenInterceptor, isProtectedApiRequest } from './auth-token.interceptor';
import { AuthService } from '../services/auth.service';

describe('authTokenInterceptor & isProtectedApiRequest', () => {
  it('matches exact origin and API path-segment boundary only', () => {
    const apiBase = 'http://localhost:4001/api';

    expect(isProtectedApiRequest('http://localhost:4001/api/users/u1/dashboard', apiBase)).toBe(true);
    expect(isProtectedApiRequest('http://localhost:4001/api/missions?date=2026-01-15', apiBase)).toBe(true);
    expect(isProtectedApiRequest('http://localhost:4001/api/health', apiBase)).toBe(false);
    expect(isProtectedApiRequest('http://localhost:4001/api/health?probe=1', apiBase)).toBe(false);

    // Malicious URLs sharing prefix or host
    expect(isProtectedApiRequest('http://localhost:4001/api-evil/steal', apiBase)).toBe(false);
    expect(isProtectedApiRequest('http://localhost:4001.attacker.example/api/users', apiBase)).toBe(false);
    expect(isProtectedApiRequest('https://evil.example/http://localhost:4001/api/users', apiBase)).toBe(false);
    expect(isProtectedApiRequest('https://other-origin.example/api/users', apiBase)).toBe(false);
  });

  it('handles relative API URLs against browser origin', () => {
    const apiBase = '/api';
    const origin = 'https://lock-and-earn.netlify.app';

    expect(isProtectedApiRequest('/api/missions', apiBase, origin)).toBe(true);
    expect(isProtectedApiRequest('/api/missions?filter=today', apiBase, origin)).toBe(true);
    expect(isProtectedApiRequest('/api/health', apiBase, origin)).toBe(false);
    expect(isProtectedApiRequest('/api-other/missions', apiBase, origin)).toBe(false);
  });

  it('attaches Bearer token to protected API requests, skips external URLs, and retries once on 401', async () => {
    let callCount = 0;
    const mockAuthService = {
      getIdToken: async (forceRefresh = false) => {
        callCount += 1;
        return forceRefresh ? 'fresh-token' : 'initial-token';
      }
    };

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authTokenInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: mockAuthService }
      ]
    });

    const http = TestBed.inject(HttpClient);
    const httpMock = TestBed.inject(HttpTestingController);

    // 1. External prefix-sharing URL must NOT receive token
    let extDone = false;
    http.get('http://localhost:4001/api-evil/leak').subscribe(() => {
      extDone = true;
    });
    const extReq = httpMock.expectOne('http://localhost:4001/api-evil/leak');
    expect(extReq.request.headers.has('Authorization')).toBe(false);
    extReq.flush({ ok: true });
    expect(extDone).toBe(true);

    // 2. Protected request gets initial token, then retries once with fresh token on 401
    let responseBody: unknown = null;
    http.get('http://localhost:4001/api/users/u1/dashboard?tab=1').subscribe((res) => {
      responseBody = res;
    });

    await Promise.resolve();
    const firstReq = httpMock.expectOne('http://localhost:4001/api/users/u1/dashboard?tab=1');
    expect(firstReq.request.headers.get('Authorization')).toBe('Bearer initial-token');
    firstReq.flush({ error: 'expired' }, { status: 401, statusText: 'Unauthorized' });

    await Promise.resolve();
    const retryReq = httpMock.expectOne('http://localhost:4001/api/users/u1/dashboard?tab=1');
    expect(retryReq.request.headers.get('Authorization')).toBe('Bearer fresh-token');
    retryReq.flush({ user: { id: 'u1' } });

    expect(responseBody).toEqual({ user: { id: 'u1' } });
    expect(callCount).toBe(2);
    httpMock.verify();
  });
});
