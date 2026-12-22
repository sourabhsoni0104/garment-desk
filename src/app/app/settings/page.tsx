import { Download, Moon, Sun } from "lucide-react";
import QRCode from "qrcode";
import { canApprove, getSession, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { encryptionReady, open } from "@/lib/crypto";
import { BRAND, fmtDate, timeAgo } from "@/lib/format";
import { mfaEnabled, recoveryCodesLeft } from "@/lib/mfa";
import { otpauthUrl } from "@/lib/totp";
import { aiEnabled, aiLabel } from "@/lib/loom";
import { PASSWORD_MIN } from "@/lib/security";
import { currentTheme } from "@/lib/theme";
import { whatsappConfigured } from "@/lib/whatsapp";
import { describeEvent } from "@/components/activity";
import { FEATURES, hasFeature, type Feature } from "@/lib/features";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/fields";
import { PageHeader } from "@/components/ui";
import { saveModules } from "../factory-actions";
import { Submit } from "@/components/submit";
import {
  addMember,
  changePassword,
  deleteMyAccount,
  deleteWorkspace,
  removeMember,
  resetMemberPassword,
  revokeSession,
  saveFactory,
  updateProfile,
} from "../actions";
import { logout } from "../../(auth)/actions";
import { setTheme } from "../../theme-actions";
import { resetMemberTwoStep } from "../security-actions";
import { TwoStep } from "./two-step";

export const metadata = { title: "Settings" };

/** A settings block: explanation on the left, controls on the right. */
function Block({ id, title, hint, children }: { id: string; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="grid scroll-mt-24 gap-4 border-t border-line py-8 first:border-t-0 first:pt-0 lg:grid-cols-[220px_1fr] lg:gap-8">
      <div>
        <h2 className="text-base font-semibold">{title}</h2>
        {hint && <p className="mt-1 text-sm text-muted">{hint}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

function StatusRow({ label, ok, value }: { label: string; ok: boolean; value: string }) {
  return (
    <li className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
      <span>{label}</span>
      <span className={`pill normal-case ${ok ? "bg-ok-bg text-ok" : "bg-warn-bg text-warn"}`}>{value}</span>
    </li>
  );
}

/** "Chrome on Windows" from a browser's long identification string. */
function device(ua: string | null) {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iPhone or iPad" : /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "unknown system";
  return `${browser} on ${os}`;
}

export default async function Settings() {
  const user = await requireUser();
  const current = await getSession();
  const theme = await currentTheme();
  const [team, sessions, events] = await Promise.all([
    db.user.findMany({ where: { factoryId: user.factoryId }, orderBy: { createdAt: "asc" } }),
    db.session.findMany({ where: { userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { lastSeenAt: "desc" } }),
    canApprove(user)
      ? db.event.findMany({ where: { factoryId: user.factoryId }, orderBy: { createdAt: "desc" }, take: 25 })
      : Promise.resolve([]),
  ]);
  const f = user.factory;
  const approver = canApprove(user);
  const owner = user.role === "owner";
  const waToken = whatsappConfigured();

  // Two-step sign-in: off, mid-setup (a secret exists but isn't confirmed), or on.
  const pendingSecret = !mfaEnabled(user) ? open(user.totpSecretEnc) : null;
  const qr = pendingSecret ? await QRCode.toDataURL(otpauthUrl(pendingSecret, user.email, BRAND), { margin: 1, width: 352 }) : null;
  const twoStep = !encryptionReady()
    ? ({ status: "unavailable" } as const)
    : mfaEnabled(user)
      ? ({ status: "on", since: fmtDate(user.totpEnabledAt), codesLeft: recoveryCodesLeft(user) } as const)
      : pendingSecret && qr
        ? ({ status: "setup", qr, secret: pendingSecret } as const)
        : ({ status: "off" } as const);

  const sections = [
    { id: "business", label: "Business" },
    { id: "modules", label: "Modules" },
    { id: "connections", label: "Connections" },
    { id: "team", label: "Team" },
    { id: "profile", label: "Your profile" },
    { id: "password", label: "Password" },
    { id: "two-step", label: "Two-step sign-in" },
    { id: "devices", label: "Signed-in devices" },
    { id: "appearance", label: "Appearance" },
    ...(approver ? [{ id: "activity", label: "Activity log" }] : []),
    { id: "data", label: "Your data" },
  ];

  return (
    <>
      <PageHeader title="Settings" subtitle={f.name}>
        <form action={logout}><button className="btn-ghost">Sign out</button></form>
      </PageHeader>

      <nav aria-label="Settings sections" className="mb-6 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-line">
        {sections.map((s) => (
          <a key={s.id} href={`#${s.id}`} className="-mb-px shrink-0 border-b-2 border-transparent px-3 py-2.5 text-sm font-medium text-muted hover:border-line hover:text-ink">{s.label}</a>
        ))}
      </nav>

      <div className="panel px-5 py-6 sm:px-8">
        <Block id="business" title="Business" hint="Used on orders, POs and exports.">
          <form action={saveFactory}>
            <fieldset disabled={!approver} className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2"><label className="label" htmlFor="f-name">Business name</label><input id="f-name" name="name" defaultValue={f.name} maxLength={120} className="input" /></div>
              <div><label className="label" htmlFor="f-city">City</label><input id="f-city" name="city" defaultValue={f.city ?? ""} maxLength={80} className="input" /></div>
              <div><label className="label" htmlFor="f-gst">GSTIN</label><input id="f-gst" name="gstin" defaultValue={f.gstin ?? ""} maxLength={15} className="input num" /></div>
              <Field label="Address" name="address" defaultValue={f.address ?? ""} maxLength={300} hint="Printed on invoices and challans." />
              <Field label="PIN code" name="pincode" defaultValue={f.pincode ?? ""} maxLength={6} inputMode="numeric" className="num" />
              <Field label="Bank details for invoices" name="bankDetails" defaultValue={f.bankDetails ?? ""} maxLength={300} wide placeholder="Account name, number, IFSC" />
              <div>
                <label className="label" htmlFor="f-waste">Fabric wastage, %</label>
                <input id="f-waste" name="wastagePct" type="number" min={0} max={50} step="0.5" defaultValue={f.wastagePct} className="input num" />
                <p className="mt-1 text-xs text-muted">Added on top of the fabric needed when a mill PO is drafted.</p>
              </div>
              <div>
                <label className="label" htmlFor="f-wa">WhatsApp phone number ID</label>
                <input id="f-wa" name="waPhoneNumberId" defaultValue={f.waPhoneNumberId ?? ""} inputMode="numeric" maxLength={30} className="input num" placeholder="112233445566778" />
                <p className="mt-1 text-xs text-muted">From Meta → WhatsApp → API setup. Messages to that number come here.</p>
              </div>
              {approver && <div className="sm:col-span-2"><Submit pending="Saving…">Save business details</Submit></div>}
            </fieldset>
            {!approver && <p className="mt-3 text-xs text-muted">Only owners and managers can change these.</p>}
          </form>
        </Block>

        <Block id="modules" title="Modules" hint="Switch off what you do not use. Its records are kept and come back when you switch it on.">
          <ActionForm action={saveModules} submit="Save modules" keep className="grid gap-4 sm:grid-cols-2">
            <fieldset disabled={!approver} className="grid gap-3 sm:col-span-2 sm:grid-cols-2">
              {(Object.keys(FEATURES) as Feature[]).map((k) => (
                <label key={k} className="flex cursor-pointer items-start gap-3 rounded-xl border border-line p-3.5 text-sm hover:bg-raised/60">
                  <input type="checkbox" name={`on_${k}`} value="1" defaultChecked={hasFeature(f, k)} className="switch mt-0.5" />
                  <span><span className="font-medium">{FEATURES[k].label}</span><span className="block text-xs text-muted">{FEATURES[k].hint}</span></span>
                </label>
              ))}
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line p-3.5 text-sm hover:bg-raised/60 sm:col-span-2">
                <input type="checkbox" name="autoBuy" value="1" defaultChecked={f.autoBuy} className="switch mt-0.5" />
                <span><span className="font-medium">Draft material POs when an order is approved</span><span className="block text-xs text-muted">Fabric, thread and trims that stock does not cover. They still wait for approval.</span></span>
              </label>
              <Field label="Bill rate may exceed the PO by, %" name="rateTolerancePct" type="number" defaultValue={f.rateTolerancePct} />
              <Field label="Hold a lot when rejected pieces exceed, %" name="qcMaxRejectPct" type="number" defaultValue={f.qcMaxRejectPct} />
            </fieldset>
          </ActionForm>
        </Block>

        <Block id="connections" title="Connections" hint="Keys are stored on the server, never in the browser. They are set where the app is hosted.">
          <ul className="divide-y divide-line rounded-2xl border border-line">
            <StatusRow label="AI assistant" ok={aiEnabled()} value={aiEnabled() ? aiLabel() : "Off"} />
            <li className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
              <span>AI drafts allowed per day</span>
              <span className="num font-medium">{f.aiDailyLimit}</span>
            </li>
            <StatusRow label="WhatsApp access token" ok={waToken} value={waToken ? "Set" : "Not set"} />
            <StatusRow label="WhatsApp number linked" ok={!!f.waPhoneNumberId} value={f.waPhoneNumberId ? "Linked" : "Not linked"} />
          </ul>
        </Block>

        <Block id="team" title="Team" hint="Owners and managers approve orders and POs. Supervisors update the shop floor, here or on WhatsApp.">
          <ul className="divide-y divide-line rounded-2xl border border-line">
            {team.map((m) => (
              <li key={m.id} className="px-5 py-3">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{m.name}{m.id === user.id ? <span className="font-normal text-muted"> (you)</span> : null}</p>
                    <p className="truncate text-xs text-muted">{m.email}{m.phone ? <> · <span className="num">+{m.phone}</span></> : " · no WhatsApp number"}</p>
                  </div>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span className={`pill normal-case ${m.totpEnabledAt ? "bg-ok-bg text-ok" : "bg-raised text-muted"}`}>{m.totpEnabledAt ? "Two-step on" : "Two-step off"}</span>
                    <span className="pill bg-raised text-ink">{m.role}</span>
                  </span>
                </div>
                {owner && m.role !== "owner" && (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs font-medium text-link hover:underline">Reset password or remove</summary>
                    <form action={resetMemberPassword.bind(null, m.id)} className="mt-3 flex flex-wrap items-end gap-2">
                      <div className="min-w-0 flex-1">
                        <label className="label" htmlFor={`reset-${m.id}`}>New temporary password ({PASSWORD_MIN}+ characters)</label>
                        <input id={`reset-${m.id}`} name="password" type="text" minLength={PASSWORD_MIN} className="input" required />
                      </div>
                      <Submit className="btn-ghost shrink-0" pending="Saving…">Reset password</Submit>
                    </form>
                    {m.totpEnabledAt && (
                      <form action={resetMemberTwoStep.bind(null, m.id)} className="mt-3">
                        <button className="text-xs font-medium text-link hover:underline">Turn off two-step sign-in for {m.name} (lost phone)</button>
                      </form>
                    )}
                    <form action={removeMember.bind(null, m.id)} className="mt-3">
                      <button className="text-xs font-medium text-danger hover:underline">Remove {m.name} from the team</button>
                    </form>
                  </details>
                )}
              </li>
            ))}
          </ul>
          {owner && (
            <form action={addMember} className="mt-5 rounded-2xl border border-line p-5">
              <h3 className="text-sm font-semibold">Add a team member</h3>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div><label className="label" htmlFor="m-name">Name</label><input id="m-name" name="name" className="input" maxLength={80} required /></div>
                <div><label className="label" htmlFor="m-email">Email (their sign-in)</label><input id="m-email" name="email" type="email" className="input" maxLength={254} required /></div>
                <div><label className="label" htmlFor="m-phone">WhatsApp number</label><input id="m-phone" name="phone" className="input num" maxLength={20} placeholder="98765 43210" /></div>
                <div>
                  <label className="label" htmlFor="m-role">Role</label>
                  <select id="m-role" name="role" className="input" defaultValue="supervisor">
                    <option value="supervisor">Supervisor (updates the floor)</option>
                    <option value="manager">Manager (can approve)</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="label" htmlFor="m-pass">Temporary password ({PASSWORD_MIN}+ characters)</label>
                  <input id="m-pass" name="password" type="text" minLength={PASSWORD_MIN} className="input" required />
                  <p className="mt-1 text-xs text-muted">Give it to them yourself. They should change it after signing in.</p>
                </div>
              </div>
              <div className="mt-4"><Submit pending="Adding…">Add team member</Submit></div>
            </form>
          )}
        </Block>

        <Block id="profile" title="Your profile" hint={`You sign in as ${user.email}.`}>
          <form action={updateProfile} className="grid gap-4 sm:grid-cols-2">
            <div><label className="label" htmlFor="p-name">Name</label><input id="p-name" name="name" defaultValue={user.name} maxLength={80} className="input" required /></div>
            <div>
              <label className="label" htmlFor="p-phone">Your WhatsApp number</label>
              <input id="p-phone" name="phone" defaultValue={user.phone ?? ""} maxLength={20} className="input num" placeholder="98765 43210" />
              <p className="mt-1 text-xs text-muted">So your floor updates on WhatsApp are recognised.</p>
            </div>
            <div className="sm:col-span-2"><Submit pending="Saving…">Save profile</Submit></div>
          </form>
        </Block>

        <Block id="password" title="Password" hint="Changing it signs you out on every other device.">
          <form action={changePassword} className="grid gap-4 sm:grid-cols-2">
            <div><label className="label" htmlFor="pw-cur">Current password</label><input id="pw-cur" name="current" type="password" autoComplete="current-password" className="input" required /></div>
            <div><label className="label" htmlFor="pw-new">New password ({PASSWORD_MIN}+ characters)</label><input id="pw-new" name="next" type="password" minLength={PASSWORD_MIN} maxLength={256} autoComplete="new-password" className="input" required /></div>
            <div className="sm:col-span-2"><Submit pending="Changing…">Change password</Submit></div>
          </form>
        </Block>

        <Block id="two-step" title="Two-step sign-in" hint="After your password, signing in also asks for a 6-digit code from an app on your phone. A stolen password alone is then not enough.">
          <TwoStep {...twoStep} />
        </Block>

        <Block id="devices" title="Signed-in devices" hint="Sign out any device you don’t recognise.">
          <ul className="divide-y divide-line rounded-2xl border border-line">
            {sessions.map((s) => {
              const here = s.id === current?.sessionId;
              return (
                <li key={s.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-medium" title={s.userAgent ?? undefined}>{device(s.userAgent)}</span>
                    <span className="num block text-xs text-muted">Active {timeAgo(s.lastSeenAt)} · IP {s.ip ?? "unknown"}</span>
                  </span>
                  {here ? (
                    <span className="pill normal-case bg-ok-bg text-ok">This device</span>
                  ) : (
                    <form action={revokeSession.bind(null, s.id)}><button className="btn-sm">Sign out</button></form>
                  )}
                </li>
              );
            })}
          </ul>
        </Block>

        <Block id="appearance" title="Appearance" hint="Saved for this device only.">
          <form action={setTheme} className="grid max-w-md grid-cols-2 gap-3">
            {([["light", "Light", Sun], ["dark", "Dark", Moon]] as const).map(([value, label, Icon]) => (
              <button
                key={value}
                name="theme"
                value={value}
                aria-pressed={theme === value}
                className={`flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm font-medium ${theme === value ? "border-brand bg-brand-mist text-ink" : "border-line text-muted hover:bg-raised hover:text-ink"}`}
              >
                <Icon className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                {label}
              </button>
            ))}
          </form>
        </Block>

        {approver && (
          <Block id="activity" title="Activity log" hint="The last 25 things done in this workspace.">
            {events.length === 0 ? (
              <p className="text-sm text-muted">Nothing recorded yet.</p>
            ) : (
              <ul className="divide-y divide-line rounded-2xl border border-line">
                {events.map((e) => {
                  const a = describeEvent(e.action);
                  const Icon = a.icon;
                  const failed = e.result === "fail";
                  return (
                    <li key={e.id} className="flex items-start justify-between gap-4 px-5 py-3 text-sm">
                      <div className="flex min-w-0 gap-3">
                        <span className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full ${failed ? "bg-danger-bg text-danger" : a.tone}`} aria-hidden="true">
                          <Icon className="h-3.5 w-3.5" strokeWidth={2} />
                        </span>
                        <p className="min-w-0">
                          <span className="font-medium">{e.actor ?? "System"}</span> <span className="text-muted">{failed && e.action === "auth.login" ? "failed to sign in" : a.text}</span> {e.detail}
                          {failed && e.action !== "auth.login" && <span className="pill ml-2 normal-case bg-danger-bg text-danger">Failed</span>}
                        </p>
                      </div>
                      <span className="num shrink-0 text-right text-xs text-muted">{timeAgo(e.createdAt)}{e.ip ? <span className="block">{e.ip}</span> : null}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Block>
        )}

        <Block id="data" title="Your data" hint={owner ? "Take a copy at any time. It is yours." : undefined}>
          {owner ? (
            <>
              <form method="post" action="/api/export/workspace" className="flex flex-wrap items-end gap-2">
                <div className="min-w-0 flex-1 sm:max-w-xs">
                  <label className="label" htmlFor="export-pass">Your password</label>
                  <input id="export-pass" name="password" type="password" autoComplete="current-password" className="input" required />
                </div>
                <button className="btn-ghost shrink-0"><Download className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />Download everything (JSON)</button>
              </form>
              <p className="mt-2 text-xs text-muted">Orders, POs, lots, buyers, mills, messages, team and the activity log. Your password is asked again because this file holds everything.</p>
              <details className="mt-6 rounded-2xl border border-danger/40 p-5">
                <summary className="cursor-pointer text-sm font-semibold text-danger">Delete this workspace permanently</summary>
                <p className="mt-2 text-sm text-muted">This deletes every order, PO, lot, message, buyer, mill and team account. It cannot be undone. Download your data first.</p>
                <form action={deleteWorkspace} className="mt-4 grid gap-3 sm:grid-cols-2">
                  <div><label className="label" htmlFor="del-confirm">Type “{f.name}” to confirm</label><input id="del-confirm" name="confirm" className="input" required /></div>
                  <div><label className="label" htmlFor="del-pass">Your password</label><input id="del-pass" name="password" type="password" className="input" autoComplete="current-password" required /></div>
                  <div className="sm:col-span-2"><Submit className="btn-danger" pending="Deleting…">Delete workspace</Submit></div>
                </form>
              </details>
            </>
          ) : (
            <details className="rounded-2xl border border-danger/40 p-5">
              <summary className="cursor-pointer text-sm font-semibold text-danger">Delete my account</summary>
              <form action={deleteMyAccount} className="mt-4 flex flex-wrap items-end gap-3">
                <div className="min-w-0 flex-1"><label className="label" htmlFor="del-me">Your password</label><input id="del-me" name="password" type="password" className="input" autoComplete="current-password" required /></div>
                <Submit className="btn-danger" pending="Deleting…">Delete my account</Submit>
              </form>
            </details>
          )}
        </Block>
      </div>
    </>
  );
}
