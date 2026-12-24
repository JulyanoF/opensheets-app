import { QueryClient } from "@tanstack/react-query";
import { createRouter as createTanStackRouter } from "@tanstack/react-router";
import { createIsomorphicFn, getGlobalStartContext } from "@tanstack/react-start";
import { getNavigationViewTransition } from "./lib/navigation-transition";
import { routeTree } from "./routeTree.gen";

const getContentSecurityPolicyNonce = createIsomorphicFn()
  .server(() => getGlobalStartContext()?.nonce)
  .client(
    () =>
      document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')?.content ?? undefined,
  );

export type RouterContext = {
  /** One client per router: per request on the server, one for the session in the browser. */
  queryClient: QueryClient;
};

export function getRouter() {
  const router = createTanStackRouter({
    routeTree,
    context: {
      queryClient: new QueryClient({
        defaultOptions: {
          queries: {
            // Default is 3 retries: one failing endpoint (notifications,
            // releases) fired 4 requests and queued behind the single
            // pooled DB connection per instance, cascading 500s.
            retry: 1,
            // Default staleTime is 0: every mount, focus and reconnect
            // refetched every active query, and each one is several
            // serialized database round-trips in production. Mutations
            // invalidate what they change, so 30s of freshness only delays
            // changes made by the other login on the shared account.
            staleTime: 30_000,
          },
        },
      }),
    } satisfies RouterContext,

    scrollRestoration: true,
    defaultViewTransition: getNavigationViewTransition(),
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
    ssr: {
      nonce: getContentSecurityPolicyNonce(),
    },
  });

  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
