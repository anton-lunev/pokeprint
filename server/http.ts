import type { IncomingMessage, ServerResponse } from 'node:http';

export function sendJson(res: ServerResponse, status: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

type ApiHandler = (req: IncomingMessage, res: ServerResponse) => Promise<boolean>;

interface Middlewares {
  use: (fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void;
}

/** Mounts an API handler on a Vite (dev or preview) server for URLs under `prefix`. */
export function attachApi(middlewares: Middlewares, prefix: string, handle: ApiHandler, fallbackError: string): void {
  middlewares.use((req, res, next) => {
    if (!req.url?.startsWith(prefix)) {
      next();
      return;
    }
    void handle(req, res)
      .then((handled) => {
        if (!handled) next();
      })
      .catch((err) => {
        if (!res.headersSent) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : fallbackError });
        } else {
          res.end();
        }
      });
  });
}
