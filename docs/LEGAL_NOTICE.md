# SENSEI — legal and risk notice

> **Development draft.** This notice is not legal advice and has not been reviewed by a lawyer. SENSEI is currently a market-analysis dashboard and backend project. The repository does not currently contain a complete installable browser extension or a verified Pocket Option order-execution integration.

## Product status

SENSEI is an independent software project and is not affiliated with, endorsed by, or operated by Pocket Option. Product and service names are used only to identify the platform with which the project is intended to interoperate.

The current codebase contains market-data handling, charting, strategy evaluation, account-mode permission checks, and server-side execution-ticket lifecycle logic. A permission ticket is **not** a broker order and does not mean that a trade has been sent, accepted, opened, or settled.

No release may be described as supporting automatic broker execution until a native SENSEI client, an authorized and documented integration path, and end-to-end broker acknowledgements have been implemented and independently tested.

## Broker integration and platform terms

Pocket Option's public offer describes trading operations as being performed through its Trading Terminal and states that it may cancel or revise results for operations made using unauthorized bot software or vulnerabilities in its websites. Anyone considering an automated integration must review the current broker agreement and obtain any required authorization before enabling it. SENSEI must not bypass authentication, access controls, anti-abuse systems, or other platform safeguards.

## Privacy and data

The current project documentation requires that SENSEI must not collect or store Pocket Option passwords, SSIDs, cookies, browser sessions, authentication frames, or trade credentials.

Any future client must disclose exactly what account metadata and market data it processes, why it is needed, where it is sent, how long it is retained, and how users can request deletion. Do not ship a client until those data flows and retention rules are implemented and reviewed.

## Trading risk

Short-expiry and binary-style trading are high risk. Price movements can be unpredictable. Strategy scores, historical results, and signals are not probabilities of winning and do not guarantee future outcomes. Never trade money you cannot afford to lose. Automated execution can magnify losses through repeated or duplicate orders.

## Release gate

Before public distribution, the project owner must complete a deployment-specific privacy policy, terms of use, risk warning, data-retention and deletion process, security review, and legal review. Do not describe the current repository as a finished auto-trading extension.
