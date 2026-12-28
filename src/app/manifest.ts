import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "SanTube",
    short_name: "SanTube",
    description: "Dark, phone-friendly YouTube browser.",
    start_url: "/",
    display: "standalone",
    background_color: "#0f0f0f",
    theme_color: "#0f0f0f",
    icons: [
      {
        src: "/app-icon.png",
        sizes: "any",
        type: "image/png",
      },
    ],
  };
}
