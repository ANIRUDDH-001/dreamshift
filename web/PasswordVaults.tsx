// Settings › Passwords and keys, the top half: Dreamshift's own vaults (server/pwstore.ts, docs/passwords.md). Each vault has a
// level (fills at once / asks you on your phone / never for agents), its items (logins, cards, notes), an import from
// any common password manager's export file, and copying a connected vault in (once or kept in sync).
// Keys on this page: N new vault, I import a file, C set up this computer (or give the linked phone its vaults, or
// bind its key to the signed helper),
// / search the open vault, Esc closes the open item.
import { keyAway } from "./surface.tsx";
import { useConfirm } from "./ConfirmDialog.tsx";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { api, type PwComputer, type PwToSetUp, type PwItem, type PwLevel, type PwPage, type PwPreview, type PwSecrets, type PwSplitSuggestion } from "./api.ts";
import { filterBy, rankBy, terms } from "./search.ts";
import { firstChar } from "./team.ts";
import { SetGroup, SetRow, SetSwitch, SetTitle } from "./Settings.tsx";
import { I } from "./icons.tsx";
import { Select, Notice, Segmented, Badge, Button, Dot, IconButton, Highlight, SearchEmpty, SearchField, Switch, type DotTone, SkeletonRows, Shimmer } from "./ui.tsx";
import { ariaKeys } from "./keys.ts";
import { Input } from "./components/ui/input.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import { Label } from "./components/ui/label.tsx";
import { MacLogins, SITE_LOGINS_EVENT } from "./Mac.tsx";
import { PW_APPS, PwAppLogo, type PwApp } from "./pwapps.tsx";
import { isTyping, inOverlay } from "./typing.ts";
import { cardProblem } from "./pwcard.ts";
import { computerLabel } from "./device.ts";
import { needsSwitch } from "./bindswitch.ts";
import { BIND_SWITCH_CLOSED, openBindSwitch } from "./BindSwitch.tsx";
import { t, uiLocale, useT, useTN } from "./i18n.ts";

/** "1 older version kept" in the singular, as the phones' "1 earlier version kept in Dreamshift.". */
const olderVersions = (tr: ReturnType<typeof useT>, n: number) => (n === 1 ? tr("1 older version kept") : tr("{n} older versions kept", { n }));

// English here; translated where it shows (tr(LEVEL[l].label)).
const LEVEL: Record<PwLevel, { label: string; tip: string }> = {
  // i18n-ignore: translated at render
  free: { label: "Fills at once", tip: "Agents use these logins without asking you. The key is on this server." },
  // i18n-ignore: translated at render
  approval: { label: "Asks you", tip: "Every use needs your approval on your phone or computer (face or fingerprint). The server cannot open it alone." },
  // i18n-ignore: translated at render
  never: { label: "Never for agents", tip: "Only you, on your own devices. Agents can save logins here but never use them." },
};
const RANK: Record<PwLevel, number> = { free: 0, approval: 1, never: 2 };

/** A file as base64 (for the import call). */
const base64Of = (f: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => reject(new Error(t("The file could not be read.")));
    r.readAsDataURL(f);
  });

const typing = (e: KeyboardEvent) => isTyping(e);

/** ⌘K "New vault" / "Import passwords" / "All Items" / "Favorites": opens Settings › Passwords and keys and starts that action there. The page may mount
 *  only after the call, so the wish waits here until it does. */
const VAULT_ACTION = "taskdesk:vault-action";
export type VaultActionKind = "new" | "import" | "computer" | "all" | "favorites";
let pendingAction: VaultActionKind | null = null;
export function vaultAction(kind: VaultActionKind) {
  pendingAction = kind;
  window.dispatchEvent(new Event(VAULT_ACTION));
}


type Tr = ReturnType<typeof useT>;
type Vault = Extract<PwPage, { available: true }>["vaults"][number];

/** Who may use a vault, said in a sentence with a traffic-light dot (the vault list, its page and its items say it the same way). */
const ACCESS: Record<PwLevel, { tone: DotTone; sentence: string }> = {
  // i18n-ignore: translated at render
  free: { tone: "ok", sentence: "Agents can use it directly" },
  // i18n-ignore: translated at render
  approval: { tone: "warn", sentence: "Agents ask you first" },
  // i18n-ignore: translated at render
  never: { tone: "bad", sentence: "Never for agents" },
};
function Access({ level }: { level: PwLevel }) {
  const tr = useT();
  return (
    <span className="pw-access" data-tip={tr(LEVEL[level].tip)}>
      <span className={`pw-access-ico ${ACCESS[level].tone}`} aria-hidden>{LEVEL_ICON[level]()}</span> {tr(ACCESS[level].sentence)}
    </span>
  );
}
export type PwOpenPage = Extract<PwPage, { available: true }>;

/** The vaults of website logins: a vault that holds only keys for programs belongs to the Keys page (docs/secrets.md). */
export const loginVaults = (page: PwOpenPage) => page.vaults.filter((v) => !((v.secrets ?? 0) > 0 && !v.logins && !v.cards && !v.notes && !v.passkeys));
/** A device holds the keys of the vaults that ask you or never fill: the phone, this computer, or both. */
export const hasDevices = (page: PwOpenPage) => page.phone || !!page.computers?.length;

/** The vaults' page of the server (null until it loaded), reloaded when the website logins change. */
export function usePwPage() {
  const [page, setPage] = useState<PwPage | null>(null);
  const load = useCallback(() => void api.passwords().then(setPage).catch(() => {}), []);
  useEffect(() => {
    load();
    window.addEventListener(SITE_LOGINS_EVENT, load);
    return () => window.removeEventListener(SITE_LOGINS_EVENT, load);
  }, [load]);
  return [page, load] as const;
}

/** N and I on the page, and the ⌘K actions (vaultAction). "computer" stays pending until the Devices tab mounts and takes it. */
export function useVaultAction(on: (kind: VaultActionKind) => void) {
  const cb = useRef(on);
  cb.current = on;
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (keyAway()) return;
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "n" || e.key === "N") (e.preventDefault(), cb.current("new"));
      else if (e.key === "i" || e.key === "I") (e.preventDefault(), cb.current("import"));
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  useEffect(() => {
    const take = () => {
      if (!pendingAction) return;
      cb.current(pendingAction);
      if (pendingAction !== "computer") pendingAction = null;
    };
    take();
    window.addEventListener(VAULT_ACTION, take);
    return () => window.removeEventListener(VAULT_ACTION, take);
  }, []);
}

/** "1 login", "3 logins": a vault often holds one card or one passkey. The phones say the same (iOS `PasswordSettings`, Android `counts`). */
export const LOGINS = ["1 login", "{n} logins"] as const;
const CARDS = ["1 card", "{n} cards"] as const;
const PASSKEYS = ["1 passkey", "{n} passkeys"] as const;
const NOTES = ["1 note", "{n} notes"] as const;
export const countOf = (tr: Tr, [one, many]: readonly [string, string], n: number | null | undefined) => (n === 1 ? tr(one) : tr(many, { n: n ?? 0 }));


/** The back link of a page inside Passwords, the same as Settings' own back to a parent section. */
export function BackTo({ label, onBack }: { label: string; onBack: () => void }) {
  const tr = useT();
  return (
    <Button variant="ghost" size="sm" className="page-back set-parent" onClick={onBack} tip={tr("Back to {section}", { section: label })}>
      <I.back />
      <span>{label}</span>
    </Button>
  );
}

/** A level's sign in a row (the same icons as Connectors); the tooltip says it in words. */
export const LEVEL_ICON: Record<PwLevel, () => ReactNode> = { free: () => <I.zap />, approval: () => <I.fingerprint />, never: () => <I.eyeOff /> };

/** One fixed-width icon column of a list row (Devices, vaults, connected password managers): the words in its tooltip. */
export function PwCell({ tip, tone, children }: { tip?: string; tone?: "bad" | "warn" | "ok"; children?: ReactNode }) {
  return (
    <span className={`pwl-cell ${tone ?? ""}`} data-tip={tip} aria-label={tip} role={tip ? "img" : undefined}>
      {children}
    </span>
  );
}
/** A count with its icon, right-aligned; 0 keeps the column's room but shows nothing. */
export function PwNum({ n, tip, children }: { n: number | null | undefined; tip: string; children: ReactNode }) {
  if (!n) return <span className="pwl-num" aria-hidden />;
  return (
    <span className="pwl-num" data-tip={tip} aria-label={tip} role="img">
      {n}
      {children}
    </span>
  );
}

/** A row of Your vaults that opens a page (All Items, Favorites, a vault): a tinted icon, the name with one line under it,
 *  the count on the right. The whole row is the button (a click, or Enter on the row). */
function VaultNavRow({ icon, tone, label, sub, bad, count, tip, keys, onOpen }: { icon: ReactNode; tone: "action" | "fav" | "muted" | "bad"; label: string; sub: string; bad?: boolean; count: number; tip?: string; keys?: string; onOpen: () => void }) {
  const tr = useT();
  return (
    <div
      className="mrow set-row pwl-row pwl-open pwv-row"
      role="button"
      tabIndex={0}
      aria-label={tr("Open {name}", { name: label })}
      aria-keyshortcuts={ariaKeys(keys)}
      data-tip={keys ? `${label} · ${keys}` : undefined}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        onOpen();
      }}
    >
      <span className={`pwv-icon ${tone}`} data-tip={tip} aria-hidden>
        {icon}
      </span>
      <span className="pwl-who two">
        <span className="set-label-text pwl-name" title={label}>{label}</span>
        <span className={`pwl-desc${bad ? " bad" : ""}`} title={sub}>{sub}</span>
      </span>
      <span className="pwv-count">{count}</span>
      <span className="pwl-chev" aria-hidden>
        <I.chevron />
      </span>
    </div>
  );
}

/** How many items a vault holds (logins, cards, passkeys, notes; not the archive). */
const totalOf = (v: Vault) => v.logins + v.cards + v.notes + (v.passkeys ?? 0);

/** The person's vaults (the phones' Your vaults the same way): All Items and Favorites across every vault on top, then
 *  one row per vault with its level (or what broke in its sync, red) under the name and its count on the right.
 *  A opens All Items, F Favorites. */
