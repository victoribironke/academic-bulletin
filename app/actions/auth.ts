"use server";

import { cookies } from "next/headers";
import { signIn, signOut } from "@/auth";
import { VIEW_AS_COOKIE } from "@/lib/view-as-names";

/** Starts Google sign-in; Google returns the user to /dashboard. */
export async function signInWithGoogle() {
  await signIn("google", { redirectTo: "/dashboard" });
}

export async function logOut() {
  // Signing out also ends any "view as" (lib/view-as.ts).
  (await cookies()).delete(VIEW_AS_COOKIE);
  await signOut({ redirectTo: "/login" });
}
