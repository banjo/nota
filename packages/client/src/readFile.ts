/**
 * A response's body, or its first `limit` bytes: reading stops there even
 * when the server sends the whole file (it ignored the Range).
 */
export async function readCapped(res: Response, limit?: number): Promise<ArrayBuffer> {
  if (limit === undefined || !res.body) {
    const buf = await res.arrayBuffer();
    return limit === undefined ? buf : buf.slice(0, limit);
  }
  const reader = res.body.getReader();
  const out = new Uint8Array(limit);
  let n = 0;
  while (n < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    const take = Math.min(value.length, limit - n);
    out.set(value.subarray(0, take), n);
    n += take;
  }
  if (n >= limit) void reader.cancel().catch(() => undefined);
  return out.buffer.slice(0, n);
}