export function VaultList({ page, onOpen, onAdd, onBrowse }: { page: PwOpenPage; onOpen: (slug: string) => void; onAdd: () => void; onBrowse: (what: "all" | "favorites") => void }) {
  const tr = useT();
  const vaults = loginVaults(page);
  const browse = useRef(onBrowse);
  browse.current = onBrowse;
  const any = vaults.length > 0;
  useEffect(() => {
    if (!any) return;
    const k = (e: KeyboardEvent) => {
      if (keyAway() || typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "a" || e.key === "A") (e.preventDefault(), browse.current("all"));
      else if (e.key === "f" || e.key === "F") (e.preventDefault(), browse.current("favorites"));
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [any]);
  const all = vaults.reduce((n, v) => n + totalOf(v), 0);
  const favorites = vaults.reduce((n, v) => n + (v.favorites ?? 0), 0);
  return (
    <SetGroup title={tr("Your vaults")} note={tr("Stored on this server, every password, code and card sealed to the vault's own key. The level decides who can open a vault: agents at once, only after your approval, or never.")}>
      {vaults.length === 0 && (
        <SetRow label={tr("No vault yet")}>
          <Button variant="primary" size="sm" kbd="N" onClick={onAdd}>
            {tr("Add")}
          </Button>
        </SetRow>
      )}
      {any && (
        <>
          <VaultNavRow icon={<I.apps />} tone="action" label={tr("All Items")} sub={tr("{n} vaults", { n: vaults.length })} count={all} keys="A" onOpen={() => onBrowse("all")} />
          <VaultNavRow icon={<I.star />} tone="fav" label={tr("Favorites")} sub={tr("Shown first in AutoFill")} count={favorites} keys="F" onOpen={() => onBrowse("favorites")} />
        </>
      )}
      {vaults.map((v) => {
        const from = v.from ? (page.connected.find((c) => c.slug === v.from!.vault)?.name ?? v.from.vault) : "";
        const sync = v.from?.sync ? (v.from.error ? tr("Kept in sync with {name} · the last copy failed", { name: from }) : tr("Kept in sync with {name}", { name: from })) : "";
        const level = [`${tr(ACCESS[v.level].sentence)} · ${tr(LEVEL[v.level].tip)}`, sync].filter(Boolean).join(" · ");
        const bad = !!v.from?.error;
        return <VaultNavRow key={v.slug} icon={LEVEL_ICON[v.level]()} tone={bad ? "bad" : "muted"} label={v.name} sub={v.from?.error ?? tr(ACCESS[v.level].sentence)} bad={bad} count={totalOf(v)} tip={level} onOpen={() => onOpen(v.slug)} />;
      })}
    </SetGroup>
  );
}

type Platform = "mac" | "windows" | "linux";
const PLATFORM_ICON: Record<Platform, () => ReactNode> = { mac: () => <I.apple />, windows: () => <I.windows />, linux: () => <I.monitor /> };
const kindOf = (tr: Tr, platform: Platform) => (platform === "windows" ? tr("Windows PC") : platform === "linux" ? tr("Linux computer") : tr("Mac"));
/** Where a computer keeps its key and how it asks, as an icon and its words: a Mac (Secure Enclave, Touch ID), Windows
 *  (Windows' data protection, Windows Hello or the app's dialog) or Linux (the keyring or a file only that user reads,
 *  the app's dialog: Linux has no Touch ID equivalent). electron/devicekey.cjs, docs/passwords.md "Devices". */
function keyCell(tr: Tr, c: PwComputer): { icon: ReactNode; tip: string; tone?: "warn" } {
  const platform = c.platform ?? "mac";
  if (platform === "windows" || platform === "linux") {
    const store = c.store === "dpapi" ? tr("Key kept by Windows' data protection") : c.store === "keyring" ? tr("Key kept in your keyring") : tr("Key in a file only you can read (no keyring found)");
    const how = c.presence === "hello" ? tr("approves with Windows Hello") : platform === "windows" ? tr("approves with a confirmation (Windows Hello is not set up)") : tr("approves with a confirmation (Linux has no Touch ID)");
    return { icon: c.store === "dpapi" || c.store === "keyring" ? <I.shield /> : <I.file />, tip: `${store}; ${how}` };
  }
  if (c.bound) return { icon: <I.fingerprint />, tip: tr("Key bound to Dreamshift's signed helper: its Touch ID approvals count on their own") };
  if (c.canBind) return { icon: <I.fingerprint />, tip: c.onlyHere ? tr("Give your phone the vaults only this computer holds first, then bind the key") : tr("Bind the key to Dreamshift's signed helper, so its Touch ID approvals count on their own") };
  return { icon: <I.fingerprint />, tip: tr("Its Touch ID approvals count only with the Computer guard on (update Dreamshift there for the signed helper)"), tone: "warn" };
}
const setUpSub = (tr: Tr, platform: Platform) =>
  platform === "windows"
    ? tr("Keeps the key with Windows' data protection; approves with Windows Hello, or a confirmation where Hello is not set up")
    : platform === "linux"
      ? tr("Keeps the key in your keyring (or a file only you can read); approves with a confirmation, as Linux has no Touch ID")
      : tr("Keeps the key in its Secure Enclave; approves with Touch ID");
const setUpTip = (tr: Tr, platform: Platform) =>
  platform === "windows" ? tr("Make this computer's key for your vaults (kept by Windows) · C") : platform === "linux" ? tr("Make this computer's key for your vaults (kept in your keyring) · C") : tr("Make this computer's key for your vaults (Secure Enclave) · C");

/** A device's row: its platform icon and name on the left, its buttons, then the icon columns linked · online · key
 *  (the words in their tooltips). Text under the name only when something is missing. */
function DeviceRow({ icon, kind, name, sub, actions, link, online, store, end }: { icon: ReactNode; kind: string; name: string; sub?: ReactNode; actions?: ReactNode; link?: ReactNode; online?: ReactNode; store?: ReactNode; /** last, after the columns: Remove */ end?: ReactNode }) {
  return (
    <div className="mrow set-row pwl-row">
      <span className="pwl-lead" data-tip={kind} aria-label={kind} role="img">
        {icon}
      </span>
      <span className={`pwl-who ${sub ? "two" : ""}`}>
        <span className="set-label-text pwl-name" title={name}>{name}</span>
        {sub && <span className="pwl-desc">{sub}</span>}
      </span>
      {actions && <span className="pwl-acts">{actions}</span>}
      <span className="pwl-cells">
        {link ?? <PwCell />}
        {online ?? <PwCell />}
        {store ?? <PwCell />}
        <span className="pwl-end">{end}</span>
      </span>
    </div>
  );
}

/** Your devices: the phone and each of the person's computers (any number: Mac, Windows, Linux) hold their own keys of
 *  the vaults that ask you, and each works alone. Linked (the pairing, Settings › Your computer on the phone), they
 *  show the same vaults; a request goes to every device and any one decides. Each computer is removed on its own. */
export function Devices({ page, flash, reload }: { page: Extract<PwPage, { available: true }>; flash: (t: string) => void; reload: () => void }) {
  const tr = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmUi, ask] = useConfirm();
  const computers = page.computers ?? [];
  const toSetUp = page.toSetUp ?? [];
  const run = (p: Promise<unknown>, done: string) => {
    setBusy(true);
    setError("");
    p.then(() => (flash(done), reload()))
      .catch((e) => setError((e as Error).message))
      .finally(() => setBusy(false));
  };
  const setUp = (t: PwToSetUp) => run(api.computerSetUp(false, t.mac), tr("{host} is set up for your vaults.", { host: t.name }));
  const share = (c: PwComputer) => run(api.computerShare(c.mac), tr("Your phone has the vaults of {host} now.", { host: computerLabel(c) }));
  // A key of before (in the key file) swapped for one bound to the signed helper: only when no vault lives only there
  // (the new key cannot open the old key's copies; the phone gives its own again after a new pairing).
  const canBind = (c: PwComputer) => needsSwitch(c);
  // Bind key opens the one guided switch (BindSwitch.tsx): the vaults only there go to the phone first, then the new
  // key, then the phone pairs again. So it shows for a key with vaults only there too.
  const bind = (c: PwComputer) => openBindSwitch(c);
  useEffect(() => {
    window.addEventListener(BIND_SWITCH_CLOSED, reload);
    return () => window.removeEventListener(BIND_SWITCH_CLOSED, reload);
  }, [reload]);
  // Removing asks first: its copies go, the other devices keep theirs.
  const remove = async (c: PwComputer) => {
    if (!(await ask({ title: tr("Remove {host}?", { host: computerLabel(c) }), body: tr("Its copies of your vaults are deleted. Your other devices keep theirs."), action: tr("Remove") }))) return;
    run(api.siteLoginsRemoveMac(c.publicKey), tr("{host} removed: its copies are gone, your other devices keep approving.", { host: computerLabel(c) }));
  };
  // C: set up a computer, give the linked phone a computer's vaults, or bind a key (also ⌘K "Set up this computer for passwords").
  const act = useRef<() => void>(() => {});
  act.current = () => {
    if (busy) return;
    if (toSetUp[0]) return setUp(toSetUp[0]);
    const giving = computers.find((c) => c.linked && c.toShare > 0 && c.online);
    if (giving) return share(giving);
    const binding = computers.find((c) => canBind(c) && c.online);
    if (binding) return bind(binding);
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (keyAway() || typing(e) || e.metaKey || e.ctrlKey || e.altKey || document.querySelector(".bind-switch")) return;
      if (e.key === "c" || e.key === "C") (e.preventDefault(), act.current());
    };
    const take = () => {
      if (pendingAction !== "computer") return;
      pendingAction = null;
      act.current();
    };
    take();
    window.addEventListener("keydown", k);
    window.addEventListener(VAULT_ACTION, take);
    return () => (window.removeEventListener("keydown", k), window.removeEventListener(VAULT_ACTION, take));
  }, []);
  return (
    <SetGroup title={tr("Your devices")} note={<>{tr("Each device keeps its own key for the vaults that ask you, and works on its own. Set up as many computers as you like; link your phone with each and they show the same vaults. A request goes to all of them, and any one decides.")}{computers.some((c) => c.platform === "windows" || c.platform === "linux") && <> {tr("Commands on a Windows or Linux computer ask you there once per chat, also with “Run on my computer without asking” on.")}</>}</>}>
      <DeviceRow
        icon={<I.phone />}
        kind={tr("Phone")}
        name={tr("Phone")}
        sub={page.phone ? undefined : tr("Not set up yet: in the phone app, Settings › Passwords and keys › Phone › Set up")}
        store={page.phone ? <PwCell tip={tr("Set up: opens your vaults with Face ID and approves")}><I.fingerprint /></PwCell> : undefined}
      />
      {confirmUi}
      {computers.map((c) => {
        const platform = c.platform ?? "mac";
        const store = keyCell(tr, c);
        return (
          <DeviceRow
            key={c.publicKey}
            icon={PLATFORM_ICON[platform]()}
            kind={kindOf(tr, platform)}
            name={computerLabel(c)}
            actions={
              (c.linked && c.toShare > 0) || canBind(c) ? (
                <>
                  {c.linked && c.toShare > 0 && (
                    <Button size="sm" disabled={busy || !c.online} onClick={() => share(c)} tip={tr("Give your phone the vaults only this computer holds (you approve there) · C")}>
                      {c.toShare === 1 ? tr("Give phone 1 vault") : tr("Give phone {n} vaults", { n: c.toShare })}
                    </Button>
                  )}
                  {canBind(c) && (
                    <Button size="sm" variant={c.linked && c.toShare > 0 ? "outline" : "primary"} disabled={busy || !c.online} onClick={() => bind(c)} tip={tr("The one-time switch to a key bound to Dreamshift's signed helper: your phone gets the vaults only there first, then Touch ID, then pair the phone again · C")}>
                      {tr("Bind key")}
                    </Button>
                  )}
                </>
              ) : undefined
            }
            link={
              c.linked ? (
                <PwCell tip={tr("Linked with your phone")}><I.link /></PwCell>
              ) : (
                <PwCell tone="warn" tip={tr("On its own: link it on the phone (Settings › Your computer)")}><I.unlink /></PwCell>
              )
            }
            online={<PwCell tip={c.online ? tr("Online") : tr("Offline now")}><Dot tone={c.online ? "ok" : "muted"} /></PwCell>}
            store={<PwCell tip={store.tip} tone={store.tone}>{store.icon}</PwCell>}
            end={
              <IconButton size="sm" disabled={busy} onClick={() => void remove(c)} label={tr("Remove {host}", { host: computerLabel(c) })} tip={tr("Remove this computer: its copies of your vaults go, your other devices keep theirs")}>
                <I.trash />
              </IconButton>
            }
          />
        );
      })}
      {toSetUp.map((t, i) => (
        <DeviceRow
          key={t.mac}
          icon={PLATFORM_ICON[t.platform]()}
          kind={kindOf(tr, t.platform)}
          name={t.name}
          actions={
            <Button variant="primary" size="sm" kbd={i === 0 ? "C" : undefined} disabled={busy} onClick={() => setUp(t)} tip={setUpTip(tr, t.platform)}>
              {tr("Set up")}
            </Button>
          }
          store={<PwCell tip={setUpSub(tr, t.platform)}>{t.platform === "mac" ? <I.fingerprint /> : <I.shield />}</PwCell>}
        />
      ))}
      {!computers.length && !toSetUp.length && (
        <SetRow label={tr("Computers")} sub={page.anyComputer ? tr("Open Dreamshift on your computer, with Dreamshift up to date there, to set it up here") : tr("Connect a computer to Dreamshift first (⇧D), with Dreamshift up to date there")} />
      )}
      {/* The paired computer as an approver of website logins from a connected password manager (Mac.tsx). */}
      <MacLogins />
      {error && <Notice tone="danger" inline>{error}</Notice>}
    </SetGroup>
  );
}


