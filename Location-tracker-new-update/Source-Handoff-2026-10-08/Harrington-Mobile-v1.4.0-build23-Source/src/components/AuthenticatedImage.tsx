import { useEffect, useRef, useState } from "react";
import { File, Paths } from "expo-file-system";
import {
  Image,
  type ImageProps,
  type ImageStyle,
  type StyleProp,
} from "react-native";
import { refresh } from "../api/auth";
import { Session } from "../auth/session";
import { ENV } from "../config/env";
import { recordPerformance } from "../telemetry/performance";

type Props = Omit<ImageProps, "source" | "style"> & {
  cacheKey: string;
  path: string;
  style: StyleProp<ImageStyle>;
  onLoadError?: () => void;
};

const activeDownloads = new Map<string, Promise<string>>();

function cacheFilename(cacheKey: string, path: string): string {
  const safeKey = cacheKey.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
  const namespace = path.startsWith("/api/photos") ? "profile" : "chat";
  return `harrington-protected-${namespace}-${safeKey}.img`;
}

function removeFile(file: File) {
  try {
    if (file.exists) file.delete();
  } catch {
    // A later render can safely replace a stale cache entry.
  }
}

async function downloadWithCurrentToken(path: string, destination: File): Promise<string> {
  if (!Session.isFresh()) await refresh();
  let accessToken = Session.getAccess();
  if (!accessToken) throw new Error("A signed-in session is required to load this file.");

  const download = () => File.downloadFileAsync(
    `${ENV.BASE_URL}${path}`,
    destination,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
      idempotent: true,
    },
  );

  try {
    const downloaded = await download();
    return downloaded.uri;
  } catch (firstError) {
    removeFile(destination);
    if (!(await refresh())) throw firstError;
    accessToken = Session.getAccess();
    if (!accessToken) throw firstError;
    const downloaded = await download();
    return downloaded.uri;
  }
}

/** Downloads a file that needs the signed-in session once, then serves the phone's own copy. */
export async function loadProtectedFile(path: string, filename: string): Promise<string> {
  const destination = new File(Paths.cache, filename);
  if (destination.exists && (destination.size ?? 0) > 0) return destination.uri;
  removeFile(destination);

  const requestKey = destination.uri;
  const existing = activeDownloads.get(requestKey);
  if (existing) return existing;

  const pending = downloadWithCurrentToken(path, destination).finally(() => {
    activeDownloads.delete(requestKey);
  });
  activeDownloads.set(requestKey, pending);
  return pending;
}

const loadProtectedImage = (path: string, cacheKey: string) => loadProtectedFile(path, cacheFilename(cacheKey, path));

export function AuthenticatedImage({ cacheKey, onLoadError, path, style, ...props }: Props) {
  const [localUri, setLocalUri] = useState<string | null>(null);
  const onLoadErrorRef = useRef(onLoadError);
  onLoadErrorRef.current = onLoadError;

  useEffect(() => {
    let active = true;
    setLocalUri(null);
    void loadProtectedImage(path, cacheKey)
      .then((uri) => {
        if (active) setLocalUri(uri);
      })
      .catch((error) => {
        recordPerformance({ kind: "PHOTO_FAILURE", name: path.startsWith("/api/photos") ? "profile-photo" : "chat-attachment", success: false, detail: error instanceof Error ? error.message : "Protected image download failed." });
        if (active) onLoadErrorRef.current?.();
      });
    return () => {
      active = false;
    };
  }, [cacheKey, path]);

  if (!localUri) return null;
  return (
    <Image
      {...props}
      onError={() => {
        recordPerformance({ kind: "PHOTO_FAILURE", name: path.startsWith("/api/photos") ? "profile-photo-render" : "chat-attachment-render", success: false, detail: "Downloaded image could not be rendered." });
        removeFile(new File(localUri));
        setLocalUri(null);
        onLoadErrorRef.current?.();
      }}
      source={{ uri: localUri }}
      style={style}
    />
  );
}
