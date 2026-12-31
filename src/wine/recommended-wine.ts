/**
 * Recommended Wine distribution IDs, kept free of runtime imports so pure
 * settings helpers can reference them without pulling in the full distro
 * registry (and its D3DMetal metadata).
 */
export const RECOMMENDED_WINE_DISTRO_ID =
  "11.0-1-crossover-signed-experimental";

/**
 * Apple Silicon build recommended instead of the x86_64 Crossover build.
 */
export const ARM64_RECOMMENDED_WINE_DISTRO_ID =
  "wine-12-0-rc3-arm64-v0-8-0-alpha-1";
