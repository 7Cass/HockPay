/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  images: {
    // O checkout so renderiza o QR Code em data URI, que o otimizador nunca
    // processa. Desligar a otimizacao tira /_next/image do ar e, com ele, a
    // superficie de ataque do endpoint (historico de RCE e DoS no Next).
    unoptimized: true,
  },
};

module.exports = nextConfig;
