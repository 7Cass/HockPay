import { Routes } from '@angular/router';
import { PublicLayout } from './visitor/layouts/public-layout/public-layout';
import { AuthLayout } from './visitor/layouts/auth-layout/auth-layout';
import { authGuard } from './core/guards/auth.guard';
import { guestGuard } from './core/guards/guest.guard';

/**
 * Todo caminho tem título: sem um, a aba fica com o da tela de onde se veio.
 */
export const routes: Routes = [
  // ─── Visitante ─────────────────────────────────────────────────────────
  // Quem chega sem sessão: a landing, o login e o cadastro do lojista. A pasta
  // `visitor/` é a terceira de quem entra, ao lado de `admin/` e `merchant/`
  // (ADR 0009); as rotas ficam aqui porque os guards são da sessão do lojista.
  {
    path: '',
    component: PublicLayout,
    children: [
      {
        path: '',
        title: 'HockPay — o gateway que obedece',
        loadComponent: () => import('./visitor/pages/home/home').then((m) => m.Home),
      },
    ],
  },
  {
    path: '',
    component: AuthLayout,
    canActivate: [guestGuard],
    children: [
      {
        path: 'login',
        title: 'Entrar — HockPay',
        loadComponent: () => import('./visitor/pages/login/login').then((m) => m.Login),
      },
      {
        path: 'register',
        title: 'Criar sandbox — HockPay',
        loadComponent: () => import('./visitor/pages/register/register').then((m) => m.Register),
      },
    ],
  },
  // ─── Admin ──────────────────────────────────────────────────────────
  // Fora do dashboard de propósito: outra sessão, outro guard, outra casca.
  // Os cookies já têm paths próprios no backend, então as duas convivem no
  // mesmo browser sem que uma saiba da outra.
  //
  // Um `loadChildren` e não rotas soltas: assim nada do admin entra no bundle
  // de quem só abre o painel do lojista, e a fronteira da pasta `admin/`
  // também é a fronteira do que se baixa.
  {
    path: 'operator',
    title: 'Mesa do operador — HockPay',
    loadChildren: () => import('./admin/admin.routes').then((m) => m.ADMIN_ROUTES),
  },
  // ─── Console do lojista ─────────────────────────────────────────────
  // Uma casca só em `/dashboard`: a migração tela a tela do dashboard antigo
  // terminou, e com ela a convivência de duas cascas no mesmo prefixo.
  {
    path: 'dashboard',
    title: 'Painel — HockPay',
    canActivate: [authGuard],
    loadChildren: () => import('./merchant/merchant.routes').then((m) => m.CONSOLE_ROUTES),
  },
  // ─── Endereço que não existe ────────────────────────────────────────
  // Sem esta, a pessoa fica diante de uma tela vazia. É a última: ela aceita tudo.
  {
    path: '**',
    component: PublicLayout,
    children: [
      {
        path: '',
        title: 'Página não encontrada — HockPay',
        loadComponent: () => import('./visitor/pages/not-found/not-found').then((m) => m.NotFound),
      },
    ],
  },
];
