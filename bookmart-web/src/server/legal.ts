import { env } from './env';

/**
 * Privacy policy, terms and help pages, written once and shown by both the website
 * (/privacy, /terms, /delete-account, …) and the mobile app (GET /api/v1/info/<slug>).
 * The text follows the server's real settings (payments, boosts, fees, support email),
 * so it never promises something the service does not do.
 */

export interface InfoSection {
  title: string;
  /** Paragraphs; a paragraph starting with "• " is a bullet point. */
  body: string[];
}
export interface InfoDoc {
  slug: InfoSlug;
  title: string;
  intro: string;
  updated: string;
  kind: 'doc' | 'faq';
  sections: InfoSection[];
}

export const INFO_SLUGS = ['privacy', 'terms', 'delete-account', 'about', 'help', 'faqs'] as const;
export type InfoSlug = (typeof INFO_SLUGS)[number];

/** Date the policy and terms last changed. Update it whenever their meaning changes. */
const UPDATED = '17 December 2026';

function contact(): string {
  const email = env.supportEmail;
  return email
    ? `email us at ${email}`
    : 'contact us through Help & support in the app or on the website';
}

function privacy(): InfoDoc {
  const testPayments = env.storeTestPayments;
  return {
    slug: 'privacy',
    title: 'Privacy policy',
    intro:
      'This policy explains what Bookmart collects, why, who sees it and how you can delete it. It covers the Bookmart mobile app and website, including the Bookmart Store.',
    updated: UPDATED,
    kind: 'doc',
    sections: [
      {
        title: 'Information you give us',
        body: [
          '• Account: your name, email address and password (stored only as a secure hash). If you sign in with Google or Facebook, we receive your name, email and an account ID from that provider.',
          '• Profile (optional): photo, phone number, date of birth, bio, college, city, the location you choose for pickups, and your reading preferences.',
          '• Marketplace: books you list, their photos, condition, price and pickup point; book requests; saved books; the sellers you contact; reviews and reports you send.',
          '• Bookmart Store orders: your cart, orders, delivery addresses and phone number.',
          '• Sellers: store name, owner name, phone, email, business name, GSTIN and PAN (optional), pickup addresses, payout bank account or UPI ID, photos of the books you sell and verification documents such as invoices or proof of ownership.',
        ],
      },
      {
        title: 'Information collected automatically',
        body: [
          '• Location: only when you allow it, to show books near you and to fill in pickup points. You can turn it off in your phone settings at any time; the rest of the app still works.',
          '• Camera and photos: only when you take or choose a photo or scan a barcode. We store only the photos you upload.',
          '• Notifications: a push notification token for your device, so we can tell you about messages, orders and listing reviews.',
          '• Basic technical data that servers record when you use the service (such as request time and errors), kept for security and fixing problems.',
          'We do not use advertising IDs, we do not show third-party ads and we do not sell your personal information.',
        ],
      },
      {
        title: 'Payments',
        body: testPayments
          ? [
              'Online payments run in test mode: no real money is charged and card numbers are only checked, never stored. We keep the last four digits so you can recognise a payment.',
            ]
          : [
              'Bookmart Store orders are paid in cash on delivery. We do not collect or store card numbers, UPI PINs or bank passwords. Seller payout details (bank account or UPI ID) are used only to pay sellers.',
            ],
      },
      {
        title: 'How we use your information',
        body: [
          '• To run your account and show your listings, store and orders.',
          '• To help buyers and sellers reach each other and to deliver store orders.',
          '• To check that listings and sellers are genuine (for example, matching an ISBN and reviewing photos and documents) and to prevent fraud, piracy and abuse.',
          '• To send codes for signing up and resetting your password, and notifications about your activity.',
          '• To pay sellers, keep accounts and meet legal obligations.',
        ],
      },
      {
        title: 'Who can see your information',
        body: [
          '• Other users see your public profile (name, photo, college, city), your listings and your store page. Your email, date of birth, PAN and payout details are never shown to other users.',
          '• When you contact a seller on WhatsApp, the seller sees your WhatsApp details; sellers who list books share their phone number for this purpose.',
          '• When you order from the Bookmart Store, the seller of each book receives your name, phone number and delivery address so they can ship it, and the courier receives what is needed to deliver it.',
          '• Service providers that work for us: cloud hosting and database storage, email delivery, push notifications, Google Maps (to show maps), and book databases (Google Books and Open Library, which receive only the ISBN or title being looked up). They may use the data only to provide their service to us.',
          '• Authorities, when the law requires it, or to protect users and the service from fraud or harm.',
        ],
      },
      {
        title: 'How long we keep it',
        body: [
          'We keep your information while your account is open. When you delete your account we delete your profile, listings, photos, saved books, cart, requests, reviews, notifications, device tokens and seller documents, and close your store.',
          'Records of Bookmart Store orders (items, prices, delivery address and payment method) are kept for up to 8 years because tax and accounting law requires it, without being linked to your account. Reports you sent are kept for safety review without your name. Deleted data may remain in encrypted backups for a short time until they are overwritten.',
        ],
      },
      {
        title: 'Security',
        body: [
          'Data travels over encrypted connections (HTTPS). Passwords are stored as secure hashes. Seller documents are private and can be opened only by the seller and Bookmart reviewers through links that expire after 15 minutes. No system is perfectly secure, so please use a strong password and never share sign-in codes.',
        ],
      },
      {
        title: 'Your choices and rights',
        body: [
          '• See and correct your information in Profile and Store settings.',
          '• Delete your account in the app (Profile → ⋮ menu → Delete account) or on the website at /delete-account.',
          '• Withdraw location, camera or notification permission at any time in your phone settings.',
          `• Ask a question, request a copy of your data or raise a grievance: ${contact()}. We reply within 30 days.`,
        ],
      },
      {
        title: 'Children',
        body: [
          'Bookmart is not meant for children under 13, and we do not knowingly collect their information. Users under 18 should use Bookmart with a parent or guardian’s permission. You must be 18 or older to open a store or to sell in the Bookmart Store.',
        ],
      },
      {
        title: 'Changes to this policy',
        body: [
          'If we change this policy we will update the date above, and tell you in the app before important changes take effect.',
        ],
      },
    ],
  };
}

