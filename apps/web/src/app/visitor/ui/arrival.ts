import { Navigation, Router } from '@angular/router';

/** The screen may be drawn during the navigation, or right after it, by an inner outlet. */
function landing(router: Router): Navigation | null {
  return router.currentNavigation() ?? router.lastSuccessfulNavigation();
}

/**
 * How the reader got to the screen that is being created: by its address, by a
 * link from another screen of the site, or by the browser's back and forward.
 * Ask while the screen is being created.
 */
export function arrival(router: Router): 'address' | 'link' | 'history' {
  const navigation = landing(router);
  if (!navigation?.previousNavigation) return 'address';
  return navigation.trigger === 'popstate' ? 'history' : 'link';
}

/** What the screen before this one handed over with the link. Ask at the same moment. */
export function handedOver(router: Router): Readonly<Record<string, unknown>> {
  return landing(router)?.extras.state ?? {};
}
