# SENSEI Pocket Terminal — disclosure draft

> **Draft for integration testing only.** This notice is not legal advice and has not been reviewed by a lawyer. Do not distribute the extension publicly or collect real-user data until the operator has reviewed and completed this notice for the actual deployed infrastructure.

## Terms of use {#terms}

SENSEI Pocket Terminal is an independent third-party browser extension for use with Pocket Option. It is not affiliated with, endorsed by, or operated by Pocket Option or the developers of the original Pocket TRADE ROBOT software. The interface and selected client-side source are derived from a source archive supplied to the SENSEI project with the user's stated permission.

The test build is provided for technical integration testing. It does not provide a promise of profit, trading accuracy, uninterrupted availability, or suitability for any particular user. Trading can result in loss of funds. The test build keeps automated execution disabled.

## Privacy and data {#privacy}

The extension may process data visible in the open trading terminal, including the Pocket Option account UID, account mode (DEMO/REAL), balance, currency, selected assets, chart prices/candles, trade parameters and execution results. The SENSEI server bootstrap currently receives the Pocket UID, installation ID, extension version, platform, mode, balance, currency, last-trade timestamp and click identifier when supplied by the client.

The SENSEI Worker stores a server-side device session associated with the Pocket UID and installation ID. Session records are designed to expire after 30 days. Premium access is determined on the server from an exact UID/installation pair; a client-supplied Premium flag is not trusted.

The original third-party candle-cache bridge and its embedded key are disabled in the SENSEI test build. The extension's original signal-engine protocol is not yet ported. Do not use this test build for live trading.

Before public release, the operator must add the actual legal entity/contact details, confirm all data recipients and hosting regions, set retention/deletion rules for every endpoint, document analytics/logging and subprocessors, and provide a working account-data deletion process.

## Risk warning {#risk}

Binary options and other short-expiry trading are high risk. Price movements can be unpredictable, and a signal or historical pattern does not guarantee a future outcome. Never trade money you cannot afford to lose. Test only with a demo account until all functionality and safety controls have been independently validated.

## Affiliate disclosure {#affiliate}

The SENSEI test build disables the original developer's affiliate registration URL and does not embed that developer's campaign code. If SENSEI later introduces an affiliate link or receives compensation from a broker or partner, that relationship must be disclosed clearly beside the link before users choose to follow it.

---

**Release gate:** This is a draft. Replace it with reviewed, deployment-specific terms, privacy policy, risk notice and affiliate disclosure before public distribution.
