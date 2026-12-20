// Unit tests for the inbox notification parser (pure module, no RN needed).
// Run: node scripts/inboxParse.test.mjs
import { parseEventToExpense } from '../src/services/inboxParse.ts';

const SMS = 'com.google.android.apps.messaging';
const GPAY = 'com.google.android.apps.nbu.paisa.user';
const PHONEPE = 'com.phonepe.app';
const GMAIL_APP = 'com.google.android.gm'; // bank alert emails, captured from the Gmail notification preview
const LEGACY_GMAIL_API = 'gmail'; // source of items queued by the removed Gmail API sync

let failures = 0;

function evt(text, pkg = SMS, title = 'VK-ICICIB-S') {
  return { key: 'k', packageName: pkg, title, text, postTime: Date.now() };
}

// expected: {amount, payee(optional contains-check)} or null (must be ignored)
const cases = [
  {
    name: 'ICICI debit with payee-credited phrasing',
    text: 'ICICI Bank Acct XX498 debited for Rs 5.00 on 10-Oct-26; JOHN DOE credited. UPI:123456789012. Call 18002662 for dispute. SMS BLOCK 498 to 9215676766.',
    expect: { amount: 5, payee: 'JOHN DOE' },
  },
  {
    name: 'ICICI credit (incoming) is skipped',
    text: 'ICICI Bank Acct XX498 credited with Rs 1,000.00 on 10-Oct-26. Info: NEFT from COMPANY.',
    expect: null,
  },
  {
    name: 'GPay payment',
    text: 'Paid ₹40 to ZEPTO',
    pkg: GPAY,
    expect: { amount: 40, payee: 'ZEPTO' },
  },
  {
    name: 'PhonePe payment with candlestick suffix',
    text: '₹129.00 paid to A2B via UPI',
    pkg: PHONEPE,
    expect: { amount: 129, payee: 'A2B' },
  },
  {
    name: 'HDFC Sent ... To format',
    text: 'Sent Rs.99.00 From HDFC Bank A/C x0917 To SWIGGY On 10/10/26 Ref 123456',
    expect: { amount: 99, payee: 'SWIGGY' },
  },
  {
    name: 'Amount with thousands separator',
    text: 'Your A/c X1234 debited by Rs 1,250.00 towards AMAZON PAY on 10-10-26',
    expect: { amount: 1250, payee: 'AMAZON PAY' },
  },
  {
    name: 'Failed transaction is skipped',
    text: 'Transaction of ₹40.00 to ZEPTO has failed. No money debited.',
    expect: null,
  },
  {
    name: 'Paytm payment',
    text: '₹25 paid to Chai Point successfully.',
    expect: { amount: 25, payee: 'Chai Point' },
  },
  {
    name: 'Promotional notification with no transaction',
    text: 'Get exciting cashback offers on your next UPI payment!',
    expect: null,
  },
  {
    name: 'Dispute phone number is not captured as payee',
    text: 'Acct XX498 DEBITED with Rs 200.00 on 10-Oct-26; RAMESH credited. SMS BLOCK 498 to 9215676766.',
    expect: { amount: 200, payee: 'RAMESH' },
  },
  {
    name: 'AU Bank credit card email via Gmail notification preview',
    pkg: GMAIL_APP,
    source: 'Gmail',
    title: 'AU Bank Credit Card Transaction Alert',
    text: 'Dear Customer, Namaskar! INR 774.00 were spent on your AU Bank Credit Card xx1111 at UPI/FLIPKART PAYMENTS on 10-10-2026 at 03:57:54 pm. Click to know the available balance https://app.aubank.in/xxxx If the transaction was not done by you, please call 180012001500',
    expect: { amount: 774, payee: 'UPI/FLIPKART PAYMENTS' },
  },
  {
    name: 'Card-spend "at <timestamp>" is not a payee',
    text: 'INR 500.00 were spent on card xx1234 at 03:57:54 on 10-10-2026.',
    expect: { amount: 500, payee: 'UPI Payment' },
  },
  {
    name: 'HSBC card "was used for" phrasing (legacy Gmail-API queue item)',
    pkg: LEGACY_GMAIL_API,
    source: 'Gmail',
    title: 'Transaction Alert - HSBC Credit Card',
    text: 'Dear Customer, your HSBC Visa Credit Card ending with 1234 was used for INR 1,299.00 on 10-10-2026 at AMAZON SELLER SERVICES.',
    expect: { amount: 1299, payee: 'AMAZON SELLER SERVICES' },
  },
  {
    name: 'HSBC email sample (RJ 19 FOODS LLP)',
    pkg: GMAIL_APP,
    source: 'Gmail',
    title: 'Credit Card Transaction Alert',
    text: "Dear Customer, We're writing to confirm that your HSBC Credit Card xx2222 was used for a transaction of INR 839.00 at RJ 19 FOODS LLP on 18/10/26. Available limit: INR 74686.58 Amount due: INR 25313.42. If you did not make this transaction, please contact us promptly using the details available at: https://www.hsbc.bank.in/help/contact/ Regards, HSBC India",
    expect: { amount: 839, payee: 'RJ 19 FOODS LLP' },
  },
  {
    name: 'Pure EMI promo without debit verb is skipped',
    text: 'Great news! Convert your transaction of INR 2000 & above into small EMIs. T&C apply.',
    expect: null,
  },
  // #43: the balance must not be taken as the amount, whichever comes first
  {
    name: 'Balance before the debit amount (UI-39a)',
    text: 'Available balance INR 803.00. Your A/c XX1234 has been debited by INR 54.19 towards SWIGGY on 20-12-26.',
    expect: { amount: 54.19, payee: 'SWIGGY' },
  },
  {
    name: 'Balance after the debit amount',
    text: 'Your A/c XX1234 has been debited by INR 54.19 towards SWIGGY on 20-12-26. Available balance INR 803.00.',
    expect: { amount: 54.19, payee: 'SWIGGY' },
  },
  {
    name: 'Avl Bal with a date before the amount',
    text: 'Avl Bal as on 20-12-26: Rs 803.00. Rs 54.19 debited from A/c XX1234 to ZOMATO.',
    expect: { amount: 54.19, payee: 'ZOMATO' },
  },
  {
    name: 'Amount followed by "is your available balance"',
    text: 'INR 803.00 is your available balance after INR 54.19 was spent on card xx1234 at ZEPTO on 20-12-26.',
    expect: { amount: 54.19, payee: 'ZEPTO' },
  },
  {
    name: 'Only a balance and no payment amount is skipped',
    text: 'Payment reminder: Avl Bal Rs 803.00 in A/c XX1234.',
    expect: null,
  },
  // #43: OTP messages never create a draft, even when they mention a purchase
  {
    name: 'OTP naming a purchase, code last (UI-39b)',
    text: 'OTP for purchase of INR 4,000.00 at AMAZON on your ICICI Bank Credit Card XX5678 is 739201. Do not share it with anyone.',
    expect: null,
  },
  {
    name: 'OTP naming a purchase, code first',
    text: '482913 is the OTP for your purchase of INR 4,000.00 at FLIPKART on HDFC Bank Card xx1234. Valid for 5 mins.',
    expect: null,
  },
  {
    name: 'OTP with "use OTP <code>" phrasing',
    text: 'Use OTP 123456 to complete your payment of Rs. 4000 to MYNTRA. Never share it.',
    expect: null,
  },
  {
    name: 'One-time password without a code in the text',
    text: 'One-time password sent for your purchase of INR 4,000 at AMAZON. Do not share it.',
    expect: null,
  },
  {
    name: 'Real debit with a "never share your OTP" footer still parses',
    text: 'Rs 500.00 debited from A/c XX1234 to ZOMATO on 20-12-26. Never share your OTP or PIN with anyone.',
    expect: { amount: 500, payee: 'ZOMATO' },
  },
  // Review of #47: "due" and "outstanding" amounts are often the payment itself
  {
    name: 'EMI due that was debited, with a balance after it',
    text: 'Your EMI due of Rs 5000 has been debited from A/c XX1234 on 20-12-26. Avl Bal Rs 803.00',
    expect: { amount: 5000 },
  },
  {
    name: 'Amount due that was debited',
    text: 'Amount due Rs 5000 debited from A/c XX1234 towards HDFC Card.',
    expect: { amount: 5000 },
  },
  {
    name: 'Outstanding that was paid',
    text: 'You have paid your outstanding of Rs 1200 to AIRTEL.',
    expect: { amount: 1200, payee: 'AIRTEL' },
  },
  {
    name: 'Bill due that was paid',
    text: 'Payment of your bill due Rs 5000 was paid to BESCOM.',
    expect: { amount: 5000, payee: 'BESCOM' },
  },
  // Review of #47: OTPs that say the money *will be* taken
  {
    name: 'OTP with "will be charged"',
    text: 'OTP for payment of INR 4,000 at AMAZON is 739201. Your card will be charged. Do not share.',
    expect: null,
  },
  {
    name: 'OTP with "will be debited" and the code after a colon',
    text: 'INR 4,000 will be debited from A/c XX12 at AMAZON. OTP for this transaction: 739201',
    expect: null,
  },
  {
    name: 'SECRET OTP with "will be charged on use"',
    text: '739201 is SECRET OTP for purchase of INR 4,000 at AMAZON. Card will be charged on use.',
    expect: null,
  },
  {
    name: 'OTP with "to be paid"',
    text: 'Your OTP for txn of Rs 4000 to be paid to AMAZON is 739201',
    expect: null,
  },
  // Review of #47: balance wording separated from its amount
  {
    name: 'Available balance in A/c ... is INR 803.00',
    text: 'Available balance in A/c XX1234 is INR 803.00. INR 54.19 debited to SWIGGY.',
    expect: { amount: 54.19 },
  },
  {
    name: 'Avl Bal in your account XX1234: Rs 803.00',
    text: 'Avl Bal in your account XX1234: Rs 803.00. Rs 54.19 debited to SWIGGY.',
    expect: { amount: 54.19 },
  },
  {
    name: 'Avl Bal after txn Rs 803.00',
    text: 'Avl Bal after txn Rs 803.00. Rs 54.19 paid to SWIGGY.',
    expect: { amount: 54.19 },
  },
  {
    name: 'Bal as on <date> <time> is INR 803.00',
    text: 'Bal as on 20-12-26 10:33 is INR 803.00. INR 54.19 debited to SWIGGY',
    expect: { amount: 54.19 },
  },
  {
    name: '"Bal." abbreviation does not end the balance clause',
    text: 'Avl Bal. Rs 803.00. Rs 54.19 debited to SWIGGY.',
    expect: { amount: 54.19 },
  },
  // Second review of #47: a due amount that was paid beats any later amount
  {
    name: 'Bill due that was paid, then a cashback amount',
    text: 'You have paid your bill due of Rs 1200 to AIRTEL. You earned Rs 50 cashback.',
    expect: { amount: 1200 },
  },
  {
    name: 'EMI due that was debited, then a late fee warning',
    text: 'EMI due of Rs 5000 has been debited from A/c XX1234. Late fee of Rs 500 will apply if unpaid.',
    expect: { amount: 5000 },
  },
  // Second review of #47: charges that mention a balance are payments
  {
    name: 'Minimum balance charge',
    text: 'Minimum balance charge of Rs 250 debited from A/c XX1234 on 20-12-26.',
    expect: { amount: 250 },
  },
  {
    name: 'Penalty for low balance',
    text: 'Penalty for low balance Rs 250 has been debited from A/c XX1234.',
    expect: { amount: 250 },
  },
  {
    name: 'Min bal charges, then the balance',
    text: 'Non maintenance of min bal charges Rs 295 debited from your A/c XX12. Avl Bal Rs 803',
    expect: { amount: 295 },
  },
  // Second review of #47: nothing has moved yet
  {
    name: 'Upcoming autopay debit',
    text: 'Rs 499 will be debited from A/c XX12 on 22-12-26 for NETFLIX autopay.',
    expect: null,
  },
  {
    name: 'Payment reminder with a total due',
    text: 'Payment reminder: total due Rs 5000 by 25-12-26.',
    expect: null,
  },
  {
    name: 'A reminder that also confirms an earlier debit still parses',
    text: 'Rs 499 debited from A/c XX12 for NETFLIX. Your next payment of Rs 499 will be debited on 22-01-27.',
    expect: { amount: 499, payee: undefined },
  },
  // Third review of #47: a reminder only rules out an amount in its own sentence
  {
    name: 'Payment successful, next bill due later',
    text: 'Payment of Rs 500 to AIRTEL successful. Next bill due on 05-01-27.',
    expect: { amount: 500 },
  },
  {
    name: 'Payment is successful, next bill is due',
    text: 'Payment of Rs 1,200 to BESCOM is successful. Your next bill is due on 20-01-27.',
    expect: { amount: 1200 },
  },
  {
    name: 'Card purchase, then a payment due date',
    text: 'Purchase of INR 2,500 at AMAZON on your HDFC Credit Card XX12. Payment due date 05-01-27.',
    expect: { amount: 2500 },
  },
  {
    name: 'Card purchase, then bill due by',
    text: 'Purchase of INR 2,500 at AMAZON on card XX12. Bill due by 05-01-27.',
    expect: { amount: 2500 },
  },
  {
    name: 'Bill due on a date, paid successfully in the same sentence',
    text: 'Payment of Rs 5000 towards your credit card bill due on 20-12-26 was successful.',
    expect: { amount: 5000 },
  },
  {
    name: 'EMI due on a date, successful in the same sentence',
    text: 'EMI payment of Rs 5000 due on 20-12-26 successful.',
    expect: { amount: 5000 },
  },
  {
    name: 'UPI payment completed, then an unrelated reminder',
    text: 'UPI payment of Rs 300 to ZOMATO completed. Reminder: rate your order.',
    expect: { amount: 300 },
  },
  {
    name: 'SIP payment successful, next instalment will be debited',
    text: 'Your SIP payment of Rs 1000 to GROWW is successful. Next instalment will be debited on 20-01-27.',
    expect: { amount: 1000 },
  },
  {
    name: 'Purchase approved, amount charged in the next bill',
    text: 'Txn of Rs 450 at SWIGGY, purchase approved. Amount will be charged in your next bill.',
    expect: { amount: 450 },
  },
  {
    name: 'Avl Bal after charges is still a balance',
    text: 'Avl Bal after charges Rs 803.00. Rs 54.19 debited to SWIGGY.',
    expect: { amount: 54.19 },
  },
];

for (const c of cases) {
  const got = parseEventToExpense(evt(c.text, c.pkg ?? SMS));
  let ok;
  if (c.expect === null) {
    ok = got === null;
  } else {
    ok =
      got !== null &&
      got.amount === c.expect.amount &&
      (c.expect.payee === undefined || got.payee === c.expect.payee) &&
      (c.source === undefined || got.source === c.source);
  }
  if (ok) {
    console.log(`PASS  ${c.name}`);
  } else {
    failures++;
    console.log(`FAIL  ${c.name}`);
    console.log(`      expected: ${JSON.stringify(c.expect)}`);
    console.log(`      got:      ${JSON.stringify(got)}`);
  }
}

console.log(`\n${cases.length - failures}/${cases.length} passing`);
process.exit(failures ? 1 : 0);
