=== CompSpy AI ===
Contributors: compspy
Tags: ai, llms.txt, schema, structured data, chatgpt
Requires at least: 5.8
Tested up to: 6.8
Requires PHP: 7.4
Stable tag: 1.0.0
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Helps ChatGPT, Gemini, Claude and Perplexity read your business and recommend it.

== Description ==

CompSpy AI puts the facts you confirmed in the CompSpy app on your WordPress site, in the places AI assistants look:

* Structured data (schema.org JSON-LD) with your business details in every page's head
* /llms.txt: a short summary of your business, key pages and products
* robots.txt lines that let the AI assistants' crawlers in (OAI-SearchBot, ChatGPT-User, GPTBot, PerplexityBot, Claude-SearchBot, ClaudeBot, Google-Extended)

The plugin downloads the latest version from compspy.com once a day. It sends nothing about your visitors anywhere.

You need a CompSpy account: https://compspy.com/bg/ai-vidimost/

== Installation ==

1. In the CompSpy app, open "AI видимост" and download the plugin. Your site key is already inside.
2. In WordPress, go to Plugins > Add New > Upload Plugin, choose the file and click Activate.

That's it. Settings > CompSpy AI shows whether it works.

== External services ==

Once a day, and when you press "Update", the plugin requests https://compspy.com/ai/<your site key>/schema.json, llms.txt and robots.txt. These hold only the facts you confirmed in the CompSpy app. No visitor data is sent. Privacy policy: https://compspy.com/bg/poveritelnost/

== Changelog ==

= 1.0.0 =
* First version.
