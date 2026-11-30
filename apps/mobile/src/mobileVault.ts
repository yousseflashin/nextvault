/**
 * mobileVault.ts - Standalone mobile & browser vault adapter for NexVault Mobile.
 * Provides the window.nexVault API with real peer-to-peer NexGrid signaling,
 * X25519 sealed-box encryption via TweetNaCl, automatic device pairing, and vault sync.
 */

import nacl from 'tweetnacl';
import naclUtil from 'tweetnacl-util';
import { registerPlugin } from '@capacitor/core';
import { compareLogicalClocks, mergeCredentials } from '@nexvault/core/conflictResolver';
import SyncEngine from '@nexvault/core/syncEngine';
import { normalizeDomain } from '@nexvault/core/domainUtils';
import { parseOtpAuthUri, parseCsvRows, parseBulkImport } from '@nexvault/core/importParser';
import {
  BUILD_VERSION as CURRENT_VERSION,
  GITHUB_REPO,
  compareVersions,
  checkForUpdates as checkMobileUpdatesManifest,
  applyUpdate as applyMobileUpdateManifest
} from './updater';
export { CURRENT_VERSION, GITHUB_REPO };

const AutofillBridge = registerPlugin<{
  syncCredentials(options: { credentialsJson: string }): Promise<void>;
  readCredentials(): Promise<{ credentialsJson: string }>;
  clearCredentials(): Promise<void>;
  readPendingCredentials(): Promise<{ credentialsJson: string }>;
  clearPendingCredentials(): Promise<void>;
  openSettings(): Promise<void>;
  isEnabled(): Promise<{ enabled: boolean }>;
  openAccessibilitySettings(): Promise<void>;
  isAccessibilityEnabled(): Promise<{ enabled: boolean }>;
  openAppDetailsSettings(): Promise<void>;
  openChrome(): Promise<void>;
  getDiagnosticStatus(): Promise<{
    sdkInt: number;
    hasRestrictedSettings: boolean;
    packageName: string;
    isAccessibilityEnabled: boolean;
    isAutofillEnabled: boolean;
  }>;
  setSecureWindow(options: { enable: boolean }): Promise<void>;
}>('AutofillBridge');

export const DAEMON_SLOGAN = 'Zero-Knowledge. Always in Sync. Nowhere in the Cloud.';

const MeshDaemon = registerPlugin<{
  startDaemon(options: { peerCount: number; relayConnected: boolean; statusText?: string }): Promise<{
    running: boolean;
    notificationPermission?: boolean;
    batteryOptimizationIgnored?: boolean;
    error?: string;
  }>;
  updateStatus(options: { peerCount: number; relayConnected: boolean; statusText?: string }): Promise<{
    running: boolean;
    notificationPermission?: boolean;
    batteryOptimizationIgnored?: boolean;
  }>;
  stopDaemon(): Promise<{ running: boolean }>;
  getStatus(): Promise<{
    running: boolean;
    peerCount: number;
    relayConnected: boolean;
    notificationPermission: boolean;
    batteryOptimizationIgnored?: boolean;
    slogan?: string;
  }>;
  requestNotificationPermission(): Promise<{ granted: boolean }>;
  openNotificationSettings(): Promise<void>;
  requestBatteryOptimizationExemption(): Promise<{ ignored: boolean; opened?: boolean }>;
  configureRelay(options: {
    relayUrl: string;
    tokenJson: string;
    deviceId: string;
    publicKey: string;
    deviceName: string;
  }): Promise<{ saved: boolean }>;
  clearRelayConfig(): Promise<{ cleared: boolean }>;
  claimForegroundSocket(): Promise<{ claimed: boolean }>;
  drainPendingSignals(): Promise<{ signalsJson: string }>;
  addListener(
    eventName: 'syncRequested' | 'daemonStopped' | 'foregroundResumed',
    listenerFunc: (data: any) => void
  ): Promise<{ remove: () => Promise<void> }>;
}>('MeshDaemon');

const DAEMON_STORAGE_KEY = 'nexvault_background_daemon';

function isAndroidNative(): boolean {
  return typeof window !== 'undefined' && (window as any).Capacitor?.getPlatform?.() === 'android';
}

export function getBackgroundDaemonEnabled(): boolean {
  if (typeof localStorage === 'undefined') return true;
  const raw = localStorage.getItem(DAEMON_STORAGE_KEY);
  return raw === null ? true : raw === 'true';
}

export async function getMeshDaemonStatus(): Promise<{
  enabled: boolean;
  running: boolean;
  notificationPermission: boolean;
  batteryOptimizationIgnored: boolean;
  slogan: string;
}> {
  const enabled = getBackgroundDaemonEnabled();
  if (!isAndroidNative()) {
    return {
      enabled,
      running: enabled && isVaultUnlocked(),
      notificationPermission: true,
      batteryOptimizationIgnored: true,
      slogan: DAEMON_SLOGAN
    };
  }
  try {
    const res = await MeshDaemon.getStatus();
    return {
      enabled,
      running: Boolean(res?.running),
      notificationPermission: res?.notificationPermission !== false,
      batteryOptimizationIgnored: res?.batteryOptimizationIgnored !== false,
      slogan: res?.slogan || DAEMON_SLOGAN
    };
  } catch {
    return {
      enabled,
      running: false,
      notificationPermission: true,
      batteryOptimizationIgnored: false,
      slogan: DAEMON_SLOGAN
    };
  }
}

export async function requestDaemonNotificationPermission(): Promise<boolean> {
  if (!isAndroidNative()) return true;
  try {
    const res = await MeshDaemon.requestNotificationPermission();
    return Boolean(res?.granted);
  } catch {
    return false;
  }
}

export async function openDaemonNotificationSettings(): Promise<void> {
  if (!isAndroidNative()) return;
  try {
    await MeshDaemon.openNotificationSettings();
  } catch {}
}

export async function requestDaemonBatteryExemption(): Promise<boolean> {
  if (!isAndroidNative()) return true;
  try {
    const res = await MeshDaemon.requestBatteryOptimizationExemption();
    return Boolean(res?.ignored);
  } catch {
    return false;
  }
}

export async function syncNativeMeshDaemonNotification(
  customStatusText = '',
  autoStart = false
): Promise<{
  running: boolean;
  notificationPermission: boolean;
  batteryOptimizationIgnored: boolean;
  error?: string;
}> {
  const enabled = getBackgroundDaemonEnabled();
  const snapshot = getMeshStatusSnapshot();
  const peerCount = snapshot.peers.filter(p => p.online && snapshot.relayConnected).length;
  if (!isAndroidNative()) {
    return {
      running: enabled && isVaultUnlocked(),
      notificationPermission: true,
      batteryOptimizationIgnored: true
    };
  }
  if (!enabled || !isVaultUnlocked()) {
    try { await MeshDaemon.stopDaemon(); } catch {}
    return { running: false, notificationPermission: true, batteryOptimizationIgnored: false };
  }
  try {
    const current = await MeshDaemon.getStatus();
    if (current?.running) {
      const res = await MeshDaemon.updateStatus({
        peerCount,
        relayConnected: snapshot.relayConnected,
        statusText: customStatusText
      });
      return {
        running: Boolean(res?.running),
        notificationPermission: (res?.notificationPermission ?? current.notificationPermission) !== false,
        batteryOptimizationIgnored: (res?.batteryOptimizationIgnored ?? current.batteryOptimizationIgnored) !== false
      };
    }
    if (autoStart) {
      const res = await MeshDaemon.startDaemon({
        peerCount,
        relayConnected: snapshot.relayConnected,
        statusText: customStatusText
      });
      return {
        running: Boolean(res?.running),
        notificationPermission: res?.notificationPermission !== false,
        batteryOptimizationIgnored: res?.batteryOptimizationIgnored !== false,
        error: res?.error
      };
    }
    return {
      running: false,
      notificationPermission: current?.notificationPermission !== false,
      batteryOptimizationIgnored: current?.batteryOptimizationIgnored !== false
    };
  } catch (err: any) {
    return {
      running: false,
      notificationPermission: true,
      batteryOptimizationIgnored: false,
      error: err?.message
    };
  }
}

export async function stopNativeMeshDaemon(): Promise<void> {
  if (!isAndroidNative()) return;
  try {
    await MeshDaemon.stopDaemon();
  } catch {}
}

export async function configureNativeDaemonRelay(relayUrl: string, state: MobileVaultState | null = loadVault()): Promise<void> {
  if (!isAndroidNative() || !state || !relayUrl) return;
  try {
    const tokenJson = JSON.stringify({
      tokenId: state.tokenId,
      publicKey: state.publicKey,
      signature: state.signature,
      expiresAt: state.expiresAt
    });
    await MeshDaemon.configureRelay({
      relayUrl,
      tokenJson,
      deviceId: state.devicePublicKey,
      publicKey: state.x25519PublicKey,
      deviceName: 'NextVault Mobile Mesh Node'
    });
  } catch {}
}

export async function clearNativeDaemonRelayConfig(): Promise<void> {
  if (!isAndroidNative()) return;
  try {
    await MeshDaemon.clearRelayConfig();
  } catch {}
}

export async function claimNativeDaemonForegroundSocket(): Promise<void> {
  if (!isAndroidNative()) return;
  try {
    await MeshDaemon.claimForegroundSocket();
  } catch {}
}

export async function drainNativeDaemonPendingSignals(socket: WebSocket | null = activeSocket, callbacks?: GridCallbacks): Promise<number> {
  if (!isAndroidNative()) return 0;
  try {
    const res = await MeshDaemon.drainPendingSignals();
    const raw = res?.signalsJson || '[]';
    const items = JSON.parse(raw);
    if (!Array.isArray(items) || items.length === 0) return 0;
    let processed = 0;
    for (const item of items) {
      if (item && item.from && item.payload) {
        try {
          handleIncomingMobileSignal(item.from, item.payload, socket as WebSocket, callbacks || currentCallbacks || undefined);
          processed++;
        } catch {}
      }
    }
    return processed;
  } catch {
    return 0;
  }
}

export async function setBackgroundDaemonEnabled(enabled: boolean): Promise<{
  enabled: boolean;
  running: boolean;
  notificationPermission: boolean;
  batteryOptimizationIgnored: boolean;
  error?: string;
}> {
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(DAEMON_STORAGE_KEY, String(Boolean(enabled)));
  }
  if (!enabled) {
    await stopNativeMeshDaemon();
    const st = await getMeshDaemonStatus();
    return {
      enabled: false,
      running: false,
      notificationPermission: st.notificationPermission,
      batteryOptimizationIgnored: st.batteryOptimizationIgnored
    };
  }
  const granted = await requestDaemonNotificationPermission();
  const res = await syncNativeMeshDaemonNotification('', true);
  return {
    enabled: true,
    running: res.running,
    notificationPermission: granted && res.notificationPermission,
    batteryOptimizationIgnored: res.batteryOptimizationIgnored,
    error: res.error
  };
}

export async function attachMeshDaemonNativeListeners(
  onSyncRequested: () => void,
  onDaemonStopped: () => void,
  onForegroundResumed?: () => void
): Promise<() => void> {
  if (!isAndroidNative()) return () => {};
  const handles: { remove: () => Promise<void> }[] = [];
  try {
    handles.push(await MeshDaemon.addListener('syncRequested', () => onSyncRequested()));
    handles.push(await MeshDaemon.addListener('daemonStopped', () => onDaemonStopped()));
    if (onForegroundResumed) {
      handles.push(await MeshDaemon.addListener('foregroundResumed', () => onForegroundResumed()));
    }
  } catch {}
  return () => {
    for (const h of handles) {
      h.remove().catch(() => {});
    }
  };
}

export interface StoredCredential {
  service: string;
  credential: string;
  username?: string;
  otpSecret?: string;
  createdAt: string;
  updatedAt?: number;
  logicalCounter?: number;
  peerId?: string;
}

export interface StoredOTP {
  service: string;
  secret: string;
  createdAt: string;
  updatedAt?: number;
  code?: string;
  logicalCounter?: number;
  peerId?: string;
  account?: string;
  digits?: number;
  period?: number;
  algorithm?: string;
}

export { compareLogicalClocks, normalizeDomain };

export interface TrustedPeerInfo {
  deviceId: string;
  publicKey?: string;
  deviceName?: string;
  pairedAt?: string;
}

export interface MobileVaultState {
  username: string;
  derivedKeyHash: string;
  tokenId: string;
  publicKey: string;       // Root token authority public key (ed25519 base64)
  signature: string;       // Root token signature (base64)
  expiresAt: string;
  devicePublicKey: string; // Mobile's unique device ID / public key
  deviceSecretKey: string; // Mobile's ed25519 secret key
  x25519PublicKey: string; // Mobile's X25519 public key (base64)
  x25519SecretKey: string; // Mobile's X25519 secret key (base64)
  relayUrl: string;
  trustedPeers: (string | TrustedPeerInfo)[];
  meshEnrolled?: boolean;
  passwords: StoredCredential[];
  otps: StoredOTP[];
  deletedRecords?: { service: string; type: 'password' | 'otp'; deletedAt: number; logicalCounter?: number; peerId?: string }[];
}

export { parseOtpAuthUri, parseCsvRows, parseBulkImport };

export function isPeerTrusted(peerId: string, state: MobileVaultState): boolean {
  if (!state.trustedPeers) return false;
  return state.trustedPeers.some((p: any) => {
    if (typeof p === 'string') return p === peerId;
    return p && p.deviceId === peerId;
  });
}

const MESH_ENROLLED_KEY = 'nexvault_mesh_enrolled';

export function isMobileMeshEnrolled(state: MobileVaultState | null = loadVault()): boolean {
  if (state?.meshEnrolled) return true;
  if (state?.trustedPeers && state.trustedPeers.length > 0) {
    state.meshEnrolled = true;
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(MESH_ENROLLED_KEY, 'true'); } catch {}
    return true;
  }
  try {
    if (typeof localStorage !== 'undefined' && localStorage.getItem(MESH_ENROLLED_KEY) === 'true') {
      return true;
    }
  } catch {}
  return false;
}

export function markMobileMeshEnrolled(state: MobileVaultState | null = loadVault()) {
  if (state) state.meshEnrolled = true;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(MESH_ENROLLED_KEY, 'true');
    }
  } catch {}
}

export function addTrustedPeer(peer: { deviceId: string; publicKey?: string; deviceName?: string }, state: MobileVaultState) {
  if (!state.trustedPeers) state.trustedPeers = [];
  const existingIdx = state.trustedPeers.findIndex((p: any) => {
    if (typeof p === 'string') return p === peer.deviceId;
    return p && p.deviceId === peer.deviceId;
  });
  const entry: TrustedPeerInfo = {
    deviceId: peer.deviceId,
    publicKey: peer.publicKey || '',
    deviceName: peer.deviceName || 'Desktop Device',
    pairedAt: new Date().toISOString()
  };
  if (existingIdx >= 0) {
    state.trustedPeers[existingIdx] = entry;
  } else {
    state.trustedPeers.push(entry);
  }
  markMobileMeshEnrolled(state);
  saveVault(state);
}

