"use client";

import Image, { type ImageLoaderProps, type ImageProps } from "next/image";
import { photoWidth } from "@/lib/photoWidths";

function variant({ src, width }: ImageLoaderProps) {
  return src + "?w=" + photoWidth(width);
}

export function PublishedPhoto({ alt, ...props }: Omit<ImageProps, "loader">) {
  return <Image {...props} alt={alt} loader={variant} />;
}
