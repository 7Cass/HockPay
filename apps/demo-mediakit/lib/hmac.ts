import { createHmac, timingSafeEqual } from "crypto";

/**
 * Quanto um webhook pode ter de idade (ou de adiantamento, por relógio
 * torto) antes de ser recusado. Uma assinatura válida capturada no caminho
 * não serve para reenviar o evento depois disso.
 */
export const WEBHOOK_TOLERANCE_SECONDS = 300;

/**
 * Confere a assinatura do HockPay sobre o corpo cru, em tempo constante.
 * A base assinada é `segredo + timestamp + corpo`, com o timestamp em
 * segundos unix, exatamente como chegou no header.
 */
export function verifyWebhookSignature(
  secret: string,
  rawBody: string,
  timestamp: number,
  signature: string,
): boolean {
  const signatureBase = `${secret}${timestamp}${rawBody}`;
  const hmac = createHmac("sha256", secret);
  hmac.update(signatureBase);
  const expected = `sha256=${hmac.digest("hex")}`;

  if (signature.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

/**
 * Lê o `X-Hockpay-Timestamp` (segundos unix) e diz se ele cabe na janela.
 * Header que não é um inteiro é recusado, em vez de virar `NaN` e passar.
 */
export function parseFreshTimestamp(
  header: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): number | null {
  if (!/^\d{1,12}$/.test(header)) return null;
  const timestamp = Number(header);
  return Math.abs(nowSeconds - timestamp) <= WEBHOOK_TOLERANCE_SECONDS
    ? timestamp
    : null;
}
