<?php
// Runs the CompSpy AI WordPress plugin against small stand-ins for the WordPress functions it uses.
// Called by test/wordpress-plugin.test.ts; prints "ALL PLUGIN CHECKS PASSED" at the end.
// The real-WordPress tests (Docker, with WooCommerce and SEO plugins) are in test/wordpress/docker/.
define( 'ABSPATH', sys_get_temp_dir() . '/cs-wp-root-' . getmypid() . '/' );
@mkdir( ABSPATH );
$GLOBALS['opts'] = array();
$GLOBALS['hooks'] = array();
$GLOBALS['remote'] = array();
$GLOBALS['wp_version'] = '6.8';
$GLOBALS['is404'] = true;
function add_action( $h, $f, $p = 10, $n = 1 ) { $GLOBALS['hooks'][ $h ][] = $f; }
function add_filter( $h, $f, $p = 10, $n = 1 ) { $GLOBALS['hooks'][ $h ][] = $f; }
function do_hook( $h ) { foreach ( $GLOBALS['hooks'][ $h ] as $f ) { $f(); } }
function register_activation_hook( $file, $f ) { $GLOBALS['hooks']['activate'][] = $f; }
function register_deactivation_hook( $file, $f ) {}
function get_option( $k, $d = false ) { return array_key_exists( $k, $GLOBALS['opts'] ) ? $GLOBALS['opts'][ $k ] : $d; }
function update_option( $k, $v, $a = null ) { $GLOBALS['opts'][ $k ] = $v; return true; }
function add_option( $k, $v, $d = '', $a = null ) { if ( ! array_key_exists( $k, $GLOBALS['opts'] ) ) { $GLOBALS['opts'][ $k ] = $v; } }
function delete_option( $k ) { unset( $GLOBALS['opts'][ $k ] ); }
function wp_remote_get( $url, $args ) { if ( ! empty( $GLOBALS['throw'] ) ) { throw new RuntimeException( 'boom' ); } return isset( $GLOBALS['remote'][ $url ] ) ? $GLOBALS['remote'][ $url ] : array( 'code' => 404, 'body' => '' ); }
function is_wp_error( $r ) { return false; }
function wp_remote_retrieve_response_code( $r ) { return $r['code']; }
function wp_remote_retrieve_body( $r ) { return $r['body']; }
function wp_json_encode( $d, $o = 0 ) { return json_encode( $d, $o ); }
function wp_next_scheduled( $h ) { return false; }
function wp_schedule_event( $t, $r, $h ) { $GLOBALS['scheduled'] = $h; }
function plugin_basename( $f ) { return 'compspy-ai/compspy-ai.php'; }
function is_404() { return $GLOBALS['is404']; }
function wp_parse_url( $u, $c = -1 ) { return parse_url( $u, $c ); }
function wp_unslash( $v ) { return $v; }
function home_url( $p = '' ) { return 'https://shop.example' . $p; }

function check( $ok, $what ) { if ( ! $ok ) { fwrite( STDERR, "FAILED: $what\n" ); exit( 1 ); } }
function head_html() { ob_start(); do_hook( 'wp_head' ); return ob_get_clean(); }

require dirname( __DIR__, 2 ) . '/wordpress/compspy-ai/compspy-ai.php';

$key = str_repeat( 'ab', 32 );
check( compspy_ai_key() === '', 'no key at first' );
check( compspy_ai_refresh() === false, 'nothing to fetch without a key' );
check( empty( $GLOBALS['hooks']['robots_txt'] ), 'robots.txt is never touched' );

// A personal download carries the key.
file_put_contents( dirname( __DIR__, 2 ) . '/wordpress/compspy-ai/site-key.php', "<?php\nreturn '$key';\n" );
$base = 'https://compspy.com/ai/' . $key . '/';
$GLOBALS['remote'][ $base . 'schema.json' ] = array( 'code' => 200, 'body' => json_encode( array( '@context' => 'https://schema.org', '@graph' => array( array( '@type' => 'OnlineStore', 'name' => 'Вело </script><script>alert(1)</script>' ) ) ) ) );
$GLOBALS['remote'][ $base . 'llms.txt' ] = array( 'code' => 200, 'body' => "# Вело\n\n> Велосипеди.\n" );
compspy_ai_activate();
@unlink( dirname( __DIR__, 2 ) . '/wordpress/compspy-ai/site-key.php' );
check( compspy_ai_key() === $key, 'activation takes the bundled key' );
check( $GLOBALS['scheduled'] === 'compspy_ai_daily', 'a daily refresh is scheduled' );
check( get_option( 'compspy_ai_status' )['ok'] === true, 'files were fetched' );

