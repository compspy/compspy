(function () {
  var params = new URLSearchParams(location.search);
  var token = params.get('t') || '';
  var lang = params.get('lang');
  if (lang === 'en' || lang === 'bg') {
    var b = document.querySelector('button[data-lang="' + lang + '"]');
    if (b) b.click();
  }
  // Keep the token out of the address bar, history and referrers.
  history.replaceState(null, '', location.pathname);

  function step(name) {
    document.querySelectorAll('[data-step]').forEach(function (el) { el.hidden = el.dataset.step !== name; });
  }
  if (!/^[a-f0-9]{64}$/.test(token)) return step('expired');

  var btn = document.getElementById('confirm-btn');
  btn.addEventListener('click', function () {
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    fetch('/api/confirm', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: token }) })
      .then(function (res) { return res.json().catch(function () { return {}; }).then(function (body) { return { res: res, body: body }; }); })
      .then(function (r) {
        btn.removeAttribute('aria-busy');
        if (r.res.ok) {
          document.querySelectorAll('.site').forEach(function (el) { el.textContent = r.body.site || ''; });
          step('done');
        } else if (r.res.status === 410 || r.res.status === 400) step('expired');
        else { step('error'); document.querySelector('[data-step=ask]').hidden = false; btn.disabled = false; }
      })
      .catch(function () { btn.removeAttribute('aria-busy'); step('error'); document.querySelector('[data-step=ask]').hidden = false; btn.disabled = false; });
  });
})();
