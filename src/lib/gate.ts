import "server-only";
import { redirect } from "next/navigation";
import { canApprove, requireUser } from "./auth";
import { hasFeature, type Feature } from "./features";

/** For pages of a switchable module: signed in, module on, and (for money and pay) an owner or manager. */
export async function openModule(feature: Feature, approverOnly = false) {
  const user = await requireUser();
  if (!hasFeature(user.factory, feature)) redirect("/app/settings#modules");
  if (approverOnly && !canApprove(user)) redirect("/app");
  return user;
}
