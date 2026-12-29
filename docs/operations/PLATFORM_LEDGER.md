# AureonCare's books — operator guide

Platform console → **Ledger**. This is AureonCare's own accounting: what practices owe AureonCare and what AureonCare has received and spent. Practices' own accounts are separate and are not touched.

Who can do what:
- Any operator can read everything.
- The **billing** and **owner** roles can post.
- Only an **owner** can reopen a closed month.

Every change goes into the platform audit log.

## Set up once

1. **Ledger → Settings.** Fill in:
   - company name, address, tax/VAT ID and billing email;
   - how to pay (bank details), which is printed on every invoice;
   - payment terms;
   - tax name and default rate;
   - invoice and credit note number prefixes.
2. **Ledger → Receivables → choose a practice → Billing details.** For each practice you invoice yourself, add:
   - the bill-to name, email and address;
   - its VAT ID;
   - its own tax rate, if it differs from the default (for example 0% under reverse charge, with a note such as "Reverse charge" printed on the invoice);
   - its own payment terms, if they differ.

   For AureonCare's own practice, or any practice you don't charge, tick **Never invoice this practice for its subscription**.
   Anything left blank here is taken from the practice's own **Practice Settings** (street, postcode, city, country and email); the form says which. Details entered here win.

   For XRechnung (below), each practice also needs street, postcode, city, two-letter country and a billing email; a VAT ID for EU practices outside Germany; and, if it asks for one, **Their reference** (a Leitweg-ID for public bodies, or an order number). The box under the form says what is still missing.
3. **Opening balances (optional).** If you already have balances, post one manual journal against **3000 Owner's equity**, dated the day before you start. For example, money in the bank: Dr 1000 Bank, Cr 3000 Owner's equity.

## E-invoices (XRechnung) and billing emails

German B2B invoices must be e-invoices: every business must be able to receive them since 2025, and they must be issued as e-invoices from 2027 (turnover over €800,000) and 2028 (everyone). An e-invoice is structured XML; a PDF is only a copy, and where both exist the XML is the invoice.

Every invoice and credit note is produced as **XRechnung 3.0** (the German version of EN 16931, UBL syntax) with a PDF copy. Open an invoice to download either (**PDF**, **XRechnung**). The XML passes the official EN 16931 and XRechnung 3.0 rules (checked in the tests with the Mustang validator, which bundles the KoSIT rules).

**Settings needed once (Ledger → Settings):** company name, street, postcode, city, country, VAT ID (USt-IdNr.) or tax number (Steuernummer), commercial register entry, billing contact name and phone, billing email, IBAN and BIC. Without all of these the box under the form lists what is missing. The commercial register entry is only for registered businesses (GmbH, UG, AG, e.K.); a sole trader not in the register leaves it empty. Invoices to practices outside the EU may not carry VAT IDs, so they identify AureonCare by the register entry or, without one, by the tax number (Steuernummer).

**A sole trader's company name** must include the owner's full first and last name (§ 14 UStG asks for the full name of the business owner), for example "AureonCare, Inh. Max Mustermann".

**How to pay and the invoice footer** start with bilingual default texts; edit them in Settings, or click **Use the default text** to go back. Placeholders are filled in on each invoice: `{amount}`, `{due}`, `{number}`, `{company}`, `{account}` (account holder, IBAN, BIC and bank) and `{email}`. How to pay is printed only while an invoice is unpaid. The legal details (address, tax number, VAT ID, bank account and contact) are printed at the bottom of every invoice anyway, so the texts don't need to repeat them.

**Tax treatment**, chosen when the document is issued and kept with it, together with the seller and buyer details as they were:

| Practice | Treatment | On the invoice |
|---|---|---|
| In Germany | Standard rate (S), default rate | VAT charged |
| Another EU country, with a VAT ID, rate 0 | Reverse charge (AE) | "Steuerschuldnerschaft des Leistungsempfängers / Reverse charge" and both VAT IDs |
| Outside the EU, rate 0 | Not subject to German VAT (O) | "Nicht im Inland steuerbare Leistung"; no VAT IDs |
| You are a small business (Settings) | Exempt (E) | "Kleinunternehmer gemäß § 19 UStG" |

**Tax treatment** on a practice's billing details overrides the automatic choice.

**Emails**, each switched on or off in Settings → Billing emails:

| When | What | Attachments |
|---|---|---|
| An invoice is issued (by hand or by the monthly run) | The invoice | PDF and XRechnung XML |
| A credit note is issued | The credit note | PDF and XRechnung XML |
| A payment is recorded | A receipt naming the invoices it paid | none |
| N days before the due date (default 3) | A reminder | none |
| 1 day and 14 days after the due date | An overdue notice, then a second reminder | none |

