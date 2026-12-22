/**
 * 50-client WebSocket fan-out + reconnect load test.
 * Usage: npx tsx scripts/loadtest.ts <baseUrl>
 * Example: npx tsx scripts/loadtest.ts http://localhost:3000
 */
import WebSocket from 'ws';

const baseUrl = process.argv[2] || 'http://localhost:3000';
const parsedBase = new URL(baseUrl);
const wsProtocol = parsedBase.protocol === 'https:' ? 'wss:' : 'ws:';
const wsOrigin = `${wsProtocol}//${parsedBase.host}`;

const TOTAL_CLIENTS = 50;
const RECONNECT_COUNT = 10;
const DISCONNECT_MS = 20_000;
const OBSERVE_AFTER_MS = 12_000;

interface ClientRecord {
  id: number;
  ws: WebSocket | null;
  lastSeq: number;
  received: Map<number, number>; // seq -> arrival timestamp
  duplicates: number;
  reconnected: boolean;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

function attachSocket(client: ClientRecord, since: number | null): Promise<void> {
  return new Promise((resolve, reject) => {
    const query = since === null ? 'matchId=demo' : `matchId=demo&since=${since}`;
    const ws = new WebSocket(`${wsOrigin}/ws?${query}`);
    client.ws = ws;

    ws.once('open', () => resolve());
    ws.once('error', (err) => reject(err));

    ws.on('message', (raw) => {
      const now = Date.now();
      const msg = JSON.parse(raw.toString()) as {
        type: string;
        seq?: number;
        lastSeq?: number;
        isReplay?: boolean;
        createdAt?: string;
      };

      if (msg.type === 'scoreboard' && typeof msg.lastSeq === 'number') {
        client.lastSeq = Math.max(client.lastSeq, msg.lastSeq);
      } else if (msg.type === 'ball' && typeof msg.seq === 'number') {
        if (client.received.has(msg.seq)) {
          client.duplicates += 1;
        } else {
          client.received.set(msg.seq, now);
        }
        client.lastSeq = Math.max(client.lastSeq, msg.seq);
      }
    });
  });
}

async function main(): Promise<void> {
  console.log(`[loadtest] Target: ${baseUrl} (${TOTAL_CLIENTS} clients)`);
  const healthRes = await fetch(`${parsedBase.origin}/api/health`);
  if (!healthRes.ok) {
    throw new Error(`Health check failed with ${healthRes.status}`);
  }

  const stateRes = await fetch(`${parsedBase.origin}/api/matches/demo/state`);
  if (!stateRes.ok) {
    throw new Error(`State check failed with ${stateRes.status}`);
  }
  const initialState = (await stateRes.json()) as { lastPublishedSeq: number };
  const startSeq = initialState.lastPublishedSeq;

  const clients: ClientRecord[] = Array.from({ length: TOTAL_CLIENTS }, (_, i) => ({
    id: i,
    ws: null,
    lastSeq: startSeq,
    received: new Map(),
    duplicates: 0,
    reconnected: false,
  }));

  await Promise.all(clients.map((c) => attachSocket(c, startSeq)));
  console.log(`[loadtest] All ${TOTAL_CLIENTS} clients connected from seq=${startSeq}`);

  // Let steady-state balls arrive briefly
  await new Promise((r) => setTimeout(r, 6000));

  // Disconnect 10 clients for 20 seconds
  const churnClients = clients.slice(0, RECONNECT_COUNT);
  for (const c of churnClients) {
    c.ws?.close();
    c.ws = null;
  }
  console.log(`[loadtest] Disconnected ${RECONNECT_COUNT} clients for ${DISCONNECT_MS / 1000}s...`);

  await new Promise((r) => setTimeout(r, DISCONNECT_MS));

  // Reconnect those 10 clients with their lastSeq
  await Promise.all(
    churnClients.map(async (c) => {
      c.reconnected = true;
      await attachSocket(c, c.lastSeq);
    }),
  );
  console.log(`[loadtest] Reconnected ${RECONNECT_COUNT} clients, observing for ${OBSERVE_AFTER_MS / 1000}s...`);

  await new Promise((r) => setTimeout(r, OBSERVE_AFTER_MS));

  // Fetch authoritative seq range from server
  const endStateRes = await fetch(`${parsedBase.origin}/api/matches/demo/state`);
  const endState = (await endStateRes.json()) as { lastPublishedSeq: number };
  const endSeq = endState.lastPublishedSeq;

  for (const c of clients) {
    c.ws?.close();
  }

  const expectedSeqs: number[] = [];
  for (let s = startSeq + 1; s <= endSeq; s++) {
    expectedSeqs.push(s);
  }

  // Compute delivery spread across steady-state (non-churn) clients per live ball
  const latenciesMs: number[] = [];
  for (const seq of expectedSeqs) {
    const arrivals = clients
      .slice(RECONNECT_COUNT) // steady clients received live
      .map((c) => c.received.get(seq))
      .filter((t): t is number => typeof t === 'number');
    if (arrivals.length > 0) {
      const first = Math.min(...arrivals);
      const last = Math.max(...arrivals);
      latenciesMs.push(last - first);
    }
  }

  let totalMissing = 0;
  let totalDuplicates = 0;
  for (const c of clients) {
    totalDuplicates += c.duplicates;
    for (const seq of expectedSeqs) {
      if (!c.received.has(seq)) {
        totalMissing += 1;
      }
    }
  }

  const maxLatency = latenciesMs.length > 0 ? Math.max(...latenciesMs) : 0;
  const p95Latency = percentile(latenciesMs, 95);

  console.log(
    JSON.stringify(
      {
        target: baseUrl,
        clients: TOTAL_CLIENTS,
        reconnected: RECONNECT_COUNT,
        expectedBalls: expectedSeqs.length,
        maxSpreadLatencyMs: maxLatency,
        p95SpreadLatencyMs: p95Latency,
        missingSeqs: totalMissing,
        duplicateSeqs: totalDuplicates,
      },
      null,
      2,
    ),
  );

  if (expectedSeqs.length === 0 || totalMissing > 0 || totalDuplicates > 0 || maxLatency >= 1000) {
    console.error('[loadtest] FAILED');
    process.exit(1);
  }
  console.log('[loadtest] PASSED');
}

main().catch((err) => {
  console.error('[loadtest] Error:', err);
  process.exit(1);
});
