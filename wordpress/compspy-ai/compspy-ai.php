<?php
/**
 * Plugin Name:       CompSpy AI
 * Plugin URI:        https://compspy.com/bg/ai-vidimost/
 * Description:       Helps ChatGPT, Gemini, Claude and Perplexity read your business: adds your confirmed business facts as structured data and serves /llms.txt. Shows you a preview first and changes nothing until you press Go live. Facts are managed in the CompSpy app.
 * Version:           1.1.0
 * Requires at least: 5.3
 * Requires PHP:      7.0
 * Author:            compspy
 * Author URI:        https://compspy.com/
 * License:           GPLv2 or later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       compspy-ai
 *
 * Safety rules this plugin keeps:
 * - Nothing reaches the site until an administrator has seen the preview and pressed "Go live".
 * - It never writes a file on the server and never changes robots.txt. Uninstalling leaves the site as it was.
 * - It adds no company facts when an SEO plugin (Yoast, Rank Math, All in One SEO...) already adds them.
 * - It serves /llms.txt only when nothing else does: a real llms.txt file, or another plugin's, always wins.
 * - Every hook runs inside an error guard. An error switches the plugin off quietly and tells the administrator.
 * - CompSpy can switch every copy off from its side (the files answer "410 Gone"); the plugin then stops.
 */

defined( 'ABSPATH' ) || exit;

define( 'COMPSPY_AI_VERSION', '1.1.0' );
if ( ! defined( 'COMPSPY_AI_BASE' ) ) {
	define( 'COMPSPY_AI_BASE', 'https://compspy.com/ai/' ); // only a test site defines another one, in wp-config.php
}

/** Every option the plugin keeps. Uninstall deletes exactly these. */
function compspy_ai_options() {
	return array( 'compspy_ai_key', 'compspy_ai_files', 'compspy_ai_status', 'compspy_ai_mode', 'compspy_ai_error', 'compspy_ai_force_schema' );
}

/**
 * Runs $fn and never lets an error reach the page. On an error the plugin switches itself off and
 * remembers why, so the administrator sees it in Settings > CompSpy AI.
 */
function compspy_ai_guard( $fn, $args = array(), $fallback = null ) {
	try {
		return call_user_func_array( $fn, $args );
	} catch ( \Throwable $e ) {
		compspy_ai_fail( $e );
	} catch ( \Exception $e ) {
		compspy_ai_fail( $e );
	}
	return $fallback;
}

function compspy_ai_fail( $e ) {
	try {
		update_option( 'compspy_ai_mode', 'off', false );
		update_option( 'compspy_ai_error', array( 'at' => time(), 'what' => substr( get_class( $e ) . ': ' . $e->getMessage(), 0, 300 ) ), false );
	} catch ( \Throwable $ignored ) { // phpcs:ignore Generic.CodeAnalysis.EmptyStatement
	} catch ( \Exception $ignored ) { // phpcs:ignore Generic.CodeAnalysis.EmptyStatement
	}
}

/** preview (the default: nothing on the site yet), live, off (stopped after an error) or stopped (switched off by CompSpy). */
function compspy_ai_mode() {
	$mode = get_option( 'compspy_ai_mode', 'preview' );
	return in_array( $mode, array( 'preview', 'live', 'off', 'stopped' ), true ) ? $mode : 'preview';
}

/** The business's public site key (64 hex characters). Not a secret: it only reads what the business publishes. */
function compspy_ai_key() {
	$key = (string) get_option( 'compspy_ai_key', '' );
	return preg_match( '/^[a-f0-9]{64}$/', $key ) ? $key : '';
}

/** A personal download carries the key in site-key.php, so the business never has to copy it. */
function compspy_ai_bundled_key() {
	$file = __DIR__ . '/site-key.php';
	if ( ! is_file( $file ) ) {
		return '';
	}
	$key = include $file;
	return is_string( $key ) && preg_match( '/^[a-f0-9]{64}$/', $key ) ? $key : '';
}

/**
 * Fetches one published file. Returns array( code, body ): body is null unless CompSpy answered 200 with
 * something of a sensible size. A code of 0 means CompSpy could not be reached.
 */
