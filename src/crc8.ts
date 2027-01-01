const CRC8_POLYNOMIAL = 0x07;

/**
 * CRC-8/ATM: polynomial 0x07, initial value 0x00, no reflection, xorout 0x00.
 * Check value for the ASCII bytes "123456789" is 0xF4.
 */
export function crc8(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let crc = 0;
  for (let i = start; i < end; i++) {
    crc ^= bytes[i] ?? 0;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x80) !== 0 ? ((crc << 1) ^ CRC8_POLYNOMIAL) & 0xff : (crc << 1) & 0xff;
    }
  }
  return crc;
}
