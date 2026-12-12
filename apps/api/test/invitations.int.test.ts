import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import {
  bearer,
  PASSWORD,
  signIn,
  signUp,
  type Tokens,
} from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import { resetThrottle } from './helpers/throttle.js';

type Invite = {
  id: string;
  email: string;
  role: string;
  expiresAt: string;
  token: string;
};

describe('invitations', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let server: App;

  const invite = (accessToken: string, email: string, role = 'manager') =>
    request(server)
      .post('/v1/invitations')
      .set(bearer(accessToken))
      .send({ email, role });
  const accept = (token: string, name = 'New Member') =>
    request(server)
      .post('/v1/invitations/accept')
      .send({ token, name, password: PASSWORD });

  /** An owner, plus a member of the given role in the same company. */
  async function ownerWithMember(role: 'manager' | 'estimator') {
    const owner = await signUp(server);
    const email = `${role}-${Date.now()}@example.com`;
    const inv = (await invite(owner.accessToken, email, role).expect(201))
      .body as Invite;
    const member = (await accept(inv.token).expect(201)).body as Tokens;
    return { owner, member, memberEmail: email };
  }

  beforeAll(async () => {
    ({ app, restoreEnv } = await createTestApp({ SIGNUP_ENABLED: 'true' }));
    server = app.getHttpServer();
    prisma = app.get(
      (await import('../src/prisma/prisma.service.js')).PrismaService,
    );
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });
  beforeEach(async () => {
    await resetDb();
    resetThrottle(app);
  });

  it('owner invites, invitee accepts, and signs in as a manager of the same company', async () => {
    const owner = await signUp(server, { companyName: '자연건설' });
    const inv = (await invite(owner.accessToken, 'lee@example.com').expect(201))
      .body as Invite;
    expect(inv).toMatchObject({ email: 'lee@example.com', role: 'manager' });
    expect(typeof inv.token).toBe('string');
    await accept(inv.token, 'Lee').expect(201);
    const tokens = await signIn(server, 'lee@example.com');
    const me = await request(server)
      .get('/v1/me')
      .set(bearer(tokens.accessToken))
      .expect(200);
    expect(me.body).toMatchObject({
      name: 'Lee',
      role: 'manager',
      company: { name: '자연건설' },
    });
    const stored = await prisma.invitation.findFirstOrThrow();
    expect(stored.tokenHash).not.toBe(inv.token);
  });

  it('a manager or estimator cannot invite', async () => {
    const { member: manager } = await ownerWithMember('manager');
    await invite(manager.accessToken, 'x@example.com').expect(403);
    const { member: estimator } = await ownerWithMember('estimator');
    await invite(estimator.accessToken, 'y@example.com').expect(403);
  });

  it("inviting an existing user's email in another case is 409", async () => {
    await signUp(server, { email: 'taken@example.com' });
    const other = await signUp(server);
    await invite(other.accessToken, ' Taken@Example.COM ').expect(409);
  });

  it('a second invitation to the same email replaces the first', async () => {
    const owner = await signUp(server);
    const first = (
      await invite(owner.accessToken, 'lee@example.com').expect(201)
    ).body as Invite;
    const second = (
      await invite(owner.accessToken, 'lee@example.com', 'estimator').expect(
        201,
      )
    ).body as Invite;
    const res = await accept(first.token).expect(400);
    expect(res.body.message).toBe('Invitation is invalid or expired');
    await accept(second.token).expect(201);
  });

  it('an expired invitation is rejected', async () => {
    const owner = await signUp(server);
    const inv = (await invite(owner.accessToken, 'lee@example.com').expect(201))
      .body as Invite;
    await prisma.invitation.update({
      where: { id: inv.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await accept(inv.token).expect(400);
    expect(await prisma.user.count()).toBe(1);
  });

  it('accepting one invitation twice in parallel creates one user', async () => {
    const owner = await signUp(server);
    const inv = (await invite(owner.accessToken, 'lee@example.com').expect(201))
      .body as Invite;
    const results = await Promise.all([accept(inv.token), accept(inv.token)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
    expect(
      await prisma.user.count({ where: { email: 'lee@example.com' } }),
    ).toBe(1);
  });

  it("list shows only this company's pending invitations, without tokens", async () => {
    const a = await signUp(server);
    const b = await signUp(server);
    await invite(a.accessToken, 'a1@example.com').expect(201);
    await invite(b.accessToken, 'b1@example.com').expect(201);
    const accepted = (await invite(a.accessToken, 'a2@example.com').expect(201))
      .body as Invite;
    await accept(accepted.token).expect(201);
    const res = await request(server)
      .get('/v1/invitations')
      .set(bearer(a.accessToken))
      .expect(200);
    expect(res.body.map((i: Invite) => i.email)).toEqual(['a1@example.com']);
    expect(res.body[0]).not.toHaveProperty('token');
    expect(res.body[0]).not.toHaveProperty('tokenHash');
  });

  it("cancelling another company's invitation is 404", async () => {
    const a = await signUp(server);
    const b = await signUp(server);
    const inv = (await invite(b.accessToken, 'b1@example.com').expect(201))
      .body as Invite;
    await request(server)
      .delete(`/v1/invitations/${inv.id}`)
      .set(bearer(a.accessToken))
      .expect(404);
    await request(server)
      .delete(`/v1/invitations/${inv.id}`)
      .set(bearer(b.accessToken))
      .expect(204);
    await accept(inv.token).expect(400);
  });

  it('invite and cancel write audit entries', async () => {
    const owner = await signUp(server);
    const inv = (await invite(owner.accessToken, 'lee@example.com').expect(201))
      .body as Invite;
    await request(server)
      .delete(`/v1/invitations/${inv.id}`)
      .set(bearer(owner.accessToken))
      .expect(204);
    const logs = await prisma.auditLog.findMany({
      orderBy: { createdAt: 'asc' },
    });
    expect(logs.map((l) => [l.action, l.targetId])).toEqual([
      ['invitation.created', inv.id],
      ['invitation.cancelled', inv.id],
    ]);
  });
});