export function removeTrustedPeer(peerId: string, state: MobileVaultState): { success: boolean; error?: string } {
  if (!state.trustedPeers) return { success: true };
  const remaining = state.trustedPeers.filter((p: any) => {
    if (typeof p === 'string') return p !== peerId;
    return p && p.deviceId !== peerId;
  });
  // Anti-bypass rule: once a mesh exists, cannot drop the last peer to take the app out of the mesh.
  if (isMobileMeshEnrolled(state) && remaining.length === 0) {
    return {
      success: false,
      error: 'Cannot remove the last peer and take this app out of an active mesh.'
    };
  }
  state.trustedPeers = remaining;
  saveVault(state);
  return { success: true };
}

export interface PeerExtensionRequest {
  requestId: string;
  from: string;
  deviceName: string;
  duration: string;
  newDeadline: string;
  requestedAt: string;
}

export interface MeshPeerStatus {
  deviceId: string;
  deviceName: string;
  publicKey?: string;
  pairedAt?: string;
  lastSeenAt?: string | null;
  online: boolean;
  rejected: boolean;
  rejectReason?: string | null;
  latencyMs: number | null;
  channel: string;
}

export interface MeshPingResult {
  peerId: string;
  reachable: boolean;
  rejected: boolean;
  latencyMs: number | null;
  reason?: string;
  deviceName?: string;
}

export interface MeshStatusSnapshot {
  relayConnected: boolean;
  relayUrl: string;
  localDeviceId: string;
  peers: MeshPeerStatus[];
}

export interface GridCallbacks {
  onLog?: (msg: string) => void;
  onStatusChange?: (status: 'disconnected' | 'connecting' | 'connected' | 'paired') => void;
  onPeerDiscovered?: (peer: { deviceId: string; publicKey: string; deviceName: string }) => void;
  onPeerLeft?: (deviceId: string) => void;
  onPeerUnreachable?: (info: { peerId: string; refId?: string | null; reason: string }) => void;
  onPingResult?: (result: MeshPingResult) => void;
  onPeersUpdated?: (snapshot: MeshStatusSnapshot) => void;
  onPairApproved?: (peer: { deviceId: string; deviceName: string; publicKey?: string }) => void;
  onIncomingPairRequest?: (request: { from: string; deviceName: string; publicKey: string; code?: string }) => void;
  onVaultSynced?: (count: number) => void;
  onIncomingExtensionRequest?: (request: PeerExtensionRequest) => void;
  onExtensionApproved?: (response: { duration: string; expiresAt: string; approverName: string }) => void;
  onExtensionRejected?: (response: { reason: string }) => void;
  onExtensionGrantReceived?: (grant: { grantId: string; from: string; granterDeviceName: string; duration: string; newDeadline: string }) => void;
  onExtensionGrantAcknowledged?: (ack: { grantId: string; from: string; fromDeviceName: string; accepted: boolean; newDeadline: string }) => void;
  onExtensionPromptReceived?: (prompt: { from: string; fromDeviceName: string; duration: string }) => void;
}

const STORAGE_KEY = 'nexvault_mobile_vault_v3';
let activeSocket: WebSocket | null = null;
let connectedRelayUrl: string | null = null;
let currentCallbacks: GridCallbacks | null = null;
const remotePeerKeys = new Map<string, string>();
const onlinePeers = new Map<string, { deviceId: string; publicKey?: string; deviceName?: string; lastSeenAt: number }>();
const peerLatencies = new Map<string, { latencyMs: number | null; reachable: boolean; lastSeenAt: number; rejectReason: string | null }>();
const pendingPings = new Map<string, { peerId: string; sentAt: number; timer: ReturnType<typeof setTimeout>; resolve: (r: MeshPingResult) => void }>();
const pendingIncomingRequests = new Map<string, { from: string; deviceName: string; publicKey: string; code?: string }>();
let activeMobilePairingCode: { code: string; expiresAt: number } | null = null;
let isManuallyStopped = false;

function isRelayOpen(): boolean {
  return Boolean(activeSocket && activeSocket.readyState === WebSocket.OPEN);
}

function resolvePendingPing(pingId: string, result: MeshPingResult) {
  const pending = pendingPings.get(pingId);
  if (!pending) return;
  clearTimeout(pending.timer);
  pendingPings.delete(pingId);
  currentCallbacks?.onPingResult?.(result);
  pending.resolve(result);
  emitMeshPeersUpdate();
}

function failPendingPingsForPeer(peerId: string, reason: string) {
  for (const [pingId, pending] of [...pendingPings.entries()]) {
    if (pending.peerId === peerId) {
      resolvePendingPing(pingId, {
        peerId,
        reachable: false,
        rejected: true,
        latencyMs: null,
        reason
      });
    }
  }
}

function failAllPendingPings(reason: string) {
  for (const [pingId, pending] of [...pendingPings.entries()]) {
    resolvePendingPing(pingId, {
      peerId: pending.peerId,
      reachable: false,
      rejected: true,
      latencyMs: null,
      reason
    });
  }
}

export function getMeshStatusSnapshot(): MeshStatusSnapshot {
  const state = loadVault();
  const relayConnected = isRelayOpen();
  const localDeviceId = state?.devicePublicKey || '';
  const peerMap = new Map<string, MeshPeerStatus>();

  if (state && Array.isArray(state.trustedPeers)) {
    for (const raw of state.trustedPeers) {
      const dev: TrustedPeerInfo = typeof raw === 'string' ? { deviceId: raw, deviceName: 'Desktop Device' } : raw;
      if (!dev?.deviceId || dev.deviceId === localDeviceId) continue;
      const live = relayConnected ? onlinePeers.get(dev.deviceId) : undefined;
      const lat = peerLatencies.get(dev.deviceId);
      const online = Boolean(live);
      const rejected = !online && Boolean(lat && lat.reachable === false && lat.rejectReason);
      peerMap.set(dev.deviceId, {
        deviceId: dev.deviceId,
        deviceName: live?.deviceName || dev.deviceName || 'Desktop Device',
        publicKey: live?.publicKey || dev.publicKey || '',
        pairedAt: dev.pairedAt,
        lastSeenAt: online ? new Date().toISOString() : (lat?.lastSeenAt ? new Date(lat.lastSeenAt).toISOString() : (dev.pairedAt || null)),
        online,
        rejected,
        rejectReason: online ? null : (lat?.rejectReason || (relayConnected ? 'Peer offline' : 'Relay disconnected')),
        latencyMs: online && typeof lat?.latencyMs === 'number' ? lat.latencyMs : null,
        channel: online ? 'E2E Relay Tunnel' : 'Offline / Unreachable'
      });
    }
  }

  if (relayConnected) {
    for (const [pid, live] of onlinePeers.entries()) {
      if (!pid || pid === localDeviceId || peerMap.has(pid)) continue;
      const lat = peerLatencies.get(pid);
      peerMap.set(pid, {
        deviceId: pid,
        deviceName: live.deviceName || 'Mesh Peer',
        publicKey: live.publicKey || '',
        lastSeenAt: new Date(live.lastSeenAt).toISOString(),
        online: true,
        rejected: false,
        rejectReason: null,
        latencyMs: typeof lat?.latencyMs === 'number' ? lat.latencyMs : null,
        channel: 'E2E Relay Tunnel'
      });
    }
  }

  return {
    relayConnected,
    relayUrl: connectedRelayUrl || state?.relayUrl || getSavedRelayUrl(),
    localDeviceId,
    peers: Array.from(peerMap.values())
  };
}

function emitMeshPeersUpdate() {
  const snapshot = getMeshStatusSnapshot();
  if (isVaultUnlocked()) {
    const onlineCount = snapshot.peers.filter(p => p.online && snapshot.relayConnected).length;
    if (onlineCount > 0) {
      recordMobileMeshContact();
    } else if (isMobileMeshEnrolled()) {
      markMobileMeshIsolated();
    }
  }
  try {
    currentCallbacks?.onPeersUpdated?.(snapshot);
  } catch {}
  if (isVaultUnlocked() && getBackgroundDaemonEnabled()) {
    syncNativeMeshDaemonNotification('', false).catch(() => {});
  }
}

export function getDefaultRelayUrl(): string {
  if (typeof window === 'undefined') return 'ws://127.0.0.1:46123';
  const hostname = window.location.hostname;
  // If running in Android emulator or local dev
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return 'ws://127.0.0.1:46123';
  }
  return `ws://${hostname}:46123`;
}

export function getSavedRelayUrl(): string {
  if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem('nexvault_relay_url');
      if (saved && saved.trim()) return saved.trim();
    } catch {}
  }
  return getDefaultRelayUrl();
}

const LEGACY_STORAGE_KEY = 'nexvault_mobile_vault_v2';
const PBKDF2_ITERATIONS = 600000;
const LEGACY_PBKDF2_ITERATIONS = 100000;

interface VaultProfile {
  username: string;
  tokenId: string;
  publicKey: string;
  signature: string;
  expiresAt: string;
}

interface VaultEnvelope {
  v: 3;
  iter: number;
  salt: string;
  nonce: string;
  box: string;
  profile: VaultProfile;
}

// Decrypted state and key live only in memory and are wiped on lock.
let cachedState: MobileVaultState | null = null;
let sessionKey: Uint8Array | null = null;
let sessionSalt: Uint8Array | null = null;
let sessionIter = PBKDF2_ITERATIONS;

async function pbkdf2Bytes(password: string, salt: Uint8Array | string, iterations: number): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: typeof salt === 'string' ? enc.encode(salt) : (salt as BufferSource), iterations, hash: 'SHA-256' },
    baseKey,
    256
  );
  return new Uint8Array(bits);
}

// Legacy (v2) password check value; only used to verify the password while migrating.
async function legacyDeriveKey(password: string, salt: string): Promise<string> {
  return btoa(String.fromCharCode(...(await pbkdf2Bytes(password, salt, LEGACY_PBKDF2_ITERATIONS))));
}

function readEnvelope(): VaultEnvelope | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const env = raw ? JSON.parse(raw) : null;
    return env && env.v === 3 ? env : null;
  } catch {
    return null;
  }
}

function readLegacyVault(): MobileVaultState | null {
  try {
    const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function profileOf(state: MobileVaultState): VaultProfile {
  return {
    username: state.username,
    tokenId: state.tokenId,
    publicKey: state.publicKey,
    signature: state.signature,
    expiresAt: state.expiresAt
  };
}

function persistEncrypted(state: MobileVaultState) {
  if (!sessionKey || !sessionSalt) return;
  const nonce = nacl.randomBytes(nacl.secretbox.nonceLength);
  const box = nacl.secretbox(naclUtil.decodeUTF8(JSON.stringify(state)), nonce, sessionKey);
  const envelope: VaultEnvelope = {
    v: 3,
    iter: sessionIter,
    salt: naclUtil.encodeBase64(sessionSalt),
    nonce: naclUtil.encodeBase64(nonce),
    box: naclUtil.encodeBase64(box),
    profile: profileOf(state)
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(envelope));
}

/** Creates a fresh encryption session (new random salt) for the given password. */
async function startSession(password: string, state: MobileVaultState) {
  sessionSalt = nacl.randomBytes(16);
  sessionIter = PBKDF2_ITERATIONS;
  sessionKey = await pbkdf2Bytes(password, sessionSalt, sessionIter);
  cachedState = state;
  persistEncrypted(state);
  localStorage.removeItem(LEGACY_STORAGE_KEY);
  touchOfflineHeartbeat();
  syncAutofillCredentials(state);
}

/** Decrypts the stored vault; throws 'Invalid master password' on failure. */
async function unlockEnvelope(password: string, env: VaultEnvelope): Promise<MobileVaultState> {
  const salt = naclUtil.decodeBase64(env.salt);
  const key = await pbkdf2Bytes(password, salt, env.iter);
  const plain = nacl.secretbox.open(naclUtil.decodeBase64(env.box), naclUtil.decodeBase64(env.nonce), key);
  if (!plain) throw new Error('Invalid master password');
  sessionKey = key;
  sessionSalt = salt;
  sessionIter = env.iter;
  cachedState = JSON.parse(naclUtil.encodeUTF8(plain));
  touchOfflineHeartbeat();
  try {
    await mergeNativeAutofillCredentials();
  } catch {}
  syncAutofillCredentials(cachedState);
  return cachedState as MobileVaultState;
}

export function isVaultUnlocked(): boolean {
  return cachedState !== null;
}

export function hasStoredVault(): boolean {
  return readEnvelope() !== null || readLegacyVault() !== null;
}

export function getStoredProfile(): VaultProfile | null {
  const env = readEnvelope();
  if (env) return env.profile;
  const legacy = readLegacyVault();
  return legacy ? profileOf(legacy) : null;
}

export function lockVault() {
  isManuallyStopped = true;
  try { activeSocket?.close(); } catch {}
  activeSocket = null;
  connectedRelayUrl = null;
  remotePeerKeys.clear();
  onlinePeers.clear();
  failAllPendingPings('Vault locked');
  pendingIncomingRequests.clear();
  if (sessionKey) sessionKey.fill(0);
  sessionKey = null;
  sessionSalt = null;
  cachedState = null;
  clearNativeDaemonRelayConfig().catch(() => {});
  stopNativeMeshDaemon().catch(() => {});
  emitMeshPeersUpdate();
}

export function loadVault(): MobileVaultState | null {
  return cachedState;
}

export function saveVault(state: MobileVaultState) {
  if (!sessionKey) return; // locked: never persist
  cachedState = state;
  persistEncrypted(state);
  syncAutofillCredentials(state);
}

export function syncAutofillCredentials(stateOrPasswords: any = loadVault()) {
  if (!stateOrPasswords || typeof window === 'undefined' || (window as any).Capacitor?.getPlatform?.() !== 'android') return;
  const rawList = Array.isArray(stateOrPasswords)
    ? stateOrPasswords
    : (Array.isArray(stateOrPasswords.passwords) ? stateOrPasswords.passwords : []);
  const credentials = rawList.map((entry: any) => ({
    service: normalizeDomain(entry.service || entry.name || entry.title || ''),
    rawService: entry.service || '',
    username: entry.username || entry.email || entry.login || '',
    password: entry.credential || entry.password || ''
  })).filter((c: any) => c.service || c.username || c.password);
  AutofillBridge.syncCredentials({ credentialsJson: JSON.stringify(credentials) }).catch(() => {});
}

export function clearAutofillCredentials() {
  if (typeof window === 'undefined' || (window as any).Capacitor?.getPlatform?.() !== 'android') return;
  AutofillBridge.clearCredentials().catch(() => {});
}

const DEFAULT_OFFLINE_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface DeviceSecurityPolicy {
  profile: 'permissive' | 'balanced' | 'strict';
  allowBrowserAutofill: boolean;
  allowScreenshots: boolean;
  keepAutofillOnBackground: boolean;
  relaxedOfflineCheckin: boolean;
  offlineGraceDays: number;
}

export const DEFAULT_SECURITY_POLICY: DeviceSecurityPolicy = {
  profile: 'balanced',
  allowBrowserAutofill: true,
  allowScreenshots: true,
  keepAutofillOnBackground: true,
  relaxedOfflineCheckin: true,
  offlineGraceDays: 30
};

export function getSecurityPolicy(): DeviceSecurityPolicy {
  if (typeof localStorage === 'undefined') return DEFAULT_SECURITY_POLICY;
  try {
    const raw = localStorage.getItem('nexvault_security_policy');
    if (raw) {
      const parsed = JSON.parse(raw);
      return { ...DEFAULT_SECURITY_POLICY, ...parsed };
    }
  } catch {}
  return DEFAULT_SECURITY_POLICY;
}

export function saveSecurityPolicy(policy: Partial<DeviceSecurityPolicy>): DeviceSecurityPolicy {
  const current = getSecurityPolicy();
  const updated: DeviceSecurityPolicy = { ...current, ...policy };
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem('nexvault_security_policy', JSON.stringify(updated));
  }

  // Apply screenshot permission to native window
  if (typeof window !== 'undefined' && (window as any).Capacitor?.isNativePlatform?.()) {
    AutofillBridge.setSecureWindow({ enable: !updated.allowScreenshots }).catch(() => {});
  }

  // If relaxed offline checkin is enabled, extend deadline to match grace window
  if (updated.relaxedOfflineCheckin && updated.offlineGraceDays > 1) {
    const minMs = updated.offlineGraceDays * 24 * 60 * 60 * 1000;
    const currentDeadline = getOfflineSecurityDeadline();
    if (currentDeadline - Date.now() < minMs) {
      const newDeadline = Date.now() + minMs;
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('nexvault_offline_deadline', new Date(newDeadline).toISOString());
      }
    }
  }

  return updated;
}

