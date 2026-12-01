// Savings calculator on the landing page. Illustrative only: every figure comes from the visitor's own sliders.
// Assumptions: about 5 minutes a day reading compspy, 22 working days a month.
const box = document.getElementById('calc');
if (box) {
  const MINUTES_WITH_COMPSPY = 5;
  const WORK_DAYS = 22;
  // Spy covers up to 5 competitors, Spy Plus up to 15 (see the pricing section).
  const planFor = (rivals) => (rivals <= 5 ? { name: 'Spy', price: 39 } : { name: 'Spy Plus', price: 89 });

  const root = document.documentElement;
  const ins = Object.fromEntries([...box.querySelectorAll('[data-in]')].map((el) => [el.dataset.in, el]));
  const out = (k) => box.querySelector(`[data-out="${k}"]`);
  const res = (k) => box.querySelector(`[data-res="${k}"]`);

  const T = {
    bg: {
      perHour: (v) => `${eur(v)}/ч`,
      min: (v) => `${v} мин`,
      hours: (v) => `${num(v, 1)} ч`,
      chart: (v, p, plan) => `Стойност за вас ${v} на месец срещу ${p} за плана ${plan}`,
      win: (net, plan) => `По вашите стойности ${plan.name} за ${eur(plan.price)} ви спестява <b>${net}</b> на месец. Това е оценка, не обещан резултат.`,
      lose: (plan) => `При тези стойности ${plan.name} не се изплаща само от спестено време. Безплатната проверка ще ви покаже дали си струва.`,
    },
    en: {
      perHour: (v) => `${eur(v)}/h`,
      min: (v) => `${v} min`,
      hours: (v) => `${num(v, 1)} h`,
      chart: (v, p, plan) => `Value to you ${v} a month against ${p} for the ${plan} plan`,
      win: (net, plan) => `On your figures ${plan.name} at ${eur(plan.price)} saves you <b>${net}</b> a month. This is an estimate, not a promised result.`,
      lose: (plan) => `At these values ${plan.name} doesn’t pay for itself from saved time alone. The free check will show you whether it’s worth it.`,
    },
  };
  const lang = () => (root.dataset.lang === 'en' ? 'en' : 'bg');
  const locale = () => (lang() === 'en' ? 'en-GB' : 'bg-BG');
  function num(v, digits = 0) {
    return new Intl.NumberFormat(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
  }
  function eur(v) {
    return lang() === 'en' ? `€${num(Math.round(v))}` : `${num(Math.round(v))} €`;
  }

  function calc() {
    const t = T[lang()];
    const v = Object.fromEntries(Object.entries(ins).map(([k, el]) => [k, +el.value]));
    const hours = (Math.max(0, v.minutes - MINUTES_WITH_COMPSPY) * WORK_DAYS) / 60;
    const timeValue = hours * v.rate;
    const total = timeValue;
    const plan = planFor(v.rivals);

    out('rate').textContent = t.perHour(v.rate);
    out('minutes').textContent = t.min(v.minutes);
    out('rivals').textContent = `${num(v.rivals)} · ${plan.name}`;

    res('hours').textContent = t.hours(hours);
    res('total').textContent = eur(total);
    res('total2').textContent = eur(total);
    res('plan').textContent = `compspy ${plan.name}`;
    res('price').textContent = eur(plan.price);

    const max = Math.max(total, plan.price, 1);
    box.querySelector('.bar .b-time').style.width = `${(timeValue / max) * 100}%`;
    box.querySelector('.bar .b-plan').style.width = `${(plan.price / max) * 100}%`;
    res('chart').setAttribute('aria-label', t.chart(eur(total), eur(plan.price), plan.name));

    const verdict = res('verdict');
    // Rounded saving; below 1 € it isn't a saving, so show the "doesn't pay for itself" text.
    const win = Math.round(total - plan.price) >= 1;
    verdict.classList.toggle('lose', !win);
    verdict.innerHTML = win ? t.win(eur(total - plan.price), plan) : t.lose(plan);
  }

  Object.values(ins).forEach((el) => el.addEventListener('input', calc));
  new MutationObserver(calc).observe(root, { attributes: true, attributeFilter: ['data-lang'] });
  calc();
}
