import request from 'supertest';
import type { App } from 'supertest/types.js';
import { bearer, signUp, type Tokens } from './auth.js';

export type Member = Tokens & { id: string; email: string };

/** Signs up a company, then invites and accepts one member of the given role. */
export async function companyWithMember(
  server: App,
  role: 'manager' | 'estimator' = 'manager',
) {
  const owner = await signUp(server);
  const email = `${role}.${owner.email}`;
  const inv = await request(server)
    .post('/v1/invitations')
    .set(bearer(owner.accessToken))
    .send({ email, role })
    .expect(201);
  const tokens = (
    await request(server)
      .post('/v1/invitations/accept')
      .send({
        token: inv.body.token,
        name: 'Member',
        password: 'correct horse battery',
      })
      .expect(201)
  ).body as Tokens;
  const me = await request(server)
    .get('/v1/me')
    .set(bearer(tokens.accessToken))
    .expect(200);
  const ownerMe = await request(server)
    .get('/v1/me')
    .set(bearer(owner.accessToken))
    .expect(200);
  return {
    owner: { ...owner, id: ownerMe.body.id as string } as Member,
    member: { ...tokens, id: me.body.id as string, email } as Member,
    invitationId: inv.body.id as string,
  };
}

/** Invites and accepts one more member into the owner's company. */
export async function addMember(
  server: App,
  ownerToken: string,
  role: 'manager' | 'estimator',
  email: string,
): Promise<Member> {
  const inv = await request(server)
    .post('/v1/invitations')
    .set(bearer(ownerToken))
    .send({ email, role })
    .expect(201);
  const tokens = (
    await request(server)
      .post('/v1/invitations/accept')
      .send({
        token: inv.body.token,
        name: role,
        password: 'correct horse battery',
      })
      .expect(201)
  ).body as Tokens;
  const me = await request(server)
    .get('/v1/me')
    .set(bearer(tokens.accessToken))
    .expect(200);
  return { ...tokens, id: me.body.id as string, email };
}
