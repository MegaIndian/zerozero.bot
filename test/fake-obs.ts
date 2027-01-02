// A stand-in for OBS's WebSocket server (obs-websocket 5, no password), so tests never touch
// a real OBS. It keeps each source's settings and merges SetInputSettings the way OBS does.
// Run it by hand to try the app against it: node test/fake-obs.ts 4466
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { pathToFileURL } from 'node:url';

export interface FakeInput {
  kind: string;
  settings: Record<string, unknown>;
}

/** One unmasked server-to-client text frame. */
function frame(text: string): Buffer {
  const body = Buffer.from(text);
  const head = body.length < 126 ? Buffer.from([0x81, body.length]) : Buffer.from([0x81, 126, body.length >> 8, body.length & 255]);
  return Buffer.concat([head, body]);
}

export class FakeObs {
  inputs: Record<string, FakeInput>;
  collection = 'Main';
  /** Every SetInputSettings request, as it arrived. */
  writes: any[] = [];
  /** Answer SetInputSettings with an error. */
  refuse = false;
  // Optional synthetic login for the local connection tests.
  expectedAuth?: string;
  identified = 0;
  onWrite: (data: any) => void = () => {};
  #server: Server | null = null;
  #sockets = new Set<Duplex>();

  constructor(inputs: Record<string, FakeInput>) {
    this.inputs = inputs;
  }

  async open(port = 0): Promise<number> {
    const server = createServer();
    server.on('upgrade', (req, socket) => {
      const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: obswebsocket.json\r\n\r\n`);
      this.#sockets.add(socket);
      socket.on('error', () => {});
      socket.on('close', () => this.#sockets.delete(socket));
      let left = Buffer.alloc(0);
      socket.on('data', (chunk: Buffer) => {
        left = Buffer.concat([left, chunk]);
        for (;;) {
          if (left.length < 2) return;
          let size = left[1] & 127;
          let at = 2;
          if (size === 126) {
            if (left.length < 4) return;
            size = left.readUInt16BE(2);
            at = 4;
          }
          if (left.length < at + 4 + size) return;
          const mask = left.subarray(at, at + 4);
          const body = Buffer.from(left.subarray(at + 4, at + 4 + size)).map((b, i) => b ^ mask[i % 4]);
          const op = left[0] & 15;
          left = left.subarray(at + 4 + size);
          if (op === 8) return void socket.end();
          if (op === 1) this.#message(socket, JSON.parse(Buffer.from(body).toString()));
        }
      });
      const authentication = this.expectedAuth ? { challenge: 'fixture', salt: 'test' } : undefined;
      socket.write(frame(JSON.stringify({ op: 0, d: { obsWebSocketVersion: '5.0.0-fake', rpcVersion: 1, authentication } })));
    });
    await new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
    this.#server = server;
    return (server.address() as AddressInfo).port;
  }

  async close(): Promise<void> {
    for (const s of this.#sockets) s.destroy();
    const server = this.#server;
    this.#server = null;
    if (server) await new Promise((done) => server.close(done));
  }

  /** Tells the app something happened, like switching the scene collection. */
  event(eventType: string, eventData: object = {}) {
    for (const s of this.#sockets) s.write(frame(JSON.stringify({ op: 5, d: { eventType, eventData } })));
  }

  #message(socket: Duplex, msg: any) {
    if (msg.op === 1) {
      if (this.expectedAuth && msg.d.authentication !== this.expectedAuth) return void socket.end();
      this.identified++;
      return void socket.write(frame(JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } })));
    }
    if (msg.op !== 6) return;
    const { requestType, requestId, requestData } = msg.d;
    const data = this.#answer(requestType, requestData);
    const requestStatus = data ? { result: true, code: 100 } : { result: false, code: 600, comment: 'Not possible' };
    socket.write(frame(JSON.stringify({ op: 7, d: { requestType, requestId, requestStatus, responseData: data ?? undefined } })));
  }

  #answer(type: string, data: any): object | null {
    switch (type) {
      case 'GetSceneList':
        return { scenes: [{ sceneName: 'Gameplay', sceneIndex: 0 }], currentProgramSceneName: 'Gameplay' };
      case 'GetSceneItemList':
        return { sceneItems: [] };
      case 'GetInputList':
        return { inputs: Object.entries(this.inputs).map(([inputName, i]) => ({ inputName, inputKind: `${i.kind}_v3`, unversionedInputKind: i.kind })) };
      case 'GetStreamStatus':
      case 'GetRecordStatus':
        return { outputActive: false };
      case 'GetSceneCollectionList':
        return { currentSceneCollectionName: this.collection };
      case 'GetProfileList':
        return { currentProfileName: 'Untitled' };
      case 'SetInputSettings': {
        this.writes.push(data);
        this.onWrite(data);
        const input = this.inputs[data.inputName];
        if (!input || this.refuse) return null;
        // overlay true (OBS's default) keeps the other settings; false resets them.
        input.settings = data.overlay === false ? { ...data.inputSettings } : { ...input.settings, ...data.inputSettings };
        return {};
      }
      default:
        return null;
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const obs = new FakeObs({
    'Fake Deaths Text': { kind: 'text_gdiplus', settings: { text: 'Deaths: ?', font: { face: 'Impact', size: 96 } } },
    Webcam: { kind: 'dshow_input', settings: {} },
  });
  obs.onWrite = (d) => console.log('SetInputSettings', JSON.stringify(d));
  console.log(`Fake OBS on port ${await obs.open(Number(process.argv[2]) || 4466)}`);
}
