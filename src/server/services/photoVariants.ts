import { PHOTO_WIDTHS, STOCK_THUMBNAIL_WIDTH } from "@/lib/photoWidths";
import { readPhoto } from "./files";

type PhotoVariant = { bytes: Uint8Array<ArrayBuffer>; contentType: string };
const variants = new Map<string, Promise<PhotoVariant>>();
const MAX_VARIANTS = 64;
const MAX_CACHEABLE_BYTES = 256 * 1024;

async function resizePhoto(id: string, width: number): Promise<PhotoVariant> {
  const { stream, contentType } = await readPhoto(id);
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  try {
    const { default: sharp } = await import("sharp");
    const resized = await sharp(bytes, { limitInputPixels: 64_000_000 }).rotate()
      .resize({ width, height: width * 2, fit: "inside", withoutEnlargement: true }).webp({ quality: 76 }).toBuffer();
    return { bytes: new Uint8Array(resized), contentType: "image/webp" };
  } catch {
    return { bytes, contentType };
  }
}

function readVariant(id: string, width: number) {
  const key = id + ":" + width;
  const cached = variants.get(key);
  if (cached) {
    variants.delete(key);
    variants.set(key, cached);
    return cached;
  }
  const miss = resizePhoto(id, width);
  variants.set(key, miss);
  if (variants.size > MAX_VARIANTS) variants.delete(variants.keys().next().value!);
  void miss.then(({ bytes }) => {
    if (bytes.byteLength > MAX_CACHEABLE_BYTES && variants.get(key) === miss) variants.delete(key);
  }, () => {
    if (variants.get(key) === miss) variants.delete(key);
  });
  return miss;
}

/** Call after the current request's photo access check. The cached bytes have no access decision attached. */
export async function photoResponse(req: Request, id: string, publiclyAuthorized = false) {
  const params = new URL(req.url).searchParams;
  const width = params.get("size") === "thumb" ? STOCK_THUMBNAIL_WIDTH : Number(params.get("w"));
  const isVariant = PHOTO_WIDTHS.some((allowed) => allowed === width);
  const headers = {
    "Cache-Control": publiclyAuthorized ? "public, no-cache" : "private, no-cache",
    "X-Content-Type-Options": "nosniff",
  };
  if (!isVariant) {
    const { stream, contentType } = await readPhoto(id);
    return new Response(stream, { headers: { ...headers, "Content-Type": contentType } });
  }
  const { bytes, contentType } = await readVariant(id, width);
  const etag = '"photo-' + id + "-" + width + '-1"';
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: { ...headers, ETag: etag } });
  return new Response(bytes, { headers: { ...headers, "Content-Type": contentType, "Content-Length": String(bytes.byteLength), ETag: etag } });
}
