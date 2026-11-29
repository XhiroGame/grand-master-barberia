import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "GrandMaster · Barbería",
    short_name: "GrandMaster",
    description:
      "Agendamiento de citas y panel administrativo de GrandMaster Barbería · Calidad · Estilo · Elegancia",
    start_url: "/",
    display: "standalone",
    background_color: "#f6f5f2",
    theme_color: "#c59b27",
  };
}
