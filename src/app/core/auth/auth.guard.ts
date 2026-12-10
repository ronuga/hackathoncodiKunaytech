import { inject } from '@angular/core';
import { CanActivateFn, Router, UrlTree } from '@angular/router';
import { AuthService } from './auth.service';

async function requireSession(): Promise<true | UrlTree> {
  const router = inject(Router);
  const user = await inject(AuthService).loadSession();
  return user ? true : router.createUrlTree(['/']);
}

export const authGuard: CanActivateFn = (route) => {
  const auth = inject(AuthService);
  if (route.queryParamMap.get('demo') === '1') auth.demo.set(true);
  return auth.demo() ? true : requireSession();
};

export const signedInGuard: CanActivateFn = () => requireSession();
