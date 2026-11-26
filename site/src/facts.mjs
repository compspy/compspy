// The single source of truth for what compspy is, does and costs.
//
// Used by scripts/site-build.mjs for the structured data (JSON-LD), /llms.txt, /llms-full.txt and the
// Markdown copies of the pages, and by test/site-seo.test.ts to check that the visible pages say the same.
// When a price, limit or feature changes: edit it here, edit the page templates, run `npm run site:build`.
// The test fails if a page still shows a price that is not listed here.
//
// Rules: only what compspy does today goes under `live`. Built-but-off or future work goes under
// `planned`. No reviews, ratings, customer counts or awards: there are none yet.

export const UPDATED = '2026-11-26';

export const BRAND = {
  name: 'compspy',
  alternateName: 'CompSpy',
  url: 'https://compspy.com/',
  legalName: { bg: 'MJ Finance ЕООД', en: 'MJ Finance EOOD' },
  eik: '209018603',
  address: {
    street: { bg: 'ул. Адам Мицкевич 5, ап. 12', en: '5 Adam Mitskevich St, apt 12' },
    locality: { bg: 'Бургас', en: 'Burgas' },
    country: 'BG',
  },
  email: 'hello@compspy.com',
  // Public profiles that belong to compspy. Add Facebook, LinkedIn and the Google Business Profile link here
  // once Ross confirms the exact URLs.
  sameAs: ['https://www.instagram.com/compspy_bg/'],
  logo: 'https://compspy.com/logo.png',
};

export const DEFINITION = {
  bg: 'compspy е онлайн услуга за следене на конкурентите за онлайн бизнеси и маркетинг агенции в България. Проверява всеки ден публичните сайтове на конкурентите за промени в цените, промоции, наличност и нови или премахнати продукти, следи рекламите им във Facebook и Instagram, сигнализира при промяна и изпраща седмичен доклад на български с предложения по прости правила.',
  en: 'compspy is an online competitor monitoring service for online businesses and marketing agencies in Bulgaria. Every day it checks competitors’ public websites for price changes, promotions, stock and new or removed products, tracks their Facebook and Instagram ads, alerts you to changes and sends a weekly report in Bulgarian with rule-based suggestions.',
};

export const CATEGORY = {
  bg: 'Софтуер за следене на конкурентите (следене на цени, промоции и реклами на конкурентите)',
  en: 'Competitor monitoring software (competitor price, promotion and ad tracking)',
};

export const AUDIENCE = {
  bg: ['Онлайн бизнеси в България (Shopify, WooCommerce, CloudCart, OpenCart или собствен сайт)', 'Бизнеси със сайт и конкуренти онлайн', 'Маркетинг и дигитални агенции с клиенти в България'],
  en: ['Online businesses in Bulgaria (Shopify, WooCommerce, CloudCart, OpenCart or a custom site)', 'Businesses with a website and competitors online', 'Marketing and digital agencies with clients in Bulgaria'],
};

export const MARKETS = {
  countries: { bg: ['България'], en: ['Bulgaria'] },
  siteLanguages: ['bg', 'en'],
  reportLanguage: { bg: 'български', en: 'Bulgarian' },
  currency: 'EUR',
};

