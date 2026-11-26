#!/usr/bin/env bash
# Tests the CompSpy AI WordPress plugin on real WordPress installs in Docker: WooCommerce, the big SEO plugins
# (Yoast, Rank Math, All in One SEO), two cache plugins, an old WordPress (5.3 on PHP 7.2) and a fake compspy.com.
#
#   bash test/wordpress/docker/run.sh            # needs Docker and network access to Docker Hub and GitHub
#
# Prints one line per check and "ALL WORDPRESS DOCKER CHECKS PASSED" at the end. Not part of npm test (it takes a
# few minutes and downloads about 100 MB). Everything runs in throwaway containers.
set -u   # no pipefail: grep -q closes the pipe early and that must not count as a failure
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
WORK="${WORK:-/tmp/cs-wp-docker}"
PLUGINS="$WORK/plugins"
NET=cs-wp-net
KEY=$(printf 'cd%.0s' $(seq 32))
OFF=$(printf 'ee%.0s' $(seq 32))
NONE=$(printf 'ab%.0s' $(seq 32))
fails=0
ok() { echo "  ok   $*"; }
bad() { echo "  FAIL $*"; fails=$((fails + 1)); }
# check "what it proves" 'shell condition'. The condition runs in this shell, so the helpers below work in it.
check() { if eval "$2" >/dev/null 2>&1; then ok "$1"; else bad "$1"; fi; }

# ---------- third-party plugins (built copies) ----------
mkdir -p "$PLUGINS"
if [ ! -d "$PLUGINS/woocommerce" ]; then
  curl -sSL -o "$WORK/woocommerce.zip" https://github.com/woocommerce/woocommerce/releases/download/10.3.0/woocommerce.zip
  (cd "$PLUGINS" && unzip -q "$WORK/woocommerce.zip")
fi
clone() { [ -d "$PLUGINS/$2" ] || { git clone -q --depth 1 "https://github.com/$1" "$PLUGINS/$2" && rm -rf "$PLUGINS/$2/.git"; }; }
clone Yoast-dist/wordpress-seo wordpress-seo
clone rankmath/seo-by-rank-math seo-by-rank-math
clone awesomemotive/all-in-one-seo-pack all-in-one-seo-pack
clone Automattic/wp-super-cache wp-super-cache
clone litespeedtech/lscache_wp litespeed-cache

cleanup() { docker rm -f cs-wp cs-wp-old cs-db cs-fake >/dev/null 2>&1 || true; docker network rm $NET >/dev/null 2>&1 || true; }
[ -n "${KEEP:-}" ] || trap cleanup EXIT
cleanup
docker network create $NET >/dev/null

# A fake compspy.com: key cd… has files, key ee… answers 410 (the off switch), anything else 404.
docker run -d --name cs-fake --network $NET -e PHP_CLI_SERVER_WORKERS=4 -v "$REPO/test/opencart/fixtures:/srv:ro" php:8.3-cli php -S 0.0.0.0:80 /srv/router.php >/dev/null
docker run -d --name cs-db --network $NET -e MARIADB_ROOT_PASSWORD=root -e MARIADB_DATABASE=wp -e MARIADB_USER=wp -e MARIADB_PASSWORD=wp mariadb:10.11 >/dev/null
for _ in $(seq 90); do docker exec cs-db mariadb -uwp -pwp -e 'select 1' wp >/dev/null 2>&1 && break; sleep 1; done
docker exec cs-db mariadb -uroot -proot -e "create database if not exists wpold; grant all on wpold.* to 'wp'@'%';"

start_wp() { # container image port database
  docker run -d --name "$1" --network $NET -p "$3:80" \
    -e WORDPRESS_DB_HOST=cs-db -e WORDPRESS_DB_USER=wp -e WORDPRESS_DB_PASSWORD=wp -e WORDPRESS_DB_NAME="$4" \
    -e WORDPRESS_CONFIG_EXTRA="define('COMPSPY_AI_BASE', 'http://cs-fake/ai/'); define('DISABLE_WP_CRON', true);" "$2" >/dev/null
  for _ in $(seq 90); do curl -s -o /dev/null "http://localhost:$3/" && break; sleep 1; done
  docker cp "$REPO/wordpress/compspy-ai" "$1:/var/www/html/wp-content/plugins/"
}
# wp-cli in a side container. Newer images read the database settings from the environment, so pass them on.
wp() { docker run --rm --network $NET --volumes-from "$WPC" --user 33:33 -e HOME=/tmp -e WORDPRESS_DB_HOST=cs-db -e WORDPRESS_DB_USER=wp -e WORDPRESS_DB_PASSWORD=wp -e WORDPRESS_DB_NAME="$DB" \
  -e WORDPRESS_CONFIG_EXTRA="define('COMPSPY_AI_BASE', 'http://cs-fake/ai/'); define('DISABLE_WP_CRON', true);" "$CLI" wp --path=/var/www/html "$@" 2>/dev/null; }
