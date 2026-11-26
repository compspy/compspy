#!/usr/bin/env bash
# Tests the CompSpy AI OpenCart extension on a real OpenCart 3.0.4.1 store in Docker (PHP 7.4, MariaDB), installed
# the way a business does it: upload the .ocmod.zip in Extensions > Installer, then Modifications > Refresh.
#
#   bash test/opencart/docker/run.sh     # needs Docker, network access to Docker Hub and GitHub, and node
#
# Prints one line per check and "ALL OPENCART DOCKER CHECKS PASSED" at the end. Not part of npm test.
set -uo pipefail
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
WORK="${WORK:-/tmp/cs-oc-docker}"
NET=cs-oc-net
PORT=18083
URL="http://localhost:$PORT"
KEY=$(printf 'cd%.0s' $(seq 32))
OFF=$(printf 'ee%.0s' $(seq 32))
fails=0
ok() { echo "  ok   $*"; }
bad() { echo "  FAIL $*"; fails=$((fails + 1)); }
check() { if eval "$2" >/dev/null 2>&1; then ok "$1"; else bad "$1"; fi; }
mkdir -p "$WORK"

[ -d "$WORK/opencart" ] || git clone -q --depth 1 --branch 3.0.4.1 https://github.com/opencart/opencart "$WORK/opencart"
docker build -q -t cs-oc-php74 "$REPO/test/opencart/docker" >/dev/null

cleanup() { docker rm -f cs-oc cs-oc-db cs-oc-fake >/dev/null 2>&1 || true; docker network rm $NET >/dev/null 2>&1 || true; }
[ -n "${KEEP:-}" ] || trap cleanup EXIT
cleanup
docker network create $NET >/dev/null
docker run -d --name cs-oc-fake --network $NET -e PHP_CLI_SERVER_WORKERS=4 -v "$REPO/test/opencart/fixtures:/srv:ro" php:8.3-cli php -S 0.0.0.0:80 /srv/router.php >/dev/null
docker run -d --name cs-oc-db --network $NET -e MARIADB_ROOT_PASSWORD=root -e MARIADB_DATABASE=oc -e MARIADB_USER=oc -e MARIADB_PASSWORD=oc mariadb:10.11 >/dev/null
for _ in $(seq 90); do docker exec cs-oc-db mariadb -uoc -poc -e 'select 1' oc >/dev/null 2>&1 && break; sleep 1; done

# ---------- a fresh OpenCart 3.0.4.1 store ----------
docker run -d --name cs-oc --network $NET -p $PORT:80 cs-oc-php74 >/dev/null
docker cp "$WORK/opencart/upload/." cs-oc:/var/www/html/
docker exec cs-oc sh -c 'cd /var/www/html && mv config-dist.php config.php && mv admin/config-dist.php admin/config.php && chown -R www-data:www-data /var/www/html'
docker exec -u www-data cs-oc php /var/www/html/install/cli_install.php install --db_hostname cs-oc-db --db_username oc --db_password oc \
  --db_database oc --db_driver mysqli --db_port 3306 --db_prefix oc_ --username admin --password admin --email a@example.com --http_server "$URL/" >/dev/null
docker exec cs-oc rm -rf /var/www/html/install
# The test store asks the fake compspy.com instead of the real one.
docker exec cs-oc sh -c "sed -i \"1a define('COMPSPY_AI_BASE', 'http://cs-oc-fake/ai/');\" /var/www/html/config.php"

get() { curl -s "$URL$1"; }
code() { curl -s -o /dev/null -w '%{http_code}' "$URL$1"; }
ours() { get "$1" | grep -c 'CompSpy AI: business facts'; }
in_oc() { docker exec cs-oc sh -c "$1"; }
# Swaps the site key (tests only). PHP's opcode cache keeps the old key file for up to 2 seconds, so wait that out.
setkey() { in_oc "echo \"<?php return '$1';\" > /var/www/html/system/library/compspy_ai_key.php"; sleep 3; }
state() { in_oc 'cat /var/www/html/system/storage/cache/compspy_ai.json'; }
expire() { in_oc "php -r '\$f=\"/var/www/html/system/storage/cache/compspy_ai.json\"; \$s=json_decode(file_get_contents(\$f),true); \$s[\"tried\"]=1; file_put_contents(\$f, json_encode(\$s));'"; }