function terms(): InfoDoc {
  const fee = env.storeSellerFeePercent;
  return {
    slug: 'terms',
    title: 'Terms & conditions',
    intro:
      'These terms are the agreement between you and Bookmart for using the Bookmart app, website and Bookmart Store. By creating an account you accept them.',
    updated: UPDATED,
    kind: 'doc',
    sections: [
      {
        title: 'Your account',
        body: [
          'You must be at least 13 years old to use Bookmart, and 18 or older to open a store. Give accurate details, keep your password private and tell us if you think someone else has used your account. You are responsible for what happens on your account.',
        ],
      },
      {
        title: 'The marketplace',
        body: [
          'In the marketplace, students and readers list books and deal with each other directly, usually on WhatsApp. Bookmart is not a party to these deals: we do not hold money, check books or guarantee that a buyer or seller will complete a deal.',
          'Meet in a safe public place, check the book before paying, and never pay in advance to someone you have not met. Report anything suspicious.',
        ],
      },
      {
        title: 'The Bookmart Store',
        body: [
          'In the Bookmart Store you buy books from Bookmart and from verified sellers. Each product page shows who sells the book, whether it is new or used, and its condition.',
          '• Prices include taxes. Delivery charges, if any, are shown before you place the order.',
          `• Payment: ${env.storeTestPayments ? 'online payments run in test mode and no real money is charged; cash on delivery is also available.' : 'cash on delivery, for orders up to ₹5,000.'}`,
          '• You can cancel an order until it ships. A seller who cannot fulfil an order cancels it and you are not charged for those items.',
          '• If a book arrives damaged, incomplete or different from its description, contact us within 7 days of delivery with photos and we will arrange a replacement or refund where the claim is valid.',
        ],
      },
      {
        title: 'Selling books',
        body: [
          'When you list a book you confirm that:',
          '• the book is genuine and legally obtained — no pirated, photocopied, printed-from-PDF or counterfeit copies;',
          '• the photos show the actual copy you are selling, and the title, edition, condition and defects are described honestly;',
          '• you have the quantity you list and will ship store orders within the dispatch time you chose.',
          'Store listings may be reviewed before they go live, and changes to a book’s identity, edition or condition are checked again. We may ask for invoices or proof of ownership, and may refuse, remove or pause listings that break these terms.',
          fee > 0
            ? `Bookmart keeps a ${fee}% fee on each store sale. Payouts are made to the bank account or UPI ID in your store settings after the return window ends.`
            : 'Bookmart does not charge sellers a fee at present; if this changes we will tell you before it applies. Payouts are made to the bank account or UPI ID in your store settings after the return window ends.',
        ],
      },
      {
        title: 'Things you must not do',
        body: [
          '• Sell prohibited, stolen, pirated or illegal items, or anything other than books and closely related study material.',
          '• Post misleading listings, fake reviews or fake orders, or try to move store buyers to deals outside Bookmart.',
          '• Harass, threaten or scam other users, or share their personal information.',
          '• Copy, scrape, overload or try to break into the service.',
        ],
      },
      {
        title: 'Your content',
        body: [
          'You keep ownership of the photos and text you post. You allow Bookmart to display them in the app and website, and to use them to promote your listings, while they are online. Do not post content you do not have the right to share.',
        ],
      },
      {
        title: 'Suspension and closing your account',
        body: [
          'We may limit, suspend or close accounts and stores that break these terms or put other users at risk, and will tell you why unless the law or safety prevents it. You can delete your account at any time from Profile or at /delete-account, after any orders in progress are finished.',
        ],
      },
      {
        title: 'Liability',
        body: [
          'We work to keep Bookmart available and accurate, but the service is provided “as is”. To the extent the law allows, Bookmart is not responsible for deals between users, for indirect losses, or for more than the amount you paid Bookmart for the order concerned. Nothing in these terms limits rights you have under consumer protection law.',
        ],
      },
      {
        title: 'Law and disputes',
        body: [
          `These terms are governed by the laws of India. If you have a complaint, ${contact()} and we will try to resolve it within 30 days. Courts in India have jurisdiction over any dispute.`,
        ],
      },
      {
        title: 'Changes',
        body: [
          'We may update these terms. We will change the date above and, for important changes, tell you in the app before they apply. Continuing to use Bookmart after that means you accept the new terms.',
        ],
      },
    ],
  };
}

