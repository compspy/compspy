<?php
// php -S router for the OpenCart tests: the files of key cd…cd come from www/, key ee…ee answers "410 Gone"
// (CompSpy's off switch), key ff…ff hangs for 20 seconds (a slow CompSpy), anything else is a 404.
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if (strpos($path, '/ai/' . str_repeat('ee', 32) . '/') === 0) {
	http_response_code(410);
	echo "gone\n";
	return true;
}
if (strpos($path, '/ai/' . str_repeat('ff', 32) . '/') === 0) {
	sleep(20);
	http_response_code(503);
	return true;
}
$file = __DIR__ . '/www' . $path;
if (strpos(realpath($file) ?: '', realpath(__DIR__ . '/www')) === 0 && is_file($file)) {
	header('Content-Type: text/plain; charset=utf-8');
	readfile($file);
	return true;
}
http_response_code(404);
echo "not found\n";
return true;
