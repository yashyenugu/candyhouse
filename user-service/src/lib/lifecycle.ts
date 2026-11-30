import { NextFunction, Request, Response } from "express";
import { Server } from "http";
import { Socket } from "net";

export interface Closer {
  name: string;
  close: () => Promise<unknown>;
}

// Graceful shutdown: refuse new requests, let the ones in flight finish, then close connections in order.
export class Lifecycle {
  private inFlight = 0;
  private draining = false;
  private whenIdle?: () => void;
  private readonly sockets = new Set<Socket>();

  get isDraining() {
    return this.draining;
  }

  // Must be the first middleware. The liveness probe keeps answering while draining.
  middleware = (req: Request, res: Response, next: NextFunction) => {
    if (req.path === "/healthz") return next();
    if (this.draining) {
      res.setHeader("Connection", "close");
      return res.status(503).json({ message: "Shutting down" });
    }
    this.inFlight++;
    // "close" fires whether the response completed or the client went away.
    res.once("close", () => {
      this.inFlight--;
      if (this.inFlight === 0) this.whenIdle?.();
    });
    next();
  };

  track(server: Server) {
    server.on("connection", (socket) => {
      this.sockets.add(socket);
      socket.once("close", () => this.sockets.delete(socket));
    });
  }

  // Resolves true if everything finished and closed within the time allowed.
  async shutdown(server: Server | undefined, closers: Closer[], timeoutMs = 25000): Promise<boolean> {
    this.draining = true;
    let clean = true;
    const deadline = Date.now() + timeoutMs;
    const within = (work: Promise<unknown>, name: string) => {
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("timed out")), Math.max(0, deadline - Date.now()));
      });
      return Promise.race([work, timeout])
        .catch((error) => {
          clean = false;
          console.error(`shutdown: ${name} failed: ${error instanceof Error ? error.message : error}`);
        })
        .finally(() => timer && clearTimeout(timer));
    };

    if (this.inFlight > 0) {
      await within(new Promise<void>((resolve) => (this.whenIdle = resolve)), "waiting for requests");
    }
    if (server) {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      // Idle keep-alive connections would otherwise hold the server open.
      setImmediate(() => this.sockets.forEach((socket) => socket.destroy()));
      await within(closed, "closing the server");
    }
    for (const { name, close } of closers) {
      await within(Promise.resolve().then(close), name);
    }
    return clean;
  }

  // Runs the shutdown once on SIGTERM or SIGINT, then exits.
  handleSignals(server: Server, closers: Closer[], timeoutMs?: number) {
    this.track(server);
    const stop = async (signal: string) => {
      if (this.draining) return;
      console.log(`${signal} received: shutting down`);
      const clean = await this.shutdown(server, closers, timeoutMs);
      console.log(clean ? "shutdown complete" : "shutdown finished with errors");
      process.exit(clean ? 0 : 1);
    };
    process.on("SIGTERM", () => void stop("SIGTERM"));
    process.on("SIGINT", () => void stop("SIGINT"));
  }
}
