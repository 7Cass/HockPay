import { Controller, Get, INestApplication, Param, Post } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { ResilientThrottlerGuard } from '../guards/resilient-throttler.guard';
import { CheckoutSessionController } from '../../modules/checkout-session/checkout-session.controller';
import { PaymentLinkController } from '../../modules/payment-link/payment-link.controller';
import {
  PUBLIC_TOKEN_THROTTLER,
  publicTokenThrottler,
  publicTokenTracker,
  ThrottlePerPublicToken,
  ThrottlePublicMutationPerToken,
} from './throttle-per-public-token.decorator';

// O @nestjs/throttler nao exporta as chaves; elas sao `THROTTLER:<campo>` + nome.
const metadata = (field: 'TRACKER' | 'LIMIT' | 'TTL', throttler: string) =>
  `THROTTLER:${field}${throttler}`;
const TRACKER_METADATA = metadata('TRACKER', 'default');

@Controller()
class FakeCheckoutController {
  @Get('sessions/:token')
  @ThrottlePerPublicToken()
  read(@Param('token') token: string) {
    return { token };
  }

  @Post('sessions/:token/pay')
  @ThrottlePublicMutationPerToken()
  pay(@Param('token') token: string) {
    return { token };
  }

  @Get('other')
  other() {
    return { ok: true };
  }
}

// Os throttlers como o AppModule registra: o padrao por IP e o por token.
async function bootWithIpLimit(ipLimit: number) {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ThrottlerModule.forRoot([
        { ttl: 60_000, limit: ipLimit },
        publicTokenThrottler,
      ]),
    ],
    controllers: [FakeCheckoutController],
    providers: [{ provide: APP_GUARD, useClass: ResilientThrottlerGuard }],
  }).compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  return app;
}

describe('ThrottlePerPublicToken', () => {
  let app: INestApplication;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ThrottlerModule.forRoot([
          { ttl: 60_000, limit: 2 },
          publicTokenThrottler,
        ]),
      ],
      controllers: [FakeCheckoutController],
      providers: [{ provide: APP_GUARD, useClass: ResilientThrottlerGuard }],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  // Todas as requisicoes do supertest saem do mesmo IP, como o SSR do Next.
  it('gives each token its own bucket even when every request shares one IP', async () => {
    const server = app.getHttpServer();

    await request(server).get('/sessions/token-a').expect(200);
    await request(server).get('/sessions/token-a').expect(200);
    await request(server).get('/sessions/token-a').expect(429);

    await request(server).get('/sessions/token-b').expect(200);
    await request(server).get('/sessions/token-b').expect(200);
  });

  it('keeps counting by IP on routes without the decorator', async () => {
    const server = app.getHttpServer();

    await request(server).get('/sessions/token-a').expect(200);
    await request(server).get('/sessions/token-a').expect(200);

    // O balde por token nao consumiu o balde do IP.
    await request(server).get('/other').expect(200);
    await request(server).get('/other').expect(200);
    await request(server).get('/other').expect(429);
  });

  it('tracks by the token in the path', () => {
    expect(publicTokenTracker({ params: { token: 'abc' } })).toBe(
      'public-token:abc',
    );
  });

  it('is applied to the public reads the checkout SSR makes', () => {
    expect(
      Reflect.getMetadata(
        TRACKER_METADATA,
        CheckoutSessionController.prototype.getSession,
      ),
    ).toBe(publicTokenTracker);
    expect(
      Reflect.getMetadata(
        TRACKER_METADATA,
        PaymentLinkController.prototype.openPublic,
      ),
    ).toBe(publicTokenTracker);
  });

  it('does not count a route without the decorator per token', async () => {
    await app.close();
    app = await bootWithIpLimit(50);
    const server = app.getHttpServer();

    // Sem o skip, todas cairiam no balde `public-token:undefined`, de 10.
    for (let hit = 0; hit < 12; hit += 1) {
      await request(server).get('/other').expect(200);
    }
  });
});

describe('ThrottlePublicMutationPerToken', () => {
  let app: INestApplication;

  afterEach(async () => {
    await app.close();
  });

  it('caps a public mutation at 10 per token, each token with its own bucket', async () => {
    app = await bootWithIpLimit(50);
    const server = app.getHttpServer();

    for (let hit = 0; hit < 10; hit += 1) {
      await request(server).post('/sessions/token-a/pay').expect(201);
    }
    await request(server).post('/sessions/token-a/pay').expect(429);

    await request(server).post('/sessions/token-b/pay').expect(201);
  });

  // Trocar de token nao escapa do teto global do IP do comprador.
  it('keeps counting the mutation against the caller IP too', async () => {
    app = await bootWithIpLimit(3);
    const server = app.getHttpServer();

    await request(server).post('/sessions/token-a/pay').expect(201);
    await request(server).post('/sessions/token-b/pay').expect(201);
    await request(server).post('/sessions/token-c/pay').expect(201);
    await request(server).post('/sessions/token-d/pay').expect(429);
  });

  // O fulfill e publico e grava uma tentativa a cada Recusa: sem teto por
  // token, um retry em laco infla as tentativas LIVE da Taxa de Recusa. O
  // comprador chama do navegador, entao o teto global por IP continua valendo.
  it('caps the public checkout fulfill per token, 10 per minute, and keeps the IP limit', () => {
    const fulfill = CheckoutSessionController.prototype.fulfillSession;

    expect(
      Reflect.getMetadata(metadata('TRACKER', PUBLIC_TOKEN_THROTTLER), fulfill),
    ).toBe(publicTokenTracker);
    expect(
      Reflect.getMetadata(metadata('LIMIT', PUBLIC_TOKEN_THROTTLER), fulfill),
    ).toBe(10);
    expect(
      Reflect.getMetadata(metadata('TTL', PUBLIC_TOKEN_THROTTLER), fulfill),
    ).toBe(60_000);
    expect(Reflect.getMetadata(TRACKER_METADATA, fulfill)).toBeUndefined();
    expect(
      Reflect.getMetadata(metadata('LIMIT', 'default'), fulfill),
    ).toBeUndefined();
  });

  it('gives the public pay/fail routes of the link the same 10 per minute, per IP', () => {
    for (const route of [
      PaymentLinkController.prototype.payPublic,
      PaymentLinkController.prototype.failPublic,
    ]) {
      expect(Reflect.getMetadata(TRACKER_METADATA, route)).toBeUndefined();
      expect(Reflect.getMetadata(metadata('LIMIT', 'default'), route)).toBe(10);
      expect(Reflect.getMetadata(metadata('TTL', 'default'), route)).toBe(
        60_000,
      );
    }
  });
});
