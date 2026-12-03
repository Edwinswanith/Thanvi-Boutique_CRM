import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";
import type { webpack } from "next/dist/compiled/webpack/webpack";

export default function nextConfig(phase: string): NextConfig {
  // Production builds clean their output directory. Keep local previews outside it.
  if (phase === PHASE_DEVELOPMENT_SERVER) return { distDir: ".next-dev" };

  return {
    webpack(config, { dev, isServer }) {
      if (!dev && !isServer) {
        const name = "ReserveReactClientModuleZero";
        config.plugins.push({
          apply(compiler: webpack.Compiler) {
            compiler.hooks.compilation.tap(name, (compilation: webpack.Compilation) => {
              // Next 15.5.29 omits concatenated client modules with ID 0 from its flight manifest.
              compilation.hooks.moduleIds.tap({ name, stage: -100 }, () => {
                (compilation.usedModuleIds ??= new Set<number>()).add(0);
              });
            });
          },
        });
      }
      return config;
    },
  };
}
