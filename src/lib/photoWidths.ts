// Include the image component's common responsive widths to avoid rounding up small photos.
export const PHOTO_WIDTHS = [
  16, 32, 48, 64, 96, 128, 160, 256, 320, 384, 480, 640, 750, 828, 960, 1080, 1200, 1280, 1600, 1920,
] as const;
export const STOCK_THUMBNAIL_WIDTH = 320;

export function photoWidth(requested: number) {
  return PHOTO_WIDTHS.find((width) => width >= requested) ?? PHOTO_WIDTHS[PHOTO_WIDTHS.length - 1];
}
