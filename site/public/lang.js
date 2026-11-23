(function () {
  var root = document.documentElement;
  function setLang(l) {
    root.dataset.lang = l; root.lang = l;
    var t = document.querySelector('meta[name="cs-title-' + l + '"]');
    if (t) document.title = t.content;
    document.querySelectorAll('button[data-lang]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.lang === l)); });
    try { localStorage.setItem('cs-lang', l); } catch (e) {}
  }
  var l = 'bg';
  try { l = localStorage.getItem('cs-lang') === 'en' ? 'en' : 'bg'; } catch (e) {}
  var q = new URLSearchParams(location.search).get('lang');
  if (q === 'en' || q === 'bg') l = q;
  setLang(l);
  document.querySelectorAll('button[data-lang]').forEach(function (b) { b.addEventListener('click', function () { setLang(b.dataset.lang); }); });
})();
