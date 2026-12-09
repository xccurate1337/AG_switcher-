import {
  VpnGuardStatus,
  VpnGuardState,
  VpnGuardSettings,
  VpnNetworkInterface,
  VpnEndpointCheck,
} from '../../shared/types';
import os from 'node:os';
import net from 'node:net';
import tls from 'node:tls';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import http from 'node:http';
import https from 'node:https';
import { SettingsService, DEFAULT_VPN_GUARD_SETTINGS } from './SettingsService';
import { LoggerService } from './LoggerService';
import { AntigravityService } from './AntigravityService';

const execFileAsync = promisify(execFile);

const NON_VPN_ADAPTER_PATTERN =
  /(hyper-v|vethernet|vmware|virtualbox|vbox|wsl|docker|loopback|bluetooth|npcap|teredo|isatap|6to4|km-test|wi-fi direct|wan miniport|kernel debug|microsoft virtual)/i;

const TUNNEL_PATTERN =
  /(happ|xray|v2ray|v2raytun|sota|сота|sing-?box|sing-?tun|wireguard|amnezia|awg|wintun|openvpn|tailscale|clash|mihomo|flclash|hiddify|nekoray|nekobox|karing|throne|outline|shadowsocks|vless|trojan|warp|cloudflare|proton|mullvad|nord|surfshark|utun|tunnel|(?:^|[\s_\-.])(tun\d*|tap\d*|wg\d*|vpn)(?:$|[\s_\-.]))/i;

const ADAPTER_META_CACHE_TTL_MS = 60_000;

interface WindowsAdapterMeta {
  name: string;
  description: string;
  ifIndex: number;
  isVirtual: boolean;
  isHardware: boolean;
  hasDefaultRoute: boolean;
  routeMetric?: number;
}

interface ParsedSystemProxy {
  host: string;
  port: number;
  protocol: 'http' | 'socks';
  rawServer: string;
}

export type InterfaceInspectorFn = () => Promise<VpnNetworkInterface[]>;
export type EndpointCheckerFn = (url: string, timeoutMs?: number) => Promise<VpnEndpointCheck>;

/**
 * VpnGuardService
 * Monitors any active VPN tunnel (Happ, v2RayTun, Sota VPN, WireGuard, AmneziaWG,
 * Wintun/Sing-box, OpenVPN, etc.) or active local Windows System Proxy, plus actual
 * endpoint reachability. Distinguishes transient instability from real VPN loss,
 * blocks account switches on loss, and triggers graceful Antigravity shutdown.
 */
export class VpnGuardService {
  private settingsService: SettingsService;
  private loggerService?: LoggerService;
  private antigravityService?: AntigravityService;

  private timer: NodeJS.Timeout | null = null;
  private interfaceWatchTimer: NodeJS.Timeout | null = null;
  private currentIntervalSec = DEFAULT_VPN_GUARD_SETTINGS.checkIntervalSec;
  private isChecking = false;
  private isWatchdogProbingProxy = false;
  private lossHandledForCurrentEpisode = false;

  private activeConnectionKind: 'tunnel' | 'proxy' | null = null;
  private activeProxyEndpoint: { host: string; port: number } | null = null;
  private lastInterfaceSignature = '';

  private adapterMetaCache: Map<string, WindowsAdapterMeta> = new Map();
  private adapterMetaSignature = '';
  private adapterMetaUpdatedAt = 0;

  private inspectInterfacesFn: InterfaceInspectorFn;
  private checkEndpointFn: EndpointCheckerFn;
  private hasCustomEndpointChecker: boolean;
  private onStatusChangeListeners: Array<(status: VpnGuardStatus) => void> = [];

  private status: VpnGuardStatus = {
    state: 'unknown',
    stateLabel: 'Инициализация проверки...',
    enabled: true,
    activeInterface: null,
    availableInterfaces: [],
    endpointChecks: [],
    consecutiveFailures: 0,
    failureThreshold: DEFAULT_VPN_GUARD_SETTINGS.failureThreshold,
    lastCheckedAt: null,
    lastSuccessfulCheckAt: null,
    accountSwitchBlocked: false,
    vpnLostAlert: false,
    manualCloseRequired: false,
    recoveredAwaitingConfirmation: false,
  };

  constructor(deps: {
    settingsService: SettingsService;
    loggerService?: LoggerService;
    antigravityService?: AntigravityService;
    inspectInterfacesFn?: InterfaceInspectorFn;
    checkEndpointFn?: EndpointCheckerFn;
  }) {
    this.settingsService = deps.settingsService;
    this.loggerService = deps.loggerService;
    this.antigravityService = deps.antigravityService;
    this.inspectInterfacesFn = deps.inspectInterfacesFn ?? (() => this.defaultInspectInterfaces());
    this.hasCustomEndpointChecker = Boolean(deps.checkEndpointFn);
    this.checkEndpointFn = deps.checkEndpointFn ?? ((url, ms) => this.defaultCheckEndpoint(url, ms));
  }

  public onStatusChanged(listener: (status: VpnGuardStatus) => void): () => void {
    this.onStatusChangeListeners.push(listener);
    return () => {
      this.onStatusChangeListeners = this.onStatusChangeListeners.filter((l) => l !== listener);
    };
  }

