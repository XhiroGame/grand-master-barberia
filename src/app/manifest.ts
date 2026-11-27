import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Grand Master · Barbería",
    short_name: "Grand Master",
    description:
      "Agendamiento de citas y panel administrativo de Grand Master Barbería · Jhonatan Mier",
    start_url: "/",
    display: "standalone",
    background_color: "#0a0a0b",
    theme_color: "#0a0a0b",
  };
}
