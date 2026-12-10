import { Routes } from '@angular/router';
import { authGuard, signedInGuard } from './core/auth/auth.guard';

const SOON: Array<[path: string, screen: string]> = [
  ['pedir', 'Pedir dinero'],
  ['link', 'Link de pago'],
  ['avisos', 'Avisos'],
  ['catalogo', 'Catálogo en línea'],
  ['facturacion', 'Facturación'],
];

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Cobra | Entrar',
    loadComponent: () => import('./pages/public/start/start').then((m) => m.Start),
  },
  {
    path: 'login',
    pathMatch: 'full',
    redirectTo: '',
  },
  {
    path: 'perfil',
    title: 'Cobra | Tu perfil',
    canActivate: [signedInGuard],
    loadComponent: () => import('./pages/private/perfil/perfil').then((m) => m.Perfil),
  },
  {
    path: 'cuenta',
    title: 'Cobra | Conecta tu cuenta Pey',
    canActivate: [signedInGuard],
    loadComponent: () => import('./pages/private/cuenta/cuenta').then((m) => m.Cuenta),
  },
  {
    path: 'pantalla-cliente',
    title: 'Cobra | Pantalla del cliente',
    canActivate: [signedInGuard],
    loadComponent: () =>
      import('./pages/private/pantalla-cliente/pantalla-cliente').then((m) => m.PantallaCliente),
  },
  {
    path: 'cliente/:id',
    title: 'Cobra | Tu pago',
    loadComponent: () => import('./pages/public/cliente/cliente').then((m) => m.Cliente),
  },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./layout/app-shell/app-shell').then((m) => m.AppShell),
    children: [
      {
        path: 'dashboard',
        title: 'Cobra | Inicio',
        loadComponent: () => import('./pages/private/dashboard/dashboard').then((m) => m.Dashboard),
      },
      {
        path: 'cobrar',
        title: 'Cobra | Cobrar',
        loadComponent: () => import('./pages/private/cobrar/cobrar').then((m) => m.Cobrar),
      },
      {
        path: 'perfiles',
        title: 'Cobra | Tus perfiles',
        loadComponent: () => import('./pages/private/perfiles/perfiles').then((m) => m.Perfiles),
      },
      {
        path: 'negocios/:id/clientes',
        title: 'Cobra | Clientes del negocio',
        loadComponent: () => import('./pages/private/clientes/clientes').then((m) => m.Clientes),
      },
      {
        path: 'contactos',
        title: 'Cobra | Clientes',
        loadComponent: () => import('./pages/private/clientes/clientes').then((m) => m.Clientes),
      },
      {
        path: 'asistente',
        title: 'Cobra | Pregúntale a Cobra',
        loadComponent: () => import('./pages/private/asistente/asistente').then((m) => m.Asistente),
      },
      {
        path: 'negocios/:id/promociones',
        title: 'Cobra | Promociones del negocio',
        loadComponent: () =>
          import('./pages/private/promociones/promociones').then((m) => m.Promociones),
      },
      {
        path: 'promociones',
        title: 'Cobra | Promociones',
        loadComponent: () =>
          import('./pages/private/promociones/promociones').then((m) => m.Promociones),
      },
      {
        path: 'lealtad',
        title: 'Cobra | Tarjeta de lealtad',
        loadComponent: () => import('./pages/private/lealtad/lealtad').then((m) => m.Lealtad),
      },
      {
        path: 'negocios/nuevo',
        title: 'Cobra | Nuevo negocio',
        loadComponent: () => import('./pages/private/negocio/negocio').then((m) => m.Negocio),
      },
      {
        path: 'verificar',
        title: 'Cobra | ¿Sí me pagó?',
        loadComponent: () => import('./pages/private/verificar/verificar').then((m) => m.Verificar),
      },
      {
        path: 'negocios/:id/inicio',
        title: 'Cobra | Inicio del negocio',
        loadComponent: () =>
          import('./pages/private/negocio-inicio/negocio-inicio').then((m) => m.NegocioInicio),
      },
      {
        path: 'negocios/:id/equipo',
        title: 'Cobra | Equipo del negocio',
        loadComponent: () => import('./pages/private/equipo/equipo').then((m) => m.Equipo),
      },
      {
        path: 'invitacion/:id',
        title: 'Cobra | Te invitaron',
        loadComponent: () =>
          import('./pages/private/invitacion/invitacion').then((m) => m.Invitacion),
      },
      {
        path: 'negocios/:id',
        title: 'Cobra | Editar negocio',
        loadComponent: () => import('./pages/private/negocio/negocio').then((m) => m.Negocio),
      },
      {
        path: 'movimientos',
        title: 'Cobra | Movimientos',
        loadComponent: () =>
          import('./pages/private/movimientos/movimientos').then((m) => m.Movimientos),
        children: [
          { path: '', children: [] },
          { path: ':id', title: 'Cobra | Detalle del cobro', children: [] },
        ],
      },
      {
        path: 'qr',
        title: 'Cobra | Mi QR',
        loadComponent: () => import('./pages/private/mi-qr/mi-qr').then((m) => m.MiQr),
      },
      {
        path: 'ensenale',
        title: 'Cobra | Enséñale a pagar',
        loadComponent: () => import('./pages/private/ensenale/ensenale').then((m) => m.Ensenale),
      },
      ...SOON.map(([path, screen]) => ({
        path,
        title: `Cobra | ${screen}`,
        data: { screen },
        loadComponent: () =>
          import('./pages/private/proximamente/proximamente').then((m) => m.Proximamente),
      })),
    ],
  },
  {
    path: '**',
    redirectTo: '',
  },
];
