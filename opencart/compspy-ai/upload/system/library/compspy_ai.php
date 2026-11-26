<?php
/**
 * CompSpy AI for OpenCart: helps ChatGPT, Gemini, Claude and Perplexity read the business.
 *
 * - head(): the business facts as JSON-LD, printed before </head> (install.xml adds the call to the header)
 * - once a day: downloads the latest files from https://compspy.com/ai/<key>/, writes llms.txt in the store root
 *   and keeps a marked block of AI crawler "Allow" lines in robots.txt
 *
 * The facts are managed in the CompSpy app. Nothing about visitors is sent anywhere.
 */
class CompspyAi {
	const VERSION = '1.0.0';
	const BASE = 'https://compspy.com/ai/';
	const BEGIN = '# BEGIN CompSpy AI';
	const END = '# END CompSpy AI';

	/** Where the files come from (changed only by the tests). */
	public static $base = self::BASE;

	/** The business's public site key, from compspy_ai_key.php (added when the extension was downloaded). */
	public static function key() {
		$file = __DIR__ . '/compspy_ai_key.php';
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
		$s = is_file(self::stateFile()) ? json_decode((string) file_get_contents(self::stateFile()), true) : null;
		return is_array($s) ? $s : array();
	}

	private static function get($url, $timeout) {
		if (function_exists('curl_init')) {
			$ch = curl_init($url);
			curl_setopt_array($ch, array(CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $timeout, CURLOPT_CONNECTTIMEOUT => $timeout, CURLOPT_FOLLOWLOCATION => false, CURLOPT_USERAGENT => 'CompSpy-AI-OpenCart/' . self::VERSION));
			$body = curl_exec($ch);
			$code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
			curl_close($ch);
		} else {
			$ctx = stream_context_create(array('http' => array('timeout' => $timeout, 'user_agent' => 'CompSpy-AI-OpenCart/' . self::VERSION, 'ignore_errors' => true)));
			$body = @file_get_contents($url, false, $ctx);
			$code = isset($http_response_header[0]) && preg_match('/\s(\d{3})\s/', $http_response_header[0], $m) ? (int) $m[1] : 0;
		}
		return 200 === $code && is_string($body) && strlen($body) > 0 && strlen($body) < 200000 ? $body : null;
	}

	/** Keeps only lines that let named crawlers in, so nothing fetched can block a site. */
	public static function cleanRobots($text) {
		$out = array();
		foreach (preg_split('/\r?\n/', (string) $text) as $line) {
			$line = trim($line);
			if ('' === $line || preg_match('/^#[^\r\n]{0,200}$/', $line) || preg_match('/^User-agent:\s*[A-Za-z0-9._-]{1,60}$/', $line) || 'Allow: /' === $line) {
				$out[] = $line;
			}
		}
		return trim(implode("\n", $out));
	}

	/** robots.txt with our marked block replaced (or added), and everything else left as it was. */
	public static function mergeRobots($current, $lines) {
		$current = (string) $current;
		$pattern = '/\n*' . preg_quote(self::BEGIN, '/') . '.*?' . preg_quote(self::END, '/') . '\n*/s';
		$base = rtrim(preg_replace($pattern, "\n", $current));
		$block = self::BEGIN . "\n" . $lines . "\n" . self::END;
		return ('' === $base ? '' : $base . "\n\n") . $block . "\n";
	}

	private static function write($file, $content) {
		if (is_file($file) && file_get_contents($file) === $content) {
			return true;
		}
		if ((is_file($file) && !is_writable($file)) || (!is_file($file) && !is_writable(dirname($file)))) {
			return false;
		}
		return false !== file_put_contents($file, $content, LOCK_EX);
	}

	/** Downloads the latest files and puts them in place. Returns true when it worked. */
	public static function refresh($timeout = 4) {
		$key = self::key();
		if (!$key) {
			return false;
		}
		$schema = self::get(self::$base . $key . '/schema.json', $timeout);
		$data = null === $schema ? null : json_decode($schema, true);
		$llms = is_array($data) ? self::get(self::$base . $key . '/llms.txt', $timeout) : null;
		$state = self::state();
		$state['tried'] = time();
		if (!is_array($data) || null === $llms) {
			$state['ok'] = false;
			@file_put_contents(self::stateFile(), json_encode($state), LOCK_EX);
			return false;
		}
		$robots = self::get(self::$base . $key . '/robots.txt', $timeout);
		$root = self::root();
		$state['schema'] = $data;
		$state['ok'] = true;
		$state['at'] = time();
		$state['llms'] = $root && self::write($root . 'llms.txt', $llms);
		if ($root && null !== $robots && '' !== self::cleanRobots($robots)) {
			$file = $root . 'robots.txt';
			$state['robots'] = self::write($file, self::mergeRobots(is_file($file) ? file_get_contents($file) : '', self::cleanRobots($robots)));
		}
		@file_put_contents(self::stateFile(), json_encode($state), LOCK_EX);
		return true;
	}

	/** The JSON-LD for the page head. Refreshes first when the last try was more than a day ago. */
	public static function head() {
		try {
			$state = self::state();
			if (self::key() && (empty($state['tried']) || time() - (int) $state['tried'] > 86400)) {
				self::refresh();
				$state = self::state();
			}
			if (empty($state['schema']) || !is_array($state['schema'])) {
				return '';
			}
			$json = json_encode($state['schema'], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP);
			return $json ? "\n<!-- CompSpy AI: business facts for AI assistants -->\n<script type=\"application/ld+json\">" . $json . "</script>\n" : '';
		} catch (\Exception $e) {
			return '';
		} catch (\Throwable $e) {
			return '';
		}
	}
}