function compspy_ai_get( $key, $file ) {
	$res = wp_remote_get( COMPSPY_AI_BASE . $key . '/' . $file, array( 'timeout' => 10, 'redirection' => 0, 'user-agent' => 'CompSpy-AI-WordPress/' . COMPSPY_AI_VERSION ) );
	if ( is_wp_error( $res ) ) {
		return array( 0, null );
	}
	$code = (int) wp_remote_retrieve_response_code( $res );
	$body = (string) wp_remote_retrieve_body( $res );
	return array( $code, 200 === $code && strlen( $body ) > 0 && strlen( $body ) < 200000 ? $body : null );
}

/** The facts must be a schema.org object we recognise, or nothing is stored. */
function compspy_ai_valid_schema( $data ) {
	return is_array( $data ) && isset( $data['@context'] ) && is_string( $data['@context'] ) && false !== strpos( $data['@context'], 'schema.org' )
		&& ( ( isset( $data['@type'] ) && is_string( $data['@type'] ) ) || ( isset( $data['@graph'] ) && is_array( $data['@graph'] ) ) );
}

/**
 * Downloads the latest files. A failed download keeps the last good copy. "410 Gone" from CompSpy is the
 * off switch: the stored files are dropped and nothing is added to the site any more.
 */
function compspy_ai_refresh() {
	$key = compspy_ai_key();
	if ( ! $key ) {
		return false;
	}
	list( $code, $schema ) = compspy_ai_get( $key, 'schema.json' );
	if ( 410 === $code ) {
		delete_option( 'compspy_ai_files' );
		update_option( 'compspy_ai_mode', 'stopped', false );
		update_option( 'compspy_ai_status', array( 'ok' => false, 'at' => time() ), false );
		return false;
	}
	$data = null === $schema ? null : json_decode( $schema, true );
	list( , $llms ) = compspy_ai_valid_schema( $data ) ? compspy_ai_get( $key, 'llms.txt' ) : array( 0, null );
	if ( ! compspy_ai_valid_schema( $data ) || null === $llms ) {
		update_option( 'compspy_ai_status', array( 'ok' => false, 'at' => time() ), false );
		return false;
	}
	update_option( 'compspy_ai_files', array( 'schema' => $data, 'llms' => $llms ), true );
	update_option( 'compspy_ai_status', array( 'ok' => true, 'at' => time() ), false );
	if ( 'stopped' === compspy_ai_mode() ) {
		update_option( 'compspy_ai_mode', 'preview', false );
	}
	return true;
}

function compspy_ai_files() {
	$files = get_option( 'compspy_ai_files' );
	return is_array( $files ) ? $files : array();
}

/** The SEO plugin that already adds company facts to the page, if one is active. Then ours are left out. */
function compspy_ai_schema_owner() {
	$known = array(
		'WPSEO_VERSION'              => 'Yoast SEO',
		'RANK_MATH_VERSION'          => 'Rank Math',
		'AIOSEO_VERSION'             => 'All in One SEO',
		'SEOPRESS_VERSION'           => 'SEOPress',
		'THE_SEO_FRAMEWORK_VERSION'  => 'The SEO Framework',
		'SLIM_SEO_VER'               => 'Slim SEO',
		'SQ_VERSION'                 => 'Squirrly SEO',
		'WPSSO_VERSION'              => 'WPSSO',
		'SASWP_VERSION'              => 'Schema & Structured Data for WP',
		'BSF_AIOSRS_PRO_VER'         => 'Schema Pro',
		'SCHEMA_WP_VERSION'          => 'Schema',
	);
	foreach ( $known as $constant => $name ) {
		if ( defined( $constant ) ) {
			return $name;
		}
	}
	return '';
}

// ---------- On the site (only when live) ----------

