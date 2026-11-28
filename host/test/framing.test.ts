import { describe, it, expect } from 'vitest';
import { encodeMessage, MessageReader } from '../src/framing';

describe('encodeMessage', () => {
  it('prefixes the JSON payload with a UInt32LE byte length', () => {
    const buf = encodeMessage({ a: 1 });
    expect(buf.readUInt32LE(0)).toBe(7);
    expect(buf.subarray(4).toString('utf8')).toBe('{"a":1}');
  });
});

describe('MessageReader', () => {
  it('returns every complete message in a single chunk, in order', () => {
    const reader = new MessageReader();
    const chunk = Buffer.concat([encodeMessage({ n: 1 }), encodeMessage({ n: 2 })]);
    expect(reader.push(chunk)).toEqual([{ n: 1 }, { n: 2 }]);
  });

  it('waits across split chunks until the message is complete', () => {
    const reader = new MessageReader();
    const full = encodeMessage({ hello: 'world' });
    expect(reader.push(full.subarray(0, 2))).toEqual([]);
    expect(reader.push(full.subarray(2, 6))).toEqual([]);
    expect(reader.push(full.subarray(6))).toEqual([{ hello: 'world' }]);
  });

  it('counts length in bytes so UTF-8 payloads round-trip', () => {
    const reader = new MessageReader();
    const msg = { p: 'ünï' };
    expect(reader.push(encodeMessage(msg))).toEqual([msg]);
  });
});
