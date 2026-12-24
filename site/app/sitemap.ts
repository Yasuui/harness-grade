import type { MetadataRoute } from "next";

const host = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? "localhost:3000";

export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: `https://${host}/` }];
}
