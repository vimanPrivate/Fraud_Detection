import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { AuthService } from './auth.service';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const token = auth.token();
  const authed = token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req;
  return next(authed).pipe(
    catchError((err: HttpErrorResponse) => {
      if (err.status === 401 && !req.url.endsWith('/auth/login')) auth.logout();
      return throwError(() => err);
    })
  );
};

const API_DOWN =
  'Cannot reach the API on port 3000. Start it with "npm start" in the api folder (or "npm start" in the project root to run both), then try again.';

export function errorMessage(err: unknown): string {
  const e = err as HttpErrorResponse;
  if (e?.status === 0) return API_DOWN;
  // The Angular dev server answers 500/502/504 with an empty body when its /api proxy
  // can't connect to the API, so no JSON message means the API isn't running.
  const msg = typeof e?.error === 'object' && e.error ? e.error.message : undefined;
  if (!msg && [500, 502, 503, 504].includes(e?.status)) return API_DOWN;
  return msg || 'Something went wrong. Try again.';
}
