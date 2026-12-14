import { errorResponse, jsonResponse, WorkerApiEnv } from './_shared/http';
import { onRequestPost as onSendReportPost } from './send-report';

type RouteHandler = (context: { request: Request; env: WorkerApiEnv }) => Promise<Response>;

interface RouteDefinition {
  path: string;
  methods: Partial<Record<string, RouteHandler>>;
}

const API_ROUTES: readonly RouteDefinition[] = [
  {
    path: '/api/v1/health',
    methods: {
      GET: async () =>
        jsonResponse({
          ok: true,
          service: 'mocksignal-api',
          version: 'v1',
        }),
    },
  },
  {
    path: '/api/send-report',
    methods: {
      POST: onSendReportPost,
    },
  },
];

/**
 * Dispatches `/api/*` requests to registered Web-Standard handlers.
 * Returns `null` for non-API paths so callers can fall back to static SPA assets.
 */
export async function handleApiRequest(
  request: Request,
  env: WorkerApiEnv
): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/')) {
    return null;
  }

  const matchedRoute = API_ROUTES.find((route) => route.path === url.pathname);
  if (!matchedRoute) {
    return errorResponse('API endpoint not found', 404);
  }

  const method = request.method.toUpperCase();
  const handler = matchedRoute.methods[method];
  if (!handler) {
    return errorResponse('Method not allowed', 405, {
      Allow: Object.keys(matchedRoute.methods).join(', '),
    });
  }

  return handler({ request, env });
}
