import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

export default function nextConfig(phase: string): NextConfig {
  // Production builds clean their output directory. Keep local previews outside it.
  return phase === PHASE_DEVELOPMENT_SERVER ? { distDir: ".next-dev" } : {};
}