/** What compspy does today. */
export const FEATURES = {
  live: {
    bg: [
      'Цени на конкурентите всеки ден: намаления, поскъпвания, начало и край на разпродажби (движения под 1% се пропускат)',
      'Наличност: изчерпани и отново налични продукти',
      'Нови и премахнати продукти, с цената',
      'Промени на началната страница: заглавия, промоции и послания като „-20%“ или „безплатна доставка“',
      'Реклами във Facebook и Instagram от публичната библиотека с реклами на Meta: нови и спрени реклами и какво обещават',
      'Седмичен доклад на български с предложения по прости правила, с източник за всеки факт',
      'AI оценка от 0 до 100: колко лесно ChatGPT, Gemini, Claude и Perplexity могат да прочетат вашия сайт и тези на конкурентите (безплатно, в проверката)',
      'В платените планове: подробна AI проверка, какво да поправите първо, известие, ако AI настройката спре да работи, и AI поправки с една стъпка: структурирани данни, llms.txt и редове за robots.txt от фактите, които потвърдите; добавка за WordPress и WooCommerce и разширение за OpenCart, които ги слагат и обновяват всеки ден, без да пипат robots.txt или ваш llms.txt, или код и файл за другите сайтове',
      'Табло в уеб приложение, което се инсталира на телефона',
      'Spy Plus: проверка два пъти дневно и сигнал по имейл и в телефона още същия ден',
      'Spy Plus: сравнение на вашите цени с техните, продукт по продукт (сдвояване по име, което вие потвърждавате)',
      'Agency: отделен доклад за всеки клиент, с логото и цветовете на агенцията, PDF',
    ],
    en: [
      'Competitor prices every day: price cuts, rises, sales starting and ending (moves under 1% are skipped)',
      'Stock: sold-out and back-in-stock products',
      'New and removed products, with their price',
      'Homepage changes: headlines, promotions and offer messages such as “-20%” or “free delivery”',
      'Facebook and Instagram ads from Meta’s public Ad Library: new and stopped ads and what they promise',
      'Weekly report in Bulgarian with rule-based suggestions, each fact with its source',
      'AI score from 0 to 100: how easily ChatGPT, Gemini, Claude and Perplexity can read your website and your competitors’ (free, in the check)',
      'On paid plans: the full AI check, what to fix first, an alert if the AI setup stops working, and one-step AI fixes: structured data, llms.txt and robots.txt lines from the facts you confirm; a WordPress and WooCommerce plugin and an OpenCart extension that add them and update them daily without touching robots.txt or an llms.txt of yours, or code and a file for other sites',
      'Dashboard in a web app that installs on your phone',
      'Spy Plus: checks twice a day and same-day email and phone alerts',
      'Spy Plus: your prices against theirs, product by product (paired by name, which you confirm)',
      'Agency: a separate report for each client, in the agency’s logo and colours, as PDF',
    ],
  },
  planned: {
    bg: ['Отзиви в Google веднъж седмично (готово в системата, включва се скоро)', 'Предложения за нови конкуренти около вас от Google Maps (Spy Plus, с отзивите)', 'Плащане с карта в приложението', 'Приложение за Shopify за AI поправките', 'Всяка седмица: какво отговарят ChatGPT, Gemini, Claude и Perplexity на въпросите на клиентите ви и кого препоръчват (Spy Plus, Agency и плановете CompSpy AI)'],
    en: ['Google reviews, weekly (built, switching on soon)', 'Suggested new rivals near you from Google Maps (Spy Plus, with reviews)', 'Card payments in the app', 'Shopify app for the AI fixes', 'Weekly: what ChatGPT, Gemini, Claude and Perplexity answer to your customers’ questions and whom they recommend (Spy Plus, Agency and the CompSpy AI plans)'],
  },
  not: {
    bg: ['Не променя цените ви автоматично и не се свързва с вашия сайт', 'Не оценява трафика или продажбите на конкурентите', 'Не използва изкуствен интелект за предложенията', 'Не влиза в акаунти и не заобикаля блокировки'],
    en: ['Does not change your prices automatically and does not connect to your website', 'Does not estimate competitors’ traffic or sales', 'Does not use artificial intelligence for its suggestions', 'Does not log into accounts or get around blocks'],
  },
};

