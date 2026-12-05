import { Controller, Get, INestApplication, Param } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { ResilientThrottlerGuard } from '../guards/resilient-throttler.guard';
import { CheckoutSessionController } from '../../modules/checkout-session/checkout-session.controller';
import { PaymentLinkController } from '../../modules/payment-link/payment-link.controller';
import {
  publicTokenTracker,
  ThrottlePerPublicToken,
} from './throttle-per-public-token.decorator';

// O @nestjs/throttler nao exporta a chave; ela e `THROTTLER:TRACKER` + nome.
const TRACKER_METADATA = 'THROTTLER:TRACKERdefault';

@Controller()
class FakeCheckoutController {
  @Get('sessions/:token')
  @ThrottlePerPublicToken()
  read(@Param('token') token: string) {
    return { token };
  }

  @Get('other')
  other() {
    return { ok: true };
  }
}

describe('ThrottlePerPublicToken', () => {
  let app: INestApplication;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 2 }])],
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
});