get() { curl -s "http://localhost:$PORT$1"; }
code() { curl -s -o /dev/null -w '%{http_code}' "http://localhost:$PORT$1"; }
ours() { get "$1" | grep -c 'CompSpy AI: business facts'; }
active() { wp plugin list --status=active --field=name | grep -qx "$1"; }
refresh() { wp cron event run compspy_ai_daily >/dev/null; }
# Switches a plugin off without running its own deactivation code (the GitHub copy of Rank Math has a broken one).
off() { wp --skip-plugins eval "deactivate_plugins('$1', true);" >/dev/null; }

# ================= WordPress latest (PHP 8.2) with WooCommerce =================
echo "WordPress latest + WooCommerce"
WPC=cs-wp; CLI=wordpress:cli; PORT=18081; DB=wp
start_wp cs-wp wordpress:php8.2-apache $PORT wp
for p in woocommerce wordpress-seo seo-by-rank-math all-in-one-seo-pack wp-super-cache litespeed-cache; do docker cp "$PLUGINS/$p" cs-wp:/var/www/html/wp-content/plugins/; done
docker exec cs-wp chown -R www-data:www-data /var/www/html
wp core install --url="http://localhost:$PORT" --title="Вело Тест" --admin_user=admin --admin_password=admin --admin_email=a@example.com --skip-email >/dev/null
docker exec cs-wp sh -c 'printf "%s\n" "# BEGIN WordPress" "RewriteEngine On" "RewriteBase /" "RewriteRule ^index\.php$ - [L]" "RewriteCond %{REQUEST_FILENAME} !-f" "RewriteCond %{REQUEST_FILENAME} !-d" "RewriteRule . /index.php [L]" "# END WordPress" > /var/www/html/.htaccess && chown www-data /var/www/html/.htaccess'
wp rewrite structure '/%postname%/' >/dev/null
wp plugin activate woocommerce >/dev/null
wp wc product create --name="Планински велосипед" --regular_price=399 --user=admin >/dev/null
PRODUCT_PATH=$(wp post list --post_type=product --field=url | head -1 | sed "s#http://localhost:$PORT##")
echo "  (WordPress $(wp core version), WooCommerce $(wp plugin get woocommerce --field=version), product $PRODUCT_PATH)"

ROBOTS_BEFORE=$(get /robots.txt)
LDJSON_BEFORE=$(get / | grep -c 'application/ld+json')
check "WooCommerce store is up" '[ "$(code /)" = 200 ]'
check "product page is up" '[ "$(code "$PRODUCT_PATH")" = 200 ]'

wp option update compspy_ai_key "$KEY" >/dev/null
wp plugin activate compspy-ai >/dev/null
check "activates without errors" 'active compspy-ai'
check "preview: mode is preview after activation" '[ "$(wp option get compspy_ai_mode)" = preview ]'
check "preview: files were downloaded for the preview" 'wp option get compspy_ai_files --format=json | grep -q OnlineStore'
check "preview: nothing added to the home page" '[ "$(ours /)" = 0 ]'
check "preview: /llms.txt is still a 404" '[ "$(code /llms.txt)" = 404 ]'
check "robots.txt unchanged after activation" '[ "$(get /robots.txt)" = "$ROBOTS_BEFORE" ]'

wp option update compspy_ai_mode live >/dev/null
check "live: facts once on the home page" '[ "$(ours /)" = 1 ]'
check "live: facts once on a product page" '[ "$(ours "$PRODUCT_PATH")" = 1 ]'
check "live: WooCommerce still adds its own product data" 'get "$PRODUCT_PATH" | grep -q "\"@type\":\"Product\""'
check "live: /llms.txt served" 'get /llms.txt | grep -q "^> Велосипеди."'
check "live: /llms.txt is text/plain" 'curl -sI "http://localhost:$PORT/llms.txt" | grep -qi "content-type: text/plain"'
check "live: robots.txt still unchanged" '[ "$(get /robots.txt)" = "$ROBOTS_BEFORE" ]'
check "live: cart loads, checkout answers as usual (empty cart: back to the cart)" '[ "$(code /cart/)" = 200 ] && [ "$(code /checkout/)" = 302 ]'
check "live: other missing pages stay 404" '[ "$(code /no-such-page/)" = 404 ] && [ "$(code /llms.txt.bak)" = 404 ]'
check "live: admin dashboard loads for the admin" 'wp eval "wp_set_current_user(1); set_current_screen(\"dashboard\"); do_action(\"admin_notices\"); echo \"OK\";" | grep -q OK'
check "live: settings page renders" 'wp eval "wp_set_current_user(1); compspy_ai_page();" | grep -q "What will be added"'

