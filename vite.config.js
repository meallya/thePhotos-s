import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

function localVercelApiPlugin() {
  return {
    name: 'thephotos-local-api',
    apply: 'serve',
    async configureServer(server) {
      const { WebSocketServer } = await import('ws');
      const { createTogetherSignalingGateway } = await server.ssrLoadModule(
        '/src/server/togetherSignaling.js',
      );
      const localSignalServer = new WebSocketServer({
        noServer: true,
        maxPayload: 16 * 1024,
        perMessageDeflate: false,
      });
      createTogetherSignalingGateway(localSignalServer);

      server.httpServer?.on('upgrade', (req, socket, head) => {
        const pathname = (req.url || '').split('?')[0];
        if (pathname !== '/api/together/socket') return;
        localSignalServer.handleUpgrade(req, socket, head, (webSocket) => {
          localSignalServer.emit('connection', webSocket, req);
        });
      });
      server.httpServer?.on('close', () => localSignalServer?.close());

      server.middlewares.use(async (req, res, next) => {
        const urlPath = (req.url || '').split('?')[0];
        if (!urlPath.startsWith('/api/')) return next();

        const resAdapter = {
          statusCode: 200,
          setHeader: (k, v) => res.setHeader(k, v),
          status(code) {
            res.statusCode = code;
            return this;
          },
          json(payload) {
            if (!res.headersSent) {
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
            }
            res.end(JSON.stringify(payload));
          },
        };

        try {
          if (urlPath === '/api/email') {
            const mod = await server.ssrLoadModule('/api/email.js');
            return await mod.default(req, resAdapter);
          }
          if (urlPath === '/api/whatsapp') {
            const mod = await server.ssrLoadModule('/api/whatsapp.js');
            return await mod.default(req, resAdapter);
          }
          if (urlPath.startsWith('/api/together/')) {
            const mod = await server.ssrLoadModule('/api/together/[action].js');
            return await mod.default(req, resAdapter);
          }
          return next();
        } catch (error) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ ok: false, error: error?.message || 'Local API error' }));
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const localEnv = loadEnv(mode, process.cwd(), '');
  const serverEnvironmentKeys = [
    'UPSTASH_REDIS_REST_URL',
    'UPSTASH_REDIS_REST_TOKEN',
    'RATE_LIMIT_SALT',
    'ALLOWED_ORIGINS',
    'STUN_URLS',
    'TURN_URLS',
    'TURN_SHARED_SECRET',
    'TURN_USERNAME',
    'TURN_CREDENTIAL',
    'GOOGLE_SERVICE_ACCOUNT_EMAIL',
    'GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY',
    'GOOGLE_SHEETS_SPREADSHEET_ID',
    'TOGETHER_INVITATION_HMAC_SECRET',
  ];

  for (const key of serverEnvironmentKeys) {
    if (!process.env[key] && localEnv[key]) process.env[key] = localEnv[key];
  }

  return {
    plugins: [react(), localVercelApiPlugin()],
  };
});
