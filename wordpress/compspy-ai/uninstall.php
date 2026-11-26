<?php
// Deleting the plugin removes everything it stored. It never wrote files or changed robots.txt, so nothing else is left.
defined( 'WP_UNINSTALL_PLUGIN' ) || exit;
foreach ( array( 'compspy_ai_key', 'compspy_ai_files', 'compspy_ai_status', 'compspy_ai_mode', 'compspy_ai_error', 'compspy_ai_force_schema' ) as $compspy_ai_option ) {
	delete_option( $compspy_ai_option );
}
wp_clear_scheduled_hook( 'compspy_ai_daily' );
