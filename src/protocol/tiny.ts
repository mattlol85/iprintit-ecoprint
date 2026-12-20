import type { JobStats, LineEncoding, ProtocolVariant } from '../types';

/**
 * Hardware constants verified for IprintIt Portable Wireless Phone Printer
 * Model AW-68 (FCC ID: 2BDXD-AW68, JL AC6956C, Tiny Print profile "x5").
 */
export const PRINTER_WIDTH_PX = 384;
export const PRINTER_WIDTH_BYTES = PRINTER_WIDTH_PX / 8; // 48
export const PRINTER_DPI = 200;
export const DOTS_PER_MM = PRINTER_DPI / 25.4; // ~7.874 dots/mm
export const PRINTABLE_WIDTH_MM = PRINTER_WIDTH_PX / DOTS_PER_MM; // ~48.77 mm
export const PAPER_WIDTH_MM = 57;
export const PAPER_STEP_DOTS_200DPI = 48; // 0xA1 payload [0x30, 0x00] = 6.1 mm

export const TINY_PREFIX = new Uint8Array([0x51, 0x78]);
export const TINY_EXT_PREFIX = new Uint8Array([0x12, 0x51, 0x78]);

export const TINY_NOTIFY_PAUSE_HEX = '5178ae0101001070ff';
export const TINY_NOTIFY_RESUME_HEX = '5178ae0101000000ff';

export const OPCODE = {
  RETRACT: 0xa0,
  PAPER_STEP: 0xa1,
  RAW_LINE: 0xa2,
  DEV_STATE: 0xa3,
  BLACKENING: 0xa4,
  FLOW_CTRL: 0xae,
  ENERGY: 0xaf,
  FEED_PAPER: 0xbd,
  PRINT_MODE: 0xbe,
  RLE_LINE: 0xbf,
} as const;

/**
 * Standard CRC-8 / SMBUS (poly 0x07, init 0x00, no reflect, xorout 0x00)
 * matching Python `crc8` used by Tiny Print ("51 78") printers.
 */
export function crc8(data: Uint8Array): number {
  let crc = 0x00;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i];
    for (let bit = 0; bit < 8; bit++) {
      if (crc & 0x80) {
        crc = ((crc << 1) ^ 0x07) & 0xff;
      } else {
        crc = (crc << 1) & 0xff;
      }
    }
  }
  return crc;
}

export function getPrefix(variant: ProtocolVariant): Uint8Array {
  return variant === 'tiny-prefixed' ? TINY_EXT_PREFIX : TINY_PREFIX;
}

export function makePacket(
  opcode: number,
  payload: Uint8Array,
  variant: ProtocolVariant = 'tiny',
  flags = 0x00,
): Uint8Array {
  const prefix = getPrefix(variant);
  const len = payload.length;
  const out = new Uint8Array(prefix.length + 4 + len + 2);
  out.set(prefix, 0);
  out[prefix.length] = opcode & 0xff;
  out[prefix.length + 1] = flags & 0xff;
  out[prefix.length + 2] = len & 0xff;
  out[prefix.length + 3] = (len >> 8) & 0xff;
  out.set(payload, prefix.length + 4);
  out[prefix.length + 4 + len] = crc8(payload);
  out[prefix.length + 4 + len + 1] = 0xff;
  return out;
}

export function blackeningCmd(level: number, variant: ProtocolVariant = 'tiny'): Uint8Array {
  const clamped = Math.max(1, Math.min(5, Math.round(level)));
  return makePacket(OPCODE.BLACKENING, new Uint8Array([0x30 + clamped]), variant);
}

export function energyCmd(energy: number, variant: ProtocolVariant = 'tiny'): Uint8Array {
  const val = Math.max(0, Math.min(65535, Math.round(energy)));
  if (val <= 0) return new Uint8Array(0);
  return makePacket(OPCODE.ENERGY, new Uint8Array([val & 0xff, (val >> 8) & 0xff]), variant);
}

export function printModeCmd(isText: boolean, variant: ProtocolVariant = 'tiny'): Uint8Array {
  return makePacket(OPCODE.PRINT_MODE, new Uint8Array([isText ? 1 : 0]), variant);
}

export function feedPaperCmd(steps: number, variant: ProtocolVariant = 'tiny'): Uint8Array {
  const clamped = Math.max(0, Math.min(255, Math.round(steps)));
  if (clamped === 0) return new Uint8Array(0);
  return makePacket(OPCODE.FEED_PAPER, new Uint8Array([clamped]), variant);
}

export function paperStepCmd(variant: ProtocolVariant = 'tiny'): Uint8Array {
  // 200/203 dpi paper advance: 0x0030 = 48 dot-rows (~6.1 mm)
  return makePacket(OPCODE.PAPER_STEP, new Uint8Array([0x30, 0x00]), variant);
}

export function retractPaperCmd(dots: number, variant: ProtocolVariant = 'tiny'): Uint8Array {
  const val = Math.max(0, Math.min(65535, Math.round(dots)));
  if (val === 0) return new Uint8Array(0);
  return makePacket(OPCODE.RETRACT, new Uint8Array([val & 0xff, (val >> 8) & 0xff]), variant);
}