/** The business facts as JSON-LD in every page's <head>. Re-encoded here, so only data can come out. */
function compspy_ai_head() {
	if ( 'live' !== compspy_ai_mode() || ( compspy_ai_schema_owner() && ! get_option( 'compspy_ai_force_schema' ) ) ) {
		return;
	}
	$files = compspy_ai_files();
	if ( empty( $files['schema'] ) || ! compspy_ai_valid_schema( $files['schema'] ) ) {
		return;
	}
	$json = wp_json_encode( $files['schema'], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP );
	if ( $json ) {
		echo "\n<!-- CompSpy AI: business facts for AI assistants -->\n<script type=\"application/ld+json\">" . $json . "</script>\n"; // phpcs:ignore WordPress.Security.EscapeOutput -- JSON with < > & escaped.
	}
}
add_action(
	'wp_head',
	function () {
		compspy_ai_guard( 'compspy_ai_head' );
	},
	5
);

/** Is this request for /llms.txt (in the folder WordPress lives in)? */
function compspy_ai_is_llms_request() {
	$path = wp_parse_url( isset( $_SERVER['REQUEST_URI'] ) ? wp_unslash( $_SERVER['REQUEST_URI'] ) : '', PHP_URL_PATH ); // phpcs:ignore WordPress.Security.ValidatedSanitizedInput
	$home = wp_parse_url( home_url( '/' ), PHP_URL_PATH );
	return rtrim( (string) $home, '/' ) . '/llms.txt' === $path;
}

/**
 * Serves /llms.txt, but only when nothing else does. It runs last, and only when WordPress found nothing
 * for the address (a 404), so a real llms.txt file or another plugin's llms.txt always wins.
 */
function compspy_ai_llms() {
	if ( 'live' !== compspy_ai_mode() || ! is_404() || ! compspy_ai_is_llms_request() || is_file( ABSPATH . 'llms.txt' ) ) {
		return;
	}
	$files = compspy_ai_files();
	if ( empty( $files['llms'] ) || ! is_string( $files['llms'] ) ) {
		return;
	}
	status_header( 200 );
	header( 'Content-Type: text/plain; charset=utf-8' );
	header( 'X-Content-Type-Options: nosniff' );
	header( 'Cache-Control: public, max-age=3600' );
	echo $files['llms']; // phpcs:ignore WordPress.Security.EscapeOutput -- plain text, sent as text/plain with nosniff.
	exit;
}
add_action(
	'template_redirect',
	function () {
		compspy_ai_guard( 'compspy_ai_llms' );
	},
	PHP_INT_MAX
);

// ---------- Daily refresh, activation, deactivation ----------

add_action(
	'compspy_ai_daily',
	function () {
		compspy_ai_guard( 'compspy_ai_refresh' );
	}
);

function compspy_ai_activate() {
	global $wp_version;
	if ( version_compare( PHP_VERSION, '7.0', '<' ) || version_compare( (string) $wp_version, '5.3', '<' ) ) {
		deactivate_plugins( plugin_basename( __FILE__ ) );
		wp_die( esc_html( 'CompSpy AI needs WordPress 5.3 and PHP 7.0 or newer. Nothing was changed on your site.' ), 'CompSpy AI', array( 'back_link' => true ) );
	}
	if ( ! compspy_ai_key() && compspy_ai_bundled_key() ) {
		update_option( 'compspy_ai_key', compspy_ai_bundled_key(), false );
	}
	add_option( 'compspy_ai_mode', 'preview', '', false );
	if ( 'off' === compspy_ai_mode() ) {
		update_option( 'compspy_ai_mode', 'preview', false );
	}
	if ( ! wp_next_scheduled( 'compspy_ai_daily' ) ) {
		wp_schedule_event( time() + 3600, 'daily', 'compspy_ai_daily' );
	}
	compspy_ai_refresh();
}
register_activation_hook(
	__FILE__,
	function () {
		compspy_ai_guard( 'compspy_ai_activate' );
	}
);

register_deactivation_hook(
	__FILE__,
	function () {
		wp_clear_scheduled_hook( 'compspy_ai_daily' );
	}
);

// ---------- Settings > CompSpy AI ----------

function compspy_ai_bg() {
	return 0 === strpos( (string) get_locale(), 'bg' );
}

function compspy_ai_t( $bg, $en ) {
	return compspy_ai_bg() ? $bg : $en;
}

add_action(
	'admin_menu',
	function () {
		add_options_page(
			'CompSpy AI',
			'CompSpy AI',
			'manage_options',
			'compspy-ai',
			function () {
				compspy_ai_guard( 'compspy_ai_page' );
			}
		);
	}
);

