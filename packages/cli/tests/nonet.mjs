// Network off, for the MCP door's no-network tests (step 5.2, plan §10 A1).
// blockNetwork() replaces every way Node opens a socket, a listener or a
// request with a function that records the attempt and throws; restore() puts
// them back. listeners() names the active handles that are servers or UDP
// sockets. Plain JS: tests/nonet-preload.mjs loads it into a stdio child with
// `node --import`.

import dgram from 'node:dgram';
import http from 'node:http';
import http2 from 'node:http2';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import tls from 'node:tls';

const TARGETS = [
  [net, 'createServer', 'net.createServer'],
  [net.Server.prototype, 'listen', 'net.Server.prototype.listen'],
  [net, 'connect', 'net.connect'],
  [net, 'createConnection', 'net.createConnection'],
  [net.Socket.prototype, 'connect', 'net.Socket.prototype.connect'],
  [http, 'createServer', 'http.createServer'],
  [http, 'request', 'http.request'],
  [http, 'get', 'http.get'],
  [https, 'createServer', 'https.createServer'],
  [https, 'request', 'https.request'],
  [https, 'get', 'https.get'],
  [http2, 'connect', 'http2.connect'],
  [http2, 'createServer', 'http2.createServer'],
  [http2, 'createSecureServer', 'http2.createSecureServer'],
  [tls, 'connect', 'tls.connect'],
  [tls, 'createServer', 'tls.createServer'],
  [dgram, 'createSocket', 'dgram.createSocket'],
  [globalThis, 'fetch', 'globalThis.fetch'],
];

/** Turns the network off; every attempt is recorded in `attempts` and throws. */
export function blockNetwork() {
  const attempts = [];
  const saved = TARGETS.map(([owner, key]) => [owner, key, owner[key]]);
  for (const [owner, key, name] of TARGETS) {
    owner[key] = function blocked() {
      attempts.push(name);
      throw new Error(`network is off in this test: ${name}`);
    };
  }
  syncBuiltinESMExports();
  return {
    attempts,
    restore() {
      for (const [owner, key, value] of saved) owner[key] = value;
      syncBuiltinESMExports();
    },
  };
}

/** The active handles that listen or could: net servers (http and https included) and UDP sockets. */
export function listeners() {
  return process
    ._getActiveHandles()
    .filter((h) => h instanceof net.Server || h instanceof dgram.Socket)
    .map((h) => h.constructor?.name ?? 'handle');
}
