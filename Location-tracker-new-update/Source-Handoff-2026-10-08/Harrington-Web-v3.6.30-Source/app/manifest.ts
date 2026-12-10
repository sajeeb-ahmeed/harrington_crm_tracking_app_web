import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Harrington Field Operations",
    short_name: "Harrington CRM",
    description: "Secure Harrington field operations and client relationship management.",
    start_url: "/",
    display: "standalone",
    background_color: "#f3f6f7",
    theme_color: "#154734",
    icons: [{ src: "/harrington-logo.webp", sizes: "273x53", type: "image/webp", purpose: "any" }],
  };
}
