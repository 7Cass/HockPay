import { createServer, Server, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_WEBHOOK_RESPONSE_BODY_BYTES,
  WebhookHttpClientService,
} from './webhook-http-client.service';

async function startServer(
  handler: (res: ServerResponse) => void,
): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => handler(res));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${port}/webhook` };
}

function stopServer(server: Server): Promise<void> {
  server.closeAllConnections();
  return new Promise((resolve) => server.close(() => resolve()));
}

describe('WebhookHttpClientService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('blocks SSRF-sensitive webhook targets before calling fetch', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok'));
    const client = new WebhookHttpClientService();

    const response = await client.send(
      'https://169.254.169.254/latest/meta-data',
      { test: true },
      { 'Content-Type': 'application/json' },
    );

    expect(response.success).toBe(false);
    expect(response.statusCode).toBe(0);
    expect(response.body).toContain('public remote host');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('allows local HTTP when the caller opts into local development policy', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('ok', { status: 200 }));
    const client = new WebhookHttpClientService({
      webhookUrlPolicyOptions: { allowLocalHttp: true },
    });

    const response = await client.send(
      'http://127.0.0.1:3999/webhook',
      { test: true },
      { 'Content-Type': 'application/json' },
    );

    expect(response.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('blocks when DNS changes between policy check and connect', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('ok', { status: 200 }));
    let lookups = 0;
    const client = new WebhookHttpClientService({
      dnsLookup: async () => {
        lookups += 1;
        return lookups === 1
          ? [{ address: '93.184.216.34', family: 4 }]
          : [{ address: '127.0.0.1', family: 4 }];
      },
    });

    const response = await client.send(
      'https://hooks.example.com/webhook',
      { test: true },
      { 'Content-Type': 'application/json' },
    );

    expect(response.success).toBe(false);
    expect(response.body).toMatch(/different address|non-public address/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('blocks a public-looking HTTPS hostname that resolves to localhost', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('ok', { status: 200 }));
    const client = new WebhookHttpClientService({
      dnsLookup: async () => [{ address: '127.0.0.1', family: 4 }],
    });

    const response = await client.send(
      'https://hooks.example.com/webhook',
      { test: true },
      { 'Content-Type': 'application/json' },
    );

    expect(response.success).toBe(false);
    expect(response.statusCode).toBe(0);
    expect(response.body).toContain('non-public address');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['http://localhost:3999/webhook', 'https://169.254.169.254/latest/meta-data'])(
    'blocks a redirect hop to SSRF-sensitive target %s',
    async (location) => {
      const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response('', {
          status: 302,
          headers: { Location: location },
        }),
      );
      const client = new WebhookHttpClientService({
        dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      });

      const response = await client.send(
        'https://hooks.example.com/webhook',
        { test: true },
        { 'Content-Type': 'application/json' },
      );

      expect(response.success).toBe(false);
      expect(response.statusCode).toBe(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it('pins fetch to the validated public IP with original Host and SNI', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('ok', { status: 200 }));
    const client = new WebhookHttpClientService({
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    });

    const response = await client.send(
      'https://hooks.example.com/webhook',
      { test: true },
      { 'Content-Type': 'application/json' },
    );

    expect(response.success).toBe(true);
    expect(response.statusCode).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://93.184.216.34/webhook',
      expect.objectContaining({
        redirect: 'manual',
        headers: expect.objectContaining({
          Host: 'hooks.example.com',
          'Content-Type': 'application/json',
        }),
      }),
    );
    expect(fetchMock.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({
        dispatcher: expect.objectContaining({
          closed: expect.anything(),
        }),
      }),
    );
  });

  it('pins IPv6 destinations with a bracketed URL and original Host', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('ok', { status: 200 }));
    const client = new WebhookHttpClientService({
      dnsLookup: async () => [{ address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 }],
    });

    const response = await client.send(
      'https://hooks.example.com/webhook',
      { test: true },
      { 'Content-Type': 'application/json' },
    );

    expect(response.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://[2606:2800:220:1:248:1893:25c8:1946]/webhook',
      expect.objectContaining({
        headers: expect.objectContaining({
          Host: 'hooks.example.com',
        }),
      }),
    );
  });

  describe('against a real local server', () => {
    const servers: Server[] = [];
    const timers: ReturnType<typeof setInterval>[] = [];

    afterEach(async () => {
      timers.splice(0).forEach((timer) => clearInterval(timer));
      await Promise.all(servers.splice(0).map(stopServer));
    });

    it('caps the response body it reads instead of buffering megabytes', async () => {
      const { server, url } = await startServer((res) => {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('x'.repeat(1024 * 1024));
      });
      servers.push(server);
      const client = new WebhookHttpClientService({
        timeoutMs: 5_000,
        webhookUrlPolicyOptions: { allowLocalHttp: true },
      });

      const response = await client.send(url, { test: true }, {});

      expect(response.success).toBe(true);
      expect(response.statusCode).toBe(200);
      expect(response.body?.startsWith('x'.repeat(1000))).toBe(true);
      expect(response.body?.length).toBeLessThanOrEqual(MAX_WEBHOOK_RESPONSE_BODY_BYTES + 32);
      expect(response.body).toContain('[truncated]');
    });

    it('times out a destination that sends headers and then drips the body', async () => {
      const { server, url } = await startServer((res) => {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.write('a');
        timers.push(setInterval(() => res.write('a'), 50));
      });
      servers.push(server);
      const client = new WebhookHttpClientService({
        timeoutMs: 300,
        webhookUrlPolicyOptions: { allowLocalHttp: true },
      });

      const startedAt = Date.now();
      const response = await client.send(url, { test: true }, {});

      expect(Date.now() - startedAt).toBeLessThan(3_000);
      expect(response.success).toBe(false);
      expect(response.failureKind).toBe('transport');
      expect(response.body).toContain('timed out');
    }, 10_000);
  });
});