// Preview first: nothing reaches the site until Go live.
check( compspy_ai_mode() === 'preview', 'activation starts in preview' );
check( head_html() === '', 'nothing in the head before Go live' );
update_option( 'compspy_ai_mode', 'live' );
$head = head_html();
check( substr_count( $head, '</script>' ) === 1, 'facts can\'t close the script tag early' );
check( strpos( $head, '"@type":"OnlineStore"' ) !== false && strpos( $head, 'Вело' ) !== false, 'JSON-LD is in the head once live' );

// An SEO plugin that adds company facts wins, unless the administrator asks for both.
define( 'WPSEO_VERSION', '29.0' );
check( compspy_ai_schema_owner() === 'Yoast SEO', 'Yoast is recognised' );
check( head_html() === '', 'no second set of company facts next to Yoast' );
update_option( 'compspy_ai_force_schema', 1 );
check( strpos( head_html(), 'OnlineStore' ) !== false, 'unless the administrator ticks "add anyway"' );
update_option( 'compspy_ai_force_schema', 0 );

// llms.txt only fills a gap: only on a 404, only at /llms.txt, never over a real file.
$_SERVER['REQUEST_URI'] = '/llms.txt';
check( compspy_ai_is_llms_request(), '/llms.txt is recognised' );
$GLOBALS['is404'] = false;
compspy_ai_llms(); // would exit if it served
check( true, 'another plugin\'s llms.txt (not a 404) is left alone' );
$GLOBALS['is404'] = true;
file_put_contents( ABSPATH . 'llms.txt', "# Mine\n" );
compspy_ai_llms();
check( file_get_contents( ABSPATH . 'llms.txt' ) === "# Mine\n", 'a real llms.txt file is never replaced or shadowed' );
unlink( ABSPATH . 'llms.txt' );
$_SERVER['REQUEST_URI'] = '/llms.txt.bak';
compspy_ai_llms();
check( true, 'other addresses are left alone' );

// A failed refresh keeps the last good files; a broken answer is not stored.
$GLOBALS['remote'] = array();
check( compspy_ai_refresh() === false, 'refresh fails when CompSpy is down' );
check( compspy_ai_files()['llms'] === "# Вело\n\n> Велосипеди.\n", 'and the last good files stay' );
$GLOBALS['remote'][ $base . 'schema.json' ] = array( 'code' => 200, 'body' => '<html>oops</html>' );
$GLOBALS['remote'][ $base . 'llms.txt' ] = array( 'code' => 200, 'body' => 'x' );
check( compspy_ai_refresh() === false && compspy_ai_files()['llms'] === "# Вело\n\n> Велосипеди.\n", 'something that isn\'t schema.org data is refused' );
check( compspy_ai_mode() === 'live', 'a failed refresh does not change the mode' );

// An error anywhere switches the plugin off quietly.
$GLOBALS['throw'] = true;
do_hook( 'compspy_ai_daily' );
check( compspy_ai_mode() === 'off', 'an error switches the plugin off' );
check( strpos( get_option( 'compspy_ai_error' )['what'], 'boom' ) !== false, 'and remembers why' );
check( head_html() === '', 'nothing is added while off' );
$GLOBALS['throw'] = false;

// CompSpy's off switch: 410 Gone drops the files and stops the plugin.
update_option( 'compspy_ai_mode', 'live' );
$GLOBALS['remote'][ $base . 'schema.json' ] = array( 'code' => 410, 'body' => 'gone' );
check( compspy_ai_refresh() === false, '410 is not a success' );
check( compspy_ai_mode() === 'stopped' && compspy_ai_files() === array(), 'the off switch stops the plugin and drops the files' );
check( head_html() === '', 'nothing is added once switched off' );

update_option( 'compspy_ai_key', 'not-a-key' );
check( compspy_ai_key() === '', 'a bad key is ignored' );

// Uninstall removes every option the plugin ever stored.
define( 'WP_UNINSTALL_PLUGIN', true );
function wp_clear_scheduled_hook( $h ) { $GLOBALS['cleared'] = $h; }
update_option( 'compspy_ai_force_schema', 1 );
update_option( 'compspy_ai_error', array( 'x' ) );
require dirname( __DIR__, 2 ) . '/wordpress/compspy-ai/uninstall.php';
foreach ( compspy_ai_options() as $o ) {
	check( ! array_key_exists( $o, $GLOBALS['opts'] ), "uninstall deletes $o" );
}
check( $GLOBALS['cleared'] === 'compspy_ai_daily', 'uninstall removes the daily refresh' );
@rmdir( ABSPATH );

echo "ALL PLUGIN CHECKS PASSED\n";
