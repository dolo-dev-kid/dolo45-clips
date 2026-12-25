# Payment Codes — Standing Requirement (Wesley, 2026-12-25)

Applies to: dolo45-clips — Dolo45 Clips

Every payment option in this project MUST be payable by anyone, on Android and Apple:

1. **QR pay code for every payment option.** Each payment method offered at checkout/order time gets its own scannable QR code that opens that method's PUBLIC pay link or handle page. A customer with any phone camera can pay — no app-specific knowledge needed.
2. **Apple Pay and Google Pay** must be enabled wherever the checkout/payment provider supports them (e.g. Stripe Payment Links / checkout), so customers can pay with the wallet already on their phone.
3. **Public links only.** Repos may contain only public pay links, public handles, and generated QR images of those public links. NEVER credentials, API keys, account numbers, or secrets — those live only in provider environment settings.
4. **No invented links.** A payment option is only listed once Wesley has provided/confirmed its real public pay link or handle. Until then it is marked PENDING — never a placeholder URL presented as working.
5. Where a store already shows payment handles (e.g. merch store order flow), generate the QR from the confirmed public link for that handle and show it next to the option.

## Status — Dolo45 Clips (checked 2026-12-25)

| Payment option | What exists today | Public pay link | QR pay code |
|---|---|---|---|
| Customer checkout / paid products | ❌ None — Dolo45 Clips has no customer-facing checkout or paid product today | — | ⏳ PENDING — nothing to attach a QR to yet |
| Apple Pay | Not offered | — | ⏳ PENDING — needs a provider checkout Wesley approves |
| Google Pay | Not offered | — | ⏳ PENDING — needs a provider checkout Wesley approves |

Money in this app today is on the **earnings** side, not customer payments: agent-found clips are submitted to Whop Content Rewards campaigns (env: `WHOP_API_KEY`, `WHOP_USER_OAUTH_TOKEN`, min score `WHOP_MIN_SCORE=70`). That is how clips earn — it is not a way for customers to pay, and it still needs joined campaigns, confirmed rights, and Wesley's user OAuth before a real submission can happen.

When Wesley adds any paid product or checkout to Dolo45 Clips, the rules above apply from day one: QR pay code per option from its confirmed public link, Apple Pay / Google Pay on wherever the provider supports them, and anything without a confirmed link stays marked PENDING.
