import { ApplicationConfig, importProvidersFrom, provideZoneChangeDetection } from '@angular/core';
import { provideRouter, withComponentInputBinding, withViewTransitions } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  LucideAngularModule, LayoutDashboard, Truck, Warehouse, Receipt, ShieldCheck, Siren, SlidersHorizontal,
  LogOut, Sun, Moon, TriangleAlert, ShieldAlert, Check, X, Plus, Trash2, Search, ChevronRight, Info,
  CircleCheck, Lock, User, Eye, EyeOff, Clock, Users, Gauge, Menu, Ban,
  Banknote, FileCheck, Copy, Landmark, Handshake, Undo2, TrendingDown, Package, CircleX, CircleDashed, Phone, CircleMinus, Scale,
} from 'lucide-angular';
import { routes } from './app.routes';
import { authInterceptor } from './core/auth.interceptor';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(
      routes,
      withComponentInputBinding(),
      withViewTransitions({
        skipInitialTransition: true,
        // A transition started while the tab is in the background is aborted by the
        // browser ("Document hidden"); skip it and swallow the rejection.
        onViewTransitionCreated: ({ transition }) => {
          if (document.hidden) transition.skipTransition();
          transition.ready.catch(() => {});
          transition.finished.catch(() => {});
          transition.updateCallbackDone.catch(() => {});
        },
      })
    ),
    provideHttpClient(withInterceptors([authInterceptor])),
    importProvidersFrom(
      LucideAngularModule.pick({
        LayoutDashboard, Truck, Warehouse, Receipt, ShieldCheck, Siren, SlidersHorizontal, LogOut, Sun, Moon,
        TriangleAlert, ShieldAlert, Check, X, Plus, Trash2, Search, ChevronRight, Info, CircleCheck, Lock,
        User, Eye, EyeOff, Clock, Users, Gauge, Menu, Ban,
        Banknote, FileCheck, Copy, Landmark, Handshake, Undo2, TrendingDown, Package, CircleX, CircleDashed, Phone, CircleMinus, Scale,
      })
    ),
  ],
};
