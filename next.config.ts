import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* self-contained server for the Dockerfile (node .next/standalone/server.js) */
  output: "standalone",
  /* the dev server only serves its chunks to the host it was started with
     (localhost); allow the loopback address too so http://127.0.0.1:3000 works */
  allowedDevOrigins: ["127.0.0.1"],
};

export default nextConfig;
