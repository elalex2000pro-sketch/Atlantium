/** @type {import('next').NextConfig} */
const API_URL = (
  process.env.NEXT_PUBLIC_API_URL || "https://academic-autopilot-api.onrender.com"
).replace(/\/+$/, "");

const DESKTOP_EXPORT = process.env.ATLANTIUM_DESKTOP_EXPORT === "1";

const nextConfig = {
  reactStrictMode: true,
  output: DESKTOP_EXPORT ? "export" : "standalone",
  ...(DESKTOP_EXPORT ? { trailingSlash: true, images: { unoptimized: true } } : {}),
  compress: true,
  poweredByHeader: false,
  experimental: {
    optimizePackageImports: ["lucide-react", "date-fns"],
  },
  env: {
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
  },
  // La web y la API comparten SIEMPRE el mismo origen: el servidor de Next
  // (Vercel/Render) reenvia /api/* al backend real. En el bundle estatico de
  // Electron el proceso principal intercepta /api/* con net.fetch.
  ...(DESKTOP_EXPORT
    ? {}
    : {
        async rewrites() {
          return [
            { source: "/api/:path*", destination: `${API_URL}/api/:path*` },
          ];
        },
      }),
  // Code splitting manual para las dependencias que no deben entrar en el
  // bundle inicial. Next ya divide por ruta; estos grupos separan ademas los
  // vendors pesados en chunks con nombre propio para que se cacheen mejor.
  webpack(config, { isServer, dev }) {
    if (dev || isServer) return config;

    const splitChunks = config.optimization.splitChunks ?? {};
    const cacheGroups = splitChunks.cacheGroups ?? {};

    config.optimization.splitChunks = {
      ...splitChunks,
      cacheGroups: {
        ...cacheGroups,
        // pdfjs-dist solo se carga al abrir el visor de la Biblioteca.
        pdfVendor: {
          test: /[\\/]node_modules[\\/]pdfjs-dist[\\/]/,
          name: "pdf-vendor",
          chunks: "all",
          priority: 40,
          enforce: true,
        },
        // Si en el futuro se incorpora Framer Motion, queda aislado.
        motionVendor: {
          test: /[\\/]node_modules[\\/](framer-motion|motion|@motionone)[\\/]/,
          name: "motion-vendor",
          chunks: "all",
          priority: 35,
          enforce: true,
        },
        // SDKs de IA en cliente (hoy la IA se resuelve en el backend).
        aiVendor: {
          test: /[\\/]node_modules[\\/](@google[\\/](generative-ai|genai)|@google-ai[\\/]generativelanguage|google-auth-library)[\\/]/,
          name: "ai-vendor",
          chunks: "all",
          priority: 30,
          enforce: true,
        },
      },
    };

    return config;
  },
};

export default nextConfig;
