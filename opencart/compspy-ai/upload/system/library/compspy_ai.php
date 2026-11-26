<?php
/**
 * CompSpy AI for OpenCart: helps ChatGPT, Gemini, Claude and Perplexity read the business.
 *
 * - head(): the business facts as JSON-LD, printed before </head> (install.xml adds the call to the header)
 * - once a day, after the page has been sent: downloads the latest files from https://compspy.com/ai/<key>/
 *   and writes llms.txt in the store root
 *
 * Safety rules it keeps:
 * - It never changes robots.txt. (Version 1.0.0 added a marked block; this version removes that block, and only that.)
 * - It never overwrites an llms.txt it did not write. If the store has its own, that one stays.
 * - Nothing it does can stop a page: every step is inside an error guard, the download runs after the page
 *   is sent where the server allows it, and a failure keeps the last good copy or prints nothing.
 * - CompSpy can switch every copy off from its side ("410 Gone"): it then prints nothing and removes its llms.txt.
 * - Written for PHP 5.6 and newer, so it also runs on old OpenCart 2 servers.
 *
 * The facts are managed in the CompSpy app. Nothing about visitors is sent anywhere.
 */
class CompspyAi {
	const VERSION = '1.1.0';
	const BASE = 'https://compspy.com/ai/';
	const BEGIN = '# BEGIN CompSpy AI';
	const END = '# END CompSpy AI';

	/** Where the files come from (changed only by the tests). */
	public static $base = self::BASE;
	/** Set by the tests to refresh straight away instead of after the page is sent. */
	public static $now = false;
	private static $scheduled = false;

	/** The business's public site key, from compspy_ai_key.php (added when the extension was downloaded). */
	/** Where the files come from: compspy.com, or COMPSPY_AI_BASE when a test store defines it in config.php. */
	private static function base() {
		return defined('COMPSPY_AI_BASE') && self::BASE === self::$base ? COMPSPY_AI_BASE : self::$base;
	}

	public static function key() {
		$file = dirname(__FILE__) . '/compspy_ai_key.php';
		$key = is_file($file) ? include $file : '';
		return is_string($key) && preg_match('/^[a-f0-9]{64}$/', $key) ? $key : '';
	}

	public static function root() {
		return defined('DIR_APPLICATION') ? dirname(rtrim(DIR_APPLICATION, '/\\')) . '/' : '';
	}

	private static function stateFile() {
		return (defined('DIR_CACHE') ? DIR_CACHE : sys_get_temp_dir() . '/') . 'compspy_ai.json';
	}

	public static function state() {
		$file = self::stateFile();
		$s = is_file($file) ? json_decode((string) @file_get_contents($file), true) : null;
		return is_array($s) ? $s : array();
	}

	private static function saveState($state) {
		@file_put_contents(self::stateFile(), json_encode($state), LOCK_EX);
	}

	/** One file from CompSpy: array(status code, body or null). Code 0 means CompSpy could not be reached. */
	private static function get($url, $timeout) {
		$body = false;
		$code = 0;
		if (function_exists('curl_init')) {
			$ch = curl_init($url);
			curl_setopt_array($ch, array(CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $timeout, CURLOPT_CONNECTTIMEOUT => $timeout, CURLOPT_FOLLOWLOCATION => false, CURLOPT_USERAGENT => 'CompSpy-AI-OpenCart/' . self::VERSION));
			$body = curl_exec($ch);
			$code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
			curl_close($ch);
		} elseif (ini_get('allow_url_fopen')) {
			$ctx = stream_context_create(array('http' => array('timeout' => $timeout, 'user_agent' => 'CompSpy-AI-OpenCart/' . self::VERSION, 'ignore_errors' => true, 'follow_location' => 0)));
			$body = @file_get_contents($url, false, $ctx);
			$code = isset($http_response_header[0]) && preg_match('/\s(\d{3})\s/', $http_response_header[0], $m) ? (int) $m[1] : 0;
		}
		$ok = 200 === $code && is_string($body) && strlen($body) > 0 && strlen($body) < 200000;
		return array($code, $ok ? $body : null);
	}

	/** The facts must be a schema.org object we recognise, or nothing is used. */
	public static function validSchema($data) {
		return is_array($data) && isset($data['@context']) && is_string($data['@context']) && false !== strpos($data['@context'], 'schema.org')
			&& ((isset($data['@type']) && is_string($data['@type'])) || (isset($data['@graph']) && is_array($data['@graph'])));
	}

