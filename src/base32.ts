/** Crockford Base32 alphabet: no I, L, O, or U. */
export const BASE32_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

const ALPHABET_VALUES: ReadonlyMap<string, number> = new Map(
  Array.from(BASE32_ALPHABET, (char, index) => [char, index] as const),
);

/** Encode bytes as uppercase Crockford Base32, most significant bit first. */
export function encodeBase32(bytes: Uint8Array): string {
  let output = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      output += BASE32_ALPHABET[(buffer >> bits) & 31] ?? '';
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(buffer << (5 - bits)) & 31] ?? '';
  }
  return output;
}

/** Decode canonical uppercase Crockford Base32. Invalid input throws RangeError. */
export function decodeBase32(text: string): Uint8Array {
  const output: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of text) {
    const value = ALPHABET_VALUES.get(char);
    if (value === undefined) {
      throw new RangeError(`Invalid Base32 character: ${JSON.stringify(char)}`);
    }
    buffer = (buffer << 5) | value;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      output.push((buffer >> bits) & 0xff);
      buffer &= (1 << bits) - 1;
    }
  }
  if (bits >= 5 || buffer !== 0) {
    throw new RangeError('Invalid Base32 padding');
  }
  return Uint8Array.from(output);
}