add_filter(
	'plugin_action_links_' . plugin_basename( __FILE__ ),
	function ( $links ) {
		array_unshift( $links, '<a href="' . esc_url( admin_url( 'options-general.php?page=compspy-ai' ) ) . '">' . esc_html( compspy_ai_t( 'Настройки', 'Settings' ) ) . '</a>' );
		return $links;
	}
);

/** One quiet notice on the dashboard and plugins screens while there is something for the administrator to do. */
function compspy_ai_notice() {
	$screen = function_exists( 'get_current_screen' ) ? get_current_screen() : null;
	if ( ! current_user_can( 'manage_options' ) || ! $screen || ! in_array( $screen->id, array( 'dashboard', 'plugins' ), true ) ) {
		return;
	}
	$mode = compspy_ai_mode();
	if ( 'preview' === $mode ) {
		$text = compspy_ai_t( 'CompSpy AI е инсталиран, но още нищо не е добавено към сайта. Вижте как ще изглежда и натиснете „Пусни“.', 'CompSpy AI is installed, but nothing has been added to your site yet. Check the preview and press “Go live”.' );
	} elseif ( 'off' === $mode ) {
		$text = compspy_ai_t( 'CompSpy AI спря сам след грешка и вече не добавя нищо към сайта. Сайтът ви не е засегнат.', 'CompSpy AI stopped itself after an error and no longer adds anything to your site. Your site is not affected.' );
	} else {
		return;
	}
	echo '<div class="notice notice-info"><p>' . esc_html( $text ) . ' <a href="' . esc_url( admin_url( 'options-general.php?page=compspy-ai' ) ) . '">' . esc_html( compspy_ai_t( 'Отвори', 'Open' ) ) . '</a></p></div>';
}
add_action(
	'admin_notices',
	function () {
		compspy_ai_guard( 'compspy_ai_notice' );
	}
);

/** Handles the settings form. Returns the message to show. */
function compspy_ai_save() {
	if ( empty( $_POST['compspy_ai_action'] ) || ! check_admin_referer( 'compspy_ai_save' ) ) {
		return '';
	}
	$action = sanitize_key( wp_unslash( $_POST['compspy_ai_action'] ) );
	if ( 'key' === $action ) {
		$key = strtolower( trim( sanitize_text_field( wp_unslash( isset( $_POST['compspy_ai_key'] ) ? $_POST['compspy_ai_key'] : '' ) ) ) );
		if ( ! preg_match( '/^[a-f0-9]{64}$/', $key ) ) {
			return compspy_ai_t( 'Ключът трябва да е 64 знака (цифри и букви a-f).', 'The key must be 64 characters (digits and letters a-f).' );
		}
		update_option( 'compspy_ai_key', $key, false );
		return compspy_ai_refresh() ? compspy_ai_t( 'Запазено. Вижте как ще изглежда по-долу.', 'Saved. See the preview below.' ) : compspy_ai_t( 'Ключът е запазен, но CompSpy не върна файлове. Потвърдете фактите в приложението.', 'Key saved, but CompSpy returned no files. Confirm your facts in the app.' );
	}
	if ( 'refresh' === $action ) {
		return compspy_ai_refresh() ? compspy_ai_t( 'Обновено.', 'Updated.' ) : compspy_ai_t( 'Не успяхме да обновим. Последното добро копие остава.', 'Could not update. The last good copy stays.' );
	}
	if ( 'live' === $action ) {
		if ( ! compspy_ai_files() ) {
			return compspy_ai_t( 'Още няма какво да се пусне. Потвърдете фактите в приложението и натиснете „Обнови“.', 'There is nothing to go live with yet. Confirm your facts in the app and press “Update”.' );
		}
		update_option( 'compspy_ai_force_schema', empty( $_POST['compspy_ai_force_schema'] ) ? 0 : 1, false );
		update_option( 'compspy_ai_mode', 'live', false );
		delete_option( 'compspy_ai_error' );
		return compspy_ai_t( 'Пуснато. AI асистентите ще виждат фактите от следващото си посещение.', 'Live. AI assistants will see the facts from their next visit.' );
	}
	if ( 'stop' === $action ) {
		update_option( 'compspy_ai_mode', 'preview', false );
		return compspy_ai_t( 'Спряно. Нищо не се добавя към сайта, докато не натиснете „Пусни“ отново.', 'Stopped. Nothing is added to your site until you press “Go live” again.' );
	}
	return '';
}

