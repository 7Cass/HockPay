import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  DisputeNotFoundError,
  DisputeNotUnderReviewError,
  InvalidSuspicionTransitionError,
  OperatorDecisionReasonRequiredError,
  RefreshTokenNotFoundError,
  RefreshTokenRevokedError,
} from '@hockpay/core';
import { createApiE2eTestApp, ApiE2eMocks } from './test-app';

const TERMS = {
  PIX: { feePercent: 0.99, feeFixed: 5, releaseDays: 1 },
  CREDIT_CARD: { feePercent: 2.9, feeFixed: 39, releaseDays: 14 },
};

const OPERATOR_COOKIE = 'hockpay_op_at=valid-operator-token';
const MERCHANT_COOKIE = 'hockpay_at=valid-access-token';

describe('Operator surface boundary (e2e)', () => {
  let app: INestApplication;
  let mocks: ApiE2eMocks;

  beforeAll(async () => {
    ({ app, mocks } = await createApiE2eTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('a merchant credential does not open the operator door', () => {
    it('rejects the merchant session cookie', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/operator/me')
        .set('Cookie', MERCHANT_COOKIE)
        .expect(401);

      expect(mocks.getOperatorUseCase.execute).not.toHaveBeenCalled();
    });

    it('rejects an API key, in TEST and in LIVE', async () => {
      for (const key of ['hk_test_secret', 'hk_live_secret']) {
        await request(app.getHttpServer())
          .get('/api/v1/operator/me')
          .set('Authorization', `Bearer ${key}`)
          .expect(401);
      }

      expect(mocks.validateApiKeyUseCase.execute).not.toHaveBeenCalled();
      expect(mocks.getOperatorUseCase.execute).not.toHaveBeenCalled();
    });

    it('rejects a merchant token placed in the operator cookie', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/operator/me')
        .set('Cookie', 'hockpay_op_at=valid-access-token')
        .expect(401);
    });

    it('rejects no credential at all', async () => {
      await request(app.getHttpServer()).get('/api/v1/operator/me').expect(401);
    });

    it('rejects a merchant on the desk routes that carry the new power', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/operator/stores')
        .set('Cookie', MERCHANT_COOKIE)
        .expect(401);

      await request(app.getHttpServer())
        .post('/api/v1/operator/stores/store-1/live-status')
        .set('Cookie', MERCHANT_COOKIE)
        .send({ decision: 'approve', reason: 'nao deveria passar' })
        .expect(401);

      await request(app.getHttpServer())
        .get('/api/v1/operator/stores')
        .set('Authorization', 'Bearer hk_live_secret')
        .expect(401);

      expect(mocks.listStoresForOperatorUseCase.execute).not.toHaveBeenCalled();
      expect(mocks.decideLiveEnablementUseCase.execute).not.toHaveBeenCalled();
    });

    it('rejects a merchant on the commercial terms route', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/operator/stores/store-1/commercial-terms')
        .set('Cookie', MERCHANT_COOKIE)
        .send({
          commercialTerms: TERMS,
          reason: 'nao deveria passar',
        })
        .expect(401);

      expect(mocks.updateCommercialTermsUseCase.execute).not.toHaveBeenCalled();
    });

    it('rejects a merchant on every cross-merchant read', async () => {
      const reads = [
        '/api/v1/operator/stores/store-1',
        '/api/v1/operator/stores/store-1/payments?environment=LIVE',
        '/api/v1/operator/stores/store-1/payments/pay-1/timeline?environment=LIVE',
        '/api/v1/operator/stores/store-1/account?environment=LIVE',
        '/api/v1/operator/stores/store-1/transactions?environment=LIVE',
        '/api/v1/operator/stores/store-1/bank-accounts',
        '/api/v1/operator/stores/store-1/webhooks',
        '/api/v1/operator/stores/store-1/webhooks/logs',
      ];

      for (const path of reads) {
        await request(app.getHttpServer())
          .get(path)
          .set('Cookie', MERCHANT_COOKIE)
          .expect(401);

        await request(app.getHttpServer())
          .get(path)
          .set('Authorization', 'Bearer hk_live_secret')
          .expect(401);
      }

      // A merchant's own store is still a store somebody else's session must
      // not read from here: none of the use cases was even reached.
      expect(mocks.getStoreForOperatorUseCase.execute).not.toHaveBeenCalled();
      expect(mocks.operatorListPaymentsUseCase.execute).not.toHaveBeenCalled();
      expect(mocks.operatorGetAccountUseCase.execute).not.toHaveBeenCalled();
    });
    it('rejects a merchant session and an API key on the Suspicions list', async () => {
      for (const headers of [
        { Cookie: MERCHANT_COOKIE },
        { Authorization: 'Bearer hk_test_secret' },
        { Authorization: 'Bearer hk_live_secret' },
      ]) {
        await request(app.getHttpServer())
          .get('/api/v1/operator/suspicions')
          .set(headers)
          .expect(401);
      }

      expect(mocks.listOpenSuspicionsUseCase.execute).not.toHaveBeenCalled();
    });

    it("rejects a merchant session and an API key on a store's Suspicions", async () => {
      for (const headers of [
        { Cookie: MERCHANT_COOKIE },
        { Authorization: 'Bearer hk_test_secret' },
        { Authorization: 'Bearer hk_live_secret' },
      ]) {
        await request(app.getHttpServer())
          .get('/api/v1/operator/stores/store-1/suspicions')
          .set(headers)
          .expect(401);
      }

      expect(mocks.listStoreSuspicionsUseCase.execute).not.toHaveBeenCalled();
    });

    it('rejects a merchant session and an API key on the Suspicion decision', async () => {
      for (const headers of [
        { Cookie: MERCHANT_COOKIE },
        { Authorization: 'Bearer hk_test_secret' },
        { Authorization: 'Bearer hk_live_secret' },
      ]) {
        await request(app.getHttpServer())
          .post('/api/v1/operator/suspicions/suspicion-1/decision')
          .set(headers)
          .send({ verdict: 'confirmed', reason: 'nao deveria passar' })
          .expect(401);
      }

      expect(mocks.resolveSuspicionUseCase.execute).not.toHaveBeenCalled();
    });

    it('rejects a merchant session and an API key on the desk Disputas', async () => {
      for (const headers of [
        { Cookie: MERCHANT_COOKIE },
        { Authorization: 'Bearer hk_test_secret' },
        { Authorization: 'Bearer hk_live_secret' },
      ]) {
        await request(app.getHttpServer())
          .get('/api/v1/operator/disputes')
          .set(headers)
          .expect(401);
        await request(app.getHttpServer())
          .get('/api/v1/operator/disputes/dispute-1')
          .set(headers)
          .expect(401);
        await request(app.getHttpServer())
          .post('/api/v1/operator/disputes/dispute-1/decision')
          .set(headers)
          .send({
            outcome: 'WON',
            environment: 'TEST',
            reason: 'nao deveria passar',
          })
          .expect(401);
      }

      expect(
        mocks.listDisputesForOperatorUseCase.execute,
      ).not.toHaveBeenCalled();
      expect(mocks.getDisputeForOperatorUseCase.execute).not.toHaveBeenCalled();
      expect(mocks.decideDisputeUseCase.execute).not.toHaveBeenCalled();
    });
  });

  describe('the desk works the Disputas', () => {
    it('lists them with the status, environment and store filters and the page', async () => {
      mocks.listDisputesForOperatorUseCase.execute.mockResolvedValue({
        data: [],
        total: 3,
        limit: 1,
        offset: 2,
      });

      const response = await request(app.getHttpServer())
        .get(
          '/api/v1/operator/disputes?status=OPEN,UNDER_REVIEW&environment=LIVE&storeId=store-1&limit=1&offset=2',
        )
        .set('Cookie', OPERATOR_COOKIE)
        .expect(200);

      expect(response.body).toEqual({
        data: [],
        total: 3,
        limit: 1,
        offset: 2,
      });
      expect(mocks.listDisputesForOperatorUseCase.execute).toHaveBeenCalledWith(
        {
          statuses: ['OPEN', 'UNDER_REVIEW'],
          environment: 'LIVE',
          storeId: 'store-1',
          limit: 1,
          offset: 2,
        },
      );
    });

    it('lists every store and both environments when nothing narrows it', async () => {
      mocks.listDisputesForOperatorUseCase.execute.mockResolvedValue({
        data: [],
        total: 0,
        limit: 50,
        offset: 0,
      });

      await request(app.getHttpServer())
        .get('/api/v1/operator/disputes')
        .set('Cookie', OPERATOR_COOKIE)
        .expect(200);

      expect(mocks.listDisputesForOperatorUseCase.execute).toHaveBeenCalledWith(
        {
          statuses: undefined,
          environment: undefined,
          storeId: undefined,
          limit: undefined,
          offset: undefined,
        },
      );
    });

    it.each([
      'status=ABERTA',
      'status=OPEN,PERDIDA',
      'environment=PROD',
      'limit=0',
    ])('answers 400 to a malformed filter (%s)', async (query) => {
      await request(app.getHttpServer())
        .get(`/api/v1/operator/disputes?${query}`)
        .set('Cookie', OPERATOR_COOKIE)
        .expect(400);

      expect(
        mocks.listDisputesForOperatorUseCase.execute,
      ).not.toHaveBeenCalled();
    });

    it('reads one Disputa by id, with no environment', async () => {
      mocks.getDisputeForOperatorUseCase.execute.mockResolvedValue({
        dispute: { id: 'dispute-1', status: 'UNDER_REVIEW' },
      });

      const response = await request(app.getHttpServer())
        .get('/api/v1/operator/disputes/dispute-1')
        .set('Cookie', OPERATOR_COOKIE)
        .expect(200);

      expect(response.body.dispute.status).toBe('UNDER_REVIEW');
      expect(mocks.getDisputeForOperatorUseCase.execute).toHaveBeenCalledWith({
        disputeId: 'dispute-1',
      });
    });

    it('answers 404 to a Disputa that does not exist', async () => {
      mocks.getDisputeForOperatorUseCase.execute.mockRejectedValue(
        new DisputeNotFoundError('dispute-x'),
      );

      const response = await request(app.getHttpServer())
        .get('/api/v1/operator/disputes/dispute-x')
        .set('Cookie', OPERATOR_COOKIE)
        .expect(404);

      expect(response.body.error.code).toBe('DISPUTE_NOT_FOUND');
    });

    it('decides a Disputa, carrying operator, outcome, environment, reason and request id', async () => {
      mocks.decideDisputeUseCase.execute.mockResolvedValue({
        dispute: { id: 'dispute-1', status: 'WON' },
        payment: { id: 'payment-1' },
      });

      const response = await request(app.getHttpServer())
        .post('/api/v1/operator/disputes/dispute-1/decision')
        .set('Cookie', OPERATOR_COOKIE)
        .set('x-request-id', 'req-dispute-1')
        .send({
          outcome: 'WON',
          environment: 'TEST',
          reason: 'rastreio confirma',
        })
        .expect(200);

      expect(response.body.dispute.status).toBe('WON');
      expect(mocks.decideDisputeUseCase.execute).toHaveBeenCalledWith({
        operatorId: 'operator-1',
        disputeId: 'dispute-1',
        outcome: 'WON',
        environment: 'TEST',
        reason: 'rastreio confirma',
        requestId: 'req-dispute-1',
      });
    });

    it.each([
      [{ outcome: 'GANHOU', environment: 'TEST', reason: 'x' }, 'outcome'],
      [{ outcome: 'WON', reason: 'x' }, 'environment'],
    ])('answers 400 to a malformed decision (%j)', async (body, field) => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/operator/disputes/dispute-1/decision')
        .set('Cookie', OPERATOR_COOKIE)
        .send(body)
        .expect(400);

      expect(response.body.error.message).toContain(field);
      expect(mocks.decideDisputeUseCase.execute).not.toHaveBeenCalled();
    });

    it('lets a missing reason reach the use case, where the rule lives: 422', async () => {
      mocks.decideDisputeUseCase.execute.mockRejectedValue(
        new OperatorDecisionReasonRequiredError('dispute WON'),
      );

      const response = await request(app.getHttpServer())
        .post('/api/v1/operator/disputes/dispute-1/decision')
        .set('Cookie', OPERATOR_COOKIE)
        .send({ outcome: 'WON', environment: 'TEST' })
        .expect(422);

      expect(response.body.error.code).toBe(
        'OPERATOR_DECISION_REASON_REQUIRED',
      );
    });

    it('answers 409 to deciding a Disputa that is not UNDER_REVIEW', async () => {
      mocks.decideDisputeUseCase.execute.mockRejectedValue(
        new DisputeNotUnderReviewError('dispute-1', 'OPEN'),
      );

      const response = await request(app.getHttpServer())
        .post('/api/v1/operator/disputes/dispute-1/decision')
        .set('Cookie', OPERATOR_COOKIE)
        .send({ outcome: 'LOST', environment: 'TEST', reason: 'cedo demais' })
        .expect(409);

      expect(response.body.error.code).toBe('DISPUTE_NOT_UNDER_REVIEW');
    });
  });

  describe('an operator session opens only the operator door', () => {
    it('reads the operator behind the session', async () => {
      mocks.getOperatorUseCase.execute.mockResolvedValue({
        id: 'operator-1',
        name: 'Desk',
        email: 'desk@hockpay.local',
      });

      const response = await request(app.getHttpServer())
        .get('/api/v1/operator/me')
        .set('Cookie', OPERATOR_COOKIE)
        .expect(200);

      expect(response.body).toEqual({
        id: 'operator-1',
        name: 'Desk',
        email: 'desk@hockpay.local',
      });
      expect(mocks.getOperatorUseCase.execute).toHaveBeenCalledWith({
        operatorId: 'operator-1',
      });
    });

    it('reads the audit trail, with the total of the filter beside the page', async () => {
      mocks.listOperatorAuditLogsUseCase.execute.mockResolvedValue({
        data: [],
        total: 137,
        limit: 10,
        offset: 0,
      });

      const response = await request(app.getHttpServer())
        .get('/api/v1/operator/audit-logs?limit=10&operatorId=operator-1')
        .set('Cookie', OPERATOR_COOKIE)
        .expect(200);

      expect(mocks.listOperatorAuditLogsUseCase.execute).toHaveBeenCalledWith({
        limit: 10,
        offset: undefined,
        operatorId: 'operator-1',
      });
      expect(response.body).toEqual({
        data: [],
        total: 137,
        limit: 10,
        offset: 0,
      });
    });

    it.each(['limit=abc', 'limit=0', 'limit=101', 'offset=-1', 'offset=abc'])(
      'answers 400 to a malformed page of the trail (%s), like the queue',
      async (query) => {
        // Sem DTO, `Number('abc')` virava NaN, passava pelo `??` e pelo clamp
        // do use case e chegava ao Prisma.
        await request(app.getHttpServer())
          .get(`/api/v1/operator/audit-logs?${query}`)
          .set('Cookie', OPERATOR_COOKIE)
          .expect(400);

        expect(
          mocks.listOperatorAuditLogsUseCase.execute,
        ).not.toHaveBeenCalled();
      },
    );

    it('reads the open Suspicions, with the total beside the page and no environment', async () => {
      mocks.listOpenSuspicionsUseCase.execute.mockResolvedValue({
        data: [],
        total: 3,
        limit: 20,
        offset: 20,
      });

      const response = await request(app.getHttpServer())
        .get('/api/v1/operator/suspicions?limit=20&offset=20')
        .set('Cookie', OPERATOR_COOKIE)
        .expect(200);

      expect(mocks.listOpenSuspicionsUseCase.execute).toHaveBeenCalledWith({
        limit: 20,
        offset: 20,
      });
      expect(response.body).toEqual({
        data: [],
        total: 3,
        limit: 20,
        offset: 20,
      });
    });

    it.each(['limit=abc', 'limit=0', 'limit=101', 'offset=-1'])(
      'answers 400 to a malformed page of the Suspicions (%s), like the queue',
      async (query) => {
        await request(app.getHttpServer())
          .get(`/api/v1/operator/suspicions?${query}`)
          .set('Cookie', OPERATOR_COOKIE)
          .expect(400);

        expect(mocks.listOpenSuspicionsUseCase.execute).not.toHaveBeenCalled();
      },
    );

    it("reads a store's Suspicions as a pure sub-read, with the total and no environment", async () => {
      mocks.listStoreSuspicionsUseCase.execute.mockResolvedValue({
        data: [],
        total: 4,
        limit: 2,
        offset: 2,
      });

      const response = await request(app.getHttpServer())
        .get('/api/v1/operator/stores/store-1/suspicions?limit=2&offset=2')
        .set('Cookie', OPERATOR_COOKIE)
        .expect(200);

      expect(mocks.listStoreSuspicionsUseCase.execute).toHaveBeenCalledWith({
        storeId: 'store-1',
        limit: 2,
        offset: 2,
      });
      expect(response.body).toEqual({
        data: [],
        total: 4,
        limit: 2,
        offset: 2,
      });
      // Opening the store is the investigation; its Suspicions are not.
      expect(mocks.getStoreForOperatorUseCase.execute).not.toHaveBeenCalled();
    });

    it.each(['limit=abc', 'limit=0', 'limit=101', 'offset=-1'])(
      "answers 400 to a malformed page of a store's Suspicions (%s)",
      async (query) => {
        await request(app.getHttpServer())
          .get(`/api/v1/operator/stores/store-1/suspicions?${query}`)
          .set('Cookie', OPERATOR_COOKIE)
          .expect(400);

        expect(mocks.listStoreSuspicionsUseCase.execute).not.toHaveBeenCalled();
      },
    );

    it('decides a Suspicion, carrying operator and request id and no environment', async () => {
      mocks.resolveSuspicionUseCase.execute.mockResolvedValue({
        suspicion: { id: 'suspicion-1', status: 'CONFIRMED' },
      });

      const response = await request(app.getHttpServer())
        .post('/api/v1/operator/suspicions/suspicion-1/decision')
        .set('Cookie', OPERATOR_COOKIE)
        .set('x-request-id', 'req-suspicion-1')
        .send({ verdict: 'confirmed', reason: 'pico sem historico' })
        .expect(200);

      expect(response.body.suspicion.status).toBe('CONFIRMED');
      expect(mocks.resolveSuspicionUseCase.execute).toHaveBeenCalledWith({
        operatorId: 'operator-1',
        suspicionId: 'suspicion-1',
        verdict: 'confirmed',
        reason: 'pico sem historico',
        requestId: 'req-suspicion-1',
      });
    });

    it('names the accepted verdicts when the verdict is unknown', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/operator/suspicions/suspicion-1/decision')
        .set('Cookie', OPERATOR_COOKIE)
        .send({ verdict: 'procede', reason: 'pico sem historico' })
        .expect(400);

      expect(response.body.error.message).toContain(
        'verdict must be one of the following values: confirmed, dismissed',
      );
      expect(mocks.resolveSuspicionUseCase.execute).not.toHaveBeenCalled();
    });

    it('lets a missing reason reach the use case, where the rule lives', async () => {
      mocks.resolveSuspicionUseCase.execute.mockRejectedValue(
        new OperatorDecisionReasonRequiredError('suspicion confirmed'),
      );

      const response = await request(app.getHttpServer())
        .post('/api/v1/operator/suspicions/suspicion-1/decision')
        .set('Cookie', OPERATOR_COOKIE)
        .send({ verdict: 'confirmed' })
        .expect(422);

      expect(response.body.error.code).toBe(
        'OPERATOR_DECISION_REASON_REQUIRED',
      );
    });

    it('answers 409 to a second decision on a resolved Suspicion', async () => {
      mocks.resolveSuspicionUseCase.execute.mockRejectedValue(
        new InvalidSuspicionTransitionError(
          'suspicion-1',
          'CONFIRMED',
          'CONFIRMED',
        ),
      );

      const response = await request(app.getHttpServer())
        .post('/api/v1/operator/suspicions/suspicion-1/decision')
        .set('Cookie', OPERATOR_COOKIE)
        .send({ verdict: 'confirmed', reason: 'de novo' })
        .expect(409);

      expect(response.body.error.code).toBe('INVALID_SUSPICION_TRANSITION');
    });

    it('reads the enablement queue, with the total of the filter beside the page', async () => {
      mocks.listStoresForOperatorUseCase.execute.mockResolvedValue({
        data: [],
        total: 42,
        limit: 50,
        offset: 0,
      });

      const response = await request(app.getHttpServer())
        .get('/api/v1/operator/stores?liveStatus=PENDING')
        .set('Cookie', OPERATOR_COOKIE)
        .expect(200);

      expect(response.body).toEqual({
        data: [],
        total: 42,
        limit: 50,
        offset: 0,
      });

      expect(mocks.listStoresForOperatorUseCase.execute).toHaveBeenCalledWith({
        liveStatus: 'PENDING',
        limit: undefined,
        offset: undefined,
      });
    });

    it('decides an enablement, carrying operator and request id', async () => {
      mocks.decideLiveEnablementUseCase.execute.mockResolvedValue({
        store: { id: 'store-1', liveStatus: 'APPROVED' },
      });

      await request(app.getHttpServer())
        .post('/api/v1/operator/stores/store-1/live-status')
        .set('Cookie', OPERATOR_COOKIE)
        .set('x-request-id', 'req-decision-1')
        .send({ decision: 'approve', reason: 'documentos conferidos' })
        .expect(200);

      expect(mocks.decideLiveEnablementUseCase.execute).toHaveBeenCalledWith({
        operatorId: 'operator-1',
        storeId: 'store-1',
        decision: 'approve',
        reason: 'documentos conferidos',
        requestId: 'req-decision-1',
      });
    });

    it('names the accepted decisions when the decision is unknown', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/operator/stores/store-1/live-status')
        .set('Cookie', OPERATOR_COOKIE)
        .send({ decision: 'aprovar', reason: 'documentos conferidos' })
        .expect(400);

      expect(response.body.error.message).toContain(
        'decision must be one of the following values: approve, reject, suspend',
      );
      expect(mocks.decideLiveEnablementUseCase.execute).not.toHaveBeenCalled();
    });

    it('does not reach a merchant route', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/withdrawals')
        .set('Cookie', OPERATOR_COOKIE)
        .expect(401);

      expect(mocks.listWithdrawalsUseCase.execute).not.toHaveBeenCalled();
    });
  });

  describe('the desk investigates a store', () => {
    it('records the investigation when the store is opened', async () => {
      mocks.getStoreForOperatorUseCase.execute.mockResolvedValue({
        store: { id: 'store-1', name: 'Ateliê Corvo', liveStatus: 'APPROVED' },
      });

      const response = await request(app.getHttpServer())
        .get('/api/v1/operator/stores/store-1')
        .set('Cookie', OPERATOR_COOKIE)
        .expect(200);

      expect(response.body.store.id).toBe('store-1');
      expect(mocks.getStoreForOperatorUseCase.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          operatorId: 'operator-1',
          storeId: 'store-1',
        }),
      );
    });

    it('refuses a read without an environment instead of assuming TEST', async () => {
      // An operator investigating a production incident who silently receives
      // the TEST ledger draws the wrong conclusion from correct data.
      await request(app.getHttpServer())
        .get('/api/v1/operator/stores/store-1/account')
        .set('Cookie', OPERATOR_COOKIE)
        .expect(400);

      await request(app.getHttpServer())
        .get('/api/v1/operator/stores/store-1/transactions?environment=STAGING')
        .set('Cookie', OPERATOR_COOKIE)
        .expect(400);

      expect(mocks.operatorGetAccountUseCase.execute).not.toHaveBeenCalled();
      expect(
        mocks.operatorListTransactionsUseCase.execute,
      ).not.toHaveBeenCalled();
    });

    it('reads the ledger of the environment the operator asked for', async () => {
      mocks.operatorGetAccountUseCase.execute.mockResolvedValue({
        account: { id: 'acc-live', availableBalance: 5000 },
      });

      await request(app.getHttpServer())
        .get('/api/v1/operator/stores/store-1/account?environment=LIVE')
        .set('Cookie', OPERATOR_COOKIE)
        .expect(200);

      expect(mocks.operatorGetAccountUseCase.execute).toHaveBeenCalledWith({
        storeId: 'store-1',
        environment: 'LIVE',
      });
    });

    it('reads the withdrawal policy of the environment the operator asked for', async () => {
      mocks.getWithdrawalPolicyUseCase.execute.mockResolvedValue({
        policy: { feeInCents: 199 },
        today: { remainingCount: 10 },
      });

      await request(app.getHttpServer())
        .get('/api/v1/operator/stores/store-1/withdrawal-policy')
        .set('Cookie', OPERATOR_COOKIE)
        .expect(400);

      await request(app.getHttpServer())
        .get(
          '/api/v1/operator/stores/store-1/withdrawal-policy?environment=LIVE',
        )
        .set('Cookie', OPERATOR_COOKIE)
        .expect(200);

      expect(mocks.getWithdrawalPolicyUseCase.execute).toHaveBeenCalledTimes(1);
      expect(mocks.getWithdrawalPolicyUseCase.execute).toHaveBeenCalledWith({
        storeId: 'store-1',
        environment: 'LIVE',
      });
    });

    it('names the accepted delivery statuses when the filter is unknown', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/operator/stores/store-1/webhooks/logs?status=sent')
        .set('Cookie', OPERATOR_COOKIE)
        .expect(400);

      expect(response.body.error.message).toContain(
        'status must be one of the following values: pending, delivered, failed',
      );
    });

    it('leaves the webhook secret behind, keeping only the prefix', async () => {
      mocks.operatorListWebhookConfigsUseCase.execute.mockResolvedValue({
        webhookConfigs: [
          {
            id: 'webhook-1',
            toPublicObject: () => ({
              id: 'webhook-1',
              url: 'https://example.test/hook',
              prefix: 'whsec_PLANT',
            }),
            toObject: () => ({ id: 'webhook-1', secret: 'whsec_LEAKED' }),
          },
        ],
        circuits: { 'webhook-1': { state: 'closed' } },
      });

      const response = await request(app.getHttpServer())
        .get('/api/v1/operator/stores/store-1/webhooks')
        .set('Cookie', OPERATOR_COOKIE)
        .expect(200);

      expect(response.body.webhooks[0].prefix).toBe('whsec_PLANT');
      expect(JSON.stringify(response.body)).not.toContain('whsec_LEAKED');
      expect(response.body.webhooks[0].secret).toBeUndefined();
    });

    it('reads the Pix destinations of the store, which have no environment', async () => {
      // Without this read the desk can only withdraw to an id pasted from
      // somewhere else. A destination belongs to the store, not to a ledger,
      // so asking for an environment here would be a parameter the route
      // then ignores.
      mocks.operatorListBankAccountsUseCase.execute.mockResolvedValue([
        {
          bankAccount: {
            id: 'bank-1',
            storeId: 'store-1',
            pixKey: 'financeiro@atelie.example',
            pixKeyType: 'EMAIL',
            holderName: 'Ateliê Corvo',
            holderDocument: '12345678000190',
            isDefault: true,
            isVerified: true,
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            updatedAt: new Date('2026-01-01T00:00:00.000Z'),
          },
          hasWithdrawals: true,
          hasActiveWithdrawals: false,
          withdrawalCount: 2,
          activeWithdrawalCount: 0,
        },
      ]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/operator/stores/store-1/bank-accounts')
        .set('Cookie', OPERATOR_COOKIE)
        .expect(200);

      expect(
        mocks.operatorListBankAccountsUseCase.execute,
      ).toHaveBeenCalledWith('store-1');
      expect(response.body.bankAccounts).toEqual([
        expect.objectContaining({
          id: 'bank-1',
          pixKey: 'financeiro@atelie.example',
          isVerified: true,
          withdrawalCount: 2,
        }),
      ]);
    });
  });

  describe('the desk sets a commercial condition', () => {
    const post = (body: object) =>
      request(app.getHttpServer())
        .post('/api/v1/operator/stores/store-1/commercial-terms')
        .set('Cookie', OPERATOR_COOKIE)
        .send(body);

    it('carries operator, the line of each method and the reason into the use case', async () => {
      mocks.updateCommercialTermsUseCase.execute.mockResolvedValue({
        store: { id: 'store-1', commercialTerms: TERMS },
      });

      const response = await post({
        commercialTerms: TERMS,
        reason: 'plano anual',
      }).expect(200);

      expect(response.body.store.commercialTerms).toEqual(TERMS);
      expect(mocks.updateCommercialTermsUseCase.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          operatorId: 'operator-1',
          storeId: 'store-1',
          commercialTerms: TERMS,
          reason: 'plano anual',
        }),
      );
    });

    // The whole condition moves together. A partial body leaves the trail's
    // before/after describing something nobody decided.
    const { PIX, CREDIT_CARD } = TERMS;
    const withoutReleaseDays = { feePercent: 2.9, feeFixed: 39 };
    it.each<[string, unknown]>([
      ['no commercialTerms', undefined],
      ['commercialTerms as a list', []],
      ['no line for the card', { PIX }],
      ['no line for Pix', { CREDIT_CARD }],
      ['a null line', { PIX, CREDIT_CARD: null }],
      ['a line as a list', { PIX, CREDIT_CARD: [] }],
      ['a line without a field', { PIX, CREDIT_CARD: withoutReleaseDays }],
      [
        'a field that is not a number',
        { PIX, CREDIT_CARD: { ...CREDIT_CARD, feeFixed: '39' } },
      ],
      ['an unknown method', { ...TERMS, BOLETO: PIX }],
      [
        'an unknown field',
        { PIX, CREDIT_CARD: { ...CREDIT_CARD, settlementDays: 2 } },
      ],
    ])('refuses %s at the door', async (_label, commercialTerms) => {
      await post({ commercialTerms, reason: 'condicao incompleta' }).expect(
        400,
      );

      expect(mocks.updateCommercialTermsUseCase.execute).not.toHaveBeenCalled();
    });

    it('refuses the loose fields of the old contract', async () => {
      await post({
        feePercent: 2.9,
        feeFixed: 39,
        settlementDays: 2,
        reason: 'antigo',
      }).expect(400);

      expect(mocks.updateCommercialTermsUseCase.execute).not.toHaveBeenCalled();
    });
  });

  describe('logout', () => {
    it('closes the session of the authenticated operator, not of a cookie', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/operator/auth/logout')
        .set('Cookie', OPERATOR_COOKIE)
        .set('x-request-id', 'req-operator-logout')
        .expect(204);

      expect(mocks.operatorLogoutUseCase.execute).toHaveBeenCalledWith({
        operatorId: 'operator-1',
        requestId: 'req-operator-logout',
      });
    });

    it('needs an operator session of its own', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/operator/auth/logout')
        .set('Cookie', MERCHANT_COOKIE)
        .expect(401);

      expect(mocks.operatorLogoutUseCase.execute).not.toHaveBeenCalled();
    });
  });

  describe('login', () => {
    it('sets the operator cookies on their own paths', async () => {
      mocks.operatorLoginUseCase.execute.mockResolvedValue({
        accessToken: 'operator-access',
        refreshToken: 'operator-refresh',
        expiresIn: 900,
        operator: {
          id: 'operator-1',
          name: 'Desk',
          email: 'desk@hockpay.local',
        },
      });

      const response = await request(app.getHttpServer())
        .post('/api/v1/operator/auth/login')
        .send({ email: 'desk@hockpay.local', password: 'secret' })
        .expect(200);

      const cookies = response.headers['set-cookie'] as unknown as string[];

      expect(cookies).toEqual(
        expect.arrayContaining([
          expect.stringContaining('hockpay_op_at=operator-access'),
          expect.stringContaining('hockpay_op_rt=operator-refresh'),
        ]),
      );
      expect(cookies.join(';')).toContain('Path=/api/v1/operator/auth/refresh');
      expect(response.body).not.toHaveProperty('accessToken');
    });

    it('carries the request id into the trail', async () => {
      mocks.operatorLoginUseCase.execute.mockResolvedValue({
        accessToken: 'operator-access',
        refreshToken: 'operator-refresh',
        expiresIn: 900,
        operator: { id: 'operator-1', name: 'Desk', email: 'desk@x.local' },
      });

      await request(app.getHttpServer())
        .post('/api/v1/operator/auth/login')
        .set('x-request-id', 'req-operator-1')
        .send({ email: 'desk@hockpay.local', password: 'secret' })
        .expect(200);

      expect(mocks.operatorLoginUseCase.execute).toHaveBeenCalledWith({
        email: 'desk@hockpay.local',
        password: 'secret',
        requestId: 'req-operator-1',
      });
    });

    it.each([
      {},
      { email: 123, password: 'secret' },
      { email: 'desk@x.local' },
    ])('answers 400, not 500, to a malformed body %j', async (body) => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/operator/auth/login')
        .send(body)
        .expect(400);

      expect(response.body.error.statusCode).toBe(400);
      expect(mocks.operatorLoginUseCase.execute).not.toHaveBeenCalled();
    });
  });

  describe('refresh', () => {
    const setCookieHeader = (response: request.Response): string[] => {
      const header = response.headers['set-cookie'] as unknown;
      if (!header) return [];
      return Array.isArray(header) ? header : [header as string];
    };

    it('keeps the cookies when the token was already rotated by another tab', async () => {
      mocks.operatorRefreshTokenUseCase.execute.mockRejectedValue(
        new RefreshTokenNotFoundError(),
      );

      const response = await request(app.getHttpServer())
        .post('/api/v1/operator/auth/refresh')
        .set('Cookie', 'hockpay_op_rt=rotated-a-moment-ago')
        .expect(401);

      // Expiring them would delete the pair the other tab just stored.
      expect(setCookieHeader(response)).toEqual([]);
    });

    it('clears the cookies of a session that is really dead', async () => {
      mocks.operatorRefreshTokenUseCase.execute.mockRejectedValue(
        new RefreshTokenRevokedError(),
      );

      const response = await request(app.getHttpServer())
        .post('/api/v1/operator/auth/refresh')
        .set('Cookie', 'hockpay_op_rt=revoked')
        .expect(401);

      expect(setCookieHeader(response)).toEqual(
        expect.arrayContaining([
          expect.stringContaining('hockpay_op_at=;'),
          expect.stringContaining('hockpay_op_rt=;'),
        ]),
      );
    });
  });
});