Emails go to the practice's **E-invoice email**, or else its billing email, or else its first administrator. **Send a copy of each to** BCCs your own mailbox. Reminders go only for invoices that were emailed when issued, and each stage goes once; **Email** on an invoice sends it again at any time. Tick **Send this practice no billing emails** to stop them for one practice. Invoices are still issued.

**A German practice gets no invoice email without a valid e-invoice.** If the XRechnung is incomplete, the email is not sent: the invoice's email history says what is missing, and the owner and billing operators are emailed. Complete the details, then click **Email**.

Each invoice, and each practice's billing details, shows its **email history**: what was sent, to whom, and anything not sent with the reason.

### What practices send their patients

These are separate from AureonCare's books. Practices' own invoices to patients are emailed automatically:
- a new invoice, with a link to view and pay it in the patient portal (for patients with automatic payment on, it says the card will be charged);
- a refund (card refunds made in Stripe);
- a membership renewal (a receipt when paid by card, or an invoice);
- a membership card charge that failed;
- an automatic card payment that failed after the last retry.

Like the existing payment receipt, these give only the invoice number, amounts and dates, never the care. A patient who has switched email notifications off gets none. E-invoicing does not apply: invoices to private patients are B2C, and most medical care is VAT exempt (§ 4 Nr. 14 UStG).

## Every month

1. **Invoice.** Go to Ledger → Overview → **Monthly invoicing** and click **Preview**. Check the list, untick any practice that shouldn't be invoiced this month, then click **Issue these invoices**.
   - Only practices AureonCare bills itself are invoiced. Practices that Stripe bills get their invoices from Stripe.
   - Each invoice is for the plan plus any extra provider places and locations.
   - A practice whose trial ended this month is billed for the remaining days.
   - Plan switches follow the subscription rules: the new price applies from the next month.
   - A practice is never invoiced twice for the same month.
   - To have this done automatically on the 1st, tick the option in Settings.
   - To check next month before the 1st, choose it in **Month** and click **Preview**. Next month can be previewed but not issued until it begins.
2. **Send the invoices.** Issued invoices are emailed automatically, with the PDF and XRechnung attached (see E-invoices above). **Email** on an invoice sends it again. Practice administrators can also see their invoices in their own Settings → Subscription Plans.
3. **Record payments as they arrive.**
   - From an invoice: **Record payment**.
   - From Payments → **Record payment**: the money is applied to the practice's oldest unpaid invoices, and anything extra stays as credit for its next invoice.
4. **Stripe.** You don't need to post Stripe payments and refunds; they appear in the books automatically, in 1010 Stripe balance. When Stripe pays out to the bank, post a journal entry:
   - Dr 1000 Bank, Cr 1010 Stripe balance, for the amount received;
   - Dr 5000 Payment processing fees, Cr 1010 Stripe balance, for Stripe's fees.
5. **Expenses** (hosting, software, and so on): post a journal entry, Dr the expense account, Cr 1000 Bank. You can add accounts under Accounts.
6. **Chase late payers.** Receivables lists each practice's balance by how late its invoices are. Click a practice, then **Print statement**.
7. **Close the month** (Months → **Close**) once it's final. After that, nothing can be posted into it. A Stripe payment that arrives late for a closed month is posted on the first day of the next open month, with a note saying so.

## Fixing mistakes

Nothing is edited or deleted once it's posted; a correction is always a new entry.

| Mistake | What to do |
|---|---|
| Invoice issued in error, nothing paid on it | Open the invoice → **Void** |
| Invoice too high, or a goodwill discount | **Credit note** against the invoice |
| Practice won't pay | Open the invoice → **Write off** (posts to 5100 Bad debts) |
| Payment recorded twice, or the transfer bounced | Payments → **Void**. The invoice it paid opens again. |
| Wrong manual journal | Journal → open the entry → **Reverse**, then post the right one |
| Money refunded to a practice outside Stripe | Credit note, then a journal entry: Dr 1100 Accounts receivable (practice), Cr 1000 Bank |

## Reports

Reports are per currency; choose the currency at the top of the Ledger tab.

- **Profit and loss** for any date range.
- **Balance sheet** and **Trial balance** as of any date. Both show whether they balance.
- **Account ledger:** every line on one account, with a running balance.
- **Journal → Export CSV:** every line, for your accountant's software. Cells that a spreadsheet would read as formulas are made safe.

Earnings appear on the balance sheet as "earlier years" and "this year". There is no year-end closing entry to post. When a year is final, close its months.
