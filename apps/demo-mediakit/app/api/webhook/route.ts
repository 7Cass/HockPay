import { NextRequest, NextResponse } from "next/server";
import { parseFreshTimestamp, verifyWebhookSignature } from "@/lib/hmac";
import {
  markMediaKitExpired,
  markMediaKitFailed,
  markMediaKitReady,
  rememberWebhookProcessed,
  wasWebhookProcessed,
} from "@/store/mediakit-store";
import { getStudyCaseEvent, studyCaseConfig } from "@/study-case.config";

/** O envelope que o HockPay entrega. Tipado para o compilador pegar divergência. */
interface HockpayWebhook {
  id?: string;
  type?: string;
  data?: {
    failedReason?: string;
    metadata?: Record<string, unknown>;
  };
}

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const signature = req.headers.get("x-hockpay-signature");
    const timestamp = req.headers.get("x-hockpay-timestamp");

    if (!signature || !timestamp) {
      return NextResponse.json(
        { error: "Missing signature headers" },
        { status: 400 },
      );
    }

    const secret = process.env.HOCKPAY_WEBHOOK_SECRET;
    if (!secret) {
      return NextResponse.json(
        { error: "Webhook secret not configured" },
        { status: 500 },
      );
    }

    // Fora da janela de 5 minutos é replay (ou relógio muito torto): a
    // assinatura pode ser válida, mas não vale de novo.
    const freshTimestamp = parseFreshTimestamp(timestamp);
    if (freshTimestamp === null) {
      return NextResponse.json({ error: "Stale timestamp" }, { status: 401 });
    }

    const isValid = verifyWebhookSignature(
      secret,
      rawBody,
      freshTimestamp,
      signature,
    );

    if (!isValid) {
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }

    const payload = JSON.parse(rawBody) as HockpayWebhook;

    // O HockPay entrega pelo menos uma vez: retry e reenvio manual trazem o
    // mesmo evento. Processar de novo não pode desfazer o que já valeu.
    if (payload.id && wasWebhookProcessed(payload.id)) {
      return NextResponse.json({ received: true, duplicate: true });
    }

    const eventType = payload.type ?? "";
    const data = payload.data;
    const studyCaseEvent = getStudyCaseEvent(eventType);

    if (
      studyCaseEvent &&
      data?.metadata?.type === studyCaseConfig.metadataType
    ) {
      const metadata = data.metadata;
      const sessionId = metadata.sessionId as string;

      if (sessionId) {
        if (studyCaseEvent.terminalStatus === "ready") {
          markMediaKitReady(sessionId, metadata);
        } else if (studyCaseEvent.terminalStatus === "failed") {
          markMediaKitFailed(
            sessionId,
            metadata,
            data.failedReason || "payment.failed",
          );
        } else {
          markMediaKitExpired(sessionId, metadata, "payment.expired");
        }
      }
    }

    if (payload.id) rememberWebhookProcessed(payload.id);
    return NextResponse.json({ received: true });
  } catch {
    return NextResponse.json(
      { error: "Webhook processing failed" },
      { status: 500 },
    );
  }
}
