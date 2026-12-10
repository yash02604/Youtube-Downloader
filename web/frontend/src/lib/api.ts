export const videoQualities = [
  "Best Available",
  "Best MP4 Compatible",
  "2160p / 4K",
  "1440p / 2K",
  "1080p",
  "720p",
  "480p",
  "360p",
] as const;
export const audioQualities = [
  "Best Original Audio",
  "MP3 High Quality",
] as const;
export type Action = "pause" | "resume" | "cancel" | "remove";
export interface Metadata {
  title: string | null;
  metadata_only?: boolean;
  channel?: string | null;
  uploader?: string | null;
  duration?: number | null;
  thumbnail?: string | null;
  resolutions?: number[] | null;
  subtitles?: string[] | null;
  automatic_subtitles?: string[] | null;
  formats: {
    format_id?: string | null;
    height?: number | null;
    fps?: number | null;
    vcodec?: string | null;
    acodec?: string | null;
    ext?: string | null;
  }[];
}
export interface Job {
  id: string;
  title?: string | null;
  filename?: string | null;
  status: string;
  stage?: string | null;
  profile?: string | null;
  quality?: string | null;
  progress?: number | null;
  downloaded?: number | null;
  file_size?: number | null;
  speed?: number | null;
  eta?: number | null;
  error_category?: string | null;
  error?: string | null;
  playlist_title?: string | null;
  playlist_index?: number | null;
  playlist_count?: number | null;
}
export interface DownloadInput {
  url: string;
  filename?: string;
  destination: string;
  download_type: "Video" | "Audio Only";
  video_quality: (typeof videoQualities)[number];
  audio_quality: (typeof audioQualities)[number];
  subtitle_languages: string[];
  download_subtitles: boolean;
  embed_subtitles: boolean;
  save_thumbnail: boolean;
  embed_thumbnail: boolean;
  embed_metadata: boolean;
}
export interface DownloadEvent {
  download_id: string;
  status?: string;
  kind: string;
  stage?: string | null;
  filename?: string | null;
  downloaded_bytes?: number;
  total_bytes?: number;
  speed?: number;
  eta?: number;
  progress?: number;
  error_category?: string | null;
  error_message?: string | null;
}
export const API_URL = (
  process.env.NODE_ENV === "production"
    ? ""
    : process.env.NEXT_PUBLIC_DOWNLOADER_API_URL || "http://localhost:8000"
).replace(/\/$/, "");
const analysisErrorMessages = {
  LOGIN_REQUIRED: "YouTube requires sign-in or verification for this video. This app cannot complete that verification. For your own uploads, use YouTube Studio to download them.",
  JS_RUNTIME_UNAVAILABLE: "The server's YouTube JavaScript runtime is unavailable.",
  EJS_UNAVAILABLE: "The server's YouTube challenge solver is unavailable.",
  PO_TOKEN_REQUIRED: "YouTube requires additional playback verification on this server.",
  PO_PROVIDER_UNAVAILABLE: "The server's playback verification provider is unavailable.",
  PO_PROVIDER_INITIALIZATION_FAILED: "The server's playback verification provider could not start.",
  PO_TOKEN_GENERATION_FAILED: "YouTube playback verification could not be completed.",
  UPSTREAM_REJECTED: "YouTube rejected the video analysis request.",
  ANALYSIS_FAILED: "The video could not be analyzed.",
  METADATA_NOT_CONFIGURED: "The official metadata API is not configured on this server.",
  METADATA_QUOTA: "The official metadata API quota is exhausted. Try again after the quota resets.",
  METADATA_DENIED: "The official metadata API denied this request.",
  METADATA_UNAVAILABLE: "The official metadata API is unavailable.",
  METADATA_NOT_FOUND: "The video is not available through the official metadata API.",
} as const;
type AnalysisErrorCode = keyof typeof analysisErrorMessages;
export class ApiError extends Error {
  constructor(public status: number, public code?: AnalysisErrorCode) {
    super(
      code ? analysisErrorMessages[code] : status === 400
        ? "Enter a supported YouTube URL and check the download options."
        : status === 404
          ? "The video or download is not available."
          : status === 409
            ? "This request conflicts with the current download state."
            : status === 503 || status === 0
              ? "Downloader service is not available."
              : "The request could not be completed.",
    );
  }
}
async function request<T>(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(API_URL + path, {
      method,
      cache: "no-store",
      credentials: "same-origin",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(120000)])
        : AbortSignal.timeout(120000),
    });
  } catch {
    throw new ApiError(0);
  }
  if (!response.ok) {
    let code: AnalysisErrorCode | undefined;
    if (path === "/api/analyze") {
      try {
        const payload: unknown = await response.json();
        if (
          payload !== null && typeof payload === "object" && "code" in payload &&
          typeof payload.code === "string" &&
          Object.hasOwn(analysisErrorMessages, payload.code)
        ) {
          code = payload.code as AnalysisErrorCode;
        }
      } catch {
        // Non-JSON errors retain the safe HTTP status fallback.
      }
    }
    throw new ApiError(response.status, code);
  }
  return response.json();
}
export const api = {
  health: (signal?: AbortSignal) =>
    request<{ status: string; scope?: string }>("/api/health", "GET", undefined, signal),
  analyze: (url: string, signal?: AbortSignal) =>
    request<Metadata>("/api/analyze", "POST", { url }, signal),
  list: (signal?: AbortSignal) =>
    request<Job[]>("/api/downloads", "GET", undefined, signal),
  get: (id: string) => request<Job>("/api/downloads/" + encodeURIComponent(id)),
  create: (input: DownloadInput) =>
    request<{ id: string }>("/api/downloads", "POST", input),
  action: (id: string, action: Action) =>
    request<Job | { id: string; removed: boolean }>(
      "/api/downloads/" +
        encodeURIComponent(id) +
        (action === "remove" ? "" : "/" + action),
      action === "remove" ? "DELETE" : "POST",
    ),
};
export function errorText(error: unknown) {
  return error instanceof ApiError
    ? error.message
    : "The request could not be completed.";
}
