import { createServer, request } from 'node:http';

// Model the private Caddy hop. Tests can use fetch without overriding its restricted Host header.
export async function privateControlProxy(apiPort) {
  const server = createServer((incoming, outgoing) => {
    const upstream = request({
      host: '127.0.0.1', port: apiPort, path: incoming.url, method: incoming.method,
      headers: { ...incoming.headers, host: '127.0.0.1:4142', 'x-wind-control': 'owner-pc' },
    }, response => {
      outgoing.writeHead(response.statusCode, response.headers);
      response.pipe(outgoing);
    });
    upstream.on('error', () => { outgoing.writeHead(502); outgoing.end(); });
    incoming.pipe(upstream);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { origin: 'http://127.0.0.1:' + server.address().port, close: () => server.close() };
}