  private emitStatus(): void {
    const snapshot = this.getStatusSync();
    for (const listener of this.onStatusChangeListeners) {
      try {
        listener(snapshot);
      } catch {
        // ignore listener errors
      }
    }
  }

  private logSafe(
    level: 'info' | 'warn' | 'error' | 'debug',
    message: string,
    details?: Record<string, unknown>
  ): void {
    this.loggerService?.log(level, 'VpnGuardService', message, details);
  }

  private async getVpnSettings(): Promise<VpnGuardSettings> {
    const all = await this.settingsService.getSettings();
    return all.vpnGuard ?? { ...DEFAULT_VPN_GUARD_SETTINGS };
  }

  private getNonInternalInterfaceNames(): string[] {
    const netIfaces = os.networkInterfaces();
    const names: string[] = [];
    for (const [name, addrs] of Object.entries(netIfaces)) {
      if (!addrs || addrs.length === 0) continue;
      if (addrs.some((a) => !a.internal)) {
        names.push(name);
      }
    }
    return names;
  }

  private classifyAdapterAsTunnel(
    name: string,
    description: string,
    meta?: WindowsAdapterMeta
  ): boolean {
    if (NON_VPN_ADAPTER_PATTERN.test(name) || NON_VPN_ADAPTER_PATTERN.test(description)) {
      return false;
    }

    if (TUNNEL_PATTERN.test(name) || TUNNEL_PATTERN.test(description)) {
      return true;
    }

    // Fallback for custom VPN clients/configs with arbitrary adapter & driver names:
    // if Windows reports a non-hardware virtual adapter with an active default/split-default route,
    // treat it as a VPN tunnel.
    if (meta && (meta.isVirtual || !meta.isHardware) && meta.hasDefaultRoute) {
      return true;
    }

    return false;
  }

