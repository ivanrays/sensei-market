interface NormalizedTick {
  symbol: string;
  timestamp: number;
  price: number;
  volume?: number;
  source: string;
}

interface Snapshot {
  symbol: string;
  connected: boolean;
  lastTickAt: number | null;
  lastPrice: number | null;
  source: string | null;
}

export class MarketRoom {
  private readonly sockets = new Map<WebSocket, string>();
  private readonly latest = new Map<string, NormalizedTick>();

  constructor(private readonly state: DurableObjectState) {}

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/stream") {
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      const symbol = url.searchParams.get("symbol") ?? "";
      server.accept();
      server.addEventListener("close", () => this.sockets.delete(server));
      server.addEventListener("error", () => this.sockets.delete(server));
      this.sockets.set(server, symbol);
      const latest = this.latest.get(symbol);
      server.send(JSON.stringify({ type: "status", connected: Boolean(latest), symbol, tick: latest ?? null }));
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === "/ingest" && request.method === "POST") {
      const ticks = await request.json() as NormalizedTick[];
      let accepted = 0;
      const latestWrites = new Map<string, NormalizedTick>();
      for (const tick of ticks) {
        const previous = this.latest.get(tick.symbol);
        if (previous && tick.timestamp < previous.timestamp) continue;
        this.latest.set(tick.symbol, tick);
        latestWrites.set(tick.symbol, tick);
        const message = JSON.stringify({ type: "tick", tick });
        for (const [socket, symbol] of this.sockets) {
          if (symbol !== tick.symbol) continue;
          try {
            socket.send(message);
          } catch {
            this.sockets.delete(socket);
          }
        }
        accepted += 1;
      }
      await Promise.all([...latestWrites].map(([symbol, tick]) => this.state.storage.put(`latest:${symbol}`, tick)));
      return Response.json({ accepted, received: ticks.length });
    }

    if (url.pathname === "/snapshot") {
      const symbol = url.searchParams.get("symbol") ?? "";
      const tick = this.latest.get(symbol) ?? await this.state.storage.get<NormalizedTick>(`latest:${symbol}`) ?? null;
      const fresh = tick !== null && Date.now() - tick.timestamp <= 15_000;
      const snapshot: Snapshot = {
        symbol,
        connected: fresh,
        lastTickAt: tick?.timestamp ?? null,
        lastPrice: tick?.price ?? null,
        source: tick?.source ?? null,
      };
      return Response.json(snapshot, { headers: { "cache-control": "no-store" } });
    }

    return new Response("Not found", { status: 404 });
  }

  webSocketClose(socket: WebSocket): void {
    this.sockets.delete(socket);
  }

  webSocketError(socket: WebSocket): void {
    this.sockets.delete(socket);
  }
}
