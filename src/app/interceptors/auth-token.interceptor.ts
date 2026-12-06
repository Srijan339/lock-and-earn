import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, from, switchMap, throwError } from 'rxjs';
import { AuthService } from '../services/auth.service';

export function getConfiguredApiBaseUrl(): string {
  return typeof window !== 'undefined'
    ? window.__LOCK_AND_EARN_CONFIG__?.apiBaseUrl || 'http://localhost:4001/api'
    : 'http://localhost:4001/api';
}

export function isProtectedApiRequest(
  requestUrl: string,
  apiBaseUrl: string = getConfiguredApiBaseUrl(),
  browserOrigin?: string
): boolean {
  try {
    const fallbackOrigin =
      browserOrigin || (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:4200');
    const parsedApi = new URL(apiBaseUrl, fallbackOrigin);
    const parsedReq = new URL(requestUrl, fallbackOrigin);

    if (parsedReq.origin !== parsedApi.origin) {
      return false;
    }

    const normalizedApiPath = parsedApi.pathname.replace(/\/+$/, '');
    const reqPath = parsedReq.pathname;

    const withinApiBoundary =
      normalizedApiPath === ''
        ? true
        : reqPath === normalizedApiPath || reqPath.startsWith(`${normalizedApiPath}/`);

    if (!withinApiBoundary) {
      return false;
    }

    const healthPath = `${normalizedApiPath}/health`;
    if (reqPath === healthPath || reqPath === `${healthPath}/`) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

export const authTokenInterceptor: HttpInterceptorFn = (req, next) => {
  if (!isProtectedApiRequest(req.url)) {
    return next(req);
  }

  const authService = inject(AuthService);

  return from(authService.getIdToken(false)).pipe(
    switchMap((token) => {
      if (!token) {
        return throwError(() => new Error('Authentication token is required for protected API requests.'));
      }

      const authReq = req.clone({
        setHeaders: {
          Authorization: `Bearer ${token}`
        }
      });

      return next(authReq).pipe(
        catchError((error: unknown) => {
          if (error instanceof HttpErrorResponse && error.status === 401) {
            return from(authService.getIdToken(true)).pipe(
              switchMap((freshToken) => {
                if (!freshToken) {
                  return throwError(() => error);
                }
                const retryReq = req.clone({
                  setHeaders: {
                    Authorization: `Bearer ${freshToken}`
                  }
                });
                return next(retryReq);
              })
            );
          }

          return throwError(() => error);
        })
      );
    })
  );
};
