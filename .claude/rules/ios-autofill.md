---
paths:
  - "ios/DreamshiftAutoFill/**"
  - "ios/Dreamshift/AutoFillList.swift"
  - "ios/Dreamshift/AutoFillDemo.swift"
  - "ios/Dreamshift/PasswordShared.swift"
---

`ios/DreamshiftAutoFill`: the iPhone's AutoFill credential provider extension (Dreamshift's own vaults as the phone's password manager, docs/passwords.md "On the phone"): it reads the vaults the app last saw and opens one login with Face ID.

- The list (`ios/Dreamshift/AutoFillList.swift`, shared with the app's demo `-demoAutofill password|code`, VaultView +
  `AutoFillDemo.swift`, shots `pw-autofill*` in scripts/ios-shots.sh): row = `displayTitle` + star, the username
  (primary colour), `siteLabel` · vault · 2FA / Passkey; code mode: only logins with a code, live code + ring where
  open. `displayTitle`/`siteLabel` are ports of `server/pwmatch.ts` (cases `shared/passwords/pwmatch.cases.json`,
  `PwMatchTests`).
- Usernames: `PwShared.rememberUsers` after every Face ID (extension: only what is missing; app: all), a free vault's
  `user` from the server (`PwItem.user`). Keyboard bar `user` is never the bare title (`Entry.shown`).
- One unlock per sign-in (G2): `PwShared.FillGrant` in the shared Keychain group (`WhenUnlockedThisDeviceOnly`), 90 s,
  one login on one registrable domain, used by `provideCredentialWithoutUserInteraction`, the list and the code list;
  any other request, server switch (`switchPage`) or unpair (`clear`) deletes it; never extended. Tradeoff: the vault
  token sits in the Keychain without user presence for those 90 s. Passkeys always ask. There is no "ask every time"
  setting; adding one is a settings change on every app.
- Uses: `PwShared.recordUse` queues `{vault, item, site, at}` (`useq`); the app sends them after the saves
  (`sendUses` in PasswordVaults.swift, `POST /api/vault/passwords/used`).
