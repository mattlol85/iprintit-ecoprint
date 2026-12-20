import { describe, expect, it } from 'vitest';
import {
  OPCODE,
  TinyPacketDecoder,
  blackeningCmd,
  buildPrintJob,
  classifyFlowPacket,
  crc8,
  devStateCmd,
  energyCmd,
  makePacket,
  packLine,
  retractPaperCmd,
  rleEncodeLine,
  toHex,
} from '../src/protocol/tiny';

describe('Tiny Print x5 protocol', () => {
  it('computes CRC-8/SMBUS matching Tiny Print flow-control packets', () => {
    expect(crc8(new Uint8Array([0x10]))).toBe(0x70);
    expect(crc8(new Uint8Array([0x00]))).toBe(0x00);

    const pause = makePacket(OPCODE.FLOW_CTRL, new Uint8Array([0x10]), 'tiny', 0x01);
    expect(toHex(pause).replace(/\s/g, '')).toBe('5178ae0101001070ff');

    const resume = makePacket(OPCODE.FLOW_CTRL, new Uint8Array([0x00]), 'tiny', 0x01);
    expect(toHex(resume).replace(/\s/g, '')).toBe('5178ae0101000000ff');
  });

  it('supports extended 12 51 78 prefix variant', () => {
    const pkt = devStateCmd('tiny-prefixed');
    expect(Array.from(pkt.slice(0, 4))).toEqual([0x12, 0x51, 0x78, 0xa3]);
    expect(pkt[pkt.length - 1]).toBe(0xff);
  });

  it('encodes blackening, energy, and retract commands', () => {
    const blk = blackeningCmd(3, 'tiny');
    expect(blk[2]).toBe(OPCODE.BLACKENING);
    expect(blk[6]).toBe(0x33);

    const eng = energyCmd(7500, 'tiny');
    expect(eng[2]).toBe(OPCODE.ENERGY);
    expect(eng[6] | (eng[7] << 8)).toBe(7500);
    expect(energyCmd(0, 'tiny').length).toBe(0);

    const ret = retractPaperCmd(24, 'tiny');
    expect(ret[2]).toBe(OPCODE.RETRACT);
    expect(ret[6] | (ret[7] << 8)).toBe(24);
  });

  it('packs 1-bit lines LSB-first and MSB-first accurately', () => {
    const line = new Uint8Array([1, 0, 1, 0, 0, 0, 0, 1]);
    expect(Array.from(packLine(line, true))).toEqual([0b10000101]);
    expect(Array.from(packLine(line, false))).toEqual([0b10100001]);
  });

  it('RLE-encodes white and black runs matching TiMini-Print wire output', () => {
    // 384 white pixels -> 3 runs of 127 + 1 run of 3
    const allWhite = new Uint8Array(384);
    const whiteRle = rleEncodeLine(allWhite);
    expect(Array.from(whiteRle)).toEqual([127, 127, 127, 3]);

    // 4 white, 2 black, 10 white -> full line encoded when black pixels exist
    const mixed = new Uint8Array(16);
    mixed[4] = 1;
    mixed[5] = 1;
    const mixedRle = rleEncodeLine(mixed);
    expect(Array.from(mixedRle)).toEqual([4, 0x80 | 2, 10]);
  });

  it('builds a full job preferring RLE for sparse lines and falling back to raw when smaller', () => {
    const width = 384;
    const height = 4;
    const pixels = new Uint8Array(width * height);
    // Row 0: all white -> RLE
    // Row 1: sparse black -> RLE
    pixels[width + 10] = 1;
    pixels[width + 11] = 1;
    // Row 2: alternating 1-px checkerboard -> raw is far smaller than RLE
    for (let x = 0; x < width; x++) pixels[width * 2 + x] = x & 1;

    const job = buildPrintJob({
      pixels,
      width,
      height,
      variant: 'tiny',
      encoding: 'rle',
      isText: true,
      blackening: 3,
      energy: 7500,
      speed: 22,
      lsbFirst: true,
      preRetractDots: 16,
      postFeedSteps: 1,
      postFeedPadding: 8,
    });

    expect(job.stats.rleRows).toBe(3);
    expect(job.stats.rawRows).toBe(1);
    expect(job.packets[0][2]).toBe(OPCODE.RETRACT);
    expect(job.packets[job.packets.length - 1][2]).toBe(OPCODE.DEV_STATE);
    expect(job.stats.totalBytes).toBe(job.payload.length);
  });

  it('decodes fragmented and coalesced flow-control notifications', () => {
    const decoder = new TinyPacketDecoder();
    const pause = makePacket(OPCODE.FLOW_CTRL, new Uint8Array([0x10]), 'tiny', 0x01);
    const resume = makePacket(OPCODE.FLOW_CTRL, new Uint8Array([0x00]), 'tiny', 0x01);

    const combined = new Uint8Array(pause.length + resume.length + 2);
    combined.set([0xaa, 0xbb], 0); // leading noise
    combined.set(pause, 2);
    combined.set(resume, 2 + pause.length);

    const out1 = decoder.feed(combined.subarray(0, 5));
    expect(out1).toHaveLength(0);
    const out2 = decoder.feed(combined.subarray(5));
    expect(out2).toHaveLength(2);
    expect(classifyFlowPacket(out2[0])).toBe('pause');
    expect(classifyFlowPacket(out2[1])).toBe('resume');
  });
});
