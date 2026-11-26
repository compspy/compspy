<?php
// Runs the CompSpy AI OpenCart extension: applies install.xml to OpenCart 3's header files the way OCMOD does, and
// runs system/library/compspy_ai.php against a local copy of the compspy.com files.
// Usage: php extension-test.php <port of a php -S server serving test/opencart/fixtures/www>
// Called by test/opencart-extension.test.ts; prints "ALL OPENCART CHECKS PASSED".
function check($ok, $what) { if (!$ok) { fwrite(STDERR, "FAILED: $what\n"); exit(1); } }

$ext = dirname(__DIR__, 2) . '/opencart/compspy-ai';
$tmp = sys_get_temp_dir() . '/cs-oc-' . getmypid();
@mkdir("$tmp/catalog", 0777, true);
@mkdir("$tmp/cache", 0777, true);

// 1. install.xml finds its places in OpenCart 3.0's files (the exact lines from 3.0.4.1).
$xml = simplexml_load_file("$ext/install.xml");
$header = "\t\t\$data['menu'] = \$this->load->controller('common/menu');\n\n\t\treturn \$this->load->view('common/header', \$data);\n\t}\n}\n";
$twig = "<link href=\"catalog/view/theme/default/stylesheet/stylesheet.css\" rel=\"stylesheet\">\n</head>\n<body>\n";
$applied = array();
foreach ($xml->file as $file) {
	$path = (string) $file['path'];
	$target = strpos($path, 'header.php') !== false ? $header : (strpos($path, '.twig') !== false ? $twig : null);
	if (null === $target) continue;
	$op = $file->operation;
	$search = trim((string) $op->search);
	check(strpos($target, $search) !== false, "search text found in $path");
	$applied[$path] = str_replace($search, (string) $op->add . $search, $target);
}
check(strpos($applied['catalog/controller/common/header.php'], "\\CompspyAi::head();\n") !== false, 'header controller calls the library');
check(strpos($applied['catalog/view/theme/*/template/common/header.twig'], "{{ compspy_ai }}</head>") !== false, 'header template prints it before </head>');

// 2. The library, with a key and a local copy of the files.
define('DIR_APPLICATION', "$tmp/catalog/");
define('DIR_CACHE', "$tmp/cache/");
require "$ext/upload/system/library/compspy_ai.php";
check(CompspyAi::key() === '', 'no key file: nothing to do');
check(CompspyAi::head() === '', 'and nothing in the head');

$key = str_repeat('cd', 32);
file_put_contents("$ext/upload/system/library/compspy_ai_key.php", "<?php\nreturn '$key';\n");
CompspyAi::$base = 'http://127.0.0.1:' . $argv[1] . '/ai/';
file_put_contents("$tmp/robots.txt", "User-agent: *\nDisallow: /*?page=\$\n");
$head = CompspyAi::head();
@unlink("$ext/upload/system/library/compspy_ai_key.php");
check(substr_count($head, '</script>') === 1, "facts can't close the script tag early: $head");
check(strpos($head, '"@type":"OnlineStore"') !== false, 'JSON-LD is in the head');
check(file_get_contents("$tmp/llms.txt") === file_get_contents(__DIR__ . "/fixtures/www/ai/$key/llms.txt"), 'llms.txt is written in the store root');
$robots = file_get_contents("$tmp/robots.txt");
check(strpos($robots, "User-agent: *\nDisallow: /*?page=\$\n\n# BEGIN CompSpy AI\n") === 0, "the store's own robots.txt lines stay first: $robots");
check(strpos($robots, "User-agent: GPTBot\nAllow: /") !== false, 'the AI bots are let in');
check(strpos($robots, 'evil.example') === false && substr_count($robots, 'Disallow') === 1, "fetched lines can't block the site");

// Running again replaces the block instead of adding a second one.
check(CompspyAi::mergeRobots($robots, "User-agent: ClaudeBot\nAllow: /") === "User-agent: *\nDisallow: /*?page=\$\n\n# BEGIN CompSpy AI\nUser-agent: ClaudeBot\nAllow: /\n# END CompSpy AI\n", 'one CompSpy block at most');
check(CompspyAi::mergeRobots('', 'User-agent: X') === "# BEGIN CompSpy AI\nUser-agent: X\n# END CompSpy AI\n", 'a missing robots.txt is created');

// Within a day it doesn't fetch again, and a failed fetch keeps the last good head.
$state = CompspyAi::state();
check($state['ok'] === true && $state['llms'] === true && $state['robots'] === true, 'state records what was written');
CompspyAi::$base = 'http://127.0.0.1:1/ai/';
check(CompspyAi::head() === $head, 'no refetch within a day');

echo "ALL OPENCART CHECKS PASSED\n";
