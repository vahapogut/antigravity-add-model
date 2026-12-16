# Security policy

## Supported versions

Security fixes go to the `main` branch and the next release. Please check that a problem still exists on the [latest release](https://github.com/vahapogut/antigravity-add-model/releases/latest) or on `main` before you report it.

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub: open the **Security** tab and choose **Report a vulnerability**, or use [this link](https://github.com/vahapogut/antigravity-add-model/security/advisories/new). Don't open a public issue, pull request or discussion for a vulnerability.

Include as much of this as you can:

- the affected version or commit;
- the Antigravity edition (standalone app, IDE or VS Code extension), its version and your OS;
- steps to reproduce, and what an attacker could do with it.

Remove API keys, OAuth tokens, account e-mails and other personal data from logs and screenshots before you send them.

The project is maintained by one person, so replies are best effort. You will get an answer in the advisory thread, and we'll agree on the timing before anything is published.

## Scope

In scope:

- the local proxy and its loopback endpoints;
- storage of provider credentials and Google accounts;
- the installer and patcher, including backups, restore and runs under `sudo`;
- the IDE adapter, the model delegation MCP server and the optional gateway.

Out of scope:

- vulnerabilities in Antigravity itself or in model providers; please report those to Google or to the provider;
- problems that need an attacker who already controls your user account or can change the addon's files.
