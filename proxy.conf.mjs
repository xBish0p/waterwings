// Dev-server proxy. The public Solana RPC answers 403 to requests that carry a browser Origin,
// so the app calls /solana-rpc and this forwards it without the Origin and Referer headers.
export default {
  // Prediction journal (server/journal.mjs), started alongside ng serve by `npm start`.
  '/api/journal': {
    target: `http://127.0.0.1:${process.env.JOURNAL_PORT ?? 4310}`,
    changeOrigin: true,
  },
  '/solana-rpc': {
    target: 'https://api.mainnet-beta.solana.com',
    changeOrigin: true,
    secure: true,
    rewrite: (path) => path.replace(/^\/solana-rpc/, ''),
    configure: (proxy) => {
      proxy.on('proxyReq', (req) => {
        req.removeHeader('origin');
        req.removeHeader('referer');
      });
    },
  },
};
