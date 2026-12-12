import "server-only";
import type { MeView } from "@sitequote/shared";
import { cache } from "react";
import { apiOrRedirect } from "./api";

/** The signed-in staff member, fetched once per request however many components ask. */
export const getMe = cache(() => apiOrRedirect<MeView>("GET", "/me"));
