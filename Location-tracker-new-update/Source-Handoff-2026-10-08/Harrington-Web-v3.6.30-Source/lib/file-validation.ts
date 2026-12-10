export const PROFILE_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"] as const);
export const CHAT_ATTACHMENT_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf", "audio/mp4", "video/mp4"] as const);
const M4A_UPLOAD_TYPES = new Set(["", "application/octet-stream", "audio/aac", "audio/m4a", "audio/mp4", "audio/mp4a-latm", "audio/x-m4a"]);

export function normalizedChatAttachmentType(file: File): string | null {
  const declaredType = String(file.type || "").trim().toLowerCase();
  if (CHAT_ATTACHMENT_TYPES.has(declaredType as "image/jpeg" | "image/png" | "image/webp" | "application/pdf" | "audio/mp4" | "video/mp4")) return declaredType;
  const filename = String(file.name || "").trim().toLowerCase();
  if (filename.endsWith(".mp4") || declaredType.startsWith("video/")) return "video/mp4";
  // Expo's Android multipart bridge may expose a recorded M4A as an unnamed
  // generic Blob. The MP4/M4A signature is still validated before storage.
  if (declaredType.startsWith("audio/") || M4A_UPLOAD_TYPES.has(declaredType)) return "audio/mp4";
  return null;
}

export async function hasValidFileSignature(file: File, expectedType = file.type): Promise<boolean> {
  const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const starts = (...expected: number[]) => expected.every((value, index) => bytes[index] === value);
  if (expectedType === "image/jpeg") return starts(0xff, 0xd8, 0xff);
  if (expectedType === "image/png") return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  if (expectedType === "image/webp") return starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
  if (expectedType === "application/pdf") return starts(0x25, 0x50, 0x44, 0x46, 0x2d);
  if (expectedType === "audio/mp4") {
    const brand = String.fromCharCode(...bytes.slice(8, 12));
    return bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70
      && ["M4A ", "M4B ", "mp41", "mp42", "isom"].includes(brand);
  }
  if (expectedType === "video/mp4") {
    const brand = String.fromCharCode(...bytes.slice(8, 12));
    return bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70
      && ["avc1", "iso2", "isom", "M4V ", "mp41", "mp42"].includes(brand);
  }
  return false;
}

export function safeDownloadFilename(value: string): string {
  const cleaned = value.replace(/[\/\\\u0000-\u001F\u007F]/g, "_").trim().slice(0, 255);
  return cleaned || "attachment";
}

export function hardenedFileHeaders(contentType: string): Record<string, string> {
  return {
    "content-type": contentType,
    "x-content-type-options": "nosniff",
    "content-security-policy": "sandbox; default-src 'none'; style-src 'none'; script-src 'none'",
    "cross-origin-resource-policy": "same-origin",
  };
}
