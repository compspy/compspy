<?php
/**
 * Plugin Name:       CompSpy AI
 * Plugin URI:        https://compspy.com/bg/ai-vidimost/
 * Description:       Helps ChatGPT, Gemini, Claude and Perplexity read your business: adds your confirmed business facts as structured data, serves /llms.txt and lets AI assistants' crawlers in. Facts are managed in the CompSpy app.
 * Version:           1.0.0
 * Requires at least: 5.8
 * Requires PHP:      7.4
 * Author:            compspy
 * Author URI:        https://compspy.com/
 * License:           GPLv2 or later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       compspy-ai
 */

defined( 'ABSPATH' ) || exit;

define( 'COMPSPY_AI_VERSION', '1.0.0' );
define( 'COMPSPY_AI_BASE', 'https://compspy.com/ai/' );

/** The business's public site key (64 hex characters). Not a secret: it only reads what the business publishes. */
function compspy_ai_key() {
	$key = (string) get_option( 'compspy_ai_key', '' );
	return preg_match( '/^[a-f0-9]{64}$/', $key ) ? $key : '';
}

/** A personal download carries the key in site-key.php, so the business never has to copy it. */
function compspy_ai_bundled_key() {
	$file = __DIR__ . '/site-key.php';
	if ( ! file_exists( $file ) ) {
		return '';
	}
	$key = include $file;
	return is_string( $key ) && preg_match( '/^[a-f0-9]{64}$/', $key ) ? $key : '';
}

/** Fetches one published file. Returns the body, or null when CompSpy can't be reached or has nothing yet. */
function compspy_ai_get( $key, $file ) {
	$res = wp_remote_get( COMPSPY_AI_BASE . $key . '/' . $file, array( 'timeout' => 10, 'user-agent' => 'CompSpy-AI-WordPress/' . COMPSPY_AI_VERSION ) );
	if ( is_wp_error( $res ) || 200 !== (int) wp_remote_retrieve_response_code( $res ) ) {
		return null;
	}
	$body = (string) wp_remote_retrieve_body( $res );
	return strlen( $body ) > 0 && strlen( $body ) < 200000 ? $body : null;
}

/** Keeps only robots.txt lines that open the door to named crawlers, so nothing fetched can block a site. */
function compspy_ai_clean_robots( $text ) {
	$out = array();
	foreach ( preg_split( '/\r?\n/', (string) $text ) as $line ) {
		$line = trim( $line );
		if ( '' === $line || preg_match( '/^#[^\r\n]{0,200}$/', $line ) || preg_match( '/^User-agent:\s*[A-Za-z0-9._-]{1,60}$/', $line ) || 'Allow: /' === $line ) {
			$out[] = $line;
		}
	}
	return trim( implode( "\n", $out ) );
}

/** Downloads the latest files and stores them. Runs daily and whenever the key is saved. */
function compspy_ai_refresh() {
	$key = compspy_ai_key();
	if ( ! $key ) {
		return false;
	}
	$schema = compspy_ai_get( $key, 'schema.json' );
	$llms   = compspy_ai_get( $key, 'llms.txt' );
	$robots = compspy_ai_get( $key, 'robots.txt' );
	$data   = null === $schema ? null : json_decode( $schema, true );
	if ( ! is_array( $data ) || null === $llms ) {
		update_option( 'compspy_ai_status', array( 'ok' => false, 'at' => time() ), false );
		return false;
	}
	update_option(
		'compspy_ai_files',
		array(
			'schema' => $data,
			'llms'   => $llms,
			'robots' => null === $robots ? '' : compspy_ai_clean_robots( $robots ),
		),
		true
	);
	update_option( 'compspy_ai_status', array( 'ok' => true, 'at' => time() ), false );
	return true;
}

function compspy_ai_files() {
	$files = get_option( 'compspy_ai_files' );
	return is_array( $files ) ? $files : array();
}

// ---------- On the site ----------

