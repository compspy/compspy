=== CompSpy AI ===
Contributors: compspy
Tags: ai, llms.txt, schema, structured data, chatgpt
Requires at least: 5.3
Tested up to: 6.8
Requires PHP: 7.0
Stable tag: 1.1.0
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Helps ChatGPT, Gemini, Claude and Perplexity read your business and recommend it.

== Description ==

CompSpy AI puts the facts you confirmed in the CompSpy app on your WordPress site, in the places AI assistants look:

* Structured data (schema.org JSON-LD) with your business details in every page's head
* /llms.txt: a short summary of your business, key pages and products

Safe by design:

* Nothing reaches your site until you have seen the preview and pressed "Go live".
* It writes no files on your server and never changes robots.txt. Deleting the plugin leaves your site exactly as it was.
* If Yoast SEO, Rank Math, All in One SEO or another SEO plugin already adds your company facts, CompSpy AI leaves them alone and adds none of its own.
* A real llms.txt file, or one from another plugin, always wins. CompSpy AI only fills the gap.
* If anything goes wrong, the plugin switches itself off quietly and tells you in Settings > CompSpy AI.

The plugin downloads the latest version from compspy.com once a day. It sends nothing about your visitors anywhere.

You need a CompSpy account: https://compspy.com/bg/ai-vidimost/

== Installation ==

1. In the CompSpy app, open "AI видимост" and download the plugin. Your site key is already inside.
2. In WordPress, go to Plugins > Add New > Upload Plugin, choose the file and click Activate.
3. Open Settings > CompSpy AI, check the preview and press "Go live".

== External services ==

Once a day, and when you press "Update", the plugin requests https://compspy.com/ai/<your site key>/schema.json and llms.txt. These hold only the facts you confirmed in the CompSpy app. No visitor data is sent. Privacy policy: https://compspy.com/bg/poveritelnost/

== Changelog ==

= 1.1.0 =
* Preview first: nothing is added until you press Go live.
* No longer changes robots.txt.
* Leaves company facts to Yoast SEO, Rank Math, All in One SEO and other SEO plugins when they are active.
* Serves llms.txt only when nothing else does.
* Every part runs inside an error guard; an error switches the plugin off quietly.
* Stops when CompSpy switches it off.

= 1.0.0 =
* First version.