echo "OpenCart 3.0.4.1 on PHP $(in_oc 'php -r "echo PHP_VERSION;"')"
ROBOTS_BEFORE=$(in_oc 'cat /var/www/html/robots.txt 2>/dev/null; echo .')
HEAD_BEFORE=$(get / | grep -c 'application/ld+json')
check "store front is up" '[ "$(code /)" = 200 ]'
check "a product page is up" '[ "$(code "/index.php?route=product/product&product_id=40")" = 200 ]'

# ---------- install like a business: Extensions > Installer > Upload, then Modifications > Refresh ----------
node --input-type=module -e "import('$REPO/site/lib/ai-plugin.js').then(m => process.stdout.write(Buffer.from(m.opencartZip('$KEY'))))" > "$WORK/compspy-ai.ocmod.zip"
JAR="$WORK/cookies"; rm -f "$JAR"
LOGIN=$(curl -s -c "$JAR" -b "$JAR" -o /dev/null -w '%{redirect_url}' -d 'username=admin&password=admin' "$URL/admin/index.php?route=common/login")
TOKEN=$(printf '%s' "$LOGIN" | sed -n 's/.*user_token=\([a-zA-Z0-9]*\).*/\1/p')
check "admin login works" '[ -n "$TOKEN" ]'
step() { curl -s -c "$JAR" -b "$JAR" "$@"; }
NEXT=$(step -F "file=@$WORK/compspy-ai.ocmod.zip;filename=compspy-ai.ocmod.zip" "$URL/admin/index.php?route=marketplace/installer/upload&user_token=$TOKEN" | php -r '$j=json_decode(stream_get_contents(STDIN),true); echo isset($j["next"])?$j["next"]:("ERR ".json_encode($j));')
INSTALL_OK=1
for _ in 1 2 3 4 5 6; do
  case "$NEXT" in http*) ;; *) break ;; esac
  OUT=$(step -X POST "$NEXT")
  if printf '%s' "$OUT" | grep -q '"error"'; then INSTALL_OK=0; echo "  installer said: $OUT"; break; fi
  NEXT=$(printf '%s' "$OUT" | php -r '$j=json_decode(stream_get_contents(STDIN),true); echo isset($j["next"])?$j["next"]:"";')
done
check "Extensions > Installer accepts the .ocmod.zip with no errors" '[ "$INSTALL_OK" = 1 ]'
check "the library and key are in system/library" 'in_oc "test -f /var/www/html/system/library/compspy_ai.php && test -f /var/www/html/system/library/compspy_ai_key.php"'
step -o /dev/null "$URL/admin/index.php?route=marketplace/modification/refresh&user_token=$TOKEN"
check "Modifications > Refresh applies it to the header" 'in_oc "grep -q CompspyAi /var/www/html/system/storage/modification/catalog/controller/common/header.php"'
check "and to the default theme's header template" 'in_oc "grep -q compspy_ai /var/www/html/system/storage/modification/catalog/view/theme/default/template/common/header.twig"'

[ "${STOP:-}" = installed ] && { echo "stopped after install (KEEP the containers to look around)"; exit 0; }

# ---------- on the store ----------
FIRST=$(code /)
sleep 2
check "first visit: page loads (the download runs after it is sent)" '[ "$FIRST" = 200 ]'
check "facts once on the home page" '[ "$(ours /)" = 1 ]'
check "facts once on a product page" '[ "$(ours "/index.php?route=product/product&product_id=40")" = 1 ]'
check "facts once on the cart; checkout answers as usual (empty cart: back to the cart)" '[ "$(ours "/index.php?route=checkout/cart")" = 1 ] && [ "$(code "/index.php?route=checkout/checkout")" = 302 ]'
check "llms.txt is in the store root" 'get /llms.txt | grep -q "^> Велосипеди."'
check "robots.txt is exactly as before" '[ "$(in_oc "cat /var/www/html/robots.txt 2>/dev/null; echo .")" = "$ROBOTS_BEFORE" ]'
check "admin dashboard still loads" '[ "$(curl -s -b "$JAR" -o /dev/null -w "%{http_code}" "$URL/admin/index.php?route=common/dashboard&user_token=$TOKEN")" = 200 ]'

# An llms.txt the store wrote itself is never overwritten.
in_oc 'echo "# The store own llms.txt" > /var/www/html/llms.txt'
expire; code / >/dev/null; sleep 2
check "a changed llms.txt is left alone" 'get /llms.txt | grep -q "The store own"'
check "and the facts stay in the head" '[ "$(ours /)" = 1 ]'
in_oc 'rm /var/www/html/llms.txt'
expire; code / >/dev/null; sleep 2
check "once it is gone, ours comes back" 'get /llms.txt | grep -q "^> Велосипеди."'

