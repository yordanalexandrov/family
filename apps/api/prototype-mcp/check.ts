// PROTOTYPE: drives server.ts with the real MCP client and a fake Access (own JWKS), no Cloudflare needed.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

const { publicKey, privateKey } = await generateKeyPair('RS256');
const jwk = { ...(await exportJWK(publicKey)), kid: 'k', alg: 'RS256' };
const access = createServer((_req, res) =>
  res
    .setHeader('content-type', 'application/json')
    .end(JSON.stringify({ keys: [jwk] })),
);
await new Promise<void>((done) => access.listen(18197, '127.0.0.1', done));
const issuer = 'http://127.0.0.1:18197';
const token = (aud: string) =>
  new SignJWT({ email: 'test@example.com' })
    .setProtectedHeader({ alg: 'RS256', kid: 'k' })
    .setIssuer(issuer)
    .setAudience(aud)
    .setExpirationTime('5m')
    .sign(privateKey);

const child = spawn(process.execPath, [process.argv[2] as string], {
  env: {
    ...process.env,
    MCP_TEAM_DOMAIN: issuer,
    MCP_AUD: 'mcp-aud',
    MCP_PORT: '18198',
  },
  stdio: ['ignore', 'pipe', 'inherit'],
});
child.stdout.on('data', (data) => process.stdout.write(`  ${data}`));
await new Promise((done, fail) => {
  child.stdout.once('data', done);
  child.once('exit', () => fail(new Error('server exited before listening')));
});
try {
  const url = new URL('http://127.0.0.1:18198/mcp');
  const status = async (headers: Record<string, string>) =>
    (await fetch(url, { method: 'POST', headers, body: '{}' })).status;
  console.log('no token ->', await status({}));
  console.log(
    "another app's AUD ->",
    await status({ 'cf-access-jwt-assertion': await token('family-aud') }),
  );
  const client = new Client({ name: 'check', version: '0' });
  await client.connect(
    new StreamableHTTPClientTransport(url, {
      requestInit: {
        headers: { 'cf-access-jwt-assertion': await token('mcp-aud') },
      },
    }),
  );
  const { tools } = await client.listTools();
  console.log(
    'tools ->',
    tools.map((t) => `${t.name} readOnly=${t.annotations?.readOnlyHint}`),
  );
  const call = async (name: string, args: Record<string, unknown>) =>
    console.log(
      name,
      '->',
      JSON.stringify(
        (await client.callTool({ name, arguments: args })).content,
      ),
    );
  await call('search_recipes', { query: 'мусака' });
  await call('get_recipe', { id: 'r2' });
  await call('add_test_note', { text: 'здравей' });
  await client.close();
} finally {
  child.kill();
  access.close();
}