export function devStateCmd(variant: ProtocolVariant = 'tiny'): Uint8Array {
  return makePacket(OPCODE.DEV_STATE, new Uint8Array([0x00]), variant);
}

function encodeRun(color: 0 | 1, count: number, out: number[]): void {
  let remaining = count;
  while (remaining > 127) {
    out.push((color << 7) | 127);
    remaining -= 127;
  }
  if (remaining > 0) {
    out.push((color << 7) | remaining);
  }
}

/**
 * Tiny Print 1-bit RLE encoding for a single horizontal pixel row (0=white, 1=black),
 * matching Dejniel/TiMini-Print's exact `rle_encode_line` wire format.
 */
export function rleEncodeLine(line: Uint8Array): Uint8Array {
  if (line.length === 0) return new Uint8Array(0);
  const runs: number[] = [];
  let prev: 0 | 1 = line[0] ? 1 : 0;
  let count = 1;
  let hasBlack = prev === 1;

  for (let i = 1; i < line.length; i++) {
    const pix: 0 | 1 = line[i] ? 1 : 0;
    if (pix === 1) hasBlack = true;
    if (pix === prev) {
      count++;
    } else {
      encodeRun(prev, count, runs);
      prev = pix;
      count = 1;
    }
  }

  if (hasBlack || runs.length === 0) {
    encodeRun(prev, count, runs);
  }

  return Uint8Array.from(runs);
}

/**
 * Pack a 1-bit pixel row (0=white, 1=black) into bytes.
 * Tiny Print x5 uses lsbFirst = true (bit 0 is the leftmost pixel).
 */
export function packLine(line: Uint8Array, lsbFirst = true): Uint8Array {
  const byteLen = Math.ceil(line.length / 8);
  const out = new Uint8Array(byteLen);
  for (let byteIdx = 0; byteIdx < byteLen; byteIdx++) {
    let val = 0;
    const base = byteIdx * 8;
    for (let bit = 0; bit < 8; bit++) {
      const idx = base + bit;
      if (idx < line.length && line[idx]) {
        val |= lsbFirst ? 1 << bit : 1 << (7 - bit);
      }
    }
    out[byteIdx] = val;
  }
  return out;
}

export interface BuildJobOptions {
  pixels: Uint8Array; // length = width * height, values 0 (white) or 1 (black)
  width: number;
  height: number;
  variant: ProtocolVariant;
  encoding: LineEncoding;
  isText: boolean;
  blackening: number;
  energy: number;
  speed: number;
  lsbFirst: boolean;
  preRetractDots: number;
  postFeedSteps: number;
  postFeedPadding: number;
  lineFeedEvery?: number;
  chunkSize?: number;
  writeDelayMs?: number;
}

export interface BuiltJob {
  packets: Uint8Array[];
  payload: Uint8Array;
  stats: JobStats;
}

export function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/**
 * Assemble a complete Tiny Print x5 packet stream for a 1-bit raster buffer.
 */
export function buildPrintJob(opts: BuildJobOptions): BuiltJob {
  const {
    pixels,
    width,
    height,
    variant,
    encoding,
    isText,
    blackening,
    energy,
    speed,
    lsbFirst,
    preRetractDots,
    postFeedSteps,
    postFeedPadding,
    lineFeedEvery = 200,
    chunkSize = 123,
    writeDelayMs = 6,
  } = opts;

  if (width <= 0 || pixels.length !== width * height) {
    throw new Error(`Invalid raster dimensions: ${width}x${height} for ${pixels.length} pixels`);
  }

  const widthBytes = Math.ceil(width / 8);
  const packets: Uint8Array[] = [];

  if (preRetractDots > 0) {
    packets.push(retractPaperCmd(preRetractDots, variant));
  }

  packets.push(blackeningCmd(blackening, variant));

  const energyPkt = energyCmd(energy, variant);
  if (energyPkt.length > 0) packets.push(energyPkt);

  packets.push(printModeCmd(isText, variant));

  const preFeed = feedPaperCmd(speed, variant);
  if (preFeed.length > 0) packets.push(preFeed);

  let rleRows = 0;
  let rawRows = 0;
  let encodedImageBytes = 0;

  for (let row = 0; row < height; row++) {
    const start = row * width;
    const line = pixels.subarray(start, start + width);

    if (encoding === 'rle') {
      const rle = rleEncodeLine(line);
      if (rle.length <= widthBytes) {
        const pkt = makePacket(OPCODE.RLE_LINE, rle, variant);
        packets.push(pkt);
        rleRows++;
        encodedImageBytes += pkt.length;
      } else {
        const raw = packLine(line, lsbFirst);
        const pkt = makePacket(OPCODE.RAW_LINE, raw, variant);
        packets.push(pkt);
        rawRows++;
        encodedImageBytes += pkt.length;
      }
    } else {
      const raw = packLine(line, lsbFirst);
      const pkt = makePacket(OPCODE.RAW_LINE, raw, variant);
      packets.push(pkt);
      rawRows++;
      encodedImageBytes += pkt.length;
    }

    if (lineFeedEvery > 0 && (row + 1) % lineFeedEvery === 0) {
      packets.push(feedPaperCmd(speed, variant));
    }
  }

  if (postFeedPadding > 0) {
    packets.push(feedPaperCmd(postFeedPadding, variant));
  }
  for (let i = 0; i < Math.max(0, postFeedSteps); i++) {
    packets.push(paperStepCmd(variant));
  }
  if (postFeedPadding > 0) {
    packets.push(feedPaperCmd(postFeedPadding, variant));
  }

  packets.push(devStateCmd(variant));

  const payload = concatBytes(packets);
  const uncompressedImageBytes = height * widthBytes;
  const compressionSavedPercent =
    uncompressedImageBytes > 0
      ? Math.round((1 - encodedImageBytes / (uncompressedImageBytes + height * 8)) * 100)
      : 0;
  const chunks = Math.ceil(payload.length / Math.max(20, chunkSize));
  const estimatedSeconds = Math.max(
    0.4,
    (chunks * writeDelayMs) / 1000 + height / 75,
  );

  return {
    packets,
    payload,
    stats: {
      totalBytes: payload.length,
      packetCount: packets.length,
      rleRows,
      rawRows,
      uncompressedImageBytes,
      encodedImageBytes,
      compressionSavedPercent: Math.max(0, compressionSavedPercent),
      estimatedSeconds,
    },
  };
}

