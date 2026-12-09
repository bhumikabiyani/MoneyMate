// Unit tests for the inbox notification parser (pure module, no RN needed).
// Run: node scripts/inboxParse.test.mjs
import { parseEventToExpense, base64UrlToUtf8, htmlToText } from '../src/services/inboxParse.ts';

const SMS = 'com.google.android.apps.messaging';
const GPAY = 'com.google.android.apps.nbu.paisa.user';
const PHONEPE = 'com.phonepe.app';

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
    name: 'AU Bank credit card email (sample)',
    pkg: 'gmail',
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
    name: 'HSBC card "was used for" phrasing',
    pkg: 'gmail',
    title: 'Transaction Alert - HSBC Credit Card',
    text: 'Dear Customer, your HSBC Visa Credit Card ending with 1234 was used for INR 1,299.00 on 10-10-2026 at AMAZON SELLER SERVICES.',
    expect: { amount: 1299, payee: 'AMAZON SELLER SERVICES' },
  },
  {
    name: 'HSBC email sample (RJ 19 FOODS LLP)',
    pkg: 'com.google.android.gm',
    title: 'Credit Card Transaction Alert',
    text: "Dear Customer, We're writing to confirm that your HSBC Credit Card xx2222 was used for a transaction of INR 839.00 at RJ 19 FOODS LLP on 18/10/26. Available limit: INR 74686.58 Amount due: INR 25313.42. If you did not make this transaction, please contact us promptly using the details available at: https://www.hsbc.bank.in/help/contact/ Regards, HSBC India",
    expect: { amount: 839, payee: 'RJ 19 FOODS LLP' },
  },
  {
    name: 'Pure EMI promo without debit verb is skipped',
    text: 'Great news! Convert your transaction of INR 2000 & above into small EMIs. T&C apply.',
    expect: null,
  },
];

// --- decoding utils ---
const u1 = base64UrlToUtf8('4oK5'); // U+20B9 rupee sign
console.log(`${u1 === '₹' ? 'PASS' : (failures++, 'FAIL')}  base64UrlToUtf8 decodes ₹  -> '${u1}'`);
const u2 = base64UrlToUtf8('SW5jb21lIHRyYW5zZmVy'); // "Income transfer"
console.log(`${u2 === 'Income transfer' ? 'PASS' : (failures++, 'FAIL')}  base64UrlToUtf8 decodes ascii -> '${u2}'`);
const h1 = htmlToText('<p>Rs&nbsp;5.00 spent at <b>ZEPTO</b> on 10-10</p>');
console.log(`${/Rs 5.00 spent at ZEPTO/.test(h1) ? 'PASS' : (failures++, 'FAIL')}  htmlToText strips tags/entities -> '${h1}'`);

for (const c of cases) {
  const got = parseEventToExpense(evt(c.text, c.pkg ?? SMS));
  let ok;
  if (c.expect === null) {
    ok = got === null;
  } else {
    ok =
      got !== null &&
      got.amount === c.expect.amount &&
      (c.expect.payee === undefined || got.payee === c.expect.payee);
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
