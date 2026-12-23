"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { APIError } from "better-auth/api";
import { auth } from "@/lib/auth";
import { getUser } from "@/lib/auth-server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getServerDict } from "@/lib/i18n/server";
import { ASSIGNABLE_ROLES, type AssignableRole } from "@/lib/types";

export type CreateUserState = { error: string | null; ok: boolean };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const isAssignable = (value: string): value is AssignableRole =>
  (ASSIGNABLE_ROLES as readonly string[]).includes(value);

// Gate: only an authenticated admin may manage users.
async function callerIsAdmin() {
  const user = await getUser();
  if (!user) return false;
  const supabase = await createClient();
  const { data: caller } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();
  return caller?.role === "admin";
}

export async function createUser(
  _prev: CreateUserState,
  formData: FormData,
): Promise<CreateUserState> {
  const T = await getServerDict();
  const E = T.settings.users.errors;

  if (!(await callerIsAdmin())) return { ok: false, error: E.forbidden };

  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const fullName = String(formData.get("fullName") ?? "").trim();
  const role = String(formData.get("role") ?? "");

  if (!EMAIL_RE.test(email)) return { ok: false, error: E.invalidEmail };
  if (password.length < 6) return { ok: false, error: E.tooShort };
  if (!fullName) return { ok: false, error: E.nameRequired };
  if (!isAssignable(role)) return { ok: false, error: E.generic };

  // The user.create databaseHook (src/lib/auth.ts) inserts the profiles row
  // (full_name from name, role technician); the chosen role is set below.
  let created;
  try {
    created = await auth.api.createUser({
      body: { email, password, name: fullName, role: "user" },
      headers: await headers(),
    });
  } catch (error) {
    if (error instanceof APIError) {
      const msg = error.message?.toLowerCase() ?? "";
      if (msg.includes("already") || msg.includes("exist")) {
        return { ok: false, error: E.exists };
      }
      return { ok: false, error: E.generic };
    }
    throw error;
  }

  // No row back means the hook or this update failed; remove the auth user so
  // it isn't left orphaned or with the wrong role.
  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .update({ role })
    .eq("id", created.user.id)
    .select("id")
    .maybeSingle();
  if (!profile) {
    await auth.api.removeUser({
      body: { userId: created.user.id },
      headers: await headers(),
    });
    return { ok: false, error: E.generic };
  }

  revalidatePath("/settings");
  return { ok: true, error: null };
}

export async function updateUserRole(
  userId: string,
  role: AssignableRole,
): Promise<{ error: string | null }> {
  const T = await getServerDict();
  if (!(await callerIsAdmin())) {
    return { error: T.settings.users.errors.forbidden };
  }
  if (!isAssignable(role)) return { error: T.common.saveError };

  // Admins are left alone: the UI could not make them admin again.
  const { data: updated } = await createAdminClient()
    .from("profiles")
    .update({ role })
    .eq("id", userId)
    .neq("role", "admin")
    .select("id")
    .maybeSingle();
  if (!updated) return { error: T.common.saveError };

  revalidatePath("/settings");
  return { error: null };
}
