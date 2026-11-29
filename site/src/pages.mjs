// The public pages of compspy.com: one bilingual template each, built into a Bulgarian and an English page
// by scripts/site-build.mjs. Titles stay under ~60 characters and descriptions under ~160, so search results
// show them whole. Every claim here must match what compspy really does today.

import { BRAND, DEFINITION, FEATURES, PLANS } from './facts.mjs';

export const ORIGIN = 'https://compspy.com';
export const LANGS = ['bg', 'en'];

/**
 * Cloudflare Web Analytics (cookieless). The token is public: it sits in every page, like the Turnstile site key.
 * From Cloudflare dashboard > Analytics & Logs > Web Analytics > compspy.com > Manage site > JS snippet.
 * Empty = no analytics script on the pages.
 */
export const CLOUDFLARE_ANALYTICS_TOKEN = '57c1261aa36847fab52993a1c38c60ca';

/**
 * IndexNow key (Bing, Yandex, Seznam, Naver, Yep). Public by design: the build serves it at /<key>.txt so search
 * engines can check that pings for compspy.com come from us. Not a secret. To change it, put any 32 hex characters
 * here, rebuild, and delete the old .txt file from site/public. Empty = no key file, and scripts/indexnow.mjs stops.
 */
export const INDEXNOW_KEY = '3ab580157c6b9c6b3b8e1518e658c959';

/** Public business identity, for the structured data. The facts themselves live in site/src/facts.mjs. */
export const ORG = {
  name: BRAND.name,
  email: BRAND.email,
  locality: BRAND.address.locality,
  appDescription: DEFINITION,
  features: FEATURES.live,
  offers: PLANS.filter((p) => p.monthly).map((p) => ({ name: p.name, price: String(p.monthly), yearly: String(p.yearly) })),
};

