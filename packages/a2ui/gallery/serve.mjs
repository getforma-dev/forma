// The gallery for a person: `npm run gallery -w packages/a2ui`, then open the address it prints.
import { createServer } from 'node:http';
import { fileAt } from './files.mjs';

const server = createServer(async (request, response) => {
  const file = await fileAt(new URL(request.url ?? '/', 'http://localhost').pathname).catch(error => ({ status: 500, type: 'text/plain', body: String(error) }));
  // The connection stays open and says nothing, as a slow server would.
  if (file === 'never') return;
  if (file === undefined) return response.writeHead(404).end();
  response.writeHead(file.status ?? 200, { 'content-type': file.type, 'cache-control': 'no-store', ...file.headers }).end(file.body);
});
// Port 0: whichever is free.
server.listen(Number(process.env.PORT ?? 0), '127.0.0.1', () => console.log(`A2UI gallery: http://127.0.0.1:${server.address().port}/`));
