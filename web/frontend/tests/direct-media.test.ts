// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { approveDirectMedia, DIRECT_MEDIA_SAMPLES, fetchDirectMedia, MAX_DIRECT_MEDIA_BYTES } from "../src/lib/direct-media";

const mp4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);
const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02, 0x03, 0x04]);
const signal = () => new AbortController().signal;
const response = (body: BodyInit | null = mp4, headers: Record<string, string> = { "content-type": "video/mp4" }, status = 200) => new Response(body, { status, headers });
afterEach(() => vi.unstubAllGlobals());

describe("explicit direct media admission", () => {
  it("supports the two published samples and exact configured public URLs", () => {
    expect(approveDirectMedia(DIRECT_MEDIA_SAMPLES.mp4)).toMatchObject({ mime: "video/mp4", filename: "flower.mp4" });
    expect(approveDirectMedia(DIRECT_MEDIA_SAMPLES.webm)).toMatchObject({ mime: "video/webm", filename: "flower.webm" });
    const owned = "https://media.mysite.org/movies/CON.MP4";
    expect(approveDirectMedia(owned, owned).filename).toBe("video.mp4");
    expect(() => approveDirectMedia("https://media.mysite.org/other.mp4", owned)).toThrow(/approved source list/);
  });
  it.each([
    "http://media.mysite.org/a.mp4", "file:///tmp/a.mp4", "https://127.0.0.1/a.mp4", "https://[::1]/a.mp4", "https://host.local/a.mp4", "https://host.local./a.mp4", "https://a:b@media.mysite.org/a.mp4", "https://media.mysite.org:8443/a.mp4", "https://media.mysite.org/a.mp4?secret=1", "https://media.mysite.org/a.mp4#fragment", "https://www.youtube.com/watch?v=aqz-KE-bpKQ", "https://r1.googlevideo.com/a.mp4", "https://youtu.be/a.mp4", "https://media.mysite.org/playlist.m3u8", "https://media.mysite.org/a.html", "https://media.mysite.org/a.exe",
  ])("fails closed even when configured: %s", url => expect(() => approveDirectMedia(url, url)).toThrow());
  it("rejects an unapproved URL before any network request", async () => {
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    await expect(fetchDirectMedia("https://media.mysite.org/a.mp4", { signal: signal() })).rejects.toThrow(/approved source list/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("bounded browser fetch", () => {
  it("downloads MP4 using credential-free CORS and reports progress", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(mp4, { "content-type": "video/mp4", "content-length": String(mp4.length) }));
    vi.stubGlobal("fetch", fetchMock);
    const onProgress = vi.fn(); const s = signal();
    const result = await fetchDirectMedia(DIRECT_MEDIA_SAMPLES.mp4, { signal: s, onProgress });
    expect(fetchMock).toHaveBeenCalledWith(DIRECT_MEDIA_SAMPLES.mp4, expect.objectContaining({ mode: "cors", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", signal: s }));
    expect(result.filename).toBe("flower.mp4"); expect(result.bytes).toBe(mp4.length);
    expect(new Uint8Array(await result.blob.arrayBuffer())).toEqual(mp4);
    expect(onProgress).toHaveBeenLastCalledWith(mp4.length, mp4.length);
  });
  it("accepts WebM with a split signature and no length header", async () => {
    const body = new ReadableStream({ start(c) { c.enqueue(webm.slice(0, 2)); c.enqueue(webm.slice(2)); c.close(); } });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(body, { "content-type": "video/webm; codecs=vp8" })));
    const result = await fetchDirectMedia(DIRECT_MEDIA_SAMPLES.webm, { signal: signal() });
    expect(result.filename).toBe("flower.webm"); expect(result.blob.type).toBe("video/webm");
    expect(new Uint8Array(await result.blob.arrayBuffer())).toEqual(webm);
  });
  it.each([
    { status: 206, type: "video/mp4", length: "12", pattern: /complete media/ },
    { status: 403, type: "video/mp4", length: "12", pattern: /complete media/ },
    { status: 200, type: "text/html", length: "12", pattern: /expected video format/ },
    { status: 200, type: "video/mp4", length: String(MAX_DIRECT_MEDIA_BYTES + 1), pattern: /64 MiB/ },
    { status: 200, type: "video/mp4", length: "0", pattern: /64 MiB/ },
    { status: 200, type: "video/mp4", length: "x", pattern: /64 MiB/ },
    { status: 200, type: "video/mp4", length: "13", pattern: /incomplete/ },
    { status: 200, type: "video/mp4", length: "11", pattern: /exceeded/ },
  ])("rejects unsafe or incomplete response $status $type $length", async ({ status, type, length, pattern }) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(mp4, { "content-type": type, "content-length": length }, status)));
    await expect(fetchDirectMedia(DIRECT_MEDIA_SAMPLES.mp4, { signal: signal() })).rejects.toThrow(pattern);
  });
  it("rejects a fake MP4 payload even when MIME is valid", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(new Uint8Array(32))));
    await expect(fetchDirectMedia(DIRECT_MEDIA_SAMPLES.mp4, { signal: signal() })).rejects.toThrow(/does not match/);
  });
  it("enforces the byte cap even without a content length", async () => {
    // Leave additional bytes queued after the cap so cancellation is observable.
    let remaining = 70;
    const chunk = new Uint8Array(1024 * 1024);
    const cancel = vi.fn();
    const body = new ReadableStream({ pull(c) { if (remaining--) c.enqueue(chunk); else c.close(); }, cancel });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(body)));
    await expect(fetchDirectMedia(DIRECT_MEDIA_SAMPLES.mp4, { signal: signal() })).rejects.toThrow(/exceeded/);
    expect(cancel).toHaveBeenCalled();
  });
  it("does not expose upstream exception text", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("private URL secret")));
    await expect(fetchDirectMedia(DIRECT_MEDIA_SAMPLES.mp4, { signal: signal() })).rejects.toThrow(/could not be reached directly/);
  });
  it("stops a cancelled transfer", async () => {
    const controller = new AbortController();
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => { controller.abort(); throw new Error("aborted"); }));
    await expect(fetchDirectMedia(DIRECT_MEDIA_SAMPLES.mp4, { signal: controller.signal })).rejects.toThrow(/cancelled/);
  });
});