export function NewVault({ phone, onDone, flash }: { phone: boolean; onDone: (slug?: string) => void; flash: (t: string) => void }) {
  const tr = useT();
  const [name, setName] = useState("");
  const [level, setLevel] = useState<PwLevel>(phone ? "approval" : "free");
  const [error, setError] = useState("");
  const make = () =>
    api
      .passwordVault(name.trim(), level)
      .then((r) => (flash(tr("{name} made.", { name: r.vault.name })), onDone(r.vault.slug)))
      .catch((e) => setError((e as Error).message));
  return (
    <div className="pw-form">
      <Input autoFocus className="plain" placeholder={tr("Vault name, e.g. Work")} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => (e.key === "Enter" ? make() : e.key === "Escape" ? onDone() : undefined)} aria-label={tr("Vault name")} />
      <LevelPick value={level} onChange={setLevel} phone={phone} />
      {!phone && <div className="muted small">{tr("“Asks you” and “Never for agents” need a device that holds their key: set up a computer on the Devices tab, or the phone app.")}</div>}
      <div className="pw-actions">
        <Button variant="ghost" size="sm" onClick={() => onDone()} kbd="Esc">
          {tr("Cancel")}
        </Button>
        <Button variant="primary" size="sm" disabled={!name.trim()} onClick={make} kbd="↵">
          {tr("Make vault")}
        </Button>
      </div>
      {error && <Notice tone="danger" inline>{error}</Notice>}
    </div>
  );
}

/** A new name for a vault. Its slug stays (server/pwstore.ts renameVault), so nothing else changes. */
function RenameVault({ vault, onDone }: { vault: { slug: string; name: string }; onDone: (flash?: string) => void }) {
  const tr = useT();
  const [name, setName] = useState(vault.name);
  const [error, setError] = useState("");
  const save = () => {
    const n = name.trim();
    if (!n || n === vault.name) return onDone();
    api
      .passwordRename(vault.slug, n)
      .then((r) => onDone(tr("{old} is now {name}.", { old: vault.name, name: r.vault.name })))
      .catch((e) => setError((e as Error).message));
  };
  return (
    <div className="pw-form">
      <Input autoFocus className="plain" value={name} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.currentTarget.select()} onKeyDown={(e) => (e.key === "Enter" ? save() : e.key === "Escape" ? (e.stopPropagation(), onDone()) : undefined)} aria-label={tr("New vault name")} />
      <div className="pw-actions">
        <span className="muted small">{tr("Agents and your phone keep using it under its id {id}.", { id: vault.slug })}</span>
        <span className="mrow-fill" />
        <Button variant="ghost" size="sm" onClick={() => onDone()} kbd="Esc">
          {tr("Cancel")}
        </Button>
        <Button variant="primary" size="sm" disabled={!name.trim() || name.trim() === vault.name} onClick={save} kbd="↵">
          {tr("Rename")}
        </Button>
      </div>
      {error && <Notice tone="danger" inline>{error}</Notice>}
    </div>
  );
}

function LevelPick({ value, onChange, phone, min }: { value: PwLevel; onChange: (l: PwLevel) => void; phone: boolean; min?: PwLevel }) {
  const tr = useT();
  return (
    <Segmented
      label={tr("Level")}
      value={value}
      onChange={onChange}
      options={(Object.keys(LEVEL) as PwLevel[]).map((l) => ({
        value: l,
        label: <span className="seg-ico">{LEVEL_ICON[l]()}<span className="min-w-0 truncate">{tr(LEVEL[l].label)}</span></span>,
        disabled: (l !== "free" && !phone) || (min !== undefined && RANK[l] < RANK[min]),
        tip: tr(min !== undefined && RANK[l] < RANK[min] ? "Less protection: only in the phone app, which holds the key" : LEVEL[l].tip),
      }))}
    />
  );
}


/** A vault's own page: its access, rename and delete on top; below, the items as a list with the open one beside it. */
export function VaultPage({ vault, all, flash, reload, onBack, phone }: { vault: Vault; all: Vault[]; flash: (t: string) => void; reload: () => void; onBack: () => void; phone: boolean }) {
  const tr = useT();
  const [items, setItems] = useState<PwItem[] | null>(null);
  const [suggestions, setSuggestions] = useState<PwSplitSuggestion[]>([]);
  const [splitting, setSplitting] = useState(false);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [edit, setEdit] = useState<PwItem | "new" | null>(null);
  const [archive, setArchive] = useState(false);
  const [confirmUi, ask] = useConfirm();
  const [renaming, setRenaming] = useState(false);
  const search = useRef<HTMLInputElement | null>(null);
  const load = useCallback(
    () =>
      void api
        .passwordItems(vault.slug)
        .then((r) => {
          setItems(r.items);
          setSuggestions(r.suggestions ?? []);
        })
        .catch((e) => flash((e as Error).message)),
    [vault.slug, flash],
  );
  useEffect(load, [load]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (keyAway()) return;
      if (e.key === "/" && !typing(e)) (e.preventDefault(), search.current?.focus());
      else if ((e.key === "r" || e.key === "R") && !typing(e) && !e.metaKey && !e.ctrlKey && !e.altKey) (e.preventDefault(), setRenaming(true));
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  const after = () => (load(), reload());
  const level = (l: PwLevel) =>
    api
      .passwordLevel(vault.slug, l)
      .then(() => (flash(`${vault.name}: ${tr(ACCESS[l].sentence)}.`), reload()))
      .catch((e) => flash((e as Error).message));
  const del = async () => {
    if (!(await ask({ title: tr("Delete the vault {name}?", { name: vault.name }), body: tr("Every item in it is deleted for good."), action: tr("Delete vault") }))) return;
    api
      .passwordDeleteVault(vault.slug)
      .then(() => (flash(tr("{name} deleted.", { name: vault.name })), onBack(), reload()))
      .catch((e) => flash((e as Error).message));
  };
  const searching = terms(q).length > 0;
  const shown = filterBy((items ?? []).filter((i) => i.archived === archive), q, (i) => [i.title, ...i.hosts, i.user, i.folder]).sort(byFavorite);
  const archived = (items ?? []).filter((i) => i.archived).length;
  const open = items?.find((i) => i.id === sel) ?? null;
  return (
    <>
      <BackTo label={tr("Passwords")} onBack={onBack} />
      <SetTitle title={vault.name}>
        <Button variant="ghost" size="sm" onClick={() => setRenaming(true)} tip={tr("A new name; agents, login_fill and your phone keep using the vault · R")} kbd="R">
          {tr("Rename")}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => void del()}>
          {tr("Delete vault")}
        </Button>
        {confirmUi}
      </SetTitle>
      {renaming && (
        <SetGroup>
          <RenameVault vault={vault} onDone={(done) => (setRenaming(false), done && (flash(done), reload()))} />
        </SetGroup>
      )}
      <SetGroup>
        <SetRow
          label={tr("Who can use it")}
          status={
            <>
              <Access level={vault.level} />
            </>
          }
        >
          <LevelPick value={vault.level} onChange={level} phone={phone} min={vault.level} />
        </SetRow>
        {vault.level === "free" && suggestions.length > 0 && !splitting && (
          <div className="pw-actions">
            <span className="small muted">{suggestions.length === 1 ? tr("1 item looks like banking, shopping or cards.") : tr("{n} items look like banking, shopping or cards.", { n: suggestions.length })}</span>
            <span className="mrow-fill" />
            <Button size="sm" onClick={() => setSplitting(true)}>
              {tr("Move to a protected vault…")}
            </Button>
          </div>
        )}
        {splitting && suggestions.length > 0 && (
          <GuidedSplit
            fromSlug={vault.slug}
            fromName={vault.name}
            suggestions={suggestions}
            vaults={all}
            phone={phone}
            flash={flash}
            onDone={(moved) => {
              setSplitting(false);
              if (moved) after();
            }}
          />
        )}
      </SetGroup>
      <div className={`pw-browse${open || edit ? " has-open" : ""}`}>
        <div className="pw-list">
          <div className="pw-list-head">
            <SearchField ref={search} size="sm" placeholder={tr("Search passwords")} value={q} onChange={setQ} shortcut="/" />
            <Button variant="primary" size="sm" onClick={() => (setEdit("new"), setSel(null))} tip={tr("Add a login, card or note")} aria-label={tr("Add item")}>
              +
            </Button>
          </div>
          <div className="pw-list-body">
            {items === null ? (
              <SkeletonRows variant="settings" rows={3} label={tr("Loading…")} leading="icon" trailing="chevron" />
            ) : shown.length === 0 ? (
              searching ? <SearchEmpty query={q} things={tr("passwords")} onClear={() => setQ("")} /> :
                <div className="muted small pw-pad">{tr(archive ? "The archive is empty." : "No items yet. Add one, or import an export file (I).")}</div>
            ) : (
              shown.slice(0, 500).map((i) => <PwItemRow key={i.id} vault={vault} item={i} q={q} on={sel === i.id && !edit} onOpen={() => (setSel(i.id), setEdit(null))} flash={flash} />)
            )}
            {shown.length > 500 && <div className="muted small pw-pad">{tr("Showing 500 of {n}: search to find the rest.", { n: shown.length })}</div>}
          </div>
          {archived > 0 && (
            <Button variant="ghost" size="sm" className="pw-list-foot" onClick={() => setArchive(!archive)}>
              {archive ? `‹ ${tr("Back to the items")}` : tr("Archive ({n})", { n: archived })}
            </Button>
          )}
        </div>
        <div className="pw-detail">
          {edit ? (
            <ItemEditor key={edit === "new" ? "new" : edit.id} vault={vault} item={edit === "new" ? null : edit} all={all} onClose={(changed) => (setEdit(null), changed && after())} flash={flash} />
          ) : open ? (
            <ItemDetail key={open.id} vault={vault} item={open} onEdit={() => setEdit(open)} onRestore={() => void api.passwordRestoreItem(vault.slug, open.id).then(after)} onChanged={after} flash={flash} />
          ) : (
            <div className="muted small pw-pad pw-empty">{tr("Pick an item to see it, or add one with +.")}</div>
          )}
        </div>
      </div>
    </>
  );
}

