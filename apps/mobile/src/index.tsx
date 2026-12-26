import { Component, useState, useEffect, useRef, useMemo } from 'react';
import type { CSSProperties, ErrorInfo, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import nexVaultIcon from './assets/icon.png';
import nexVaultCover from './assets/cover.jpg';
import './cyber/cyber.css';
import './main.css';
import {
  getSavedRelayUrl,
  CURRENT_VERSION,
  parseOtpAuthUri,
  parseBulkImport,
  clearAutofillCredentials,
  syncAutofillCredentials,
  mergeNativeAutofillCredentials,
  openAutofillSettings,
  isAutofillEnabled,
  openAccessibilitySettings,
  isAccessibilityEnabled,
  openAppDetailsSettings,
  openChrome,
  getAutofillDiagnosticStatus,
  setSecureWindow,
  getSecurityPolicy,
  saveSecurityPolicy,
  type DeviceSecurityPolicy,
  getSecurityWindowStatus,
  extendOfflineSecurityWindow,
  manualMobileCheckIn,
  requestPeerSecurityExtension,
  respondToPeerSecurityExtension,
  grantPeerSecurityExtension,
  requestPeerToExtend,
  emergencyNukeVault,
  getMeshStatusSnapshot,
  pingMobilePeer,
  pingAllMobilePeers,
  DAEMON_SLOGAN,
  getBackgroundDaemonEnabled,
  setBackgroundDaemonEnabled,
  getMeshDaemonStatus,
  requestDaemonNotificationPermission,
  openDaemonNotificationSettings,
  requestDaemonBatteryExemption,
  syncNativeMeshDaemonNotification,
  attachMeshDaemonNativeListeners,
  type MeshPeerStatus,
  type MeshPingResult,
  type PeerExtensionRequest
} from './mobileVault';
import { startCameraQrScanner, scanQrFromImageSource, requestCameraPermission } from './qrScanner';

class MobileErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Unexpected rendering error' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[NexVault Mobile] Uncaught UI error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="nv-app" style={{ padding: '2rem 1.25rem', justifyContent: 'center', alignItems: 'center' }}>
          <div className="nv-card" style={{ maxWidth: '420px', width: '100%', textAlign: 'center' }}>
            <div style={{ fontSize: '1.1rem', fontWeight: 700, color: '#fff', marginBottom: '0.5rem' }}>
              NextVault Recovery
            </div>
            <p style={{ fontSize: '0.8rem', color: 'var(--nv-muted)', marginBottom: '0.85rem' }}>
              The interface encountered an unexpected error and prevented a blank screen.
            </p>
            <div className="nv-terminal" style={{ textAlign: 'left', marginBottom: '1rem', fontSize: '0.72rem' }}>
              {this.state.message}
            </div>
            <button
              className="nv-btn"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.reload();
              }}
            >
              Reload App
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function MobilePaginationBar({
  currentPage,
  totalItems,
  pageSize,
  itemLabel = 'items',
  onPageChange,
  onPageSizeChange
}: {
  currentPage: number;
  totalItems: number;
  pageSize: number;
  itemLabel?: string;
  onPageChange: (p: number) => void;
  onPageSizeChange: (sz: number) => void;
}) {
  if (totalItems <= 0) return null;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const curPage = Math.min(Math.max(1, currentPage), totalPages);
  const startIdx = (curPage - 1) * pageSize + 1;
  const endIdx = Math.min(totalItems, curPage * pageSize);

  return (
    <div className="nv-pagination-bar" style={{ marginTop: '0.85rem' }}>
      <div className="nv-pagination-info">
        <span>{startIdx}–{endIdx} of {totalItems} {itemLabel}</span>
        <select
          className="nv-select nv-select-sm"
          style={{ padding: '0.15rem 0.35rem', fontSize: '0.68rem', marginLeft: '0.35rem' }}
          value={pageSize}
          onChange={e => onPageSizeChange(parseInt(e.target.value, 10))}
        >
          <option value={5}>5/p</option>
          <option value={10}>10/p</option>
          <option value={25}>25/p</option>
          <option value={50}>50/p</option>
        </select>
      </div>
      <div className="nv-pagination-controls">
        <button
          className="nv-btn nv-btn-ghost nv-pagination-btn"
          disabled={curPage <= 1}
          style={curPage <= 1 ? { opacity: 0.35, cursor: 'not-allowed' } : {}}
          onClick={() => onPageChange(curPage - 1)}
        >
          ‹ Prev
        </button>
        <span style={{ fontSize: '0.72rem', color: 'var(--nv-primary)', fontWeight: 600, padding: '0 0.3rem' }}>
          {curPage} / {totalPages}
        </span>
        <button
          className="nv-btn nv-btn-ghost nv-pagination-btn"
          disabled={curPage >= totalPages}
          style={curPage >= totalPages ? { opacity: 0.35, cursor: 'not-allowed' } : {}}
          onClick={() => onPageChange(curPage + 1)}
        >
          Next ›
        </button>
      </div>
    </div>
  );
}

function CircularCountdown({ seconds, period = 30, size = 26 }: { seconds: number; period?: number; size?: number }) {
  const radius = 10;
  const stroke = 2.4;
  const normalizedRadius = radius - stroke * 0.5;
  const circumference = normalizedRadius * 2 * Math.PI;
  const strokeDashoffset = circumference - (seconds / period) * circumference;
  const isUrgent = seconds <= 5;
  const strokeColor = seconds <= 5 ? '#ef4444' : seconds <= 10 ? '#f59e0b' : '#00e599';

  return (
    <div style={{
      position: 'relative',
      width: size,
      height: size,
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
      transform: isUrgent ? 'scale(1.08)' : 'scale(1)',
      transition: 'transform 0.3s cubic-bezier(0.2, 0, 0, 1)'
    }}>
      <svg height={size} width={size} style={{ transform: 'rotate(-90deg)', display: 'block' }}>
        <circle
          stroke="rgba(255, 255, 255, 0.12)"
          fill="transparent"
          strokeWidth={stroke}
          r={normalizedRadius}
          cx={size / 2}
          cy={size / 2}
        />
        <circle
          stroke={strokeColor}
          fill="transparent"
          strokeWidth={stroke}
          strokeDasharray={`${circumference} ${circumference}`}
          style={{ strokeDashoffset, transition: 'stroke-dashoffset 0.85s linear, stroke 0.3s ease' }}
          strokeLinecap="round"
          r={normalizedRadius}
          cx={size / 2}
          cy={size / 2}
        />
      </svg>
      <span style={{
        position: 'absolute',
        fontSize: Math.round(size * 0.4),
        fontWeight: 800,
        fontFamily: 'var(--nv-font-mono)',
        color: strokeColor,
        lineHeight: 1
      }}>
        {seconds}
      </span>
    </div>
  );
}

/** Copies a secret and clears the clipboard after 30s if it still holds that value. */
async function copySecret(value: string) {
  await navigator.clipboard.writeText(value);
  setTimeout(async () => {
    try {
      if ((await navigator.clipboard.readText()) === value) await navigator.clipboard.writeText('');
    } catch {
      try { await navigator.clipboard.writeText(''); } catch {}
    }
  }, 30000);
}

