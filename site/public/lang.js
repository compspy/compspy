(function () {
  var root = document.documentElement;
  function setLang(l) {
    root.dataset.lang = l; root.lang = l;
    document.title = l === 'en' ? 'Privacy · CompSpy' : 'Поверителност · CompSpy';
    document.querySelectorAll('button[data-lang]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.lang === l)); });
    try { localStorage.setItem('cs-lang', l); } catch (e) {}
  }
  var l = 'bg';
  try { l = localStorage.getItem('cs-lang') === 'en' ? 'en' : 'bg'; } catch (e) {}
  setLang(l);
  document.querySelectorAll('button[data-lang]').forEach(function (b) { b.addEventListener('click', function () { setLang(b.dataset.lang); }); });
})();