type Category = "all" | PwItem["kind"];
// English here; translated where it shows.
const CATEGORIES: { value: Category; label: string }[] = [
  // i18n-ignore: translated at render
  { value: "all", label: "All" },
  // i18n-ignore: translated at render
  { value: "login", label: "Logins" },
  // i18n-ignore: translated at render
  { value: "card", label: "Cards" },
  // i18n-ignore: translated at render
  { value: "passkey", label: "Passkeys" },
  // i18n-ignore: translated at render
  { value: "note", label: "Notes" },
];

/** All Items (or only the Favorites) across every vault (the phones' PwAllItemsView): one search over all of them, a
 *  category filter, favorites first; an item opens beside the list like in a vault. */
export function AllItemsPage({ vaults, favoritesOnly, flash, reload, onBack }: { vaults: Vault[]; favoritesOnly: boolean; flash: (t: string) => void; reload: () => void; onBack: () => void }) {
  const tr = useT();
  const [entries, setEntries] = useState<{ vault: Vault; item: PwItem }[] | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [category, setCategory] = useState<Category>("all");
  const [sel, setSel] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ vault: Vault; item: PwItem } | null>(null);
  const search = useRef<HTMLInputElement | null>(null);
  const slugs = vaults.map((v) => v.slug).join("\n");
  const byVault = useRef(vaults);
  byVault.current = vaults;
  const load = useCallback(() => {
    setError("");
    void Promise.all(byVault.current.map((v) => api.passwordItems(v.slug).then((r) => r.items.map((item) => ({ vault: v, item })))))
      .then((all) => setEntries(all.flat()))
      .catch((e) => setError((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slugs]);
  useEffect(load, [load]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (keyAway()) return;
      if (e.key === "/" && !typing(e)) (e.preventDefault(), search.current?.focus());
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  const after = () => (load(), reload());
  const keyOf = (e: { vault: Vault; item: PwItem }) => `${e.vault.slug}/${e.item.id}`;
  const live = (entries ?? []).filter((e) => !e.item.archived && (!favoritesOnly || e.item.favorite));
  const inCategory = favoritesOnly || category === "all" ? live : live.filter((e) => e.item.kind === category);
  const shown = filterBy(inCategory, q, (e) => [e.item.title, e.item.user, e.vault.name, e.item.folder, ...e.item.hosts]).sort((a, b) => byFavorite(a.item, b.item));
  const open = (entries ?? []).find((e) => keyOf(e) === sel) ?? null;
  const searching = terms(q).length > 0;
  return (
    <>
      <BackTo label={tr("Passwords")} onBack={onBack} />
      <SetTitle title={favoritesOnly ? tr("Favorites") : tr("All Items")} />
      {!favoritesOnly && (
        <div className="pw-cats">
          <Segmented label={tr("Category")} value={category} onChange={setCategory} options={CATEGORIES.map((c) => ({ value: c.value, label: tr(c.label) }))} />
        </div>
      )}
      {error && <Notice tone="danger" inline>{error}</Notice>}
      <div className={`pw-browse${open || edit ? " has-open" : ""}`}>
        <div className="pw-list">
          <div className="pw-list-head">
            <SearchField ref={search} size="sm" placeholder={tr("Search all vaults")} value={q} onChange={setQ} shortcut="/" />
          </div>
          <div className="pw-list-body">
            {entries === null ? (
              error ? null : <SkeletonRows variant="settings" rows={4} label={tr("Loading…")} leading="icon" />
            ) : shown.length === 0 ? (
              searching ? (
                <SearchEmpty query={q} things={tr("items")} onClear={() => setQ("")} />
              ) : (
                <div className="muted small pw-pad">{favoritesOnly ? tr("No favorites yet. Click the star on any item to pin it here and at the top of AutoFill.") : tr("No items yet.")}</div>
              )
            ) : (
              shown.slice(0, 500).map((e) => <PwItemRow key={keyOf(e)} vault={e.vault} item={e.item} q={q} showVault on={sel === keyOf(e) && !edit} onOpen={() => (setSel(keyOf(e)), setEdit(null))} flash={flash} />)
            )}
            {shown.length > 500 && <div className="muted small pw-pad">{tr("Showing 500 of {n}: search to find the rest.", { n: shown.length })}</div>}
          </div>
        </div>
        <div className="pw-detail">
          {edit ? (
            <ItemEditor key={keyOf(edit)} vault={edit.vault} item={edit.item} all={vaults} onClose={(changed) => (setEdit(null), changed && after())} flash={flash} />
          ) : open ? (
            <ItemDetail key={keyOf(open)} vault={open.vault} item={open.item} onEdit={() => setEdit(open)} onRestore={() => void api.passwordRestoreItem(open.vault.slug, open.item.id).then(after)} onChanged={after} flash={flash} />
          ) : (
            <div className="muted small pw-pad pw-empty">{tr("Pick an item to see it.")}</div>
          )}
        </div>
      </div>
    </>
  );
}

/** An item's sign (the phones' PwItemAvatar): a tinted rounded square with the kind's icon, a login's first letter. */
export function PwItemAvatar({ item, big }: { item: Pick<PwItem, "kind" | "title">; big?: boolean }) {
  const icon = item.kind === "card" ? <I.card /> : item.kind === "passkey" ? <I.passkey /> : item.kind === "note" ? <I.note /> : null;
  return (
    <span className={`pw-av pw-av-${item.kind}${big ? " big" : ""}`} aria-hidden>
      {icon ?? (firstChar(item.title) || "?").toUpperCase()}
    </span>
  );
}

/** One line under a row's title: a card's last digits and expiry, a note, a passkey's site, a login's website; and its
 *  folder (the phones' PwVaultView.subtitle). */
const subtitleOf = (tr: Tr, i: PwItem) =>
  [
    ...(i.kind === "card" ? [`•••• ${i.last4 ?? ""}`, ...(i.exp ? [i.exp] : [])] : i.kind === "note" ? [tr("Note")] : i.kind === "passkey" ? ["Passkey", ...(i.hosts[0] ? [i.hosts[0]] : [])] : [i.hosts[0] ?? tr("Login")]), // i18n-ignore: the word passkeys use everywhere
    ...(i.folder ? [i.folder] : []),
  ].join(" · ");

/** Favorites first, then by title, then by username (All Items and a vault's list alike). */
const byFavorite = (a: PwItem, b: PwItem) => Number(!!b.favorite) - Number(!!a.favorite) || a.title.localeCompare(b.title, undefined, { sensitivity: "base" }) || (a.user ?? "").localeCompare(b.user ?? "", undefined, { sensitivity: "base" });

/** An item's row in a list: its sign, the title (a star when it is a favorite), the username, the line under it (with
 *  the vault in All Items) and the current one-time code on the right. */
function PwItemRow({ vault, item, q, on, showVault, onOpen, flash }: { vault: Vault; item: PwItem; q: string; on: boolean; showVault?: boolean; onOpen: () => void; flash: (t: string) => void }) {
  const tr = useT();
  const sub = showVault ? `${subtitleOf(tr, item)} · ${vault.name}` : subtitleOf(tr, item);
  return (
    <div
      role="button"
      tabIndex={0}
      className={`pw-item${on ? " on" : ""}`}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        onOpen();
      }}
    >
      <PwItemAvatar item={item} />
      <span className="pw-item-text">
        <span className="pw-item-title">
          <Highlight text={item.title} query={q} />
          {item.favorite && (
            <span className="pw-fav-mark" role="img" aria-label={tr("Favorite")}>
              <I.star />
            </span>
          )}
        </span>
        {item.user && <span className="pw-item-user"><Highlight text={item.user} query={q} /></span>}
        <span className="pw-item-sub"><Highlight text={sub} query={q} /></span>
      </span>
      {item.kind === "login" && item.has.includes("otp") && !item.archived && (vault.level === "free" ? <OtpCode vault={vault} item={item} flash={flash} /> : <span className="pw-code-shut">••• •••</span>)}
    </div>
  );
}

/** A password with its digits blue and its symbols red, so similar characters are told apart (the phones the same). */
function ColoredPassword({ text }: { text: string }) {
  return (
    <span className="pw-colored">
      {[...text].map((c, i) => (
        <span key={i} className={/\p{N}/u.test(c) ? "dig" : /[\p{L}\s]/u.test(c) ? undefined : "sym"}>
          {c}
        </span>
      ))}
    </span>
  );
}

/** The seconds a one-time code is still valid, as a ring that empties; red for the last 5 seconds. */
function OtpRing({ left, period }: { left: number; period: number }) {
  const r = 11;
  const c = 2 * Math.PI * r;
  const part = Math.max(0, Math.min(1, left / Math.max(1, period)));
  return (
    <span className={`pw-ring${left <= 5 ? " ending" : ""}`} aria-hidden>
      <svg /* design-lint: allow the countdown ring is drawn from the seconds left, not an icon */ viewBox="0 0 28 28" width="28" height="28">
        <circle className="track" cx="14" cy="14" r={r} />
        <circle className="part" cx="14" cy="14" r={r} strokeDasharray={c} strokeDashoffset={c * (1 - part)} />
      </svg>
      <span className="pw-ring-n">{left}</span>
    </span>
  );
}

/** The live one-time code of a login in the read view: the code (its secret never comes here: the server computes it),
 *  the ring with the seconds left; a click copies it. */
function OtpField({ vault, item, copy }: { vault: Vault; item: PwItem; copy: (text: string, done: string) => void }) {
  const tr = useT();
  const [c, setC] = useState<{ code: string; until: number; period: number } | null>(null);
  const [err, setErr] = useState("");
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    let stop = false;
    let timer = 0;
    const get = () =>
      api
        .passwordCode(vault.slug, item.id)
        .then((r) => {
          if (stop) return;
          setC({ code: r.code, until: Date.now() + r.left * 1000, period: r.period });
          timer = window.setTimeout(get, r.left * 1000 + 150);
        })
        .catch((e) => !stop && setErr((e as Error).message));
    get();
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => ((stop = true), clearTimeout(timer), clearInterval(tick));
  }, [vault.slug, item.id]);
  const left = c ? Math.max(0, Math.ceil((c.until - now) / 1000)) : 0;
  const grouped = c ? (c.code.length === 6 ? `${c.code.slice(0, 3)} ${c.code.slice(3)}` : c.code) : "";
  return (
    <ReadField label={tr("One-time password")} onCopy={c ? () => copy(c.code, tr("One-time code copied")) : undefined} tip={tr("The current one-time code · click to copy")}>
      {err ? <span className="muted small">{err}</span> : c ? (
        <span className="pw-otp">
          <span className={`pw-otp-code${left <= 5 ? " ending" : ""}`} aria-label={tr("One-time code {code}, {n} seconds left", { code: c.code, n: left })}>{grouped}</span>
          <OtpRing left={left} period={c.period} />
        </span>
      ) : (
        <Shimmer className="pw-otp-code">••• •••</Shimmer>
      )}
    </ReadField>
  );
}