function deleteAccount(): InfoDoc {
  return {
    slug: 'delete-account',
    title: 'Delete your Bookmart account',
    intro:
      'You can delete your Bookmart account and personal data at any time, from the app or this website.',
    updated: UPDATED,
    kind: 'doc',
    sections: [
      {
        title: 'In the Bookmart app',
        body: [
          '1. Open the Profile tab.',
          '2. Tap the ⋮ menu at the top right and choose Delete account.',
          '3. Type DELETE (and your password if you sign in with email) and confirm.',
        ],
      },
      {
        title: 'On the website',
        body: [
          'Sign in, then use the Delete my account button on this page. If you cannot sign in, ' +
            `${contact()} from the email address on your account and we will delete it within 30 days.`,
        ],
      },
      {
        title: 'What is deleted',
        body: [
          'Your profile and photo, listings and their photos, saved books, cart, book requests, reviews, notifications, device tokens, and — if you sell in the Bookmart Store — your store details, payout details and verification documents. Your store is closed and its offers are removed.',
        ],
      },
      {
        title: 'What is kept',
        body: [
          'Records of Bookmart Store orders are kept for up to 8 years, without your account, because tax and accounting law requires it. Reports you sent are kept for safety review without your name. Encrypted backups are overwritten within a short time.',
          'Orders that are still on their way must be delivered or cancelled before the account can be deleted.',
        ],
      },
    ],
  };
}

function about(): InfoDoc {
  return {
    slug: 'about',
    title: 'About Bookmart',
    intro:
      'Your campus library companion — a marketplace for pre-loved books and a store for new ones.',
    updated: UPDATED,
    kind: 'doc',
    sections: [
      {
        title: 'Why we built it',
        body: [
          'Every semester students buy expensive textbooks they need for only a few months, while last year’s copies gather dust. Bookmart connects the two, so books keep moving and everyone saves.',
        ],
      },
      {
        title: 'Marketplace',
        body: [
          'Browse books near you on a map, search by title, author, category or condition, save favourites, request books you can’t find, and sell your own in a few steps. Buyers and sellers deal directly.',
        ],
      },
      {
        title: 'Bookmart Store',
        body: [
          'Order new and verified pre-owned books delivered to your door. Books come from Bookmart and from verified sellers, and every listing is checked for genuine copies and honest condition.',
        ],
      },
    ],
  };
}

