#!/usr/bin/env node
/*
  Nearby server. No dependencies, Node 18 or newer.

    node server.js

  Serves index.html and relays connection offers between devices so they can
  find each other. Files and messages never pass through here: after the
  handshake they go directly between the devices.

  Devices are grouped like this:
    - on a local network (this server is reached by a private address): everyone
      who opens the page is in one group
    - on the internet: devices that share the same public IP are grouped
    - a room code puts devices in the same group wherever they are

  Settings (environment variables):
    PORT         default 8080
    HOST         default 0.0.0.0
    TRUST_PROXY  set to 1 when running behind a reverse proxy that sets
                 X-Forwarded-For, so devices are grouped by their real IP
*/
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || '0.0.0.0';
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const MAX_CLIENTS = 500;
const MAX_PER_GROUP = 60;
const MAX_BODY = 64 * 1024;
const PAGE = path.join(__dirname, 'index.html');

const clients = new Map(); // id -> { id, name, room, key, res }
const ID_RE = /^[a-z0-9]{4,32}$/;

const clean = (s, n) => String(s || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, n);
const cleanRoom = s => clean(s, 32).toLowerCase().replace(/[^a-z0-9-]/g, '');

function clientIp(req) {
  let ip = req.socket.remoteAddress || '';
  if (TRUST_PROXY) {
    const f = req.headers['x-forwarded-for'];
    if (f) ip = String(f).split(',')[0].trim();
  }
  return ip.replace(/^::ffff:/, '');
}

function isPrivate(ip) {
  return /^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip) ||
    ip === '::1' || /^(fe80|fc|fd)/i.test(ip);
}

function groupKey(ip, room) {
  if (room) return 'room:' + room;
  if (isPrivate(ip)) return 'lan';
  if (ip.includes(':')) return 'ip6:' + ip.split(':').slice(0, 4).join(':');
  return 'ip:' + ip;
}

function send(res, event, data) {
  res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n');
}

const members = key => [...clients.values()].filter(c => c.key === key);

function broadcast(key) {
  const group = members(key);
  for (const c of group) {
    send(c.res, 'peers', group.filter(x => x !== c).map(x => ({ id: x.id, name: x.name })));
  }
}

function events(req, res, url) {
  const id = url.searchParams.get('id') || '';
  if (!ID_RE.test(id) || clients.size >= MAX_CLIENTS) { res.writeHead(400); return res.end(); }
  const room = cleanRoom(url.searchParams.get('room'));
  const key = groupKey(clientIp(req), room);
  if (members(key).filter(c => c.id !== id).length >= MAX_PER_GROUP) { res.writeHead(429); return res.end(); }

  const old = clients.get(id);
  if (old) {
    clients.delete(id);
    old.res.end();
    if (old.key !== key) broadcast(old.key);
  }

  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-store',
    'connection': 'keep-alive',
    'x-accel-buffering': 'no'
  });
  const c = { id, name: clean(url.searchParams.get('name'), 24) || 'Device', room, key, res };
  clients.set(id, c);
  res.write('retry: 3000\n\n');
  broadcast(key);

  const beat = setInterval(() => res.write(': keep-alive\n\n'), 20000);
  req.on('close', () => {
    clearInterval(beat);
    if (clients.get(id) === c) { clients.delete(id); broadcast(key); }
  });
}

function signal(req, res) {
  let size = 0;
  const chunks = [];
  req.on('data', d => {
    size += d.length;
    if (size > MAX_BODY) { res.writeHead(413); res.end(); req.destroy(); }
    else chunks.push(d);
  });
  req.on('end', () => {
    if (size > MAX_BODY) return;
    let b;
    try { b = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { res.writeHead(400); return res.end(); }
    const from = b && clients.get(b.from);
    const to = b && clients.get(b.to);
    if (!from || !to || from.key !== to.key || groupKey(clientIp(req), from.room) !== from.key) {
      res.writeHead(404); return res.end();
    }
    const msg = b.msg || {};
    if (!['offer', 'answer', 'decline'].includes(msg.t)) { res.writeHead(400); return res.end(); }
    send(to.res, 'signal', {
      t: msg.t,
      from: from.id,
      name: from.name,
      ref: clean(msg.ref, 32),
      sdp: typeof msg.sdp === 'string' ? msg.sdp.slice(0, 40000) : undefined
    });
    res.writeHead(204);
    res.end();
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    return fs.readFile(PAGE, (err, buf) => {
      if (err) { res.writeHead(500); return res.end('index.html must sit next to server.js'); }
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff'
      });
      res.end(buf);
    });
  }
  if (req.method === 'GET' && url.pathname === '/api/events') return events(req, res, url);
  if (req.method === 'POST' && url.pathname === '/api/signal') return signal(req, res);
  res.writeHead(404);
  res.end('Not found');
});

server.listen(PORT, HOST, () => {
  console.log('Nearby is running');
  console.log('  This computer:  http://localhost:' + PORT);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) {
      if ((i.family === 'IPv4' || i.family === 4) && !i.internal) {
        console.log('  Other devices:  http://' + i.address + ':' + PORT);
      }
    }
  }
});