/** A field of the read view: its label over its value. With `onCopy` the whole field is a button that copies it. */
function ReadField({ label, children, onCopy, tip, end }: { label: string; children: ReactNode; onCopy?: () => void; tip?: string; /** a button beside it (Reveal) */ end?: ReactNode }) {
  const tr = useT();
  const body = (
    <>
      <span className="pw-read-label">{label}</span>
      <span className="pw-read-value">{children}</span>
    </>
  );
  return (
    <div className="pw-read">
      {onCopy ? (
        <div
          role="button"
          tabIndex={0}
          className="pw-read-main copy"
          data-tip={tip ?? tr("Click to copy")}
          onClick={onCopy}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
            e.preventDefault();
            onCopy();
          }}
        >
          {body}
        </div>
      ) : (
        <div className="pw-read-main">{body}</div>
      )}
      {end}
    </div>
  );
}

/** AutoFill in Chrome (docs/passwords.md): the person's switch and the logins that only fill, read once and shared by
 *  the page's block and every item view (GET/POST /api/settings/personal, the phones the same). */
type AutoSignIn = { autoSignIn: boolean; noAutoSignIn: string[] };
let autoSignInNow: AutoSignIn | null = null;
const autoSignInSubs = new Set<(v: AutoSignIn) => void>();
let autoSignInLoad: Promise<void> | null = null;
function setAutoSignInNow(v: AutoSignIn) {
  autoSignInNow = v;
  for (const f of autoSignInSubs) f(v);
}
function useAutoSignIn(flash: (t: string) => void): AutoSignIn | null {
  const [v, setV] = useState(autoSignInNow);
  useEffect(() => {
    autoSignInSubs.add(setV);
    autoSignInLoad ??= api
      .autoSignIn()
      .then((r) => setAutoSignInNow({ autoSignIn: r.autoSignIn !== false, noAutoSignIn: r.noAutoSignIn ?? [] }))
      .catch((e) => {
        autoSignInLoad = null;
        flash((e as Error).message);
      });
    return () => void autoSignInSubs.delete(setV);
  }, [flash]);
  return v;
}

/** Settings › Passwords and keys › AutoFill: the one switch of AutoFill in Chrome. */
export function ChromeAutofill({ page, flash }: { page: PwOpenPage; flash: (t: string) => void }) {
  const tr = useT();
  const v = useAutoSignIn(flash);
  const off = page.chromeAutofill && !page.chromeAutofill.on ? page.chromeAutofill.text : null;
  const set = (on: boolean) => {
    if (v) setAutoSignInNow({ ...v, autoSignIn: on });
    api.setAutoSignIn(on).then(
      (r) => setAutoSignInNow({ autoSignIn: r.autoSignIn !== false, noAutoSignIn: r.noAutoSignIn ?? [] }),
      (e) => (v && setAutoSignInNow(v), flash((e as Error).message)),
    );
  };
  return (
    <SetGroup
      title={tr("AutoFill")}
      foot={
        <>
          {tr("Dreamshift in Chrome on your computer offers your logins on sign-in pages, and the desktop app opens one after your yes there. On: a pick also signs you in, step by step (email, password, code) for 2 minutes on that site. Off: it only fills. One unlock covers one sign-in: the same login on the same site fills again without asking for 90 seconds.")}
          {off && <> {off}</>}
        </>
      }
    >
      {v ? <SetSwitch label={tr("Sign in automatically after filling")} on={v.autoSignIn} onChange={set} /> : <SkeletonRows variant="settings" rows={1} label={tr("Loading…")} trailing="badge" />}
    </SetGroup>
  );
}

/** A login's own "Don't sign in automatically" (the item view; the phones the same): AutoFill in Chrome only fills it. */
function NoAutoSignIn({ item, flash }: { item: PwItem; flash: (t: string) => void }) {
  const tr = useT();
  const v = useAutoSignIn(flash);
  const id = useId();
  if (!v)
    return (
      <div className="pw-read">
        <div className="pw-read-main">
          <Shimmer>{tr("Don't sign in automatically")}</Shimmer>
        </div>
      </div>
    );
  const off = v.noAutoSignIn.includes(item.id);
  const set = (on: boolean) => {
    setAutoSignInNow({ ...v, noAutoSignIn: on ? [...v.noAutoSignIn, item.id] : v.noAutoSignIn.filter((x) => x !== item.id) });
    api.setNoAutoSignIn(item.id, on).then(
      (r) => setAutoSignInNow({ autoSignIn: r.autoSignIn !== false, noAutoSignIn: r.noAutoSignIn ?? [] }),
      (e) => (setAutoSignInNow(v), flash((e as Error).message)),
    );
  };
  return (
    <div className="pw-read">
      <Label htmlFor={id} className="pw-read-main" data-tip={tr("AutoFill in Chrome fills this login and leaves the sign-in click to you")}>
        <span className="pw-read-value">{tr("Don't sign in automatically")}</span>
        {!v.autoSignIn && <span className="pw-read-label">{tr("Off for every login in Settings › Passwords and keys › AutoFill")}</span>}
      </Label>
      <Switch id={id} checked={off} onCheckedChange={set} aria-label={tr("Don't sign in automatically")} />
    </div>
  );
}

/** A website's fill rule in words (the phones the same). */
const ruleText = (tr: Tr, rule: "exact" | "never" | undefined) => (rule === "exact" ? tr("Only exact host") : rule === "never" ? tr("Never fill") : tr("Anywhere on this site"));

/** One item, read only (the phones' PwItemDetailView): a click on a field copies it (and says so), Reveal shows the
 *  password with its digits and symbols coloured, the one-time code counts down live (its secret stays on the server),
 *  every website with its fill rule, the star pins it to Favorites, Edit opens the form. Secrets come only from a vault
 *  that fills at once; the others open only in the phone app. Keys: S star, V reveal, E edit. */
