/** Decodes a base64 string (as stored in archiveFiles) into a Blob. */
export function base64ToBlob(base64, contentType) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: contentType });
}
