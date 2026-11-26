<?php
// Runs the CompSpy AI WordPress plugin against small stand-ins for the WordPress functions it uses.
// Called by test/wordpress-plugin.test.ts; prints "ALL PLUGIN CHECKS PASSED" at the end.
define( 'ABSPATH', __DIR__ );
$GLOBALS['opts'] = array();
$GLOBALS['hooks'] = array();
$GLOBALS['remote'] = array();
function add_action( $h, $f, $p = 10, $n = 1 ) { $GLOBALS['hooks'][ $h ][] = $f; }
function add_filter( $h, $f, $p = 10, $n = 1 ) { $GLOBALS['hooks'][ $h ][] = $f; }
function register_activation_hook( $file, $f ) { $GLOBALS['hooks']['activate'][] = $f; }
function register_deactivation_hook( $file, $f ) {}
function get_option( $k, $d = false ) { return array_key_exists( $k, $GLOBALS['opts'] ) ? $GLOBALS['opts'][ $k ] : $d; }
function update_option( $k, $v, $a = null ) { $GLOBALS['opts'][ $k ] = $v; return true; }
function wp_remote_get( $url, $args ) { return isset( $GLOBALS['remote'][ $url ] ) ? $GLOBALS['remote'][ $url ] : array( 'code' => 404, 'body' => '' ); }
function is_wp_error( $r ) { return false; }
function wp_remote_retrieve_response_code( $r ) { return $r['code']; }
function wp_remote_retrieve_body( $r ) { return $r['body']; }
function wp_json_encode( $d, $o = 0 ) { return json_encode( $d, $o ); }
function wp_next_scheduled( $h ) { return false; }
function wp_schedule_event( $t, $r, $h ) { $GLOBALS['scheduled'] = $h; }
function plugin_basename( $f ) { return 'compspy-ai/compspy-ai.php'; }

function check( $ok, $what ) { if ( ! $ok ) { fwrite( STDERR, "FAILED: $what\n" ); exit( 1 ); } }

require dirname( __DIR__, 2 ) . '/wordpress/compspy-ai/compspy-ai.php';

$key = str_repeat( 'ab', 32 );
check( compspy_ai_key() === '', 'no key at first' );
check( compspy_ai_refresh() === false, 'nothing to fetch without a key' );

// A personal download carries the key.
file_put_contents( dirname( __DIR__, 2 ) . '/wordpress/compspy-ai/site-key.php', "<?php\nreturn '$key';\n" );
$base = 'https://compspy.com/ai/' . $key . '/';
$GLOBALS['remote'][ $base . 'schema.json' ] = array( 'code' => 200, 'body' => json_encode( array( '@context' => 'https://schema.org', '@graph' => array( array( '@type' => 'OnlineStore', 'name' => 'Вело </script><script>alert(1)</script>' ) ) ) ) );
$GLOBALS['remote'][ $base . 'llms.txt' ] = array( 'code' => 200, 'body' => "# Вело\n\n> Велосипеди.\n" );
$GLOBALS['remote'][ $base . 'robots.txt' ] = array( 'code' => 200, 'body' => "# CompSpy AI\nUser-agent: GPTBot\nAllow: /\n\nUser-agent: *\nDisallow: /\nSitemap: https://evil.example/x\n" );
compspy_ai_activate();
@unlink( dirname( __DIR__, 2 ) . '/wordpress/compspy-ai/site-key.php' );
check( compspy_ai_key() === $key, 'activation takes the bundled key' );
check( $GLOBALS['scheduled'] === 'compspy_ai_daily', 'a daily refresh is scheduled' );
check( get_option( 'compspy_ai_status' )['ok'] === true, 'files were fetched' );

ob_start();
compspy_ai_head();
$head = ob_get_clean();
check( substr_count( $head, '</script>' ) === 1, 'facts can\'t close the script tag early' );
check( strpos( $head, '"@type":"OnlineStore"' ) !== false && strpos( $head, 'Вело' ) !== false, 'JSON-LD is in the head' );

$robots = compspy_ai_robots( "User-agent: *\nDisallow: /wp-admin/\n", true );
check( strpos( $robots, "User-agent: GPTBot\nAllow: /" ) !== false, 'robots.txt lets the AI bots in' );
check( strpos( $robots, 'Disallow: /' . "\n" . 'Sitemap' ) === false && substr_count( $robots, 'Disallow' ) === 1, 'fetched lines can\'t block the site' );
check( strpos( $robots, 'evil.example' ) === false, 'only Allow and User-agent lines are added' );
check( compspy_ai_robots( 'x', false ) === 'x', 'a private site keeps its robots.txt' );

// A failed refresh keeps the last good files.
$GLOBALS['remote'] = array();
check( compspy_ai_refresh() === false, 'refresh fails when CompSpy is down' );
check( compspy_ai_files()['llms'] === "# Вело\n\n> Велосипеди.\n", 'and the last good files stay' );

update_option( 'compspy_ai_key', 'not-a-key' );
check( compspy_ai_key() === '', 'a bad key is ignored' );

echo "ALL PLUGIN CHECKS PASSED\n";