echo "When things go wrong"
setkey "$(printf 'ab%.0s' $(seq 32))"
expire; code / >/dev/null; sleep 2
check "CompSpy has nothing for the key: the last good copy stays" '[ "$(ours /)" = 1 ] && get /llms.txt | grep -q "^> Велосипеди."'
docker network disconnect $NET cs-oc-fake
expire; START=$(date +%s); C=$(code /); END=$(date +%s)
check "CompSpy unreachable: the page still loads ($((END - START)) s)" '[ "$C" = 200 ]'
sleep 4
check "CompSpy unreachable: the last good copy stays" '[ "$(ours /)" = 1 ]'
docker network connect $NET cs-oc-fake
setkey "$(printf 'ff%.0s' $(seq 32))"
expire; START=$(date +%s); C=$(code /); END=$(date +%s); SLOW=$((END - START))
check "CompSpy hanging: the page still loads, waiting at most a few seconds once a day ($SLOW s)" '[ "$C" = 200 ] && [ "$SLOW" -le 8 ]'
START=$(date +%s); C=$(code /); END=$(date +%s)
check "CompSpy hanging: the next visit doesn't wait at all ($((END - START)) s)" '[ "$C" = 200 ] && [ $((END - START)) -le 1 ]'
check "CompSpy hanging: the last good copy stays" '[ "$(ours /)" = 1 ]'
setkey "$KEY"
in_oc 'mv /var/www/html/system/library/compspy_ai.php /tmp/lib.php'
check "library missing: the store still loads, nothing added" '[ "$(code /)" = 200 ] && [ "$(ours /)" = 0 ]'
in_oc 'mv /tmp/lib.php /var/www/html/system/library/compspy_ai.php'
setkey "$OFF"
expire; code / >/dev/null; sleep 2
check "410 from CompSpy (off switch): nothing in the head" '[ "$(ours /)" = 0 ]'
check "410 from CompSpy: our llms.txt is removed" '[ "$(code /llms.txt)" = 404 ]'
setkey "$KEY"
expire; code / >/dev/null; sleep 2
check "off switch lifted: back on the next daily check" '[ "$(ours /)" = 1 ]'

in_oc 'chown www-data /var/www/html/system/storage/cache && echo "{not json" > /var/www/html/system/storage/cache/compspy_ai.json && chown www-data /var/www/html/system/storage/cache/compspy_ai.json'
check "broken state file: the store still loads" '[ "$(code /)" = 200 ]'
check "broken state file: the llms.txt we can no longer prove is ours is left alone" 'get /llms.txt | grep -q "^> Велосипеди."'
expire; code / >/dev/null; sleep 2
check "broken state file: the facts come back on the next daily check" '[ "$(ours /)" = 1 ]'

echo "Uninstall (Extensions > Installer > uninstall, then Modifications > Refresh)"
ID=$(docker exec cs-oc-db mariadb -uoc -poc -N -e "select extension_install_id from oc_extension_install where filename='compspy-ai.ocmod.zip'" oc)
step -o /dev/null "$URL/admin/index.php?route=marketplace/install/uninstall&user_token=$TOKEN&extension_install_id=$ID"
step -o /dev/null "$URL/admin/index.php?route=marketplace/modification/refresh&user_token=$TOKEN"
check "the header no longer calls the extension" '! in_oc "grep -rq CompspyAi /var/www/html/system/storage/modification/"'
check "the library files are removed" '! in_oc "test -e /var/www/html/system/library/compspy_ai.php" && ! in_oc "test -e /var/www/html/system/library/compspy_ai_key.php"'
check "the store front loads, with no CompSpy facts" '[ "$(code /)" = 200 ] && [ "$(ours /)" = 0 ]'
check "the head has the same structured data blocks as before" '[ "$(get / | grep -c "application/ld+json")" = "$HEAD_BEFORE" ]'
check "robots.txt is exactly as before" '[ "$(in_oc "cat /var/www/html/robots.txt 2>/dev/null; echo .")" = "$ROBOTS_BEFORE" ]'
if in_oc 'test -e /var/www/html/llms.txt'; then echo "  note llms.txt stays after uninstall (OpenCart has no uninstall hook for it; harmless, delete by hand)"; fi

echo
if [ "$fails" -eq 0 ]; then echo "ALL OPENCART DOCKER CHECKS PASSED"; else echo "$fails OPENCART DOCKER CHECK(S) FAILED"; exit 1; fi
