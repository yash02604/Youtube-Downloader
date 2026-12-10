import { afterEach, expect, it, vi } from "vitest";
import config from "../next.config";

afterEach(() => vi.unstubAllEnvs());

it.each([
  ["1", "1", []],
  ["1", "0", []],
  ["", "", []],
  ["", "1", [{ source: "/api/:path*", destination: "http://127.0.0.1:8000/api/:path*" }]],
] as const)("keeps loopback routing opt-in and outside Vercel (%s, %s)", async (vercel, local, expected) => {
  vi.stubEnv("VERCEL", vercel);
  vi.stubEnv("DOWNLOADER_LOCAL_WEB", local);
  expect(await config.rewrites?.()).toEqual(expected);
});