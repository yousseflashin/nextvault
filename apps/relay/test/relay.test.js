const WebSocket = require('ws');
const { NexVaultToken } = require('@nexvault/core/crypto');
const { createRelayServer } = require('@nexvault/relay');

function waitForMessage(socket, type) {
  return new Promise((resolve) => {
    const handler = (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.type === type) {
        socket.off('message', handler);
        resolve(message);
      }
    };
    socket.on('message', handler);
  });
}

test('routes discovery without handling vault payloads', async () => {
  const server = createRelayServer({ host: '127.0.0.1', port: 0 });
  await new Promise((resolve) => server.once('listening', resolve));
  const port = server.address().port;
  const token = new NexVaultToken();
  token.generate();
  const bootstrapToken = token.generateBootstrapToken();
  const first = new WebSocket(`ws://127.0.0.1:${port}`);
  const second = new WebSocket(`ws://127.0.0.1:${port}`);
  await Promise.all([
    new Promise((resolve) => first.once('open', resolve)),
    new Promise((resolve) => second.once('open', resolve))
  ]);

  const firstPeerList = waitForMessage(first, 'peer-list');
  first.send(JSON.stringify({ type: 'device-auth', token: bootstrapToken, deviceId: 'one', publicKey: 'key-one' }));
  await firstPeerList;
  const secondPeerList = waitForMessage(second, 'peer-list');
  second.send(JSON.stringify({ type: 'device-auth', token: bootstrapToken, deviceId: 'two', publicKey: 'key-two' }));
  const peers = await secondPeerList;

  expect(peers.peers).toEqual([{ deviceId: 'one', publicKey: 'key-one' }]);
  first.close();
  second.close();
  await new Promise((resolve) => server.close(resolve));
});

test('emits peer-unreachable when signaling an offline or deleted peer and peer-left on disconnect', async () => {
  const server = createRelayServer({ host: '127.0.0.1', port: 0 });
  await new Promise((resolve) => server.once('listening', resolve));
  const port = server.address().port;
  const token = new NexVaultToken();
  token.generate();
  const bootstrapToken = token.generateBootstrapToken();

  const desktop = new WebSocket(`ws://127.0.0.1:${port}`);
  const mobile = new WebSocket(`ws://127.0.0.1:${port}`);
  await Promise.all([
    new Promise((resolve) => desktop.once('open', resolve)),
    new Promise((resolve) => mobile.once('open', resolve))
  ]);

  const desktopList = waitForMessage(desktop, 'peer-list');
  desktop.send(JSON.stringify({ type: 'device-auth', token: bootstrapToken, deviceId: 'desktop-1', publicKey: 'k-desk' }));
  await desktopList;

  const desktopJoined = waitForMessage(desktop, 'peer-joined');
  const mobileList = waitForMessage(mobile, 'peer-list');
  mobile.send(JSON.stringify({ type: 'device-auth', token: bootstrapToken, deviceId: 'mobile-1', publicKey: 'k-mob' }));
  await Promise.all([desktopJoined, mobileList]);

  // Simulate user deleting / closing mobile app
  const desktopLeft = waitForMessage(desktop, 'peer-left');
  mobile.close();
  const leftMsg = await desktopLeft;
  expect(leftMsg.deviceId).toBe('mobile-1');

  // Desktop attempts to ping the removed mobile peer -> relay returns peer-unreachable
  const unreachablePromise = waitForMessage(desktop, 'peer-unreachable');
  desktop.send(JSON.stringify({
    type: 'signal',
    to: 'mobile-1',
    refId: 'ping-999',
    payload: { type: 'mesh-ping', pingId: 'ping-999', sentAt: Date.now() }
  }));
  const unreachable = await unreachablePromise;
  expect(unreachable.to).toBe('mobile-1');
  expect(unreachable.refId).toBe('ping-999');

  desktop.close();
  await new Promise((resolve) => server.close(resolve));
});