export interface DecodedPacket {
  raw: Uint8Array;
  opcode: number;
  flags: number;
  payload: Uint8Array;
}

/**
 * Streaming decoder for inbound 51 78 notifications (handles fragmentation
 * and coalesced frames). Both Tiny prefix variants reply using 51 78.
 */
export class TinyPacketDecoder {
  private buffer: number[] = [];
  private readonly prefix = TINY_PREFIX;

  feed(chunk: Uint8Array): DecodedPacket[] {
    for (let i = 0; i < chunk.length; i++) {
      this.buffer.push(chunk[i]);
    }
    const packets: DecodedPacket[] = [];
    const headerLen = this.prefix.length + 4;

    while (this.buffer.length > 0) {
      const marker = this.findPrefix();
      if (marker < 0) {
        if (this.buffer[this.buffer.length - 1] === this.prefix[0]) {
          this.buffer = [this.prefix[0]];
        } else {
          this.buffer = [];
        }
        break;
      }
      if (marker > 0) {
        this.buffer.splice(0, marker);
      }
      if (this.buffer.length < headerLen) break;

      const payloadLen =
        this.buffer[this.prefix.length + 2] |
        (this.buffer[this.prefix.length + 3] << 8);
      const packetLen = headerLen + payloadLen + 2;
      if (this.buffer.length < packetLen) break;

      const raw = Uint8Array.from(this.buffer.slice(0, packetLen));
      const payload = raw.subarray(headerLen, headerLen + payloadLen);
      const expectedCrc = raw[packetLen - 2];
      const trailer = raw[packetLen - 1];

      if (trailer !== 0xff || crc8(payload) !== expectedCrc) {
        this.buffer.shift();
        continue;
      }

      packets.push({
        raw,
        opcode: raw[this.prefix.length],
        flags: raw[this.prefix.length + 1],
        payload,
      });
      this.buffer.splice(0, packetLen);
    }
    return packets;
  }

  private findPrefix(): number {
    for (let i = 0; i <= this.buffer.length - this.prefix.length; i++) {
      let match = true;
      for (let j = 0; j < this.prefix.length; j++) {
        if (this.buffer[i + j] !== this.prefix[j]) {
          match = false;
          break;
        }
      }
      if (match) return i;
    }
    return -1;
  }
}

export type FlowEvent = 'pause' | 'resume' | 'none';

export function classifyFlowPacket(pkt: DecodedPacket): FlowEvent {
  if (pkt.opcode !== OPCODE.FLOW_CTRL || pkt.flags !== 0x01 || pkt.payload.length !== 1) {
    return 'none';
  }
  if (pkt.payload[0] === 0x10) return 'pause';
  if (pkt.payload[0] === 0x00) return 'resume';
  return 'none';
}

export function describeStatusPayload(pkt: DecodedPacket): string | null {
  if (pkt.opcode !== OPCODE.DEV_STATE || pkt.payload.length === 0) return null;
  const code = pkt.payload[0];
  const flags: string[] = [];
  if (code === 0x00) return 'Printer ready';
  if (code & 0x01) flags.push('out of paper');
  if (code & 0x02) flags.push('cover open');
  if (code & 0x04) flags.push('overheated');
  if (code & 0x08) flags.push('low battery');
  if (flags.length > 0) return `Status alert: ${flags.join(', ')}`;
  return `Status code: 0x${code.toString(16).padStart(2, '0')}`;
}

export function toHex(bytes: Uint8Array, maxBytes = 24): string {
  const slice = bytes.length > maxBytes ? bytes.subarray(0, maxBytes) : bytes;
  const parts = Array.from(slice, (b) => b.toString(16).padStart(2, '0'));
  return bytes.length > maxBytes
    ? `${parts.join(' ')} … (+${bytes.length - maxBytes}B)`
    : parts.join(' ');
}