docker exec cs-wp sh -c 'echo "# The store own llms.txt" > /var/www/html/llms.txt'
check "a real llms.txt file wins" 'get /llms.txt | grep -q "The store own"'
docker exec cs-wp rm /var/www/html/llms.txt

[ "${STOP:-}" = live ] && { echo "stopped after the live checks (KEEP the containers to look around)"; exit 0; }
echo "With SEO plugins"
for p in wordpress-seo:Yoast:wp-seo.php seo-by-rank-math:RankMath:rank-math.php all-in-one-seo-pack:AIOSEO:all_in_one_seo_pack.php; do
  slug=${p%%:*}; rest=${p#*:}; name=${rest%%:*}; main=${rest#*:}
  wp plugin activate "$slug" >/dev/null
  check "$name: activates next to CompSpy AI" 'active "$slug"'
  check "$name: home page loads" '[ "$(code /)" = 200 ]'
  check "$name: CompSpy AI adds no second set of company facts" '[ "$(ours /)" = 0 ]'
  check "$name: product page still loads" '[ "$(code "$PRODUCT_PATH")" = 200 ]'
  check "$name: settings page explains why" 'wp eval "wp_set_current_user(1); compspy_ai_page();" | grep -q "already adds your company facts"'
  off "$slug/$main"
  check "$name: switched off again" '! active "$slug"'
done
wp plugin activate wordpress-seo >/dev/null
wp option update compspy_ai_force_schema 1 >/dev/null
check "Yoast + 'add anyway' ticked: CompSpy facts added once" '[ "$(ours /)" = 1 ]'
wp option update compspy_ai_force_schema 0 >/dev/null
off wordpress-seo/wp-seo.php
# Another plugin that serves /llms.txt the way Rank Math and All in One SEO do (a rewrite rule plus
# template_redirect): CompSpy AI must leave it alone.
cat > "$WORK/other-llms.php" <<'PHP'
<?php
add_action('init', function () { add_rewrite_rule('^llms\.txt$', 'index.php?other_llms=1', 'top'); add_rewrite_tag('%other_llms%', '1'); });
add_action('template_redirect', function () { if (get_query_var('other_llms')) { header('Content-Type: text/plain'); echo "# Another plugin\n"; exit; } });
add_filter('redirect_canonical', function ($r) { return get_query_var('other_llms') ? false : $r; });
PHP
docker exec cs-wp mkdir -p /var/www/html/wp-content/mu-plugins
docker cp "$WORK/other-llms.php" cs-wp:/var/www/html/wp-content/mu-plugins/
docker exec cs-wp chown -R www-data /var/www/html/wp-content/mu-plugins
wp rewrite flush >/dev/null
check "another plugin's llms.txt: it stays, CompSpy AI does not replace it" 'get /llms.txt | grep -q "Another plugin"'
docker exec cs-wp rm -rf /var/www/html/wp-content/mu-plugins
wp rewrite flush >/dev/null
check "that plugin gone: CompSpy AI's llms.txt is back" 'get /llms.txt | grep -q "^> Велосипеди."'

echo "With cache plugins"
wp plugin activate wp-super-cache >/dev/null
check "WP Super Cache: home page loads (twice, second from cache)" '[ "$(code /)" = 200 ] && [ "$(code /)" = 200 ]'
check "WP Super Cache: facts once" '[ "$(ours /)" = 1 ]'
check "WP Super Cache: /llms.txt still served" 'get /llms.txt | grep -q "^> Велосипеди."'
off wp-super-cache/wp-cache.php
wp plugin activate litespeed-cache >/dev/null
check "LiteSpeed Cache: home page loads" '[ "$(code /)" = 200 ]'
check "LiteSpeed Cache: facts once" '[ "$(ours /)" = 1 ]'
check "LiteSpeed Cache: /llms.txt still served" 'get /llms.txt | grep -q "^> Велосипеди."'
off litespeed-cache/litespeed-cache.php

echo "When things go wrong"
wp option update compspy_ai_key "$NONE" >/dev/null
refresh
check "CompSpy has nothing for the key: the last good copy stays live" '[ "$(ours /)" = 1 ]'
docker exec cs-wp sh -c "mkdir -p /var/www/html/wp-content/mu-plugins && printf '%s\n' '<?php' 'add_filter(\"pre_http_request\", function (\$p, \$a, \$u) { if (strpos(\$u, \"cs-fake\") !== false) { throw new RuntimeException(\"test error\"); } return \$p; }, 10, 3);' > /var/www/html/wp-content/mu-plugins/throw.php && chown -R www-data /var/www/html/wp-content/mu-plugins"
wp option update compspy_ai_key "$KEY" >/dev/null
refresh
check "an error inside the plugin switches it off" '[ "$(wp option get compspy_ai_mode)" = off ]'
check "and the error is recorded for the admin" 'wp option get compspy_ai_error --format=json | grep -q "test error"'
check "the home page still loads after the error" '[ "$(code /)" = 200 ]'
check "and nothing is added while off" '[ "$(ours /)" = 0 ] && [ "$(code /llms.txt)" = 404 ]'
docker exec cs-wp rm -rf /var/www/html/wp-content/mu-plugins
wp option update compspy_ai_mode live >/dev/null
wp option update compspy_ai_key "$OFF" >/dev/null
refresh
check "410 from CompSpy (off switch): the plugin stops" '[ "$(wp option get compspy_ai_mode)" = stopped ]'
check "410 from CompSpy: nothing in the head, no llms.txt" '[ "$(ours /)" = 0 ] && [ "$(code /llms.txt)" = 404 ]'
wp option update compspy_ai_key "$KEY" >/dev/null
refresh
check "off switch lifted: back to preview, not straight to live" '[ "$(wp option get compspy_ai_mode)" = preview ]'

echo "Deactivate and delete"
wp option update compspy_ai_mode live >/dev/null
wp plugin deactivate compspy-ai >/dev/null
check "deactivated: nothing added, /llms.txt 404" '[ "$(ours /)" = 0 ] && [ "$(code /llms.txt)" = 404 ]'
check "deactivated: the daily job is removed" '! wp cron event list --field=hook | grep -q compspy_ai_daily'
wp plugin uninstall compspy-ai >/dev/null   # what Plugins > Delete does: runs uninstall.php, then removes the folder
check "deleted: every CompSpy AI option is gone" '[ "$(docker exec cs-db mariadb -uwp -pwp -N -e "select count(*) from wp_options where option_name like \"compspy_ai%\"" wp)" = 0 ]'
check "deleted: the plugin folder is gone" '! docker exec cs-wp test -e /var/www/html/wp-content/plugins/compspy-ai'
check "robots.txt is exactly as before" '[ "$(get /robots.txt)" = "$ROBOTS_BEFORE" ]'
check "the home page has the same structured data blocks as before" '[ "$(get / | grep -c "application/ld+json")" = "$LDJSON_BEFORE" ]'
check "no files left in the site root" '! docker exec cs-wp test -e /var/www/html/llms.txt'

# ================= WordPress 5.3 on PHP 7.2 (the oldest supported) =================
echo "WordPress 5.3 on PHP 7.2"
WPC=cs-wp-old; CLI=wordpress:cli-php7.4; PORT=18082; DB=wpold
start_wp cs-wp-old wordpress:5.3-php7.2-apache $PORT wpold
docker exec cs-wp-old chown -R www-data:www-data /var/www/html/wp-content
wp core install --url="http://localhost:$PORT" --title="Old" --admin_user=admin --admin_password=admin --admin_email=a@example.com --skip-email >/dev/null
echo "  (WordPress $(wp core version), PHP $(docker exec cs-wp-old php -r 'echo PHP_VERSION;'))"
wp option update compspy_ai_key "$KEY" >/dev/null
wp plugin activate compspy-ai >/dev/null
check "WP 5.3 / PHP 7.2: activates, in preview" 'active compspy-ai && [ "$(wp option get compspy_ai_mode)" = preview ]'
wp option update compspy_ai_mode live >/dev/null
check "WP 5.3 / PHP 7.2: home page loads with the facts once" '[ "$(code /)" = 200 ] && [ "$(ours /)" = 1 ]'
check "WP 5.3 / PHP 7.2: settings page renders" 'wp eval "wp_set_current_user(1); compspy_ai_page();" | grep -q "What will be added"'

echo
if [ "$fails" -eq 0 ]; then echo "ALL WORDPRESS DOCKER CHECKS PASSED"; else echo "$fails WORDPRESS DOCKER CHECK(S) FAILED"; exit 1; fi
