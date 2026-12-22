import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Hidden in e2e runs only: the dev badge covers the sidebar's Settings button
  // and the tour's Next button. Errors still show.
  devIndicators: process.env.E2E_HIDE_DEV_BADGE === "1" ? false : undefined,
  async redirects() {
    return [
      // Bookmarks became the LC Drive.
      { source: "/bookmarks", destination: "/drive", permanent: true },
      // Journal was removed; Import moved into each page's own Import button.
      { source: "/journal", destination: "/checkin", permanent: false },
      { source: "/import", destination: "/pipeline", permanent: false },
    ];
  },
};

export default nextConfig;