export function getOfflineSecurityDeadline(): number {
  if (typeof localStorage === 'undefined') return Date.now() + DEFAULT_OFFLINE_WINDOW_MS;
  const stored = localStorage.getItem('nexvault_offline_deadline');
  if (stored) {
    const time = new Date(stored).getTime();
    if (!isNaN(time)) return time;
  }
  const policy = getSecurityPolicy();
  const graceMs = policy.relaxedOfflineCheckin && policy.offlineGraceDays > 1
    ? policy.offlineGraceDays * 24 * 60 * 60 * 1000
    : DEFAULT_OFFLINE_WINDOW_MS;
  const defaultDeadline = Date.now() + graceMs;
  localStorage.setItem('nexvault_offline_deadline', new Date(defaultDeadline).toISOString());
  return defaultDeadline;
}

function getGraceWindowMs(): number {
  const policy = getSecurityPolicy();
  return policy.relaxedOfflineCheckin && policy.offlineGraceDays > 1
    ? policy.offlineGraceDays * 24 * 60 * 60 * 1000
    : DEFAULT_OFFLINE_WINDOW_MS;
}

function isMobileMeshCurrentlyReachable(): boolean {
  if (!isRelayOpen()) return false;
  const state = loadVault();
  if (!state) return false;
  const localId = state.devicePublicKey;
  for (const pid of onlinePeers.keys()) {
    if (pid && pid !== localId) return true;
  }
  return false;
}

function refreshMobileTokenExpiry(minMs = 30 * 24 * 60 * 60 * 1000) {
  const state = loadVault();
  if (!state) return;
  const existingMs = state.expiresAt ? new Date(state.expiresAt).getTime() : 0;
  const targetMs = Math.max(Number.isFinite(existingMs) ? existingMs : 0, Date.now() + minMs);
  if (!Number.isFinite(existingMs) || targetMs > existingMs + 60 * 60 * 1000) {
    state.expiresAt = new Date(targetMs).toISOString();
    persistEncrypted(state);
    const activeUrl = connectedRelayUrl || state.relayUrl || getSavedRelayUrl();
    if (activeUrl) {
      configureNativeDaemonRelay(activeUrl, state).catch(() => {});
    }
  }
}

export function recordMobileMeshContact() {
  if (typeof localStorage === 'undefined') return;
  const now = Date.now();
  const graceMs = getGraceWindowMs();
  const existing = localStorage.getItem('nexvault_offline_deadline');
  const existingMs = existing ? new Date(existing).getTime() : 0;
  const nextDeadline = Math.max(Number.isFinite(existingMs) ? existingMs : 0, now + graceMs);
  localStorage.setItem('nexvault_offline_deadline', new Date(nextDeadline).toISOString());
  localStorage.setItem('nexvault_last_mesh_contact', new Date(now).toISOString());
  localStorage.removeItem('nexvault_isolated_since');
  refreshMobileTokenExpiry(Math.max(30 * 24 * 60 * 60 * 1000, nextDeadline - now));
}

export function markMobileMeshIsolated() {
  if (typeof localStorage === 'undefined') return;
  if (!isMobileMeshEnrolled()) return;
  if (!localStorage.getItem('nexvault_isolated_since')) {
    localStorage.setItem('nexvault_isolated_since', new Date().toISOString());
  }
  if (!localStorage.getItem('nexvault_offline_deadline')) {
    localStorage.setItem('nexvault_offline_deadline', new Date(Date.now() + getGraceWindowMs()).toISOString());
  }
}

export function touchOfflineHeartbeat() {
  if (typeof localStorage === 'undefined') return;
  // In a mesh, unlocking offline must NOT reset the isolation timer — only reaching a peer does!
  if (isMobileMeshEnrolled() && !isMobileMeshCurrentlyReachable()) {
    markMobileMeshIsolated();
    return;
  }
  const newDeadline = Date.now() + getGraceWindowMs();
  const existing = localStorage.getItem('nexvault_offline_deadline');
  const existingMs = existing ? new Date(existing).getTime() : 0;
  const nextMs = Math.max(Number.isFinite(existingMs) ? existingMs : 0, newDeadline);
  localStorage.setItem('nexvault_offline_deadline', new Date(nextMs).toISOString());
  refreshMobileTokenExpiry();
}

export function manualMobileCheckIn(): { success: boolean; timerPaused?: boolean; error?: string; deadline?: string } {
  const inMesh = isMobileMeshEnrolled();
  const reachable = isMobileMeshCurrentlyReachable();
  if (inMesh) {
    if (reachable) {
      recordMobileMeshContact();
      return {
        success: true,
        timerPaused: true,
        deadline: new Date(getOfflineSecurityDeadline()).toISOString()
      };
    }
    return {
      success: false,
      error: 'This device belongs to an active mesh. Reach a paired peer or request a peer extension — manual standalone check-in is disabled.'
    };
  }
  const newDeadline = new Date(Date.now() + getGraceWindowMs()).toISOString();
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem('nexvault_offline_deadline', newDeadline);
  }
  refreshMobileTokenExpiry();
  return { success: true, deadline: newDeadline };
}

export function getSecurityWindowStatus() {
  const deadline = getOfflineSecurityDeadline();
  const now = Date.now();
  const meshEnrolled = isMobileMeshEnrolled();
  const meshReachable = isMobileMeshCurrentlyReachable();
  const timerPaused = Boolean(meshEnrolled && meshReachable);
  const rawRemaining = Math.max(0, Math.floor((deadline - now) / 1000));
  const remainingSeconds = timerPaused ? Math.max(Math.floor(getGraceWindowMs() / 1000), rawRemaining) : rawRemaining;
  const isolatedSince = typeof localStorage !== 'undefined' ? localStorage.getItem('nexvault_isolated_since') : null;
  const lastMeshContactAt = typeof localStorage !== 'undefined' ? localStorage.getItem('nexvault_last_mesh_contact') : null;
  return {
    isWithinWindow: timerPaused ? true : remainingSeconds > 0,
    deadline: new Date(deadline).toISOString(),
    remainingSeconds,
    isExpired: timerPaused ? false : remainingSeconds <= 0,
    meshEnrolled,
    meshReachable,
    timerPaused,
    isolatedSince,
    lastMeshContactAt,
    canManualExtend: !meshEnrolled,
    canLeaveMesh: !meshEnrolled
  };
}

export function extendOfflineSecurityWindow(duration: string): { success: boolean; duration?: string; expiresAt?: string; error?: string } {
  if (isMobileMeshEnrolled()) {
    return {
      success: false,
      error: 'This device belongs to an active mesh. Manual standalone extensions are disabled — another mesh peer must approve or grant the extension.'
    };
  }
  const durations: Record<string, number> = {
    '1week': 7 * 24 * 60 * 60 * 1000,
    '1month': 30 * 24 * 60 * 60 * 1000,
    '3months': 90 * 24 * 60 * 60 * 1000
  };
  const ms = durations[duration] || durations['1week'];
  const newDeadline = Date.now() + ms;
  const expiresAt = new Date(newDeadline).toISOString();
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem('nexvault_offline_deadline', expiresAt);
  }
  refreshMobileTokenExpiry(Math.max(30 * 24 * 60 * 60 * 1000, ms));
  return { success: true, duration, expiresAt };
}

export function requestPeerSecurityExtension(duration: string): { success: boolean; pendingApproval: boolean; requestId: string; duration: string; expiresAt: string; peersCount: number } {
  const durations: Record<string, number> = {
    '1week': 7 * 24 * 60 * 60 * 1000,
    '1month': 30 * 24 * 60 * 60 * 1000,
    '3months': 90 * 24 * 60 * 60 * 1000
  };
  const ms = durations[duration] || durations['1week'];
  const newDeadline = Date.now() + ms;
  const expiresAt = new Date(newDeadline).toISOString();
  const state = loadVault();

  const requestId = 'ext-req-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  const payload = {
    type: 'extension-approval-request',
    requestId,
    fromDeviceId: state?.devicePublicKey || 'mobile-node',
    fromDeviceName: 'NexVault Mobile (Android)',
    duration,
    newDeadline: expiresAt,
    requestedAt: new Date().toISOString()
  };

  let sentCount = 0;
  if (activeSocket && activeSocket.readyState === WebSocket.OPEN && state) {
    const peers = Array.from(onlinePeers.keys()).filter(pid => pid !== state.devicePublicKey);
    for (const peerId of peers) {
      try {
        sendPeerMessage(peerId, payload, state, activeSocket);
        sentCount++;
      } catch {}
    }
  }

  if (typeof localStorage !== 'undefined') {
    localStorage.setItem('nexvault_pending_extension_request', JSON.stringify({
      requestId,
      duration,
      expiresAt,
      requestedAt: new Date().toISOString()
    }));
  }

  return {
    success: true,
    pendingApproval: true,
    requestId,
    duration,
    expiresAt,
    peersCount: sentCount
  };
}

export function respondToPeerSecurityExtension(peerId: string, requestId: string, duration: string, approved: boolean, reason?: string) {
  const state = loadVault();
  if (!state || !activeSocket || activeSocket.readyState !== WebSocket.OPEN) {
    return { success: false, error: 'Mesh relay socket is not active' };
  }

  const durations: Record<string, number> = {
    '1week': 7 * 24 * 60 * 60 * 1000,
    '1month': 30 * 24 * 60 * 60 * 1000,
    '3months': 90 * 24 * 60 * 60 * 1000
  };
  const ms = durations[duration] || durations['1week'];
  const newDeadline = new Date(Date.now() + ms).toISOString();

  const responsePayload = {
    type: 'extension-approval-response',
    requestId,
    approved: Boolean(approved),
    reason: reason || (approved ? '' : 'Declined by mobile user'),
    approverDeviceId: state.devicePublicKey,
    approverDeviceName: 'NexVault Mobile',
    approverPublicKey: state.x25519PublicKey,
    duration,
    newDeadline,
    timestamp: new Date().toISOString()
  };

  sendPeerMessage(peerId, responsePayload, state, activeSocket);
  return { success: true };
}

export function grantPeerSecurityExtension(targetPeerId: string, duration: string = '1week') {
  const state = loadVault();
  if (!state || !activeSocket || activeSocket.readyState !== WebSocket.OPEN) {
    const reason = 'Relay is not connected';
    if (targetPeerId) {
      peerLatencies.set(targetPeerId, { latencyMs: null, reachable: false, lastSeenAt: Date.now(), rejectReason: reason });
      currentCallbacks?.onPeerUnreachable?.({ peerId: targetPeerId, reason });
      emitMeshPeersUpdate();
    }
    return { success: false, unreachable: true, error: reason };
  }
  if (!targetPeerId || !onlinePeers.has(targetPeerId)) {
    const reason = 'Peer is offline or removed';
    if (targetPeerId) {
      peerLatencies.set(targetPeerId, { latencyMs: null, reachable: false, lastSeenAt: Date.now(), rejectReason: reason });
      currentCallbacks?.onPeerUnreachable?.({ peerId: targetPeerId, reason });
      emitMeshPeersUpdate();
    }
    return { success: false, unreachable: true, error: reason };
  }

  const durations: Record<string, number> = {
    '1week': 7 * 24 * 60 * 60 * 1000,
    '1month': 30 * 24 * 60 * 60 * 1000,
    '3months': 90 * 24 * 60 * 60 * 1000
  };
  const ms = durations[duration] || durations['1week'];
  const newDeadline = new Date(Date.now() + ms).toISOString();
  const grantId = 'grant-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);

  const grantPayload = {
    type: 'extension-grant',
    grantId,
    targetDeviceId: targetPeerId,
    granterDeviceId: state.devicePublicKey,
    granterDeviceName: 'NexVault Mobile',
    granterPublicKey: state.x25519PublicKey,
    duration,
    newDeadline,
    timestamp: new Date().toISOString()
  };

  sendPeerMessage(targetPeerId, grantPayload, state, activeSocket);
  return { success: true, grantId, duration, newDeadline };
}

export function requestPeerToExtend(targetPeerId: string, duration: string = '1week') {
  const state = loadVault();
  if (!state || !activeSocket || activeSocket.readyState !== WebSocket.OPEN) {
    const reason = 'Relay is not connected';
    if (targetPeerId) {
      peerLatencies.set(targetPeerId, { latencyMs: null, reachable: false, lastSeenAt: Date.now(), rejectReason: reason });
      currentCallbacks?.onPeerUnreachable?.({ peerId: targetPeerId, reason });
      emitMeshPeersUpdate();
    }
    return { success: false, unreachable: true, error: reason };
  }
  if (!targetPeerId || !onlinePeers.has(targetPeerId)) {
    const reason = 'Peer is offline or removed';
    if (targetPeerId) {
      peerLatencies.set(targetPeerId, { latencyMs: null, reachable: false, lastSeenAt: Date.now(), rejectReason: reason });
      currentCallbacks?.onPeerUnreachable?.({ peerId: targetPeerId, reason });
      emitMeshPeersUpdate();
    }
    return { success: false, unreachable: true, error: reason };
  }

  const promptPayload = {
    type: 'extension-prompt-request',
    targetDeviceId: targetPeerId,
    fromDeviceId: state.devicePublicKey,
    fromDeviceName: 'NexVault Mobile',
    duration,
    timestamp: new Date().toISOString()
  };

  sendPeerMessage(targetPeerId, promptPayload, state, activeSocket);
  return { success: true };
}