/** The business facts as JSON-LD in every page's <head>. Re-encoded here, so only data can come out. */
function compspy_ai_head() {
	$files = compspy_ai_files();
	if ( empty( $files['schema'] ) || ! is_array( $files['schema'] ) ) {
		return;
	}
	$json = wp_json_encode( $files['schema'], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP );
	if ( $json ) {
		echo "\n<!-- CompSpy AI: business facts for AI assistants -->\n<script type=\"application/ld+json\">" . $json . "</script>\n"; // phpcs:ignore WordPress.Security.EscapeOutput -- JSON with < > & escaped.
	}
}
add_action( 'wp_head', 'compspy_ai_head', 5 );

/** Serves /llms.txt from the stored copy (a real llms.txt file on the server, if there is one, wins). */
function compspy_ai_llms() {
	$path = wp_parse_url( isset( $_SERVER['REQUEST_URI'] ) ? wp_unslash( $_SERVER['REQUEST_URI'] ) : '', PHP_URL_PATH ); // phpcs:ignore WordPress.Security.ValidatedSanitizedInput
	$home = wp_parse_url( home_url( '/' ), PHP_URL_PATH );
	if ( rtrim( (string) $home, '/' ) . '/llms.txt' !== $path ) {
		return;
	}
	$files = compspy_ai_files();
	if ( empty( $files['llms'] ) ) {
		return;
	}
	status_header( 200 );
	header( 'Content-Type: text/plain; charset=utf-8' );
	header( 'X-Content-Type-Options: nosniff' );
	header( 'Cache-Control: public, max-age=3600' );
	echo $files['llms']; // phpcs:ignore WordPress.Security.EscapeOutput -- plain text, sent as text/plain with nosniff.
	exit;
}
add_action( 'init', 'compspy_ai_llms', 0 );

/** Adds the AI crawler lines to WordPress's own robots.txt. */
function compspy_ai_robots( $output, $public ) {
	$files = compspy_ai_files();
	if ( ! $public || empty( $files['robots'] ) ) {
		return $output;
	}
	return rtrim( $output ) . "\n\n" . $files['robots'] . "\n";
}
add_filter( 'robots_txt', 'compspy_ai_robots', 99, 2 );

// ---------- Daily refresh ----------

add_action( 'compspy_ai_daily', 'compspy_ai_refresh' );

function compspy_ai_activate() {
	if ( ! compspy_ai_key() && compspy_ai_bundled_key() ) {
		update_option( 'compspy_ai_key', compspy_ai_bundled_key(), false );
	}
	if ( ! wp_next_scheduled( 'compspy_ai_daily' ) ) {
		wp_schedule_event( time() + 60, 'daily', 'compspy_ai_daily' );
	}
	compspy_ai_refresh();
}
register_activation_hook( __FILE__, 'compspy_ai_activate' );

function compspy_ai_deactivate() {
	wp_clear_scheduled_hook( 'compspy_ai_daily' );
}
register_deactivation_hook( __FILE__, 'compspy_ai_deactivate' );

// ---------- Settings > CompSpy AI ----------

function compspy_ai_bg() {
	return 0 === strpos( (string) get_locale(), 'bg' );
}

function compspy_ai_menu() {
	add_options_page( 'CompSpy AI', 'CompSpy AI', 'manage_options', 'compspy-ai', 'compspy_ai_page' );
}
add_action( 'admin_menu', 'compspy_ai_menu' );

function compspy_ai_settings_link( $links ) {
	array_unshift( $links, '<a href="' . esc_url( admin_url( 'options-general.php?page=compspy-ai' ) ) . '">' . ( compspy_ai_bg() ? 'Настройки' : 'Settings' ) . '</a>' );
	return $links;
}
add_filter( 'plugin_action_links_' . plugin_basename( __FILE__ ), 'compspy_ai_settings_link' );

