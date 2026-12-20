import type { BleLogEntry, GattSummary, PrinterSettings } from '../types';
import {
  TinyPacketDecoder,
  classifyFlowPacket,
  describeStatusPayload,
  devStateCmd,
  feedPaperCmd,
  paperStepCmd,
  retractPaperCmd,
  toHex,
} from './tiny';

const KNOWN_SERVICES = [
  '0000ae30-0000-1000-8000-00805f9b34fb',
  '0000ae3a-0000-1000-8000-00805f9b34fb',
  '0000ae00-0000-1000-8000-00805f9b34fb',
  '0000ae80-0000-1000-8000-00805f9b34fb',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ff00-c243-40b9-ac41-a10ba3ad5d1a',
  '0000ab00-0000-1000-8000-00805f9b34fb',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
];

const PREFERRED_WRITERS = [
  '0000ae01-0000-1000-8000-00805f9b34fb',
  '0000ae3b-0000-1000-8000-00805f9b34fb',
  '0000ae81-0000-1000-8000-00805f9b34fb',
  '0000ff02-0000-1000-8000-00805f9b34fb',
  '0000ab01-0000-1000-8000-00805f9b34fb',
  '49535343-8841-43f4-a8d4-ecbe34729bb3',
];

const PREFERRED_READERS = [
  '0000ae02-0000-1000-8000-00805f9b34fb',
  '0000ae04-0000-1000-8000-00805f9b34fb',
  '0000ae3c-0000-1000-8000-00805f9b34fb',
  '0000ff01-0000-1000-8000-00805f9b34fb',
  '0000ff03-0000-1000-8000-00805f9b34fb',
  '0000ab03-0000-1000-8000-00805f9b34fb',
  '49535343-1e4d-4bd9-ba61-23c647249616',
];

const METADATA_SERVICES = new Set([
  '00001800-0000-1000-8000-00805f9b34fb',
  '00001801-0000-1000-8000-00805f9b34fb',
  '0000180a-0000-1000-8000-00805f9b34fb',
  '0000180f-0000-1000-8000-00805f9b34fb',
]);

const KNOWN_NAME_PREFIXES = [
  'IprintIt',
  'DY01',
  'LP6',
  'X5',
  'X6',
  'X7',
  'GB0',
  'GT0',
  'MX0',
  'MX1',
  'MXW',
  'YT0',
  'PD0',
];

// Minimal Web Bluetooth ambient types so strict TS builds without extra packages
interface BtCharacteristic extends EventTarget {
  uuid: string;
  properties: {
    read: boolean;
    write: boolean;
    writeWithoutResponse: boolean;
    notify: boolean;
    indicate: boolean;
  };
  value?: DataView;
  writeValueWithoutResponse?: (data: BufferSource) => Promise<void>;
  writeValueWithResponse?: (data: BufferSource) => Promise<void>;
  writeValue?: (data: BufferSource) => Promise<void>;
  startNotifications: () => Promise<BtCharacteristic>;
  stopNotifications: () => Promise<BtCharacteristic>;
}

interface BtService {
  uuid: string;
  getCharacteristics: () => Promise<BtCharacteristic[]>;
}

interface BtGattServer {
  connected: boolean;
  connect: () => Promise<BtGattServer>;
  disconnect: () => void;
  getPrimaryServices: () => Promise<BtService[]>;
}

interface BtDevice extends EventTarget {
  id: string;
  name?: string;
  gatt?: BtGattServer;
}

interface BtNavigator {
  bluetooth?: {
    requestDevice: (options: Record<string, unknown>) => Promise<BtDevice>;
  };
}

function getBluetooth(): BtNavigator['bluetooth'] {
  return (navigator as unknown as BtNavigator).bluetooth;
}

