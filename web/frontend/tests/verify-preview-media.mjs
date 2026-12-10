// Run only against the operator's exact protected Preview URL, using the
// short-lived development OIDC token from the linked Vercel project.
// Never send that token to a publisher or print it, including on error.
import { chromium } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";

const target = new URL(process.argv[2] || "https://invalid.invalid");
if (target.protocol !== "https:" || !target.hostname.endsWith(".vercel.app") || target.username || target.password || target.port || target.pathname !== "/" || target.search || target.hash) throw new Error("Specify an exact authorized Vercel Preview origin.");
const token = process.env.VERCEL_OIDC_TOKEN;
if (!token) { console.error("BLOCKED: No short-lived Vercel OIDC token available in the linked development environment."); process.exit(2); }

const browser = await chromium.launch({ channel: process.env.DOWNLOADER_BROWSER_CHANNEL || "msedge", headless: true });
let stage = "preview navigation";
try {
  const context = await browser.newContext({ acceptDownloads: true, serviceWorkers: "block" });
  // Fetch only the exact authorized origin with a token. Prevent route.fetch
  // from following redirects with authentication headers. Other requests,
  // especially the publisher media, go directly through the browser.
  await context.route(url => url.origin === target.origin, async route => {
    try {
      const response = await route.fetch({ headers: { ...route.request().headers(), "x-vercel-trusted-oidc-idp-token": token }, maxRedirects: 0, timeout: 20000 });
      await route.fulfill({ response });
    } catch { await route.abort().catch(() => {}); }
  });
  const page = await context.newPage();
  let serverWrites = 0;
  page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname === "/api/downloads") serverWrites++; });
  const navigation = await page.goto(target.origin, { waitUntil: "domcontentloaded", timeout: 30000 });
  if (!navigation || navigation.status() !== 200 || new URL(page.url()).origin !== target.origin) throw new Error("Preview authentication or navigation failed");
  const panel = page.getByRole("region", { name: "Direct media downloads" });
  await panel.waitFor({ timeout: 15000 });
  stage = "metadata mode health";
  const health = await page.evaluate(async () => { const r = await fetch("/api/health"); return { status: r.status, body: await r.json() }; });
  if (health.status !== 200 || health.body.scope !== "metadata-only") throw new Error("Unexpected health scope");
  for (const sample of [
    { format: "MP4", filename: "flower.mp4", bytes: 1128375, md5: "a2b96faeb02581770a4736f61bd3b6b7" },
    { format: "WebM", filename: "flower.webm", bytes: 554058, md5: "d839421c2c9dc8a85b76217686431452" },
  ]) {
    stage = `live ${sample.format} browser download`;
    await panel.getByRole("button", { name: `Use ${sample.format} sample` }).click();
    await panel.getByLabel("I have permission to download this file.").check();
    const pending = page.waitForEvent("download", { timeout: 30000 });
    await panel.getByRole("button", { name: "Download media file" }).click();
    const download = await pending;
    if (await download.failure()) throw new Error("Download failed");
    const data = await readFile(await download.path());
    if (download.suggestedFilename() !== sample.filename || data.length !== sample.bytes || createHash("md5").update(data).digest("hex") !== sample.md5) throw new Error("File integrity mismatch");
    console.log(JSON.stringify({ result: "PASS", stage, filename: sample.filename, bytes: data.length, md5: sample.md5 }));
    await panel.getByRole("button", { name: "Clear prepared file" }).click();
  }
  stage = "YouTube metadata regression";
  await page.getByLabel("YouTube URL").fill("https://www.youtube.com/watch?v=aqz-KE-bpKQ");
  await page.getByRole("button", { name: "Analyze", exact: true }).click();
  await page.getByRole("heading", { name: /Big Buck Bunny/ }).waitFor({ timeout: 20000 });
  if (!await page.getByLabel("Video quality").isVisible()) throw new Error("Missing download settings");
  const youtubePanel = page.getByRole("region", { name: "New download" });
  const downloadButton = youtubePanel.getByRole("button", { name: /Download$/ });
  if (!await downloadButton.isVisible() || !await downloadButton.isEnabled()) throw new Error("Missing download button");
  await downloadButton.click();
  await youtubePanel.getByRole("alert").filter({ hasText: "No download was started" }).waitFor({ timeout: 10000 });
  if (serverWrites) throw new Error("Unexpected server download activity");
  console.log(JSON.stringify({ result: "PASS", stage, health: health.status, metadataMode: true, serverDownloadPosts: serverWrites }));
} catch {
  console.error(`FAIL at ${stage}; no authentication headers or upstream response details are printed.`);
  process.exitCode = 1;
} finally { await browser.close(); }