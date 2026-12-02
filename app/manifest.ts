import type { MetadataRoute } from "next";

/**
 * The installable app (site restructure, Stage 2, December 2, 2026): Heads,
 * Deans and DAP add academicplanning.app to a phone's home screen or a
 * computer, where it opens in its own window under the Babcock logo.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Academic Bulletin · Babcock University",
    short_name: "Academic Bulletin",
    description: "Babcock University's Academic Bulletin, drafted by departments and reviewed by Deans and Academic Planning.",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#004382",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