export function emergencyNukeVault() {
  try {
    clearAutofillCredentials();
  } catch {}
  lockVault();
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    localStorage.removeItem('nexvault_mobile_vault');
    localStorage.removeItem('nexvault_mobile_token');
    localStorage.removeItem('nexvault_relay_url');
    localStorage.removeItem('nexvault_offline_deadline');
    localStorage.removeItem('nexvault_autolock_minutes');
    localStorage.removeItem(MESH_ENROLLED_KEY);
    localStorage.removeItem('nexvault_isolated_since');
    localStorage.removeItem('nexvault_last_mesh_contact');
  }
  if (typeof sessionStorage !== 'undefined') {
    sessionStorage.clear();
  }
  return { success: true };
}

export async function mergeNativeAutofillCredentials() {
  if (typeof window === 'undefined' || (window as any).Capacitor?.getPlatform?.() !== 'android') return;
  let pendingResult: any = null;
  try {
    pendingResult = await AutofillBridge.readPendingCredentials();
  } catch {}
  const pendingCredentials = JSON.parse(pendingResult?.credentialsJson || '[]');
  const incoming = Array.isArray(pendingCredentials) ? pendingCredentials : [];
  if (!incoming.length) return;

  const state = loadVault();
  if (!state) return;

  const result = mergeCredentials(state.passwords, incoming, state.devicePublicKey);
  if (result.changed) {
    state.passwords = result.passwords as StoredCredential[];
    saveVault(state);
    notifyVaultUpdated();
  }
  try {
    await AutofillBridge.clearPendingCredentials();
  } catch {}
}

export async function openAutofillSettings() {
  return AutofillBridge.openSettings();
}

export async function isAutofillEnabled(): Promise<boolean> {
  try {
    const result = await AutofillBridge.isEnabled();
    return !!result?.enabled;
  } catch {
    return false;
  }
}

export async function openAccessibilitySettings() {
  return AutofillBridge.openAccessibilitySettings();
}

export async function isAccessibilityEnabled(): Promise<boolean> {
  try {
    const res = await AutofillBridge.isAccessibilityEnabled();
    return !!res?.enabled;
  } catch {
    return false;
  }
}

export async function openAppDetailsSettings(): Promise<void> {
  return AutofillBridge.openAppDetailsSettings();
}

export async function getAutofillDiagnosticStatus(): Promise<{
  sdkInt: number;
  hasRestrictedSettings: boolean;
  packageName: string;
  isAccessibilityEnabled: boolean;
  isAutofillEnabled: boolean;
}> {
  try {
    return await AutofillBridge.getDiagnosticStatus();
  } catch {
    return {
      sdkInt: 0,
      hasRestrictedSettings: false,
      packageName: 'com.nexvault.app',
      isAccessibilityEnabled: false,
      isAutofillEnabled: false
    };
  }
}

export async function setSecureWindow(enable: boolean): Promise<void> {
  try {
    await AutofillBridge.setSecureWindow({ enable });
  } catch {}
}

export async function openChrome(): Promise<void> {
  try {
    await AutofillBridge.openChrome();
  } catch {}
}

// Sealed box encryption (X25519)
function encryptBox(messageStr: string, recipientPublicKeyBase64: string) {
  const messageBytes = naclUtil.decodeUTF8(messageStr);
  const recipientPublicKey = naclUtil.decodeBase64(recipientPublicKeyBase64);
  const ephemeralKeyPair = nacl.box.keyPair();
  const nonce = nacl.randomBytes(24);
  const encrypted = nacl.box(messageBytes, nonce, recipientPublicKey, ephemeralKeyPair.secretKey);
  if (!encrypted) throw new Error('Encryption failed');
  return {
    ciphertext: naclUtil.encodeBase64(encrypted),
    nonce: naclUtil.encodeBase64(nonce),
    ephemeralPublicKey: naclUtil.encodeBase64(ephemeralKeyPair.publicKey)
  };
}

function decryptBox(encryptedData: any, recipientSecretKeyBytes: Uint8Array): string {
  const ciphertext = naclUtil.decodeBase64(encryptedData.ciphertext);
  const nonce = naclUtil.decodeBase64(encryptedData.nonce);
  const ephemeralPublicKey = naclUtil.decodeBase64(encryptedData.ephemeralPublicKey);
  const decrypted = nacl.box.open(ciphertext, nonce, ephemeralPublicKey, recipientSecretKeyBytes);
  if (!decrypted) throw new Error('Decryption failed');
  return naclUtil.encodeUTF8(decrypted);
}

// RFC 6238 TOTP in browser Web Crypto API
function base32Decode(value: string): Uint8Array {
  const clean = value.replace(/\s+/g, '').toUpperCase().replace(/=+$/, '');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of clean) {
    const val = alphabet.indexOf(ch);
    if (val < 0) continue;
    bits += val.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return new Uint8Array(bytes);
}

export async function calculateTotpCode(secret: string, period = 30, digits = 6): Promise<string> {
  try {
    const keyBytes = base32Decode(secret);
    if (!keyBytes.length) return '000000';
    const counter = Math.floor(Date.now() / 1000 / period);
    const counterBytes = new Uint8Array(8);
    const view = new DataView(counterBytes.buffer);
    view.setBigUint64(0, BigInt(counter));

    const cryptoKey = await crypto.subtle.importKey(
      'raw',
      keyBytes as unknown as ArrayBuffer,
      { name: 'HMAC', hash: 'SHA-1' },
      false,
      ['sign']
    );

    const signature = await crypto.subtle.sign('HMAC', cryptoKey, counterBytes);
    const sigBytes = new Uint8Array(signature);
    const offset = sigBytes[sigBytes.length - 1] & 0x0f;
    const binary =
      ((sigBytes[offset] & 0x7f) << 24) |
      ((sigBytes[offset + 1] & 0xff) << 16) |
      ((sigBytes[offset + 2] & 0xff) << 8) |
      (sigBytes[offset + 3] & 0xff);

    const otp = binary % 10 ** digits;
    return otp.toString().padStart(digits, '0');
  } catch {
    return '000000';
  }
}

function handleExtensionResponse(payload: any, callbacks?: GridCallbacks) {
  if (payload.approved) {
    const expiresAt = payload.newDeadline || payload.expiresAt;
    const duration = payload.duration || '1month';
    const approverName = payload.approverDeviceName || payload.deviceName || 'Mesh Peer';
    if (expiresAt && typeof localStorage !== 'undefined') {
      localStorage.setItem('nexvault_offline_deadline', expiresAt);
      localStorage.setItem('nexvault_extension_info', JSON.stringify({
        duration,
        expiresAt,
        approverName,
        approvedAt: new Date().toISOString()
      }));
      localStorage.removeItem('nexvault_pending_extension_request');
    }
    callbacks?.onLog?.(`🎉 Security window extended (${duration}) by ${approverName}!`);
    callbacks?.onExtensionApproved?.({ duration, expiresAt, approverName });
  } else {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('nexvault_pending_extension_request');
    }
    callbacks?.onLog?.(`❌ Security window extension was declined: ${payload.reason || 'Declined'}`);
    callbacks?.onExtensionRejected?.({ reason: payload.reason || 'Declined by peer' });
  }
}

function handleExtensionGrant(
  grant: any,
  from: string,
  callbacks?: GridCallbacks,
  state?: MobileVaultState | null,
  socket?: WebSocket | null
) {
  if (!grant || !grant.newDeadline) return;
  const deadline = grant.newDeadline;
  const duration = grant.duration || '1week';
  const granterName = grant.granterDeviceName || from;

  if (typeof localStorage !== 'undefined') {
    localStorage.setItem('nexvault_offline_deadline', deadline);
    localStorage.setItem('nexvault_extension_info', JSON.stringify({
      duration,
      expiresAt: deadline,
      approverName: granterName,
      grantedByPeer: true,
      approvedAt: new Date().toISOString()
    }));
  }

  callbacks?.onLog?.(`⚡ SAFE PERIOD EXTENDED by peer "${granterName}" until ${deadline}!`);
  callbacks?.onExtensionGrantReceived?.({
    grantId: grant.grantId,
    from,
    granterDeviceName: granterName,
    duration,
    newDeadline: deadline
  });

  if (state && socket && socket.readyState === WebSocket.OPEN) {
    const ack = {
      type: 'extension-grant-ack',
      grantId: grant.grantId,
      targetDeviceId: from,
      fromDeviceId: state.devicePublicKey,
      fromDeviceName: 'NexVault Mobile',
      accepted: true,
      newDeadline: deadline
    };
    sendPeerMessage(from, ack, state, socket);
  }
}

function handleControlPingPong(from: string, msg: any, state: MobileVaultState, socket: WebSocket | null): boolean {
  if (!msg || typeof msg !== 'object') return false;
  if (msg.type === 'mesh-ping') {
    if (socket && socket.readyState === WebSocket.OPEN) {
      try {
        socket.send(JSON.stringify({
          type: 'signal',
          to: from,
          ...(msg.pingId ? { refId: msg.pingId } : {}),
          payload: {
            type: 'mesh-pong',
            pingId: msg.pingId,
            sentAt: msg.sentAt,
            respondedAt: Date.now(),
            fromDeviceId: state.devicePublicKey,
            fromDeviceName: 'NextVault Mobile Mesh Node'
          }
        }));
      } catch {}
    }
    return true;
  }
  if (msg.type === 'mesh-pong') {
    const now = Date.now();
    const pending = msg.pingId ? pendingPings.get(msg.pingId) : undefined;
    const sentAt = pending?.sentAt || Number(msg.sentAt) || now;
    const latencyMs = Math.max(1, now - sentAt);
    const prevOnline = onlinePeers.get(from);
    onlinePeers.set(from, {
      deviceId: from,
      publicKey: prevOnline?.publicKey || remotePeerKeys.get(from) || '',
      deviceName: msg.fromDeviceName || prevOnline?.deviceName || 'Desktop Node',
      lastSeenAt: now
    });
    peerLatencies.set(from, {
      latencyMs,
      reachable: true,
      lastSeenAt: now,
      rejectReason: null
    });
    const result: MeshPingResult = {
      peerId: from,
      reachable: true,
      rejected: false,
      latencyMs,
      deviceName: msg.fromDeviceName || prevOnline?.deviceName
    };
    if (pending && msg.pingId) {
      resolvePendingPing(msg.pingId, result);
    } else {
      currentCallbacks?.onPingResult?.(result);
      emitMeshPeersUpdate();
    }
    return true;
  }
  return false;
}

export function pingMobilePeer(peerId: string, timeoutMs = 2500): Promise<MeshPingResult> {
  const state = loadVault();
  if (!peerId || !state) {
    return Promise.resolve({ peerId: peerId || '', reachable: false, rejected: true, latencyMs: null, reason: 'Vault is locked' });
  }
  if (!activeSocket || activeSocket.readyState !== WebSocket.OPEN) {
    const result: MeshPingResult = {
      peerId,
      reachable: false,
      rejected: true,
      latencyMs: null,
      reason: 'Relay is not connected'
    };
    peerLatencies.set(peerId, { latencyMs: null, reachable: false, lastSeenAt: Date.now(), rejectReason: result.reason! });
    currentCallbacks?.onPingResult?.(result);
    emitMeshPeersUpdate();
    return Promise.resolve(result);
  }

  const pingId = 'ping-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  const sentAt = Date.now();

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (!pendingPings.has(pingId)) return;
      const reason = 'No response from peer (timeout)';
      onlinePeers.delete(peerId);
      peerLatencies.set(peerId, { latencyMs: null, reachable: false, lastSeenAt: Date.now(), rejectReason: reason });
      currentCallbacks?.onPeerUnreachable?.({ peerId, refId: pingId, reason });
      resolvePendingPing(pingId, {
        peerId,
        reachable: false,
        rejected: true,
        latencyMs: null,
        reason
      });
    }, timeoutMs);

    pendingPings.set(pingId, { peerId, sentAt, timer, resolve });

    try {
      activeSocket!.send(JSON.stringify({
        type: 'signal',
        to: peerId,
        refId: pingId,
        payload: {
          type: 'mesh-ping',
          pingId,
          sentAt,
          fromDeviceId: state.devicePublicKey,
          fromDeviceName: 'NextVault Mobile Mesh Node'
        }
      }));
    } catch (err: any) {
      resolvePendingPing(pingId, {
        peerId,
        reachable: false,
        rejected: true,
        latencyMs: null,
        reason: err?.message || 'Failed to send ping'
      });
    }
  });
}

export async function pingAllMobilePeers(timeoutMs = 2500): Promise<{ relayConnected: boolean; results: MeshPingResult[] }> {
  const state = loadVault();
  const relayConnected = isRelayOpen();
  if (!state) return { relayConnected: false, results: [] };
  const targets = new Set<string>();
  for (const raw of (state.trustedPeers || [])) {
    const pid = typeof raw === 'string' ? raw : raw?.deviceId;
    if (pid && pid !== state.devicePublicKey) targets.add(pid);
  }
  for (const pid of onlinePeers.keys()) {
    if (pid && pid !== state.devicePublicKey) targets.add(pid);
  }
  if (targets.size === 0) return { relayConnected, results: [] };
  const results = await Promise.all(Array.from(targets).map(pid => pingMobilePeer(pid, timeoutMs)));
  return { relayConnected, results };
}

function sendVaultSyncRequest(peerId: string, state: MobileVaultState, socket: WebSocket) {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  sendPeerMessage(peerId, {
    type: 'vault-sync-request',
    fromDeviceId: state.devicePublicKey,
    fromDeviceName: 'NextVault Mobile Mesh Node',
    publicKey: state.x25519PublicKey
  }, state, socket);
}

