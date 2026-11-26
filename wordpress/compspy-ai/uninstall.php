<?php
// Removes everything CompSpy AI stored when the plugin is deleted.
defined( 'WP_UNINSTALL_PLUGIN' ) || exit;
delete_option( 'compspy_ai_key' );
delete_option( 'compspy_ai_files' );
delete_option( 'compspy_ai_status' );
wp_clear_scheduled_hook( 'compspy_ai_daily' );
