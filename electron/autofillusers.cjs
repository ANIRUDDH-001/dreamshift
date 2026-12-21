// AutoFill in Chrome, the usernames of protected vaults on this computer (docs/passwords.md "AutoFill in Chrome"): the
// server keeps a protected vault's usernames sealed, so the picker could name an approval vault's login only by its
// title. Right after the person's yes opened a vault here (autofill.cjs `learn`), the app opens the usernames of all
// its logins and keeps them in this cache, the same way the iPhone's AutoFill extension keeps its shared list: the
// next picker names each account before any unlock.
//
// - Device-only: one file in the app's userData, encrypted with Electron's safeStorage (the macOS Keychain, DPAPI on
//   Windows, the keyring on Linux). Without safeStorage it stays in memory only, never written in the clear. It never
//   goes to the server.
// - One scope at a time: the server's address, the person and this computer's key (`kid`). Another scope (a server
//   switch, a new key after an unpair, another person) wipes it; main.cjs also clears it when a server is switched,
//   removed or joined.
// - A vault's names are replaced as a whole at every unlock of it, so a deleted login's name goes too.
'use strict';

const fs = require('node:fs');

/** `file`: the encrypted cache; `safeStorage`: Electron's (or a test double with isEncryptionAvailable, encryptString,
 *  decryptString). */
function createUserCache({ file, safeStorage, log = () => {} }) {
  let data = null; // {scope, users: {"vault/id": username}}
  let loaded = false;
  const canSeal = () => {
    try {
      return !!safeStorage?.isEncryptionAvailable?.();
    } catch {
      return false;
    }
  };

  function load() {
    if (loaded) return;
    loaded = true;
    if (!canSeal()) return;
    try {
      const d = JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));
      if (d && typeof d.scope === 'string' && d.users && typeof d.users === 'object') data = { scope: d.scope, users: { ...d.users } };
    } catch {
      data = null; // none yet, or not readable any more (another key): it fills again at the next unlock
    }
  }
  function save() {
    if (!canSeal() || !data) return;
    try {
      fs.writeFileSync(file, safeStorage.encryptString(JSON.stringify(data)), { mode: 0o600 });
    } catch (e) {
      log(`username cache not saved: ${e.message}`);
    }
  }
  function clear() {
    data = null;
    loaded = true;
    try {
      fs.rmSync(file, { force: true });
    } catch {}
  }
  /** The scope's data; another scope's is wiped first. */
  function of(scope) {
    load();
    if (data && data.scope !== scope) clear();
    return data;
  }

  return {
    /** The username of a login, or '' when not known here. */
    name(scope, vault, id) {
      const d = of(scope);
      return (d && typeof d.users[`${vault}/${id}`] === 'string' && d.users[`${vault}/${id}`]) || '';
    },
    /** Every login of `vault` now ({id: username}): replaces what the cache had for it. */
    learn(scope, vault, names) {
      of(scope);
      data ??= { scope, users: {} };
      for (const k of Object.keys(data.users)) if (k.startsWith(`${vault}/`)) delete data.users[k];
      for (const [id, n] of Object.entries(names)) if (typeof n === 'string' && n) data.users[`${vault}/${id}`] = n;
      save();
    },
    clear,
  };
}

module.exports = { createUserCache };