export const PAGES = [
  {
    id: 'home',
    src: 'home.html',
    software: true,
    bg: {
      path: '/bg/',
      title: 'Следене на конкурентите и цените им | compspy',
      description: 'compspy проверява всеки ден сайтовете на конкурентите ви за нови цени, промоции и изчерпани продукти и ви казва какво да направите. Безплатна проверка.',
      og: {
        title: 'Не губете продажби, реагирайте навреме. | compspy',
        description: 'Следене на цените, промоциите и наличността на конкурентите, с предложения какво да направите. За онлайн бизнеси и агенции в България.',
      },
    },
    en: {
      path: '/en/',
      title: 'Competitor monitoring for online businesses | compspy',
      description: 'compspy checks your competitors’ websites every day for price changes, promotions and sold-out products, and suggests what to do next. Free check.',
      og: {
        title: 'Don’t lose sales, react in time. | compspy',
        description: 'Competitor price, promotion and stock tracking with suggestions on what to do. For online businesses and agencies in Bulgaria.',
      },
    },
  },
  {
    id: 'price',
    src: 'price-tracking.html',
    bg: {
      path: '/bg/sledene-na-ceni-na-konkurenti/',
      crumb: 'Следене на цени',
      title: 'Следене на цените на конкурентите за онлайн бизнеси | compspy',
      description: 'Разберете пръв, когато конкурент намали цена, пусне промоция или изчерпа продукт. Автоматично следене всеки ден, сравнено с вашите цени. Безплатна проверка.',
    },
    en: {
      path: '/en/competitor-price-tracking/',
      crumb: 'Competitor price tracking',
      title: 'Competitor price tracking, checked daily | compspy',
      description: 'Track competitor prices automatically: price cuts, rises, sales and sold-out products, compared with your own prices. Built for online businesses in Bulgaria.',
    },
  },
  {
    id: 'promos',
    src: 'website-monitoring.html',
    bg: {
      path: '/bg/sledene-na-promocii-na-konkurenti/',
      crumb: 'Промоции и промени в сайта',
      title: 'Следене на промоциите и сайтовете на конкурентите | compspy',
      description: 'Разберете кога конкурент пуска промоция, сменя началната си страница, добавя или спира продукти. Проверка всеки ден, със Spy Plus и сигнал в същия ден.',
    },
    en: {
      path: '/en/competitor-website-monitoring/',
      crumb: 'Competitor website monitoring',
      title: 'Competitor website and promotion monitoring | compspy',
      description: 'Know when a competitor launches a promotion, changes its homepage, or adds and drops products. Checked daily, with same-day alerts on Spy Plus.',
    },
  },
  {
    id: 'report',
    src: 'weekly-report.html',
    bg: {
      path: '/bg/sedmichen-doklad-za-konkurentite/',
      crumb: 'Седмичен доклад',
      title: 'Седмичен доклад за конкурентите с предложения | compspy',
      description: 'Анализ на конкуренцията всяка седмица: какво промениха конкурентите, откъде е всеки факт и какво може да направите. Вижте примерен доклад.',
    },
    en: {
      path: '/en/weekly-competitor-report/',
      crumb: 'Weekly competitor report',
      title: 'Weekly competitor intelligence report | compspy',
      description: 'A weekly competitor analysis report: what your rivals changed, where each fact comes from and what you could do about it. See a sample report.',
    },
  },
  {
    id: 'agencies',
    src: 'agencies.html',
    bg: {
      path: '/bg/za-agencii/',
      crumb: 'За агенции',
      title: 'Анализ на конкурентите за маркетинг агенции | compspy',
      description: 'Седмичен доклад за конкурентите на всеки клиент, с логото и цветовете на агенцията. До 10 клиента за €299 на месец. Безплатен доклад за ваш клиент.',
    },
    en: {
      path: '/en/for-agencies/',
      crumb: 'For agencies',
      title: 'White-label competitor reports for agencies | compspy',
      description: 'A weekly competitor report for every client, in your agency’s logo and colours. Up to 10 clients for €299 a month. Try a free report for one client.',
    },
  },
  {
    id: 'ads',
    src: 'ad-monitoring.html',
    bg: {
      path: '/bg/reklami-na-konkurenti/',
      crumb: 'Реклами на конкурентите',
      title: 'Следене на рекламите на конкурентите във Facebook | compspy',
      description: 'Вижте кои реклами във Facebook и Instagram пускат и спират конкурентите ви, от колко дни върви всяка и какво обещава. От Meta Ad Library, всеки ден.',
    },
    en: {
      path: '/en/competitor-ad-monitoring/',
      crumb: 'Competitor ad monitoring',
      title: 'Competitor Facebook and Instagram ad monitoring | compspy',
      description: 'See which Facebook and Instagram ads your competitors start and stop, how long each has run and what it promises. From the Meta Ad Library, every day.',
    },
  },
  {
    id: 'ai',
    src: 'ai-visibility.html',
    bg: {
      path: '/bg/ai-vidimost/',
      crumb: 'AI видимост',
      title: 'AI видимост: да ви препоръчват ChatGPT и Gemini | compspy',
      description: 'Безплатна AI оценка на сайта ви: колко лесно ChatGPT, Gemini, Claude и Perplexity го четат, сравнено с конкурентите, и кои 3 неща да поправите първо.',
    },
    en: {
      path: '/en/ai-visibility/',
      crumb: 'AI visibility',
      title: 'AI visibility check: get recommended by ChatGPT | compspy',
      description: 'A free AI score for your website: how easily ChatGPT, Gemini, Claude and Perplexity can read it, compared with your competitors, and the 3 fixes to make first.',
    },
  },
  {
    id: 'pricing',
    src: 'pricing.html',
    software: true,
    bg: {
      path: '/bg/ceni/',
      crumb: 'Цени',
      title: 'Цени: от €19 на месец с ДДС | compspy',
      description: 'Цени с ДДС: Spy €39, Spy Plus €89, Agency €299 на месец; само AI видимост: CompSpy AI от €19. Годишно 12 месеца на цената на 10. Без договор, 14 дни безплатно.',
    },
    en: {
      path: '/en/pricing/',
      crumb: 'Pricing',
      title: 'Pricing: from €19 a month, VAT included | compspy',
      description: 'Prices with VAT: Spy €39, Spy Plus €89, Agency €299 a month; AI visibility only: CompSpy AI from €19. Yearly, 12 months for 10. No contract, 14 days free.',
    },
  },
  {
    id: 'compare',
    src: 'compare.html',
    article: { published: '2026-11-25', modified: '2026-11-25' },
    bg: {
      path: '/bg/programi-za-sledene-na-konkurenti/',
      crumb: 'Сравнение на програми',
      title: 'Програми за следене на цените на конкурентите: сравнение',
      description: 'compspy, Prisync, Price2Spy, Pricefy, Visualping и Brandpol: цени, проверки, реклами и български език, с източници и дата. Кога коя програма е по-добра.',
    },
    en: {
      path: '/en/competitor-monitoring-tools-compared/',
      crumb: 'Tools compared',
      title: 'Competitor price monitoring tools compared (2026)',
      description: 'compspy, Prisync, Price2Spy, Pricefy, Visualping and Brandpol: prices, check frequency, ads and language, with sources and dates. Which tool fits whom.',
    },
  },
  {
    id: 'about',
    src: 'about.html',
    bg: {
      path: '/bg/za-nas/',
      crumb: 'За нас',
      title: 'За compspy: следене на конкурентите от Бургас | compspy',
      description: 'compspy е марка на MJ Finance ЕООД от Бургас: българска услуга за следене на цените, промоциите и рекламите на конкурентите. Факти, данни и контакт.',
    },
    en: {
      path: '/en/about/',
      crumb: 'About',
      title: 'About compspy: competitor monitoring from Bulgaria',
      description: 'compspy is a brand of MJ Finance EOOD in Burgas, Bulgaria: a service that tracks competitors’ prices, promotions and ads. Company facts, data sources, contact.',
    },
  },
  {
    id: 'privacy',
    src: 'privacy.html',
    bg: {
      path: '/bg/poveritelnost/',
      crumb: 'Поверителност',
      title: 'Политика за поверителност | compspy',
      description: 'Как compspy събира, използва и пази личните данни: формите, приложението, плащанията, срокове и вашите права.',
    },
    en: {
      path: '/en/privacy/',
      crumb: 'Privacy',
      title: 'Privacy policy | compspy',
      description: 'How compspy collects, uses and protects personal data: the forms, the app, payments, retention periods and your rights.',
    },
  },
];