function handleIncomingMobileSignal(from: string, payload: any, socketOrState: any, socketOrCallbacks?: any, maybeCallbacks?: any) {
  if (!payload || typeof payload !== 'object') return;

  const state = loadVault();
  if (!state) return;

  let socket: WebSocket | null = null;
  let callbacks: GridCallbacks | undefined;

  if (socketOrState && typeof socketOrState.send === 'function') {
    socket = socketOrState;
    callbacks = socketOrCallbacks;
  } else {
    socket = socketOrCallbacks;
    callbacks = maybeCallbacks;
  }

  // Record that we heard directly from this peer
  if (from && from !== state.devicePublicKey && !onlinePeers.has(from)) {
    onlinePeers.set(from, {
      deviceId: from,
      publicKey: remotePeerKeys.get(from) || '',
      deviceName: 'Mesh Peer',
      lastSeenAt: Date.now()
    });
    emitMeshPeersUpdate();
  }

  // 1. Direct encrypted tunnel message
  if (payload.type === 'encrypted') {
    try {
      const mySecretKey = naclUtil.decodeBase64(state.x25519SecretKey);
      const decryptedStr = decryptBox(payload.payload, mySecretKey);
      const decrypted = JSON.parse(decryptedStr);
      if (handleControlPingPong(from, decrypted, state, socket || activeSocket)) {
        return;
      }
      if (decrypted.type === 'vault-sync') {
        applyVaultSync(decrypted.vaultData, callbacks, from, socket || undefined);
      } else if (decrypted.type === 'vault-sync-request' && (socket || activeSocket)) {
        if (decrypted.publicKey) {
          remotePeerKeys.set(from, decrypted.publicKey);
        }
        broadcastVaultToPeer(from, socket || activeSocket, false);
      } else if (decrypted.type === 'credential-deleted') {
        handleCredentialDeleted(decrypted);
      } else if (decrypted.type === 'extension-approval-request') {
        const req: PeerExtensionRequest = {
          requestId: decrypted.requestId,
          from,
          deviceName: decrypted.fromDeviceName || decrypted.deviceName || 'Mesh Peer',
          duration: decrypted.duration || '1month',
          newDeadline: decrypted.newDeadline || '',
          requestedAt: decrypted.requestedAt || new Date().toISOString()
        };
        callbacks?.onLog?.(`🔔 Extension request received from "${req.deviceName}" (${req.duration})`);
        callbacks?.onIncomingExtensionRequest?.(req);
      } else if (decrypted.type === 'extension-approval-response' || decrypted.type === 'extension-approval') {
        handleExtensionResponse(decrypted, callbacks);
      } else if (decrypted.type === 'extension-grant') {
        handleExtensionGrant(decrypted, from, callbacks, state, socket || activeSocket);
      } else if (decrypted.type === 'extension-grant-ack') {
        callbacks?.onLog?.(`✓ Peer confirmed safe period extension applied!`);
        callbacks?.onExtensionGrantAcknowledged?.(decrypted);
      } else if (decrypted.type === 'extension-prompt-request') {
        callbacks?.onLog?.(`🔔 Peer "${decrypted.fromDeviceName || from}" prompted you to extend safe period`);
        callbacks?.onExtensionPromptReceived?.(decrypted);
      }
      return;
    } catch (err: any) {
      console.error('[MobileGrid] Error decrypting signal:', err);
      return;
    }
  }

  // Control-plane real ping/pong
  if (handleControlPingPong(from, payload, state, socket || activeSocket)) {
    return;
  }

  // 1b. Plain credential-deleted message
  if (payload.type === 'credential-deleted') {
    handleCredentialDeleted(payload);
    return;
  }

  // 1c. Plain extension requests & responses
  if (payload.type === 'extension-approval-request') {
    const req: PeerExtensionRequest = {
      requestId: payload.requestId,
      from,
      deviceName: payload.fromDeviceName || payload.deviceName || 'Mesh Peer',
      duration: payload.duration || '1month',
      newDeadline: payload.newDeadline || '',
      requestedAt: payload.requestedAt || new Date().toISOString()
    };
    callbacks?.onLog?.(`🔔 Extension request received from "${req.deviceName}" (${req.duration})`);
    callbacks?.onIncomingExtensionRequest?.(req);
    return;
  }

  if (payload.type === 'extension-approval-response' || payload.type === 'extension-approval') {
    handleExtensionResponse(payload, callbacks);
    return;
  }

  if (payload.type === 'extension-grant') {
    handleExtensionGrant(payload, from, callbacks, state, socket || activeSocket);
    return;
  }

  if (payload.type === 'extension-grant-ack') {
    callbacks?.onLog?.(`✓ Peer confirmed safe period extension applied!`);
    callbacks?.onExtensionGrantAcknowledged?.(payload);
    return;
  }

  if (payload.type === 'extension-prompt-request') {
    callbacks?.onLog?.(`🔔 Peer "${payload.fromDeviceName || from}" prompted you to extend safe period`);
    callbacks?.onExtensionPromptReceived?.(payload);
    return;
  }

  // 2. Pairing approved by peer!
  if (payload.type === 'pair-approved') {
    const devName = payload.fromDeviceName || payload.deviceName || from;
    addTrustedPeer({
      deviceId: from,
      publicKey: payload.publicKey,
      deviceName: devName
    }, state);
    if (payload.publicKey) {
      remotePeerKeys.set(from, payload.publicKey);
    }
    onlinePeers.set(from, {
      deviceId: from,
      publicKey: payload.publicKey || remotePeerKeys.get(from) || '',
      deviceName: devName,
      lastSeenAt: Date.now()
    });
    peerLatencies.set(from, {
      latencyMs: peerLatencies.get(from)?.latencyMs ?? null,
      reachable: true,
      lastSeenAt: Date.now(),
      rejectReason: null
    });
    emitMeshPeersUpdate();
    callbacks?.onLog?.(`✅ PAIRING APPROVED by "${devName}"!`);
    callbacks?.onStatusChange?.('paired');
    callbacks?.onPairApproved?.({ deviceId: from, deviceName: devName, publicKey: payload.publicKey });

    // Bidirectional sync: send our vault and request peer's vault
    callbacks?.onLog?.('Synchronizing vault bidirectionally with mesh peer...');
    if (socket) {
      broadcastVaultToPeer(from, socket, false);
      sendVaultSyncRequest(from, state, socket);
    }
    return;
  }

  // 3. Pairing rejected
  if (payload.type === 'pair-rejected') {
    callbacks?.onLog?.(`❌ Pairing declined by peer: ${payload.reason || 'Declined'}`);
    return;
  }

  // 4. Incoming pair request from another device
  if (payload.type === 'pair-request') {
    if (payload.publicKey) {
      remotePeerKeys.set(from, payload.publicKey);
    }

    // A. Check if the incoming request matches active pairing code generated on this mobile node
    if (activeMobilePairingCode && activeMobilePairingCode.code && payload.code === activeMobilePairingCode.code) {
      if (Date.now() < activeMobilePairingCode.expiresAt) {
        activeMobilePairingCode = null;
        callbacks?.onLog?.(`✨ Valid pairing code matched from "${payload.fromDeviceName || from}". Auto-approving & syncing.`);
        addTrustedPeer({
          deviceId: from,
          publicKey: payload.publicKey,
          deviceName: payload.fromDeviceName || from
        }, state);
        if (socket) {
          socket.send(JSON.stringify({
            type: 'signal',
            to: from,
            payload: {
              type: 'pair-approved',
              fromDeviceId: state.devicePublicKey,
              fromDeviceName: 'NextVault Mobile Mesh Node',
              publicKey: state.x25519PublicKey
            }
          }));
          broadcastVaultToPeer(from, socket, false);
        }
        callbacks?.onStatusChange?.('paired');
        callbacks?.onPairApproved?.({ deviceId: from, deviceName: payload.fromDeviceName || from, publicKey: payload.publicKey });
        return;
      }
    }

    // B. Check if peer is already trusted
    if (isPeerTrusted(from, state)) {
      callbacks?.onLog?.(`Mesh peer "${payload.fromDeviceName || from}" is already trusted. Auto-accepting.`);
      if (socket) {
        socket.send(JSON.stringify({
          type: 'signal',
          to: from,
          payload: {
            type: 'pair-approved',
            fromDeviceId: state.devicePublicKey,
            fromDeviceName: 'NextVault Mobile Mesh Node',
            publicKey: state.x25519PublicKey
          }
        }));
        broadcastVaultToPeer(from, socket, false);
      }
      return;
    }

    pendingIncomingRequests.set(from, {
      from,
      deviceName: payload.fromDeviceName || from,
      publicKey: payload.publicKey,
      code: payload.code
    });
    callbacks?.onLog?.(`🔔 Incoming pairing request from "${payload.fromDeviceName || from}"`);
    callbacks?.onIncomingPairRequest?.({
      from,
      deviceName: payload.fromDeviceName || from,
      publicKey: payload.publicKey,
      code: payload.code
    });
    return;
  }

  // 5. Plain vault-sync payload
  if (payload.type === 'vault-sync') {
    applyVaultSync(payload.vaultData, callbacks, from, socket || undefined);
    return;
  }

  // 6. Peer requested vault sync from us
  if (payload.type === 'vault-sync-request' && socket) {
    broadcastVaultToPeer(from, socket, false);
  }
}

const vaultUpdatedListeners: (() => void)[] = [];
function notifyVaultUpdated() {
  vaultUpdatedListeners.forEach(fn => {
    try { fn(); } catch (err) { console.error('[MobileGrid] Error in onVaultUpdated listener:', err); }
  });
}

function handleCredentialDeleted(data: { itemType: 'password' | 'otp'; service: string; username?: string; deletedAt?: number; timestamp?: number }) {
  if (!data || !data.service) return;
  const state = loadVault();
  if (!state) return;

  const target = normalizeDomain(data.service);
  const targetUser = String(data.username || '').trim().toLowerCase();
  const deletedAt = Number(data.deletedAt) || Number(data.timestamp) || Date.now();
  if (!state.deletedRecords) state.deletedRecords = [];

  let stateChanged = false;

  if (data.itemType === 'otp') {
    const localIdx = state.otps.findIndex(o => normalizeDomain(o.service) === target);
    if (localIdx >= 0) {
      const localUpdatedAt = Number(state.otps[localIdx].updatedAt) || (state.otps[localIdx].createdAt ? new Date(state.otps[localIdx].createdAt).getTime() : 0);
      if (deletedAt >= localUpdatedAt) {
        state.otps.splice(localIdx, 1);
        stateChanged = true;
      }
    }
  } else {
    const localIdx = state.passwords.findIndex(p => {
      if (normalizeDomain(p.service) !== target) return false;
      if (targetUser) return (p.username || '').trim().toLowerCase() === targetUser;
      return true;
    });
    if (localIdx >= 0) {
      const localUpdatedAt = Number(state.passwords[localIdx].updatedAt) || (state.passwords[localIdx].createdAt ? new Date(state.passwords[localIdx].createdAt).getTime() : 0);
      if (deletedAt >= localUpdatedAt) {
        state.passwords.splice(localIdx, 1);
        stateChanged = true;
      }
    }
  }

  const existingTombIdx = state.deletedRecords.findIndex(d => normalizeDomain(d.service) === target && d.type === data.itemType);
  if (existingTombIdx >= 0) {
    if (deletedAt > state.deletedRecords[existingTombIdx].deletedAt) {
      state.deletedRecords[existingTombIdx].deletedAt = deletedAt;
    }
  } else {
    state.deletedRecords.push({ service: data.service, type: data.itemType, deletedAt });
  }

  saveVault(state);
  console.log(`[MobileGrid] Processed remote deletion of ${data.itemType}: "${data.service}" (deletedAt=${deletedAt})`);
  if (stateChanged) {
    notifyVaultUpdated();
  }
}

function applyVaultSync(vaultData: any, callbacks?: GridCallbacks, fromPeerId?: string, socket?: WebSocket) {
  if (!vaultData) return;
  const state = loadVault();
  if (!state) return;
  if (!state.deletedRecords) state.deletedRecords = [];

  const result = SyncEngine.reconcileVaultData(state, vaultData, fromPeerId);

  if (result.stateChanged) {
    state.passwords = result.passwords as StoredCredential[];
    state.otps = result.otps as StoredOTP[];
    state.deletedRecords = result.deletedRecords as any;
    saveVault(state);
    const cb = callbacks || currentCallbacks;
    const importedCount = (result.stats?.appliedPasswords || 0) + (result.stats?.appliedOtps || 0);
    cb?.onLog?.(`🔄 Vault synchronized from peer: ${result.stats?.appliedPasswords || 0} passwords, ${result.stats?.appliedOtps || 0} OTPs updated.`);
    cb?.onVaultSynced?.(importedCount);
    notifyVaultUpdated();
  }

  // If this sync wasn't already a reply and from a specific peer, reply back with our reconciled state
  if (fromPeerId && fromPeerId !== '*' && socket && !vaultData.isReply) {
    broadcastVaultToPeer(fromPeerId, socket, true);
  }
}

function getOnlinePeerIds(state: MobileVaultState): string[] {
  if (!isRelayOpen()) return [];
  const ids: string[] = [];
  for (const pid of onlinePeers.keys()) {
    if (pid && pid !== state.devicePublicKey) ids.push(pid);
  }
  return ids;
}

function getActiveAndTrustedPeers(state: MobileVaultState): string[] {
  const ids = new Set<string>();
  if (state.trustedPeers) {
    for (const p of state.trustedPeers) {
      const pid = typeof p === 'string' ? p : p.deviceId;
      if (pid && pid !== state.devicePublicKey) ids.add(pid);
    }
  }
  for (const pid of onlinePeers.keys()) {
    if (pid && pid !== state.devicePublicKey) ids.add(pid);
  }
  return Array.from(ids);
}

function sendPeerMessage(peerId: string, payload: any, _state: MobileVaultState, socket: WebSocket, refId?: string) {
  if (peerId === '*') {
    try {
      socket.send(JSON.stringify({
        type: 'signal',
        to: '*',
        ...(refId ? { refId } : {}),
        payload
      }));
    } catch {}
    return;
  }

  // Prefer live peer X25519 key from relay room over potentially stale cached key
  const remotePubKey = onlinePeers.get(peerId)?.publicKey || remotePeerKeys.get(peerId);
  if (remotePubKey) {
    try {
      const encrypted = encryptBox(JSON.stringify(payload), remotePubKey);
      socket.send(JSON.stringify({
        type: 'signal',
        to: peerId,
        ...(refId ? { refId } : {}),
        payload: { type: 'encrypted', payload: encrypted }
      }));
      return;
    } catch (err) {
      console.warn('[MobileGrid] Failed to encrypt message for peer, falling back to control signal:', err);
    }
  }

  try {
    socket.send(JSON.stringify({
      type: 'signal',
      to: peerId,
      ...(refId ? { refId } : {}),
      payload
    }));
  } catch {}
}

function broadcastVaultToPeer(peerId: string, arg2: any, arg3?: any, arg4?: any) {
  let socket: WebSocket | null = null;
  let isReply = false;
  let state: MobileVaultState | null = null;

  if (arg2 && typeof (arg2 as any).send === 'function') {
    // Called as: (peerId, socket, isReply)
    socket = arg2;
    isReply = Boolean(arg3);
    state = loadVault();
  } else {
    // Called as: (peerId, state, socket, isReply)
    state = loadVault() || arg2;
    socket = arg3;
    isReply = Boolean(arg4);
  }

  if (!state || !socket || socket.readyState !== WebSocket.OPEN) return;

  const wirePayload = SyncEngine.prepareSyncPayload(state);
  const payloadData = {
    type: 'vault-sync',
    vaultData: {
      ...wirePayload,
      timestamp: Date.now(),
      isReply
    }
  };

  sendPeerMessage(peerId, payloadData, state, socket);
}

