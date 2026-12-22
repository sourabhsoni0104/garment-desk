# Garment Desk

A private operating system for one garment factory: orders, buying, stock, planning, shop floor, quality, people, GST invoices and dispatch, run from the app or from WhatsApp. It is not a product for sale: there is no public site, no pricing and no subscriptions. One workspace, your team, your data.

## What it does

| Screen | Use |
|---|---|
| **Orders** | Paste a buyer's message (English or Hinglish) or upload a PO photo. The AI drafts the sale order; you check and approve it. Nothing is issued without approval. |
| **Mill POs** | Draft a fabric purchase order from an approved sale order. Fabric quantity is checked against standard consumption plus your wastage %. |
| **Approvals** | Every draft in one list. Purchase orders are grouped by mill and can be approved and sent together. |
| **Ask** | "Which orders are late?", "aaj ki sales?". Figures come from your records; the AI only picks the report. |
| **Agents** | Every morning they check stock, suppliers, deliveries and overdue invoices and suggest actions. They act on nothing until you approve. |
| **Voice and email buy** | Speak or paste a buying note or email. Each material becomes its own draft PO, matched to your catalogue. |
| **Styles and BOM, Materials needed** | What each garment is made of and costs. Approving an order drafts POs for the fabric, thread and trims that stock does not cover. |
| **Gate entry** | Receive goods against a PO, optionally filled in from a photo of the bill. Warns before saving when the rate is above the PO. |
| **Stock, Trace a batch** | Stock by store and batch; follow one dye lot to every lot, order and buyer. |
| **Planning board, Control tower** | Work spread over lines by capacity, split when that is faster; work waiting, rejects and stoppages by plant. |
| **Quality** | Stage checks and AQL 2.5 final inspection. A failed lot is held and cannot be dispatched. |
| **Workers and pay** | Attendance, tasks and monthly pay (daily, piece or monthly). Workers need no login: they use WhatsApp. |
| **Job work, Order calendar, Dispatch** | Challans and ITC-04 list; buyer milestones and samples; packing lists and transport. |
| **Money and GST** | GST invoices, supplier bills, payments, expenses, GSTR-1 and HSN files, e-invoice JSON. |
| **Shop floor** | Production lots per order: cut, stitched, finished and packed counts. |
| **WhatsApp inbox** | Buyer messages become draft orders, supervisors report production by chat, buyers can ask for order status. Includes a test box that works without a real number. |
| **Risk review** | Flags orders that look late, lack fabric or are behind schedule. |
| **Buyers / Mills** | Your contacts, with rates and delivery times. Each mill can have a private page to confirm orders. |
| **Settings** | Switch modules on or off. Team members and roles, passwords, signed-in devices, audit log and full data export. Orders also export to CSV and Tally. |

### On WhatsApp

| Who | Can send (text or voice note, English or Hindi) |
|---|---|
| Worker | `hazir`, `lot 101 silai 40 piece`, `mera kaam`, `TASK-104 ho gaya`, `mera pagar`, `chutti` |
| Owner, manager | `approve SO-103`, `approve PO-110 and send`, `expense 500 tea`, `late orders`, `aaj ki sales` |
| Mill | `PO-101 confirm, 5 Jan`, `PO-101 dispatched` |
| Buyer | An order, a photo of a PO, or `status SO-101` |

If the AI is unavailable, drafting falls back to built-in rules, so the app keeps working.

## Run it on your computer

```bash
npm install
```

```bash
npm run setup
```

```bash
npm run dev
```

Open http://localhost:3000. `npm run setup` creates a local database with a demo factory; the demo sign-in is printed in the terminal. Copy `.env.example` to `.env` and add a `GROQ_API_KEY` to switch the AI on.

## One business, one workspace

- The first person to open `/signup` creates the workspace and becomes the owner. After that, `/signup` closes.
- The owner adds everyone else in **Settings → Team** (managers approve; supervisors update the floor).
- Forgotten password: the owner resets it in Settings. No emails are sent.

## Security, in short

- Passwords: 15+ characters, checked against known breaches, stored hashed.
- Sessions are stored on the server and expire after 72 hours idle or 30 days.
- Sign-in attempts and AI use are rate limited. A daily AI cap protects your bill.
- Every approval, export and sign-in is written to the audit log.
- The site asks search engines not to index it.

## Tests

```bash
npm test
```

Hosting, WhatsApp and running costs are in [DEPLOYMENT.md](DEPLOYMENT.md).

The earlier multi-customer version (marketing site, subscriptions) is kept in `archive/` in case you ever want it back.