export const DATA_SOURCES = {
  bg: ['Публични продуктови списъци на Shopify и WooCommerce', 'Карта на сайта и публични продуктови страници (CloudCart, OpenCart, собствени сайтове)', 'Библиотеката с реклами на Meta (рекламите, показвани в ЕС, са публични по Закона за цифровите услуги)', 'Публични профили в Google (за отзивите, когато се включат)'],
  en: ['Public Shopify and WooCommerce product feeds', 'Sitemaps and public product pages (CloudCart, OpenCart, custom sites)', 'Meta Ad Library (ads shown in the EU are public under the Digital Services Act)', 'Public Google business profiles (for reviews, once switched on)'],
};

/**
 * Plans. Prices are per month in euro and include VAT. `yearly` = 12 months for the price of 10.
 * The visible pricing on the pages must use these same numbers.
 */
export const PLANS = [
  {
    id: 'spy', name: 'Spy', monthly: 39, yearly: 390,
    competitors: 5, products: 200, checksPerDay: 1, sameDayAlerts: false,
    for: { bg: 'За бизнес с няколко основни конкурента', en: 'For a business with a few main competitors' },
    includes: {
      bg: ['1 ваш сайт и до 5 конкурента', 'До 200 продукта на сайт', 'Проверка веднъж дневно, сутрин', 'Реклами в Meta при всяка проверка', 'Табло и седмичен доклад с предложения', 'AI видимост: подробна проверка, поправки, добавки и известие, ако AI настройката спре да работи'],
      en: ['1 site of yours and up to 5 competitors', 'Up to 200 products per site', 'Checked once a day, in the morning', 'Meta ads with every check', 'Dashboard and weekly report with suggestions', 'AI visibility: the full check, fixes, plugins and an alert if the AI setup stops working'],
    },
  },
  {
    id: 'spy-plus', name: 'Spy Plus', monthly: 89, yearly: 890,
    competitors: 15, products: 2000, checksPerDay: 2, sameDayAlerts: true,
    for: { bg: 'За бизнес с по-голяма конкуренция', en: 'For a business with more competition' },
    includes: {
      bg: ['1 ваш сайт и до 15 конкурента', 'До 2000 продукта на сайт', 'Проверка два пъти дневно', 'Сигнали по имейл и в телефона още същия ден (цени, наличност, реклами)', 'Сравнение на цените продукт по продукт', 'PDF доклад', 'Седмично AI следене: 5 конкурента, около 20 въпроса (скоро)', 'Всичко от Spy'],
      en: ['1 site of yours and up to 15 competitors', 'Up to 2,000 products per site', 'Checked twice a day', 'Same-day email and phone alerts (prices, stock, ads)', 'Product-by-product price comparison', 'PDF report', 'Weekly AI tracking: 5 competitors, about 20 questions (coming soon)', 'Everything in Spy'],
    },
  },
  {
    id: 'agency', name: 'Agency', monthly: 299, yearly: 2990,
    clients: 10, competitors: 5, products: 2000, checksPerDay: 1, sameDayAlerts: false,
    for: { bg: 'За маркетинг агенции с клиенти в България', en: 'For marketing agencies with clients in Bulgaria' },
    includes: {
      bg: ['До 10 клиента, всеки с до 5 конкурента', 'До 2000 продукта на сайт, проверка веднъж дневно', 'Отделен седмичен доклад за всеки клиент', 'С логото и цветовете на агенцията, имейлите излизат с името ѝ', 'PDF доклади, готови за изпращане', 'AI видимост с поправки и добавки за всеки клиент; седмично AI следене (скоро)'],
      en: ['Up to 10 clients, each with up to 5 competitors', 'Up to 2,000 products per site, checked once a day', 'A separate weekly report for each client', 'In the agency’s logo and colours, emails sent under its name', 'PDF reports ready to send', 'AI visibility with fixes and plugins for each client; weekly AI tracking (coming soon)'],
    },
  },
  {
    id: 'ai-basic', name: 'CompSpy AI Basic', monthly: 19, yearly: 190, product: 'ai',
    competitors: 3, aiQuestionsPerWeek: 10,
    for: { bg: 'Само AI видимост, за един бизнес', en: 'AI visibility only, for one business' },
    includes: {
      bg: ['1 ваш сайт и до 3 конкурента', 'Подробна AI проверка и какво да поправите първо', 'Всички AI поправки: добавка за WordPress и WooCommerce, разширение за OpenCart, код и файл за другите сайтове', 'Известие, ако AI настройката спре да работи', 'Седмично AI следене: около 10 въпроса в ChatGPT, Gemini, Claude и Perplexity (скоро)'],
      en: ['1 site of yours and up to 3 competitors', 'The full AI check and what to fix first', 'Every AI fix: WordPress and WooCommerce plugin, OpenCart extension, code and a file for other sites', 'An alert if the AI setup stops working', 'Weekly AI tracking: about 10 questions in ChatGPT, Gemini, Claude and Perplexity (coming soon)'],
    },
  },
  {
    id: 'ai-plus', name: 'CompSpy AI Plus', monthly: 29, yearly: 290, product: 'ai',
    competitors: 5, aiQuestionsPerWeek: 25,
    for: { bg: 'Само AI видимост, с повече конкуренти и въпроси', en: 'AI visibility only, with more competitors and questions' },
    includes: {
      bg: ['1 ваш сайт и до 5 конкурента', 'Всичко от CompSpy AI Basic', 'Седмично AI следене: около 25 въпроса в ChatGPT, Gemini, Claude и Perplexity (скоро)'],
      en: ['1 site of yours and up to 5 competitors', 'Everything in CompSpy AI Basic', 'Weekly AI tracking: about 25 questions in ChatGPT, Gemini, Claude and Perplexity (coming soon)'],
    },
  },
  {
    id: 'ai-agency', name: 'CompSpy AI Agency', monthly: 99, yearly: 990, product: 'ai',
    clients: 10, competitors: 3, aiQuestionsPerWeek: 10,
    for: { bg: 'Само AI видимост, за агенции', en: 'AI visibility only, for agencies' },
    includes: {
      bg: ['До 10 клиента, всеки с до 3 конкурента', 'Всички AI поправки и добавки за всеки клиент', 'PDF доклад с логото на агенцията', 'Седмично AI следене: около 10 въпроса на клиент (скоро)'],
      en: ['Up to 10 clients, each with up to 3 competitors', 'Every AI fix and plugin for each client', 'A PDF report in the agency’s logo', 'Weekly AI tracking: about 10 questions per client (coming soon)'],
    },
  },
  {
    id: 'agency-custom', name: 'Agency Custom', monthly: null, yearly: null,
    for: { bg: 'За агенции с повече от 10 клиента', en: 'For agencies with more than 10 clients' },
    includes: { bg: ['Колкото клиенти ви трябват', 'Честота на проверките по ваш избор', 'Цена според обема'], en: ['As many clients as you need', 'Check frequency to suit you', 'Priced on volume'] },
  },
];

export const BILLING = {
  bg: ['Цените са в евро на месец и включват ДДС', 'Без договор за срок, спирате когато искате', 'Годишно плащане: 12 месеца на цената на 10', '14 дни безплатно след регистрация в приложението', 'Безплатна проверка: до 3 конкурента и AI оценка (само оценката; какво да поправите е в платените планове и в 14-те безплатни дни), доклад по имейл обикновено до 2 часа след потвърждение на имейла, по една на фирма и на сайт, без карта'],
  en: ['Prices are in euro per month and include VAT', 'No fixed-term contract, cancel any time', 'Paid yearly: 12 months for the price of 10', '14 days free after signing up in the app', 'Free check: up to 3 competitors and an AI score (the score only; what to fix is in the paid plans and the 14 free days), report by email usually within 2 hours of confirming your email, one per company and per website, no card'],
};

/** Euro amounts as the pages print them: €39, €2,990. */
export const euro = (n) => `€${n.toLocaleString('en-US')}`;