	/** robots.txt without the block version 1.0.0 added. Everything else is left exactly as it was. */
	public static function withoutOurRobotsBlock($current) {
		$current = (string) $current;
		if (false === strpos($current, self::BEGIN) || false === strpos($current, self::END)) {
			return $current;
		}
		$out = preg_replace('/\n*' . preg_quote(self::BEGIN, '/') . '.*?' . preg_quote(self::END, '/') . '\n?/s', "\n", $current);
		return is_string($out) ? rtrim($out) . "\n" : $current;
	}

	/** Writes llms.txt only when there is none, or when the one there is the one we wrote last time. */
	private static function writeLlms($file, $content, &$state) {
		$ours = !empty($state['llms_hash']);
		if (is_file($file)) {
			$now = (string) @file_get_contents($file);
			if (!$ours || md5($now) !== $state['llms_hash']) {
				return 'theirs';
			}
			if ($now === $content) {
				return 'written';
			}
		}
		if ((is_file($file) && !is_writable($file)) || (!is_file($file) && !is_writable(dirname($file)))) {
			return 'not_writable';
		}
		if (false === @file_put_contents($file, $content, LOCK_EX)) {
			return 'not_writable';
		}
		$state['llms_hash'] = md5($content);
		return 'written';
	}

	/** Removes our llms.txt, but only if nobody has changed it since we wrote it. */
	private static function removeLlms($file, &$state) {
		if (!empty($state['llms_hash']) && is_file($file) && md5((string) @file_get_contents($file)) === $state['llms_hash']) {
			@unlink($file);
		}
		unset($state['llms_hash']);
	}

	/** Downloads the latest files and puts them in place. Returns true when it worked. */
	public static function refresh($timeout = 3) {
		$key = self::key();
		if (!$key) {
			return false;
		}
		$state = self::state();
		$state['tried'] = time(); // saved first, so a slow CompSpy is tried by one visit, not by every visit
		self::saveState($state);
		$root = self::root();

		$res = self::get(self::base() . $key . '/schema.json', $timeout);
		if (410 === $res[0]) {
			// CompSpy's off switch.
			if ($root) {
				self::removeLlms($root . 'llms.txt', $state);
			}
			unset($state['schema']);
			$state['ok'] = false;
			$state['stopped'] = true;
			self::saveState($state);
			return false;
		}
		$data = null === $res[1] ? null : json_decode($res[1], true);
		$llms = self::validSchema($data) ? self::get(self::base() . $key . '/llms.txt', $timeout) : array(0, null);
		if (!self::validSchema($data) || null === $llms[1]) {
			$state['ok'] = false;
			self::saveState($state);
			return false;
		}
		$state['schema'] = $data;
		$state['ok'] = true;
		$state['stopped'] = false;
		$state['at'] = time();
		if ($root) {
			$state['llms'] = self::writeLlms($root . 'llms.txt', $llms[1], $state);
			$robots = $root . 'robots.txt';
			if (is_file($robots) && is_writable($robots)) {
				$now = (string) @file_get_contents($robots);
				$clean = self::withoutOurRobotsBlock($now);
				if ($clean !== $now) {
					@file_put_contents($robots, $clean, LOCK_EX);
				}
			}
		}
		self::saveState($state);
		return true;
	}

	/** Runs refresh() inside a guard. */
	public static function safeRefresh() {
		try {
			self::refresh();
		} catch (\Exception $e) {
			return;
		} catch (\Throwable $e) {
			return;
		}
	}

	/** Refreshes after the page has been sent (PHP-FPM), so no visitor waits for CompSpy. */
	private static function scheduleRefresh() {
		if (self::$scheduled) {
			return;
		}
		self::$scheduled = true;
		if (self::$now) {
			self::safeRefresh();
			return;
		}
		register_shutdown_function(function () {
			if (function_exists('fastcgi_finish_request')) {
				@fastcgi_finish_request();
			}
			CompspyAi::safeRefresh();
		});
	}

	/** The JSON-LD for the page head. Never throws, never prints anything but the facts. */
	public static function head() {
		try {
			$state = self::state();
			if (!self::key()) {
				return '';
			}
			if (empty($state['tried']) || time() - (int) $state['tried'] > 86400) {
				self::scheduleRefresh();
				$state = self::state();
			}
			if (!empty($state['stopped']) || empty($state['schema']) || !self::validSchema($state['schema'])) {
				return '';
			}
			$flags = defined('JSON_UNESCAPED_SLASHES') ? JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP : JSON_HEX_TAG | JSON_HEX_AMP;
			$json = json_encode($state['schema'], $flags);
			return $json ? "\n<!-- CompSpy AI: business facts for AI assistants -->\n<script type=\"application/ld+json\">" . $json . "</script>\n" : '';
		} catch (\Exception $e) {
			return '';
		} catch (\Throwable $e) {
			return '';
		}
	}
}
