"use client";
import { FormEvent, useEffect, useRef, useState } from "react";
import { bytes } from "../lib/format";
import { DIRECT_MEDIA_SAMPLES, DIRECT_MEDIA_TIMEOUT_MS, DirectMediaError, fetchDirectMedia } from "../lib/direct-media";

export function DirectMediaForm() {
  const [url, setUrl] = useState("");
  const [authorized, setAuthorized] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ received: number; total: number | null } | null>(null);
  const [ready, setReady] = useState<{ url: string; filename: string; bytes: number } | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  const objectUrl = useRef<string | null>(null);

  function releaseFile() {
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = null;
    setReady(null);
  }

  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = null;
  }, []);

  function changeUrl(value: string) {
    releaseFile();
    setUrl(value);
    setAuthorized(false);
    setError("");
    setMessage("");
    setProgress(null);
  }

  async function start(event: FormEvent) {
    event.preventDefault();
    if (active.current || !authorized || !url.trim()) return;
    releaseFile();
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setProgress(null);
    setMessage("");
    setError("");
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, DIRECT_MEDIA_TIMEOUT_MS);
    try {
      const result = await fetchDirectMedia(url, { signal: controller.signal, onProgress: (received, total) => {
        if (active.current === controller) setProgress({ received, total });
      } });
      if (active.current !== controller) return;
      if (controller.signal.aborted) throw new DirectMediaError("Download cancelled or timed out.");
      const file = { url: URL.createObjectURL(result.blob), filename: result.filename, bytes: result.bytes };
      objectUrl.current = file.url;
      setReady(file);
      setMessage("File prepared. Check your browser downloads, or use Save file below if it did not start.");
      // Browsers may require a second user gesture after async fetching. Keep a real save link available.
      const link = document.createElement("a");
      link.href = file.url;
      link.download = file.filename;
      document.body.append(link);
      try { link.click(); } catch { /* manual save remains available */ } finally { link.remove(); }
    } catch (err) {
      if (active.current === controller) {
        if (timedOut) setError("The transfer timed out. Try a smaller file or a faster connection.");
        else if (controller.signal.aborted) setMessage("Download cancelled.");
        else setError(err instanceof DirectMediaError ? err.message : "The browser could not prepare the media file.");
      }
    } finally {
      clearTimeout(timer);
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <section className="panel direct-media" aria-labelledby="direct-media-heading">
      <h2 id="direct-media-heading">Direct media downloads</h2>
      <p className="caption">Download an approved public MP4 or WebM file directly to your device. No server-side media transfer. This panel does not download from YouTube.</p>
      <div className="direct-media-actions">
        <button type="button" disabled={busy} onClick={() => changeUrl(DIRECT_MEDIA_SAMPLES.mp4)}>Use MP4 sample</button>
        <button type="button" disabled={busy} onClick={() => changeUrl(DIRECT_MEDIA_SAMPLES.webm)}>Use WebM sample</button>
      </div>
      <form onSubmit={start}>
        <label htmlFor="direct-media-url">Direct media URL</label>
        <input id="direct-media-url" type="url" required maxLength={2048} value={url} disabled={busy} placeholder="https://publisher.example/video.mp4" onChange={event => changeUrl(event.target.value)} />
        <label className="check"><input type="checkbox" checked={authorized} disabled={busy} onChange={event => { setAuthorized(event.target.checked); if (!event.target.checked) { releaseFile(); setMessage(""); } }} />I have permission to download this file.</label>
        <p className="caption">Approved direct links only · Maximum 64 MiB · Publisher must permit browser access · No redirects or conversion.</p>
        <div className="direct-media-actions">
          <button type="submit" className="primary" disabled={busy || !authorized || !url.trim()}>{busy ? "Preparing file…" : "Download media file"}</button>
          {busy && <button type="button" onClick={() => active.current?.abort()}>Cancel media transfer</button>}
        </div>
      </form>
      {busy && progress && <div className="direct-media-progress"><progress aria-label="Media transfer progress" max={progress.total || undefined} value={progress.total ? progress.received : undefined} /> <span>{bytes(progress.received)}{progress.total ? ` / ${bytes(progress.total)}` : ""}</span></div>}
      {error && <p className="message error" role="alert">{error}</p>}
      {message && <p className="message" role="status">{message}</p>}
      {ready && <div className="direct-media-actions"><a className="direct-media-save" href={ready.url} download={ready.filename}>Save file: {ready.filename} ({bytes(ready.bytes)})</a><button type="button" onClick={() => { releaseFile(); setMessage(""); setProgress(null); }}>Clear prepared file</button></div>}
      <p className="caption">Sample files: <a href="https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/video" target="_blank" rel="noreferrer">MDN Web Docs video examples</a> (CC0 media). Browser download settings determine the final folder.</p>
    </section>
  );
}