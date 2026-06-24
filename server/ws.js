'use strict';
/**
 * Minimal dependency-free WebSocket server (RFC 6455) sufficient for our
 * needs: text JSON frames, no extensions, no fragmentation handling beyond
 * basic continuation (we don't send/expect fragmented messages).
 */
const crypto = require('crypto');
const { EventEmitter } = require('events');

const MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

class WSConnection extends EventEmitter {
  constructor(socket) {
    super();
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.alive = true;
    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => { this.alive = false; this.emit('close'); });
    socket.on('error', (err) => this.emit('error', err));
  }

  _onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    this._parseFrames();
  }

  _parseFrames() {
    while (true) {
      if (this.buffer.length < 2) return;
      const byte1 = this.buffer[0];
      const byte2 = this.buffer[1];
      const fin = (byte1 & 0x80) !== 0;
      const opcode = byte1 & 0x0f;
      const masked = (byte2 & 0x80) !== 0;
      let len = byte2 & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (this.buffer.length < 4) return;
        len = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (this.buffer.length < 10) return;
        len = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }
      let maskKey;
      if (masked) {
        if (this.buffer.length < offset + 4) return;
        maskKey = this.buffer.slice(offset, offset + 4);
        offset += 4;
      }
      if (this.buffer.length < offset + len) return; // wait for more data
      let payload = this.buffer.slice(offset, offset + len);
      if (masked) {
        const unmasked = Buffer.alloc(payload.length);
        for (let i = 0; i < payload.length; i++) unmasked[i] = payload[i] ^ maskKey[i % 4];
        payload = unmasked;
      }
      this.buffer = this.buffer.slice(offset + len);

      if (opcode === 0x8) { // close
        this.close();
        return;
      } else if (opcode === 0x9) { // ping
        this._sendFrame(payload, 0xA);
      } else if (opcode === 0x1 || opcode === 0x2) { // text/binary
        this.emit('message', payload.toString('utf8'));
      }
      if (!fin) continue; // (not handling true fragmentation, just loop)
    }
  }

  _sendFrame(payload, opcode = 0x1) {
    const payloadBuf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8');
    const len = payloadBuf.length;
    let header;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x80 | opcode;
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    try {
      this.socket.write(Buffer.concat([header, payloadBuf]));
    } catch (e) { /* socket may have closed */ }
  }

  send(obj) {
    if (!this.alive) return;
    const json = typeof obj === 'string' ? obj : JSON.stringify(obj);
    this._sendFrame(json, 0x1);
  }

  close() {
    if (!this.alive) return;
    this.alive = false;
    try { this._sendFrame(Buffer.alloc(0), 0x8); this.socket.end(); } catch (e) {}
    this.emit('close');
  }
}

function attachWebSocketServer(httpServer, onConnection) {
  httpServer.on('upgrade', (req, socket, head) => {
    if (req.headers['upgrade'] !== 'websocket') { socket.destroy(); return; }
    const key = req.headers['sec-websocket-key'];
    if (!key) { socket.destroy(); return; }
    const accept = crypto.createHash('sha1').update(key + MAGIC).digest('base64');
    const headers = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '', '',
    ].join('\r\n');
    socket.write(headers);
    const conn = new WSConnection(socket);
    onConnection(conn, req);
  });
}

module.exports = { attachWebSocketServer };
