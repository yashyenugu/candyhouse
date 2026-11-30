// Test-run setup: avoids failures from test files, and other programs, competing for the same machine.
/* eslint-disable @typescript-eslint/no-var-requires */
import { MongoMemoryReplSet, MongoMemoryServer } from 'mongodb-memory-server-core';

const Test = require('supertest/lib/test');
const { serverAddress, end } = Test.prototype;

// supertest listens on every address and calls 127.0.0.1. macOS can then hand it a port another program
// already holds on 127.0.0.1, and that program receives the request. So listen on 127.0.0.1 only.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
Test.prototype.serverAddress = function (this: any, app: any, path: string) {
  if (app.address()) return serverAddress.call(this, app, path);
  if (!app.listenPending) {
    app.listenPending = true;
    this._server = app.listen(0, '127.0.0.1', () => (app.listenPending = false));
  }
  this.awaiting = app;
  // The port is only known once the server listens; end() fills it in.
  return `http://127.0.0.1:0${path}`;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
Test.prototype.end = function (this: any, fn: unknown) {
  const server = this.awaiting;
  if (!server) return end.call(this, fn);
  this.awaiting = undefined;
  const send = () => {
    this.url = this.url.replace('127.0.0.1:0', `127.0.0.1:${server.address().port}`);
    end.call(this, fn);
  };
  if (server.listening) send();
  else server.once('listening', send);
  return this;
};

// Two test files starting at the same moment can collide: mongod loses its port to the other one, or, on a
// machine that still has to fetch the MongoDB binary, they trip over its lock file. Starting again works.
const COLLISION = /already in use|UnableToUnlockLockfileError/i;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
for (const memory of [MongoMemoryServer, MongoMemoryReplSet] as any[]) {
  const create = memory.create.bind(memory);
  memory.create = async (options?: unknown) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await create(options);
      } catch (error) {
        if (attempt === 3 || !COLLISION.test(String(error))) throw error;
      }
    }
  };
}