function getOrCreateMobileDeviceKeys(): { devicePublicKey: string; deviceSecretKey: string; x25519PublicKey: string; x25519SecretKey: string } {
  try {
    const savedId = localStorage.getItem('nexvault_device_id');
    const savedEdSec = localStorage.getItem('nexvault_device_ed_sec');
    const savedXPub = localStorage.getItem('nexvault_device_x_pub');
    const savedXSec = localStorage.getItem('nexvault_device_x_sec');
    if (savedId && savedEdSec && savedXPub && savedXSec) {
      return {
        devicePublicKey: savedId,
        deviceSecretKey: savedEdSec,
        x25519PublicKey: savedXPub,
        x25519SecretKey: savedXSec
      };
    }
  } catch {}

  const deviceEdKeys = nacl.sign.keyPair();
  const deviceXKeys = nacl.box.keyPair();
  const devicePublicKey = 'mobile-' + naclUtil.encodeBase64(deviceEdKeys.publicKey).slice(0, 16).replace(/[/+=]/g, '');
  const deviceSecretKey = naclUtil.encodeBase64(deviceEdKeys.secretKey);
  const x25519PublicKey = naclUtil.encodeBase64(deviceXKeys.publicKey);
  const x25519SecretKey = naclUtil.encodeBase64(deviceXKeys.secretKey);

  try {
    localStorage.setItem('nexvault_device_id', devicePublicKey);
    localStorage.setItem('nexvault_device_ed_sec', deviceSecretKey);
    localStorage.setItem('nexvault_device_x_pub', x25519PublicKey);
    localStorage.setItem('nexvault_device_x_sec', x25519SecretKey);
  } catch {}

  return {
    devicePublicKey,
    deviceSecretKey,
    x25519PublicKey,
    x25519SecretKey
  };
}

