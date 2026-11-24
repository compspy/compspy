// The public pages of compspy.com: one bilingual template each, built into a Bulgarian and an English page
// by scripts/site-build.mjs. Titles stay under ~60 characters and descriptions under ~160, so search results
// show them whole. Every claim here must match what compspy really does today.

export const ORIGIN = 'https://compspy.com';
export const LANGS = ['bg', 'en'];

/**
 * Cloudflare Web Analytics (cookieless). The token is public: it sits in every page, like the Turnstile site key.
 * From Cloudflare dashboard > Analytics & Logs > Web Analytics > compspy.com > Manage site > JS snippet.
 * Empty = no analytics script on the pages.
 */
export const CLOUDFLARE_ANALYTICS_TOKEN = '57c1261aa36847fab52993a1c38c60ca';

/** Public business identity. No legal form, EIK or street address until Ross confirms them. */
export const ORG = {
  name: 'compspy',
  email: 'hello@compspy.com',
  locality: { bg: 'Бургас', en: 'Burgas' },
  appDescription: {
    bg: 'Следи всеки ден сайтовете на конкурентите: цени, промоции, наличност, нови и изчерпани продукти. Сигнализира при промяна и дава предложения по прости правила.',
    en: 'Checks competitors’ websites every day for prices, promotions, stock, new and sold-out products, alerts you to changes and gives rule-based suggestions.',
  },
  features: {
    bg: ['Следене на цените на конкурентите', 'Промоции и промени на началната страница', 'Нови и изчерпани продукти', 'Седмичен доклад с предложения', 'Сигнали в същия ден (Spy Plus)', 'Доклади с логото на агенцията (Agency)'],
    en: ['Competitor price tracking', 'Promotions and homepage changes', 'New and sold-out products', 'Weekly report with suggestions', 'Same-day alerts (Spy Plus)', 'Reports in the agency’s branding (Agency)'],
  },
  offers: [
    { name: 'Spy', price: '49' },
    { name: 'Spy Plus', price: '99' },
    { name: 'Agency', price: '299' },
  ],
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
      title: 'Competitor monitoring for online shops | compspy',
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
      title: 'Следене на цените на конкурентите всеки ден | compspy',
      description: 'Автоматично следене на цените на конкурентите: намаления, поскъпвания, промоции и изчерпани продукти, сравнени с вашите цени. Без ръчно проверяване.',
    },
    en: {
      path: '/en/competitor-price-tracking/',
      crumb: 'Competitor price tracking',
      title: 'Competitor price tracking, checked daily | compspy',
      description: 'Track competitor prices automatically: price cuts, rises, sales and sold-out products, compared with your own prices. Built for online shops in Bulgaria.',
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
