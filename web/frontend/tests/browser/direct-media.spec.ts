import { test, expect } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const base = "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.";

test("approved direct file is downloaded in the browser, not queued on the server", async ({ page }) => {
  const payload = Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);
  let requests = 0;
  let serverWrites = 0;
  page.on("request", request => { if (request.url().includes("/api/downloads") && request.method() === "POST") serverWrites++; });
  await page.route(base + "mp4", route => { requests++; return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "video/mp4" }, body: payload }); });
  await page.goto("/");
  const panel = page.getByRole("region", { name: "Direct media downloads" });
  const action = panel.getByRole("button", { name: "Download media file" });
  await panel.getByRole("button", { name: "Use MP4 sample" }).click();
  await expect(action).toBeDisabled();
  await panel.getByLabel("I have permission to download this file.").check();
  const pending = page.waitForEvent("download");
  await action.click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("flower.mp4");
  expect(await download.failure()).toBeNull();
  expect(await readFile((await download.path())!)).toEqual(payload);
  await expect(panel.getByRole("link", { name: /Save file: flower.mp4/ })).toBeVisible();
  const manualPending = page.waitForEvent("download");
  await panel.getByRole("link", { name: /Save file: flower.mp4/ }).click();
  const manual = await manualPending;
  expect(await readFile((await manual.path())!)).toEqual(payload);
  await panel.getByRole("button", { name: "Clear prepared file" }).click();
  await expect(panel.getByRole("link", { name: /Save file:/ })).toHaveCount(0);
  expect(requests).toBe(1); expect(serverWrites).toBe(0);
});

test("YouTube and unknown URLs fail without fetching media", async ({ page }) => {
  let requests = 0;
  await page.route("https://www.youtube.com/**", route => { requests++; return route.abort(); });
  await page.route("https://media.example.org/**", route => { requests++; return route.abort(); });
  await page.goto("/");
  const panel = page.getByRole("region", { name: "Direct media downloads" });
  for (const [url, message] of [["https://www.youtube.com/watch?v=aqz-KE-bpKQ", /public HTTPS|YouTube links/], ["https://media.example.org/video.mp4", /approved source list/]] as const) {
    await panel.getByLabel("Direct media URL").fill(url);
    await panel.getByLabel("I have permission to download this file.").check();
    await panel.getByRole("button", { name: "Download media file" }).click();
    await expect(panel.getByRole("alert")).toHaveText(message);
  }
  expect(requests).toBe(0);
});

test("cancelling an in-flight source request never saves a file", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let downloaded = false;
  page.on("download", () => { downloaded = true; });
  await page.route(base + "mp4", async route => {
    await gate;
    await route.abort().catch(() => {});
  });
  try {
    await page.goto("/");
    const panel = page.getByRole("region", { name: "Direct media downloads" });
    await panel.getByRole("button", { name: "Use MP4 sample" }).click();
    await panel.getByLabel("I have permission to download this file.").check();
    const requested = page.waitForRequest(base + "mp4");
    await panel.getByRole("button", { name: "Download media file" }).click();
    await requested;
    await panel.getByRole("button", { name: "Cancel media transfer" }).click();
    await expect(panel.getByText("Download cancelled.")).toBeVisible();
    await expect(panel.getByRole("link", { name: /Save file:/ })).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "Download media file" })).toBeEnabled();
    expect(downloaded).toBe(false);
  } finally { release(); }
});

for (const sample of [
  { extension: "MP4", filename: "flower.mp4", bytes: 1128375, md5: "a2b96faeb02581770a4736f61bd3b6b7" },
  { extension: "WebM", filename: "flower.webm", bytes: 554058, md5: "d839421c2c9dc8a85b76217686431452" },
]) {
  test(`live public ${sample.extension} sample downloads with exact bytes`, async ({ page }) => {
    test.skip(process.env.DIRECT_MEDIA_LIVE_SMOKE !== "1", "Opt-in live publisher test; no external media in ordinary regressions");
    await page.goto("/");
    const panel = page.getByRole("region", { name: "Direct media downloads" });
    await panel.getByRole("button", { name: `Use ${sample.extension} sample` }).click();
    await panel.getByLabel("I have permission to download this file.").check();
    const pending = page.waitForEvent("download", { timeout: 30000 });
    await panel.getByRole("button", { name: "Download media file" }).click();
    const download = await pending;
    expect(download.suggestedFilename()).toBe(sample.filename);
    expect(await download.failure()).toBeNull();
    const data = await readFile((await download.path())!);
    expect(data.length).toBe(sample.bytes);
    expect(createHash("md5").update(data).digest("hex")).toBe(sample.md5);
    await expect(panel.getByRole("link", { name: /Save file:/ })).toBeVisible();
  });
}