function ItemDetail({ vault, item, onEdit, onRestore, onChanged, flash }: { vault: Vault; item: PwItem; onEdit: () => void; onRestore: () => void; onChanged: () => void; flash: (t: string) => void }) {
  const tr = useT();
  const [secrets, setSecrets] = useState<PwSecrets | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [fav, setFav] = useState(!!item.favorite);
  const free = vault.level === "free";
  // On a narrow screen the item opens under the list: bring it into view.
  const root = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (window.matchMedia?.("(max-width: 640px)").matches) root.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [item.id]);
  // A vault that fills at once opens here (the person's own click on the item): its fields show at once, the password,
  // the card's number and security code stay as dots until Reveal.
  useEffect(() => {
    if (!free) return;
    let stop = false;
    api
      .passwordReveal(vault.slug, item.id)
      .then((r) => !stop && setSecrets(r.secrets))
      .catch((e) => !stop && flash((e as Error).message));
    return () => {
      stop = true;
    };
  }, [free, vault.slug, item.id, flash]);
  useEffect(() => setFav(!!item.favorite), [item.favorite]);
  const copy = (text: string | undefined, done: string) => {
    if (!text) return flash(tr("Nothing to copy."));
    void navigator.clipboard.writeText(text).then(
      () => flash(done),
      (e) => flash((e as Error).message),
    );
  };
  const star = () => {
    const next = !fav;
    setFav(next);
    api
      .passwordFavorite(vault.slug, item.id, next)
      .then(() => (flash(next ? tr("{name} is a favorite now.", { name: item.title }) : tr("{name} is no favorite any more.", { name: item.title })), onChanged()))
      .catch((e) => (setFav(!next), flash((e as Error).message)));
  };
  const canReveal = free && !!secrets && (!!secrets.password || !!secrets.card);
  const keys = useRef({ star, reveal: () => canReveal && setRevealed((x) => !x), edit: () => (item.archived ? onRestore() : onEdit()) });
  keys.current = { star, reveal: () => canReveal && setRevealed((x) => !x), edit: () => (item.archived ? onRestore() : onEdit()) };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (keyAway() || typing(e) || inOverlay(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "s" && !item.archived) (e.preventDefault(), keys.current.star());
      else if (key === "v") (e.preventDefault(), keys.current.reveal());
      else if (key === "e") (e.preventDefault(), keys.current.edit());
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [item.archived]);
  const dots = "••••••••••••";
  const user = secrets?.username ?? item.user;
  const card = secrets?.card;
  const revealBtn = canReveal && (
    <Button variant="ghost" size="sm" onClick={() => setRevealed(!revealed)} kbd="V" tip={tr(revealed ? "Hide the password" : "Show the password")}>
      {tr(revealed ? "Hide" : "Reveal")}
    </Button>
  );
  return (
    <div className="pw-card" ref={root}>
      <div className="pw-card-head">
        <PwItemAvatar item={item} big />
        <div className="pw-card-title">
          <b>{item.title}</b>
          <span className="muted small">{vault.name}</span>
        </div>
        {!item.archived && (
          <IconButton className={`pw-star${fav ? " on" : ""}`} label={fav ? tr("Remove from favorites") : tr("Add to favorites")} tip={`${fav ? tr("Remove from favorites") : tr("Add to favorites")} · S`} aria-keyshortcuts={ariaKeys("S")} onClick={star}>
            <I.star />
          </IconButton>
        )}
        {item.archived ? (
          <Button size="sm" onClick={onRestore} kbd="E">
            {tr("Restore")}
          </Button>
        ) : (
          <Button size="sm" onClick={onEdit} kbd="E">
            {tr("Edit")}
          </Button>
        )}
      </div>
      {item.kind === "login" && (
        <>
          {user && <ReadField label={tr("Username")} onCopy={() => copy(user, tr("Username copied"))}>{user}</ReadField>}
          {item.has.includes("password") && (
            <ReadField label={tr("Password")} onCopy={free && secrets?.password ? () => copy(secrets.password, tr("Password copied")) : undefined} end={revealBtn}>
              {revealed && secrets?.password ? <ColoredPassword text={secrets.password} /> : <span className="k">{dots}</span>}
            </ReadField>
          )}
          {item.has.includes("otp") &&
            (free && !item.archived ? (
              <OtpField vault={vault} item={item} copy={copy} />
            ) : (
              <ReadField label={tr("One-time password")}>
                <span className="pw-otp-code shut">••• •••</span>
              </ReadField>
            ))}
        </>
      )}
      {item.kind === "card" &&
        (card ? (
          <>
            {card.number && (
              <ReadField label={tr("Card number")} onCopy={() => copy(card.number, tr("Card number copied"))} end={revealBtn}>
                <span className="k">{revealed ? card.number : `•••• •••• •••• ${card.number.slice(-4)}`}</span>
              </ReadField>
            )}
            {card.name && <ReadField label={tr("Cardholder")} onCopy={() => copy(card.name, tr("Name copied"))}>{card.name}</ReadField>}
            {item.exp && <ReadField label={tr("Expiry")}>{item.exp}</ReadField>}
            {card.cvc && (
              <ReadField label={tr("Security code")} onCopy={() => copy(card.cvc, tr("Security code copied"))}>
                <span className="k">{revealed ? card.cvc : "•••"}</span>
              </ReadField>
            )}
          </>
        ) : (
          <>
            <ReadField label={tr("Card")}>
              <span className="k">•••• {item.last4 ?? ""}</span>
            </ReadField>
            {item.exp && <ReadField label={tr("Expiry")}>{item.exp}</ReadField>}
          </>
        ))}
      {item.kind === "passkey" && (
        <>
          {item.hosts[0] && <ReadField label={tr("Website")}>{item.hosts[0]}</ReadField>}
          {user && <ReadField label={tr("Account")}>{user}</ReadField>}
        </>
      )}
      {secrets?.notes && (
        <ReadField label={tr("Notes")} onCopy={() => copy(secrets.notes, tr("Notes copied"))}>
          <span className="pw-notes">{secrets.notes}</span>
        </ReadField>
      )}
      {item.urls.length > 0 && item.kind !== "passkey" && (
        <div className="pw-read pw-sites">
          <span className="pw-read-label">{tr("Websites")}</span>
          {item.urls.map((u) => (
            <div key={u} className="pw-site">
              <span className="pw-site-text">
                <span className="pw-site-url" title={u}>{u.replace(/^https?:\/\//, "")}</span>
                <span className="pw-read-label">{ruleText(tr, item.urlRules?.[u])}</span>
              </span>
              {!/^androidapp:\/\//i.test(u) && (
                <a className="pw-site-open" href={/^[a-z][a-z0-9+.-]*:\/\//i.test(u) ? u : `https://${u}`} target="_blank" rel="noreferrer">
                  {tr("Open")}
                </a>
              )}
            </div>
          ))}
        </div>
      )}
      {item.folder && <ReadField label={tr("Folder")}>{item.folder}</ReadField>}
      {item.kind === "login" && !item.archived && <NoAutoSignIn item={item} flash={flash} />}
      <ReadField label={tr("Who can use it")}>
        <Access level={vault.level} />
      </ReadField>
      {!free && <div className="muted small pw-pad">{tr("Shown only in the phone app ({level})", { level: tr(LEVEL[vault.level].label).toLowerCase() })}</div>}
      {item.versions > 0 && <div className="muted small pw-pad">{olderVersions(tr, item.versions)}</div>}
    </div>
  );
}

/** The current one-time code of a login (free vaults: the server computes it, the secret never comes here). It asks
 *  again when the code runs out; a click copies it. `big` in the editor, the small chip in the list. */
function OtpCode({ vault, item, big, flash }: { vault: Vault; item: PwItem; big?: boolean; flash: (t: string) => void }) {
  const tr = useT();
  const [c, setC] = useState<{ code: string; until: number; period: number } | null>(null);
  const [err, setErr] = useState("");
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    let stop = false;
    let timer = 0;
    const get = () =>
      api
        .passwordCode(vault.slug, item.id)
        .then((r) => {
          if (stop) return;
          setC({ code: r.code, until: Date.now() + r.left * 1000, period: r.period });
          timer = window.setTimeout(get, r.left * 1000 + 150);
        })
        .catch((e) => !stop && setErr((e as Error).message));
    get();
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => ((stop = true), clearTimeout(timer), clearInterval(tick));
  }, [vault.slug, item.id]);
  if (err) return <span className="muted small">{err}</span>;
  const left = c ? Math.max(0, Math.ceil((c.until - now) / 1000)) : 0;
  const shown = c ? `${c.code.slice(0, Math.ceil(c.code.length / 2))} ${c.code.slice(Math.ceil(c.code.length / 2))}` : "••• •••";
  return (
    <Button
      size="sm"
      className={`pw-code${big ? " big" : ""}${c && left <= 5 ? " ending" : ""}`}
      onClick={(e) => (e.stopPropagation(), c && void navigator.clipboard.writeText(c.code).then(() => flash(tr("Code copied."))))}
      tip={tr("The current one-time code · click to copy")}
      aria-label={c ? tr("One-time code {code}, {n} seconds left", { code: c.code, n: left }) : tr("Loading the one-time code")}
    >
      <span className="pw-code-digits">{shown}</span>
      {c && <span className="pw-code-left">{left}s</span>}
    </Button>
  );
}

/** A secret a vault keeps that is not shown right now (a click on Show, or the phone app, opens it). */
const SAVED = "••••••••••";