export function isWebBluetoothSupported(): boolean {
  return typeof navigator !== 'undefined' && Boolean(getBluetooth());
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function charProps(c: BtCharacteristic): string[] {
  const out: string[] = [];
  if (c.properties.read) out.push('read');
  if (c.properties.write) out.push('write');
  if (c.properties.writeWithoutResponse) out.push('write-wnr');
  if (c.properties.notify) out.push('notify');
  if (c.properties.indicate) out.push('indicate');
  return out;
}

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'printing' | 'paused';

export class TinyBlePrinter {
  private device: BtDevice | null = null;
  private writeChar: BtCharacteristic | null = null;
  private writeWithoutResponse = true;
  private notifyChars: BtCharacteristic[] = [];
  private decoder = new TinyPacketDecoder();
  private flowPaused = false;
  private resumeWaiters: Array<() => void> = [];
  private abortRequested = false;
  private logSeq = 0;

  status: ConnectionStatus = 'disconnected';
  gattSummary: GattSummary | null = null;
  logs: BleLogEntry[] = [];
  lastStatusText = 'Not connected';

  private onChange: () => void;

  constructor(onChange: () => void) {
    this.onChange = onChange;
  }

  private emitLog(dir: BleLogEntry['dir'], message: string, bytes?: Uint8Array): void {
    const now = new Date();
    const time = now.toTimeString().slice(0, 8);
    this.logs.unshift({
      id: ++this.logSeq,
      time,
      dir,
      message,
      hex: bytes ? toHex(bytes, 28) : undefined,
    });
    if (this.logs.length > 120) this.logs.length = 120;
    this.onChange();
  }

  clearLogs(): void {
    this.logs = [];
    this.onChange();
  }

  async connect(showAllDevices = false): Promise<boolean> {
    const bt = getBluetooth();
    if (!bt) {
      this.emitLog(
        'err',
        'Web Bluetooth unavailable. Use Chrome or Edge (HTTPS / localhost), or Bluefy on iOS.',
      );
      return false;
    }

    try {
      this.status = 'connecting';
      this.onChange();

      const options: Record<string, unknown> = showAllDevices
        ? { acceptAllDevices: true, optionalServices: KNOWN_SERVICES }
        : {
            filters: [
              ...KNOWN_NAME_PREFIXES.map((namePrefix) => ({ namePrefix })),
              { services: ['0000ae30-0000-1000-8000-00805f9b34fb'] },
              { services: ['0000ae00-0000-1000-8000-00805f9b34fb'] },
            ],
            optionalServices: KNOWN_SERVICES,
          };

      this.emitLog('info', showAllDevices ? 'Scanning all BLE devices…' : 'Scanning for IprintIt / Tiny Print BLE devices…');
      const device = await bt.requestDevice(options);
      this.device = device;
      this.emitLog('info', `Selected "${device.name ?? 'Unnamed'}" (${device.id.slice(0, 8)}…)`);

      device.addEventListener('gattserverdisconnected', () => {
        this.emitLog('warn', 'Printer disconnected.');
        this.cleanupRefs();
        this.status = 'disconnected';
        this.lastStatusText = 'Disconnected';
        this.onChange();
      });

      if (!device.gatt) {
        throw new Error('Device does not expose a GATT server.');
      }

      const server = await device.gatt.connect();
      const services = await server.getPrimaryServices();
      const inventory: GattSummary['services'] = [];

      let chosenService = '';
      let chosenWrite: BtCharacteristic | null = null;
      let chosenNotify: BtCharacteristic | null = null;
      let bestScore = -1;

      for (const service of services) {
        const svcUuid = service.uuid.toLowerCase();
        const chars = await service.getCharacteristics();
        inventory.push({
          uuid: svcUuid,
          chars: chars.map((c) => ({ uuid: c.uuid.toLowerCase(), props: charProps(c) })),
        });

        if (METADATA_SERVICES.has(svcUuid)) continue;

        const serviceScore =
          svcUuid === KNOWN_SERVICES[0] ? 100 : KNOWN_SERVICES.includes(svcUuid) ? 60 : 10;

        for (const c of chars) {
          const cu = c.uuid.toLowerCase();
          const canWrite = c.properties.writeWithoutResponse || c.properties.write;
          if (!canWrite) continue;
          const charScore = PREFERRED_WRITERS.includes(cu)
            ? cu === PREFERRED_WRITERS[0]
              ? 50
              : 35
            : 5;
          const score = serviceScore + charScore;
          if (score > bestScore) {
            bestScore = score;
            chosenService = svcUuid;
            chosenWrite = c;
          }
        }
      }

      if (!chosenWrite) {
        throw new Error(
          'No writable printer characteristic found. This unit may be Classic-Bluetooth-only (SPP). Check the GATT Inspector.',
        );
      }

      this.writeChar = chosenWrite;
      this.writeWithoutResponse = Boolean(chosenWrite.properties.writeWithoutResponse);

      // Subscribe to notify/indicate characteristics in vendor services for flow control & status
      this.notifyChars = [];
      for (const svc of services) {
        const svcUuid = svc.uuid.toLowerCase();
        if (METADATA_SERVICES.has(svcUuid)) continue;
        const chars = await svc.getCharacteristics();
        for (const c of chars) {
          const cu = c.uuid.toLowerCase();
          if (!c.properties.notify && !c.properties.indicate) continue;
          if (svcUuid === chosenService || PREFERRED_READERS.includes(cu)) {
            try {
              c.addEventListener('characteristicvaluechanged', this.handleNotification);
              await c.startNotifications();
              this.notifyChars.push(c);
              if (!chosenNotify || PREFERRED_READERS.includes(cu)) {
                chosenNotify = c;
              }
            } catch {
              this.emitLog('warn', `Could not subscribe to notify char ${cu.slice(4, 8)}`);
            }
          }
        }
      }

      this.gattSummary = {
        deviceName: device.name ?? 'Unnamed BLE Printer',
        deviceId: device.id,
        serviceUuid: chosenService,
        writeCharUuid: chosenWrite.uuid.toLowerCase(),
        writeMode: this.writeWithoutResponse ? 'withoutResponse' : 'withResponse',
        notifyCharUuid: chosenNotify ? chosenNotify.uuid.toLowerCase() : null,
        services: inventory,
      };

      this.status = 'connected';
      this.lastStatusText = `Connected · ${this.writeChar.uuid.slice(4, 8).toUpperCase()}`;
      this.emitLog(
        'info',
        `Ready on service ${chosenService.slice(4, 8)} → write ${chosenWrite.uuid.slice(4, 8)} (${this.gattSummary.writeMode})${chosenNotify ? `, notify ${chosenNotify.uuid.slice(4, 8)}` : ''}`,
      );
      this.onChange();
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.toLowerCase().includes('cancelled') && !msg.toLowerCase().includes('canceled')) {
        this.emitLog('err', `Connect failed: ${msg}`);
      } else {
        this.emitLog('info', 'Bluetooth device picker cancelled.');
      }
      this.cleanupRefs();
      this.status = 'disconnected';
      this.onChange();
      return false;
    }
  }

  disconnect(): void {
    this.abortRequested = true;
    this.releaseFlowWaiters();
    try {
      this.device?.gatt?.disconnect();
    } catch {
      // ignore disconnect errors
    }
    this.cleanupRefs();
    this.status = 'disconnected';
    this.lastStatusText = 'Disconnected';
    this.emitLog('info', 'Disconnected by user.');
    this.onChange();
  }

  abortPrint(): void {
    this.abortRequested = true;
    this.releaseFlowWaiters();
    this.emitLog('warn', 'Print aborted by user.');
  }

  private cleanupRefs(): void {
    for (const c of this.notifyChars) {
      try {
        c.removeEventListener('characteristicvaluechanged', this.handleNotification);
      } catch {
        // ignore
      }
    }
    this.notifyChars = [];
    this.writeChar = null;
    this.flowPaused = false;
    this.releaseFlowWaiters();
    this.gattSummary = null;
  }

  private releaseFlowWaiters(): void {
    const waiters = this.resumeWaiters;
    this.resumeWaiters = [];
    for (const fn of waiters) fn();
  }

  private handleNotification = (ev: Event): void => {
    const target = ev.target as unknown as BtCharacteristic;
    const view = target?.value;
    if (!view) return;
    const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength).slice();
    const packets = this.decoder.feed(bytes);
    if (packets.length === 0) {
      this.emitLog('rx', 'Raw RX bytes', bytes);
      return;
    }
    for (const pkt of packets) {
      const flow = classifyFlowPacket(pkt);
      if (flow === 'pause') {
        this.flowPaused = true;
        if (this.status === 'printing') this.status = 'paused';
        this.emitLog('rx', 'Flow control: PAUSE (buffer full)', pkt.raw);
        continue;
      }
      if (flow === 'resume') {
        this.flowPaused = false;
        if (this.status === 'paused') this.status = 'printing';
        this.emitLog('rx', 'Flow control: RESUME', pkt.raw);
        this.releaseFlowWaiters();
        continue;
      }
      const statusMsg = describeStatusPayload(pkt);
      if (statusMsg) {
        this.lastStatusText = statusMsg;
        this.emitLog('rx', statusMsg, pkt.raw);
      } else {
        this.emitLog('rx', `Packet 0x${pkt.opcode.toString(16).padStart(2, '0')}`, pkt.raw);
      }
    }
  };

  private async waitIfPaused(): Promise<void> {
    if (!this.flowPaused) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.flowPaused = false;
        this.emitLog('warn', 'Flow-control resume timeout; continuing cautiously.');
        resolve();
      }, 15000);
      this.resumeWaiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  private async writeChunk(chunk: Uint8Array): Promise<void> {
    const char = this.writeChar;
    if (!char) throw new Error('Printer not connected.');
    const copy = new Uint8Array(chunk);
    if (this.writeWithoutResponse && char.writeValueWithoutResponse) {
      await char.writeValueWithoutResponse(copy);
    } else if (char.writeValueWithResponse) {
      await char.writeValueWithResponse(copy);
    } else if (char.writeValue) {
      await char.writeValue(copy);
    } else {
      throw new Error('Characteristic has no write method.');
    }
  }

  async sendPayload(
    payload: Uint8Array,
    settings: PrinterSettings,
    onProgress?: (fraction: number) => void,
    label = 'Print job',
  ): Promise<boolean> {
    if (!this.writeChar) {
      this.emitLog('warn', 'No printer connected. Use Dry Run or connect your AW-68 first.');
      return false;
    }

    this.abortRequested = false;
    this.status = 'printing';
    this.onChange();

    const chunkSize = Math.max(20, Math.min(512, settings.chunkSize));
    const delayMs = Math.max(0, Math.min(100, settings.writeDelayMs));
    this.emitLog('tx', `${label}: sending ${payload.length} B in ${chunkSize} B chunks (${delayMs} ms delay)`, payload);

    try {
      for (let offset = 0; offset < payload.length; offset += chunkSize) {
        if (this.abortRequested) return false;
        await this.waitIfPaused();
        if (this.abortRequested) return false;

        const end = Math.min(payload.length, offset + chunkSize);
        await this.writeChunk(payload.subarray(offset, end));
        onProgress?.(end / payload.length);

        if (delayMs > 0 && end < payload.length) {
          await sleep(delayMs);
        }
      }
      this.emitLog('info', `${label} complete (${payload.length} B).`);
      return true;
    } catch (err) {
      this.emitLog('err', `Send error: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    } finally {
      if (this.writeChar) {
        this.status = 'connected';
      } else {
        this.status = 'disconnected';
      }
      this.onChange();
    }
  }

  async sendRawHex(hexString: string, settings: PrinterSettings): Promise<boolean> {
    const clean = hexString.replace(/[^0-9a-fA-F]/g, '');
    if (clean.length === 0 || clean.length % 2 !== 0) {
      this.emitLog('err', 'Enter an even number of hex digits.');
      return false;
    }
    const bytes = new Uint8Array(clean.length / 2);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return this.sendPayload(bytes, settings, undefined, 'Raw hex command');
  }

  async feedStep(settings: PrinterSettings): Promise<boolean> {
    const cmd = paperStepCmd(settings.protocolVariant);
    return this.sendPayload(cmd, settings, undefined, 'Feed 6 mm');
  }

  async feedFine(steps: number, settings: PrinterSettings): Promise<boolean> {
    const cmd = feedPaperCmd(steps, settings.protocolVariant);
    return this.sendPayload(cmd, settings, undefined, `Fine feed (${steps})`);
  }

  async retract(dots: number, settings: PrinterSettings): Promise<boolean> {
    const cmd = retractPaperCmd(dots, settings.protocolVariant);
    return this.sendPayload(cmd, settings, undefined, `Retract ${dots} dots`);
  }

  async queryStatus(settings: PrinterSettings): Promise<boolean> {
    const cmd = devStateCmd(settings.protocolVariant);
    return this.sendPayload(cmd, settings, undefined, 'Query status');
  }
}