function compspy_ai_page() {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	$bg     = compspy_ai_bg();
	$notice = '';
	if ( isset( $_POST['compspy_ai_key'] ) && check_admin_referer( 'compspy_ai_save' ) ) {
		$key = strtolower( trim( sanitize_text_field( wp_unslash( $_POST['compspy_ai_key'] ) ) ) );
		if ( preg_match( '/^[a-f0-9]{64}$/', $key ) ) {
			update_option( 'compspy_ai_key', $key, false );
			$notice = compspy_ai_refresh() ? ( $bg ? 'Запазено. Файловете са изтеглени.' : 'Saved. The files are downloaded.' ) : ( $bg ? 'Ключът е запазен, но CompSpy не върна файлове. Потвърдете фактите в приложението.' : 'Key saved, but CompSpy returned no files. Confirm your facts in the app.' );
		} else {
			$notice = $bg ? 'Ключът трябва да е 64 знака (цифри и букви a-f).' : 'The key must be 64 characters (digits and letters a-f).';
		}
	} elseif ( isset( $_POST['compspy_ai_refresh'] ) && check_admin_referer( 'compspy_ai_save' ) ) {
		$notice = compspy_ai_refresh() ? ( $bg ? 'Обновено.' : 'Updated.' ) : ( $bg ? 'Не успяхме да обновим. Опитайте след малко.' : 'Could not update. Try again shortly.' );
	}
	$status = get_option( 'compspy_ai_status' );
	$files  = compspy_ai_files();
	?>
	<div class="wrap">
		<h1>CompSpy AI</h1>
		<p><?php echo esc_html( $bg ? 'Помага на ChatGPT, Gemini, Claude и Perplexity да прочетат бизнеса ви. Фактите се променят в приложението на CompSpy, а добавката ги взима сама всеки ден.' : 'Helps ChatGPT, Gemini, Claude and Perplexity read your business. You change the facts in the CompSpy app, and the plugin picks them up by itself every day.' ); ?></p>
		<?php if ( $notice ) : ?>
			<div class="notice notice-info"><p><?php echo esc_html( $notice ); ?></p></div>
		<?php endif; ?>
		<table class="form-table" role="presentation">
			<tr><th scope="row"><?php echo esc_html( $bg ? 'Състояние' : 'Status' ); ?></th><td>
				<?php if ( ! empty( $status['ok'] ) && ! empty( $files['llms'] ) ) : ?>
					<strong style="color:#1C7A52"><?php echo esc_html( $bg ? 'Работи' : 'Working' ); ?></strong>
					· <?php echo esc_html( ( $bg ? 'обновено ' : 'updated ' ) . wp_date( 'd.m.Y H:i', (int) $status['at'] ) ); ?>
					· <a href="<?php echo esc_url( home_url( '/llms.txt' ) ); ?>" target="_blank" rel="noopener">llms.txt</a>
					· <a href="<?php echo esc_url( home_url( '/robots.txt' ) ); ?>" target="_blank" rel="noopener">robots.txt</a>
				<?php else : ?>
					<strong style="color:#B23E28"><?php echo esc_html( $bg ? 'Още не работи' : 'Not working yet' ); ?></strong>
					· <?php echo esc_html( $bg ? 'Потвърдете фактите в приложението (AI видимост) и натиснете „Обнови“.' : 'Confirm your facts in the app (AI visibility) and press “Update”.' ); ?>
				<?php endif; ?>
			</td></tr>
		</table>
		<form method="post">
			<?php wp_nonce_field( 'compspy_ai_save' ); ?>
			<table class="form-table" role="presentation">
				<tr><th scope="row"><label for="compspy_ai_key"><?php echo esc_html( $bg ? 'Ключ на сайта' : 'Site key' ); ?></label></th><td>
					<input name="compspy_ai_key" id="compspy_ai_key" class="large-text code" value="<?php echo esc_attr( compspy_ai_key() ); ?>" maxlength="64" autocomplete="off">
					<p class="description"><?php echo esc_html( $bg ? 'Попълва се сам, ако сте изтеглили добавката от приложението.' : 'Filled in for you if you downloaded the plugin from the app.' ); ?></p>
				</td></tr>
			</table>
			<p class="submit">
				<button type="submit" class="button button-primary"><?php echo esc_html( $bg ? 'Запази' : 'Save' ); ?></button>
				<button type="submit" name="compspy_ai_refresh" value="1" class="button"><?php echo esc_html( $bg ? 'Обнови' : 'Update' ); ?></button>
			</p>
		</form>
		<p class="description"><?php echo esc_html( $bg ? 'Ако на сървъра има истински файл robots.txt или llms.txt, той има предимство. Тогава добавете редовете от приложението ръчно.' : 'If the server has a real robots.txt or llms.txt file, that file wins. Then add the lines from the app by hand.' ); ?></p>
	</div>
	<?php
}