function Shield({ size = 32 }: { size?: number }) {
  return (
    <svg viewBox="0 0 64 74" fill="none" style={{ width: size, height: size * 1.15 }}>
      <path d="M32 2 60 14v22c0 18-12.6 30.4-28 36C16.6 66.4 4 54 4 36V14L32 2z" stroke="#10b981" strokeWidth="2.5" fill="rgba(16,185,129,0.1)" />
      <path d="M22 36l7 7 14-15" stroke="#0ea5e9" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function StatusPill({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className={`nv-badge ${ok ? 'success' : ''}`}>
      <span className="dot" style={ok ? {} : { background: 'var(--nv-danger)' }} />
      {label}
    </span>
  );
}

function Card({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <div className="nv-card" style={style}>{children}</div>;
}

function MobileMeshVisualizer({
  meshPeers,
  relayConnected,
  lastMeshEvent,
  onExtendPeer,
  onSyncMesh,
  onPingPeers,
  onPingSinglePeer,
  showToast
}: {
  meshPeers: MeshPeerStatus[];
  relayConnected: boolean;
  lastMeshEvent: { id: number; type: 'ping-ok' | 'rejected' | 'sync' | 'grant' | 'ack' | 'offline'; peerId: string; latencyMs?: number | null; reason?: string } | null;
  onExtendPeer: (peerId: string, duration: string) => void;
  onSyncMesh: () => Promise<void>;
  onPingPeers: () => Promise<void>;
  onPingSinglePeer: (peerId: string) => Promise<void>;
  showToast: (msg: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [selectedNode, setSelectedNode] = useState<any | null>(null);
  const nodesRef = useRef<any[]>([]);
  const packetsRef = useRef<any[]>([]);
  const ripplesRef = useRef<any[]>([]);
  const rejectMarksRef = useRef<any[]>([]);

  useEffect(() => {
    const deduped: MeshPeerStatus[] = [];
    const seen = new Set<string>();
    for (const d of meshPeers) {
      if (!d) continue;
      const key = (d.deviceId || '').trim();
      if (key && !seen.has(key)) {
        seen.add(key);
        deduped.push(d);
      }
    }

    const localNode = {
      id: 0,
      name: 'This Phone',
      type: 'mobile',
      icon: 'MOB',
      x: 0.5,
      y: 0.5,
      isLocal: true,
      online: relayConnected,
      rejected: false,
      latencyMs: 0,
      rejectReason: null,
      lastSeenAt: null,
      color: relayConnected ? '#10b981' : '#64748b',
      deviceId: 'local'
    };

    const newNodes: any[] = [localNode];
    const total = deduped.length;
    deduped.forEach((d, idx) => {
      const a = ((idx / Math.max(1, total)) * Math.PI * 2) - (Math.PI / 2) + (total === 1 ? Math.PI * 0.2 : 0);
      const dist = 0.35;
      const x = 0.5 + Math.cos(a) * dist;
      const y = 0.5 + Math.sin(a) * (dist * 0.85);
      const isOnline = Boolean(d.online && relayConnected);
      const isRejected = !isOnline && Boolean(d.rejected);
      const isPhone = /android|phone|pixel|galaxy|ios|mobile/i.test(d.deviceName || '') || d.deviceId.startsWith('mobile-');
      newNodes.push({
        id: idx + 1,
        name: d.deviceName || 'Desktop Node',
        type: isPhone ? 'mobile' : 'desktop',
        icon: isPhone ? 'MOB' : 'DESK',
        x: Math.max(0.16, Math.min(0.84, x)),
        y: Math.max(0.18, Math.min(0.82, y)),
        isLocal: false,
        online: isOnline,
        rejected: isRejected,
        rejectReason: d.rejectReason || (relayConnected ? 'Peer offline' : 'Relay offline'),
        latencyMs: isOnline ? d.latencyMs : null,
        lastSeenAt: d.lastSeenAt || null,
        color: isOnline ? '#10b981' : (isRejected ? '#991b1b' : '#334155'),
        deviceId: d.deviceId
      });
    });

    nodesRef.current = newNodes;
    setSelectedNode((prev: any) => {
      if (!prev) return null;
      return newNodes.find(n => n.deviceId === prev.deviceId) || null;
    });
  }, [meshPeers, relayConnected]);

  const addPacket = (fromIdx: number, toIdx: number, type: string, payload: any = {}) => {
    const from = nodesRef.current[fromIdx];
    const to = nodesRef.current[toIdx];
    if (!from || !to) return;
    const isRejected = type === 'rejected';
    packetsRef.current.push({
      from,
      to,
      progress: 0,
      stopAt: isRejected ? 0.62 : 1.0,
      speed: isRejected ? 0.028 : 0.024,
      type,
      payload,
      size: type === 'extension-grant' ? 6 : 4,
      color: isRejected
        ? '#dc2626'
        : (type === 'extension-grant' || type === 'ack'
          ? '#10b981'
          : (type === 'ping' || type === 'pong' ? '#0ea5e9' : '#f59e0b')),
      tail: []
    });
  };

  useEffect(() => {
    if (!lastMeshEvent) return;
    const targetIdx = nodesRef.current.findIndex(n => !n.isLocal && n.deviceId === lastMeshEvent.peerId);
    if (targetIdx <= 0) return;
    if (lastMeshEvent.type === 'ping-ok') {
      addPacket(targetIdx, 0, 'pong', { latencyMs: lastMeshEvent.latencyMs });
    } else if (lastMeshEvent.type === 'rejected') {
      addPacket(0, targetIdx, 'rejected', { reason: lastMeshEvent.reason });
    } else if (lastMeshEvent.type === 'sync') {
      addPacket(0, targetIdx, 'sync', {});
    } else if (lastMeshEvent.type === 'grant') {
      addPacket(0, targetIdx, 'extension-grant', {});
    } else if (lastMeshEvent.type === 'ack') {
      addPacket(targetIdx, 0, 'ack', {});
    }
  }, [lastMeshEvent]);

  const handleBeam = (dur = '1week') => {
    const peers = nodesRef.current.filter(n => !n.isLocal);
    if (!peers.length) {
      showToast('No paired peer devices yet');
      return;
    }
    const target = selectedNode && !selectedNode.isLocal ? selectedNode : peers[0];
    onExtendPeer(target.deviceId, dur);
  };

  const handlePing = async () => {
    const peers = nodesRef.current.filter(n => !n.isLocal);
    if (!peers.length) {
      showToast('No paired peers to ping yet');
      return;
    }
    for (let i = 1; i < nodesRef.current.length; i++) {
      setTimeout(() => addPacket(0, i, 'ping', {}), i * 80);
    }
    await onPingPeers();
  };

  const handleSync = async () => {
    const peers = nodesRef.current.filter(n => !n.isLocal);
    if (!peers.length) {
      showToast('No paired peers to sync with');
      return;
    }
    await onSyncMesh();
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId: number;
    let frame = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const render = () => {
      frame++;
      const rect = canvas.getBoundingClientRect();
      const W = rect.width;
      const H = rect.height;
      if (W <= 0 || H <= 0) {
        animId = requestAnimationFrame(render);
        return;
      }

      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
      ctx.lineWidth = 1;
      const gs = 32;
      for (let x = 0; x < W; x += gs) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
      }
      for (let y = 0; y < H; y += gs) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
      }

      const nodes = nodesRef.current;
      if (!nodes || !nodes.length) {
        animId = requestAnimationFrame(render);
        return;
      }

      const local = nodes[0];
      const lx = local.x * W;
      const ly = local.y * H;

      for (let i = 1; i < nodes.length; i++) {
        const p = nodes[i];
        const px = p.x * W;
        const py = p.y * H;

        if (p.online) {
          ctx.beginPath();
          ctx.moveTo(lx, ly);
          ctx.lineTo(px, py);
          ctx.strokeStyle = 'rgba(16, 185, 129, 0.26)';
          ctx.lineWidth = 2;
          ctx.stroke();

          ctx.beginPath();
          ctx.setLineDash([5, 10]);
          ctx.lineDashOffset = -frame * 0.45;
          ctx.moveTo(lx, ly);
          ctx.lineTo(px, py);
          ctx.strokeStyle = 'rgba(14, 165, 233, 0.4)';
          ctx.lineWidth = 1.4;
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.beginPath();
          ctx.setLineDash([4, 8]);
          ctx.moveTo(lx, ly);
          ctx.lineTo(px, py);
          ctx.strokeStyle = p.rejected ? 'rgba(153, 27, 27, 0.45)' : 'rgba(71, 85, 105, 0.24)';
          ctx.lineWidth = 1.25;
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      const ripples = ripplesRef.current;
      for (let i = ripples.length - 1; i >= 0; i--) {
        const r = ripples[i];
        r.radius += 1.2;
        r.alpha -= 0.025;
        if (r.alpha <= 0 || r.radius >= 35) {
          ripples.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
        ctx.strokeStyle = r.color;
        ctx.globalAlpha = Math.max(0, r.alpha);
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.globalAlpha = 1.0;
      }

      const marks = rejectMarksRef.current;
      for (let i = marks.length - 1; i >= 0; i--) {
        const m = marks[i];
        m.alpha -= 0.015;
        if (m.alpha <= 0) {
          marks.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = Math.max(0, m.alpha);
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 2.5;
        const s = 6;
        ctx.beginPath();
        ctx.moveTo(m.x - s, m.y - s); ctx.lineTo(m.x + s, m.y + s);
        ctx.moveTo(m.x + s, m.y - s); ctx.lineTo(m.x - s, m.y + s);
        ctx.stroke();
        ctx.restore();
      }

      const packets = packetsRef.current;
      for (let i = packets.length - 1; i >= 0; i--) {
        const p = packets[i];
        p.progress += p.speed;

        const x1 = p.from.x * W;
        const y1 = p.from.y * H;
        const x2 = p.to.x * W;
        const y2 = p.to.y * H;

        const capped = Math.min(p.progress, p.stopAt);
        const curX = x1 + (x2 - x1) * capped;
        const curY = y1 + (y2 - y1) * capped;

        p.tail.push({ x: curX, y: curY });
        if (p.tail.length > 10) p.tail.shift();

        for (let t = 0; t < p.tail.length; t++) {
          const pt = p.tail[t];
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, p.size * (t / p.tail.length), 0, Math.PI * 2);
          ctx.fillStyle = p.color;
          ctx.globalAlpha = (t / p.tail.length) * 0.65;
          ctx.fill();
        }
        ctx.globalAlpha = 1.0;

        ctx.beginPath();
        ctx.arc(curX, curY, p.size, 0, Math.PI * 2);
        ctx.fillStyle = p.color;
        ctx.shadowColor = p.color;
        ctx.shadowBlur = p.type === 'rejected' ? 8 : 12;
        ctx.fill();
        ctx.shadowBlur = 0;

        if (p.progress >= p.stopAt) {
          if (p.type === 'rejected') {
            ripples.push({ x: curX, y: curY, radius: 5, alpha: 0.9, color: '#991b1b' });
            marks.push({ x: curX, y: curY, alpha: 1.0 });
          } else {
            ripples.push({ x: x2, y: y2, radius: 5, alpha: 0.9, color: p.color });
          }
          packets.splice(i, 1);
        }
      }

      for (const node of nodes) {
        const nx = node.x * W;
        const ny = node.y * H;
        const isSel = selectedNode?.deviceId === node.deviceId;
        const isDark = !node.isLocal && !node.online;

        if (node.isLocal && node.online) {
          const pulse = Math.sin(frame * 0.05) * 4;
          ctx.beginPath();
          ctx.arc(nx, ny, 26 + pulse, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(16, 185, 129, 0.12)';
          ctx.fill();
        }

        if (isSel) {
          ctx.beginPath();
          ctx.arc(nx, ny, 24, 0, Math.PI * 2);
          ctx.strokeStyle = isDark ? (node.rejected ? '#dc2626' : '#64748b') : node.color;
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(nx, ny, 18, 0, Math.PI * 2);
        if (isDark) {
          ctx.fillStyle = node.rejected ? '#0d0608' : '#06080d';
          ctx.shadowBlur = 0;
        } else {
          ctx.fillStyle = '#0f172a';
          ctx.shadowColor = node.color;
          ctx.shadowBlur = node.isLocal ? 14 : 8;
        }
        ctx.fill();
        ctx.shadowBlur = 0;

        ctx.strokeStyle = isDark ? (node.rejected ? '#7f1d1d' : '#1e293b') : node.color;
        ctx.lineWidth = node.isLocal ? 2 : 1.5;
        ctx.stroke();

        ctx.save();
        ctx.globalAlpha = isDark ? 0.35 : 1.0;
        ctx.font = 'bold 9px monospace';
        ctx.fillStyle = isDark ? '#94a3b8' : '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(node.icon, nx, ny);
        ctx.restore();

        if (isDark && node.rejected) {
          ctx.beginPath();
          ctx.arc(nx + 13, ny - 13, 6.5, 0, Math.PI * 2);
          ctx.fillStyle = '#450a0a';
          ctx.fill();
          ctx.strokeStyle = '#dc2626';
          ctx.lineWidth = 1.2;
          ctx.stroke();
          ctx.font = 'bold 8px sans-serif';
          ctx.fillStyle = '#f87171';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('✕', nx + 13, ny - 12.5);
        }

        ctx.font = '10px -apple-system, sans-serif';
        ctx.fillStyle = isDark ? 'rgba(148, 163, 184, 0.5)' : '#ffffff';
        ctx.textAlign = 'center';
        ctx.fillText(node.name, nx, ny + 28);

        ctx.font = '8.5px monospace';
        if (node.isLocal) {
          ctx.fillStyle = node.online ? '#10b981' : '#64748b';
          ctx.fillText(node.online ? '● ONLINE' : '○ OFFLINE', nx, ny + 39);
        } else if (node.online) {
          ctx.fillStyle = '#10b981';
          ctx.fillText(typeof node.latencyMs === 'number' ? `● ${node.latencyMs}ms` : '● ONLINE', nx, ny + 39);
        } else if (node.rejected) {
          ctx.fillStyle = '#dc2626';
          ctx.fillText('✕ UNREACHABLE', nx, ny + 39);
        } else {
          ctx.fillStyle = '#475569';
          ctx.fillText('○ OFFLINE', nx, ny + 39);
        }
      }

      if (nodes.length === 1) {
        ctx.font = '10px -apple-system, sans-serif';
        ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
        ctx.textAlign = 'center';
        ctx.fillText('No peers linked yet — connect to relay to discover peers', W / 2, H - 16);
      }

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);
    return () => {
      window.removeEventListener('resize', resize);
      cancelAnimationFrame(animId);
    };
  }, [selectedNode]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;

    let found = null;
    for (const node of nodesRef.current) {
      const nx = node.x * rect.width;
      const ny = node.y * rect.height;
      if (Math.hypot(cx - nx, cy - ny) < 28) {
        found = node;
        break;
      }
    }
    setSelectedNode(found);
  };

  const onlineCount = meshPeers.filter(p => p.online && relayConnected).length;

  return (
    <Card style={{ marginBottom: '1rem', padding: 0, overflow: 'hidden' }}>
      <div className="nv-mesh-toolbar" style={{ padding: '0.65rem 0.85rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
          <span
            className="nv-pulse-dot"
            style={{
              background: relayConnected && onlineCount > 0 ? '#10b981' : (relayConnected ? '#f59e0b' : '#475569')
            }}
          />
          <span style={{ fontWeight: 600, fontSize: '0.85rem', color: '#fff' }}>
            Mesh Topology ({onlineCount}/{meshPeers.length})
          </span>
        </div>
        <div style={{ display: 'flex', gap: '0.35rem' }}>
          <button className="nv-btn nv-btn-sm" onClick={() => handleBeam('1week')} style={{ fontSize: '0.72rem', padding: '0.25rem 0.5rem' }}>
            Extend
          </button>
          <button className="nv-btn nv-btn-ghost nv-btn-sm" onClick={handlePing} style={{ fontSize: '0.72rem', padding: '0.25rem 0.5rem' }}>
            Ping
          </button>
          <button className="nv-btn nv-btn-ghost nv-btn-sm" onClick={handleSync} style={{ fontSize: '0.72rem', padding: '0.25rem 0.5rem' }}>
            Sync
          </button>
        </div>
      </div>

      <div style={{ position: 'relative', width: '100%', height: '260px', background: '#04060a' }}>
        <canvas ref={canvasRef} onClick={handleCanvasClick} style={{ width: '100%', height: '100%', display: 'block' }} />

        {selectedNode && (
          <div style={{
            position: 'absolute', bottom: '8px', left: '8px', right: '8px',
            background: selectedNode.online || selectedNode.isLocal ? 'rgba(15, 23, 42, 0.95)' : 'rgba(10, 8, 12, 0.96)',
            border: `1px solid ${selectedNode.online || selectedNode.isLocal ? 'rgba(16, 185, 129, 0.3)' : (selectedNode.rejected ? 'rgba(185, 28, 28, 0.5)' : 'rgba(71, 85, 105, 0.4)')}`,
            borderRadius: 'var(--nv-radius-sm)', padding: '0.65rem 0.85rem',
            backdropFilter: 'blur(12px)', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            boxShadow: '0 4px 20px rgba(0,0,0,0.6)', gap: '0.5rem'
          }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 700, color: selectedNode.online || selectedNode.isLocal ? '#fff' : '#94a3b8', fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span>{selectedNode.name}</span>
                {selectedNode.isLocal && <span className={`nv-badge ${selectedNode.online ? 'success' : ''}`} style={{ fontSize: '0.6rem', marginLeft: '4px' }}>Local</span>}
              </div>
              <div style={{ fontSize: '0.65rem', color: selectedNode.online ? '#10b981' : (selectedNode.rejected ? '#f87171' : 'var(--nv-muted)'), fontFamily: 'var(--nv-font-mono)' }}>
                {selectedNode.isLocal
                  ? (selectedNode.online ? '● Relay Connected' : '○ Relay Offline')
                  : (selectedNode.online
                    ? (typeof selectedNode.latencyMs === 'number' ? `● ${selectedNode.latencyMs}ms • E2E Relay` : '● Online • E2E Relay')
                    : (selectedNode.rejected ? `✕ Unreachable (${selectedNode.rejectReason || 'offline'})` : '○ Offline'))}
              </div>
            </div>
            {!selectedNode.isLocal && (
              <div style={{ display: 'flex', gap: '0.3rem', flexShrink: 0 }}>
                <button className="nv-btn nv-btn-ghost nv-btn-sm" onClick={() => onPingSinglePeer(selectedNode.deviceId)} style={{ fontSize: '0.66rem', padding: '0.22rem 0.4rem' }}>
                  Ping
                </button>
                <button className="nv-btn nv-btn-sm" onClick={() => handleBeam('1week')} style={{ fontSize: '0.66rem', padding: '0.22rem 0.4rem' }}>
                  +1W
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

function QrScannerModal({
  onDetected,
  onClose,
  showToast
}: {
  onDetected: (code: string) => void;
  onClose: () => void;
  showToast: (msg: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [camErr, setCamErr] = useState<string | null>(null);
  const [manualUri, setManualUri] = useState('');
  const [isRequestingPerm, setIsRequestingPerm] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    let stopFn: (() => void) | null = null;
    let isMounted = true;

    async function initCamera() {
      // Proactively ensure permission is requested
      await requestCameraPermission();

      if (!isMounted) return;

      if (videoRef.current) {
        try {
          const stop = await startCameraQrScanner(
            videoRef.current,
            (detected) => {
              onDetected(detected);
            },
            (err) => {
              if (isMounted) {
                setCamErr(err?.message?.includes('Permission') || err?.name === 'NotAllowedError'
                  ? 'Camera permission was denied. Tap "Grant Camera Permission" below or select an image screenshot.'
                  : 'Camera access not available on this device. You can upload an image or paste the link below.');
              }
            }
          );
          if (isMounted) {
            stopFn = stop;
            setCamErr(null);
          } else {
            stop();
          }
        } catch {
          if (isMounted) {
            setCamErr('Camera permission needed to scan QR code.');
          }
        }
      }
    }

    initCamera();

    return () => {
      isMounted = false;
      if (stopFn) stopFn();
    };
  }, [retryKey]);

  async function handleGrantPermission() {
    setIsRequestingPerm(true);
    try {
      const granted = await requestCameraPermission();
      if (granted) {
        showToast('Camera permission granted! Connecting camera...');
        setCamErr(null);
        setRetryKey(k => k + 1);
      } else {
        setCamErr('Permission not granted yet. Please allow Camera in device Settings > Apps > NextVault.');
      }
    } catch (e: any) {
      setCamErr('Permission request error: ' + (e?.message || e));
    } finally {
      setIsRequestingPerm(false);
    }
  }

  async function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    showToast('Scanning image for QR code...');
    const result = await scanQrFromImageSource(file);
    if (result) {
      onDetected(result);
    } else {
      showToast('Could not detect a QR code in this image.');
    }
  }

  function handleManualSubmit() {
    if (!manualUri.trim()) return;
    onDetected(manualUri.trim());
  }

  return (
    <div className="nv-modal-backdrop" onClick={onClose}>
      <div className="nv-modal" onClick={e => e.stopPropagation()}>
        <div className="nv-modal-header">
          <div className="nv-modal-title">📷 Scan 2FA QR Code</div>
          <button className="nv-btn-icon" type="button" onClick={onClose}>✕</button>
        </div>
        <div className="nv-modal-body">
          <div className="nv-qr-viewfinder">
            <video ref={videoRef} className="nv-qr-video" playsInline autoPlay muted />
            <div className="nv-qr-target">
              <div className="nv-qr-laser" />
            </div>
          </div>
          <p style={{ fontSize: '0.75rem', color: 'var(--nv-muted)', textAlign: 'center', margin: '0' }}>
            Align QR code inside the frame to scan automatically
          </p>

          {camErr && (
            <div style={{ background: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.35)', borderRadius: 'var(--nv-radius-sm)', padding: '0.65rem', textAlign: 'center' }}>
              <div style={{ color: 'var(--nv-danger)', fontSize: '0.78rem', marginBottom: '0.45rem', lineHeight: '1.4' }}>
                {camErr}
              </div>
              <button
                type="button"
                className="nv-btn nv-btn-accent nv-btn-sm"
                disabled={isRequestingPerm}
                onClick={handleGrantPermission}
              >
                {isRequestingPerm ? 'Requesting Permission...' : '📷 Grant Camera Permission'}
              </button>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
            <input
              type="file"
              ref={fileInputRef}
              accept="image/*"
              style={{ display: 'none' }}
              onChange={handleFileSelected}
            />
            <button
              className="nv-btn nv-btn-ghost nv-btn-sm"
              type="button"
              style={{ padding: '0.65rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
              onClick={() => fileInputRef.current?.click()}
            >
              📁 Choose QR Screenshot / Image
            </button>

            <div style={{ display: 'flex', gap: '0.4rem' }}>
              <input
                className="nv-input nv-mono"
                style={{ fontSize: '0.75rem', padding: '0.4rem 0.6rem' }}
                placeholder="Or paste otpauth:// link..."
                value={manualUri}
                onChange={e => setManualUri(e.target.value)}
              />
              <button
                className="nv-btn nv-btn-sm"
                type="button"
                onClick={handleManualSubmit}
              >
                Apply
              </button>
            </div>
          </div>
        </div>
        <div className="nv-modal-footer">
          <button className="nv-btn nv-btn-ghost nv-btn-sm" type="button" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

function AddOtpModal({
  isOpen,
  onClose,
  editingService,
  service,
  setService,
  account,
  setAccount,
  secret,
  setSecret,
  digits,
  setDigits,
  period,
  setPeriod,
  algorithm,
  setAlgorithm,
  onSave,
  onOpenScanner,
  onFileSelect,
  showToast
}: {
  isOpen: boolean;
  onClose: () => void;
  editingService: string | null;
  service: string;
  setService: (s: string) => void;
  account: string;
  setAccount: (a: string) => void;
  secret: string;
  setSecret: (s: string) => void;
  digits: number;
  setDigits: (d: number) => void;
  period: number;
  setPeriod: (p: number) => void;
  algorithm: 'SHA1' | 'SHA256' | 'SHA512';
  setAlgorithm: (a: 'SHA1' | 'SHA256' | 'SHA512') => void;
  onSave: () => void;
  onOpenScanner: () => void;
  onFileSelect: (e: React.ChangeEvent<HTMLInputElement>) => void;
  showToast: (m: string) => void;
}) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  async function handlePasteKey() {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) return;
      const parsed = parseOtpAuthUri(text);
      if (parsed) {
        setService(parsed.service);
        setAccount(parsed.account || '');
        setSecret(parsed.secret);
        setDigits(parsed.digits || 6);
        setPeriod(parsed.period || 30);
        setAlgorithm((parsed.algorithm as any) || 'SHA1');
        showToast(`Parsed otpauth URI for "${parsed.service}"`);
      } else {
        const clean = text.trim().replace(/\s+/g, '').toUpperCase();
        setSecret(clean);
        showToast('Pasted secret key');
      }
    } catch {
      showToast('Clipboard access unavailable. Type or paste manually.');
    }
  }

  return (
    <div className="nv-modal-backdrop" onClick={onClose}>
      <div className="nv-modal" onClick={e => e.stopPropagation()}>
        <div className="nv-modal-header">
          <div className="nv-modal-title">
            {editingService ? 'Edit Authenticator' : 'Add Authenticator'}
          </div>
          <button className="nv-btn-icon" onClick={onClose} title="Close">✕</button>
        </div>

        <div className="nv-modal-body">
          {/* Quick Scanner Actions */}
          {!editingService && (
            <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.25rem' }}>
              <button
                type="button"
                className="nv-btn nv-btn-ghost nv-btn-sm"
                style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', padding: '0.65rem' }}
                onClick={() => { onClose(); onOpenScanner(); }}
              >
                <span>Scan QR Code</span>
              </button>
              <input
                type="file"
                ref={fileRef}
                accept="image/*"
                style={{ display: 'none' }}
                onChange={(e) => { onClose(); onFileSelect(e); }}
              />
              <button
                type="button"
                className="nv-btn nv-btn-ghost nv-btn-sm"
                style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', padding: '0.65rem' }}
                onClick={() => fileRef.current?.click()}
              >
                <span>📁</span>
                <span>Upload QR Image</span>
              </button>
            </div>
          )}

          {!editingService && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', margin: '0.1rem 0' }}>
              <div style={{ flex: 1, height: 1, background: 'var(--nv-border)' }} />
              <span style={{ fontSize: '0.68rem', color: 'var(--nv-muted)', textTransform: 'uppercase', letterSpacing: '1px' }}>
                Or Enter Setup Key
              </span>
              <div style={{ flex: 1, height: 1, background: 'var(--nv-border)' }} />
            </div>
          )}

          {/* Account / Service Name */}
          <div className="nv-m3-field">
            <label className="nv-m3-field-label">Account / Service Name *</label>
            <div className="nv-m3-field-input-wrap">
              <input
                className="nv-m3-field-input"
                placeholder="e.g. GitHub, Google, AWS, Binance"
                value={service}
                onChange={e => setService(e.target.value)}
                autoFocus={!editingService}
              />
            </div>
          </div>

          {/* Account / Email */}
          <div className="nv-m3-field">
            <label className="nv-m3-field-label">Username / Email (Optional)</label>
            <div className="nv-m3-field-input-wrap">
              <input
                className="nv-m3-field-input"
                placeholder="e.g. user@gmail.com"
                value={account}
                onChange={e => setAccount(e.target.value)}
              />
            </div>
          </div>

          {/* Secret Key */}
          <div className="nv-m3-field">
            <label className="nv-m3-field-label">Your Key / Secret (Base32) *</label>
            <div className="nv-m3-field-input-wrap">
              <input
                className="nv-m3-field-input nv-mono"
                style={{ letterSpacing: '1px', textTransform: 'uppercase' }}
                placeholder="e.g. JBSWY3DPEHPK3PXP"
                value={secret}
                onChange={e => setSecret(e.target.value.replace(/\s+/g, '').toUpperCase())}
              />
              <button
                type="button"
                className="nv-btn nv-btn-ghost nv-btn-sm"
                style={{ padding: '0.4rem 0.65rem', borderLeft: '1px solid var(--nv-border)', borderRadius: 0, fontSize: '0.72rem' }}
                onClick={handlePasteKey}
                title="Paste from clipboard"
              >
                📋 Paste
              </button>
            </div>
          </div>

          {/* Advanced Accordion Toggle */}
          <div>
            <button
              type="button"
              className="nv-btn nv-btn-ghost nv-btn-sm"
              style={{ padding: '0.3rem 0', fontSize: '0.75rem', color: 'var(--nv-accent)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
              onClick={() => setShowAdvanced(!showAdvanced)}
            >
              <span>{showAdvanced ? '▼' : '▶'}</span>
              <span>Advanced Options (Digits, Period, Algorithm)</span>
            </button>

            {showAdvanced && (
              <div style={{ marginTop: '0.5rem', padding: '0.75rem', background: 'var(--nv-bg-2)', borderRadius: 'var(--nv-radius-sm)', border: '1px solid var(--nv-border)', display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.74rem', color: 'var(--nv-text-secondary)' }}>Key Type:</span>
                  <span className="nv-badge success" style={{ fontSize: '0.68rem' }}>Time-based (TOTP)</span>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.74rem', color: 'var(--nv-text-secondary)' }}>Code Length:</span>
                  <div style={{ display: 'flex', gap: '0.3rem' }}>
                    <button
                      type="button"
                      className={`nv-badge ${digits === 6 ? 'success' : ''}`}
                      style={{ cursor: 'pointer', padding: '4px 10px', fontSize: '0.7rem' }}
                      onClick={() => setDigits(6)}
                    >
                      6 Digits
                    </button>
                    <button
                      type="button"
                      className={`nv-badge ${digits === 8 ? 'success' : ''}`}
                      style={{ cursor: 'pointer', padding: '4px 10px', fontSize: '0.7rem' }}
                      onClick={() => setDigits(8)}
                    >
                      8 Digits
                    </button>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.74rem', color: 'var(--nv-text-secondary)' }}>Refresh Period:</span>
                  <div style={{ display: 'flex', gap: '0.3rem' }}>
                    <button
                      type="button"
                      className={`nv-badge ${period === 30 ? 'success' : ''}`}
                      style={{ cursor: 'pointer', padding: '4px 10px', fontSize: '0.7rem' }}
                      onClick={() => setPeriod(30)}
                    >
                      30s (Default)
                    </button>
                    <button
                      type="button"
                      className={`nv-badge ${period === 60 ? 'success' : ''}`}
                      style={{ cursor: 'pointer', padding: '4px 10px', fontSize: '0.7rem' }}
                      onClick={() => setPeriod(60)}
                    >
                      60s
                    </button>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.74rem', color: 'var(--nv-text-secondary)' }}>Algorithm:</span>
                  <select
                    className="nv-select nv-select-sm"
                    style={{ fontSize: '0.72rem', padding: '2px 8px' }}
                    value={algorithm}
                    onChange={e => setAlgorithm(e.target.value as any)}
                  >
                    <option value="SHA1">SHA-1 (Default)</option>
                    <option value="SHA256">SHA-256</option>
                    <option value="SHA512">SHA-512</option>
                  </select>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="nv-modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', padding: '0.9rem 1.4rem' }}>
          <button className="nv-btn nv-btn-ghost nv-btn-sm" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="nv-btn nv-btn-accent" type="button" onClick={onSave} disabled={!service.trim() || !secret.trim()}>
            {editingService ? 'Update Authenticator' : 'Save 2FA Account'}
          </button>
        </div>
      </div>
    </div>
  );
}

function AddCredentialModal({
  isOpen,
  onClose,
  editingService,
  service,
  setService,
  username,
  setUsername,
  password,
  setPassword,
  onGeneratePassword,
  onSave,
  getPasswordScore
}: {
  isOpen: boolean;
  onClose: () => void;
  editingService: string | null;
  service: string;
  setService: (s: string) => void;
  username: string;
  setUsername: (u: string) => void;
  password: string;
  setPassword: (p: string) => void;
  onGeneratePassword: () => void;
  onSave: () => void;
  getPasswordScore: (pwd: string) => number;
}) {
  const [showPassword, setShowPassword] = useState(false);
  if (!isOpen) return null;

  const score = getPasswordScore(password);
  const scoreLabel = score >= 4 ? 'Very Strong' : score === 3 ? 'Good' : score === 2 ? 'Fair' : score === 1 ? 'Weak' : 'None';

  return (
    <div className="nv-modal-backdrop" onClick={onClose}>
      <div className="nv-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 480 }}>
        <div className="nv-modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
            <div style={{
              width: 38,
              height: 38,
              borderRadius: 12,
              background: 'linear-gradient(135deg, rgba(0, 229, 153, 0.22), rgba(0, 212, 255, 0.22))',
              border: '1px solid rgba(0, 229, 153, 0.4)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '1.1rem',
              boxShadow: '0 0 12px rgba(0, 229, 153, 0.25)'
            }}>
              🔑
            </div>
            <div>
              <h3 className="nv-modal-title" style={{ fontSize: '1.05rem', margin: 0 }}>
                {editingService ? 'Edit Credential' : 'Add New Login'}
              </h3>
              <p style={{ margin: '2px 0 0', fontSize: '0.74rem', color: 'var(--nv-muted)' }}>
                Encrypted with AES-256-GCM in local SQLCipher
              </p>
            </div>
          </div>
          <button type="button" className="nv-btn-icon" onClick={onClose} title="Close">✕</button>
        </div>

        <div className="nv-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          {/* Website / Service */}
          <div className="nv-m3-field">
            <label className="nv-m3-label">Website or App Domain</label>
            <input
              type="text"
              className="nv-m3-input"
              placeholder="e.g. github.com, google.com"
              value={service}
              onChange={e => setService(e.target.value)}
              autoFocus
            />
          </div>

          {/* Username / Email */}
          <div className="nv-m3-field">
            <label className="nv-m3-label">Username, Email, or Account</label>
            <input
              type="text"
              className="nv-m3-input"
              placeholder="user@example.com"
              value={username}
              onChange={e => setUsername(e.target.value)}
            />
          </div>

          {/* Password */}
          <div className="nv-m3-field">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label className="nv-m3-label">Password / Secret</label>
              <button
                type="button"
                className="nv-btn nv-btn-ghost nv-btn-sm"
                style={{ padding: '0.2rem 0.6rem', fontSize: '0.72rem', height: 26, minHeight: 26 }}
                onClick={onGeneratePassword}
              >
                Generate
              </button>
            </div>
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <input
                type={showPassword ? 'text' : 'password'}
                className="nv-m3-input"
                style={{ fontFamily: 'var(--nv-font-mono)', paddingRight: '2.5rem' }}
                placeholder="Enter or generate password"
                value={password}
                onChange={e => setPassword(e.target.value)}
              />
              <button
                type="button"
                className="nv-btn-icon"
                style={{ position: 'absolute', right: 6, width: 28, height: 28, minWidth: 28, minHeight: 28, background: 'transparent', border: 'none', color: 'var(--nv-muted)', fontSize: '0.75rem' }}
                onClick={() => setShowPassword(p => !p)}
                title={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>

            {/* Real-time Strength Meter */}
            {password && (
              <div className="nv-strength-wrap" style={{ marginTop: '0.4rem' }}>
                <div className="nv-strength-bars">
                  <div className={`nv-strength-bar ${score >= 1 ? (score === 1 ? 'weak' : score === 2 ? 'fair' : score === 3 ? 'good' : 'strong') : ''}`}></div>
                  <div className={`nv-strength-bar ${score >= 2 ? (score === 2 ? 'fair' : score === 3 ? 'good' : 'strong') : ''}`}></div>
                  <div className={`nv-strength-bar ${score >= 3 ? (score === 3 ? 'good' : 'strong') : ''}`}></div>
                  <div className={`nv-strength-bar ${score >= 4 ? 'strong' : ''}`}></div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.7rem', color: 'var(--nv-muted)' }}>
                  <span>Entropy strength</span>
                  <span style={{ fontWeight: 700, color: score >= 3 ? '#00e599' : score === 2 ? '#ffb74d' : '#ff5252' }}>
                    {scoreLabel}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="nv-modal-footer">
          <button type="button" className="nv-btn nv-btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="nv-btn"
            disabled={!service.trim() || !password.trim()}
            onClick={onSave}
          >
            {editingService ? 'Update Credential' : 'Save to Vault'}
          </button>
        </div>
      </div>
    </div>
  );
}

function SpeedDialMenu({
  isOpen,
  onClose,
  onAddLogin,
  onAdd2FA,
  onScanQr,
  onSync
}: {
  isOpen: boolean;
  onClose: () => void;
  onAddLogin: () => void;
  onAdd2FA: () => void;
  onScanQr: () => void;
  onSync: () => void;
}) {
  if (!isOpen) return null;

  return (
    <div
      className="nv-modal-backdrop"
      style={{ alignItems: 'flex-end', paddingBottom: 'calc(80px + env(safe-area-inset-bottom, 0px))' }}
      onClick={onClose}
    >
      <div
        className="nv-modal"
        onClick={e => e.stopPropagation()}
        style={{
          maxWidth: 320,
          marginRight: '1.25rem',
          marginLeft: 'auto',
          borderRadius: 22,
          background: 'rgba(16, 23, 38, 0.96)',
          backdropFilter: 'blur(24px)',
          border: '1px solid rgba(255, 255, 255, 0.12)',
          boxShadow: '0 16px 40px rgba(0, 0, 0, 0.8), 0 0 24px rgba(0, 229, 153, 0.15)',
          padding: '0.65rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.35rem',
          animation: 'nvModalPop 0.2s cubic-bezier(0.2, 0, 0, 1)'
        }}
      >
        <button
          type="button"
          className="nv-speed-dial-item"
          onClick={() => { onClose(); onScanQr(); }}
        >
          <span className="nv-speed-dial-icon" style={{ background: 'rgba(0, 212, 255, 0.18)', color: '#00d4ff' }}>📷</span>
          <div style={{ textAlign: 'left' }}>
            <div style={{ fontWeight: 700, fontSize: '0.86rem', color: '#fff' }}>Scan 2FA QR Code</div>
            <div style={{ fontSize: '0.7rem', color: 'var(--nv-muted)' }}>Use camera or screenshot</div>
          </div>
        </button>

        <button
          type="button"
          className="nv-speed-dial-item"
          onClick={() => { onClose(); onAdd2FA(); }}
        >
          <span className="nv-speed-dial-icon" style={{ background: 'rgba(16, 185, 129, 0.12)', color: 'var(--nv-primary)', fontSize: '0.75rem', fontWeight: 600 }}>2FA</span>
          <div style={{ textAlign: 'left' }}>
            <div style={{ fontWeight: 600, fontSize: '0.86rem', color: '#fff' }}>Add 2FA Authenticator</div>
            <div style={{ fontSize: '0.7rem', color: 'var(--nv-muted)' }}>Enter key manually (RFC 6238)</div>
          </div>
        </button>

        <button
          type="button"
          className="nv-speed-dial-item"
          onClick={() => { onClose(); onAddLogin(); }}
        >
          <span className="nv-speed-dial-icon" style={{ background: 'rgba(255, 255, 255, 0.08)', color: 'var(--nv-text)', fontSize: '0.75rem', fontWeight: 600 }}>KEY</span>
          <div style={{ textAlign: 'left' }}>
            <div style={{ fontWeight: 600, fontSize: '0.86rem', color: '#fff' }}>New Login Credential</div>
            <div style={{ fontSize: '0.7rem', color: 'var(--nv-muted)' }}>Site, username, password</div>
          </div>
        </button>

        <div style={{ height: 1, background: 'rgba(255, 255, 255, 0.08)', margin: '0.2rem 0' }} />

        <button
          type="button"
          className="nv-speed-dial-item"
          onClick={() => { onClose(); onSync(); }}
        >
          <span className="nv-speed-dial-icon" style={{ background: 'rgba(255, 255, 255, 0.08)', color: '#94a3b8' }}>🔄</span>
          <div style={{ textAlign: 'left' }}>
            <div style={{ fontWeight: 600, fontSize: '0.82rem', color: 'var(--nv-text-secondary)' }}>Sync with P2P Mesh</div>
          </div>
        </button>
      </div>
    </div>
  );
}

function BulkImportModal({
  type,
  onClose,
  showToast,
  onImportDone
}: {
  type: 'vault' | 'otp' | 'all';
  onClose: () => void;
  showToast: (msg: string) => void;
  onImportDone: () => void;
}) {
  const [rawText, setRawText] = useState('');
  const [fileName, setFileName] = useState('');
  const [parsed, setParsed] = useState<{ passwords: any[]; otps: any[] }>({ passwords: [], otps: [] });
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  function onTextChange(val: string) {
    setRawText(val);
    if (!val.trim()) {
      setParsed({ passwords: [], otps: [] });
      return;
    }
    const res = parseBulkImport(val);
    setParsed({ passwords: res.passwords || [], otps: res.otps || [] });
  }

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(`${file.name} (${(file.size / 1024).toFixed(1)} KB)`);
    const reader = new FileReader();
    reader.onload = ev => {
      const text = ev.target?.result;
      if (typeof text === 'string') {
        onTextChange(text);
      }
    };
    reader.readAsText(file);
  }

  async function handleImport() {
    setBusy(true);
    let total = 0;
    try {
      if (parsed.passwords.length > 0 && (window as any).nexVault?.bulkImportPasswords) {
        const r = await (window as any).nexVault.bulkImportPasswords(parsed.passwords);
        if (r && r.success) total += r.count || parsed.passwords.length;
      }
      if (parsed.otps.length > 0 && (window as any).nexVault?.bulkImportOTPs) {
        const r = await (window as any).nexVault.bulkImportOTPs(parsed.otps);
        if (r && r.success) total += r.count || parsed.otps.length;
      }
      showToast(`✅ Successfully imported ${total} credentials into mesh!`);
      onImportDone();
      onClose();
    } catch (err: any) {
      showToast('Import error: ' + err.message);
    } finally {
      setBusy(false);
    }
  }

  const title = type === 'otp' ? 'Bulk Import 2FA Accounts' : (type === 'vault' ? 'Bulk Import Passwords' : 'Bulk Import Credentials & 2FA');

  return (
    <div className="nv-modal-backdrop" onClick={onClose}>
      <div className="nv-modal" onClick={e => e.stopPropagation()}>
        <div className="nv-modal-header">
          <div className="nv-modal-title">{title}</div>
          <button className="nv-btn nv-btn-ghost nv-btn-sm" type="button" onClick={onClose}>✕</button>
        </div>
        <div className="nv-modal-body">
          <div style={{ fontSize: '0.8rem', color: 'var(--nv-muted)', lineHeight: '1.4' }}>
            Supports Chrome, Bitwarden, 1Password CSV/JSON exports, and <code>otpauth://</code> 2FA lists.
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <input type="file" ref={fileRef} accept=".csv,.json,.txt" style={{ display: 'none' }} onChange={onFileChange} />
            <button className="nv-btn nv-btn-accent nv-btn-sm" type="button" onClick={() => fileRef.current?.click()}>
              Choose File (.csv, .json)
            </button>
            <span style={{ fontSize: '0.75rem', color: 'var(--nv-muted)' }}>{fileName || 'No file selected'}</span>
          </div>

          <div>
            <label className="nv-label">Or paste CSV, JSON, or otpauth:// links:</label>
            <textarea
              className="nv-input nv-mono"
              rows={5}
              style={{ fontSize: '0.75rem' }}
              placeholder="Paste data here..."
              value={rawText}
              onChange={e => onTextChange(e.target.value)}
            />
          </div>

          {(parsed.passwords.length > 0 || parsed.otps.length > 0) && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', fontWeight: 600, color: '#fff', marginBottom: '0.4rem' }}>
                <span>Detected Records:</span>
                <span className="nv-badge success">{parsed.passwords.length} Passwords, {parsed.otps.length} 2FA</span>
              </div>
              <div className="nv-import-preview">
                {parsed.passwords.slice(0, 30).map((p, i) => (
                  <div className="nv-import-tag" key={'p-' + i}>
                    <span><strong>{p.service}</strong> {p.username ? `(${p.username})` : ''}</span>
                    <span style={{ color: 'var(--nv-muted)', fontSize: '0.7rem' }}>Password</span>
                  </div>
                ))}
                {parsed.otps.slice(0, 30).map((o, i) => (
                  <div className="nv-import-tag" key={'o-' + i}>
                    <span><strong>{o.service}</strong></span>
                    <span style={{ color: 'var(--nv-primary)', fontSize: '0.7rem' }}>2FA TOTP</span>
                  </div>
                ))}
                {(parsed.passwords.length + parsed.otps.length) > 60 && (
                  <div style={{ textAlign: 'center', color: 'var(--nv-muted)', fontSize: '0.7rem', padding: '0.2rem' }}>
                    + {(parsed.passwords.length + parsed.otps.length) - 60} more items...
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        <div className="nv-modal-footer">
          <button className="nv-btn nv-btn-ghost nv-btn-sm" type="button" onClick={onClose} disabled={busy}>Cancel</button>
          <button
            className="nv-btn nv-btn-sm"
            type="button"
            onClick={handleImport}
            disabled={busy || (parsed.passwords.length === 0 && parsed.otps.length === 0)}
          >
            {busy ? 'Importing...' : 'Import to Vault & Mesh'}
          </button>
        </div>
      </div>
    </div>
  );
}

function RestrictedSettingsGuideModal({
  onClose,
  showToast,
  diagStatus
}: {
  onClose: () => void;
  showToast: (msg: string) => void;
  diagStatus: { sdkInt: number; hasRestrictedSettings: boolean; packageName: string } | null;
}) {
  const [copiedAdb, setCopiedAdb] = useState(false);
  const pkg = diagStatus?.packageName || 'com.nexvault.app';
  const adbCmd = `adb shell cmd appops set ${pkg} ACCESS_RESTRICTED_SETTINGS allow`;

  const copyAdb = () => {
    if (navigator?.clipboard) {
      navigator.clipboard.writeText(adbCmd);
      setCopiedAdb(true);
      showToast('Copied ADB bypass command to clipboard');
      setTimeout(() => setCopiedAdb(false), 2500);
    }
  };

  return (
    <div className="nv-modal-backdrop" onClick={onClose} style={{ zIndex: 1200 }}>
      <div
        className="nv-modal"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: '440px', width: '92%', maxHeight: '85vh', overflowY: 'auto' }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: '1.2rem' }}>🔓</span>
            <div>
              <div style={{ fontWeight: 700, color: '#fff', fontSize: '0.95rem' }}>
                Fix "Restricted Setting" Block
              </div>
              <div style={{ fontSize: '0.7rem', color: 'var(--nv-muted)' }}>
                Android 13, 14 &amp; 15 Sideload Permission Unlock
              </div>
            </div>
          </div>
          <button
            className="nv-btn nv-btn-ghost nv-btn-sm"
            onClick={onClose}
            style={{ fontSize: '0.8rem', padding: '0.2rem 0.5rem' }}
          >
            ✕
          </button>
        </div>

        {/* Why this happens banner */}
        <div
          style={{
            background: 'rgba(234, 179, 8, 0.08)',
            border: '1px solid rgba(234, 179, 8, 0.25)',
            borderRadius: 'var(--nv-radius-sm)',
            padding: '0.65rem',
            marginBottom: '0.85rem'
          }}
        >
          <div style={{ fontWeight: 600, color: '#facc15', fontSize: '0.76rem', marginBottom: '0.2rem' }}>
            Why does Android say "Restricted setting"?
          </div>
          <p style={{ fontSize: '0.72rem', color: 'var(--nv-text-secondary)', margin: 0, lineHeight: '1.4' }}>
            In modern Android (API 33+), Google locks Accessibility for apps installed outside Google Play. The setting is grayed out until you manually allow restricted settings in App Info.
          </p>
        </div>

        {/* 4 Illustrated Steps */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', marginBottom: '1rem' }}>
          <div style={{ display: 'flex', gap: '0.6rem', background: 'var(--nv-bg-2)', padding: '0.6rem', borderRadius: 'var(--nv-radius-sm)', border: '1px solid var(--nv-border)' }}>
            <div style={{ width: '22px', height: '22px', borderRadius: '50%', background: 'var(--nv-primary)', color: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: '0.75rem', flexShrink: 0 }}>
              1
            </div>
            <div>
              <div style={{ fontWeight: 600, color: '#fff', fontSize: '0.78rem' }}>Tap "Open App Info" Below</div>
              <div style={{ fontSize: '0.7rem', color: 'var(--nv-muted)' }}>
                This directly opens NexVault's application details in Android Settings.
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '0.6rem', background: 'var(--nv-bg-2)', padding: '0.6rem', borderRadius: 'var(--nv-radius-sm)', border: '1px solid var(--nv-border)' }}>
            <div style={{ width: '22px', height: '22px', borderRadius: '50%', background: 'var(--nv-primary)', color: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: '0.75rem', flexShrink: 0 }}>
              2
            </div>
            <div>
              <div style={{ fontWeight: 600, color: '#fff', fontSize: '0.78rem' }}>Tap the 3 Dots (⋮) Top-Right</div>
              <div style={{ fontSize: '0.7rem', color: 'var(--nv-muted)' }}>
                In the upper-right corner of the App Info page, tap the overflow menu icon.
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '0.6rem', background: 'var(--nv-bg-2)', padding: '0.6rem', borderRadius: 'var(--nv-radius-sm)', border: '1px solid var(--nv-border)' }}>
            <div style={{ width: '22px', height: '22px', borderRadius: '50%', background: 'var(--nv-primary)', color: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: '0.75rem', flexShrink: 0 }}>
              3
            </div>
            <div>
              <div style={{ fontWeight: 600, color: '#fff', fontSize: '0.78rem' }}>Select "Allow restricted settings"</div>
              <div style={{ fontSize: '0.7rem', color: 'var(--nv-muted)' }}>
                Confirm with your fingerprint, face unlock, or device PIN.
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '0.6rem', background: 'var(--nv-bg-2)', padding: '0.6rem', borderRadius: 'var(--nv-radius-sm)', border: '1px solid var(--nv-border)' }}>
            <div style={{ width: '22px', height: '22px', borderRadius: '50%', background: 'var(--nv-primary)', color: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: '0.75rem', flexShrink: 0 }}>
              4
            </div>
            <div>
              <div style={{ fontWeight: 600, color: '#fff', fontSize: '0.78rem' }}>Return Here &amp; Enable Overlay</div>
              <div style={{ fontSize: '0.7rem', color: 'var(--nv-muted)' }}>
                Tap "Open Accessibility Settings" — the toggle will now be unlocked and ready to turn ON!
              </div>
            </div>
          </div>
        </div>

        {/* 1-Tap Action Buttons */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', marginBottom: '0.75rem' }}>
          <button
            className="nv-btn nv-btn-accent"
            onClick={async () => {
              await openAppDetailsSettings();
              showToast('Look for (⋮) in top-right -> "Allow restricted settings"');
            }}
            style={{ fontWeight: 700 }}
          >
            🔓 1. Open App Info to Allow Restricted Settings
          </button>
          <button
            className="nv-btn nv-btn-ghost"
            onClick={async () => {
              await openAccessibilitySettings();
              showToast('Turn ON "NexVault Autofill Overlay"');
            }}
          >
            ⚙️ 2. Open Accessibility Settings
          </button>
        </div>

        {/* ADB Bypass for Power Users */}
        <div style={{ background: 'black', padding: '0.5rem 0.65rem', borderRadius: 'var(--nv-radius-sm)', border: '1px solid var(--nv-border)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.25rem' }}>
            <span style={{ fontSize: '0.65rem', color: 'var(--nv-dim)', fontFamily: 'monospace' }}>DEVELOPER ADB COMMAND:</span>
            <button
              className="nv-btn nv-btn-ghost nv-btn-sm"
              onClick={copyAdb}
              style={{ fontSize: '0.65rem', padding: '0.15rem 0.4rem' }}
            >
              {copiedAdb ? '✓ Copied' : 'Copy'}
            </button>
          </div>
          <code style={{ fontSize: '0.68rem', color: 'var(--nv-accent)', wordBreak: 'break-all', fontFamily: 'monospace' }}>
            {adbCmd}
          </code>
        </div>
      </div>
    </div>
  );
}

type TabType = 'dashboard' | 'protection' | 'vault' | 'otp' | 'grid' | 'security' | 'settings' | 'quick-fill';
type QuickFillView = 'vault' | 'generator' | 'settings';

function App() {
  // Navigation
  const [activeTab, setActiveTab] = useState<TabType>('dashboard');

  // Bitdefender Dark / Light Theme
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('nv_theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('nv_theme', theme);
    } catch {}
  }, [theme]);

  const toggleTheme = () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));

  // Auth State
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [tokenJson, setTokenJson] = useState('');
  const [status, setStatus] = useState('Ready');
  const [authMode, setAuthMode] = useState<'existing' | 'new'>('existing');
  const [unlocked, setUnlocked] = useState(false);

  // Vault State
  const [vaultItems, setVaultItems] = useState<{ service: string; username?: string; createdAt: string }[]>([]);
  const [vaultSearch, setVaultSearch] = useState('');
  const [vaultSort, setVaultSort] = useState<'date-desc' | 'date-asc' | 'name-asc' | 'name-desc' | 'user-asc'>('date-desc');
  const [vaultFilter, setVaultFilter] = useState<'all' | 'has-user' | 'no-user'>('all');
  const [vaultCategory, setVaultCategory] = useState<'all' | 'logins' | '2fa'>('all');
  const [settingsSubTab, setSettingsSubTab] = useState<'preferences' | 'security'>('preferences');
  const [vaultGroup, setVaultGroup] = useState<'none' | 'site' | 'account' | 'letter'>('site');
  const [vaultPage, setVaultPage] = useState(1);
  const [vaultPageSize, setVaultPageSize] = useState(10);
  const [otpPage, setOtpPage] = useState(1);
  const [otpPageSize, setOtpPageSize] = useState(10);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setVaultPage(1);
  }, [vaultSearch, vaultFilter, vaultCategory, vaultSort, vaultGroup]);
  const [quickFillView, setQuickFillView] = useState<QuickFillView>('vault');
  const [quickFillSearch, setQuickFillSearch] = useState('');
  const [quickFillStatus, setQuickFillStatus] = useState('Ready');
  const [quickFillPassword, setQuickFillPassword] = useState('');
  const [quickFillPasswordLength, setQuickFillPasswordLength] = useState(24);
  const [showAddVault, setShowAddVault] = useState(false);
  const [editingVaultService, setEditingVaultService] = useState<string | null>(null);
  const [editingVaultUsername, setEditingVaultUsername] = useState<string | null>(null);
  const [service, setService] = useState('');
  const [vaultUsername, setVaultUsername] = useState('');
  const [credential, setCredential] = useState('');

  function generateMobilePassword() {
    const chars = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%^&*-_+=';
    let res = '';
    const array = new Uint32Array(20);
    window.crypto.getRandomValues(array);
    for (let i = 0; i < 20; i++) res += chars[array[i] % chars.length];
    setCredential(res);
    showToast('Generated strong 20-character password');
  }

  function getPasswordScore(pass: string) {
    if (!pass) return 0;
    let s = 0;
    if (pass.length >= 8) s++;
    if (pass.length >= 14) s++;
    if (/[A-Z]/.test(pass) && /[a-z]/.test(pass)) s++;
    if (/[0-9]/.test(pass) && /[^A-Za-z0-9]/.test(pass)) s++;
    return s;
  }

  // OTP State
  const [otpItems, setOtpItems] = useState<{ service: string; code?: string; account?: string; digits?: number; period?: number }[]>([]);
  const [otpSearch, setOtpSearch] = useState('');
  useEffect(() => {
    setOtpPage(1);
  }, [otpSearch]);
  const [showAddOtp, setShowAddOtp] = useState(false);
  const [showSpeedDial, setShowSpeedDial] = useState(false);
  const [editingOtpService, setEditingOtpService] = useState<string | null>(null);
  const [otpService, setOtpService] = useState('');
  const [otpAccount, setOtpAccount] = useState('');
  const [otpSecret, setOtpSecret] = useState('');
  const [otpDigits, setOtpDigits] = useState<number>(6);
  const [otpPeriod, setOtpPeriod] = useState<number>(30);
  const [otpAlgorithm, setOtpAlgorithm] = useState<'SHA1' | 'SHA256' | 'SHA512'>('SHA1');
  const [countdown, setCountdown] = useState(30);

  // Security & Auto-Lock State
  const [autoLockMinutes, setAutoLockMinutesState] = useState<number | 'never'>(() => (window as any).nexVault?.getAutoLockMinutes?.() ?? 5);
  const [securityDeadlineStatus, setSecurityDeadlineStatus] = useState<{
    isWithinWindow: boolean;
    deadline: string;
    remainingSeconds: number;
    isExpired: boolean;
    meshEnrolled?: boolean;
    meshReachable?: boolean;
    timerPaused?: boolean;
    canManualExtend?: boolean;
    canLeaveMesh?: boolean;
  } | null>(null);
  const [selectedExtension, setSelectedExtension] = useState<'1week' | '1month' | '3months'>('1week');
  const [incomingExtensionRequest, setIncomingExtensionRequest] = useState<PeerExtensionRequest | null>(null);
  const [incomingExtensionGrant, setIncomingExtensionGrant] = useState<{
    grantId: string;
    from: string;
    granterDeviceName: string;
    duration: string;
    newDeadline: string;
  } | null>(null);
  const [incomingExtensionPrompt, setIncomingExtensionPrompt] = useState<{
    from: string;
    fromDeviceName: string;
    duration: string;
  } | null>(null);
  const [pendingExtensionRequest, setPendingExtensionRequest] = useState<{ requestId: string; duration: string; expiresAt: string; peersCount?: number } | null>(() => {
    try {
      const saved = localStorage.getItem('nexvault_pending_extension_request');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  // NexGrid State
  const [relayUrl, setRelayUrl] = useState(() => getSavedRelayUrl());
  const [gridStatus, setGridStatus] = useState<'disconnected' | 'connecting' | 'connected' | 'paired'>('disconnected');
  const [pairingCode, setPairingCode] = useState('');
  const [generatedPairCode, setGeneratedPairCode] = useState<string | null>(null);
  const [incomingRequest, setIncomingRequest] = useState<{ from: string; deviceName: string } | null>(null);
  const [trustedDevices, setTrustedDevices] = useState<{ deviceId: string; deviceName?: string; pairedAt?: string }[]>([]);
  const [meshPeers, setMeshPeers] = useState<MeshPeerStatus[]>([]);
  const [relayConnected, setRelayConnected] = useState(false);
  const [daemonEnabled, setDaemonEnabled] = useState<boolean>(() => getBackgroundDaemonEnabled());
  const [daemonRunning, setDaemonRunning] = useState(false);
  const [daemonNotifPerm, setDaemonNotifPerm] = useState(true);
  const [daemonBatteryOk, setDaemonBatteryOk] = useState(true);
  const [lastMeshEvent, setLastMeshEvent] = useState<{ id: number; type: 'ping-ok' | 'rejected' | 'sync' | 'grant' | 'ack' | 'offline'; peerId: string; latencyMs?: number | null; reason?: string } | null>(null);
  const [gridLog, setGridLog] = useState<string[]>([]);

  // Sync & Updates
  const [isSyncing, setIsSyncing] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<number | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [updateInfo, setUpdateInfo] = useState<{
    hasUpdate: boolean;
    latestVersion: string;
    downloadUrl?: string;
    size?: number;
    sha256?: string;
  } | null>(null);

  // Bulk Import & QR Scanning State
  const [isScanningQr, setIsScanningQr] = useState(false);
  const [importModalType, setImportModalType] = useState<'vault' | 'otp' | 'all' | null>(null);

  // Instant Copy Feedback
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Accessibility Autofill Overlay & Security Policy State
  const [a11yEnabled, setA11yEnabled] = useState(false);
  const [sysAutofillEnabled, setSysAutofillEnabled] = useState(false);
  const [showRestrictedGuide, setShowRestrictedGuide] = useState(false);
  const [securityPolicy, setSecurityPolicy] = useState<DeviceSecurityPolicy>(getSecurityPolicy());
  const [diagStatus, setDiagStatus] = useState<{
    sdkInt: number;
    hasRestrictedSettings: boolean;
    packageName: string;
    isAccessibilityEnabled: boolean;
    isAutofillEnabled: boolean;
  } | null>(null);

  useEffect(() => {
    isAutofillEnabled().then(setSysAutofillEnabled).catch(() => {});
    isAccessibilityEnabled().then(setA11yEnabled).catch(() => {});
    getAutofillDiagnosticStatus().then(setDiagStatus).catch(() => {});
    const onWindowFocus = () => {
      isAutofillEnabled().then(setSysAutofillEnabled).catch(() => {});
      isAccessibilityEnabled().then(setA11yEnabled).catch(() => {});
      getAutofillDiagnosticStatus().then(setDiagStatus).catch(() => {});
    };
    window.addEventListener('focus', onWindowFocus);
    return () => window.removeEventListener('focus', onWindowFocus);
  }, []);

  function onUpdateSecurityPolicy(partial: Partial<DeviceSecurityPolicy>) {
    const updated = saveSecurityPolicy(partial);
    setSecurityPolicy(updated);
    showToast(`Security policy updated: ${updated.profile.toUpperCase()}`);
  }

  useEffect(() => {
    isAutofillEnabled().then((enabled) => {
      if (!enabled) setQuickFillStatus('Enable NexVault as the Android Autofill service');
    }).catch(() => {});
  }, []);

  function markCopied(key: string) {
    setCopiedKey(key);
    setTimeout(() => {
      setCopiedKey(prev => (prev === key ? null : prev));
    }, 1800);
  }

  function showToast(msg: string) {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3500);
  }

  function generateQuickFillPassword(length = quickFillPasswordLength) {
    const charset = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*-_+=';
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, byte => charset[byte % charset.length]).join('');
  }

  function openQuickFill() {
    setActiveTab('quick-fill');
    setQuickFillView('vault');
    setQuickFillStatus('Ready');
    if (!quickFillPassword) setQuickFillPassword(generateQuickFillPassword());
  }

  async function copyQuickFillCredential(serviceName: string, kind: 'password' | 'username') {
    try {
      const result = await (window as any).nexVault.getPassword(serviceName);
      const value = kind === 'password' ? result?.password : result?.username;
      if (!result?.success || !value) throw new Error(kind === 'password' ? 'Password unavailable' : 'Username unavailable');
      await copySecret(value);
      setQuickFillStatus(`${kind === 'password' ? 'Password' : 'Username'} copied`);
      showToast(`${kind === 'password' ? 'Password' : 'Username'} copied for ${serviceName}`);
    } catch (error: any) {
      setQuickFillStatus('Copy failed');
      showToast(error.message || 'Could not copy credential');
    }
  }

  function refreshQuickFillPassword(length = quickFillPasswordLength) {
    setQuickFillPasswordLength(length);
    setQuickFillPassword(generateQuickFillPassword(length));
    setQuickFillStatus('New password generated');
  }

  function onQrCodeDetected(rawCode: string) {
    setIsScanningQr(false);
    const parsed = parseOtpAuthUri(rawCode);
    if (parsed) {
      setOtpService(parsed.service);
      setOtpAccount(parsed.account || '');
      setOtpSecret(parsed.secret);
      setOtpDigits(parsed.digits || 6);
      setOtpPeriod(parsed.period || 30);
      setOtpAlgorithm((parsed.algorithm as any) || 'SHA1');
      setShowAddOtp(true);
      setVaultCategory('2fa');
      setActiveTab('vault');
      showToast(`Scanned 2FA QR for "${parsed.service}".`);
    } else {
      const cleaned = rawCode.trim().replace(/\s+/g, '').toUpperCase();
      if (/^[A-Z2-7]{16,64}$/.test(cleaned)) {
        setOtpSecret(cleaned);
        setShowAddOtp(true);
        setVaultCategory('2fa');
        setActiveTab('vault');
        showToast('Detected Base32 TOTP secret from QR code!');
      } else {
        showToast('Scanned code is not a valid 2FA QR code or otpauth URI');
      }
    }
  }

  async function handleQrFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    showToast('Scanning image for QR code...');
    const result = await scanQrFromImageSource(file);
    if (result) {
      onQrCodeDetected(result);
    } else {
      showToast('Could not detect a QR code in this image.');
    }
  }

  async function onApplyMobileUpdate() {
    if (isUpdating) return;
    setIsUpdating(true);
    setUpdateProgress(0);
    showToast('Downloading & verifying SHA-256 update package...');
    try {
      const res = await (window as any).nexVault.applyUpdate(
        updateInfo?.downloadUrl,
        (pct: number) => setUpdateProgress(pct)
      );
      if (res && res.success) {
        showToast(res.message || 'Package installer launched. Confirm to update in-place.');
      } else if (res && res.needPermission) {
        showToast(res.message || 'Enable unknown app installation for NexVault, then tap Install again.');
      } else {
        showToast(res?.error || res?.message || 'Update failed. You can use the browser download option.');
      }
    } catch (e: any) {
      showToast('Error applying update: ' + e.message);
    } finally {
      setIsUpdating(false);
      setUpdateProgress(null);
    }
  }

  function onDownloadApkInBrowser() {
    const url = updateInfo?.downloadUrl || `https://github.com/yousseflashin/nextvault/releases/latest`;
    window.open(url, '_system');
    showToast('Opening APK download in browser...');
  }

  const log = (msg: string) => setGridLog(prev => [...prev.slice(-30), `>> ${msg}`]);

  async function checkMobileUpdates(manual = false) {
    if (manual) showToast('Checking GitHub for updates...');
    try {
      const res = await (window as any).nexVault.checkForUpdates();
      if (res && res.hasUpdate) {
        setUpdateInfo(res);
        showToast(`Update Available: v${res.latestVersion}`);
      } else if (res && res.success) {
        setUpdateInfo(null);
        if (manual) showToast(`Up to Date: v${res.currentVersion}`);
      }
    } catch (err: any) {
      if (manual) showToast('Update check failed: ' + err.message);
    }
  }

  async function loadDevices() {
    try {
      const snapshot = getMeshStatusSnapshot();
      setRelayConnected(snapshot.relayConnected);
      setMeshPeers(snapshot.peers);
      const res = await (window as any).nexVault.getTrustedDevices();
      const list = res.devices || [];
      setTrustedDevices(list.map((d: any) => typeof d === 'string' ? { deviceId: d, deviceName: 'Paired Device' } : d));
    } catch {}
  }

  async function onRevokeDevice(deviceId: string) {
    if (!confirm(`Revoke trust for device ${deviceId}?`)) return;
    try {
      const res = await (window as any).nexVault.removeTrustedDevice(deviceId);
      if (res && res.success === false) {
        const msg = res.error || 'Cannot remove the last peer and take this app out of an active mesh.';
        showToast(msg);
        log(`✕ ${msg}`);
        return;
      }
      await loadDevices();
      setSecurityDeadlineStatus(getSecurityWindowStatus());
      showToast('Device pairing revoked.');
      log(`Revoked trusted device: ${deviceId}`);
    } catch (e: any) {
      showToast('Error revoking device: ' + e.message);
    }
  }

  // Auto-lock: respects Background Mesh Daemon mode so background P2P sync stays alive
  // when exiting normally. Explicit Lock or disabling Background Daemon still locks immediately.
  useEffect(() => {
    if (!unlocked) return;
    let hiddenAt: number | null = null;
    let lastActive = Date.now();
    const touch = () => { lastActive = Date.now(); };

    // Start the Android Foreground Service immediately while the app is in foreground
    // (like Bitdefender's always-on shield) so Android 12-16 never rejects it when backgrounded.
    if (getBackgroundDaemonEnabled()) {
      (async () => {
        try {
          const st = await getMeshDaemonStatus();
          if (!st.notificationPermission) {
            await requestDaemonNotificationPermission();
          }
          const res = await syncNativeMeshDaemonNotification('', true);
          setDaemonRunning(res.running);
          setDaemonNotifPerm(res.notificationPermission);
          setDaemonBatteryOk(res.batteryOptimizationIgnored);
        } catch {}
      })();
    }

    const onVisibility = async () => {
      if (document.hidden) {
        hiddenAt = Date.now();
        // Only update notification status if already running; never call startForegroundService in background
        if (getBackgroundDaemonEnabled()) {
          syncNativeMeshDaemonNotification('', false).then(res => {
            setDaemonRunning(res.running);
          }).catch(() => {});
        }
      } else if (!getBackgroundDaemonEnabled() && hiddenAt && Date.now() - hiddenAt > 2 * 60 * 1000) {
        onLockVault();
      } else {
        hiddenAt = null;
        touch();
        // Returning from Android Settings or other apps — refresh daemon permissions & ensure service is live
        getMeshDaemonStatus().then(st => {
          setDaemonEnabled(st.enabled);
          setDaemonNotifPerm(st.notificationPermission);
          setDaemonBatteryOk(st.batteryOptimizationIgnored);
          if (st.enabled && !st.running) {
            return syncNativeMeshDaemonNotification('', true).then(res => {
              setDaemonRunning(res.running);
              setDaemonNotifPerm(res.notificationPermission);
              setDaemonBatteryOk(res.batteryOptimizationIgnored);
            });
          }
          setDaemonRunning(st.running);
        }).catch(() => {});
        // Returning from other apps — smoothly reclaim relay socket from native daemon & merge autofill/sync
        onStartGrid().catch(() => {});
        try {
          await mergeNativeAutofillCredentials();
          await refreshVault(false);
        } catch {}
      }
    };
    const idle = setInterval(() => {
      if (document.hidden && getBackgroundDaemonEnabled()) return;
      const minutes = (window as any).nexVault?.getAutoLockMinutes?.() ?? 5;
      if (minutes !== 'never' && typeof minutes === 'number') {
        if (Date.now() - lastActive > minutes * 60 * 1000) onLockVault();
      }
    }, 10000);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('touchstart', touch, { passive: true });
    window.addEventListener('keydown', touch);
    return () => {
      clearInterval(idle);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('touchstart', touch);
      window.removeEventListener('keydown', touch);
    };
  }, [unlocked]);

  // Attach native Android notification actions (Sync Now / Stop Daemon)
  useEffect(() => {
    let cleanup: (() => void) | null = null;
    const refreshDaemonStatus = () => {
      getMeshDaemonStatus().then(st => {
        setDaemonEnabled(st.enabled);
        setDaemonRunning(st.running);
        setDaemonNotifPerm(st.notificationPermission);
        setDaemonBatteryOk(st.batteryOptimizationIgnored);
      }).catch(() => {});
    };
    refreshDaemonStatus();
    window.addEventListener('focus', refreshDaemonStatus);

    attachMeshDaemonNativeListeners(
      () => {
        onSyncMeshMobile();
        syncNativeMeshDaemonNotification('● Synced from notification shade', false).catch(() => {});
      },
      () => {
        // User explicitly tapped "Stop Daemon" inside the Android notification shade
        try { localStorage.setItem('nexvault_background_daemon', 'false'); } catch {}
        setDaemonEnabled(false);
        setDaemonRunning(false);
        showToast('Mesh sync daemon stopped');
      },
      () => {
        // App returned to foreground: smoothly reclaim WebView relay socket & drain queued syncs
        if ((window as any).nexVault?.loadVault?.()) {
          onStartGrid();
        }
      }
    ).then(fn => { cleanup = fn; }).catch(() => {});

    return () => {
      window.removeEventListener('focus', refreshDaemonStatus);
      if (cleanup) cleanup();
    };
  }, []);

  async function onToggleBackgroundDaemon(nextEnabled: boolean) {
    const res = await setBackgroundDaemonEnabled(nextEnabled);
    setDaemonEnabled(res.enabled);
    setDaemonRunning(res.running);
    setDaemonNotifPerm(res.notificationPermission);
    setDaemonBatteryOk(res.batteryOptimizationIgnored);
    if (res.enabled) {
      if (res.error) {
        showToast(`Daemon permission needed: ${res.error}`);
      } else if (!res.notificationPermission) {
        showToast('Daemon ON · Tap "Allow Notifications" below to show status card');
      } else if (res.running) {
        showToast('Always-On Mesh Sync active · Status card live in notification panel');
      } else {
        showToast('Background Mesh Daemon enabled');
      }
      log('Background Mesh Daemon enabled.');
    } else {
      showToast('Background Mesh Daemon disabled');
      log('Background Mesh Daemon stopped.');
    }
  }

  async function onGrantDaemonNotifPermission() {
    const granted = await requestDaemonNotificationPermission();
    setDaemonNotifPerm(granted);
    if (granted) {
      const res = await syncNativeMeshDaemonNotification('', true);
      setDaemonRunning(res.running);
      setDaemonBatteryOk(res.batteryOptimizationIgnored);
      showToast('Notifications allowed · Mesh Sync card is now live!');
    } else {
      showToast('Opening Android Notification Settings for NextVault...');
      await openDaemonNotificationSettings();
    }
  }

  async function onGrantDaemonBatteryExemption() {
    const alreadyIgnored = await requestDaemonBatteryExemption();
    if (alreadyIgnored) {
      setDaemonBatteryOk(true);
      showToast('Unrestricted background battery already enabled');
    } else {
      showToast('Select "Allow" so Android keeps Mesh Sync running in background');
    }
  }

  // TOTP countdown timer
  useEffect(() => {
    const timer = setInterval(() => {
      const sec = 30 - (Math.floor(Date.now() / 1000) % 30);
      setCountdown(sec);
      if (sec === 30 && unlocked) {
        refreshOTPs(false);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [unlocked]);

  useEffect(() => {
    if (!unlocked) return;
    const updateSecurity = () => {
      const s = getSecurityWindowStatus();
      setSecurityDeadlineStatus(s);
      if (s.isExpired) {
        onLockVault();
      }
    };
    updateSecurity();
    const interval = setInterval(updateSecurity, 10000);
    return () => clearInterval(interval);
  }, [unlocked]);

  function onChangeAutoLock(val: string) {
    const parsed = val === 'never' ? 'never' : (Number(val) || 5);
    (window as any).nexVault?.setAutoLockMinutes?.(parsed);
    setAutoLockMinutesState(parsed);
    showToast(`Auto-lock timeout set to: ${val === 'never' ? 'Disabled' : `${val} Minutes`}`);
  }

  function formatRemainingCountdown(diffSeconds?: number) {
    const diff = diffSeconds ?? (24 * 3600);
    const hours = Math.floor(diff / 3600);
    const mins = Math.floor((diff % 3600) / 60);
    const secs = diff % 60;
    const days = Math.floor(hours / 24);
    if (days > 1) {
      return `${days} days, ${hours % 24}h remaining`;
    }
    return `${hours}h ${mins}m ${secs}s remaining`;
  }

  function onRequestSecurityExtension(forceLocal = false) {
    if (forceLocal) {
      const res = extendOfflineSecurityWindow(selectedExtension);
      if (res.success) {
        setSecurityDeadlineStatus(getSecurityWindowStatus());
        setPendingExtensionRequest(null);
        try { localStorage.removeItem('nexvault_pending_extension_request'); } catch {}
        showToast(`Standalone grace extension applied (${res.duration})`);
      } else {
        showToast(res.error || 'Standalone extension is disabled while enrolled in a mesh.');
      }
      return;
    }

    const res = requestPeerSecurityExtension(selectedExtension);
    if (res.success) {
      setPendingExtensionRequest({
        requestId: res.requestId,
        duration: res.duration,
        expiresAt: res.expiresAt,
        peersCount: res.peersCount
      });
      if (res.peersCount > 0) {
        showToast(`Request broadcasted to ${res.peersCount} mesh device(s)`);
      } else {
        showToast(`Request sent across mesh. Standalone grace is also available.`);
      }
    }
  }

  function onApprovePeerExtension() {
    if (!incomingExtensionRequest) return;
    const res = respondToPeerSecurityExtension(
      incomingExtensionRequest.from,
      incomingExtensionRequest.requestId,
      incomingExtensionRequest.duration,
      true
    );
    if (res.success) {
      showToast(`Approved ${incomingExtensionRequest.duration} extension for "${incomingExtensionRequest.deviceName}"`);
      setIncomingExtensionRequest(null);
    } else {
      showToast(res.error || 'Failed to approve extension');
    }
  }

  function onRejectPeerExtension() {
    if (!incomingExtensionRequest) return;
    respondToPeerSecurityExtension(
      incomingExtensionRequest.from,
      incomingExtensionRequest.requestId,
      incomingExtensionRequest.duration,
      false,
      'Declined by mobile user'
    );
    showToast('Declined extension request');
    setIncomingExtensionRequest(null);
  }

  function onGrantPeerExtension(targetPeerId: string, duration: string = '1week') {
    const res: any = grantPeerSecurityExtension(targetPeerId, duration);
    if (res.success) {
      setLastMeshEvent({ id: Date.now(), type: 'grant', peerId: targetPeerId });
      showToast(`Safe period extension (${duration}) sent to peer`);
      log(`Safe period extension (${duration}) sent to peer ${targetPeerId}`);
    } else {
      setLastMeshEvent({ id: Date.now(), type: 'rejected', peerId: targetPeerId, reason: res.error });
      showToast(`✕ ${res.error || 'Peer unreachable'}`);
      log(`✕ Extension grant rejected for ${targetPeerId}: ${res.error || 'Peer unreachable'}`);
      loadDevices();
    }
  }

  function onRequestPeerToExtend(targetPeerId: string, duration: string = '1week') {
    const res: any = requestPeerToExtend(targetPeerId, duration);
    if (res.success) {
      showToast('Extension prompt sent to peer');
      log(`Extension prompt sent to peer ${targetPeerId}`);
    } else {
      setLastMeshEvent({ id: Date.now(), type: 'rejected', peerId: targetPeerId, reason: res.error });
      showToast(`✕ ${res.error || 'Peer unreachable'}`);
      log(`✕ Extension prompt rejected for ${targetPeerId}: ${res.error || 'Peer unreachable'}`);
      loadDevices();
    }
  }

  async function onPingSingleMobilePeer(peerId: string) {
    const res: MeshPingResult = await pingMobilePeer(peerId);
    if (res.reachable) {
      setLastMeshEvent({ id: Date.now(), type: 'ping-ok', peerId, latencyMs: res.latencyMs });
      showToast(`✓ Pong from "${res.deviceName || peerId}" (${res.latencyMs}ms)`);
      log(`Ping OK: ${res.deviceName || peerId} (${res.latencyMs}ms)`);
    } else {
      setLastMeshEvent({ id: Date.now(), type: 'rejected', peerId, reason: res.reason });
      showToast(`✕ Unreachable: ${res.reason || 'Peer offline'}`);
      log(`✕ Ping REJECTED for ${peerId}: ${res.reason || 'Offline'}`);
    }
    loadDevices();
  }

  async function onPingAllMobilePeers() {
    const { results } = await pingAllMobilePeers();
    let ok = 0;
    let fail = 0;
    for (const r of results) {
      if (r.reachable) {
        ok++;
        setLastMeshEvent({ id: Date.now() + Math.random(), type: 'ping-ok', peerId: r.peerId, latencyMs: r.latencyMs });
        log(`Ping OK: ${r.deviceName || r.peerId} (${r.latencyMs}ms)`);
      } else {
        fail++;
        setLastMeshEvent({ id: Date.now() + Math.random(), type: 'rejected', peerId: r.peerId, reason: r.reason });
        log(`✕ Ping REJECTED: ${r.peerId} — ${r.reason || 'Offline'}`);
      }
    }
    if (ok > 0 && fail === 0) {
      showToast(`✓ ${ok} peer(s) reachable`);
    } else if (ok > 0 && fail > 0) {
      showToast(`${ok} online · ${fail} unreachable`);
    } else if (fail > 0) {
      showToast(`✕ All ${fail} peer(s) unreachable / offline`);
    }
    loadDevices();
  }

  async function onSyncMeshMobile() {
    const res = await (window as any).nexVault.syncWithPeers();
    const synced: string[] = res?.syncedPeers || [];
    const unreachable: string[] = res?.unreachablePeers || [];
    for (const pid of synced) {
      setLastMeshEvent({ id: Date.now() + Math.random(), type: 'sync', peerId: pid });
    }
    for (const pid of unreachable) {
      setLastMeshEvent({
        id: Date.now() + Math.random(),
        type: 'rejected',
        peerId: pid,
        reason: res?.relayConnected ? 'Peer offline / removed' : 'Relay disconnected'
      });
    }
    if (synced.length > 0) {
      showToast(`Synced vault with ${synced.length} online peer(s)`);
      log(`Synchronized vault with ${synced.length} online peer(s).`);
    } else {
      showToast('✕ Sync failed: no paired peers are online');
      log('✕ Sync skipped: no paired peers are online.');
    }
    await refreshVault(false);
    await refreshOTPs(false);
    await loadDevices();
  }

  function onCheckInNow() {
    const res = manualMobileCheckIn();
    setSecurityDeadlineStatus(getSecurityWindowStatus());
    if (!res.success) {
      showToast(res.error || 'Mesh-enrolled device: reach a paired peer or request peer approval.');
      return;
    }
    showToast(res.timerPaused
      ? 'Mesh peers are reachable — isolation timer is paused automatically.'
      : 'Single-device check-in confirmed: window reset');
  }

  async function onEmergencyNuke() {
    const first = confirm('Emergency Reset: This will permanently wipe all local encryption keys, saved passwords, and 2FA accounts from this mobile node. Proceed?');
    if (!first) return;
    const second = confirm('Final Confirmation: Are you certain? This action cannot be undone.');
    if (!second) return;
    try {
      emergencyNukeVault();
      setUnlocked(false);
      setPassword('');
      setUsername('');
      setTokenJson('');
      setVaultItems([]);
      setOtpItems([]);
      setStatus('Vault destroyed');
      showToast('Vault wiped. All local data permanently shredded.');
      alert('NexVault mobile node has been permanently wiped and destroyed.');
    } catch (e: any) {
      showToast('Nuke error: ' + e.message);
    }
  }

  useEffect(() => {
    async function checkExistingProfile() {
      try {
        const prof = await (window as any).nexVault.getVaultProfile();
        if (prof && prof.hasUser && prof.bootstrapToken) {
          setTokenJson(JSON.stringify(prof.bootstrapToken, null, 2));
          setAuthMode('existing');

          const sessionActive = Boolean((window as any).nexVault.isUnlocked?.());
          if (sessionActive) {
            setUnlocked(true);
            await mergeNativeAutofillCredentials();
            syncAutofillCredentials();
            refreshVault(false);
            refreshOTPs(false);
            loadDevices();
            setTimeout(() => onStartGrid(), 300);
            showToast(`Session restored for ${prof.username || 'user'}.`);
          } else {
            setStatus(`Vault profile found. Enter master password to unlock.`);
          }
        }
      } catch {}
    }

    checkExistingProfile();
    checkMobileUpdates(false);

    if ((window as any).nexVault?.onVaultUpdated) {
      (window as any).nexVault.onVaultUpdated(() => {
        refreshVault(false);
        refreshOTPs(false);
      });
    }
  }, []);

  async function onNewUser() {
    if (!username || !password) return setStatus('Enter username and password');
    setStatus('Generating keys...');
    try {
      const r = await (window as any).nexVault.initializeNewUser(username, password);
      if (!r.success) throw new Error(r.error);
      setStatus('Created identity: ' + r.tokenId);
      setTokenJson(JSON.stringify(r.bootstrapToken, null, 2));
      setUnlocked(true);
      syncAutofillCredentials();
      showToast('Vault created successfully.');
    } catch (e: any) { setStatus('Error: ' + e.message); }
  }

  async function onExistingUser() {
    if (!password) return setStatus('Enter master password');
    setStatus('Validating...');
    try {
      let t: any = null;
      if (tokenJson && tokenJson.trim()) {
        t = JSON.parse(tokenJson);
      } else {
        const prof = await (window as any).nexVault.getVaultProfile();
        if (prof && prof.bootstrapToken) t = prof.bootstrapToken;
      }
      if (!t) throw new Error('Bootstrap token is missing. Paste JSON first.');

      const r = await (window as any).nexVault.initializeExistingUser(t.tokenId, t.publicKey, t.signature, password, t.expiresAt);
      if (!r.success) throw new Error(r.error);
      setUnlocked(true);
      await mergeNativeAutofillCredentials();
      syncAutofillCredentials();
      setStatus('Unlocked: ' + r.tokenId);
      refreshVault(false);
      refreshOTPs(false);
      loadDevices();
      setTimeout(() => onStartGrid(), 400);
    } catch (e: any) { setStatus('Error: ' + e.message); }
  }

  function onLockVault() {
    (window as any).nexVault.lock?.();
    setUnlocked(false);
    setPassword('');
    setStatus('Vault locked.');
    showToast('Vault locked.');
  }

  // NexGrid Handlers
  async function onStartGrid() {
    log('Connecting NexGrid...');
    setGridStatus('connecting');
    try {
      if (relayUrl) {
        try { localStorage.setItem('nexvault_relay_url', relayUrl); } catch {}
      }
      const r = await (window as any).nexVault.startNexGrid({ relayUrl }, {
        onLog: (msg: string) => log(msg),
        onStatusChange: (s: any) => {
          setGridStatus(s);
          setRelayConnected(s === 'connected' || s === 'paired');
        },
        onPeersUpdated: (snapshot: any) => {
          setRelayConnected(Boolean(snapshot?.relayConnected));
          setMeshPeers(Array.isArray(snapshot?.peers) ? snapshot.peers : []);
        },
        onPeerDiscovered: () => {
          loadDevices();
        },
        onPeerLeft: (leftId: string) => {
          setLastMeshEvent({ id: Date.now(), type: 'offline', peerId: leftId });
          showToast('Peer went offline');
          loadDevices();
        },
        onPeerUnreachable: (info: any) => {
          setLastMeshEvent({ id: Date.now(), type: 'rejected', peerId: info.peerId, reason: info.reason });
          loadDevices();
        },
        onIncomingPairRequest: (req: any) => {
          log(`🔔 Incoming pairing request from ${req.deviceName || req.from}`);
          setIncomingRequest({ from: req.from, deviceName: req.deviceName || 'Mesh Peer' });
        },
        onPairApproved: (peer: any) => {
          log(`✅ Device paired & verified: "${peer.deviceName}" (${peer.deviceId})`);
          setGridStatus('paired');
          loadDevices();
          refreshVault(false);
          refreshOTPs(false);
          showToast(`Device paired: ${peer.deviceName || peer.deviceId}`);
        },
        onVaultSynced: () => {
          refreshVault(false);
          refreshOTPs(false);
          showToast('Vault updated from mesh sync');
        },
        onIncomingExtensionRequest: (req: any) => {
          setIncomingExtensionRequest(req);
          log(`🔔 Incoming security window extension request from "${req.deviceName}" (${req.duration})`);
          showToast(`🔔 Extension request from ${req.deviceName} (${req.duration})`);
        },
        onExtensionApproved: (data: any) => {
          setPendingExtensionRequest(null);
          try { localStorage.removeItem('nexvault_pending_extension_request'); } catch {}
          setSecurityDeadlineStatus(getSecurityWindowStatus());
          showToast(`🎉 Extension approved by ${data.approverName || 'peer'}!`);
          log(`🎉 Extension approved by ${data.approverName || 'peer'}!`);
        },
        onExtensionRejected: (data: any) => {
          setPendingExtensionRequest(null);
          try { localStorage.removeItem('nexvault_pending_extension_request'); } catch {}
          showToast(`❌ Extension request declined: ${data.reason || 'Declined'}`);
          log(`❌ Extension request declined: ${data.reason || 'Declined'}`);
        },
        onExtensionGrantReceived: (grant: any) => {
          setIncomingExtensionGrant(grant);
          setSecurityDeadlineStatus(getSecurityWindowStatus());
          showToast(`⚡ Safe period extended by "${grant.granterDeviceName}" until ${new Date(grant.newDeadline).toLocaleDateString()}!`);
          log(`⚡ Safe period extended by "${grant.granterDeviceName}" until ${grant.newDeadline}!`);
        },
        onExtensionGrantAcknowledged: (ack: any) => {
          if (ack?.from) {
            setLastMeshEvent({ id: Date.now(), type: 'ack', peerId: ack.from });
          }
          showToast(`✓ Peer confirmed extension applied!`);
          log(`✓ Peer confirmed extension applied!`);
        },
        onExtensionPromptReceived: (prompt: any) => {
          setIncomingExtensionPrompt(prompt);
          showToast(`🔔 Peer "${prompt.fromDeviceName}" requested to extend safe period`);
          log(`🔔 Peer "${prompt.fromDeviceName}" requested safe period extension`);
        }
      });
      if (r.success) {
        setGridStatus(prev => (prev === 'paired' ? 'paired' : 'connected'));
        setRelayConnected(true);
        log('NexGrid connected to relay.');
        loadDevices();
        if (getBackgroundDaemonEnabled()) {
          syncNativeMeshDaemonNotification('', true).then(st => {
            setDaemonRunning(st.running);
            setDaemonNotifPerm(st.notificationPermission);
            setDaemonBatteryOk(st.batteryOptimizationIgnored);
          }).catch(() => {});
        }
      } else {
        setGridStatus('disconnected');
        setRelayConnected(false);
        log('Connection notice: ' + r.error);
        loadDevices();
      }
    } catch (e: any) {
      setGridStatus('disconnected');
      log('Error: ' + e.message);
    }
  }

  async function onStopGrid() {
    try {
      await (window as any).nexVault.stopNexGrid();
      setGridStatus('disconnected');
      log('NexGrid stopped.');
    } catch (e: any) { log('Error: ' + e.message); }
  }

  async function onPairWithCode() {
    if (!pairingCode || pairingCode.trim().length < 6) return showToast('Enter valid 6-digit code');
    log(`Pairing with code ${pairingCode}...`);
    try {
      const r = await (window as any).nexVault.pairWithCode(pairingCode.trim());
      if (r.success) {
        log('Pairing successful! Devices synced.');
        showToast('Successfully paired!');
        setPairingCode('');
        setGridStatus('paired');
        await loadDevices();
        await refreshVault(false);
        await refreshOTPs(false);
      } else {
        log('Pairing notice: ' + (r.error || 'Failed to pair with code'));
        showToast(r.error || 'Pairing failed. Check code.');
      }
    } catch (e: any) {
      log('Error pairing: ' + e.message);
      showToast('Pair error: ' + e.message);
    }
  }

  async function onGenerateMobilePairCode() {
    try {
      const res = await (window as any).nexVault.requestPairingCode();
      if (res && res.success) {
        setGeneratedPairCode(res.code);
        showToast(`Pairing code generated: ${res.code}`);
        log(`Generated pairing code ${res.code} (valid for 5 mins)`);
      } else {
        showToast(res?.error || 'Failed to generate code');
      }
    } catch (err: any) {
      showToast('Error: ' + err.message);
    }
  }

  async function onApproveIncoming() {
    if (!incomingRequest) return;
    try {
      await (window as any).nexVault.approvePairRequest(incomingRequest.from);
      log(`Approved pairing with ${incomingRequest.from}`);
      showToast('Pairing approved!');
      setIncomingRequest(null);
      await loadDevices();
      await refreshVault(false);
    } catch (e: any) {
      showToast('Error approving: ' + e.message);
    }
  }

  async function onRejectIncoming() {
    if (!incomingRequest) return;
    try {
      await (window as any).nexVault.rejectPairRequest(incomingRequest.from);
      log(`Rejected pairing from ${incomingRequest.from}`);
      setIncomingRequest(null);
    } catch (e: any) {
      showToast('Error rejecting: ' + e.message);
    }
  }

  // Passwords Handlers
  async function onSavePassword() {
    if (!service || !credential) return setStatus('Enter service and password');
    try {
      const r = await (window as any).nexVault.addPassword(service, credential, vaultUsername);
      if (r.success) {
        if (editingVaultService && (editingVaultService !== service || (editingVaultUsername && editingVaultUsername !== vaultUsername))) {
          await (window as any).nexVault.deletePassword(editingVaultService, editingVaultUsername || '');
        }
        setService('');
        setVaultUsername('');
        setCredential('');
        setEditingVaultService(null);
        setEditingVaultUsername(null);
        setShowAddVault(false);
        refreshVault(false);
        showToast(editingVaultService ? 'Credential updated.' : 'Password saved.');
      } else throw new Error(r.error);
    } catch (e: any) { setStatus('Error: ' + e.message); }
  }

  async function refreshVault(interactive = true) {
    if (interactive) setIsSyncing(true);
    try {
      // 1. Merge any credentials saved by native Android autofill while app was in background
      await mergeNativeAutofillCredentials();
      // 2. Request peer synchronization over P2P mesh
      await (window as any).nexVault.syncWithPeers();
      // 3. Fetch up-to-date password list
      const r = await (window as any).nexVault.listPasswords();
      setVaultItems(r.entries || []);
      if (interactive) showToast(`Refreshed ${r.entries?.length || 0} credentials`);
    } catch (err: any) {
      if (interactive) showToast('Sync error: ' + err.message);
    } finally {
      if (interactive) setIsSyncing(false);
    }
  }

  async function copyPassword(serviceName: string, username = '') {
    try {
      const res = await (window as any).nexVault.getPassword(serviceName, username);
      if (res && res.success && res.password) {
        await copySecret(res.password);
        markCopied(`pass-${serviceName}-${username}`);
        showToast(`Copied password for ${serviceName}${username ? ` (${username})` : ''}`);
      } else {
        showToast('Failed to retrieve password');
      }
    } catch (err: any) {
      showToast('Copy error: ' + err.message);
    }
  }

  async function copyUsername(user: string) {
    try {
      await copySecret(user);
      markCopied(`user-${user}`);
      showToast(`Copied username: ${user}`);
    } catch {
      showToast('Copy error');
    }
  }

  async function deletePassword(serviceName: string, username = '') {
    const desc = username ? `${serviceName} (${username})` : serviceName;
    if (!confirm(`Delete credential for ${desc}?`)) return;
    try {
      await (window as any).nexVault.deletePassword(serviceName, username);
      const r = await (window as any).nexVault.listPasswords();
      setVaultItems(r.entries || []);
      showToast(`Deleted ${desc}`);
    } catch (err: any) {
      showToast('Error: ' + err.message);
    }
  }

  async function editPassword(serviceName: string, username = '') {
    try {
      const result = await (window as any).nexVault.getPassword(serviceName, username);
      if (!result?.success) throw new Error(result?.error || 'Credential not found');
      setEditingVaultService(serviceName);
      setEditingVaultUsername(result.username || username || '');
      setService(serviceName);
      setVaultUsername(result.username || username || '');
      setCredential(result.password || '');
      setShowAddVault(true);
      setActiveTab('vault');
    } catch (err: any) {
      showToast('Edit error: ' + err.message);
    }
  }

  // OTP Handlers
  async function onSaveOTP() {
    const s = otpService.trim();
    const sec = otpSecret.trim().toUpperCase().replace(/\s/g, '');
    const acc = otpAccount.trim();
    if (!s || !sec) return setStatus('Enter account name and secret key');
    try {
      const r = await (window as any).nexVault.addOTP(s, sec, acc, otpDigits, otpPeriod, otpAlgorithm);
      if (r.success) {
        if (editingOtpService && editingOtpService !== s) {
          await (window as any).nexVault.deleteOTP(editingOtpService);
        }
        setOtpService('');
        setOtpAccount('');
        setOtpSecret('');
        setOtpDigits(6);
        setOtpPeriod(30);
        setOtpAlgorithm('SHA1');
        setEditingOtpService(null);
        setShowAddOtp(false);
        refreshOTPs(false);
        showToast(editingOtpService ? 'Authenticator updated.' : 'TOTP authenticator added.');
      } else throw new Error(r.error);
    } catch (e: any) { setStatus('Error: ' + e.message); }
  }

  async function refreshOTPs(interactive = true) {
    if (interactive) setIsSyncing(true);
    try {
      await (window as any).nexVault.syncWithPeers();
      const r = await (window as any).nexVault.listOTPs();
      setOtpItems(r.entries || []);
      if (interactive) showToast(`Refreshed ${r.entries?.length || 0} TOTP codes`);
    } catch (err: any) {
      if (interactive) showToast('Refresh error: ' + err.message);
    } finally {
      if (interactive) setIsSyncing(false);
    }
  }

  async function copyOTP(code?: string, serviceName?: string) {
    if (!code) return;
    try {
      await copySecret(code);
      if (serviceName) markCopied(`otp-${serviceName}`);
      showToast(`Copied TOTP code: ${code}`);
    } catch {
      showToast('Copy error');
    }
  }

  async function deleteOTP(serviceName: string) {
    if (!confirm(`Delete TOTP for ${serviceName}?`)) return;
    try {
      await (window as any).nexVault.deleteOTP(serviceName);
      const r = await (window as any).nexVault.listOTPs();
      setOtpItems(r.entries || []);
      showToast(`Deleted ${serviceName}`);
    } catch (err: any) {
      showToast('Error: ' + err.message);
    }
  }

  async function editOTP(serviceName: string) {
    try {
      const entry = await (window as any).nexVault.getOTPDetails(serviceName);
      if (!entry?.success) throw new Error(entry?.error || 'Authenticator not found');
      setEditingOtpService(serviceName);
      setOtpService(serviceName);
      setOtpAccount(entry.account || '');
      setOtpSecret(entry.secret || '');
      setOtpDigits(entry.digits || 6);
      setOtpPeriod(entry.period || 30);
      setOtpAlgorithm(entry.algorithm || 'SHA1');
      setShowAddOtp(true);
      setVaultCategory('2fa');
      setActiveTab('vault');
    } catch (err: any) {
      showToast('Edit error: ' + err.message);
    }
  }

  async function onDeleteAllVault() {
    if (!window.confirm('Are you sure you want to delete ALL passwords? This will delete them across all connected devices in the mesh.')) return;
    try {
      const r = await (window as any).nexVault.deleteAllPasswords();
      if (r && r.success) {
        showToast(`Deleted ${r.count || 0} passwords`);
        refreshVault(false);
      } else {
        throw new Error(r?.error || 'Failed to delete');
      }
    } catch (err: any) {
      showToast('Error: ' + err.message);
    }
  }

  async function onDeleteAllOTPs() {
    if (!window.confirm('Are you sure you want to delete ALL 2FA authenticators? This will delete them across all connected devices in the mesh.')) return;
    try {
      const r = await (window as any).nexVault.deleteAllOTPs();
      if (r && r.success) {
        showToast(`Deleted ${r.count || 0} authenticators`);
        refreshOTPs(false);
      } else {
        throw new Error(r?.error || 'Failed to delete');
      }
    } catch (err: any) {
      showToast('Error: ' + err.message);
    }
  }

  async function onDeleteAllEverything() {
    if (!window.confirm('Are you sure you want to delete ALL passwords and 2FA authenticators? This will permanently wipe all credentials from this vault and all mesh devices.')) return;
    try {
      const r = await (window as any).nexVault.deleteAllVault();
      if (r && r.success) {
        showToast(`Wiped all ${r.totalCount || 0} vault items`);
        refreshVault(false);
        refreshOTPs(false);
      } else {
        throw new Error(r?.error || 'Failed to delete');
      }
    } catch (err: any) {
      showToast('Error: ' + err.message);
    }
  }

  function copyBootstrapToken() {
    if (!tokenJson) return;
    navigator.clipboard.writeText(tokenJson);
    showToast('Token copied to clipboard');
  }

  const filteredVaultItems = useMemo(() => {
    let source: { service: string; username?: string; account?: string; createdAt: string; isOtp?: boolean; secret?: string; code?: string; otpCode?: string }[] = [];

    if (vaultCategory === '2fa') {
      source = otpItems.map(o => ({
        service: o.service,
        account: o.account || '',
        username: o.account || '2FA Authenticator',
        createdAt: (o as any).createdAt || '',
        isOtp: true,
        code: o.code
      }));
    } else if (vaultCategory === 'logins') {
      source = vaultItems.map(v => ({ ...v, isOtp: false }));
    } else {
      // 'all': logins first (annotated with matching OTP code if any), plus standalone OTPs
      const loginServices = new Set(vaultItems.map(v => v.service.toLowerCase().trim()));
      source = [
        ...vaultItems.map(v => {
          const matchingOtp = otpItems.find(o => o.service.toLowerCase().trim() === v.service.toLowerCase().trim());
          return {
            ...v,
            isOtp: false,
            otpCode: matchingOtp?.code
          };
        }),
        ...otpItems
          .filter(o => !loginServices.has(o.service.toLowerCase().trim()))
          .map(o => ({
            service: o.service,
            account: o.account || '',
            username: o.account || '2FA Authenticator',
            createdAt: (o as any).createdAt || '',
            isOtp: true,
            code: o.code
          }))
      ];
    }

    let items = source.filter(v => {
      if (vaultSearch) {
        const q = vaultSearch.toLowerCase();
        const match = v.service.toLowerCase().includes(q) || (v.username && v.username.toLowerCase().includes(q));
        if (!match) return false;
      }
      if (vaultFilter === 'has-user' && !v.username) return false;
      if (vaultFilter === 'no-user' && v.username) return false;
      return true;
    });

    items = [...items].sort((a, b) => {
      if (vaultSort === 'name-asc') return a.service.localeCompare(b.service);
      if (vaultSort === 'name-desc') return b.service.localeCompare(a.service);
      if (vaultSort === 'user-asc') return (a.username || '').localeCompare(b.username || '');
      if (vaultSort === 'date-asc') return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
      return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
    });

    return items;
  }, [vaultItems, otpItems, vaultCategory, vaultSearch, vaultFilter, vaultSort]);

  const groupedVaultItems = useMemo(() => {
    if (vaultGroup === 'none') return null;
    const map = new Map<string, { label: string; siteDomain: string; items: typeof filteredVaultItems }>();
    for (const v of filteredVaultItems) {
      let key = '';
      let label = '';
      let siteDomain = '';
      if (vaultGroup === 'site') {
        const norm = (v.service || '').toLowerCase().replace(/^(https?:\/\/)?(www\.)?/, '').replace(/\/.*$/, '').trim();
        key = norm || 'unknown';
        siteDomain = norm || v.service;
        label = v.service || 'Unknown Site';
      } else if (vaultGroup === 'account') {
        key = (v.username || '').toLowerCase().trim() || '__empty__';
        label = v.username ? `👤 ${v.username}` : '(No Username)';
      } else if (vaultGroup === 'letter') {
        const first = (v.service || '').charAt(0).toUpperCase();
        key = /^[A-Z]$/.test(first) ? first : '#';
        label = key === '#' ? '# (Other)' : `Letter ${key}`;
      }
      if (!map.has(key)) {
        map.set(key, { label, siteDomain, items: [] });
      }
      map.get(key)!.items.push(v);
    }
    const sortedKeys = Array.from(map.keys()).sort((a, b) => {
      if (a === '__empty__') return 1;
      if (b === '__empty__') return -1;
      return a.localeCompare(b);
    });
    return sortedKeys.map(k => ({ key: k, label: map.get(k)!.label, siteDomain: map.get(k)!.siteDomain, items: map.get(k)!.items }));
  }, [filteredVaultItems, vaultGroup]);

  function renderVaultCard(v: { service: string; username?: string; createdAt: string; isOtp?: boolean; code?: string; otpCode?: string }) {
    const hasOtp = Boolean(v.isOtp || v.otpCode);
    const currentOtpCode = v.isOtp ? v.code : v.otpCode;
    const cleanOtp = (currentOtpCode || '').replace(/\s+/g, '');
    const formattedOtp = cleanOtp.length === 6 ? `${cleanOtp.slice(0, 3)} ${cleanOtp.slice(3)}` : (cleanOtp || '------');
    const isPassCopied = copiedKey === `pass-${v.service}-${v.username || ''}`;
    const isUserCopied = copiedKey === `user-${v.username || ''}`;
    const isOtpCopied = copiedKey === `otp-${v.service}`;
    const cardKey = `${v.service}-${v.username || ''}-${v.isOtp ? 'otp' : 'pwd'}`;

    return (
      <div className="nv-vault-item" key={cardKey}>
        <div className="nv-vault-header-row">
          <div className="nv-vault-left">
            <div
              className="nv-avatar-monogram"
              style={v.isOtp ? { background: 'linear-gradient(135deg, rgba(14, 165, 233, 0.25), rgba(16, 185, 129, 0.25))', borderColor: 'rgba(14, 165, 233, 0.35)' } : {}}
            >
              {(v.service.charAt(0) || 'V').toUpperCase()}
            </div>
            <div className="nv-vault-info">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                <span className="nv-vault-service">{v.service}</span>
                {v.isOtp ? (
                  <span className="nv-badge" style={{ fontSize: '0.62rem', background: 'rgba(14, 165, 233, 0.15)', color: 'var(--nv-accent)', borderColor: 'rgba(14, 165, 233, 0.3)' }}>2FA</span>
                ) : v.otpCode ? (
                  <span className="nv-badge success" style={{ fontSize: '0.62rem' }}>Login + 2FA</span>
                ) : null}
              </div>
              {v.isOtp && v.account && (
                <span className="nv-vault-meta">
                  <span>👤</span>
                  <span>{v.account}</span>
                </span>
              )}
              {v.username && !v.isOtp && (
                <span
                  className="nv-vault-meta"
                  onClick={() => copyUsername(v.username!)}
                  style={{ cursor: 'pointer' }}
                  title="Click to copy username"
                >
                  <span style={{ fontWeight: 600, color: '#fff' }}>👤 {v.username}</span>
                  {isUserCopied && <span style={{ color: 'var(--nv-primary)', fontWeight: 600, marginLeft: '0.3rem' }}>✓ Copied</span>}
                </span>
              )}
            </div>
          </div>
          <div className="nv-vault-actions">
            <button
              className="nv-btn nv-btn-ghost nv-btn-sm"
              style={{ fontSize: '0.72rem', padding: '0.2rem 0.45rem' }}
              onClick={() => v.isOtp ? editOTP(v.service) : editPassword(v.service, v.username || '')}
              title="Edit"
            >
              Edit
            </button>
            <button
              className="nv-btn nv-btn-ghost nv-btn-sm"
              style={{ color: 'var(--nv-danger)', fontSize: '0.72rem', padding: '0.2rem 0.45rem' }}
              onClick={() => v.isOtp ? deleteOTP(v.service) : deletePassword(v.service, v.username || '')}
              title="Delete"
            >
              Delete
            </button>
          </div>
        </div>

        {/* 2FA TOTP Bar if present */}
        {hasOtp && (
          <div
            className="nv-vault-totp-box"
            onClick={() => copyOTP(cleanOtp, v.service)}
            style={{ cursor: 'pointer' }}
            title="Click to copy 2FA TOTP code"
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
              <CircularCountdown seconds={countdown} size={24} />
              <span className="nv-totp-code">{formattedOtp}</span>
            </div>
            <button
              className="nv-btn nv-btn-ghost nv-btn-sm"
              style={isOtpCopied ? { background: 'rgba(16, 185, 129, 0.25)', borderColor: 'var(--nv-primary)', color: 'var(--nv-primary)' } : {}}
              onClick={(e) => { e.stopPropagation(); copyOTP(cleanOtp, v.service); }}
            >
              {isOtpCopied ? '✓ Copied' : 'Copy 2FA'}
            </button>
          </div>
        )}

        {/* Actions / Details Row */}
        <div className="nv-vault-details-row">
          <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
            {!v.isOtp && (
              <button
                className="nv-btn nv-btn-sm"
                style={isPassCopied ? { background: 'rgba(16, 185, 129, 0.25)', borderColor: 'var(--nv-primary)', color: 'var(--nv-primary)' } : {}}
                onClick={() => copyPassword(v.service, v.username || '')}
                title="Copy password"
              >
                {isPassCopied ? 'Copied' : 'Copy Password'}
              </button>
            )}
            {v.username && !v.isOtp && (
              <button
                className="nv-btn nv-btn-ghost nv-btn-sm"
                style={isUserCopied ? { background: 'rgba(16, 185, 129, 0.25)', borderColor: 'var(--nv-primary)', color: 'var(--nv-primary)' } : {}}
                onClick={() => copyUsername(v.username!)}
                title="Copy username"
              >
                {isUserCopied ? 'Copied' : 'Copy User'}
              </button>
            )}
          </div>
          <span style={{ fontSize: '0.68rem', color: 'var(--nv-muted)', marginLeft: 'auto' }}>
            {v.createdAt ? new Date(v.createdAt).toLocaleDateString() : ''}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="nv-app">
      <div className="nv-app-layer">
        
        {/* Header */}
        <header className="nv-app-header">
          <div className="nv-app-brand">
            <div className="nv-app-brand-icon-box">
              <img
                src={nexVaultIcon}
                alt="NextVault"
                className="nv-app-brand-img"
                onError={(e) => {
                  (e.currentTarget as HTMLElement).style.display = 'none';
                  const fallback = e.currentTarget.parentElement?.querySelector('.nv-brand-fallback');
                  if (fallback) (fallback as HTMLElement).style.display = 'inline-flex';
                }}
              />
              <span className="nv-brand-fallback" style={{ display: 'none' }}>
                <Shield size={18} />
              </span>
            </div>
            <div className="nv-app-brand-text">
              <span className="nv-app-title">Next<span>Vault</span></span>
              <span className="nv-version-pill">v{CURRENT_VERSION}</span>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
            <button
              className="bd-theme-toggle"
              type="button"
              onClick={toggleTheme}
              title="Switch Bitdefender Dark / Light Theme"
              style={{ padding: '0.26rem 0.5rem', fontSize: '0.72rem' }}
            >
              <span>{theme === 'dark' ? '☀' : '☾'}</span>
            </button>
            {unlocked && (
              <button
                className="nv-btn nv-btn-ghost nv-btn-sm"
                style={{ fontSize: '0.72rem', padding: '0.28rem 0.55rem', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                onClick={onLockVault}
                title="Lock Mobile Vault"
              >
                <span>Lock</span>
              </button>
            )}
            <StatusPill ok={unlocked} label={unlocked ? 'protected' : 'locked'} />
          </div>
        </header>

        {/* Incoming Extension Approval Banner */}
        {unlocked && incomingExtensionRequest && (
          <div style={{
            margin: '0.75rem 1rem 0',
            padding: '0.75rem 1rem',
            background: 'rgba(16, 185, 129, 0.15)',
            border: '1px solid var(--nv-primary)',
            borderRadius: 'var(--nv-radius-sm)',
            boxShadow: '0 0 15px rgba(16, 185, 129, 0.25)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.5rem'
          }}>
            <div>
              <div style={{ fontWeight: 700, color: '#fff', fontSize: '0.82rem', display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span>🔔</span>
                <span>Extension Request from "{incomingExtensionRequest.deviceName}"</span>
              </div>
              <div style={{ fontSize: '0.72rem', color: 'var(--nv-text-secondary)' }}>
                Requesting <strong>{incomingExtensionRequest.duration}</strong> offline security extension.
              </div>
            </div>
            <div style={{ display: 'flex', gap: '0.4rem' }}>
              <button className="nv-btn nv-btn-sm" onClick={onApprovePeerExtension}>
                ✓ Approve
              </button>
              <button className="nv-btn nv-btn-ghost nv-btn-sm" style={{ color: 'var(--nv-danger)' }} onClick={onRejectPeerExtension}>
                ✕ Decline
              </button>
            </div>
          </div>
        )}

        {/* Update Notification Banner */}
        {updateInfo && updateInfo.hasUpdate && (
          <div style={{
            margin: '0.75rem 1rem 0',
            padding: '0.75rem 1rem',
            background: 'var(--nv-accent-light)',
            border: '1px solid var(--nv-border-accent)',
            borderRadius: 'var(--nv-radius-sm)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.5rem'
          }}>
            <div>
              <div style={{ fontWeight: 600, color: '#fff', fontSize: '0.82rem' }}>
                Update Available: v{updateInfo.latestVersion}
                {updateInfo.size ? ` (${(updateInfo.size / 1048576).toFixed(1)} MB)` : ''}
              </div>
              <div style={{ fontSize: '0.72rem', color: 'var(--nv-muted)' }}>
                {updateInfo.sha256 ? `SHA-256 verified (${updateInfo.sha256.slice(0, 10)}…)` : 'A newer Android APK is available.'}
              </div>
            </div>
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
              <button
                className="nv-btn nv-btn-accent nv-btn-sm"
                disabled={isUpdating}
                onClick={onApplyMobileUpdate}
              >
                {isUpdating
                  ? (updateProgress !== null && updateProgress > 0 ? `Downloading ${updateProgress}%...` : 'Verifying...')
                  : 'Update & Install'}
              </button>
              <button
                className="nv-btn nv-btn-ghost nv-btn-sm"
                onClick={onDownloadApkInBrowser}
                title="Download APK file directly in your web browser"
              >
                Browser Download
              </button>
              <button
                className="nv-btn nv-btn-ghost nv-btn-sm"
                onClick={() => setUpdateInfo(null)}
              >
                ✕
              </button>
            </div>
          </div>
        )}

        {/* Main Content Area */}
        <main className="nv-app-main">
          {!unlocked ? (
            /* LOCKED AUTH SCREEN WITH HERO COVER BANNER */
            <div className="nv-hero-cover-card" style={{ margin: 'auto 0' }}>
              <div className="nv-hero-cover-media">
                <img src={nexVaultCover} alt="NextVault Cover" className="nv-hero-cover-img" />
                <div className="nv-hero-cover-gradient" />
                <div className="nv-hero-cover-content">
                  <span className="nv-hero-chip">P2P ENCRYPTED MESH</span>
                  <div className="nv-hero-brand">
                    <div className="nv-hero-icon-box">
                      <img src={nexVaultIcon} alt="NextVault" className="nv-hero-brand-img" />
                    </div>
                    <div>
                      <h1 className="nv-hero-title">Next<span>Vault</span></h1>
                      <p className="nv-hero-subtitle">Decentralized Zero-Knowledge Security</p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="nv-hero-cover-body">
                <div className="nv-segmented-control">
                  <button
                    className={`nv-segment-btn ${authMode === 'existing' ? 'active' : ''}`}
                    onClick={() => setAuthMode('existing')}
                  >
                    Unlock Vault
                  </button>
                  <button
                    className={`nv-segment-btn ${authMode === 'new' ? 'active' : ''}`}
                    onClick={() => setAuthMode('new')}
                  >
                    New Vault
                  </button>
                </div>

              {authMode === 'existing' ? (
                <div className="nv-form">
                  <div className="form-group">
                    <label className="nv-label">Master Password</label>
                    <input
                      className="nv-input"
                      type="password"
                      placeholder="Enter master password"
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      autoComplete="current-password"
                    />
                  </div>
                  {(!tokenJson || tokenJson.length < 10) && (
                    <div className="form-group">
                      <label className="nv-label">Bootstrap Token (JSON from Desktop)</label>
                      <textarea
                        className="nv-textarea nv-mono"
                        rows={4}
                        placeholder='{"tokenId":"...","publicKey":"..."}'
                        value={tokenJson}
                        onChange={e => setTokenJson(e.target.value)}
                      />
                    </div>
                  )}
                  <button className="nv-btn" onClick={onExistingUser}>Unlock Vault</button>
                </div>
              ) : (
                <div className="nv-form">
                  <div className="form-group">
                    <label className="nv-label">Username</label>
                    <input
                      className="nv-input"
                      placeholder="Choose a username"
                      value={username}
                      onChange={e => setUsername(e.target.value)}
                      autoComplete="username"
                    />
                  </div>
                  <div className="form-group">
                    <label className="nv-label">Master Password</label>
                    <input
                      className="nv-input"
                      type="password"
                      placeholder="Choose master password"
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      autoComplete="new-password"
                    />
                  </div>
                  <button className="nv-btn" onClick={onNewUser}>Create Vault</button>
                </div>
              )}

              <p style={{ fontSize: '0.75rem', color: 'var(--nv-muted)', textAlign: 'center', marginTop: '1rem', marginBottom: 0 }}>
                {status}
              </p>
            </div>
          </div>
        ) : (
            /* UNLOCKED MULTI-PAGE VIEWS */
            <>
              {/* PAGE 0: BITDEFENDER MOBILE DASHBOARD */}
              {activeTab === 'dashboard' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                  <div className="bd-status-banner" style={{ marginBottom: 0, padding: '1.1rem 1.15rem' }}>
                    <div className="bd-status-left" style={{ gap: '0.85rem' }}>
                      <div className="bd-shield-circle" style={{ width: 46, height: 46 }}>
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>
                      </div>
                      <div>
                        <h2 className="bd-status-title" style={{ fontSize: '1.12rem' }}>You are safe</h2>
                        <p className="bd-status-desc" style={{ fontSize: '0.76rem' }}>
                          Zero-knowledge vault, 2FA authenticator, and NexGrid P2P sync are active.
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="nv-stats-grid" style={{ marginBottom: 0 }}>
                    <button type="button" className="nv-stat-card" onClick={() => setActiveTab('vault')}>
                      <span className="nv-stat-label">Logins</span>
                      <span className="nv-stat-value">{vaultItems.length}</span>
                      <span className="nv-stat-sub">Encrypted vault</span>
                    </button>
                    <button type="button" className="nv-stat-card" onClick={() => setActiveTab('otp')}>
                      <span className="nv-stat-label">2FA Codes</span>
                      <span className="nv-stat-value">{otpItems.length}</span>
                      <span className="nv-stat-sub">Live TOTP</span>
                    </button>
                    <button type="button" className="nv-stat-card" onClick={() => setActiveTab('grid')}>
                      <span className="nv-stat-label">Mesh Peers</span>
                      <span className="nv-stat-value">{meshPeers.filter((p) => p.online).length}/{meshPeers.length}</span>
                      <span className="nv-stat-sub">NexGrid P2P</span>
                    </button>
                    <button type="button" className="nv-stat-card" onClick={() => setActiveTab('settings')}>
                      <span className="nv-stat-label">Daemon</span>
                      <span className="nv-stat-value" style={{ color: daemonEnabled ? 'var(--nv-safe-bright)' : 'var(--nv-muted)' }}>
                        {daemonEnabled ? 'ON' : 'OFF'}
                      </span>
                      <span className="nv-stat-sub">{daemonRunning ? 'Running' : 'Standby'}</span>
                    </button>
                  </div>

                  <div className="bd-section-header" style={{ marginBottom: 0 }}>
                    <h3 className="bd-section-title">Quick Actions</h3>
                    <span className="bd-section-sub">Vault &amp; Antivirus</span>
                  </div>

                  <div className="bd-quick-grid" style={{ marginBottom: 0, gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
                    <button type="button" className="bd-quick-tile" onClick={() => setActiveTab('vault')}>
                      <div className="bd-tile-top">
                        <div className="bd-tile-icon safe">
                          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m21 2-2 2m-1.5 1.5L16 7l-1.5-1.5M16 7l-4 4m0 0a5.5 5.5 0 1 1-7.78 7.78 5.5 5.5 0 0 1 7.78-7.78Z"/></svg>
                        </div>
                        <span className="nv-badge success">Active</span>
                      </div>
                      <div className="bd-tile-title">Password Vault</div>
                      <p className="bd-tile-desc">Credentials &amp; autofill</p>
                    </button>

                    <button type="button" className="bd-quick-tile" onClick={() => setActiveTab('otp')}>
                      <div className="bd-tile-top">
                        <div className="bd-tile-icon safe">
                          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                        </div>
                        <span className="nv-badge success">Active</span>
                      </div>
                      <div className="bd-tile-title">Authenticator</div>
                      <p className="bd-tile-desc">Live 2FA TOTP codes</p>
                    </button>

                    <button type="button" className="bd-quick-tile coming-soon" onClick={() => showToast('Malware Scanner is coming soon in a future release.')}>
                      <div className="bd-tile-top">
                        <div className="bd-tile-icon red">
                          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><circle cx="12" cy="11" r="3"/></svg>
                        </div>
                        <span className="bd-coming-soon">Soon</span>
                      </div>
                      <div className="bd-tile-title">Malware Scan</div>
                      <p className="bd-tile-desc">Apps &amp; storage scan</p>
                    </button>

                    <button type="button" className="bd-quick-tile coming-soon" onClick={() => showToast('Web Protection is coming soon in a future release.')}>
                      <div className="bd-tile-top">
                        <div className="bd-tile-icon red">
                          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/></svg>
                        </div>
                        <span className="bd-coming-soon">Soon</span>
                      </div>
                      <div className="bd-tile-title">Web Protection</div>
                      <p className="bd-tile-desc">Anti-phishing shield</p>
                    </button>

                    <button type="button" className="bd-quick-tile coming-soon" onClick={() => showToast('NextVault VPN is coming soon in a future release.')}>
                      <div className="bd-tile-top">
                        <div className="bd-tile-icon">
                          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
                        </div>
                        <span className="bd-coming-soon">Soon</span>
                      </div>
                      <div className="bd-tile-title">NextVault VPN</div>
                      <p className="bd-tile-desc">Encrypted Wi-Fi tunnel</p>
                    </button>

                    <button type="button" className="bd-quick-tile" onClick={() => setActiveTab('protection')}>
                      <div className="bd-tile-top">
                        <div className="bd-tile-icon">
                          <Shield size={17} />
                        </div>
                        <span className="nv-badge info">Suite</span>
                      </div>
                      <div className="bd-tile-title">All Protection</div>
                      <p className="bd-tile-desc">View security modules</p>
                    </button>
                  </div>
                </div>
              )}

              {/* PAGE 0B: BITDEFENDER MOBILE PROTECTION MODULES */}
              {activeTab === 'protection' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                  <div className="bd-section-header" style={{ marginBottom: 0 }}>
                    <h3 className="bd-section-title">Active Vault Protection</h3>
                    <span className="nv-badge success">Active</span>
                  </div>

                  <div className="bd-module-card">
                    <div className="bd-module-header">
                      <div style={{ fontWeight: 700, color: 'var(--nv-text-strong)' }}>Dead Man's Switch &amp; Integrity</div>
                      <span className="nv-badge success">Protected</span>
                    </div>
                    <p className="bd-module-desc">Offline check-in window, mesh peer quorum extensions, and emergency vault reset.</p>
                    <div className="bd-module-footer">
                      <span style={{ fontSize: '0.73rem', color: 'var(--nv-muted)' }}>Security Center</span>
                      <button className="nv-btn nv-btn-sm" type="button" onClick={() => setActiveTab('security')}>Open</button>
                    </div>
                  </div>

                  <div className="bd-section-header" style={{ marginBottom: 0, marginTop: '0.25rem' }}>
                    <h3 className="bd-section-title">Mobile Antivirus &amp; Privacy</h3>
                    <span className="bd-coming-soon">Coming Soon</span>
                  </div>

                  {[
                    { name: 'Malware Scanner', desc: 'Scans installed apps, APKs, and local storage for malware, adware, and trojans.' },
                    { name: 'Web Protection', desc: 'Real-time phishing and malicious URL blocking across mobile browsers.' },
                    { name: 'Scam Alert', desc: 'Detects suspicious links in SMS messages and incoming notifications.' },
                    { name: 'App Lock', desc: 'Protects banking, messaging, and private apps with PIN or biometrics.' },
                    { name: 'NextVault VPN', desc: 'Encrypted zero-log mobile VPN tunnel for public Wi-Fi networks.' },
                    { name: 'Anti-Theft', desc: 'Remotely locate, lock, sound alarm, or wipe a lost device.' }
                  ].map((mod) => (
                    <div key={mod.name} className="bd-module-card is-coming-soon">
                      <div className="bd-module-header">
                        <div style={{ fontWeight: 700, color: 'var(--nv-text-strong)', fontSize: '0.9rem' }}>{mod.name}</div>
                        <span className="bd-coming-soon">Coming Soon</span>
                      </div>
                      <p className="bd-module-desc">{mod.desc}</p>
                      <div className="bd-module-footer">
                        <label className="nv-switch" title="Coming soon">
                          <input type="checkbox" disabled />
                          <span className="nv-switch-slider" />
                        </label>
                        <button
                          className="nv-btn nv-btn-ghost nv-btn-sm"
                          type="button"
                          onClick={() => showToast(`${mod.name} is coming soon in an upcoming release.`)}
                        >
                          Preview
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* PAGE 1: MOBILE EXTENSION */}
              {activeTab === 'quick-fill' && (
                <section className="nv-extension-panel">
                  <div className="nv-extension-header">
                    <div className="nv-extension-brand">
                      <Shield size={24} />
                      <div>
                        <div className="nv-extension-title">Next<span>Vault</span></div>
                        <div className="nv-extension-subtitle">Mobile Quick Fill</div>
                      </div>
                    </div>
                    <div className="nv-extension-status">
                      <span className="dot" />
                      <span>{quickFillStatus}</span>
                    </div>
                  </div>

                  <div className="nv-extension-nav" role="tablist" aria-label="Quick Fill tools">
                    {(['vault', 'generator', 'settings'] as QuickFillView[]).map(view => (
                      <button
                        key={view}
                        className={`nv-extension-nav-btn ${quickFillView === view ? 'active' : ''}`}
                        onClick={() => setQuickFillView(view)}
                        role="tab"
                        aria-selected={quickFillView === view}
                      >
                        {view === 'vault' ? 'Vault' : view === 'generator' ? 'Generator' : 'Settings'}
                      </button>
                    ))}
                  </div>

                  {quickFillView === 'vault' && (
                    <div className="nv-extension-view">
                      <button className="nv-btn nv-extension-primary" onClick={() => refreshVault(true)}>
                        {isSyncing ? 'Syncing Vault...' : 'Refresh Mobile Vault'}
                      </button>
                      <div className="nv-extension-copy-note">
                        Copy a username or password into the mobile browser or app you are using.
                      </div>
                      <div className="nv-extension-search">
                        <span>⌕</span>
                        <input
                          value={quickFillSearch}
                          onChange={e => setQuickFillSearch(e.target.value)}
                          placeholder="Search vault credentials..."
                          aria-label="Search vault credentials"
                        />
                      </div>
                      <div className="nv-extension-result">
                        {vaultItems.filter(item => {
                          const query = quickFillSearch.toLowerCase().trim();
                          return !query || item.service.toLowerCase().includes(query) || (item.username || '').toLowerCase().includes(query);
                        }).length > 0 ? vaultItems.filter(item => {
                          const query = quickFillSearch.toLowerCase().trim();
                          return !query || item.service.toLowerCase().includes(query) || (item.username || '').toLowerCase().includes(query);
                        }).map(item => (
                          <div className="nv-extension-item" key={item.service}>
                            <div className="nv-extension-item-info">
                              <strong>{item.service}</strong>
                              <span>{item.username || 'No username saved'}</span>
                            </div>
                            <div className="nv-extension-item-actions">
                              {item.username && (
                                <button className="nv-btn nv-btn-ghost nv-btn-sm" onClick={() => copyQuickFillCredential(item.service, 'username')}>
                                  User
                                </button>
                              )}
                              <button className="nv-btn nv-btn-sm" onClick={() => copyQuickFillCredential(item.service, 'password')}>
                                Copy
                              </button>
                            </div>
                          </div>
                        )) : (
                          <span className="nv-extension-empty">{quickFillSearch ? `No matches for "${quickFillSearch}"` : '>> No credentials saved in mobile vault'}</span>
                        )}
                      </div>
                    </div>
                  )}

                  {quickFillView === 'generator' && (
                    <div className="nv-extension-view">
                      <label className="nv-label" htmlFor="quick-fill-length">
                        Password Length: <strong>{quickFillPasswordLength}</strong> characters
                      </label>
                      <input
                        id="quick-fill-length"
                        className="nv-extension-range"
                        type="range"
                        min="12"
                        max="64"
                        value={quickFillPasswordLength}
                        onChange={e => refreshQuickFillPassword(Number(e.target.value))}
                      />
                      <input className="nv-input nv-mono nv-extension-password" value={quickFillPassword} readOnly aria-label="Generated password" />
                      <div className="nv-btn-row">
                        <button className="nv-btn" onClick={() => refreshQuickFillPassword()}>Generate New</button>
                        <button className="nv-btn nv-btn-ghost" onClick={async () => {
                          await copySecret(quickFillPassword);
                          setQuickFillStatus('Password copied');
                          showToast('Generated password copied');
                        }}>Copy</button>
                      </div>
                    </div>
                  )}

                  {quickFillView === 'settings' && (
                    <div className="nv-extension-view">
                      <div className="nv-extension-setting">
                        <span>Mobile vault</span>
                        <StatusPill ok label="Connected" />
                      </div>
                      <div className="nv-extension-copy-note">
                        Quick Fill is powered by this unlocked mobile vault. It uses the same credentials as Vault and syncs through NexGrid.
                      </div>
                      <button className="nv-btn nv-btn-ghost" onClick={copyBootstrapToken}>Copy Account Token</button>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', margin: '0.5rem 0' }}>
                        <button className="nv-btn nv-btn-ghost" onClick={async () => {
                          await openAccessibilitySettings();
                          setQuickFillStatus('Enable NexVault Overlay in Accessibility');
                          showToast('Enable "NexVault Autofill Overlay" under Downloaded Apps');
                        }}>
                          Enable Browser Overlay
                        </button>
                        <button className="nv-btn nv-btn-ghost" onClick={() => setShowRestrictedGuide(true)}>
                          Fix Restricted Setting (Android 13/14+)
                        </button>
                        <button className="nv-btn nv-btn-ghost" onClick={async () => {
                          await openAutofillSettings();
                          setQuickFillStatus('Choose NexVault as Autofill service');
                        }}>
                          Open Android Autofill Settings
                        </button>
                      </div>
                      <button className="nv-btn nv-btn-danger" onClick={onLockVault}>Lock Mobile Vault</button>
                    </div>
                  )}
                </section>
              )}

              {/* PAGE 2: VAULT */}
              {activeTab === 'vault' && (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                      <span style={{ fontSize: '1.2rem', fontWeight: 700, color: '#fff', letterSpacing: '-0.01em' }}>
                        {vaultCategory === '2fa' ? '2FA Authenticator' : vaultCategory === 'logins' ? 'Vault Logins' : 'All Credentials'}
                      </span>
                      <span className="nv-badge" style={{ fontSize: '0.68rem', padding: '2px 8px' }}>
                        {vaultCategory === '2fa' ? otpItems.length : vaultCategory === 'logins' ? vaultItems.length : (vaultItems.length + otpItems.length)}
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center' }}>
                      <button
                        className="nv-btn nv-btn-ghost nv-btn-sm"
                        onClick={() => { refreshVault(true); refreshOTPs(true); }}
                        title="Sync with P2P Mesh"
                      >
                        {isSyncing ? 'Syncing...' : '🔄 Sync'}
                      </button>
                      <button
                        className="nv-btn nv-btn-sm"
                        onClick={() => setShowSpeedDial(true)}
                        title="Add items to vault"
                      >
                        + Add
                      </button>
                    </div>
                  </div>

                  <div className="nv-search-bar">
                    <span>🔍</span>
                    <input
                      placeholder="Search logins & 2FA authenticators..."
                      value={vaultSearch}
                      onChange={e => setVaultSearch(e.target.value)}
                    />
                    {vaultSearch && (
                      <button className="nv-search-clear" onClick={() => setVaultSearch('')} title="Clear">
                        ✕
                      </button>
                    )}
                  </div>

                  {/* Material 3 Segmented Filter Chips */}
                  <div className="nv-m3-filter-group" style={{ marginBottom: '0.75rem' }}>
                    <button
                      type="button"
                      className={`nv-m3-chip ${vaultCategory === 'all' ? 'active' : ''}`}
                      onClick={() => setVaultCategory('all')}
                    >
                      <span>🗂️</span>
                      <span>All ({vaultItems.length + otpItems.length})</span>
                    </button>
                    <button
                      type="button"
                      className={`nv-m3-chip ${vaultCategory === 'logins' ? 'active' : ''}`}
                      onClick={() => setVaultCategory('logins')}
                    >
                      <span>🔑</span>
                      <span>Logins ({vaultItems.length})</span>
                    </button>
                    <button
                      type="button"
                      className={`nv-m3-chip ${vaultCategory === '2fa' ? 'active' : ''}`}
                      onClick={() => setVaultCategory('2fa')}
                    >
                      <span>⚡</span>
                      <span>2FA Codes ({otpItems.length})</span>
                    </button>
                    {vaultCategory === '2fa' && (
                      <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <CircularCountdown seconds={countdown} size={22} />
                        <span style={{ fontSize: '0.72rem', color: 'var(--nv-muted)', fontFamily: 'var(--nv-font-mono)' }}>{countdown}s</span>
                      </div>
                    )}
                  </div>

                  {/* Sorting & Filter Options */}
                  <div className="nv-filter-bar" style={{ marginBottom: '0.75rem' }}>
                    <select
                      className="nv-select nv-select-sm"
                      value={vaultSort}
                      onChange={e => setVaultSort(e.target.value as any)}
                      title="Sort order"
                    >
                      <option value="name-asc">Site (A → Z)</option>
                      <option value="name-desc">Site (Z → A)</option>
                      <option value="user-asc">User (A → Z)</option>
                      <option value="date-desc">Newest</option>
                      <option value="date-asc">Oldest</option>
                    </select>

                    <select
                      className="nv-select nv-select-sm"
                      value={vaultFilter}
                      onChange={e => setVaultFilter(e.target.value as any)}
                      title="Filter credentials"
                    >
                      <option value="all">All Items</option>
                      <option value="has-user">With Username</option>
                      <option value="no-user">Password Only</option>
                    </select>

                    <span className="nv-badge" style={{ marginLeft: 'auto', fontSize: '0.65rem' }}>
                      {filteredVaultItems.length} of {vaultItems.length}
                    </span>
                  </div>

                  {filteredVaultItems.length === 0 ? (
                    <div className="nv-empty">
                      No credentials found matching filter. Connect to Desktop via NexGrid to sync your logins!
                    </div>
                  ) : groupedVaultItems ? (
                    <>
                      {groupedVaultItems
                        .slice((vaultPage - 1) * vaultPageSize, vaultPage * vaultPageSize)
                        .map(grp => {
                          const isCollapsed = !!collapsedGroups[grp.key];
                          return (
                            <div className={`nv-group-card ${isCollapsed ? 'collapsed' : ''}`} key={grp.key}>
                              <div
                                className="nv-group-header"
                                onClick={() => setCollapsedGroups(prev => ({ ...prev, [grp.key]: !prev[grp.key] }))}
                                title="Tap to expand / collapse"
                              >
                                <div className="nv-group-title">
                                  <span className="nv-group-chevron" style={{ transform: isCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)' }}>▼</span>
                                  <span className="nv-avatar-monogram" style={{ width: '20px', height: '20px', fontSize: '0.62rem', borderRadius: '4px' }}>{(grp.label.charAt(0) || 'S').toUpperCase()}</span>
                                  <span style={{ fontWeight: 600, color: '#fff' }}>{grp.label}</span>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', marginLeft: 'auto' }}>
                                  <span className="nv-badge" style={{ fontSize: '0.65rem' }}>
                                    {grp.items.length} {grp.items.length === 1 ? 'account' : 'accounts'}
                                  </span>
                                  <button
                                    className="nv-btn nv-btn-ghost nv-btn-sm"
                                    style={{ fontSize: '0.65rem', padding: '0.15rem 0.35rem' }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setService(grp.siteDomain || grp.label);
                                      setVaultUsername('');
                                      setCredential('');
                                      setEditingVaultService(null);
                                      setEditingVaultUsername(null);
                                      setShowAddVault(true);
                                    }}
                                    title={`Add account under ${grp.label}`}
                                  >
                                    + Add
                                  </button>
                                </div>
                              </div>
                              {!isCollapsed && (
                                <div className="nv-group-items">
                                  {grp.items.map(v => renderVaultCard(v))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      <MobilePaginationBar
                        currentPage={vaultPage}
                        totalItems={groupedVaultItems.length}
                        pageSize={vaultPageSize}
                        itemLabel="services"
                        onPageChange={setVaultPage}
                        onPageSizeChange={(sz) => { setVaultPageSize(sz); setVaultPage(1); }}
                      />
                    </>
                  ) : (
                    <>
                      {filteredVaultItems
                        .slice((vaultPage - 1) * vaultPageSize, vaultPage * vaultPageSize)
                        .map(v => renderVaultCard(v))}
                      <MobilePaginationBar
                        currentPage={vaultPage}
                        totalItems={filteredVaultItems.length}
                        pageSize={vaultPageSize}
                        itemLabel="credentials"
                        onPageChange={setVaultPage}
                        onPageSizeChange={(sz) => { setVaultPageSize(sz); setVaultPage(1); }}
                      />
                    </>
                  )}
                </div>
              )}

              {/* PAGE 2: AUTHENTICATOR (OTP) */}
              {activeTab === 'otp' && (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem', flexWrap: 'wrap', gap: '0.4rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <CircularCountdown seconds={countdown} size={28} />
                      <div>
                        <div style={{ fontSize: '1rem', fontWeight: 700, color: '#fff' }}>Authenticator</div>
                        <span className="nv-badge" style={{ fontSize: '0.65rem' }}>Auto-refresh: {countdown}s</span>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center', flexWrap: 'wrap' }}>
                      {otpItems.length > 0 && (
                        <button
                          className="nv-btn nv-btn-ghost nv-btn-sm"
                          style={{ color: 'var(--nv-danger)', borderColor: 'rgba(239, 68, 68, 0.3)' }}
                          onClick={onDeleteAllOTPs}
                          title="Delete all 2FA accounts from vault and mesh"
                        >
                          🗑 Delete All
                        </button>
                      )}
                      <button className="nv-btn nv-btn-ghost nv-btn-sm" onClick={() => refreshOTPs(true)}>
                        {isSyncing ? 'Syncing...' : 'Sync'}
                      </button>
                      <button className="nv-btn nv-btn-accent nv-btn-sm" onClick={() => setIsScanningQr(true)}>
                        📷 Scan QR
                      </button>
                      <button className="nv-btn nv-btn-ghost nv-btn-sm" onClick={() => setImportModalType('otp')}>
                        📥 Import
                      </button>
                      <button className="nv-btn nv-btn-sm" onClick={() => {
                        if (!showAddOtp) {
                          setEditingOtpService(null);
                          setOtpService('');
                          setOtpSecret('');
                        }
                        setShowAddOtp(!showAddOtp);
                      }}>
                        {showAddOtp ? '✕ Close' : '+ Add'}
                      </button>
                    </div>
                  </div>

                  {/* Search Filter for 2FA Authenticators */}
                  <div className="nv-search-bar" style={{ marginBottom: '0.75rem' }}>
                    <span>🔍</span>
                    <input
                      placeholder="Search authenticators..."
                      value={otpSearch}
                      onChange={e => setOtpSearch(e.target.value)}
                    />
                    {otpSearch && (
                      <button
                        className="nv-btn nv-btn-ghost nv-btn-sm"
                        style={{ padding: '0.1rem 0.4rem', fontSize: '0.75rem' }}
                        onClick={() => setOtpSearch('')}
                      >
                        ✕
                      </button>
                    )}
                  </div>

                  {showAddOtp && (
                    <Card style={{ marginBottom: '1rem' }}>
                      <div style={{ fontWeight: 600, color: '#fff', marginBottom: '0.75rem' }}>{editingOtpService ? 'Edit Authenticator' : 'New Authenticator'}</div>
                      <div className="nv-form">
                        <input
                          className="nv-input"
                          placeholder="Service Name (e.g. GitHub)"
                          value={otpService}
                          onChange={e => setOtpService(e.target.value)}
                        />
                        <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                          <input
                            className="nv-input nv-mono"
                            placeholder="Base32 Secret Key"
                            value={otpSecret}
                            onChange={e => setOtpSecret(e.target.value)}
                            style={{ flex: 1 }}
                          />
                          <button
                            type="button"
                            className="nv-btn nv-btn-accent nv-btn-sm"
                            onClick={() => setIsScanningQr(true)}
                            title="Scan QR Code"
                            style={{ padding: '0.5rem 0.75rem', whiteSpace: 'nowrap' }}
                          >
                            📷 Scan QR
                          </button>
                        </div>
                        <div className="nv-btn-row">
                          <button className="nv-btn" onClick={onSaveOTP}>{editingOtpService ? 'Update TOTP' : 'Save TOTP'}</button>
                          <button className="nv-btn nv-btn-ghost" onClick={() => {
                            setShowAddOtp(false);
                            setEditingOtpService(null);
                            setOtpService('');
                            setOtpSecret('');
                          }}>Cancel</button>
                        </div>
                      </div>
                    </Card>
                  )}

                  {(() => {
                    const filteredOtpList = otpItems.filter(o => !otpSearch || o.service.toLowerCase().includes(otpSearch.toLowerCase()));
                    if (filteredOtpList.length === 0) {
                      return <div className="nv-empty">{otpItems.length === 0 ? 'No TOTP authenticators added yet.' : 'No authenticators match your search.'}</div>;
                    }
                    const paginatedOtpList = filteredOtpList.slice((otpPage - 1) * otpPageSize, otpPage * otpPageSize);
                    return (
                      <>
                        {paginatedOtpList.map(o => {
                          const codeClean = (o.code || '').replace(/\s+/g, '');
                          const displayCode = codeClean.length === 6
                            ? `${codeClean.slice(0, 3)} ${codeClean.slice(3)}`
                            : (o.code || '------');
                          const isCopied = copiedKey === `otp-${o.service}`;

                          return (
                            <div
                              className="nv-vault-item"
                              key={o.service}
                              style={{ cursor: 'pointer' }}
                              onClick={() => copyOTP(codeClean || o.code, o.service)}
                            >
                              <div className="nv-vault-left">
                                <div className="nv-avatar-monogram" style={{ background: 'linear-gradient(135deg, rgba(14, 165, 233, 0.25), rgba(16, 185, 129, 0.25))', borderColor: 'rgba(14, 165, 233, 0.35)' }}>
                                  {(o.service.charAt(0) || '2').toUpperCase()}
                                </div>
                                <div className="nv-vault-info">
                                  <span className="nv-vault-service">{o.service}</span>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                                    <span style={{
                                      fontSize: '1.35rem',
                                      fontFamily: 'var(--nv-font-mono)',
                                      fontWeight: 700,
                                      color: 'var(--nv-primary)',
                                      letterSpacing: '2.5px'
                                    }}>
                                      {displayCode}
                                    </span>
                                    <CircularCountdown seconds={countdown} size={24} />
                                  </div>
                                </div>
                              </div>
                              <div className="nv-vault-actions" onClick={e => e.stopPropagation()}>
                                <button
                                  className="nv-btn nv-btn-sm"
                                  style={isCopied ? { background: 'rgba(16, 185, 129, 0.2)', borderColor: 'var(--nv-primary)', color: 'var(--nv-primary)' } : {}}
                                  onClick={() => copyOTP(codeClean || o.code, o.service)}
                                >
                                  {isCopied ? '✓ Copied' : 'Copy'}
                                </button>
                                <button
                                  className="nv-btn nv-btn-ghost nv-btn-sm"
                                  onClick={() => editOTP(o.service)}
                                  title="Edit authenticator"
                                >
                                  Edit
                                </button>
                                <button
                                  className="nv-btn nv-btn-ghost nv-btn-sm"
                                  style={{ color: 'var(--nv-danger)', padding: '0.35rem 0.55rem' }}
                                  onClick={() => deleteOTP(o.service)}
                                  title="Delete TOTP"
                                >
                                  ✕
                                </button>
                              </div>
                            </div>
                          );
                        })}
                        <MobilePaginationBar
                          currentPage={otpPage}
                          totalItems={filteredOtpList.length}
                          pageSize={otpPageSize}
                          itemLabel="authenticators"
                          onPageChange={setOtpPage}
                          onPageSizeChange={(sz) => { setOtpPageSize(sz); setOtpPage(1); }}
                        />
                      </>
                    );
                  })()}
                </div>
              )}

              {/* PAGE 3: NEXGRID */}
              {activeTab === 'grid' && (
                <div>
                  {/* Real Truth-Based Mesh Topology Visualizer */}
                  <MobileMeshVisualizer
                    meshPeers={meshPeers}
                    relayConnected={relayConnected}
                    lastMeshEvent={lastMeshEvent}
                    onExtendPeer={onGrantPeerExtension}
                    onSyncMesh={onSyncMeshMobile}
                    onPingPeers={onPingAllMobilePeers}
                    onPingSinglePeer={onPingSingleMobilePeer}
                    showToast={showToast}
                  />

                  <Card style={{ marginBottom: '1rem' }}>
                    <div className="nv-panel-header">
                      <span className="nv-panel-title">NexGrid P2P Mesh</span>
                      <StatusPill ok={gridStatus === 'paired' || gridStatus === 'connected'} label={gridStatus} />
                    </div>

                    <div style={{ marginBottom: '0.65rem' }}>
                      <label className="nv-label">Relay Server URL (Saved Persistently)</label>
                      <input
                        className="nv-input nv-mono"
                        value={relayUrl}
                        onChange={e => {
                          const val = e.target.value;
                          setRelayUrl(val);
                          try {
                            localStorage.setItem('nexvault_relay_url', val);
                            (window as any).nexVault?.setRelayUrl?.(val);
                          } catch {}
                        }}
                        placeholder="ws://10.0.2.2:46123 or ws://192.168.1.X:46123"
                        style={{ fontSize: '0.8rem' }}
                      />
                    </div>

                    <div className="nv-btn-row">
                      <button className="nv-btn nv-btn-sm" onClick={onStartGrid}>
                        {gridStatus === 'disconnected' ? 'Start NexGrid' : 'Reconnect'}
                      </button>
                      {gridStatus !== 'disconnected' && (
                        <button className="nv-btn nv-btn-ghost nv-btn-sm" onClick={onStopGrid}>Stop</button>
                      )}
                      <button className="nv-btn nv-btn-accent nv-btn-sm" onClick={onGenerateMobilePairCode}>
                        Generate Code
                      </button>
                    </div>

                    {generatedPairCode && (
                      <div style={{ marginTop: '0.75rem', padding: '0.75rem', background: 'var(--nv-primary-light)', border: '1px solid var(--nv-border-strong)', borderRadius: 'var(--nv-radius-sm)', textAlign: 'center' }}>
                        <div style={{ fontSize: '0.7rem', color: 'var(--nv-text-secondary)', textTransform: 'uppercase' }}>Active Pairing Code (Enter on Any Peer Node):</div>
                        <div style={{ fontSize: '1.6rem', fontWeight: 700, color: 'var(--nv-primary)', letterSpacing: '4px', margin: '0.25rem 0' }}>{generatedPairCode}</div>
                        <div style={{ fontSize: '0.7rem', color: 'var(--nv-muted)' }}>Valid for 5 minutes. Enter this code on desktop or any other mesh node.</div>
                      </div>
                    )}
                  </Card>

                  {/* Background Mesh Daemon & Styled Notification Card */}
                  <Card style={{ marginBottom: '1rem', borderColor: daemonRunning ? 'rgba(16, 185, 129, 0.4)' : 'var(--nv-border)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginBottom: '0.55rem' }}>
                      <div>
                        <div style={{ fontWeight: 700, color: '#fff', fontSize: '0.88rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                          <span>⚡</span>
                          <span>Always-On Mesh Sync Daemon</span>
                        </div>
                        <div style={{ fontSize: '0.7rem', color: 'var(--nv-muted)', marginTop: '2px' }}>
                          Stays active in your notification panel watching for vault sync (like antivirus shield)
                        </div>
                      </div>
                      <label className="nv-switch" title="Toggle Background Mesh Daemon">
                        <input
                          type="checkbox"
                          checked={daemonEnabled}
                          onChange={e => onToggleBackgroundDaemon(e.target.checked)}
                        />
                        <span className="nv-switch-slider" />
                      </label>
                    </div>

                    {/* Styled Notification Preview */}
                    <div className="nv-daemon-notif-preview">
                      <div className="nv-daemon-notif-top">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                          <Shield size={16} />
                          <span style={{ fontWeight: 700, color: '#f8fafc', fontSize: '0.78rem' }}>NextVault Mesh Sync</span>
                        </div>
                        <span className={`nv-badge ${daemonRunning ? 'success' : ''}`} style={{ fontSize: '0.6rem', padding: '1px 7px' }}>
                          {daemonRunning
                            ? (relayConnected && meshPeers.filter(p => p.online).length > 0
                              ? `LIVE · ${meshPeers.filter(p => p.online).length} PEER${meshPeers.filter(p => p.online).length === 1 ? '' : 'S'}`
                              : 'ACTIVE')
                            : (daemonEnabled ? 'STARTING' : 'OFF')}
                        </span>
                      </div>
                      <div className="nv-daemon-notif-slogan">
                        “{DAEMON_SLOGAN}”
                      </div>
                      <div className="nv-daemon-notif-meta">
                        {!daemonEnabled
                          ? '○ Daemon turned off · Toggle ON to keep sync active in background'
                          : relayConnected && meshPeers.filter(p => p.online).length > 0
                            ? `● Watching your mesh · ${meshPeers.filter(p => p.online).length} peer(s) synced live`
                            : relayConnected
                              ? '● Always-on sync active · Listening for your devices'
                              : '● Sync daemon active · Waiting to reconnect to mesh'}
                      </div>
                    </div>

                    {/* Required Android Background Permissions Checklist */}
                    <div style={{ marginTop: '0.65rem', padding: '0.6rem 0.7rem', background: 'var(--nv-bg-2)', borderRadius: 'var(--nv-radius-sm)', border: '1px solid var(--nv-border)', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                      <div style={{ fontSize: '0.68rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nv-text-secondary)' }}>
                        Android Background Permissions
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                        <div>
                          <div style={{ fontSize: '0.75rem', fontWeight: 600, color: '#fff' }}>1. Notification Status Card</div>
                          <div style={{ fontSize: '0.66rem', color: 'var(--nv-muted)' }}>Shows live sync status in the notification panel</div>
                        </div>
                        {daemonNotifPerm ? (
                          <span className="nv-badge success" style={{ fontSize: '0.62rem' }}>✓ Allowed</span>
                        ) : (
                          <button className="nv-btn nv-btn-accent nv-btn-sm" style={{ fontSize: '0.68rem', padding: '0.25rem 0.6rem' }} onClick={onGrantDaemonNotifPermission}>
                            Allow
                          </button>
                        )}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: '0.45rem' }}>
                        <div>
                          <div style={{ fontSize: '0.75rem', fontWeight: 600, color: '#fff' }}>2. Unrestricted Background Battery</div>
                          <div style={{ fontSize: '0.66rem', color: 'var(--nv-muted)' }}>Prevents Android from sleeping sync when you leave the app</div>
                        </div>
                        {daemonBatteryOk ? (
                          <span className="nv-badge success" style={{ fontSize: '0.62rem' }}>✓ Unrestricted</span>
                        ) : (
                          <button className="nv-btn nv-btn-ghost nv-btn-sm" style={{ fontSize: '0.68rem', padding: '0.25rem 0.6rem', borderColor: 'rgba(16, 185, 129, 0.45)', color: '#34d399' }} onClick={onGrantDaemonBatteryExemption}>
                            Allow
                          </button>
                        )}
                      </div>
                    </div>
                  </Card>

                  {/* Pair with 6-digit Code */}
                  <Card style={{ marginBottom: '1rem' }}>
                    <div style={{ fontWeight: 600, color: '#fff', fontSize: '0.85rem', marginBottom: '0.4rem' }}>
                      Enter Peer Pairing Code
                    </div>
                    <p style={{ fontSize: '0.72rem', color: 'var(--nv-muted)', margin: '0 0 0.65rem' }}>
                      Enter a pairing code generated by any mesh peer node (mobile or desktop).
                    </p>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      <input
                        className="nv-input nv-mono"
                        placeholder="e.g. 543210"
                        value={pairingCode}
                        maxLength={8}
                        onChange={e => setPairingCode(e.target.value)}
                        style={{ fontSize: '1.05rem', letterSpacing: '3px', fontWeight: 700 }}
                      />
                      <button className="nv-btn nv-btn-accent nv-btn-sm" onClick={onPairWithCode}>
                        Pair Code
                      </button>
                    </div>
                  </Card>

                  {/* Incoming Request Alert */}
                  {incomingRequest && (
                    <Card style={{ marginBottom: '1rem', background: 'var(--nv-primary-light)', borderColor: 'var(--nv-primary)' }}>
                      <div style={{ fontSize: '0.85rem', fontWeight: 600, color: '#fff' }}>
                        Pairing Request from "{incomingRequest.deviceName}"
                      </div>
                      <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.6rem' }}>
                        <button className="nv-btn nv-btn-sm" onClick={onApproveIncoming}>Approve &amp; Sync</button>
                        <button className="nv-btn nv-btn-ghost nv-btn-sm" onClick={onRejectIncoming}>Reject</button>
                      </div>
                    </Card>
                  )}

                  {/* Trusted Devices List */}
                  <Card style={{ marginBottom: '1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem' }}>
                      <span style={{ fontWeight: 600, color: '#fff', fontSize: '0.85rem' }}>Paired Devices</span>
                      <button className="nv-btn nv-btn-ghost nv-btn-sm" onClick={loadDevices}>Reload</button>
                    </div>

                    {meshPeers.length === 0 ? (
                      <div className="nv-empty" style={{ padding: '0.75rem', fontSize: '0.75rem' }}>
                        No paired devices yet. Devices will appear here once linked.
                      </div>
                    ) : (
                      meshPeers.map(d => {
                        const isOnline = Boolean(d.online && relayConnected);
                        const isRejected = !isOnline && Boolean(d.rejected);
                        const dotColor = isOnline ? '#10b981' : (isRejected ? '#dc2626' : '#475569');
                        const statusText = isOnline
                          ? (typeof d.latencyMs === 'number' ? `Online · ${d.latencyMs}ms` : 'Online')
                          : (isRejected ? 'Unreachable' : 'Offline');
                        return (
                        <div
                          key={d.deviceId}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            padding: '0.65rem 0.75rem',
                            background: isOnline ? 'var(--nv-bg-2)' : '#070a10',
                            border: `1px solid ${isRejected ? 'rgba(153, 27, 27, 0.5)' : 'var(--nv-border)'}`,
                            borderRadius: 'var(--nv-radius-sm)',
                            marginBottom: '0.45rem',
                            fontSize: '0.75rem',
                            flexWrap: 'wrap',
                            gap: '0.5rem',
                            opacity: isOnline ? 1 : 0.7
                          }}
                        >
                          <div>
                            <div style={{ fontWeight: 600, color: isOnline ? '#fff' : '#94a3b8', display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                              <span style={{ display: 'inline-block', width: '7px', height: '7px', borderRadius: '50%', background: dotColor, boxShadow: isOnline ? '0 0 8px #10b981' : 'none' }} />
                              <span>{d.deviceName || 'Desktop Node'}</span>
                              <span
                                className="nv-badge"
                                style={{
                                  fontSize: '0.6rem',
                                  padding: '1px 6px',
                                  background: isOnline ? 'rgba(16, 185, 129, 0.14)' : (isRejected ? 'rgba(127, 29, 29, 0.25)' : 'rgba(30, 41, 59, 0.6)'),
                                  color: isOnline ? '#10b981' : (isRejected ? '#f87171' : '#64748b'),
                                  borderColor: isOnline ? 'rgba(16, 185, 129, 0.35)' : (isRejected ? 'rgba(185, 28, 28, 0.45)' : 'rgba(71, 85, 105, 0.35)')
                                }}
                              >
                                {statusText}
                              </span>
                            </div>
                            <div style={{ fontSize: '0.65rem', color: 'var(--nv-muted)', fontFamily: 'var(--nv-font-mono)' }}>{d.deviceId}</div>
                          </div>
                          <div style={{ display: 'flex', gap: '0.25rem', alignItems: 'center' }}>
                            <button
                              className="nv-btn nv-btn-ghost nv-btn-sm"
                              style={{ fontSize: '0.65rem', padding: '0.2rem 0.45rem' }}
                              onClick={() => onPingSingleMobilePeer(d.deviceId)}
                              title="Send real reachability ping"
                            >
                              Ping
                            </button>
                            <button
                              className="nv-btn nv-btn-sm"
                              style={{ fontSize: '0.65rem', padding: '0.2rem 0.45rem' }}
                              onClick={() => onGrantPeerExtension(d.deviceId, '1week')}
                              title="Extend peer safe window by 1 week"
                            >
                              ⚡ +1W
                            </button>
                            <button
                              className="nv-btn nv-btn-accent nv-btn-sm"
                              style={{ fontSize: '0.65rem', padding: '0.2rem 0.45rem' }}
                              onClick={() => onGrantPeerExtension(d.deviceId, '1month')}
                              title="Extend peer safe window by 1 month"
                            >
                              ⚡ +1M
                            </button>
                            <button
                              className="nv-btn nv-btn-ghost nv-btn-sm"
                              style={{ fontSize: '0.65rem', padding: '0.2rem 0.45rem' }}
                              onClick={() => onRequestPeerToExtend(d.deviceId, '1week')}
                              title="Prompt peer to extend safe period"
                            >
                              🔔
                            </button>
                            <button
                              className="nv-btn nv-btn-ghost nv-btn-sm"
                              style={{ color: 'var(--nv-danger)', padding: '0.2rem 0.45rem', fontSize: '0.65rem' }}
                              onClick={() => onRevokeDevice(d.deviceId)}
                            >
                              Revoke
                            </button>
                          </div>
                        </div>
                        );
                      })
                    )}
                  </Card>

                  {/* Network Log */}
                  <div className="nv-terminal" style={{ maxHeight: '140px', overflowY: 'auto' }}>
                    {gridLog.length ? gridLog.join('\n') : '>> NexGrid ready.'}
                  </div>
                </div>
              )}

              {/* PAGE 4: SECURITY CENTER */}
              {activeTab === 'security' && (
                <div>
                  {/* Sub-tab switcher */}
                  <div style={{ display: 'flex', gap: '0.4rem', marginBottom: '1rem' }}>
                    <button
                      type="button"
                      className="nv-btn nv-btn-sm"
                      style={{
                        flex: 1,
                        background: 'var(--nv-surface)',
                        color: '#fff',
                        fontWeight: 600,
                        border: '1px solid var(--nv-border)'
                      }}
                      onClick={() => setActiveTab('settings')}
                    >
                      ⚙️ Preferences &amp; Autofill
                    </button>
                    <button
                      type="button"
                      className="nv-btn nv-btn-sm"
                      style={{
                        flex: 1,
                        background: 'var(--nv-primary)',
                        color: '#07090e',
                        fontWeight: 600,
                        border: '1px solid var(--nv-primary)'
                      }}
                      onClick={() => setActiveTab('security')}
                    >
                      🛡️ Security Safeguards
                    </button>
                  </div>
                  {/* Incoming Extension Grant from Peer Alert Card */}
                  {incomingExtensionGrant && (
                    <Card style={{ marginBottom: '1rem', borderColor: 'var(--nv-primary)', background: 'rgba(16, 185, 129, 0.12)', boxShadow: '0 0 16px rgba(16, 185, 129, 0.25)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                        <div style={{ fontWeight: 700, color: '#fff', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span className="nv-pulse-dot" />
                          <span>Safe Period Extended by Peer!</span>
                        </div>
                        <span className="nv-badge success">{incomingExtensionGrant.duration}</span>
                      </div>
                      <p style={{ fontSize: '0.75rem', color: 'var(--nv-text-secondary)', margin: '0 0 0.5rem' }}>
                        Peer <strong>"{incomingExtensionGrant.granterDeviceName}"</strong> granted this device a safe period extension until <strong>{new Date(incomingExtensionGrant.newDeadline).toLocaleDateString()}</strong>.
                      </p>
                      <button className="nv-btn nv-btn-sm" onClick={() => setIncomingExtensionGrant(null)}>
                        Dismiss
                      </button>
                    </Card>
                  )}

                  {/* Incoming Extension Prompt from Peer Alert Card */}
                  {incomingExtensionPrompt && (
                    <Card style={{ marginBottom: '1rem', borderColor: 'var(--nv-accent)', background: 'rgba(14, 165, 233, 0.12)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                        <div style={{ fontWeight: 700, color: '#fff', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span>🔔</span>
                          <span>Peer Requested Extension</span>
                        </div>
                        <span className="nv-badge" style={{ background: 'var(--nv-accent)', color: '#fff' }}>{incomingExtensionPrompt.duration}</span>
                      </div>
                      <p style={{ fontSize: '0.75rem', color: 'var(--nv-text-secondary)', margin: '0 0 0.5rem' }}>
                        Peer <strong>"{incomingExtensionPrompt.fromDeviceName}"</strong> requested that this device extend its safe period.
                      </p>
                      <div style={{ display: 'flex', gap: '0.5rem' }}>
                        <button className="nv-btn nv-btn-sm" onClick={() => {
                          onCheckInNow();
                          onRequestSecurityExtension(false);
                          setIncomingExtensionPrompt(null);
                        }}>
                          ✓ Accept &amp; Extend
                        </button>
                        <button className="nv-btn nv-btn-ghost nv-btn-sm" onClick={() => setIncomingExtensionPrompt(null)}>
                          Dismiss
                        </button>
                      </div>
                    </Card>
                  )}

                  {/* Incoming Peer Extension Request Alert Card */}
                  {incomingExtensionRequest && (
                    <Card style={{ marginBottom: '1rem', borderColor: 'var(--nv-primary)', background: 'rgba(16, 185, 129, 0.08)', boxShadow: '0 0 15px rgba(16, 185, 129, 0.2)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                        <div style={{ fontWeight: 700, color: '#fff', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <span>🔔</span>
                          <span>Incoming Extension Request</span>
                        </div>
                        <span className="nv-badge success" style={{ textTransform: 'uppercase' }}>{incomingExtensionRequest.duration}</span>
                      </div>
                      <p style={{ fontSize: '0.75rem', color: 'var(--nv-text-secondary)', margin: '0 0 0.75rem' }}>
                        Device <strong>"{incomingExtensionRequest.deviceName}"</strong> is requesting approval to extend its offline security deadline.
                      </p>
                      <div style={{ display: 'flex', gap: '0.5rem' }}>
                        <button className="nv-btn nv-btn-sm" onClick={onApprovePeerExtension}>
                          ✓ Approve Extension
                        </button>
                        <button className="nv-btn nv-btn-ghost nv-btn-sm" style={{ color: 'var(--nv-danger)' }} onClick={onRejectPeerExtension}>
                          ✕ Decline
                        </button>
                      </div>
                    </Card>
                  )}

                  {/* Pending Local Extension Request Card */}
                  {pendingExtensionRequest && (
                    <Card style={{ marginBottom: '1rem', borderColor: 'var(--nv-accent)', background: 'rgba(14, 165, 233, 0.08)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                        <div style={{ fontWeight: 700, color: '#fff', fontSize: '0.85rem' }}>
                          Awaiting Peer Approval
                        </div>
                        <span className="nv-badge" style={{ background: 'var(--nv-accent)', color: '#fff' }}>{pendingExtensionRequest.duration}</span>
                      </div>
                      <p style={{ fontSize: '0.75rem', color: 'var(--nv-text-secondary)', margin: '0 0 0.75rem' }}>
                        Extension request was broadcasted across NexGrid. Please tap "Approve" on your desktop or secondary paired device.
                      </p>
                      <button className="nv-btn nv-btn-ghost nv-btn-sm" onClick={() => {
                        setPendingExtensionRequest(null);
                        try { localStorage.removeItem('nexvault_pending_extension_request'); } catch {}
                      }}>
                        Dismiss
                      </button>
                    </Card>
                  )}

                  {/* Mobile Security Policy Freedom Card */}
                  <Card style={{ marginBottom: '1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                      <div style={{ fontWeight: 600, color: '#fff', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span>🛡️</span>
                        <span>Device Security Policy</span>
                      </div>
                      <span className="nv-badge success" style={{ textTransform: 'uppercase' }}>
                        {securityPolicy.profile}
                      </span>
                    </div>
                    <p style={{ fontSize: '0.75rem', color: 'var(--nv-muted)', margin: '0 0 0.75rem' }}>
                      Configure policies that fit your mobile workflow. Relaxed policies avoid restrictive auto-locks, permit browser overlay autofill, and enable screen captures.
                    </p>

                    {/* Policy Preset Selector */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.4rem', marginBottom: '0.85rem' }}>
                      <button
                        className={`nv-btn nv-btn-sm ${securityPolicy.profile === 'permissive' ? 'nv-btn-accent' : 'nv-btn-ghost'}`}
                        style={{ fontSize: '0.72rem', padding: '0.4rem 0.2rem', textAlign: 'center', flexDirection: 'column', gap: '2px' }}
                        onClick={() => onUpdateSecurityPolicy({
                          profile: 'permissive',
                          allowBrowserAutofill: true,
                          allowScreenshots: true,
                          keepAutofillOnBackground: true,
                          relaxedOfflineCheckin: true,
                          offlineGraceDays: 90
                        })}
                      >
                        <span style={{ fontWeight: 700 }}>Mobile Freedom</span>
                        <span style={{ fontSize: '0.62rem', opacity: 0.8 }}>90d / Relaxed</span>
                      </button>
                      <button
                        className={`nv-btn nv-btn-sm ${securityPolicy.profile === 'balanced' ? 'nv-btn-accent' : 'nv-btn-ghost'}`}
                        style={{ fontSize: '0.72rem', padding: '0.4rem 0.2rem', textAlign: 'center', flexDirection: 'column', gap: '2px' }}
                        onClick={() => onUpdateSecurityPolicy({
                          profile: 'balanced',
                          allowBrowserAutofill: true,
                          allowScreenshots: true,
                          keepAutofillOnBackground: true,
                          relaxedOfflineCheckin: true,
                          offlineGraceDays: 30
                        })}
                      >
                        <span style={{ fontWeight: 700 }}>Balanced</span>
                        <span style={{ fontSize: '0.62rem', opacity: 0.8 }}>30d (Standard)</span>
                      </button>
                      <button
                        className={`nv-btn nv-btn-sm ${securityPolicy.profile === 'strict' ? 'nv-btn-accent' : 'nv-btn-ghost'}`}
                        style={{ fontSize: '0.72rem', padding: '0.4rem 0.2rem', textAlign: 'center', flexDirection: 'column', gap: '2px' }}
                        onClick={() => onUpdateSecurityPolicy({
                          profile: 'strict',
                          allowBrowserAutofill: true,
                          allowScreenshots: false,
                          keepAutofillOnBackground: false,
                          relaxedOfflineCheckin: false,
                          offlineGraceDays: 1
                        })}
                      >
                        <span style={{ fontWeight: 700 }}>Strict Airgap</span>
                        <span style={{ fontSize: '0.62rem', opacity: 0.8 }}>24h / Block Media</span>
                      </button>
                    </div>

                    {/* Granular Policy Toggles */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', background: 'var(--nv-bg-2)', padding: '0.75rem', borderRadius: 'var(--nv-radius-sm)', border: '1px solid var(--nv-border)' }}>
                      {/* Toggle 1: Browser Autofill & Overlay */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                          <div style={{ fontSize: '0.76rem', fontWeight: 600, color: '#fff' }}>Browser Autofill &amp; Overlay</div>
                          <div style={{ fontSize: '0.68rem', color: 'var(--nv-muted)' }}>Operate floating autofill on Chrome, Brave &amp; Firefox</div>
                        </div>
                        <button
                          className={`nv-btn nv-btn-sm ${securityPolicy.allowBrowserAutofill ? 'nv-btn-accent' : 'nv-btn-ghost'}`}
                          style={{ fontSize: '0.68rem', padding: '0.2rem 0.5rem' }}
                          onClick={() => onUpdateSecurityPolicy({ allowBrowserAutofill: !securityPolicy.allowBrowserAutofill })}
                        >
                          {securityPolicy.allowBrowserAutofill ? 'Allowed' : 'Disabled'}
                        </button>
                      </div>

                      {/* Toggle 2: Allow Screenshots & Screen Capture */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: '0.45rem' }}>
                        <div>
                          <div style={{ fontSize: '0.76rem', fontWeight: 600, color: '#fff' }}>Allow Screenshots &amp; Screen Sharing</div>
                          <div style={{ fontSize: '0.68rem', color: 'var(--nv-muted)' }}>Disable Android FLAG_SECURE window masking</div>
                        </div>
                        <button
                          className={`nv-btn nv-btn-sm ${securityPolicy.allowScreenshots ? 'nv-btn-accent' : 'nv-btn-ghost'}`}
                          style={{ fontSize: '0.68rem', padding: '0.2rem 0.5rem' }}
                          onClick={() => onUpdateSecurityPolicy({ allowScreenshots: !securityPolicy.allowScreenshots })}
                        >
                          {securityPolicy.allowScreenshots ? 'Allowed' : 'Blocked'}
                        </button>
                      </div>

                      {/* Toggle 3: Relaxed Offline Deadline */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: '0.45rem' }}>
                        <div>
                          <div style={{ fontSize: '0.76rem', fontWeight: 600, color: '#fff' }}>Relaxed Offline Deadline ({securityPolicy.offlineGraceDays} Days)</div>
                          <div style={{ fontSize: '0.68rem', color: 'var(--nv-muted)' }}>Prevent accidental 24-hour lockout when traveling</div>
                        </div>
                        <button
                          className={`nv-btn nv-btn-sm ${securityPolicy.relaxedOfflineCheckin ? 'nv-btn-accent' : 'nv-btn-ghost'}`}
                          style={{ fontSize: '0.68rem', padding: '0.2rem 0.5rem' }}
                          onClick={() => onUpdateSecurityPolicy({ relaxedOfflineCheckin: !securityPolicy.relaxedOfflineCheckin })}
                        >
                          {securityPolicy.relaxedOfflineCheckin ? 'Active' : '24h Timer'}
                        </button>
                      </div>

                      {/* Toggle 4: Keep Keystore Primed */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: '0.45rem' }}>
                        <div>
                          <div style={{ fontSize: '0.76rem', fontWeight: 600, color: '#fff' }}>Keep Native Keystore Primed</div>
                          <div style={{ fontSize: '0.68rem', color: 'var(--nv-muted)' }}>Retain hardware keystore cache for seamless autofill</div>
                        </div>
                        <button
                          className={`nv-btn nv-btn-sm ${securityPolicy.keepAutofillOnBackground ? 'nv-btn-accent' : 'nv-btn-ghost'}`}
                          style={{ fontSize: '0.68rem', padding: '0.2rem 0.5rem' }}
                          onClick={() => onUpdateSecurityPolicy({ keepAutofillOnBackground: !securityPolicy.keepAutofillOnBackground })}
                        >
                          {securityPolicy.keepAutofillOnBackground ? 'Active' : 'Purge'}
                        </button>
                      </div>
                    </div>
                  </Card>

                  {/* Dead Man's Switch Card */}
                  <Card style={{ marginBottom: '1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                      <div style={{ fontWeight: 600, color: '#fff' }}>Dead Man's Switch &amp; Security Window</div>
                      <span className={`nv-badge ${securityDeadlineStatus?.timerPaused ? 'success' : (securityDeadlineStatus?.meshEnrolled ? 'warning' : 'success')}`}>
                        {securityDeadlineStatus?.timerPaused
                          ? 'Mesh Connected · Paused'
                          : securityDeadlineStatus?.meshEnrolled
                            ? 'Isolated · Timer Running'
                            : 'Single Device · Manual'}
                      </span>
                    </div>
                    <p style={{ fontSize: '0.75rem', color: 'var(--nv-muted)', margin: '0 0 0.75rem' }}>
                      {securityDeadlineStatus?.meshEnrolled
                        ? 'Enrolled in an active mesh: the timer stays paused whenever your devices can reach each other and only counts down when isolated. You cannot leave the mesh or self-extend offline.'
                        : 'Single-device standalone mode: extend your local security window manually, or pair another device to enable mesh protection.'}
                    </p>
                    <div style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '0.75rem',
                      marginBottom: '0.85rem',
                      padding: '0.75rem 0.85rem',
                      background: 'var(--nv-bg-2)',
                      borderRadius: 'var(--nv-radius-sm)',
                      border: '1px solid var(--nv-border)'
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                        <div style={{ fontSize: '1.4rem' }}>{securityDeadlineStatus?.timerPaused ? '🟢' : '⏳'}</div>
                        <div>
                          <div style={{ fontSize: '0.65rem', color: 'var(--nv-muted)', textTransform: 'uppercase' }}>
                            {securityDeadlineStatus?.timerPaused ? 'Mesh Isolation Timer' : 'Security Window Remaining'}
                          </div>
                          <div style={{ fontSize: '1.1rem', fontWeight: 700, color: 'var(--nv-primary)', fontFamily: 'var(--nv-font-mono)' }}>
                            {securityDeadlineStatus?.timerPaused
                              ? 'Paused (Peers Online)'
                              : formatRemainingCountdown(securityDeadlineStatus?.remainingSeconds)}
                          </div>
                          <div style={{ fontSize: '0.65rem', color: 'var(--nv-muted)' }}>
                            {securityDeadlineStatus?.timerPaused
                              ? 'Timer starts only when paired devices cannot reach each other'
                              : `Deadline: ${securityDeadlineStatus?.deadline ? new Date(securityDeadlineStatus.deadline).toLocaleDateString() : 'Calculating...'}`}
                          </div>
                        </div>
                      </div>
                      {securityDeadlineStatus?.meshEnrolled ? (
                        <span className="nv-badge" style={{ fontSize: '0.64rem', whiteSpace: 'nowrap' }}>
                          🔒 Mesh-Locked
                        </span>
                      ) : (
                        <button className="nv-btn nv-btn-sm" onClick={onCheckInNow} title="Reset standalone window">
                          Check In
                        </button>
                      )}
                    </div>

                    {/* Mesh Extension Controls */}
                    <div style={{ padding: '0.75rem', background: 'var(--nv-surface-2)', borderRadius: 'var(--nv-radius-sm)', border: '1px solid var(--nv-border)' }}>
                      <div style={{ fontWeight: 600, fontSize: '0.8rem', color: '#fff', marginBottom: '0.25rem' }}>Request Offline Window Extension</div>
                      <p style={{ fontSize: '0.7rem', color: 'var(--nv-muted)', margin: '0 0 0.65rem' }}>
                        {securityDeadlineStatus?.meshEnrolled
                          ? 'Planning to go offline? Ask another paired mesh peer to approve an extension before disconnecting.'
                          : 'Standalone device: choose a duration and extend manually, or pair a mesh peer.'}
                      </p>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
                        {(['1week', '1month', '3months'] as const).map(d => (
                          <button
                            key={d}
                            className={`nv-btn nv-btn-sm ${selectedExtension === d ? 'nv-btn-accent' : 'nv-btn-ghost'}`}
                            onClick={() => setSelectedExtension(d)}
                            style={{ fontSize: '0.72rem', padding: '0.35rem 0.65rem' }}
                          >
                            {d === '1week' ? '1 Week' : d === '1month' ? '1 Month' : '3 Months (Quorum)'}
                          </button>
                        ))}
                      </div>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <button className="nv-btn nv-btn-accent nv-btn-sm" onClick={() => onRequestSecurityExtension(false)}>
                          🌐 Request Mesh Peer Approval
                        </button>
                        {!securityDeadlineStatus?.meshEnrolled && (
                          <button className="nv-btn nv-btn-ghost nv-btn-sm" onClick={() => onRequestSecurityExtension(true)} title="Single device manual extension">
                            Standalone Grace
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Grant Peer Extension Directly From Mobile */}
                    <div style={{ marginTop: '0.75rem', padding: '0.75rem', background: 'rgba(16, 185, 129, 0.06)', borderRadius: 'var(--nv-radius-sm)', border: '1px solid rgba(16, 185, 129, 0.25)' }}>
                      <div style={{ fontWeight: 600, fontSize: '0.8rem', color: '#fff', marginBottom: '0.25rem', display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <span className="nv-pulse-dot" style={{ width: '6px', height: '6px' }} />
                        <span>Grant Safe Period to Peer Device</span>
                      </div>
                      <p style={{ fontSize: '0.7rem', color: 'var(--nv-text-secondary)', margin: '0 0 0.5rem' }}>
                        Extend the safe operating window of another device in your mesh without requiring that device to initiate it.
                      </p>
                      {trustedDevices.length === 0 ? (
                        <div style={{ fontSize: '0.7rem', color: 'var(--nv-muted)' }}>No paired peers enrolled yet. Pair a peer in the Mesh tab first.</div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                          {trustedDevices.map(d => (
                            <div key={d.deviceId} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.35rem 0.5rem', background: 'var(--nv-bg-2)', borderRadius: 'var(--nv-radius-sm)', fontSize: '0.72rem' }}>
                              <span style={{ fontWeight: 600, color: '#fff' }}>{d.deviceName || 'Peer Node'}</span>
                              <div style={{ display: 'flex', gap: '0.25rem' }}>
                                <button className="nv-btn nv-btn-sm" style={{ fontSize: '0.65rem', padding: '0.2rem 0.45rem' }} onClick={() => onGrantPeerExtension(d.deviceId, '1week')}>
                                  +1 Week
                                </button>
                                <button className="nv-btn nv-btn-ghost nv-btn-sm" style={{ fontSize: '0.65rem', padding: '0.2rem 0.45rem' }} onClick={() => onGrantPeerExtension(d.deviceId, '1month')}>
                                  +1 Month
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </Card>

                  {/* Cryptographic Protection Card */}
                  <Card style={{ marginBottom: '1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                      <div style={{ fontWeight: 600, color: '#fff' }}>Cryptographic Memory Shield</div>
                      <span className="nv-badge success">Active</span>
                    </div>
                    <p style={{ fontSize: '0.75rem', color: 'var(--nv-muted)', margin: '0 0 0.5rem' }}>
                      Hardware-backed Android KeyStore AES-256-GCM encryption. Keys are evicted and zeroed upon auto-lock or app backgrounding. Android FLAG_SECURE blocks screenshots.
                    </p>
                  </Card>

                  {/* Danger Zone: Emergency Reset */}
                  <Card style={{ borderColor: 'rgba(229, 72, 77, 0.35)', background: 'rgba(229, 72, 77, 0.04)' }}>
                    <div style={{ fontWeight: 600, color: 'var(--nv-danger)', marginBottom: '0.35rem' }}>
                      Emergency Vault Reset
                    </div>
                    <p style={{ fontSize: '0.75rem', color: 'var(--nv-muted)', margin: '0 0 0.75rem' }}>
                      Self-destruct protocol: Immediately purges all credentials, 2FA tokens, Android hardware keystore autofill cache, and local encryption keys from this device.
                    </p>
                    <button className="nv-btn nv-btn-danger nv-btn-sm" onClick={onEmergencyNuke}>
                      Initiate Emergency Reset
                    </button>
                  </Card>
                </div>
              )}

              {/* PAGE 5: SETTINGS */}
              {activeTab === 'settings' && (
                <div>
                  {/* Sub-tab switcher */}
                  <div style={{ display: 'flex', gap: '0.4rem', marginBottom: '1rem' }}>
                    <button
                      type="button"
                      className="nv-btn nv-btn-sm"
                      style={{
                        flex: 1,
                        background: 'var(--nv-primary)',
                        color: '#07090e',
                        fontWeight: 600,
                        border: '1px solid var(--nv-primary)'
                      }}
                      onClick={() => setActiveTab('settings')}
                    >
                      Preferences &amp; Autofill
                    </button>
                    <button
                      type="button"
                      className="nv-btn nv-btn-sm"
                      style={{
                        flex: 1,
                        background: 'var(--nv-surface)',
                        color: '#fff',
                        fontWeight: 600,
                        border: '1px solid var(--nv-border)'
                      }}
                      onClick={() => setActiveTab('security')}
                    >
                      Security Safeguards
                    </button>
                  </div>
                  {/* The 1Password Autofill Engine Card */}
                  <Card style={{ marginBottom: '1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                      <div style={{ fontWeight: 600, color: '#fff' }}>
                        Mobile Autofill (The 1Password Method)
                      </div>
                      <span className={`nv-badge ${sysAutofillEnabled ? 'success' : 'warning'}`}>
                        {sysAutofillEnabled ? 'Framework Active' : 'Setup Required'}
                      </span>
                    </div>
                    <p style={{ fontSize: '0.75rem', color: 'var(--nv-muted)', margin: '0 0 0.75rem' }}>
                      Uses the official Android Autofill Framework with inline keyboard suggestions (Gboard, Samsung Keyboard, SwiftKey). No accessibility service or restricted setting errors required!
                    </p>

                    {/* Step 1: Android System Autofill Service */}
                    <div style={{ background: 'var(--nv-bg-2)', padding: '0.75rem', borderRadius: 'var(--nv-radius-sm)', border: '1px solid var(--nv-border)', marginBottom: '0.75rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                        <div style={{ fontSize: '0.78rem', fontWeight: 600, color: '#fff' }}>1. System Autofill Provider:</div>
                        <span className={`nv-badge ${sysAutofillEnabled ? 'success' : 'warning'}`}>
                          {sysAutofillEnabled ? '✓ Enabled' : 'Not Set'}
                        </span>
                      </div>
                      <p style={{ fontSize: '0.72rem', color: 'var(--nv-text-secondary)', margin: '0 0 0.5rem', lineHeight: '1.45' }}>
                        Powers inline autofill chips directly above your keyboard and in app dropdowns across all native Android applications.
                      </p>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <button className="nv-btn nv-btn-ghost nv-btn-sm" onClick={openAutofillSettings}>
                          Set as Autofill Service
                        </button>
                        <button className="nv-btn nv-btn-ghost nv-btn-sm" onClick={async () => {
                          try {
                            await mergeNativeAutofillCredentials();
                            const st = (window as any).nexVault?.loadVault?.();
                            if (st) {
                              syncAutofillCredentials(st);
                              showToast(`Synced ${st.passwords?.length || 0} credentials with Android Autofill!`);
                            } else {
                              showToast('Please unlock your vault first to sync credentials.');
                            }
                          } catch {
                            showToast('Error syncing with Android keystore.');
                          }
                        }}>
                          🔄 Sync Keystore
                        </button>
                      </div>
                    </div>

                    {/* Step 2: Google Chrome Integration (1Password Handshake) */}
                    <div style={{ background: 'var(--nv-bg-2)', padding: '0.75rem', borderRadius: 'var(--nv-radius-sm)', border: '1px solid var(--nv-border)', marginBottom: '0.75rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                        <div style={{ fontSize: '0.78rem', fontWeight: 600, color: '#fff' }}>2. Google Chrome 3rd-Party Handshake:</div>
                        <span className="nv-badge" style={{ background: 'var(--nv-accent)', color: '#fff' }}>1Password Method</span>
                      </div>
                      <p style={{ fontSize: '0.72rem', color: 'var(--nv-text-secondary)', margin: '0 0 0.5rem', lineHeight: '1.45' }}>
                        Like 1Password, Google Chrome requires enabling third-party password managers in its internal settings:
                      </p>
                      <ol style={{ fontSize: '0.72rem', color: 'var(--nv-text-secondary)', margin: '0 0 0.65rem', paddingLeft: '1.2rem', lineHeight: '1.5' }}>
                        <li>Tap <strong>"Open Google Chrome"</strong> below.</li>
                        <li>In Chrome, tap the <strong>three dots (⋮)</strong> top-right &gt; <strong>Settings</strong>.</li>
                        <li>Tap <strong>"Autofill services"</strong> and select <strong>"Autofill using another service"</strong>.</li>
                        <li>Tap <strong>"Restart Chrome"</strong> to apply.</li>
                      </ol>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <button className="nv-btn nv-btn-ghost nv-btn-sm" onClick={openChrome}>
                          Open Google Chrome
                        </button>
                        <button className="nv-btn nv-btn-ghost nv-btn-sm" onClick={() => {
                          if (navigator?.clipboard) {
                            navigator.clipboard.writeText('chrome://flags#enable-autofill-virtual-view-structure');
                            showToast('Copied Chrome flag URL to clipboard');
                          }
                        }}>
                          Copy Flag URL
                        </button>
                      </div>
                    </div>

                    {/* Step 3: Other Browsers Notice */}
                    <div style={{ background: 'rgba(255, 255, 255, 0.03)', padding: '0.65rem', borderRadius: 'var(--nv-radius-sm)', border: '1px solid var(--nv-border)', marginBottom: '0.75rem' }}>
                      <div style={{ fontSize: '0.74rem', fontWeight: 600, color: 'var(--nv-text)', marginBottom: '0.2rem' }}>
                        Other Browsers &amp; Native Apps:
                      </div>
                      <p style={{ fontSize: '0.70rem', color: 'var(--nv-text-secondary)', margin: 0, lineHeight: '1.4' }}>
                        Firefox, Brave, Microsoft Edge, Opera, Samsung Internet, and all native apps support NexVault out of the box with zero extra setup.
                      </p>
                    </div>

                    {/* Step 4: Optional Floating Pill Overlay */}
                    <details style={{ fontSize: '0.74rem', color: 'var(--nv-muted)' }}>
                      <summary style={{ cursor: 'pointer', fontWeight: 600, color: '#fff', padding: '0.3rem 0' }}>
                        Optional: Floating Screen Overlay (Legacy WebViews)
                      </summary>
                      <div style={{ marginTop: '0.5rem', padding: '0.65rem', background: 'var(--nv-bg-2)', borderRadius: 'var(--nv-radius-sm)', border: '1px solid var(--nv-border)' }}>
                        <p style={{ fontSize: '0.70rem', color: 'var(--nv-text-secondary)', margin: '0 0 0.5rem', lineHeight: '1.4' }}>
                          If an obscure app or webview does not support Android Autofill, you can optionally enable the floating pill overlay.
                        </p>
                        <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                          <button className="nv-btn nv-btn-ghost nv-btn-sm" onClick={async () => {
                            await openAccessibilitySettings();
                            showToast('Enable "NexVault Autofill Overlay" under Downloaded Apps');
                          }}>
                            {a11yEnabled ? 'Configure Overlay' : 'Enable Overlay in Accessibility'}
                          </button>
                          <button className="nv-btn nv-btn-ghost nv-btn-sm" onClick={() => setShowRestrictedGuide(true)}>
                            Fix Restricted Setting
                          </button>
                        </div>
                      </div>
                    </details>
                  </Card>

                  {/* Background Mesh Sync Daemon Card */}
                  <Card style={{ marginBottom: '1rem', borderColor: daemonRunning ? 'rgba(16, 185, 129, 0.4)' : 'var(--nv-border)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginBottom: '0.45rem' }}>
                      <div>
                        <div style={{ fontWeight: 600, color: '#fff', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                          <span>⚡</span>
                          <span>Always-On Mesh Sync Daemon</span>
                        </div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--nv-muted)', marginTop: '2px' }}>
                          Stays active in your notification panel watching for encrypted vault sync (stops cleanly on Force Stop / Lock).
                        </div>
                      </div>
                      <label className="nv-switch" title="Toggle Background Mesh Daemon">
                        <input
                          type="checkbox"
                          checked={daemonEnabled}
                          onChange={e => onToggleBackgroundDaemon(e.target.checked)}
                        />
                        <span className="nv-switch-slider" />
                      </label>
                    </div>
                    <div className="nv-daemon-notif-preview" style={{ marginTop: '0.5rem' }}>
                      <div className="nv-daemon-notif-top">
                        <span style={{ fontWeight: 700, color: '#f8fafc', fontSize: '0.76rem' }}>NextVault Mesh Sync</span>
                        <span className={`nv-badge ${daemonRunning ? 'success' : ''}`} style={{ fontSize: '0.58rem', padding: '1px 7px' }}>
                          {daemonRunning ? (relayConnected ? 'LIVE' : 'ACTIVE') : (daemonEnabled ? 'STARTING' : 'OFF')}
                        </span>
                      </div>
                      <div className="nv-daemon-notif-slogan">“{DAEMON_SLOGAN}”</div>
                      <div className="nv-daemon-notif-meta">
                        {!daemonEnabled
                          ? '○ Daemon turned off'
                          : relayConnected && meshPeers.filter(p => p.online).length > 0
                            ? `● Watching your mesh · ${meshPeers.filter(p => p.online).length} peer(s) synced live`
                            : relayConnected
                              ? '● Always-on sync active · Listening for your devices'
                              : '● Sync daemon active · Waiting to reconnect to mesh'}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '0.45rem', marginTop: '0.6rem', flexWrap: 'wrap' }}>
                      <button
                        className={`nv-btn nv-btn-sm ${daemonNotifPerm ? 'nv-btn-ghost' : 'nv-btn-accent'}`}
                        style={{ flex: 1, fontSize: '0.7rem' }}
                        onClick={daemonNotifPerm ? openDaemonNotificationSettings : onGrantDaemonNotifPermission}
                      >
                        {daemonNotifPerm ? '✓ Notifications Allowed' : 'Allow Notifications'}
                      </button>
                      <button
                        className={`nv-btn nv-btn-sm ${daemonBatteryOk ? 'nv-btn-ghost' : 'nv-btn-accent'}`}
                        style={{ flex: 1, fontSize: '0.7rem' }}
                        onClick={onGrantDaemonBatteryExemption}
                      >
                        {daemonBatteryOk ? '✓ Battery Unrestricted' : 'Unrestricted Battery'}
                      </button>
                    </div>
                  </Card>

                  {/* Inactivity Auto-Lock Setting Card */}
                  <Card style={{ marginBottom: '1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                      <div style={{ fontWeight: 600, color: '#fff' }}>Inactivity Auto-Lock</div>
                      <span className="nv-badge success">
                        {autoLockMinutes === 'never' ? 'Disabled' : `${autoLockMinutes} Min`}
                      </span>
                    </div>
                    <p style={{ fontSize: '0.75rem', color: 'var(--nv-muted)', margin: '0 0 0.75rem' }}>
                      Lock mobile vault and purge decryption keys from memory when device is idle.
                    </p>
                    <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                      <label className="nv-label" style={{ marginBottom: 0, fontSize: '0.75rem' }}>Timeout:</label>
                      <select
                        className="nv-input"
                        style={{ maxWidth: '160px', padding: '0.4rem 0.6rem', fontSize: '0.8rem' }}
                        value={String(autoLockMinutes)}
                        onChange={e => onChangeAutoLock(e.target.value)}
                      >
                        <option value="1">1 Minute</option>
                        <option value="2">2 Minutes</option>
                        <option value="5">5 Minutes</option>
                        <option value="15">15 Minutes</option>
                        <option value="30">30 Minutes</option>
                        <option value="never">Never (Disabled)</option>
                      </select>
                    </div>
                  </Card>

                  {/* Data & Migration Card */}
                  <Card style={{ marginBottom: '1rem' }}>
                    <div style={{ fontWeight: 600, color: '#fff', marginBottom: '0.35rem' }}>Data &amp; Migration</div>
                    <p style={{ fontSize: '0.75rem', color: 'var(--nv-muted)', margin: '0 0 0.75rem' }}>
                      Bulk import passwords and 2FA accounts from Chrome, Bitwarden, 1Password, or standard CSV/JSON files.
                    </p>
                    <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                      <button className="nv-btn nv-btn-accent nv-btn-sm" onClick={() => setImportModalType('all')}>
                        📥 Bulk Import Credentials &amp; 2FA
                      </button>
                      <button className="nv-btn nv-btn-ghost nv-btn-sm" style={{ color: 'var(--nv-danger)', borderColor: 'rgba(239, 68, 68, 0.3)' }} onClick={onDeleteAllEverything}>
                        🗑 Delete All Vault Items
                      </button>
                    </div>
                  </Card>

                  {/* Application Updates Card */}
                  <Card style={{ marginBottom: '1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                      <div style={{ fontWeight: 600, color: '#fff' }}>Application Updates</div>
                      <span className="nv-badge">v{CURRENT_VERSION}</span>
                    </div>
                    <p style={{ fontSize: '0.75rem', color: 'var(--nv-muted)', margin: '0 0 0.75rem' }}>
                      Check GitHub releases for seamless in-place APK updates.
                    </p>
                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <button className="nv-btn nv-btn-ghost nv-btn-sm" onClick={() => checkMobileUpdates(true)}>
                        Check for Updates
                      </button>
                      {updateInfo && updateInfo.hasUpdate && (
                        <>
                          <button
                            className="nv-btn nv-btn-accent nv-btn-sm"
                            disabled={isUpdating}
                            onClick={onApplyMobileUpdate}
                          >
                            {isUpdating
                              ? (updateProgress !== null && updateProgress > 0 ? `Downloading ${updateProgress}%...` : 'Verifying...')
                              : `Install v${updateInfo.latestVersion}`}
                          </button>
                          <button
                            className="nv-btn nv-btn-ghost nv-btn-sm"
                            onClick={onDownloadApkInBrowser}
                            title="Directly download the APK file in browser"
                          >
                            Browser Download
                          </button>
                        </>
                      )}
                    </div>
                  </Card>

                  {/* Vault Identity & Token Card */}
                  <Card style={{ marginBottom: '1rem' }}>
                    <div style={{ fontWeight: 600, color: '#fff', marginBottom: '0.35rem' }}>Vault Identity &amp; Token</div>
                    <p style={{ fontSize: '0.75rem', color: 'var(--nv-muted)', margin: '0 0 0.75rem' }}>
                      Your cryptographically signed identity token.
                    </p>
                    {tokenJson ? (
                      <>
                        <textarea
                          className="nv-textarea nv-mono"
                          rows={4}
                          readOnly
                          value={tokenJson}
                          style={{ fontSize: '0.72rem', marginBottom: '0.5rem' }}
                        />
                        <button className="nv-btn nv-btn-ghost nv-btn-sm" onClick={copyBootstrapToken}>
                          Copy Token JSON
                        </button>
                      </>
                    ) : (
                      <p style={{ fontSize: '0.75rem', color: 'var(--nv-muted)' }}>No token loaded in memory.</p>
                    )}
                  </Card>

                  {/* Session Card */}
                  <Card style={{ borderColor: 'rgba(255, 255, 255, 0.1)' }}>
                    <div style={{ fontWeight: 600, color: '#fff', marginBottom: '0.35rem' }}>Session</div>
                    <p style={{ fontSize: '0.75rem', color: 'var(--nv-muted)', margin: '0 0 0.75rem' }}>
                      Lock your vault to encrypt passwords and keys in memory.
                    </p>
                    <button className="nv-btn nv-btn-ghost nv-btn-sm" onClick={onLockVault}>
                      Lock Vault Now
                    </button>
                  </Card>
                </div>
              )}
            </>
          )}
        </main>

        {/* Global Toast */}
        {toastMsg && (
          <div className="nv-toast">
            {toastMsg}
          </div>
        )}

        {/* Bitdefender Mobile Bottom Navigation Bar (Visible when unlocked) */}
        {unlocked && (
          <nav className="nv-bottom-nav">
            <button
              className={`nv-nav-button ${activeTab === 'dashboard' ? 'active' : ''}`}
              onClick={() => setActiveTab('dashboard')}
            >
              <div className="nav-icon-container">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/></svg>
              </div>
              <span>Dashboard</span>
            </button>
            <button
              className={`nv-nav-button ${activeTab === 'protection' ? 'active' : ''}`}
              onClick={() => setActiveTab('protection')}
            >
              <div className="nav-icon-container">
                <Shield size={20} />
              </div>
              <span>Protection</span>
            </button>
            <button
              className={`nv-nav-button ${activeTab === 'vault' || activeTab === 'otp' ? 'active' : ''}`}
              onClick={() => setActiveTab('vault')}
            >
              <div className="nav-icon-container">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m21 2-2 2m-1.5 1.5L16 7l-1.5-1.5M16 7l-4 4m0 0a5.5 5.5 0 1 1-7.78 7.78 5.5 5.5 0 0 1 7.78-7.78Z"/></svg>
              </div>
              <span>Vault</span>
            </button>
            <button
              className={`nv-nav-button ${activeTab === 'grid' ? 'active' : ''}`}
              onClick={() => setActiveTab('grid')}
            >
              <div className="nav-icon-container">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="6" height="6" x="9" y="2" rx="1"/><rect width="6" height="6" x="2" y="16" rx="1"/><rect width="6" height="6" x="16" y="16" rx="1"/><path d="M12 8v4m0 0H5v4m7-4h7v4"/></svg>
              </div>
              <span>Mesh</span>
            </button>
            <button
              className={`nv-nav-button ${activeTab === 'settings' || activeTab === 'security' ? 'active' : ''}`}
              onClick={() => setActiveTab('settings')}
            >
              <div className="nav-icon-container">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
                {incomingExtensionRequest && (
                  <span style={{ position: 'absolute', top: 3, right: 12, width: 7, height: 7, borderRadius: '50%', background: 'var(--nv-safe-bright)', boxShadow: '0 0 8px var(--nv-safe)' }} />
                )}
              </div>
              <span>More</span>
            </button>
          </nav>
        )}

        {/* QR Scanner Modal */}
        {isScanningQr && (
          <QrScannerModal
            onClose={() => setIsScanningQr(false)}
            onDetected={onQrCodeDetected}
            showToast={showToast}
          />
        )}

        {/* Bulk Import Modal */}
        {importModalType && (
          <BulkImportModal
            type={importModalType}
            onClose={() => setImportModalType(null)}
            showToast={showToast}
            onImportDone={() => {
              refreshVault(false);
              refreshOTPs(false);
            }}
          />
        )}

        {/* Android 13/14+ Restricted Settings Unlock Modal */}
        {showRestrictedGuide && (
          <RestrictedSettingsGuideModal
            onClose={() => setShowRestrictedGuide(false)}
            showToast={showToast}
            diagStatus={diagStatus}
          />
        )}

        {/* Material 3 Floating Action Button (FAB) */}
        {unlocked && activeTab === 'vault' && (
          <button
            type="button"
            className="nv-fab"
            onClick={() => setShowSpeedDial(true)}
            title="Add to Vault"
          >
            <span style={{ fontSize: '1.6rem', lineHeight: 1, fontWeight: 700 }}>
              +
            </span>
          </button>
        )}

        {/* Speed Dial Menu */}
        <SpeedDialMenu
          isOpen={showSpeedDial}
          onClose={() => setShowSpeedDial(false)}
          onAddLogin={() => {
            setEditingVaultService(null);
            setService('');
            setVaultUsername('');
            setCredential('');
            setShowAddVault(true);
          }}
          onAdd2FA={() => {
            setEditingOtpService(null);
            setOtpService('');
            setOtpAccount('');
            setOtpSecret('');
            setOtpDigits(6);
            setOtpPeriod(30);
            setOtpAlgorithm('SHA1');
            setShowAddOtp(true);
          }}
          onScanQr={() => setIsScanningQr(true)}
          onSync={() => { refreshVault(true); refreshOTPs(true); }}
        />

        {/* Add / Edit Login Credential Modal */}
        <AddCredentialModal
          isOpen={showAddVault}
          onClose={() => setShowAddVault(false)}
          editingService={editingVaultService}
          service={service}
          setService={setService}
          username={vaultUsername}
          setUsername={setVaultUsername}
          password={credential}
          setPassword={setCredential}
          onGeneratePassword={generateMobilePassword}
          onSave={onSavePassword}
          getPasswordScore={getPasswordScore}
        />

        {/* Add / Edit 2FA Authenticator Modal */}
        <AddOtpModal
          isOpen={showAddOtp}
          onClose={() => setShowAddOtp(false)}
          editingService={editingOtpService}
          service={otpService}
          setService={setOtpService}
          account={otpAccount}
          setAccount={setOtpAccount}
          secret={otpSecret}
          setSecret={setOtpSecret}
          digits={otpDigits}
          setDigits={setOtpDigits}
          period={otpPeriod}
          setPeriod={setOtpPeriod}
          algorithm={otpAlgorithm}
          setAlgorithm={setOtpAlgorithm}
          onSave={onSaveOTP}
          onOpenScanner={() => setIsScanningQr(true)}
          onFileSelect={handleQrFileSelect}
          showToast={showToast}
        />

      </div>
    </div>
  );
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <MobileErrorBoundary>
      <App />
    </MobileErrorBoundary>
  );
}

export default App;