export function initMobileVault() {
  if (typeof window === 'undefined') return;
  if ((window as any).nexVault && (window as any).nexVault.__isMobileReady) return;

  (window as any).nexVault = {
    __isMobileReady: true,

    async getVaultProfile() {
      const prof = getStoredProfile();
      if (!prof) return { hasUser: false };
      return {
        hasUser: true,
        username: prof.username,
        tokenId: prof.tokenId,
        bootstrapToken: {
          tokenId: prof.tokenId,
          publicKey: prof.publicKey,
          signature: prof.signature,
          expiresAt: prof.expiresAt
        }
      };
    },

    isUnlocked() {
      return isVaultUnlocked();
    },

    lock() {
      lockVault();
    },

    async initializeNewUser(username: string, password: string) {
      // 1. Root authority keypair (ed25519)
      const authorityKeys = nacl.sign.keyPair();
      const authorityPub = naclUtil.encodeBase64(authorityKeys.publicKey);

      // 2. Token generation & signing
      const tokenId = 'nexvault-' + Date.now().toString(36) + '-' + Math.random().toString(36).substring(2, 8);
      const signature = naclUtil.encodeBase64(nacl.sign.detached(naclUtil.decodeUTF8(tokenId), authorityKeys.secretKey));
      const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

      // 3. Local unique device keypairs (ed25519 and X25519)
      const { devicePublicKey, deviceSecretKey, x25519PublicKey, x25519SecretKey } = getOrCreateMobileDeviceKeys();

      const state: MobileVaultState = {
        username,
        derivedKeyHash: '',
        tokenId,
        publicKey: authorityPub,
        signature,
        expiresAt,
        devicePublicKey,
        deviceSecretKey,
        x25519PublicKey,
        x25519SecretKey,
        relayUrl: getDefaultRelayUrl(),
        trustedPeers: [],
        passwords: [],
        otps: []
      };

      lockVault();
      isManuallyStopped = false;
      await startSession(password, state);
      syncAutofillCredentials(state);

      const bootstrapToken = {
        tokenId,
        publicKey: authorityPub,
        signature,
        expiresAt
      };

      return {
        success: true,
        tokenId,
        publicKey: authorityPub,
        bootstrapToken
      };
    },

    async initializeExistingUser(
      tokenId: string,
      publicKey: string,
      signature: string,
      password: string,
      expiresAt: string
    ) {
      if (!tokenId || !publicKey || !signature) {
        throw new Error('Incomplete bootstrap token');
      }

      // Verify ed25519 token signature
      const isValid = nacl.sign.detached.verify(
        naclUtil.decodeUTF8(tokenId),
        naclUtil.decodeBase64(signature),
        naclUtil.decodeBase64(publicKey)
      );

      if (!isValid) {
        throw new Error('Invalid bootstrap token signature');
      }

      const env = readEnvelope();
      const legacy = env ? null : readLegacyVault();
      const isExistingLocalVault = Boolean(env || legacy);

      // Only enforce bootstrap token expiresAt when enrolling a brand-new mobile device.
      // An already-initialized local vault uses the mesh-aware offline isolation timer instead.
      if (!isExistingLocalVault && expiresAt && Date.now() >= new Date(expiresAt).getTime()) {
        throw new Error('Bootstrap token is expired');
      }

      lockVault();
      isManuallyStopped = false;

      if (env) {
        const unlockedState = await unlockEnvelope(password, env);
        // Adopt verified bootstrap token updates and keep local token expiry fresh
        const refreshedExpiry = new Date(Math.max(
          expiresAt ? (new Date(expiresAt).getTime() || 0) : 0,
          Date.now() + 30 * 24 * 60 * 60 * 1000
        )).toISOString();
        if (tokenId && publicKey && signature) {
          unlockedState.tokenId = tokenId;
          unlockedState.publicKey = publicKey;
          unlockedState.signature = signature;
          unlockedState.expiresAt = refreshedExpiry;
        }
        if (unlockedState.trustedPeers && unlockedState.trustedPeers.length > 0) {
          markMobileMeshEnrolled(unlockedState);
        }
        persistEncrypted(unlockedState);
      } else if (legacy) {
        // One-time migration of the old plaintext vault into the encrypted envelope.
        const check = await legacyDeriveKey(password, legacy.publicKey);
        if (legacy.derivedKeyHash !== check) throw new Error('Invalid master password');
        legacy.derivedKeyHash = '';
        legacy.expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
        if (legacy.trustedPeers && legacy.trustedPeers.length > 0) {
          markMobileMeshEnrolled(legacy);
        }
        await startSession(password, legacy);
      } else {
        const { devicePublicKey, deviceSecretKey, x25519PublicKey, x25519SecretKey } = getOrCreateMobileDeviceKeys();

        await startSession(password, {
          username: `mobile-${tokenId.slice(-6)}`,
          derivedKeyHash: '',
          tokenId,
          publicKey,
          signature,
          expiresAt: expiresAt || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
          devicePublicKey,
          deviceSecretKey,
          x25519PublicKey,
          x25519SecretKey,
          relayUrl: getDefaultRelayUrl(),
          trustedPeers: [],
          passwords: [],
          otps: []
        });
      }

      return { success: true, tokenId };
    },

    async startNexGrid(arg1?: any, arg2?: any) {
      let callbacks: GridCallbacks | undefined;
      let options: { relayUrl?: string } | undefined;
      if (arg1 && (typeof arg1.onLog === 'function' || typeof arg1.onStatusChange === 'function' || typeof arg1.onVaultSynced === 'function')) {
        callbacks = arg1;
        options = arg2;
      } else {
        options = arg1;
        callbacks = arg2;
      }
      currentCallbacks = callbacks || null;
      isManuallyStopped = false;
      const state = loadVault();
      if (!state) throw new Error('Vault is locked or uninitialized');

      const relayUrl = options?.relayUrl?.trim() || getSavedRelayUrl() || state.relayUrl || getDefaultRelayUrl();
      state.relayUrl = relayUrl;
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('nexvault_relay_url', relayUrl);
        }
      } catch {}
      saveVault(state);

      if (activeSocket && activeSocket.readyState === WebSocket.OPEN) {
        if (connectedRelayUrl === relayUrl) {
          callbacks?.onLog?.('NexGrid is already connected to ' + relayUrl);
          try {
            activeSocket.send(JSON.stringify({ type: 'peer-discover', tokenId: state.tokenId }));
          } catch {}
          emitMeshPeersUpdate();
          return { success: true, peers: Array.from(onlinePeers.values()) };
        }
        // Relay URL changed: close old socket cleanly before connecting to new URL
        try {
          const oldSock = activeSocket;
          activeSocket = null;
          connectedRelayUrl = null;
          onlinePeers.clear();
          oldSock.onclose = null;
          oldSock.onerror = null;
          oldSock.onmessage = null;
          oldSock.close();
        } catch {}
      }

      callbacks?.onLog?.(`Connecting to relay: ${relayUrl}...`);
      callbacks?.onStatusChange?.('connecting');

      return new Promise((resolve) => {
        let resolved = false;
        try {
          const socket = new WebSocket(relayUrl);
          activeSocket = socket;

          const connTimeout = setTimeout(() => {
            if (!resolved) {
              resolved = true;
              callbacks?.onLog?.('Relay connection timed out. Check network or server URL.');
              callbacks?.onStatusChange?.('disconnected');
              emitMeshPeersUpdate();
              resolve({ success: false, error: 'Connection timed out' });
            }
          }, 8000);

          socket.onopen = () => {
            connectedRelayUrl = relayUrl;
            callbacks?.onLog?.('Connected to relay. Authenticating with account token...');
            callbacks?.onStatusChange?.('connected');
            emitMeshPeersUpdate();

            const current = loadVault() || state;
            // Sync latest relay credentials to native Android background daemon so it can
            // take over seamlessly when the app is backgrounded or swiped closed from Recents.
            configureNativeDaemonRelay(relayUrl, current).catch(() => {});

            socket.send(JSON.stringify({
              type: 'device-auth',
              token: {
                tokenId: current.tokenId,
                publicKey: current.publicKey,
                signature: current.signature,
                expiresAt: current.expiresAt
              },
              deviceId: current.devicePublicKey,
              publicKey: current.x25519PublicKey,
              deviceName: 'NextVault Mobile Mesh Node'
            }));

            // Park native background socket now that WebView has reclaimed the relay slot,
            // and drain any encrypted sync envelopes buffered while the UI was closed.
            claimNativeDaemonForegroundSocket().catch(() => {});
            drainNativeDaemonPendingSignals(socket, callbacks).catch(() => {});
          };

          socket.onmessage = (event) => {
            try {
              const message = JSON.parse(event.data);

              if (message.type === 'peer-list') {
                clearTimeout(connTimeout);
                const peers = message.peers || [];
                const now = Date.now();
                onlinePeers.clear();
                for (const peer of peers) {
                  if (!peer?.deviceId) continue;
                  if (peer.publicKey) remotePeerKeys.set(peer.deviceId, peer.publicKey);
                  onlinePeers.set(peer.deviceId, {
                    deviceId: peer.deviceId,
                    publicKey: peer.publicKey || '',
                    deviceName: peer.deviceName || 'Desktop Node',
                    lastSeenAt: now
                  });
                  const prevLat = peerLatencies.get(peer.deviceId);
                  peerLatencies.set(peer.deviceId, {
                    latencyMs: prevLat?.reachable ? prevLat.latencyMs : null,
                    reachable: true,
                    lastSeenAt: now,
                    rejectReason: null
                  });
                }
                emitMeshPeersUpdate();

                if (!resolved) {
                  resolved = true;
                  resolve({ success: true, peers });
                }
                callbacks?.onLog?.(`📡 Discovered ${peers.length} live peer(s) in network.`);

                for (const peer of peers) {
                  callbacks?.onPeerDiscovered?.(peer);

                  const freshState = loadVault();
                  if (!freshState) continue;

                  if (isPeerTrusted(peer.deviceId, freshState)) {
                    callbacks?.onLog?.(`✨ Connected with paired device: "${peer.deviceName || peer.deviceId}". Syncing bidirectionally...`);
                    callbacks?.onStatusChange?.('paired');
                    callbacks?.onPairApproved?.({ deviceId: peer.deviceId, deviceName: peer.deviceName || peer.deviceId, publicKey: peer.publicKey });
                    broadcastVaultToPeer(peer.deviceId, socket, false);
                    sendVaultSyncRequest(peer.deviceId, freshState, socket);
                  } else {
                    callbacks?.onLog?.(`Initiating automatic pairing with ${peer.deviceName || peer.deviceId}...`);
                    socket.send(JSON.stringify({
                      type: 'signal',
                      to: peer.deviceId,
                      payload: {
                        type: 'pair-request',
                        fromDeviceId: freshState.devicePublicKey,
                        fromDeviceName: 'NextVault Mobile Mesh Node',
                        publicKey: freshState.x25519PublicKey,
                        timestamp: Date.now()
                      }
                    }));
                    callbacks?.onLog?.(`Pair request sent to ${peer.deviceName || peer.deviceId}. Awaiting approval...`);
                  }
                }
              } else if (message.type === 'peer-joined') {
                const peer = message.peer || { deviceId: message.deviceId, deviceName: message.deviceName, publicKey: message.publicKey };
                if (peer?.deviceId) {
                  if (peer.publicKey) remotePeerKeys.set(peer.deviceId, peer.publicKey);
                  onlinePeers.set(peer.deviceId, {
                    deviceId: peer.deviceId,
                    publicKey: peer.publicKey || '',
                    deviceName: peer.deviceName || 'Desktop Node',
                    lastSeenAt: Date.now()
                  });
                  peerLatencies.set(peer.deviceId, {
                    latencyMs: null,
                    reachable: true,
                    lastSeenAt: Date.now(),
                    rejectReason: null
                  });
                  emitMeshPeersUpdate();
                }
                callbacks?.onPeerDiscovered?.(peer);

                const freshState = loadVault();
                if (!freshState || !peer?.deviceId) return;

                if (isPeerTrusted(peer.deviceId, freshState)) {
                  callbacks?.onLog?.(`✨ Paired peer came online: "${peer.deviceName || peer.deviceId}". Syncing...`);
                  callbacks?.onStatusChange?.('paired');
                  callbacks?.onPairApproved?.({ deviceId: peer.deviceId, deviceName: peer.deviceName || peer.deviceId, publicKey: peer.publicKey });
                  broadcastVaultToPeer(peer.deviceId, socket, false);
                  sendVaultSyncRequest(peer.deviceId, freshState, socket);
                } else {
                  callbacks?.onLog?.(`📡 New peer joined network: ${peer.deviceName || peer.deviceId}`);
                  callbacks?.onLog?.(`Sending pairing request to ${peer.deviceName || peer.deviceId}...`);
                  socket.send(JSON.stringify({
                    type: 'signal',
                    to: peer.deviceId,
                    payload: {
                      type: 'pair-request',
                      fromDeviceId: freshState.devicePublicKey,
                      fromDeviceName: 'NextVault Mobile Mesh Node',
                      publicKey: freshState.x25519PublicKey,
                      timestamp: Date.now()
                    }
                  }));
                }
              } else if (message.type === 'peer-left') {
                const leftId = message.deviceId;
                if (leftId) {
                  onlinePeers.delete(leftId);
                  peerLatencies.set(leftId, {
                    latencyMs: null,
                    reachable: false,
                    lastSeenAt: Date.now(),
                    rejectReason: 'Peer disconnected'
                  });
                  failPendingPingsForPeer(leftId, 'Peer disconnected');
                  callbacks?.onLog?.(`Peer went offline: ${leftId}`);
                  callbacks?.onPeerLeft?.(leftId);
                  emitMeshPeersUpdate();
                }
              } else if (message.type === 'peer-unreachable') {
                const targetId = message.to;
                const reason = message.reason || 'Peer is offline or not connected';
                if (targetId) {
                  onlinePeers.delete(targetId);
                  peerLatencies.set(targetId, {
                    latencyMs: null,
                    reachable: false,
                    lastSeenAt: Date.now(),
                    rejectReason: reason
                  });
                  if (message.refId && pendingPings.has(message.refId)) {
                    resolvePendingPing(message.refId, {
                      peerId: targetId,
                      reachable: false,
                      rejected: true,
                      latencyMs: null,
                      reason
                    });
                  }
                  failPendingPingsForPeer(targetId, reason);
                  callbacks?.onPeerUnreachable?.({ peerId: targetId, refId: message.refId || null, reason });
                  emitMeshPeersUpdate();
                }
              } else if (message.type === 'signal') {
                handleIncomingMobileSignal(message.from, message.payload, socket, callbacks);
              }
            } catch (err: any) {
              console.error('[MobileGrid] Error parsing message:', err);
            }
          };

          socket.onerror = () => {
            clearTimeout(connTimeout);
            callbacks?.onLog?.('Relay connection error.');
            callbacks?.onStatusChange?.('disconnected');
            emitMeshPeersUpdate();
            if (!resolved) {
              resolved = true;
              resolve({ success: false, error: 'Connection error' });
            }
          };

          socket.onclose = (ev) => {
            clearTimeout(connTimeout);
            if (activeSocket === socket) {
              activeSocket = null;
              connectedRelayUrl = null;
            }
            const handedOffToNativeDaemon =
              isAndroidNative() &&
              getBackgroundDaemonEnabled() &&
              ((typeof document !== 'undefined' && document.hidden) ||
                (ev?.code === 1008 && /connected elsewhere/i.test(ev?.reason || '')));

            if (handedOffToNativeDaemon) {
              // Native Android foreground daemon took over the relay socket seamlessly;
              // do not fight it in background or mark peers offline until UI returns to foreground.
              callbacks?.onLog?.('Handed relay presence off to native background mesh daemon.');
              return;
            }

            onlinePeers.clear();
            failAllPendingPings('Relay disconnected');
            callbacks?.onLog?.('Disconnected from relay.');
            callbacks?.onStatusChange?.('disconnected');
            emitMeshPeersUpdate();
            if (!isManuallyStopped) {
              setTimeout(() => {
                if (typeof document !== 'undefined' && document.hidden && isAndroidNative() && getBackgroundDaemonEnabled()) {
                  return;
                }
                if (!activeSocket && !isManuallyStopped && loadVault()) {
                  callbacks?.onLog?.('Attempting auto-reconnect to relay...');
                  (window as any).nexVault?.startNexGrid(options, callbacks).catch(() => {});
                }
              }, 3000);
            }
          };
        } catch (err: any) {
          if (!resolved) {
            resolved = true;
            resolve({ success: false, error: err.message });
          }
        }
      });
    },

    async stopNexGrid() {
      isManuallyStopped = true;
      if (activeSocket) {
        activeSocket.close();
        activeSocket = null;
      }
      connectedRelayUrl = null;
      onlinePeers.clear();
      failAllPendingPings('NexGrid stopped');
      currentCallbacks?.onStatusChange?.('disconnected');
      currentCallbacks?.onLog?.('NexGrid stopped.');
      emitMeshPeersUpdate();
      return { success: true };
    },

    async pairWithCode(code: string) {
      const state = loadVault();
      if (!state) throw new Error('Vault is locked');
      if (!activeSocket || activeSocket.readyState !== WebSocket.OPEN) {
        throw new Error('NexGrid is not connected. Start NexGrid first.');
      }

      currentCallbacks?.onLog?.(`Announcing pair request with code ${code}...`);
      activeSocket.send(JSON.stringify({
        type: 'signal',
        to: '*',
        payload: {
          type: 'pair-request',
          code: code.trim(),
          fromDeviceId: state.devicePublicKey,
          fromDeviceName: 'NextVault Mobile Mesh Node',
          publicKey: state.x25519PublicKey,
          timestamp: Date.now()
        }
      }));
      return { success: true };
    },

    async requestPairingCode() {
      const state = loadVault();
      if (!state) throw new Error('Vault is locked or uninitialized');
      const code = Math.floor(100000 + Math.random() * 900000).toString();
      activeMobilePairingCode = {
        code,
        expiresAt: Date.now() + 5 * 60 * 1000
      };
      return { success: true, code, expiresAt: activeMobilePairingCode.expiresAt };
    },

    async approvePairRequest(peerId: string) {
      const state = loadVault();
      if (!state || !activeSocket || activeSocket.readyState !== WebSocket.OPEN) {
        throw new Error('Not connected');
      }
      const req = pendingIncomingRequests.get(peerId);
      addTrustedPeer({
        deviceId: peerId,
        publicKey: req?.publicKey,
        deviceName: req?.deviceName || 'Mesh Peer'
      }, state);

      activeSocket.send(JSON.stringify({
        type: 'signal',
        to: peerId,
        payload: {
          type: 'pair-approved',
          fromDeviceId: state.devicePublicKey,
          fromDeviceName: 'NextVault Mobile Mesh Node',
          publicKey: state.x25519PublicKey
        }
      }));
      broadcastVaultToPeer(peerId, activeSocket, false);
      pendingIncomingRequests.delete(peerId);
      currentCallbacks?.onLog?.(`Approved pair request for ${req?.deviceName || peerId}. Synchronizing vault...`);
      return { success: true };
    },

    async rejectPairRequest(peerId: string) {
      if (activeSocket && activeSocket.readyState === WebSocket.OPEN) {
        activeSocket.send(JSON.stringify({
          type: 'signal',
          to: peerId,
          payload: { type: 'pair-rejected', reason: 'Declined by mesh peer' }
        }));
      }
      pendingIncomingRequests.delete(peerId);
      return { success: true };
    },

    async addPassword(service: string, credential: string, username = '', otpSecret = '', logicalCounter = 0, peerId = '') {
      const state = loadVault();
      if (!state) throw new Error('Vault is locked or uninitialized');

      const cleanService = service.trim();
      const target = normalizeDomain(cleanService);
      const cleanUser = username.trim();
      const cleanUserLower = cleanUser.toLowerCase();
      const now = Date.now();
      const existingIdx = state.passwords.findIndex(p => {
        if (normalizeDomain(p.service) !== target) return false;
        const u = (p.username || '').trim().toLowerCase();
        if (cleanUserLower && u) return u === cleanUserLower;
        return !cleanUserLower && !u;
      });
      const nextCounter = logicalCounter > 0 ? logicalCounter : ((existingIdx >= 0 ? state.passwords[existingIdx].logicalCounter || 0 : 0) + 1);
      const effectivePeerId = peerId || state.devicePublicKey;

      const entry: StoredCredential = {
        service: cleanService,
        credential,
        username: cleanUser,
        otpSecret: otpSecret || (existingIdx >= 0 ? state.passwords[existingIdx].otpSecret : ''),
        createdAt: existingIdx >= 0 ? state.passwords[existingIdx].createdAt : new Date().toISOString(),
        updatedAt: now,
        logicalCounter: nextCounter,
        peerId: effectivePeerId
      };

      if (existingIdx >= 0) {
        state.passwords[existingIdx] = entry;
      } else {
        state.passwords.push(entry);
      }

      // Remove from tombstones if previously deleted
      if (state.deletedRecords) {
        state.deletedRecords = state.deletedRecords.filter(d => !(normalizeDomain(d.service) === target && d.type === 'password' && (d.logicalCounter || 0) <= nextCounter));
      }

      saveVault(state);
      notifyVaultUpdated();

      // Broadcast encrypted update to all live online peers
      if (activeSocket && activeSocket.readyState === WebSocket.OPEN) {
        const peers = getOnlinePeerIds(state);
        for (const pid of peers) {
          broadcastVaultToPeer(pid, activeSocket, false);
        }
      }

      return { success: true };
    },

    async listPasswords() {
      const state = loadVault();
      if (!state) return { success: true, entries: [] };
      return {
        success: true,
        entries: state.passwords.map(p => ({ service: p.service, username: p.username || '', otpSecret: p.otpSecret || '', createdAt: p.createdAt }))
      };
    },

    async getPassword(service: string, username = '') {
      const state = loadVault();
      if (!state) return { success: false, error: 'Vault is locked' };
      const target = normalizeDomain(service);
      const cleanUser = username.trim().toLowerCase();
      const entry = state.passwords.find(p => {
        if (normalizeDomain(p.service) !== target) return false;
        if (cleanUser) return (p.username || '').trim().toLowerCase() === cleanUser;
        return true;
      });
      if (!entry) return { success: false, error: 'Not found' };
      return { success: true, password: entry.credential, username: entry.username || '', otpSecret: entry.otpSecret || '' };
    },

    async deletePassword(service: string, username = '') {
      const state = loadVault();
      if (!state) throw new Error('Vault is locked');
      const target = normalizeDomain(service);
      const cleanUser = username.trim().toLowerCase();
      const now = Date.now();
      const existingIdx = state.passwords.findIndex(p => {
        if (normalizeDomain(p.service) !== target) return false;
        if (cleanUser) return (p.username || '').trim().toLowerCase() === cleanUser;
        return true;
      });
      const nextCounter = (existingIdx >= 0 ? state.passwords[existingIdx].logicalCounter || 0 : 0) + 1;
      const effectivePeerId = state.devicePublicKey;

      if (cleanUser) {
        state.passwords = state.passwords.filter(p => !(normalizeDomain(p.service) === target && (p.username || '').trim().toLowerCase() === cleanUser));
      } else {
        state.passwords = state.passwords.filter(p => normalizeDomain(p.service) !== target);
      }

      if (!state.deletedRecords) state.deletedRecords = [];
      const existingTombIdx = state.deletedRecords.findIndex(d => normalizeDomain(d.service) === target && d.type === 'password');
      if (existingTombIdx >= 0) {
        state.deletedRecords[existingTombIdx].deletedAt = now;
        state.deletedRecords[existingTombIdx].logicalCounter = Math.max(state.deletedRecords[existingTombIdx].logicalCounter || 0, nextCounter);
        state.deletedRecords[existingTombIdx].peerId = effectivePeerId;
      } else {
        state.deletedRecords.push({ service: service.trim(), type: 'password', deletedAt: now, logicalCounter: nextCounter, peerId: effectivePeerId });
      }
      saveVault(state);
      notifyVaultUpdated();

      if (activeSocket && activeSocket.readyState === WebSocket.OPEN) {
        const peers = getOnlinePeerIds(state);
        console.log(`[Mobile] Broadcasting password deletion of "${service}" (${username || 'all'}) to ${peers.length} online peer(s):`, peers);
        for (const peerId of peers) {
          broadcastVaultToPeer(peerId, activeSocket, false);
          sendPeerMessage(peerId, {
            type: 'credential-deleted',
            itemType: 'password',
            service: service.trim(),
            username: username.trim(),
            deletedAt: now,
            timestamp: now
          }, state, activeSocket);
        }
      }

      return { success: true };
    },

    async deleteAllPasswords() {
      const state = loadVault();
      if (!state) throw new Error('Vault is locked');
      const count = state.passwords.length;
      if (count === 0) return { success: true, count: 0 };
      const now = Date.now();
      if (!state.deletedRecords) state.deletedRecords = [];

      for (const p of state.passwords) {
        const target = normalizeDomain(p.service);
        const nextCounter = (Number(p.logicalCounter) || 0) + 1;
        const existingTombIdx = state.deletedRecords.findIndex(d => normalizeDomain(d.service) === target && d.type === 'password');
        if (existingTombIdx >= 0) {
          state.deletedRecords[existingTombIdx].deletedAt = now;
          state.deletedRecords[existingTombIdx].logicalCounter = Math.max(state.deletedRecords[existingTombIdx].logicalCounter || 0, nextCounter);
          state.deletedRecords[existingTombIdx].peerId = state.devicePublicKey;
        } else {
          state.deletedRecords.push({ service: p.service.trim(), type: 'password', deletedAt: now, logicalCounter: nextCounter, peerId: state.devicePublicKey });
        }
      }
      state.passwords = [];
      saveVault(state);
      notifyVaultUpdated();

      if (activeSocket && activeSocket.readyState === WebSocket.OPEN) {
        const peers = getOnlinePeerIds(state);
        for (const peerId of peers) {
          broadcastVaultToPeer(peerId, activeSocket, false);
        }
      }
      return { success: true, count };
    },

    async addOTP(service: string, secret: string, account = '', digits = 6, period = 30, algorithm = 'SHA1') {
      const state = loadVault();
      if (!state) throw new Error('Vault is locked or uninitialized');

      const cleanService = service.trim();
      const target = normalizeDomain(cleanService);
      const now = Date.now();
      const existingIdx = state.otps.findIndex(o => normalizeDomain(o.service) === target);
      const nextCounter = (existingIdx >= 0 ? Number(state.otps[existingIdx].logicalCounter) || 0 : 0) + 1;
      const entry: StoredOTP = {
        service: cleanService,
        secret,
        account: account.trim(),
        digits,
        period,
        algorithm,
        createdAt: existingIdx >= 0 ? state.otps[existingIdx].createdAt : new Date().toISOString(),
        updatedAt: now,
        logicalCounter: nextCounter,
        peerId: state.devicePublicKey
      };

      if (existingIdx >= 0) {
        state.otps[existingIdx] = entry;
      } else {
        state.otps.push(entry);
      }

      // Remove from tombstones if previously deleted
      if (state.deletedRecords) {
        state.deletedRecords = state.deletedRecords.filter(d => !(normalizeDomain(d.service) === target && d.type === 'otp' && (d.logicalCounter || 0) <= nextCounter));
      }

      saveVault(state);
      notifyVaultUpdated();

      if (activeSocket && activeSocket.readyState === WebSocket.OPEN) {
        const peers = getOnlinePeerIds(state);
        for (const peerId of peers) {
          broadcastVaultToPeer(peerId, activeSocket, false);
        }
      }

      return { success: true };
    },

    async listOTPs() {
      const state = loadVault();
      if (!state) return { success: true, entries: [] };
      const entriesWithCodes = await Promise.all(
        state.otps.map(async o => ({
          service: o.service,
          account: o.account || '',
          digits: o.digits || 6,
          period: o.period || 30,
          createdAt: o.createdAt,
          code: await calculateTotpCode(o.secret, o.period || 30, o.digits || 6)
        }))
      );
      return {
        success: true,
        entries: entriesWithCodes
      };
    },

    async getOTP(service: string) {
      const state = loadVault();
      if (!state) return { success: false, error: 'Vault is locked' };
      const target = normalizeDomain(service);
      const entry = state.otps.find(o => normalizeDomain(o.service) === target);
      if (!entry) return { success: false, error: 'Not found' };
      const code = await calculateTotpCode(entry.secret, entry.period || 30, entry.digits || 6);
      return { success: true, code };
    },

    async getOTPDetails(service: string) {
      const state = loadVault();
      if (!state) return { success: false, error: 'Vault is locked' };
      const target = normalizeDomain(service);
      const entry = state.otps.find(o => normalizeDomain(o.service) === target);
      if (!entry) return { success: false, error: 'Not found' };
      return {
        success: true,
        service: entry.service,
        secret: entry.secret,
        account: entry.account || '',
        digits: entry.digits || 6,
        period: entry.period || 30,
        algorithm: entry.algorithm || 'SHA1'
      };
    },

    async deleteOTP(service: string) {
      const state = loadVault();
      if (!state) throw new Error('Vault is locked');
      const target = normalizeDomain(service);
      const now = Date.now();
      const existingIdx = state.otps.findIndex(o => normalizeDomain(o.service) === target);
      const nextCounter = (existingIdx >= 0 ? Number(state.otps[existingIdx].logicalCounter) || 0 : 0) + 1;
      state.otps = state.otps.filter(o => normalizeDomain(o.service) !== target);
      if (!state.deletedRecords) state.deletedRecords = [];
      const existingTombIdx = state.deletedRecords.findIndex(d => normalizeDomain(d.service) === target && d.type === 'otp');
      if (existingTombIdx >= 0) {
        state.deletedRecords[existingTombIdx].deletedAt = now;
        state.deletedRecords[existingTombIdx].logicalCounter = Math.max(state.deletedRecords[existingTombIdx].logicalCounter || 0, nextCounter);
        state.deletedRecords[existingTombIdx].peerId = state.devicePublicKey;
      } else {
        state.deletedRecords.push({ service: service.trim(), type: 'otp', deletedAt: now, logicalCounter: nextCounter, peerId: state.devicePublicKey });
      }
      saveVault(state);
      notifyVaultUpdated();

      if (activeSocket && activeSocket.readyState === WebSocket.OPEN) {
        const peers = getOnlinePeerIds(state);
        console.log(`[Mobile] Broadcasting OTP deletion of "${service}" to ${peers.length} online peer(s):`, peers);
        for (const peerId of peers) {
          broadcastVaultToPeer(peerId, activeSocket, false);
          sendPeerMessage(peerId, {
            type: 'credential-deleted',
            itemType: 'otp',
            service: service.trim(),
            deletedAt: now,
            timestamp: now
          }, state, activeSocket);
        }
      }
      return { success: true };
    },

    async deleteAllOTPs() {
      const state = loadVault();
      if (!state) throw new Error('Vault is locked');
      const count = state.otps.length;
      if (count === 0) return { success: true, count: 0 };
      const now = Date.now();
      if (!state.deletedRecords) state.deletedRecords = [];

      for (const o of state.otps) {
        const target = normalizeDomain(o.service);
        const nextCounter = (Number(o.logicalCounter) || 0) + 1;
        const existingTombIdx = state.deletedRecords.findIndex(d => normalizeDomain(d.service) === target && d.type === 'otp');
        if (existingTombIdx >= 0) {
          state.deletedRecords[existingTombIdx].deletedAt = now;
          state.deletedRecords[existingTombIdx].logicalCounter = Math.max(state.deletedRecords[existingTombIdx].logicalCounter || 0, nextCounter);
          state.deletedRecords[existingTombIdx].peerId = state.devicePublicKey;
        } else {
          state.deletedRecords.push({ service: o.service.trim(), type: 'otp', deletedAt: now, logicalCounter: nextCounter, peerId: state.devicePublicKey });
        }
      }
      state.otps = [];
      saveVault(state);
      notifyVaultUpdated();

      if (activeSocket && activeSocket.readyState === WebSocket.OPEN) {
        const peers = getOnlinePeerIds(state);
        for (const peerId of peers) {
          broadcastVaultToPeer(peerId, activeSocket, false);
        }
      }
      return { success: true, count };
    },

    async deleteAllVault() {
      const state = loadVault();
      if (!state) throw new Error('Vault is locked');
      const pwCount = state.passwords.length;
      const otpCount = state.otps.length;
      const now = Date.now();
      if (!state.deletedRecords) state.deletedRecords = [];

      for (const p of state.passwords) {
        const target = normalizeDomain(p.service);
        const nextCounter = (Number(p.logicalCounter) || 0) + 1;
        const existingTombIdx = state.deletedRecords.findIndex(d => normalizeDomain(d.service) === target && d.type === 'password');
        if (existingTombIdx >= 0) {
          state.deletedRecords[existingTombIdx].deletedAt = now;
          state.deletedRecords[existingTombIdx].logicalCounter = Math.max(state.deletedRecords[existingTombIdx].logicalCounter || 0, nextCounter);
          state.deletedRecords[existingTombIdx].peerId = state.devicePublicKey;
        } else {
          state.deletedRecords.push({ service: p.service.trim(), type: 'password', deletedAt: now, logicalCounter: nextCounter, peerId: state.devicePublicKey });
        }
      }
      for (const o of state.otps) {
        const target = normalizeDomain(o.service);
        const nextCounter = (Number(o.logicalCounter) || 0) + 1;
        const existingTombIdx = state.deletedRecords.findIndex(d => normalizeDomain(d.service) === target && d.type === 'otp');
        if (existingTombIdx >= 0) {
          state.deletedRecords[existingTombIdx].deletedAt = now;
          state.deletedRecords[existingTombIdx].logicalCounter = Math.max(state.deletedRecords[existingTombIdx].logicalCounter || 0, nextCounter);
          state.deletedRecords[existingTombIdx].peerId = state.devicePublicKey;
        } else {
          state.deletedRecords.push({ service: o.service.trim(), type: 'otp', deletedAt: now, logicalCounter: nextCounter, peerId: state.devicePublicKey });
        }
      }
      state.passwords = [];
      state.otps = [];
      saveVault(state);
      notifyVaultUpdated();

      if (activeSocket && activeSocket.readyState === WebSocket.OPEN) {
        const peers = getOnlinePeerIds(state);
        for (const peerId of peers) {
          broadcastVaultToPeer(peerId, activeSocket, false);
        }
      }
      return { success: true, passwordsCount: pwCount, otpsCount: otpCount, totalCount: pwCount + otpCount };
    },

    async bulkImportPasswords(items: { service: string; credential: string; username?: string }[]) {
      const state = loadVault();
      if (!state) throw new Error('Vault is locked or uninitialized');
      if (!Array.isArray(items) || items.length === 0) return { success: true, count: 0 };

      let imported = 0;
      const now = Date.now();
      for (const item of items) {
        if (!item.service || !item.credential) continue;
        const cleanService = item.service.trim();
        const cleanUser = (item.username || '').trim();
        const cleanUserLower = cleanUser.toLowerCase();
        const target = normalizeDomain(cleanService);
        const existingIdx = state.passwords.findIndex(p => normalizeDomain(p.service) === target && (p.username || '').trim().toLowerCase() === cleanUserLower);
        const nextCounter = (existingIdx >= 0 ? Number(state.passwords[existingIdx].logicalCounter) || 0 : 0) + 1;
        const entry: StoredCredential = {
          service: cleanService,
          credential: item.credential,
          username: cleanUser,
          createdAt: existingIdx >= 0 ? state.passwords[existingIdx].createdAt : new Date().toISOString(),
          updatedAt: now,
          logicalCounter: nextCounter,
          peerId: state.devicePublicKey
        };
        if (existingIdx >= 0) {
          state.passwords[existingIdx] = entry;
        } else {
          state.passwords.push(entry);
        }
        if (state.deletedRecords) {
          state.deletedRecords = state.deletedRecords.filter(d => !(normalizeDomain(d.service) === target && d.type === 'password' && (d.logicalCounter || 0) <= nextCounter));
        }
        imported++;
      }

      saveVault(state);
      notifyVaultUpdated();

      if (activeSocket && activeSocket.readyState === WebSocket.OPEN) {
        const peers = getOnlinePeerIds(state);
        for (const peerId of peers) {
          broadcastVaultToPeer(peerId, activeSocket, false);
        }
      }

      return { success: true, count: imported };
    },

    async bulkImportOTPs(items: { service: string; secret: string }[]) {
      const state = loadVault();
      if (!state) throw new Error('Vault is locked or uninitialized');
      if (!Array.isArray(items) || items.length === 0) return { success: true, count: 0 };

      let imported = 0;
      const now = Date.now();
      for (const item of items) {
        if (!item.service || !item.secret) continue;
        const cleanService = item.service.trim();
        const cleanSecret = item.secret.replace(/\s+/g, '').toUpperCase();
        const target = normalizeDomain(cleanService);
        const existingIdx = state.otps.findIndex(o => normalizeDomain(o.service) === target);
        const nextCounter = (existingIdx >= 0 ? Number(state.otps[existingIdx].logicalCounter) || 0 : 0) + 1;
        const entry: StoredOTP = {
          service: cleanService,
          secret: cleanSecret,
          createdAt: existingIdx >= 0 ? state.otps[existingIdx].createdAt : new Date().toISOString(),
          updatedAt: now,
          logicalCounter: nextCounter,
          peerId: state.devicePublicKey
        };
        if (existingIdx >= 0) {
          state.otps[existingIdx] = entry;
        } else {
          state.otps.push(entry);
        }
        if (state.deletedRecords) {
          state.deletedRecords = state.deletedRecords.filter(d => !(normalizeDomain(d.service) === target && d.type === 'otp' && (d.logicalCounter || 0) <= nextCounter));
        }
        imported++;
      }

      saveVault(state);
      notifyVaultUpdated();

      if (activeSocket && activeSocket.readyState === WebSocket.OPEN) {
        const peers = getOnlinePeerIds(state);
        for (const peerId of peers) {
          broadcastVaultToPeer(peerId, activeSocket, false);
        }
      }

      return { success: true, count: imported };
    },

    async syncWithPeers() {
      const state = loadVault();
      if (!state) return { success: false, relayConnected: false, syncedPeers: [], unreachablePeers: [], error: 'Vault is locked' };
      const relayConnected = isRelayOpen();
      const syncedPeers: string[] = [];
      const unreachablePeers: string[] = [];

      if (relayConnected && activeSocket) {
        const liveIds = getOnlinePeerIds(state);
        for (const peerId of liveIds) {
          broadcastVaultToPeer(peerId, activeSocket, false);
          sendVaultSyncRequest(peerId, state, activeSocket);
          syncedPeers.push(peerId);
        }
      }

      for (const raw of (state.trustedPeers || [])) {
        const pid = typeof raw === 'string' ? raw : raw?.deviceId;
        if (pid && pid !== state.devicePublicKey && !syncedPeers.includes(pid)) {
          unreachablePeers.push(pid);
        }
      }

      return {
        success: true,
        relayConnected,
        syncedPeers,
        unreachablePeers,
        peersContacted: syncedPeers.length,
        passwordsCount: state.passwords.length,
        otpsCount: state.otps.length
      };
    },

    async getMeshStatus() {
      return { success: true, ...getMeshStatusSnapshot() };
    },

    async pingPeer(peerId: string) {
      const result = await pingMobilePeer(peerId);
      return { success: true, result };
    },

    async pingAllPeers() {
      const res = await pingAllMobilePeers();
      return { success: true, ...res };
    },

    async checkForUpdates() {
      return checkMobileUpdatesManifest();
    },

    async getTrustedDevices() {
      const state = loadVault();
      if (!state) return { success: true, devices: [] };
      return { success: true, devices: state.trustedPeers || [] };
    },

    async applyUpdate(_downloadUrl?: string, onProgress?: (percent: number) => void) {
      return applyMobileUpdateManifest(onProgress);
    },

    async removeTrustedDevice(deviceId: string) {
      const state = loadVault();
      if (!state) return { success: false, error: 'Vault is locked' };
      return removeTrustedPeer(deviceId, state);
    },

    async getRelayUrl() {
      return { success: true, relayUrl: getSavedRelayUrl() };
    },

    async setRelayUrl(url: string) {
      if (url && url.trim()) {
        const clean = url.trim();
        try {
          if (typeof localStorage !== 'undefined') localStorage.setItem('nexvault_relay_url', clean);
          const state = loadVault();
          if (state) {
            state.relayUrl = clean;
            saveVault(state);
          }
        } catch {}
        return { success: true, relayUrl: clean };
      }
      return { success: false, error: 'Invalid URL' };
    },

    onVaultUpdated(callback: () => void) {
      if (typeof callback === 'function' && !vaultUpdatedListeners.includes(callback)) {
        vaultUpdatedListeners.push(callback);
      }
    },

    parseBulkImport(content: string) {
      return parseBulkImport(content);
    },

    parseOtpAuthUri(uri: string) {
      return parseOtpAuthUri(uri);
    },

    async triggerEmergencyNuke() {
      return emergencyNukeVault();
    },

    async getSecurityStatus() {
      return getSecurityWindowStatus();
    },

    async extendSecurityWindow(duration: string) {
      return extendOfflineSecurityWindow(duration);
    },

    async requestPeerSecurityExtension(duration: string) {
      return requestPeerSecurityExtension(duration);
    },

    async respondToPeerSecurityExtension(peerId: string, requestId: string, duration: string, approved: boolean, reason?: string) {
      return respondToPeerSecurityExtension(peerId, requestId, duration, approved, reason);
    },

    async grantPeerSecurityExtension(targetPeerId: string, duration: string = '1week') {
      return grantPeerSecurityExtension(targetPeerId, duration);
    },

    async requestPeerToExtend(targetPeerId: string, duration: string = '1week') {
      return requestPeerToExtend(targetPeerId, duration);
    },

    getAutoLockMinutes(): number | 'never' {
      if (typeof localStorage === 'undefined') return 5;
      const v = localStorage.getItem('nexvault_autolock_minutes');
      if (v === 'never') return 'never';
      const num = Number(v);
      return isNaN(num) || num <= 0 ? 5 : num;
    },

    setAutoLockMinutes(minutes: number | 'never') {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem('nexvault_autolock_minutes', String(minutes));
    }
  };
}

initMobileVault();
