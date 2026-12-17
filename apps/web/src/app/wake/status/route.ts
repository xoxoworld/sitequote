import { connection } from "next/server";
import { fetchApiAwake } from "@/lib/awake";
import { apiUrl } from "@/lib/server-env";

/** Asked by pages that wait for the API server; asking is also what wakes it. */
export async function GET(): Promise<Response> {
  await connection();
  return Response.json(
    { awake: await fetchApiAwake(apiUrl()) },
    { headers: { "cache-control": "no-store" } },
  );
}
