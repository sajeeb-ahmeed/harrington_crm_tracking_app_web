import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
import type { ImagePickerAsset } from "expo-image-picker";
import { File, UploadType } from "expo-file-system";
import { Session } from "../auth/session";
import { ENV } from "../config/env";
import { refresh } from "./auth";
import { ApiError } from "./client";
import { withDeadline } from "./deadline";
import type { UploadOptions } from "expo-file-system";

async function uploadWithDeadline(file: NativeUploadFile, url: string, options: UploadOptions) {
  const controller = new AbortController();
  try {
    return await withDeadline(new File(file.uri).upload(url, { ...options, signal: controller.signal }), 120_000,
      "Upload timed out. Check your connection and retry; your selected file has been kept.");
  } finally {
    controller.abort();
  }
}

export type NativeUploadFile = {
  uri: string;
  name: string;
  type: string;
};

type PrepareImageOptions = {
  prefix: "profile" | "chat";
  maxDimension: number;
  quality: number;
};

/**
 * Re-encodes picker output to a bounded JPEG before it reaches React Native's
 * multipart bridge. This keeps HEIC and very large camera images compatible
 * with the server's signature validation and upload limits.
 */
export async function prepareImageForUpload(
  asset: ImagePickerAsset,
  options: PrepareImageOptions,
): Promise<NativeUploadFile> {
  const longestSide = Math.max(asset.width || 0, asset.height || 0);
  const actions = longestSide > options.maxDimension
    ? asset.width >= asset.height
      ? [{ resize: { width: options.maxDimension } }]
      : [{ resize: { height: options.maxDimension } }]
    : [];
  const result = await manipulateAsync(asset.uri, actions, {
    compress: options.quality,
    format: SaveFormat.JPEG,
  });
  return {
    uri: result.uri,
    name: `${options.prefix}-${Date.now()}.jpg`,
    type: "image/jpeg",
  };
}

function parseUploadBody(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

/**
 * Uses Expo FileSystem's native multipart transport. This avoids both React
 * Native's legacy `{ uri, name, type }` part and Expo's WinterCG FormData
 * conversion, the two incompatible serializers that produced
 * "Unsupported FormDataPart implementation" on installed Android builds.
 */
export async function uploadNativeFileJson<T>(
  path: string,
  fieldName: string,
  file: NativeUploadFile,
  parameters: Record<string, string> = {},
  retry = true,
): Promise<T> {
  if (!Session.isFresh()) await refresh();
  const access = Session.getAccess();
  if (!access) throw new ApiError("Sign in again before uploading a file.", 401, null);

  const result = await uploadWithDeadline(file, `${ENV.BASE_URL}${path}`, {
    httpMethod: "POST",
    uploadType: UploadType.MULTIPART,
    fieldName,
    mimeType: file.type,
    parameters,
    headers: {
      Authorization: `Bearer ${access}`,
      "X-Client-Platform": "native",
      "X-Harrington-App-Version": ENV.APP_VERSION,
      "X-Harrington-Build-Number": String(ENV.BUILD_NUMBER),
    },
  });
  const data = parseUploadBody(result.body);
  if (result.status === 401 && retry && await refresh()) {
    return uploadNativeFileJson<T>(path, fieldName, file, parameters, false);
  }
  if (result.status < 200 || result.status >= 300) {
    const message = data && typeof data === "object" && "error" in data
      ? String((data as { error: unknown }).error)
      : `Upload failed (${result.status}).`;
    throw new ApiError(message, result.status, data);
  }
  if (!data) throw new ApiError("The upload server returned an invalid response.", result.status, null);
  return data as T;
}

export async function uploadNativeBinaryFileJson<T>(
  path: string,
  file: NativeUploadFile,
  parameters: Record<string, string> = {},
  retry = true,
): Promise<T> {
  if (!Session.isFresh()) await refresh();
  const access = Session.getAccess();
  if (!access) throw new ApiError("Sign in again before uploading a file.", 401, null);
  const query = Object.entries(parameters)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join("&");
  const result = await uploadWithDeadline(file, `${ENV.BASE_URL}${path}${query ? `?${query}` : ""}`, {
    httpMethod: "PUT",
    uploadType: UploadType.BINARY_CONTENT,
    headers: {
      Authorization: `Bearer ${access}`,
      "Content-Type": file.type,
      "X-Upload-Filename": file.name,
      "X-Client-Platform": "native",
      "X-Harrington-App-Version": ENV.APP_VERSION,
      "X-Harrington-Build-Number": String(ENV.BUILD_NUMBER),
    },
  });
  const data = parseUploadBody(result.body);
  if (result.status === 401 && retry && await refresh()) {
    return uploadNativeBinaryFileJson<T>(path, file, parameters, false);
  }
  // Older servers know only the multipart route. This keeps the OTA safe while
  // the new binary endpoint is rolling through production.
  if ([404, 405, 501].includes(result.status)) {
    return uploadNativeFileJson<T>(path, "photo", file, parameters, retry);
  }
  if (result.status < 200 || result.status >= 300) {
    const message = data && typeof data === "object" && "error" in data
      ? String((data as { error: unknown }).error)
      : `Upload failed (${result.status}).`;
    throw new ApiError(message, result.status, data);
  }
  if (!data) throw new ApiError("The upload server returned an invalid response.", result.status, null);
  return data as T;
}