function help(): InfoDoc {
  return {
    slug: 'help',
    title: 'Help & support',
    intro: 'Guides for the most common tasks on Bookmart.',
    updated: UPDATED,
    kind: 'doc',
    sections: [
      {
        title: 'Getting started',
        body: [
          'Create an account with your email and enter the 4-digit code we send you. Add a phone number in Edit profile — buyers contact marketplace sellers on WhatsApp, so listings without a number can’t be contacted.',
        ],
      },
      {
        title: 'Selling in the marketplace',
        body: [
          'Tap Sell, find the book, add clear photos, set the condition, price and pickup point. In My listings you can edit a listing, mark it sold or delete it.',
        ],
      },
      {
        title: 'Bookmart Store orders',
        body: [
          'Track an order from Store → Orders. You can cancel until it ships. If a book arrives damaged or not as described, contact us within 7 days of delivery with photos.',
        ],
      },
      {
        title: 'Selling in the Bookmart Store',
        body: [
          'Switch to the Store, open Account and tap Become a seller. Add books one by one or in bulk with our Excel template. Listings are checked before they go live; the Verification centre shows anything we need from you.',
        ],
      },
      {
        title: 'Account & safety',
        body: [
          'Forgot your password? Use Reset password on the sign-in screen — we email a 4-digit code that expires after 5 minutes. Report suspicious listings or users from their page, and never pay in advance to someone you haven’t met.',
        ],
      },
      {
        title: 'Contact us',
        body: [`Still stuck? ${contact().replace(/^./, (c) => c.toUpperCase())}.`],
      },
    ],
  };
}

function faqs(): InfoDoc {
  const items: [string, string][] = [
    [
      'How do I buy from the marketplace?',
      'Open a listing and tap Contact seller on WhatsApp. You agree on the price and pickup directly with the seller.',
    ],
    [
      'How is the Bookmart Store different?',
      'Store orders are delivered to you. Books come from Bookmart and verified sellers, and listings are checked for genuine copies and honest condition.',
    ],
    [
      'How do I pay for store orders?',
      env.storeTestPayments
        ? 'Online payments are in test mode (no real money is charged). Cash on delivery is also available.'
        : 'Cash on delivery, for orders up to ₹5,000. Online payment is coming soon.',
    ],
    [
      'Does Bookmart take a commission?',
      env.storeSellerFeePercent > 0
        ? `Not in the marketplace — buyers and sellers deal directly. In the Bookmart Store, sellers pay a ${env.storeSellerFeePercent}% fee on each sale.`
        : 'No. Marketplace buyers and sellers deal directly, and store sellers currently pay no fee.',
    ],
    [
      'Why do sellers need several photos?',
      'Clear photos of the cover, back, pages and any damage let buyers judge the condition, and help us confirm the book is genuine.',
    ],
    [
      'How are books near me found?',
      'When you allow location access we show listings within the distance you choose. You can turn location off at any time.',
    ],
    [
      'I can’t find the book I need.',
      'Post a book request with your budget. Sellers who have it can reach out, and in the Store we tell you when it becomes available.',
    ],
    [
      'How do I report a listing or user?',
      'Use Report on the listing or the user’s profile. We review every report.',
    ],
    [
      'How do I delete my account?',
      'Profile → ⋮ menu → Delete account, or visit /delete-account on our website.',
    ],
  ];
  if (env.boostsEnabled)
    items.splice(4, 0, [
      'What does boosting do?',
      'A boosted listing appears in the Featured row and carries a Featured badge for the length of the plan you choose.',
    ]);
  return {
    slug: 'faqs',
    title: 'FAQs',
    intro: 'Quick answers about buying and selling on Bookmart.',
    updated: UPDATED,
    kind: 'faq',
    sections: items.map(([title, answer]) => ({ title, body: [answer] })),
  };
}

const BUILDERS: Record<InfoSlug, () => InfoDoc> = {
  privacy,
  terms,
  'delete-account': deleteAccount,
  about,
  help,
  faqs,
};

export function infoDoc(slug: string): InfoDoc | null {
  return (INFO_SLUGS as readonly string[]).includes(slug) ? BUILDERS[slug as InfoSlug]() : null;
}