function ItemEditor({ vault, item, all, onClose, flash }: { vault: Vault; item: PwItem | null; all: Vault[]; onClose: (changed: boolean) => void; flash: (t: string) => void }) {
  const tr = useT();
  const [kind, setKind] = useState<PwItem["kind"]>(item?.kind ?? "login");
  const [v, setV] = useState<Record<string, string>>({ title: item?.title ?? "", url: item?.urls.join(" ") ?? "", folder: item?.folder ?? "", username: item?.user ?? "" });
  const [secrets, setSecrets] = useState<PwSecrets | null>(null);
  // Fields the person typed in: one they emptied again is removed, not left as it was.
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const [confirmUi, ask] = useConfirm();
  const free = vault.level === "free";
  useEffect(() => {
    const k = (e: KeyboardEvent) => !keyAway() && !inOverlay(e) && e.key === "Escape" && onClose(false);
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  const set = (k: string, x: string) => (setV({ ...v, [k]: x }), setTouched(new Set(touched).add(k)));
  const reveal = () =>
    item &&
    api
      .passwordReveal(vault.slug, item.id)
      .then((r) => {
        setSecrets(r.secrets);
        const c = r.secrets.card;
        setV({ ...v, username: r.secrets.username ?? "", password: r.secrets.password ?? "", otp: r.secrets.otp ?? "", notes: r.secrets.notes ?? "", ...(c ? { number: c.number, name: c.name ?? "", exp: c.expMonth && c.expYear ? `${c.expMonth}/${c.expYear}` : "", cvc: c.cvc ?? "", zip: c.zip ?? "" } : {}) });
      })
      .catch((e) => setError((e as Error).message));
  const save = () => {
    // Only what was typed (or shown and kept): a secret field left untouched and empty stays as it is; one emptied by hand is removed.
    const body: Record<string, unknown> = { ...(item ? { id: item.id } : {}), kind, title: v.title, urls: v.url, folder: v.folder };
    // A passkey keeps its site (the relying party) and its key; only the title, the notes and the folder change here.
    if (kind === "passkey") {
      delete body.urls;
      if (v.notes !== undefined) body.notes = v.notes;
      api.passwordItem(vault.slug, body).then(() => onClose(true)).catch((e) => setError((e as Error).message));
      return;
    }
    for (const f of ["username", "password", "otp", "notes"]) if (v[f] !== undefined && (v[f] !== "" || secrets || !item || touched.has(f))) body[f] = v[f];
    if (!item && kind === "login" && v.username === "") delete body.username;
    const missing = kind === "card" && cardProblem(v, !!item?.exp && !secrets);
    if (missing) return setError(missing === "number" ? tr("Type the card number too: the card is saved as a whole.") : tr("Type the expiry as MM/YY too: the card is saved as a whole."));
    if (kind === "card" && v.number) {
      const [m, y] = (v.exp ?? "").split("/");
      body.card = { number: v.number, name: v.name, expMonth: m, expYear: y, cvc: v.cvc, zip: v.zip };
    }
    api
      .passwordItem(vault.slug, body)
      .then(() => onClose(true))
      .catch((e) => setError((e as Error).message));
  };
  const remove = async () => {
    if (!item) return;
    // To the archive needs no ask (it comes back from there); for good asks first.
    if (item.archived && !(await ask({ title: tr("Delete {name} for good?", { name: item.title }), body: tr("It cannot be brought back."), action: tr("Delete for good") }))) return;
    api.passwordDeleteItem(vault.slug, item.id, !item.archived).then(() => (flash(item.archived ? tr("{name} deleted.", { name: item.title }) : tr("{name} is in the archive.", { name: item.title })), onClose(true)));
  };
  const move = (to: string) =>
    item &&
    api
      .passwordMove(vault.slug, item.id, to)
      .then(() => (flash(tr("{name} moved.", { name: item.title })), onClose(true)))
      .catch((e) => setError((e as Error).message));
  const gen = () => api.passwordGenerate().then((r) => set("password", r.password));
  // A field the item has (item.has) but that is not shown: dots, so it never looks empty.
  const HAS: Record<string, string> = { username: "username", password: "password", otp: "otp", notes: "notes", number: "card", cvc: "card" };
  const saved = (k: string) => !!item && !secrets && !v[k] && !!HAS[k] && item.has.includes(HAS[k]) && (k !== "username" || !item.user);
  const field = (k: string, en: string, secret = false) => {
    const label = tr(en);
    return (
    <Input
      type={secret && !secrets && !v[`show_${k}`] ? "password" : "text"}
      placeholder={saved(k) ? SAVED : label}
      className={`plain${saved(k) ? " pw-saved" : ""}`}
      data-tip={saved(k) ? tr(free ? "{field}: saved, hidden. Show opens it; typing replaces it." : "{field}: saved, hidden. Typing replaces it.", { field: label }) : undefined}
      value={v[k] ?? ""}
      onChange={(e) => set(k, e.target.value)}
      onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && save()}
      autoComplete="off"
      spellCheck={false}
      aria-label={label}
    />
    );
  };
  return (
    <div className="pw-form">
      {!item && (
        <Segmented label={tr("Kind")} value={kind} onChange={setKind} options={[{ value: "login", label: <span className="seg-ico"><I.key />{tr("Login")}</span> }, { value: "card", label: <span className="seg-ico"><I.card />{tr("Card")}</span> }, { value: "note", label: <span className="seg-ico"><I.note />{tr("Note")}</span> }]} />
      )}
      {field("title", "Title")}
      {kind === "login" && (
        <>
          {field("url", "Website, e.g. https://github.com/login")}
          {field("username", "Username or email", !free)}
          <div className="pw-actions">
            {field("password", "Password", true)}
            <Button variant="ghost" size="sm" onClick={gen} tip={tr("A strong new password")}>
              {tr("Generate")}
            </Button>
          </div>
          {item && free && item.has.includes("otp") && (
            <div className="pw-actions pw-code-row">
              <span className="muted small">{tr("One-time code")}</span>
              <OtpCode vault={vault} item={item} big flash={flash} />
            </div>
          )}
          {field("otp", "One-time code secret (otpauth://… or base32)", true)}
        </>
      )}
      {kind === "passkey" && (
        <div className="muted small">
          {tr("A passkey for {site}. It was made on your phone and signs in there: the phone app is your phone's passkey provider. Agents never use it.", { site: `${item?.hosts[0] ?? tr("a site")}${item?.user ? ` (${item.user})` : ""}` })}
        </div>
      )}
      {kind === "card" && (
        <>
          {field("number", item ? "Card number (unchanged unless you type it)" : "Card number", true)}
          {field("name", "Name on card")}
          {field("exp", "Expiry MM/YY")}
          {field("cvc", "Security code", true)}
          {field("zip", "Billing ZIP")}
          {item && !secrets && v.number && <div className="muted small">{tr("A new number replaces the whole saved card: type the name, security code and ZIP again to keep them.")}</div>}
        </>
      )}
      <Textarea className={`plain${saved("notes") ? " pw-saved" : ""}`} rows={2} placeholder={saved("notes") ? SAVED : tr("Notes")} value={v.notes ?? ""} onChange={(e) => set("notes", e.target.value)} aria-label={tr("Notes")} />
      {field("folder", "Folder (optional)")}
      <div className="pw-actions">
        {item && free && !secrets && kind !== "passkey" && (
          <Button variant="ghost" size="sm" onClick={reveal} tip={tr("Show the password and the other secrets")}>
            {tr("Show")}
          </Button>
        )}
        {item && !free && !secrets && <span className="muted small">{tr("Shown only in the phone app ({level})", { level: tr(LEVEL[vault.level].label).toLowerCase() })}</span>}
        {item && free && all.length > 1 && (
          <Select value="" placeholder={tr("Move to…")} onChange={(v) => v && move(v)} ariaLabel={tr("Move to")} options={all.filter((x) => x.slug !== vault.slug).map((x) => ({ value: x.slug, label: x.name }))} />
        )}
        {item && (
          <Button variant="ghost" size="sm" onClick={() => void remove()}>
            {tr(item.archived ? "Delete for good" : "Delete")}
          </Button>
        )}
        {confirmUi}
        {item && item.versions > 0 && <span className="muted small">{olderVersions(tr, item.versions)}</span>}
        <span className="mrow-fill" />
        <Button variant="ghost" size="sm" onClick={() => onClose(false)} kbd="Esc">
          {tr("Cancel")}
        </Button>
        <Button variant="primary" size="sm" onClick={save} kbd="⌘↵">
          {tr("Save")}
        </Button>
      </div>
      {error && <Notice tone="danger" inline>{error}</Notice>}
    </div>
  );
}

const LAST_APP = "taskdesk:pw-import-app";

/** Import, two steps: pick the password manager (logo grid, type to filter, Enter picks the first), then its export
 *  steps and the file (drop or choose). The server detects the format itself; when the file is another app's export,
 *  the preview says so and imports it as what it is. */
export function ImportFile({ page, onClose, flash, reload }: { page: Extract<PwPage, { available: true }>; onClose: () => void; flash: (t: string) => void; reload: () => void }) {
  const tr = useT();
  const tn = useTN();
  const [app, setApp] = useState<PwApp | null>(null);
  const [q, setQ] = useState("");
  const [file, setFile] = useState<{ name: string; data: string } | null>(null);
  const [preview, setPreview] = useState<PwPreview | null>(null);
  const [target, setTarget] = useState(page.vaults[0]?.slug ?? "");
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState("");
  const [split, setSplit] = useState<{ slug: string; name: string; suggestions: PwSplitSuggestion[] } | null>(null);
  const last = (() => {
    try {
      return localStorage.getItem(LAST_APP);
    } catch {
      return null;
    }
  })();
  // The app used last time comes first.
  const apps = [...PW_APPS].sort((a, b) => Number(b.id === last) - Number(a.id === last));
  const searching = terms(q).length > 0;
  const shown = rankBy(apps, q, (a) => [tr(a.name), a.name, a.id]);
  const choose = (a: PwApp) => {
    setApp(a);
    setQ("");
    setFile(null);
    setPreview(null);
    setError("");
    try {
      localStorage.setItem(LAST_APP, a.id);
    } catch {
      /* private browsing */
    }
  };
  const back = () => (setApp(null), setFile(null), setPreview(null), setError(""));
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setError("");
    setPreview(null);
    setReading(true);
    try {
      const data = await base64Of(f);
      setFile({ name: f.name, data });
      setPreview(await api.passwordPreview(f.name, data));
    } catch (e) {
      setFile(null);
      setError((e as Error).message);
    } finally {
      setReading(false);
    }
  };
  const run = () => {
    if (!file || !preview) return;
    setBusy(true);
    api
      .passwordImport(target, file.name, file.data)
      .then((r) => {
        flash(tr(r.skipped ? "Imported: {added} new, {updated} updated, {skipped} skipped (nothing to keep). Delete the export file now: it holds every password in the clear." : "Imported: {added} new, {updated} updated. Delete the export file now: it holds every password in the clear.", { added: r.added, updated: r.updated, skipped: r.skipped }));
        setFile(null);
        reload();
        const dest = page.vaults.find((v) => v.slug === target);
        if (dest?.level === "free" && r.suggestions && r.suggestions.length > 0) {
          setSplit({ slug: dest.slug, name: dest.name, suggestions: r.suggestions });
        } else {
          onClose();
        }
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setBusy(false));
  };
  // Esc: back to the apps, then closes. Enter in step 2 imports once the file is read.
  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (app) back();
      else onClose();
    } else if (e.key === "Enter" && !app && shown[0] && (e.target as HTMLElement).tagName === "INPUT") {
      e.preventDefault();
      choose(shown[0]);
    } else if (e.key === "Enter" && app && preview && !busy && (e.target as HTMLElement).tagName !== "BUTTON" && (e.target as HTMLElement).tagName !== "SELECT") {
      e.preventDefault();
      run();
    }
  };
  const other = app && preview && !app.formats.includes(preview.format) && app.id !== "other";

  if (split) {
    return (
      <GuidedSplit
        fromSlug={split.slug}
        fromName={split.name}
        suggestions={split.suggestions}
        vaults={page.vaults}
        phone={page.phone || !!page.computers?.length}
        flash={flash}
        onDone={(moved) => {
          if (moved) reload();
          onClose();
        }}
      />
    );
  }

  if (!app)
    return (
      <div className="pw-form pw-import" onKeyDown={onKey}>
        <div className="pw-import-head">
          <span className="set-label">{tr("Which password manager do you use?")}</span>
          <span className="mrow-fill" />
          <SearchField autoFocus className="pw-import-filter" placeholder={tr("Search password managers")} value={q} onChange={setQ} />
        </div>
        <div className="pw-app-grid" role="list">
          {shown.map((a, i) => (
            <button type="button" role="listitem" key={a.id} className={`pw-app${searching && i === 0 ? " first" : ""}`} onClick={() => choose(a)} data-tip={searching && i === 0 ? "Enter" : undefined}>
              <PwAppLogo app={a} />
              <span className="pw-app-name"><Highlight text={tr(a.name)} query={q} /></span>
              {a.id === last && !searching && <span className="pw-app-last muted">{tr("last time")}</span>}
            </button>
          ))}
        </div>
        {shown.length === 0 && <SearchEmpty query={q} things={tr("password managers")} onClear={() => setQ("")} />}
        <div className="pw-actions">
          <span className="small muted">{tr("Type to search, Enter picks the first.")}</span>
          <span className="mrow-fill" />
          <Button variant="ghost" size="sm" onClick={onClose} tip="Esc">
            {tr("Cancel")}
          </Button>
        </div>
      </div>
    );

  return (
    <div className="pw-form pw-import" onKeyDown={onKey}>
      <div className="pw-import-head">
        <PwAppLogo app={app} size={32} />
        <span className="set-label">{tr("Import from {name}", { name: tr(app.name) })}</span>
        <span className="mrow-fill" />
        <Button variant="ghost" size="sm" onClick={back} tip={tr("Pick another app · Esc")}>
          {tr("Change")}
        </Button>
      </div>
      <ol className="pw-steps">
        {app.steps.map((t) => (
          <li key={t}>{tr(t)}</li>
        ))}
        <li>{tr("Drop the file below.")}</li>
      </ol>
      <label
        className={`pw-drop${drag ? " over" : ""}${file ? " has" : ""}`}
        onDragOver={(e) => (e.preventDefault(), setDrag(true))}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          void pick(e.dataTransfer.files?.[0]);
        }}
      >
        <input autoFocus type="file" accept={app.accept} onChange={(e) => void pick(e.target.files?.[0])} aria-label={tr("Export file")} />
        {reading ? (
          <span>{tr("Reading…")}</span>
        ) : file ? (
          <span>
            <b>{file.name}</b> <span className="muted">· {tr("click to pick another")}</span>
          </span>
        ) : (
          <span>
            {tn("Drop the export file here or {choose}", { choose: <u>{tr("choose it")}</u> })} <span className="muted">({app.accept.split(",").join(" ")})</span>
          </span>
        )}
      </label>
      {preview && (
        <div className="small pw-preview">
          {other && <div className="pw-note">{tr("This file is a {format} export, not {app}. Dreamshift reads it as what it is.", { format: preview.label.replace(/ \(.*\)$/, ""), app: tr(app.name) })}</div>}
          {tr(preview.skipped ? "Found {logins} logins, {cards} cards, {notes} notes, {skipped} skipped." : "Found {logins} logins, {cards} cards, {notes} notes.", { logins: preview.logins, cards: preview.cards, notes: preview.notes, skipped: preview.skipped })}
          {preview.warnings.map((w) => (
            <div key={w} className="muted">
              {w}
            </div>
          ))}
        </div>
      )}
      {error && <Notice tone="danger" inline>{error}</Notice>}
      <div className="pw-actions">
        <span className="small">{tr("Into")}</span>
        <Select value={target} onChange={setTarget} ariaLabel={tr("Into vault")} options={page.vaults.map((v) => ({ value: v.slug, label: `${v.name} (${tr(LEVEL[v.level].label)})` }))} />
        <span className="mrow-fill" />
        <Button variant="ghost" size="sm" onClick={onClose}>
          {tr("Cancel")}
        </Button>
        <Button busy={busy} variant="primary" size="sm" disabled={!preview || busy} onClick={run} tip="Enter">
          {busy ? tr("Importing…") : preview ? tr("Import {n}", { n: preview.logins + preview.cards + preview.notes }) : tr("Import")}
        </Button>
      </div>
    </div>
  );
}

