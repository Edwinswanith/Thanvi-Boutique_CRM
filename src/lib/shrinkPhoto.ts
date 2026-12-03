/**
 * Browser-only: keeps photo uploads under the hosting platform's request-body cap.
 * Vercel rejects function request bodies over 4.5 MB before the route runs, so a
 * phone photo above UPLOAD_SAFE_BYTES is re-encoded as JPEG (long edge ≤ 2560 px,
 * which is above the largest served width of 1920) until it fits. Smaller files are
 * sent untouched. If the browser can't decode the file, the original is returned
 * and the server's own size/type checks decide.
 */
export const UPLOAD_SAFE_BYTES = 4 * 1024 * 1024;
const MAX_EDGE = 2560;

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

export async function shrinkPhoto(file: File): Promise<File> {
  if (file.size <= UPLOAD_SAFE_BYTES || typeof createImageBitmap !== "function") return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    let edge = Math.min(MAX_EDGE, Math.max(bitmap.width, bitmap.height));
    for (let attempt = 0; attempt < 5; attempt++) {
      const scale = edge / Math.max(bitmap.width, bitmap.height);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await toBlob(canvas, 0.86);
      if (blob && blob.size <= UPLOAD_SAFE_BYTES) {
        bitmap.close();
        return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
      }
      edge = Math.round(edge * 0.8);
    }
    bitmap.close();
  } catch {
    // Fall through: let the server report the problem.
  }
  return file;
}