  /**
   * Refreshes Windows adapter descriptions, virtual/hardware flags, and default routes.
   * Only invoked when the set of active OS interfaces changes or cache expires.
   */
  private async refreshWindowsAdapterMeta(signature: string): Promise<void> {
    if (process.platform !== 'win32') {
      return;
    }

    const psScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'

$adapters = @(Get-NetAdapter | Where-Object { $_.Status -eq 'Up' } | ForEach-Object {
  [pscustomobject]@{
    name = [string]$_.Name
    description = [string]$_.InterfaceDescription
    ifIndex = [int]$_.ifIndex
    isVirtual = [bool]$_.Virtual
    isHardware = [bool]$_.HardwareInterface
  }
})

$routes = @(Get-NetRoute -AddressFamily IPv4 | Where-Object {
  $_.DestinationPrefix -in @('0.0.0.0/0', '0.0.0.0/1', '128.0.0.0/1')
} | ForEach-Object {
  [pscustomobject]@{
    ifIndex = [int]$_.InterfaceIndex
    prefix = [string]$_.DestinationPrefix
    metric = [int]$_.RouteMetric
  }
})

[pscustomobject]@{
  adapters = $adapters
  routes = $routes
} | ConvertTo-Json -Depth 4 -Compress
`.trim();

    try {
      const encodedPs = Buffer.from(psScript, 'utf16le').toString('base64');
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedPs],
        {
          timeout: 8000,
          windowsHide: true,
          encoding: 'utf8',
          maxBuffer: 2 * 1024 * 1024,
        }
      );

      const trimmed = stdout.trim();
      if (!trimmed) return;

      const parsed = JSON.parse(trimmed) as {
        adapters?: Array<{
          name?: string;
          description?: string;
          ifIndex?: number;
          isVirtual?: boolean;
          isHardware?: boolean;
        }> | {
          name?: string;
          description?: string;
          ifIndex?: number;
          isVirtual?: boolean;
          isHardware?: boolean;
        };
        routes?: Array<{
          ifIndex?: number;
          prefix?: string;
          metric?: number;
        }> | {
          ifIndex?: number;
          prefix?: string;
          metric?: number;
        };
      };

      const rawAdapters = Array.isArray(parsed.adapters)
        ? parsed.adapters
        : parsed.adapters
        ? [parsed.adapters]
        : [];
      const rawRoutes = Array.isArray(parsed.routes)
        ? parsed.routes
        : parsed.routes
        ? [parsed.routes]
        : [];

      const routeByIndex = new Map<number, number>();
      for (const r of rawRoutes) {
        if (typeof r.ifIndex !== 'number') continue;
        const metric = typeof r.metric === 'number' ? r.metric : 9999;
        const existing = routeByIndex.get(r.ifIndex);
        if (existing === undefined || metric < existing) {
          routeByIndex.set(r.ifIndex, metric);
        }
      }

      const nextMap = new Map<string, WindowsAdapterMeta>();
      for (const a of rawAdapters) {
        if (!a.name) continue;
        const ifIndex = typeof a.ifIndex === 'number' ? a.ifIndex : 0;
        const routeMetric = routeByIndex.get(ifIndex);
        nextMap.set(a.name.toLowerCase(), {
          name: a.name,
          description: a.description || a.name,
          ifIndex,
          isVirtual: Boolean(a.isVirtual),
          isHardware: Boolean(a.isHardware),
          hasDefaultRoute: routeMetric !== undefined,
          routeMetric,
        });
      }

      this.adapterMetaCache = nextMap;
      this.adapterMetaSignature = signature;
      this.adapterMetaUpdatedAt = Date.now();
    } catch (err) {
      this.logSafe('debug', 'Не удалось обновить метаданные сетевых адаптеров Windows', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private parseWindowsProxyServer(rawServer: string): ParsedSystemProxy | null {
    const trimmed = rawServer.trim();
    if (!trimmed) return null;

    const parseHostPort = (
      entry: string,
      defaultProto: 'http' | 'socks'
    ): ParsedSystemProxy | null => {
      let cleaned = entry.trim();
      let protocol: 'http' | 'socks' = defaultProto;

      if (/^socks5?:\/\//i.test(cleaned)) {
        protocol = 'socks';
        cleaned = cleaned.replace(/^socks5?:\/\//i, '');
      } else if (/^https?:\/\//i.test(cleaned)) {
        protocol = 'http';
        cleaned = cleaned.replace(/^https?:\/\//i, '');
      }

      cleaned = cleaned.split('/')[0].trim();
      const lastColon = cleaned.lastIndexOf(':');
      if (lastColon <= 0) return null;

      const host = cleaned.slice(0, lastColon).replace(/^\[|\]$/g, '').trim();
      const port = Number.parseInt(cleaned.slice(lastColon + 1), 10);
      if (!host || !Number.isFinite(port) || port < 1 || port > 65535) {
        return null;
      }

      return { host, port, protocol, rawServer: trimmed };
    };

    if (trimmed.includes('=')) {
      const entries = trimmed.split(';').map((s) => s.trim()).filter(Boolean);
      const byScheme = new Map<string, string>();
      for (const item of entries) {
        const eqIdx = item.indexOf('=');
        if (eqIdx <= 0) continue;
        byScheme.set(item.slice(0, eqIdx).trim().toLowerCase(), item.slice(eqIdx + 1).trim());
      }

      const httpsEntry = byScheme.get('https');
      if (httpsEntry) {
        const parsed = parseHostPort(httpsEntry, 'http');
        if (parsed) return parsed;
      }
      const httpEntry = byScheme.get('http');
      if (httpEntry) {
        const parsed = parseHostPort(httpEntry, 'http');
        if (parsed) return parsed;
      }
      const socksEntry = byScheme.get('socks') || byScheme.get('socks5');
      if (socksEntry) {
        const parsed = parseHostPort(socksEntry, 'socks');
        if (parsed) return parsed;
      }
      return null;
    }

    return parseHostPort(trimmed, 'http');
  }

  private isTcpPortOpen(host: string, port: number, timeoutMs = 400): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;
      const done = (result: boolean) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(result);
      };

      const socket = net.createConnection({ host, port });
      socket.setTimeout(timeoutMs);
      socket.once('connect', () => done(true));
      socket.once('timeout', () => done(false));
      socket.once('error', () => done(false));
    });
  }

  /**
   * Detects active Windows WinINET System Proxy (used by v2RayTun, Happ, Sota VPN, etc.
   * when running in System Proxy mode without a TUN adapter).
   */
  private async inspectWindowsSystemProxy(): Promise<ParsedSystemProxy | null> {
    if (process.platform !== 'win32') return null;

    try {
      const { stdout } = await execFileAsync(
        'reg.exe',
        ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
        {
          timeout: 2000,
          windowsHide: true,
          encoding: 'utf8',
        }
      );

      const enableMatch = stdout.match(/^\s*ProxyEnable\s+REG_DWORD\s+0x([0-9a-fA-F]+)/m);
      if (!enableMatch || Number.parseInt(enableMatch[1], 16) !== 1) {
        return null;
      }

      const serverMatch = stdout.match(/^\s*ProxyServer\s+REG_SZ\s+(.+?)\s*$/m);
      if (!serverMatch) {
        return null;
      }

      const parsed = this.parseWindowsProxyServer(serverMatch[1]);
      if (!parsed) return null;

      const isOpen = await this.isTcpPortOpen(parsed.host, parsed.port, 400);
      return isOpen ? parsed : null;
    } catch {
      return null;
    }
  }

  /**
   * Hybrid network interface inspector:
   * - Uses instant Node.js os.networkInterfaces() on every tick.
   * - Enriches with Windows Get-NetAdapter / Get-NetRoute metadata (cached by interface signature)
   *   so adapters with generic/custom names (e.g. "Подключение по локальной сети", "Sota-DE")
   *   are reliably identified by driver description and virtual default route.
   * - Also detects live Windows System Proxy (e.g. v2RayTun / Sota in proxy mode).
   */
  private async defaultInspectInterfaces(): Promise<VpnNetworkInterface[]> {
    const names = this.getNonInternalInterfaceNames();
    const signature = [...names].sort().join('|');
    const cacheExpired = Date.now() - this.adapterMetaUpdatedAt > ADAPTER_META_CACHE_TTL_MS;

    if (
      process.platform === 'win32' &&
      (this.adapterMetaCache.size === 0 || signature !== this.adapterMetaSignature || cacheExpired)
    ) {
      await this.refreshWindowsAdapterMeta(signature);
    }

    const out: VpnNetworkInterface[] = [];
    let fallbackIdx = 1;

    for (const name of names) {
      const meta = this.adapterMetaCache.get(name.toLowerCase());
      const description = meta?.description ?? name;
      const isTunnelLike = this.classifyAdapterAsTunnel(name, description, meta);
      const hasDefaultRoute = meta ? meta.hasDefaultRoute : isTunnelLike;

      out.push({
        name,
        description,
        index: meta?.ifIndex || fallbackIdx++,
        status: 'Up',
        isTunnelLike,
        hasDefaultRoute,
        routeMetric: meta?.routeMetric,
        connectionType: 'tunnel',
      });
    }

    const activeProxy = await this.inspectWindowsSystemProxy();
    if (activeProxy) {
      out.push({
        name: `System Proxy (${activeProxy.host}:${activeProxy.port})`,
        description: `Windows System Proxy (${activeProxy.protocol.toUpperCase()} ${activeProxy.host}:${activeProxy.port})`,
        index: 9000,
        status: 'Up',
        isTunnelLike: true,
        hasDefaultRoute: false,
        connectionType: 'proxy',
        proxyAddress: `${activeProxy.host}:${activeProxy.port}`,
        proxyProtocol: activeProxy.protocol,
      });
    }

    return out;
  }

  /**
   * Default Node.js HTTP/HTTPS reachability probe with timeout (used for TUN adapters).
   */
  private defaultCheckEndpoint(targetUrl: string, timeoutMs = 4500): Promise<VpnEndpointCheck> {
    return new Promise((resolve) => {
      const started = Date.now();
      try {
        const parsed = new URL(targetUrl);
        const lib = parsed.protocol === 'http:' ? http : https;

        const req = lib.request(
          targetUrl,
          { method: 'HEAD', timeout: timeoutMs },
          (res) => {
            res.resume();
            resolve({
              url: targetUrl,
              reachable: (res.statusCode ?? 0) > 0 && (res.statusCode ?? 0) < 500,
              statusCode: res.statusCode,
              latencyMs: Date.now() - started,
            });
          }
        );

        req.on('timeout', () => {
          req.destroy();
          resolve({
            url: targetUrl,
            reachable: false,
            latencyMs: Date.now() - started,
            error: 'Таймаут соединения',
          });
        });

        req.on('error', (err) => {
          resolve({
            url: targetUrl,
            reachable: false,
            latencyMs: Date.now() - started,
            error: err.message,
          });
        });

        req.end();
      } catch (err) {
        resolve({
          url: targetUrl,
          reachable: false,
          latencyMs: Date.now() - started,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });
  }

  /**
   * Performs an HTTP HEAD probe through an active local HTTP/CONNECT or SOCKS5 proxy.
   */
  private checkEndpointViaProxy(
    targetUrl: string,
    proxy: { host: string; port: number; protocol: 'http' | 'socks' },
    timeoutMs = 4500
  ): Promise<VpnEndpointCheck> {
    return new Promise((resolve) => {
      const started = Date.now();
      let settled = false;
      let activeSocket: net.Socket | tls.TLSSocket | null = null;
      let activeReq: http.ClientRequest | null = null;

      const finish = (result: VpnEndpointCheck) => {
        if (settled) return;
        settled = true;
        clearTimeout(overallTimer);
        activeReq?.destroy();
        activeSocket?.destroy();
        resolve(result);
      };

      const overallTimer = setTimeout(() => {
        finish({
          url: targetUrl,
          reachable: false,
          latencyMs: Date.now() - started,
          error: 'Таймаут соединения через прокси',
        });
      }, timeoutMs);

      const probeOverSocket = (
        baseSocket: net.Socket,
        targetHost: string,
        targetPath: string,
        isHttps: boolean
      ) => {
        const stream: net.Socket | tls.TLSSocket = isHttps
          ? tls.connect({ socket: baseSocket, servername: targetHost })
          : baseSocket;
        activeSocket = stream;

        let headerBuf = '';
        const sendHead = () => {
          stream.write(
            `HEAD ${targetPath} HTTP/1.1\r\nHost: ${targetHost}\r\nConnection: close\r\n\r\n`
          );
        };

        if (isHttps) {
          stream.once('secureConnect', sendHead);
        } else {
          sendHead();
        }

        stream.on('data', (chunk: Buffer) => {
          headerBuf += chunk.toString('latin1');
          const lineEnd = headerBuf.indexOf('\r\n');
          if (lineEnd !== -1) {
            const statusLine = headerBuf.slice(0, lineEnd);
            const match = statusLine.match(/^HTTP\/\d\.\d\s+(\d{3})/);
            const statusCode = match ? Number.parseInt(match[1], 10) : 0;
            finish({
              url: targetUrl,
              reachable: statusCode > 0 && statusCode < 500,
              statusCode: statusCode || undefined,
              latencyMs: Date.now() - started,
              error: statusCode > 0 ? undefined : `Некорректный ответ прокси: ${statusLine}`,
            });
          }
        });

        stream.once('error', (err) => {
          finish({
            url: targetUrl,
            reachable: false,
            latencyMs: Date.now() - started,
            error: err.message,
          });
        });

        stream.once('close', () => {
          finish({
            url: targetUrl,
            reachable: false,
            latencyMs: Date.now() - started,
            error: 'Прокси закрыл соединение до ответа',
          });
        });
      };

      try {
        const parsed = new URL(targetUrl);
        const isHttps = parsed.protocol === 'https:';
        const targetHost = parsed.hostname;
        const targetPort = parsed.port ? Number.parseInt(parsed.port, 10) : isHttps ? 443 : 80;
        const targetPath = `${parsed.pathname || '/'}${parsed.search || ''}`;

        if (proxy.protocol === 'socks') {
          const sock = net.createConnection({ host: proxy.host, port: proxy.port });
          activeSocket = sock;
          let stage: 'greeting' | 'connect' = 'greeting';
          let respBuf = Buffer.alloc(0);

          sock.once('connect', () => {
            sock.write(Buffer.from([0x05, 0x01, 0x00]));
          });

          const onData = (chunk: Buffer) => {
            respBuf = Buffer.concat([respBuf, chunk]);
            if (stage === 'greeting') {
              if (respBuf.length < 2) return;
              if (respBuf[0] !== 0x05 || respBuf[1] !== 0x00) {
                finish({
                  url: targetUrl,
                  reachable: false,
                  latencyMs: Date.now() - started,
                  error: 'SOCKS5 handshake отклонен',
                });
                return;
              }
              stage = 'connect';
              respBuf = respBuf.subarray(2);
              const hostBytes = Buffer.from(targetHost, 'utf8');
              const reqBuf = Buffer.concat([
                Buffer.from([0x05, 0x01, 0x00, 0x03, hostBytes.length]),
                hostBytes,
                Buffer.from([(targetPort >> 8) & 0xff, targetPort & 0xff]),
              ]);
              sock.write(reqBuf);
              return;
            }

            if (stage === 'connect') {
              if (respBuf.length < 4) return;
              const atyp = respBuf[3];
              const expectedLen =
                atyp === 1 ? 10 : atyp === 4 ? 22 : atyp === 3 ? (respBuf.length >= 5 ? 7 + respBuf[4] : 999) : 10;
              if (respBuf.length < expectedLen) return;

              if (respBuf[0] !== 0x05 || respBuf[1] !== 0x00) {
                finish({
                  url: targetUrl,
                  reachable: false,
                  latencyMs: Date.now() - started,
                  error: `SOCKS5 ошибка подключения (код ${respBuf[1]})`,
                });
                return;
              }

              sock.removeListener('data', onData);
              probeOverSocket(sock, targetHost, targetPath, isHttps);
            }
          };

          sock.on('data', onData);
          sock.once('error', (err) => {
            finish({
              url: targetUrl,
              reachable: false,
              latencyMs: Date.now() - started,
              error: err.message,
            });
          });
          return;
        }

        // HTTP proxy
        if (!isHttps) {
          const req = http.request(
            {
              host: proxy.host,
              port: proxy.port,
              method: 'HEAD',
              path: targetUrl,
              headers: { Host: parsed.host },
              timeout: timeoutMs,
            },
            (res) => {
              res.resume();
              finish({
                url: targetUrl,
                reachable: (res.statusCode ?? 0) > 0 && (res.statusCode ?? 0) < 500,
                statusCode: res.statusCode,
                latencyMs: Date.now() - started,
              });
            }
          );
          activeReq = req;
          req.on('error', (err) => {
            finish({
              url: targetUrl,
              reachable: false,
              latencyMs: Date.now() - started,
              error: err.message,
            });
          });
          req.end();
          return;
        }

        const connectReq = http.request({
          host: proxy.host,
          port: proxy.port,
          method: 'CONNECT',
          path: `${targetHost}:${targetPort}`,
          headers: { Host: `${targetHost}:${targetPort}` },
          timeout: timeoutMs,
        });
        activeReq = connectReq;

        connectReq.once('connect', (res, socket) => {
          activeSocket = socket;
          if (res.statusCode !== 200) {
            finish({
              url: targetUrl,
              reachable: false,
              statusCode: res.statusCode,
              latencyMs: Date.now() - started,
              error: `Прокси отклонил CONNECT (${res.statusCode})`,
            });
            return;
          }
          probeOverSocket(socket, targetHost, targetPath, true);
        });

        connectReq.once('error', (err) => {
          finish({
            url: targetUrl,
            reachable: false,
            latencyMs: Date.now() - started,
            error: err.message,
          });
        });

        connectReq.end();
      } catch (err) {
        finish({
          url: targetUrl,
          reachable: false,
          latencyMs: Date.now() - started,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });
  }

  private async runEndpointChecksForCandidate(
    candidate: VpnNetworkInterface,
    endpoints: string[],
    timeoutMs = 3000
  ): Promise<VpnEndpointCheck[]> {
    if (
      !this.hasCustomEndpointChecker &&
      candidate.connectionType === 'proxy' &&
      candidate.proxyAddress
    ) {
      const lastColon = candidate.proxyAddress.lastIndexOf(':');
      const host = candidate.proxyAddress.slice(0, lastColon);
      const port = Number.parseInt(candidate.proxyAddress.slice(lastColon + 1), 10);
      const protocol = candidate.proxyProtocol ?? 'http';
      if (host && Number.isFinite(port)) {
        return Promise.all(
          endpoints.map((url) =>
            this.checkEndpointViaProxy(url, { host, port, protocol }, timeoutMs)
          )
        );
      }
    }

    return Promise.all(endpoints.map((url) => this.checkEndpointFn(url, timeoutMs)));
  }

  public getStatusSync(): VpnGuardStatus {
    return {
      ...this.status,
      availableInterfaces: [...this.status.availableInterfaces],
      endpointChecks: [...this.status.endpointChecks],
    };
  }

  public async getStatus(): Promise<VpnGuardStatus> {
    if (!this.status.lastCheckedAt) {
      return this.checkNow();
    }
    return this.getStatusSync();
  }

  public async getInterfaces(): Promise<VpnNetworkInterface[]> {
    try {
      const list = await this.inspectInterfacesFn();
      this.status.availableInterfaces = list;
      return list;
    } catch (err) {
      this.logSafe('error', 'Ошибка чтения сетевых интерфейсов', {
        error: err instanceof Error ? err.message : String(err),
      });
      return [];
    }
  }

  public async startMonitoring(): Promise<void> {
    this.logSafe('info', 'Запуск мониторинга VPN Guard');
    await this.checkNow();
    this.scheduleNextTick();
    this.startInterfaceWatchdog();
  }

  public stopMonitoring(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.interfaceWatchTimer) {
      clearInterval(this.interfaceWatchTimer);
      this.interfaceWatchTimer = null;
    }
  }

  private startInterfaceWatchdog(): void {
    if (this.interfaceWatchTimer) {
      clearInterval(this.interfaceWatchTimer);
    }
    this.interfaceWatchTimer = setInterval(() => {
      if (this.isChecking) {
        return;
      }

      const names = this.getNonInternalInterfaceNames();
      const sig = [...names].sort().join('|');

      if (this.status.state === 'connected' && !this.lossHandledForCurrentEpisode) {
        if (this.activeConnectionKind === 'tunnel' && this.status.activeInterface) {
          if (!names.includes(this.status.activeInterface)) {
            void this.checkNow();
          }
        } else if (
          this.activeConnectionKind === 'proxy' &&
          this.activeProxyEndpoint &&
          !this.isWatchdogProbingProxy
        ) {
          this.isWatchdogProbingProxy = true;
          const { host, port } = this.activeProxyEndpoint;
          void this.isTcpPortOpen(host, port, 250)
            .then((open) => {
              if (!open) {
                void this.checkNow();
              }
            })
            .finally(() => {
              this.isWatchdogProbingProxy = false;
            });
        }
        return;
      }

      // Fast reconnect detection when a new VPN tunnel adapter appears
      if (this.status.state === 'disconnected' && sig !== this.lastInterfaceSignature) {
        this.lastInterfaceSignature = sig;
        void this.checkNow();
      }
    }, 400);
  }

  public async refreshSchedule(): Promise<void> {
    const cfg = await this.getVpnSettings();
    if (cfg.checkIntervalSec !== this.currentIntervalSec || !this.timer) {
      this.scheduleNextTick(cfg.checkIntervalSec);
    }
    await this.checkNow();
  }

  private scheduleNextTick(intervalSec?: number): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    const sec = intervalSec ?? this.currentIntervalSec;
    this.currentIntervalSec = sec;
    this.timer = setInterval(() => {
      void this.checkNow();
    }, sec * 1000);
  }

  private sortVpnCandidates(candidates: VpnNetworkInterface[]): VpnNetworkInterface[] {
    return [...candidates].sort((a, b) => {
      // 1. Prefer real TUN/VPN adapters over System Proxy
      const aIsProxy = a.connectionType === 'proxy' ? 1 : 0;
      const bIsProxy = b.connectionType === 'proxy' ? 1 : 0;
      if (aIsProxy !== bIsProxy) return aIsProxy - bIsProxy;

      // 2. Prefer interfaces with an active default/split-default route
      const aRoute = a.hasDefaultRoute ? 0 : 1;
      const bRoute = b.hasDefaultRoute ? 0 : 1;
      if (aRoute !== bRoute) return aRoute - bRoute;

      // 3. Prefer lower route metric
      const aMetric = a.routeMetric ?? 9999;
      const bMetric = b.routeMetric ?? 9999;
      return aMetric - bMetric;
    });
  }

  /**
   * Matches any active VPN interface (or System Proxy) based on user filter or automatic detection.
   * Empty expectedName = universal auto-detect (Happ, v2RayTun, Sota VPN, WireGuard, proxy, etc.).
   * Comma/semicolon-separated patterns are also supported when manually specified.
   */
  private findActiveVpnCandidates(
    interfaces: VpnNetworkInterface[],
    expectedName: string
  ): VpnNetworkInterface[] {
    const upInterfaces = interfaces.filter((i) => i.status.toLowerCase() === 'up');
    const trimmed = expectedName.trim();

    if (trimmed) {
      const patterns = trimmed
        .split(/[,;]/)
        .map((p) => p.trim().toLowerCase())
        .filter(Boolean);

      const matched = upInterfaces.filter((i) => {
        const nameLower = i.name.toLowerCase();
        const descLower = i.description.toLowerCase();
        return patterns.some(
          (p) => nameLower === p || nameLower.includes(p) || descLower.includes(p)
        );
      });

      return this.sortVpnCandidates(matched);
    }

    return this.sortVpnCandidates(upInterfaces.filter((i) => i.isTunnelLike));
  }

  /**
   * Performs a complete VPN + endpoint reachability check and updates state machine.
   */
  public async checkNow(): Promise<VpnGuardStatus> {
    if (this.isChecking) {
      return this.getStatusSync();
    }
    this.isChecking = true;

    const cfg = await this.getVpnSettings();
    this.lastInterfaceSignature = [...this.getNonInternalInterfaceNames()].sort().join('|');
    const prevState = this.status.state;
    const nowStr = new Date().toLocaleTimeString();

    if (!cfg.enabled) {
      this.activeConnectionKind = null;
      this.activeProxyEndpoint = null;
      this.status = {
        ...this.status,
        state: 'unknown',
        stateLabel: 'Мониторинг отключён',
        enabled: false,
        failureThreshold: cfg.failureThreshold,
        lastCheckedAt: nowStr,
        accountSwitchBlocked: false,
        blockReason: undefined,
        warningMessage: 'Мониторинг VPN Guard отключён в настройках.',
      };
      this.isChecking = false;
      this.emitStatus();
      return this.getStatusSync();
    }

    if (prevState === 'unknown') {
      this.status.state = 'checking';
      this.status.stateLabel = 'Проверка VPN...';
      this.emitStatus();
    }

    try {
      const interfaces = await this.inspectInterfacesFn();
      const candidates = this.findActiveVpnCandidates(interfaces, cfg.expectedInterfaceName);

      let matchedVpn: VpnNetworkInterface | null = candidates[0] ?? null;
      let endpointChecks: VpnEndpointCheck[] = [];
      let anyEndpointReachable = false;

      if (matchedVpn) {
        endpointChecks = await this.runEndpointChecksForCandidate(
          matchedVpn,
          cfg.checkEndpoints,
          4500
        );
        anyEndpointReachable = endpointChecks.some((e) => e.reachable);

        // If the primary candidate (e.g. an idle TUN) failed reachability, try any secondary
        // active candidate (e.g. a second VPN tunnel or active System Proxy).
        if (!anyEndpointReachable && candidates.length > 1) {
          for (const fallbackCandidate of candidates.slice(1)) {
            const fallbackChecks = await this.runEndpointChecksForCandidate(
              fallbackCandidate,
              cfg.checkEndpoints,
              4500
            );
            if (fallbackChecks.some((e) => e.reachable)) {
              matchedVpn = fallbackCandidate;
              endpointChecks = fallbackChecks;
              anyEndpointReachable = true;
              break;
            }
          }
        }
      }

      const interfaceUpAndRouted = Boolean(matchedVpn);
      const isHealthy = interfaceUpAndRouted && anyEndpointReachable;

      if (isHealthy && matchedVpn) {
        const wasDisconnectedOrAlert =
          prevState === 'disconnected' || this.status.vpnLostAlert || this.lossHandledForCurrentEpisode;

        if (prevState !== 'connected' || this.status.activeInterface !== matchedVpn.name) {
          this.logSafe(
            'info',
            wasDisconnectedOrAlert
              ? 'VPN-соединение восстановлено'
              : 'VPN-соединение активно и подтверждено',
            {
              interface: matchedVpn.name,
              description: matchedVpn.description,
              connectionType: matchedVpn.connectionType ?? 'tunnel',
              hasDefaultRoute: matchedVpn.hasDefaultRoute,
            }
          );
        }

        this.activeConnectionKind = matchedVpn.connectionType === 'proxy' ? 'proxy' : 'tunnel';
        if (matchedVpn.connectionType === 'proxy' && matchedVpn.proxyAddress) {
          const lastColon = matchedVpn.proxyAddress.lastIndexOf(':');
          const host = matchedVpn.proxyAddress.slice(0, lastColon);
          const port = Number.parseInt(matchedVpn.proxyAddress.slice(lastColon + 1), 10);
          this.activeProxyEndpoint = host && Number.isFinite(port) ? { host, port } : null;
        } else {
          this.activeProxyEndpoint = null;
        }

        this.lossHandledForCurrentEpisode = false;
        this.status = {
          state: 'connected',
          stateLabel: 'Подключён (Connected)',
          enabled: true,
          activeInterface: matchedVpn.name,
          availableInterfaces: interfaces,
          endpointChecks,
          consecutiveFailures: 0,
          failureThreshold: cfg.failureThreshold,
          lastCheckedAt: nowStr,
          lastSuccessfulCheckAt: nowStr,
          accountSwitchBlocked: false,
          blockReason: undefined,
          vpnLostAlert: false,
          manualCloseRequired: false,
          recoveredAwaitingConfirmation: wasDisconnectedOrAlert
            ? true
            : this.status.recoveredAwaitingConfirmation,
          warningMessage: wasDisconnectedOrAlert
            ? 'VPN-соединение восстановлено. Подтвердите продолжение работы и запустите Antigravity вручную.'
            : undefined,
        };
      } else {
        const nextFailures = this.status.consecutiveFailures + 1;
        const threshold = !matchedVpn ? 1 : cfg.failureThreshold;
        const reason = !matchedVpn
          ? cfg.expectedInterfaceName.trim()
            ? `Ожидаемый VPN-интерфейс (${cfg.expectedInterfaceName.trim()}) не активен.`
            : 'Активный VPN-туннель или системный прокси не обнаружен.'
          : `VPN (${matchedVpn.name}) активен, но контрольные адреса недоступны.`;

        if (nextFailures < threshold) {
          const nextState: VpnGuardState = 'unstable';
          if (prevState !== 'unstable') {
            this.logSafe('warn', 'Нестабильное VPN-соединение', {
              failures: nextFailures,
              threshold,
              reason,
            });
          }

          this.status = {
            ...this.status,
            state: nextState,
            stateLabel: `Нестабильно (${nextFailures}/${threshold})`,
            enabled: true,
            activeInterface: matchedVpn?.name ?? null,
            availableInterfaces: interfaces,
            endpointChecks,
            consecutiveFailures: nextFailures,
            failureThreshold: threshold,
            lastCheckedAt: nowStr,
            accountSwitchBlocked: false,
            warningMessage: `${reason} Проверка ${nextFailures} из ${threshold}.`,
          };
        } else {
          this.activeConnectionKind = null;
          this.activeProxyEndpoint = null;
          const nextState: VpnGuardState = 'disconnected';
          this.status = {
            ...this.status,
            state: nextState,
            stateLabel: 'Отключён (Disconnected)',
            enabled: true,
            activeInterface: matchedVpn?.name ?? null,
            availableInterfaces: interfaces,
            endpointChecks,
            consecutiveFailures: nextFailures,
            failureThreshold: threshold,
            lastCheckedAt: nowStr,
            accountSwitchBlocked: true,
            blockReason: reason,
            vpnLostAlert: true,
            recoveredAwaitingConfirmation: false,
            warningMessage: `Соединение VPN потеряно: ${reason} Переключение аккаунтов заблокировано.`,
          };

          if (!this.lossHandledForCurrentEpisode) {
            this.lossHandledForCurrentEpisode = true;
            this.logSafe('error', 'Потеря VPN-соединения', {
              failures: nextFailures,
              reason,
            });
            await this.handleVpnLoss(cfg.gracefulCloseTimeoutSec);
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logSafe('error', `Ошибка проверки VPN Guard: ${msg}`);
      this.status = {
        ...this.status,
        state: 'unknown',
        stateLabel: 'Неизвестно (Ошибка проверки)',
        lastCheckedAt: nowStr,
        accountSwitchBlocked: true,
        blockReason: `Ошибка проверки VPN: ${msg}`,
        warningMessage: `Не удалось проверить состояние VPN: ${msg}`,
      };
    } finally {
      this.isChecking = false;
      this.emitStatus();
    }

    return this.getStatusSync();
  }

  /**
   * Handles VPN loss: requests graceful shutdown of Antigravity and checks completion.
   * Never force-kills processes.
   */
  private async handleVpnLoss(timeoutSec: number): Promise<void> {
    if (!this.antigravityService) return;

    try {
      this.logSafe('warn', 'Мгновенный запрос штатного завершения Antigravity из-за потери VPN');

      // Send WM_CLOSE directly without waiting for a PowerShell PID lookup
      try {
        await execFileAsync('taskkill.exe', ['/IM', 'Antigravity.exe'], {
          windowsHide: true,
          timeout: 3000,
        });
      } catch {
        // Antigravity may already be closed or have no visible window; verify below
      }

      // Wait up to timeoutSec for Antigravity to exit cleanly
      const deadline = Date.now() + timeoutSec * 1000;
      let stillRunning = true;
      while (Date.now() < deadline) {
        const after = await this.antigravityService.getRuntimeInfo();
        if (after.state !== 'running') {
          stillRunning = false;
          break;
        }
        await new Promise((r) => setTimeout(r, 500));
      }

      if (stillRunning) {
        this.status.manualCloseRequired = true;
        this.status.warningMessage =
          'VPN потерян. Запрос штатного закрытия отправлен, но Antigravity ещё работает (возможно, открыты несохранённые файлы). Закройте Antigravity вручную.';
        this.logSafe(
          'warn',
          'Antigravity не завершился за установленное время после потери VPN — требуется ручное закрытие'
        );
      } else {
        this.logSafe('info', 'Antigravity штатно завершил работу после потери VPN');
      }
    } catch (err) {
      this.logSafe('error', 'Ошибка при попытке штатного закрытия Antigravity', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * Verifies VPN readiness before launching Antigravity or switching accounts.
   */
  public async verifyReadyForProtectedAction(actionName: string): Promise<{
    allowed: boolean;
    reason?: string;
    status: VpnGuardStatus;
  }> {
    const cfg = await this.getVpnSettings();
    if (!cfg.enabled) {
      return { allowed: true, status: this.getStatusSync() };
    }

    const latest = await this.checkNow();
    if (latest.state === 'connected') {
      return { allowed: true, status: latest };
    }

    const reason =
      latest.blockReason ||
      latest.warningMessage ||
      `Операция "${actionName}" заблокирована VPN Guard: текущее состояние VPN — ${latest.stateLabel}.`;

    this.logSafe('warn', `Операция "${actionName}" заблокирована VPN Guard`, {
      vpnState: latest.state,
      reason,
    });

    return {
      allowed: false,
      reason,
      status: latest,
    };
  }

  public async acknowledgeAlert(): Promise<VpnGuardStatus> {
    this.status.recoveredAwaitingConfirmation = false;
    this.status.manualCloseRequired = false;
    if (this.status.state === 'connected') {
      this.status.warningMessage = undefined;
    }
    this.emitStatus();
    return this.getStatusSync();
  }
}
