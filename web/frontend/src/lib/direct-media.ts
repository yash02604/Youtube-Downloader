// Browser-only, public, explicitly approved media files. No extractor or proxy.
export const MAX_DIRECT_MEDIA_BYTES = 64 * 1024 * 1024;
export const DIRECT_MEDIA_TIMEOUT_MS = 120_000;
export const DIRECT_MEDIA_SAMPLES = {
  mp4: "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4",
  webm: "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.webm",
} as const;

const mediaTypes = { mp4: "video/mp4", webm: "video/webm" } as const;
type Extension = keyof typeof mediaTypes;

export class DirectMediaError extends Error {}

function parsePublicMedia(input: string) {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new DirectMediaError("Enter a valid HTTPS MP4 or WebM file URL.");
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash ||
      !host.includes(".") || host.endsWith(".") || !/^[a-z0-9.-]+$/.test(host) || /^[\d.]+$/.test(host) ||
      /(?:^|\.)(?:localhost|local|internal|test|example|invalid|onion)$/.test(host)) {
    throw new DirectMediaError("Use a public HTTPS media URL without credentials, a custom port, query, or fragment.");
  }
  if (/(?:^|\.)(?:youtube\.com|youtu\.be|googlevideo\.com|youtube-nocookie\.com|ytimg\.com|youtubei\.googleapis\.com)\.?$/.test(host)) {
    throw new DirectMediaError("YouTube links are supported for metadata only, not direct media downloads.");
  }
  const match = url.pathname.match(/\/([^/]+)\.(mp4|webm)$/i);
  if (!match) throw new DirectMediaError("Choose a direct MP4 or WebM file, not a web page or playlist.");
  const extension = match[2].toLowerCase() as Extension;
  let stem = match[1].replace(/[^a-z0-9_-]/gi, "_").slice(0, 80);
  if (!stem || /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(stem)) stem = "video";
  return { url: url.href, extension, mime: mediaTypes[extension], filename: `${stem}.${extension}` };
}

export function approveDirectMedia(input: string, extra = process.env.NEXT_PUBLIC_DIRECT_MEDIA_URLS || "") {
  const media = parsePublicMedia(input);
  const approved = new Set<string>(Object.values(DIRECT_MEDIA_SAMPLES));
  // Only exact, reviewed URLs configured at build time; never arbitrary hosts.
  for (const item of extra.split(",")) {
    if (!item.trim()) continue;
    try { approved.add(parsePublicMedia(item).url); } catch { /* invalid configuration fails closed */ }
  }
  if (!approved.has(media.url)) throw new DirectMediaError("This media URL is not on the approved source list. Use an available sample or ask the site owner to approve the publisher's direct file URL.");
  return media;
}

function hasMediaSignature(bytes: Uint8Array, extension: Extension) {
  if (extension === "webm") return bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  return bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
}

export async function fetchDirectMedia(input: string, options: {
  signal: AbortSignal;
  onProgress?: (received: number, total: number | null) => void;
}) {
  const media = approveDirectMedia(input);
  let response: Response;
  try {
    response = await fetch(media.url, {
      mode: "cors", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
      cache: "no-store", signal: options.signal,
    });
  } catch {
    if (options.signal.aborted) throw new DirectMediaError("Download cancelled or timed out.");
    throw new DirectMediaError("The source could not be reached directly by your browser. The publisher must permit cross-origin downloads; redirects and proxies are not supported.");
  }
  const reject = async (message: string) => {
    await response.body?.cancel().catch(() => {});
    throw new DirectMediaError(message);
  };
  if (response.status !== 200 || !response.body) return reject("The source did not return a complete media file.");
  if ((response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase() !== media.mime) return reject("The source did not return the expected video format.");
  const length = response.headers.get("content-length");
  const total = length === null ? null : Number(length);
  if (total !== null && (!Number.isSafeInteger(total) || total <= 0 || total > MAX_DIRECT_MEDIA_BYTES)) return reject("This browser download supports files up to 64 MiB.");
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  const signature = new Uint8Array(12);
  try {
    options.onProgress?.(0, total);
    for (;;) {
      if (options.signal.aborted) throw new DirectMediaError("Download cancelled or timed out.");
      const { value, done } = await reader.read();
      if (done) break;
      if (!value?.byteLength) continue;
      if (received + value.byteLength > MAX_DIRECT_MEDIA_BYTES || (total !== null && received + value.byteLength > total)) {
        throw new DirectMediaError("The source exceeded the permitted download size.");
      }
      if (received < signature.length) signature.set(value.subarray(0, signature.length - received), received);
      chunks.push(new Uint8Array(value));
      received += value.byteLength;
      options.onProgress?.(received, total);
    }
    if (options.signal.aborted) throw new DirectMediaError("Download cancelled or timed out.");
    if (!received || (total !== null && received !== total)) throw new DirectMediaError("The media file was incomplete.");
    if (!hasMediaSignature(signature.subarray(0, Math.min(received, signature.length)), media.extension)) throw new DirectMediaError("The returned file does not match its declared video format.");
    return { blob: new Blob(chunks, { type: media.mime }), filename: media.filename, bytes: received };
  } catch (error) {
    await reader.cancel().catch(() => {});
    if (error instanceof DirectMediaError) throw error;
    throw new DirectMediaError(options.signal.aborted ? "Download cancelled or timed out." : "The media transfer was interrupted. Try again.");
  } finally {
    reader.releaseLock();
  }
}