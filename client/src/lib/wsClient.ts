import type { WsServerMessage } from '../types/api';

export type WsConnectionStatus = 'connecting' | 'open' | 'reconnecting' | 'closed' | 'error';

export interface WsClientOptions {
  matchId: string;
  initialLastSeq?: number;
  onMessage: (msg: WsServerMessage) => void;
  onStatusChange?: (status: WsConnectionStatus) => void;
}

export class MatchWsClient {
  private readonly matchId: string;
  private readonly onMessage: (msg: WsServerMessage) => void;
  private readonly onStatusChange?: (status: WsConnectionStatus) => void;

  private socket: WebSocket | null = null;
  private lastSeq = 0;
  private attempt = 0;
  private disposed = false;
  private reconnectTimer: number | null = null;

  constructor(options: WsClientOptions) {
    this.matchId = options.matchId;
    this.lastSeq = options.initialLastSeq ?? 0;
    this.onMessage = options.onMessage;
    this.onStatusChange = options.onStatusChange;
  }

  getLastSeq(): number {
    return this.lastSeq;
  }

  setLastSeq(seq: number): void {
    if (seq > this.lastSeq) {
      this.lastSeq = seq;
    }
  }

  connect(): void {
    if (this.disposed) return;
    this.clearReconnectTimer();
    this.onStatusChange?.(this.attempt > 0 ? 'reconnecting' : 'connecting');

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const sinceParam = `&since=${this.lastSeq}`;
    const url = `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(this.matchId)}${sinceParam}`;

    const ws = new WebSocket(url);
    this.socket = ws;

    ws.onopen = () => {
      this.attempt = 0;
      this.onStatusChange?.('open');
    };

    ws.onmessage = (event) => {
      let msg: WsServerMessage;
      try {
        msg = JSON.parse(String(event.data)) as WsServerMessage;
      } catch {
        return;
      }

      if (msg.type === 'ball') {
        if (msg.seq <= this.lastSeq) {
          return; // Dedupe by seq
        }
        this.lastSeq = msg.seq;
      } else if (msg.type === 'scoreboard' && msg.lastSeq > this.lastSeq) {
        this.lastSeq = msg.lastSeq;
      }

      this.onMessage(msg);
    };

    ws.onerror = () => {
      this.onStatusChange?.('error');
    };

    ws.onclose = () => {
      if (this.socket === ws) {
        this.socket = null;
      }
      if (this.disposed) {
        this.onStatusChange?.('closed');
        return;
      }
      this.scheduleReconnect();
    };
  }

  reconnectNow(): void {
    if (this.disposed) return;
    this.attempt = 0;
    this.socket?.close();
    this.connect();
  }

  close(): void {
    this.disposed = true;
    this.clearReconnectTimer();
    this.socket?.close();
    this.socket = null;
    this.onStatusChange?.('closed');
  }

  private scheduleReconnect(): void {
    this.onStatusChange?.('reconnecting');
    const baseDelay = Math.min(10_000, 500 * Math.pow(2, this.attempt));
    const jitter = Math.floor(Math.random() * 250);
    this.attempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.connect();
    }, baseDelay + jitter);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}
