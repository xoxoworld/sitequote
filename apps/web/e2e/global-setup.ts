import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { call, PASSWORD, stateFile, USERS_FILE, type Users } from "./api";

type Tokens = { accessToken: string; refreshToken: string };

/** A fresh company per run (owner, manager, estimator), and signed-in browser state for the two staff roles. */
export default async function globalSetup() {
  const run = Date.now();
  const email = (role: string) => `e2e-${role}-${run}@example.com`;

  const owner = await call<Tokens>("POST", "/auth/sign-up", {
    companyName: "자연건축",
    email: email("owner"),
    password: PASSWORD,
    name: "김대표",
  });
  for (const [role, name] of [
    ["manager", "이팀장"],
    ["estimator", "박견적"],
  ] as const) {
    const invitation = await call<{ token: string }>("POST", "/invitations", { email: email(role), role }, owner.accessToken);
    await call("POST", "/invitations/accept", { token: invitation.token, name, password: PASSWORD });
  }

  const signedIn: Record<string, Tokens> = {};
  for (const role of ["manager", "estimator"] as const) {
    const tokens = await call<Tokens>("POST", "/auth/token", { email: email(role), password: PASSWORD });
    signedIn[role] = tokens;
    const expires = Math.floor(Date.now() / 1000) + 14 * 86_400;
    const cookie = (name: string, value: string) => ({
      name,
      value,
      domain: "localhost",
      path: "/",
      expires,
      httpOnly: true,
      secure: false,
      sameSite: "Lax" as const,
    });
    mkdirSync(dirname(stateFile(role)), { recursive: true });
    writeFileSync(
      stateFile(role),
      JSON.stringify({ cookies: [cookie("sq_access", tokens.accessToken), cookie("sq_refresh", tokens.refreshToken)], origins: [] }),
    );
  }

  const { key: integrationKey } = await call<{ key: string }>(
    "POST",
    "/integration-keys",
    { name: "jayeon 홈페이지" },
    owner.accessToken,
  );

  const users: Users = {
    owner: email("owner"),
    manager: email("manager"),
    estimator: email("estimator"),
    estimatorToken: signedIn.estimator!.accessToken,
    managerToken: signedIn.manager!.accessToken,
    integrationKey,
  };
  writeFileSync(USERS_FILE, JSON.stringify(users));
}
