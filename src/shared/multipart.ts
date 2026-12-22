export type MultipartPart =
  | { name: string; value: string }
  | { name: string; filename: string; contentType: string; data: Uint8Array };

const enc = new TextEncoder();

function esc(s: string): string {
  return s.replace(/\r/g, '%0D').replace(/\n/g, '%0A').replace(/"/g, '%22');
}

function randomBoundary(): string {
  let s = '----fxshot';
  for (let i = 0; i < 24; i++) s += Math.floor(Math.random() * 16).toString(16);
  return s;
}

export function buildMultipart(parts: MultipartPart[], boundary: string = randomBoundary()): { body: Uint8Array; contentType: string } {
  const chunks: Uint8Array[] = [];
  const crlf = '\r\n';
  for (const p of parts) {
    let head = `--${boundary}${crlf}`;
    if ('filename' in p) {
      head += `Content-Disposition: form-data; name="${esc(p.name)}"; filename="${esc(p.filename)}"${crlf}`;
      head += `Content-Type: ${p.contentType.replace(/[\r\n]/g, '')}${crlf}${crlf}`;
      chunks.push(enc.encode(head), p.data, enc.encode(crlf));
    } else {
      head += `Content-Disposition: form-data; name="${esc(p.name)}"${crlf}${crlf}`;
      chunks.push(enc.encode(head + p.value + crlf));
    }
  }
  chunks.push(enc.encode(`--${boundary}--${crlf}`));
  let len = 0;
  for (const c of chunks) len += c.length;
  const body = new Uint8Array(len);
  let off = 0;
  for (const c of chunks) {
    body.set(c, off);
    off += c.length;
  }
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}
