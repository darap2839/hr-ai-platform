import { it, expect, vi } from 'vitest';
import { initSSEClient } from '../../api/sseNotifications';

it('открывает поток на текущем сервере без токена в URL и закрывает его один раз', async () => {
  const request = vi.fn(async () => new Response(new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode('event: heartbeat\ndata: {}\n\n')); },
  })));
  vi.stubGlobal('fetch', request);
  const client = initSSEClient('synthetic');
  try {
    client.connect();
    await vi.waitFor(() => expect(client.getStats().messagesReceived).toBe(1));
    expect(request).toHaveBeenCalledWith(window.location.origin + '/api/sse/notifications',
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer synthetic' }) }));
    client.disconnect();
    client.disconnect();
    expect(client.isConnected).toBe(false);
  } finally { client.disconnect(); vi.unstubAllGlobals(); }
});