const SPLIT_CAT: Record<PwSplitSuggestion["category"], string> = {
  // i18n-ignore: translated at render
  card: "Card",
  // i18n-ignore: translated at render
  banking: "Banking",
  // i18n-ignore: translated at render
  shopping: "Shopping",
};

/** Guided split (#927): after an import into a free vault (or from that vault), suggest cards, banking, and shopping
 *  logins and let the person move the selected ones into a protected vault in one confirmed step. */
function GuidedSplit({
  fromSlug,
  fromName,
  suggestions,
  vaults,
  phone,
  onDone,
  flash,
}: {
  fromSlug: string;
  fromName: string;
  suggestions: PwSplitSuggestion[];
  vaults: Vault[];
  phone: boolean;
  onDone: (moved: boolean) => void;
  flash: (t: string) => void;
}) {
  const tr = useT();
  const protectedVaults = vaults.filter((v) => v.level !== "free" && v.slug !== fromSlug);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(suggestions.map((s) => s.id)));
  const [dest, setDest] = useState<string>(protectedVaults[0]?.slug ?? "__new__");
  const [newName, setNewName] = useState(() => tr("Protected"));
  const [newLevel, setNewLevel] = useState<"approval" | "never">("approval");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const creating = dest === "__new__";
  const canMove = picked.size > 0 && !busy && (!creating || (phone && newName.trim().length > 0));

  const move = () => {
    if (!canMove) return;
    setBusy(true);
    setError("");
    const target = creating ? { newVault: { name: newName.trim(), level: newLevel } } : { to: dest };
    api
      .passwordMoveMany(fromSlug, [...picked], target)
      .then((r) => {
        const name = r.vault?.name ?? protectedVaults.find((v) => v.slug === r.to)?.name ?? r.to;
        flash(r.moved === 1 ? tr("Moved 1 item to {name}.", { name }) : tr("Moved {n} items to {name}.", { n: r.moved, name }));
        onDone(true);
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setBusy(false));
  };

  return (
    <div
      className="pw-form pw-import"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onDone(false);
        }
      }}
    >
      <div className="pw-import-head pw-split-head">
        <span className="set-label">{tr("Protect banking, shopping and cards?")}</span>
        <div className="pw-split-head-btns">
          <Button variant="ghost" size="sm" onClick={() => setPicked(new Set(suggestions.map((s) => s.id)))}>
            {tr("Select all")}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setPicked(new Set())}>
            {tr("Select none")}
          </Button>
        </div>
      </div>
      <div className="small muted">
        {suggestions.length === 1 ? tr("This item is in {vault} (agents fill without asking). Uncheck it to keep it there, or move it in one step.", { vault: fromName }) : tr("These {n} items are in {vault} (agents fill without asking). Uncheck any you want to keep there, then move the rest in one step.", { n: suggestions.length, vault: fromName })}
      </div>
      <div className="pw-split-list" role="list">
        {suggestions.map((s) => (
          <label key={s.id} className="pw-split-row" role="listitem">
            <Checkbox checked={picked.has(s.id)} onCheckedChange={() => toggle(s.id)} />
            <span className="pw-split-title">{s.title}</span>
            <span className="pw-split-host muted">{s.host ?? ""}</span>
            <Badge tone="outline">{tr(SPLIT_CAT[s.category])}</Badge>
          </label>
        ))}
      </div>
      <div className="pw-actions">
        <span className="small">{tr("Move into")}</span>
        <Select
          value={dest}
          onChange={setDest}
          ariaLabel={tr("Protected vault")}
          options={[
            ...protectedVaults.map((v) => ({ value: v.slug, label: `${v.name} (${tr(LEVEL[v.level].label)})` })),
            { value: "__new__", label: tr("New protected vault…") },
          ]}
        />
        {creating && (
          <>
            <Input className="plain" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={tr("Vault name")} aria-label={tr("Vault name")} />
            <Segmented
              label={tr("Level")}
              value={newLevel}
              onChange={(v) => setNewLevel(v as "approval" | "never")}
              options={[
                { value: "approval", label: <span className="seg-ico">{LEVEL_ICON.approval()}<span className="min-w-0 truncate">{tr(LEVEL.approval.label)}</span></span>, disabled: !phone, tip: tr(LEVEL.approval.tip) },
                { value: "never", label: <span className="seg-ico">{LEVEL_ICON.never()}<span className="min-w-0 truncate">{tr(LEVEL.never.label)}</span></span>, disabled: !phone, tip: tr(LEVEL.never.tip) },
              ]}
            />
          </>
        )}
      </div>
      {creating && !phone && (
        <div className="muted small">
          {tr("“Asks you” and “Never for agents” need a device that holds their key: set up a computer on the Devices tab, or the phone app.")}
        </div>
      )}
      {error && <Notice tone="danger" inline>{error}</Notice>}
      <div className="pw-actions">
        <span className="mrow-fill" />
        <Button variant="ghost" size="sm" onClick={() => onDone(false)} tip="Esc">
          {tr("Keep all here")}
        </Button>
        <Button variant="primary" size="sm" disabled={!canMove} onClick={move}>
          {busy ? tr("Moving…") : (picked.size === 1 ? tr("Move 1 item") : tr("Move {n} items", { n: picked.size }))}
        </Button>
      </div>
    </div>
  );
}

/** Copy a connected vault into one of yours, once or kept in sync (a step of the Add panel). */
export function CopyForm({ page, flash, reload, onDone }: { page: PwOpenPage; flash: (t: string) => void; reload: () => void; onDone: () => void }) {
  const tr = useT();
  const free = page.connected.filter((c) => c.tier === "free");
  const [from, setFrom] = useState(free[0]?.slug ?? "");
  const [to, setTo] = useState(page.vaults[0]?.slug ?? "");
  const [sync, setSync] = useState(true);
  const syncId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = () => {
    setBusy(true);
    setError("");
    api
      .passwordCopy(from, to, sync)
      .then((r) => (flash(tr(r.failed ? "Copied: {added} new, {updated} updated, {failed} could not be read." : "Copied: {added} new, {updated} updated.", { added: r.added, updated: r.updated, failed: r.failed })), reload(), onDone()))
      .catch((e) => setError((e as Error).message))
      .finally(() => setBusy(false));
  };
  return (
    <div className="pw-form" onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), onDone())}>
      <p className="muted small pw-lede">{tr("Reads every login of a connected vault that fills at once and stores it in one of your vaults. Kept in sync: copied again every 6 hours. Vaults that ask you each time cannot be read by the server: export them from the app and import the file.")}</p>
      <div className="pw-actions">
        <Select value={from} onChange={setFrom} ariaLabel={tr("From")} options={free.map((c) => ({ value: c.slug, label: `${c.name} (${c.manager})` }))} />
        <span className="small">{tr("into")}</span>
        <Select value={to} onChange={setTo} ariaLabel={tr("Into")} options={page.vaults.map((v) => ({ value: v.slug, label: v.name }))} />
        <span className="pw-check small">
          <Checkbox id={syncId} checked={sync} onCheckedChange={(c) => setSync(c === true)} />
          <Label htmlFor={syncId} className="pw-check-label">{tr("Keep in sync")}</Label>
        </span>
      </div>
      {error && <Notice tone="danger" inline>{error}</Notice>}
      <div className="pw-actions">
        <span className="mrow-fill" />
        <Button variant="ghost" size="sm" kbd="Esc" onClick={onDone}>
          {tr("Cancel")}
        </Button>
        <Button variant="primary" size="sm" disabled={busy || !from || !to} onClick={run}>
          {tr(busy ? "Copying…" : "Copy")}
        </Button>
      </div>
    </div>
  );
}

/** Vaults kept in sync with a connected one: where from, when last copied, and Stop syncing. */
export function SyncRows({ page, reload }: { page: PwOpenPage; reload: () => void }) {
  const tr = useT();
  return (
    <>
      {page.vaults
        .filter((v) => v.from?.sync)
        .map((v) => (
          <SetRow key={v.slug} label={`${v.name} ← ${page.connected.find((c) => c.slug === v.from!.vault)?.name ?? v.from!.vault}`}>
            <span className="muted small">{v.from!.error ? v.from!.error : v.from!.at ? tr("last copied {when}", { when: new Date(v.from!.at).toLocaleString(uiLocale()) }) : ""}</span>
            <Button variant="ghost" size="sm" onClick={() => void api.passwordStopSync(v.slug).then(reload)}>
              {tr("Stop syncing")}
            </Button>
          </SetRow>
        ))}
    </>
  );
}
