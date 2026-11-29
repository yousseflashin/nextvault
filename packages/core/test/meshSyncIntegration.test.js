'use strict';

const { createRelayServer } = require('../../../apps/relay/server');
const { NexVaultToken } = require('../crypto');
const NexGrid = require('../grid');
const SyncEngine = require('../syncEngine');

describe('Multi-Leader Mesh Sync & Real Reachability Integration', () => {
  let server;
  let port;
  let bootstrapToken;

  beforeAll(async () => {
    server = createRelayServer({ host: '127.0.0.1', port: 0 });
    await new Promise((resolve) => server.once('listening', resolve));
    port = server.address().port;

    const authority = new NexVaultToken();
    authority.generate();
    bootstrapToken = authority.generateBootstrapToken();
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  test('two autonomous leaders sync encrypted vault data bidirectionally and converge after reconnect', async () => {
    const relayUrl = `ws://127.0.0.1:${port}`;
    const desktopGrid = new NexGrid({ relayUrl });
    desktopGrid.deviceName = 'Desktop Leader';
    const mobileGrid = new NexGrid({ relayUrl });
    mobileGrid.deviceName = 'Mobile Leader';

    const desktopState = {
      passwords: [
        { service: 'github.com', username: 'dev@desktop', credential: 'desk-secret-1', updatedAt: 1000, logicalCounter: 1, peerId: 'desktop-node' }
      ],
      otps: [
        { service: 'github.com', secret: 'JBSWY3DPEHPK3PXP', updatedAt: 1000, logicalCounter: 1, peerId: 'desktop-node' }
      ],
      deletedRecords: []
    };

    const mobileState = {
      passwords: [
        { service: 'gitlab.com', username: 'mob@phone', credential: 'mob-secret-2', updatedAt: 1100, logicalCounter: 1, peerId: 'mobile-node' }
      ],
      otps: [],
      deletedRecords: []
    };

    const wireSync = (grid, state, peerLabel) => {
      grid.on('vault-sync-received', (fromPeerId, vaultData) => {
        const res = SyncEngine.reconcileVaultData(state, vaultData, fromPeerId);
        if (res.stateChanged) {
          state.passwords = res.passwords;
          state.otps = res.otps;
          state.deletedRecords = res.deletedRecords;
        }
        if (!vaultData.isReply) {
          grid.sendSecureMessage(fromPeerId, {
            type: 'vault-sync',
            vaultData: { ...SyncEngine.prepareSyncPayload(state), timestamp: Date.now(), isReply: true }
          });
        }
      });
      grid.on('vault-sync-requested', (fromPeerId) => {
        grid.sendSecureMessage(fromPeerId, {
          type: 'vault-sync',
          vaultData: { ...SyncEngine.prepareSyncPayload(state), timestamp: Date.now(), isReply: false }
        });
      });
      return peerLabel;
    };

    wireSync(desktopGrid, desktopState, 'desktop');
    wireSync(mobileGrid, mobileState, 'mobile');

    const desktopToken = { ...bootstrapToken, deviceId: 'desktop-node' };
    const mobileToken = { ...bootstrapToken, deviceId: 'mobile-node' };

    await desktopGrid.discoverPeers(desktopToken);
    const mobileJoinedOnDesktop = new Promise((resolve) => desktopGrid.once('peer-joined', resolve));
    const discoveredByMobile = await mobileGrid.discoverPeers(mobileToken);
    await mobileJoinedOnDesktop;

    expect(discoveredByMobile.some(p => p.deviceId === 'desktop-node')).toBe(true);
    expect(desktopGrid.isPeerOnline('mobile-node')).toBe(true);
    expect(mobileGrid.isPeerOnline('desktop-node')).toBe(true);

    // Trigger bidirectional encrypted sync from desktop -> mobile
    const mobileSynced = new Promise((resolve) => mobileGrid.once('vault-sync-received', resolve));
    const desktopSynced = new Promise((resolve) => desktopGrid.once('vault-sync-received', resolve));
    desktopGrid.sendSecureMessage('mobile-node', {
      type: 'vault-sync',
      vaultData: { ...SyncEngine.prepareSyncPayload(desktopState), timestamp: Date.now(), isReply: false }
    });

    await Promise.all([mobileSynced, desktopSynced]);

    // Both leaders must now hold BOTH credentials and the OTP!
    expect(desktopState.passwords.map(p => p.service).sort()).toEqual(['github.com', 'gitlab.com']);
    expect(mobileState.passwords.map(p => p.service).sort()).toEqual(['github.com', 'gitlab.com']);
    expect(mobileState.otps.map(o => o.service)).toEqual(['github.com']);

    // Simulate desktop lock/unlock (closeAll + fresh discoverPeers with rotated X25519 keys)
    const mobileSawLeft = new Promise((resolve) => mobileGrid.once('peer-left', resolve));
    desktopGrid.closeAll();
    await mobileSawLeft;
    expect(mobileGrid.isPeerOnline('desktop-node')).toBe(false);

    // Desktop reconnects with fresh keys; mobile adds a new entry while desktop was locked
    mobileState.passwords.push({
      service: 'vercel.com',
      username: 'ops@phone',
      credential: 'vercel-pass-3',
      updatedAt: 2000,
      logicalCounter: 1,
      peerId: 'mobile-node'
    });

    const mobileSawRejoin = new Promise((resolve) => mobileGrid.once('peer-joined', resolve));
    await desktopGrid.discoverPeers(desktopToken);
    await mobileSawRejoin;

    // Mobile pushes encrypted update using Desktop's NEW live key -> Desktop must decrypt cleanly
    const desktopGotVercel = new Promise((resolve) => desktopGrid.once('vault-sync-received', resolve));
    mobileGrid.sendSecureMessage('desktop-node', {
      type: 'vault-sync',
      vaultData: { ...SyncEngine.prepareSyncPayload(mobileState), timestamp: Date.now(), isReply: false }
    });
    await desktopGotVercel;

    expect(desktopState.passwords.some(p => p.service === 'vercel.com' && p.credential === 'vercel-pass-3')).toBe(true);

    desktopGrid.closeAll();
    mobileGrid.closeAll();
  });

  test('real pingPeer succeeds when online and rejects cleanly when peer is deleted/offline', async () => {
    const relayUrl = `ws://127.0.0.1:${port}`;
    const desktopGrid = new NexGrid({ relayUrl });
    desktopGrid.deviceName = 'Desktop Node';
    const mobileGrid = new NexGrid({ relayUrl });
    mobileGrid.deviceName = 'Mobile Node';

    await desktopGrid.discoverPeers({ ...bootstrapToken, deviceId: 'desk-ping-1' });
    const joined = new Promise((resolve) => desktopGrid.once('peer-joined', resolve));
    await mobileGrid.discoverPeers({ ...bootstrapToken, deviceId: 'mob-ping-1' });
    await joined;

    // 1. Live ping succeeds with real RTT
    const livePing = await desktopGrid.pingPeer('mob-ping-1', 2000);
    expect(livePing.reachable).toBe(true);
    expect(livePing.rejected).toBe(false);
    expect(typeof livePing.latencyMs).toBe('number');
    expect(livePing.latencyMs).toBeGreaterThanOrEqual(1);

    // 2. Simulate deleting / uninstalling the mobile app
    const leftPromise = new Promise((resolve) => desktopGrid.once('peer-left', resolve));
    mobileGrid.closeAll();
    const leftId = await leftPromise;
    expect(leftId).toBe('mob-ping-1');
    expect(desktopGrid.isPeerOnline('mob-ping-1')).toBe(false);

    // 3. Pinging the deleted mobile device MUST fail / be rejected immediately
    const deadPing = await desktopGrid.pingPeer('mob-ping-1', 2000);
    expect(deadPing.reachable).toBe(false);
    expect(deadPing.rejected).toBe(true);
    expect(deadPing.latencyMs).toBeNull();

    desktopGrid.closeAll();
  });
});
