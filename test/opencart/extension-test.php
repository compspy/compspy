<?php
// Runs the CompSpy AI OpenCart extension: applies install.xml to OpenCart 3's header files the way OCMOD does, and
// runs system/library/compspy_ai.php against a local copy of the compspy.com files.
// Usage: php extension-test.php <port of a php -S server running test/opencart/fixtures/router.php>
// Called by test/opencart-extension.test.ts; prints "ALL OPENCART CHECKS PASSED".
// The real-OpenCart tests (Docker) are in test/opencart/docker/.
function check($ok, $what) { if (!$ok) { fwrite(STDERR, "FAILED: $what\n"); exit(1); } }

$ext = dirname(__DIR__, 2) . '/opencart/compspy-ai';
$tmp = sys_get_temp_dir() . '/cs-oc-' . getmypid();
@mkdir("$tmp/catalog", 0777, true);
@mkdir("$tmp/cache", 0777, true);
$keyFile = "$ext/upload/system/library/compspy_ai_key.php";
register_shutdown_function(function () use ($keyFile) { @unlink($keyFile); });

// 1. install.xml finds its places in OpenCart 3.0's files (the exact lines from 3.0.4.1), and the patched
//    controller code is valid PHP that survives a broken or missing library.
$xml = simplexml_load_file("$ext/install.xml");
$header = "\t\t\$data['menu'] = \$this->load->controller('common/menu');\n\n\t\treturn \$this->load->view('common/header', \$data);\n\t}\n}\n";
$twig = "<link href=\"catalog/view/theme/default/stylesheet/stylesheet.css\" rel=\"stylesheet\">\n</head>\n<body>\n";
$applied = array();
foreach ($xml->file as $file) {
	$path = (string) $file['path'];
	$target = strpos($path, 'header.php') !== false ? $header : (strpos($path, '.twig') !== false ? $twig : null);
	foreach ($file->operation as $op) {
		check((string) $op['error'] === 'skip', "every change in $path is skipped, not fatal, when a theme differs");
	}
	if (null === $target) continue;
	$op = $file->operation;
	$search = trim((string) $op->search);
	check(strpos($target, $search) !== false, "search text found in $path");
	$applied[$path] = str_replace($search, (string) $op->add . $search, $target);
}
$code = (string) $xml->file[0]->operation->add;
check(strpos($applied['catalog/controller/common/header.php'], "\\CompspyAi::head();\n") !== false, 'header controller calls the library');
check(strpos($applied['catalog/view/theme/*/template/common/header.twig'], "{{ compspy_ai }}</head>") !== false, 'header template prints it before </head>');
file_put_contents("$tmp/patched.php", "<?php\nfunction patched_header() {\n\$data = array();\n" . $code . "\nreturn \$data['compspy_ai'];\n}\n");
exec('php -l ' . escapeshellarg("$tmp/patched.php"), $lint, $rc);
check($rc === 0, 'the patched header controller is valid PHP');

// 2. The library, with a key and a local copy of the files.
define('DIR_APPLICATION', "$tmp/catalog/");
define('DIR_CACHE', "$tmp/cache/");
define('DIR_SYSTEM', "$tmp/no-system/");
require "$tmp/patched.php";
check(patched_header() === '', 'a missing library leaves the header empty, no error');
require "$ext/upload/system/library/compspy_ai.php";
check(CompspyAi::key() === '', 'no key file: nothing to do');
check(CompspyAi::head() === '', 'and nothing in the head');

$key = str_repeat('cd', 32);
file_put_contents($keyFile, "<?php\nreturn '$key';\n");
CompspyAi::$base = 'http://127.0.0.1:' . $argv[1] . '/ai/';
$storeRobots = "User-agent: *\nDisallow: /*?page=\$\n";
file_put_contents("$tmp/robots.txt", $storeRobots . "\n# BEGIN CompSpy AI\nUser-agent: GPTBot\nAllow: /\n# END CompSpy AI\n");
check(CompspyAi::head() === '' && !is_file("$tmp/llms.txt"), 'the first visit sends the page without waiting for CompSpy (the download runs after it)');
check(CompspyAi::refresh() === true, 'the download works');
$head = CompspyAi::head();
check(substr_count($head, '</script>') === 1, "facts can't close the script tag early: $head");
check(strpos($head, '"@type":"OnlineStore"') !== false, 'JSON-LD is in the head');
$llms = file_get_contents(__DIR__ . "/fixtures/www/ai/$key/llms.txt");
check(file_get_contents("$tmp/llms.txt") === $llms, 'llms.txt is written in the store root');
check(file_get_contents("$tmp/robots.txt") === $storeRobots, 'robots.txt: only the old CompSpy block is removed, the store\'s lines stay exactly');
check(CompspyAi::withoutOurRobotsBlock($storeRobots) === $storeRobots, 'a robots.txt without our block is never touched');
check(CompspyAi::withoutOurRobotsBlock('') === '', 'an empty robots.txt stays empty');

// Within a day it doesn't fetch again, and a failed fetch keeps the last good head.
$state = CompspyAi::state();
check($state['ok'] === true && $state['llms'] === 'written', 'state records what was written');
CompspyAi::$base = 'http://127.0.0.1:1/ai/';
check(CompspyAi::head() === $head, 'no refetch within a day');
check(CompspyAi::refresh(1) === false && CompspyAi::head() === $head, 'CompSpy down: the last good copy stays');

// An llms.txt the store wrote itself is never overwritten.
CompspyAi::$base = 'http://127.0.0.1:' . $argv[1] . '/ai/';
file_put_contents("$tmp/llms.txt", "# The store's own\n");
check(CompspyAi::refresh() === true, 'refresh works');
check(file_get_contents("$tmp/llms.txt") === "# The store's own\n", 'a changed or foreign llms.txt is left alone');
check(CompspyAi::state()['llms'] === 'theirs', 'and the state says so');
unlink("$tmp/llms.txt");
CompspyAi::refresh();
check(file_get_contents("$tmp/llms.txt") === $llms, 'once it is gone, ours is written again');

// CompSpy's off switch: 410 Gone stops the head and removes our (unchanged) llms.txt.
$off = str_repeat('ee', 32);
file_put_contents($keyFile, "<?php\nreturn '$off';\n");
check(CompspyAi::refresh() === false, '410 is not a success');
check(CompspyAi::head() === '', 'switched off: nothing in the head');
check(!is_file("$tmp/llms.txt"), 'switched off: our llms.txt is removed');
check(file_get_contents("$tmp/robots.txt") === $storeRobots, 'and robots.txt is still the store\'s own');

// A broken answer is never used.
check(CompspyAi::validSchema(array('@context' => 'https://schema.org', '@graph' => array())) === true, 'a schema.org graph is accepted');
check(CompspyAi::validSchema(array('foo' => 'bar')) === false && CompspyAi::validSchema('x') === false, 'anything else is refused');

echo "ALL OPENCART CHECKS PASSED\n";