function compspy_ai_page() {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	$notice = compspy_ai_save();
	$mode   = compspy_ai_mode();
	$status = get_option( 'compspy_ai_status' );
	$files  = compspy_ai_files();
	$error  = get_option( 'compspy_ai_error' );
	$owner  = compspy_ai_schema_owner();
	$labels = array(
		'preview' => array( '#8A6100', compspy_ai_t( 'Преглед: още нищо не е добавено към сайта', 'Preview: nothing added to your site yet' ) ),
		'live'    => array( '#1C7A52', compspy_ai_t( 'Пуснато', 'Live' ) ),
		'off'     => array( '#B23E28', compspy_ai_t( 'Спря сам след грешка: нищо не се добавя към сайта', 'Stopped itself after an error: nothing is added to your site' ) ),
		'stopped' => array( '#B23E28', compspy_ai_t( 'Спряно от CompSpy: нищо не се добавя към сайта', 'Switched off by CompSpy: nothing is added to your site' ) ),
	);
	$schema_json = empty( $files['schema'] ) ? '' : (string) wp_json_encode( $files['schema'], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE );
	?>
	<div class="wrap">
		<h1>CompSpy AI</h1>
		<p><?php echo esc_html( compspy_ai_t( 'Помага на ChatGPT, Gemini, Claude и Perplexity да прочетат бизнеса ви. Добавката не пише файлове на сървъра и не променя robots.txt. Ако я изтриете, сайтът остава такъв, какъвто беше.', 'Helps ChatGPT, Gemini, Claude and Perplexity read your business. The plugin writes no files on the server and never changes robots.txt. If you delete it, your site is left exactly as it was.' ) ); ?></p>
		<?php if ( $notice ) : ?>
			<div class="notice notice-info"><p><?php echo esc_html( $notice ); ?></p></div>
		<?php endif; ?>
		<?php if ( 'off' === $mode && is_array( $error ) && ! empty( $error['what'] ) ) : ?>
			<div class="notice notice-warning"><p><?php echo esc_html( compspy_ai_t( 'Грешка: ', 'Error: ' ) . $error['what'] ); ?></p></div>
		<?php endif; ?>
		<table class="form-table" role="presentation">
			<tr><th scope="row"><?php echo esc_html( compspy_ai_t( 'Състояние', 'Status' ) ); ?></th><td>
				<strong style="color:<?php echo esc_attr( $labels[ $mode ][0] ); ?>"><?php echo esc_html( $labels[ $mode ][1] ); ?></strong>
				<?php if ( ! empty( $status['at'] ) ) : ?>
					· <?php echo esc_html( ( ! empty( $status['ok'] ) ? compspy_ai_t( 'обновено ', 'updated ' ) : compspy_ai_t( 'последен опит ', 'last try ' ) ) . wp_date( 'd.m.Y H:i', (int) $status['at'] ) ); ?>
				<?php endif; ?>
				<?php if ( 'live' === $mode ) : ?>
					· <a href="<?php echo esc_url( home_url( '/llms.txt' ) ); ?>" target="_blank" rel="noopener">llms.txt</a>
				<?php endif; ?>
			</td></tr>
		</table>

		<form method="post">
			<?php wp_nonce_field( 'compspy_ai_save' ); ?>
			<table class="form-table" role="presentation">
				<tr><th scope="row"><label for="compspy_ai_key"><?php echo esc_html( compspy_ai_t( 'Ключ на сайта', 'Site key' ) ); ?></label></th><td>
					<input name="compspy_ai_key" id="compspy_ai_key" class="large-text code" value="<?php echo esc_attr( compspy_ai_key() ); ?>" maxlength="64" autocomplete="off">
					<p class="description"><?php echo esc_html( compspy_ai_t( 'Попълва се сам, ако сте изтеглили добавката от приложението.', 'Filled in for you if you downloaded the plugin from the app.' ) ); ?></p>
				</td></tr>
			</table>
			<p class="submit" style="padding-top:0">
				<button type="submit" name="compspy_ai_action" value="key" class="button"><?php echo esc_html( compspy_ai_t( 'Запази ключа', 'Save key' ) ); ?></button>
				<button type="submit" name="compspy_ai_action" value="refresh" class="button"><?php echo esc_html( compspy_ai_t( 'Обнови', 'Update' ) ); ?></button>
			</p>

			<?php if ( $files ) : ?>
				<h2><?php echo esc_html( compspy_ai_t( 'Какво ще бъде добавено', 'What will be added' ) ); ?></h2>
				<p><?php echo esc_html( compspy_ai_t( '1. Фактите за бизнеса ви в кода на всяка страница (не се виждат от посетителите):', '1. Your business facts in the code of every page (visitors don’t see them):' ) ); ?></p>
				<?php if ( $owner ) : ?>
					<div class="notice notice-info inline"><p><?php echo esc_html( sprintf( compspy_ai_t( '%s вече добавя фактите за фирмата. За да няма две версии, CompSpy AI няма да добавя своите. Проверете дали името, логото и контактите са попълнени в %s.', '%s already adds your company facts. To avoid two versions, CompSpy AI will not add its own. Check that the name, logo and contacts are filled in within %s.' ), $owner, $owner ) ); ?></p>
					<p><label><input type="checkbox" name="compspy_ai_force_schema" value="1" <?php checked( (bool) get_option( 'compspy_ai_force_schema' ) ); ?>> <?php echo esc_html( compspy_ai_t( 'Добави и фактите на CompSpy', 'Add the CompSpy facts as well' ) ); ?></label></p></div>
				<?php endif; ?>
				<pre style="max-height:260px;overflow:auto;background:#fff;border:1px solid #dcdcde;padding:10px;white-space:pre-wrap"><?php echo esc_html( $schema_json ); ?></pre>
				<p><?php echo esc_html( compspy_ai_t( '2. Файлът /llms.txt (само ако сайтът още няма такъв):', '2. The file /llms.txt (only if your site doesn’t have one yet):' ) ); ?></p>
				<?php if ( is_file( ABSPATH . 'llms.txt' ) ) : ?>
					<div class="notice notice-info inline"><p><?php echo esc_html( compspy_ai_t( 'Сайтът вече има файл llms.txt. Той остава, CompSpy AI не го променя.', 'Your site already has an llms.txt file. It stays; CompSpy AI does not change it.' ) ); ?></p></div>
				<?php elseif ( '' === (string) get_option( 'permalink_structure' ) ) : ?>
					<div class="notice notice-warning inline"><p><?php echo esc_html( compspy_ai_t( 'llms.txt работи само с „красиви“ адреси (Настройки > Постоянни връзки). Фактите в страниците работят и без тях.', 'llms.txt only works with pretty permalinks (Settings > Permalinks). The facts in your pages work without them.' ) ); ?></p></div>
				<?php endif; ?>
				<pre style="max-height:260px;overflow:auto;background:#fff;border:1px solid #dcdcde;padding:10px;white-space:pre-wrap"><?php echo esc_html( isset( $files['llms'] ) ? (string) $files['llms'] : '' ); ?></pre>
				<p class="submit">
					<?php if ( 'live' === $mode ) : ?>
						<button type="submit" name="compspy_ai_action" value="live" class="button"><?php echo esc_html( compspy_ai_t( 'Запази', 'Save' ) ); ?></button>
						<button type="submit" name="compspy_ai_action" value="stop" class="button"><?php echo esc_html( compspy_ai_t( 'Спри', 'Stop' ) ); ?></button>
					<?php elseif ( 'stopped' !== $mode ) : ?>
						<button type="submit" name="compspy_ai_action" value="live" class="button button-primary"><?php echo esc_html( compspy_ai_t( 'Пусни', 'Go live' ) ); ?></button>
					<?php endif; ?>
				</p>
			<?php endif; ?>
		</form>
	</div>
	<?php
}
