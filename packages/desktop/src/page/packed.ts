// Values that a site packs into its page. They are read only as far as a rule asks for it.

/** The bytes of a text in base64, also as in an address. Null when it is none. */
function bytesIn(value: string): Uint8Array | null {
  try {
    const packed = value.replace(/-/g, '+').replace(/_/g, '/');
    return Uint8Array.from(atob(packed), (one) => one.charCodeAt(0));
  } catch {
    return null;
  }
}

/** What was packed as base64 behind a few letters. Null when it was not. */
export function textIn(value: string, start: string): string | null {
  const bytes = value.startsWith(start) ? bytesIn(value.slice(start.length)) : null;
  try {
    return bytes && new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** The number (`sint64`) in a message of Protocol Buffers, at a path of fields such as `2.1`. */
export function numberIn(value: string, path: string): string | null {
  const bytes = bytesIn(value);
  const wanted = path.split('.').map(Number);
  const last = wanted.pop();
  const inner = wanted.reduce<Uint8Array | null>((message, field) => {
    const found = message && fieldsOf(message)?.get(field);
    return found instanceof Uint8Array ? found : null;
  }, bytes);
  const number = inner && fieldsOf(inner)?.get(last ?? 0);
  if (typeof number !== 'bigint') return null;
  // The sign is in the last bit.
  return String((number >> 1n) ^ -(number & 1n));
}

const END = 0x80;

/** The fields of a message by their number, the last of each. Null when the bytes are no message. */
function fieldsOf(bytes: Uint8Array): Map<number, bigint | Uint8Array> | null {
  const fields = new Map<number, bigint | Uint8Array>();
  let at = 0;
  const varint = (): bigint | null => {
    let number = 0n;
    for (let shift = 0n; shift < 70n; shift += 7n) {
      const byte = bytes[at];
      if (byte === undefined) return null;
      at += 1;
      number |= BigInt(byte % END) << shift;
      if (byte < END) return BigInt.asUintN(64, number);
    }
    return null;
  };
  while (at < bytes.length) {
    const tag = varint();
    if (tag === null || tag >> 3n === 0n) return null;
    const field = Number(tag >> 3n);
    const type = Number(tag & 7n);
    if (type === 0) {
      const number = varint();
      if (number === null) return null;
      fields.set(field, number);
      continue;
    }
    const length = type === 1 ? 8 : type === 5 ? 4 : type === 2 ? Number(varint() ?? -1n) : -1;
    if (length < 0 || at + length > bytes.length) return null;
    fields.set(field, bytes.subarray(at, at + length));
    at += length;
  }
  return fields;
}
