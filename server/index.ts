import { WorkerApiEnv } from '../functions/api/_shared/http';
import { handleApiRequest } from '../functions/api/router';

interface WorkerEnv extends WorkerApiEnv {
  ASSETS: {
    fetch: (request: Request) => Promise<Response>;
  };
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const apiResponse = await handleApiRequest(request, env);
    if (apiResponse) {
      return apiResponse;
    }

    // Serve static assets with single-page-application fallback (to dist/index.html)
    return env.ASSETS.fetch(request);
  },
};

