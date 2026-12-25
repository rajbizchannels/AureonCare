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
3. **Opening balances (optional).** If you already have balances, post one manual journal against **3000 Owner's equity**, dated the day before you start. For example, money in the bank: Dr 1000 Bank, Cr 3000 Owner's equity.

## Every month

1. **Invoice.** Go to Ledger → Overview → **Monthly invoicing** and click **Preview**. Check the list, untick any practice that shouldn't be invoiced this month, then click **Issue these invoices**.
   - Only practices AureonCare bills itself are invoiced. Practices that Stripe bills get their invoices from Stripe.
   - Each invoice is for the plan plus any extra provider places and locations.
   - A practice whose trial ended this month is billed for the remaining days.
   - Plan switches follow the subscription rules: the new price applies from the next month.
   - A practice is never invoiced twice for the same month.
   - To have this done automatically on the 1st, tick the option in Settings.
2. **Send the invoices.** Open each invoice, use the browser's Print command to save it as a PDF, and email it to the practice. Practice administrators can also see their invoices in their own Settings → Subscription Plans.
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
