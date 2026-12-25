const CHUNK_BYTES = 0x6000; // 24 KiB (multiple of 3) avoids call-stack limits

export function encodeBytesToBase64(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return '';
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.byteLength; offset += CHUNK_BYTES) {
    const slice = bytes.subarray(
      offset,
      Math.min(bytes.byteLength, offset + CHUNK_BYTES),
    );
    let binary = '';
    for (let i = 0; i < slice.length; i++) {
      binary += String.fromCharCode(slice[i] ?? 0);
    }
    chunks.push(binary);
  }
  return btoa(chunks.join(''));
}

export function decodeBase64ToBytes(
  rawBase64: string,
): Uint8Array<ArrayBuffer> {
  const cleaned = rawBase64.trim();
  if (cleaned.length === 0) {
    return new Uint8Array(new ArrayBuffer(0));
  }
  const binary = atob(cleaned);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
