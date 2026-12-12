import request from 'supertest';
import type { App } from 'supertest/types.js';

export type Tokens = { accessToken: string; refreshToken: string };

export const PASSWORD = 'correct horse battery';

let counter = 0;

/** Signs up a new company and returns its owner's tokens and email. */
export async function signUp(
  server: App,
  overrides: Partial<{
    companyName: string;
    name: string;
    email: string;
    password: string;
  }> = {},
): Promise<Tokens & { email: string }> {
  counter += 1;
  const body = {
    companyName: `Company ${counter}`,
    name: `Owner ${counter}`,
    email: `owner${counter}@example.com`,
    password: PASSWORD,
    ...overrides,
  };
  const res = await request(server)
    .post('/v1/auth/sign-up')
    .send(body)
    .expect(201);
  return { ...(res.body as Tokens), email: body.email };
}

export async function signIn(
  server: App,
  email: string,
  password = PASSWORD,
): Promise<Tokens> {
  const res = await request(server)
    .post('/v1/auth/token')
    .send({ email, password })
    .expect(200);
  return res.body as Tokens;
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
