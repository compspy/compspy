# CompSpy AI connector

Businesses can connect Claude or ChatGPT to CompSpy and ask questions about websites and rivals they already track. Try “Which rivals cut prices on my products in the last seven days?” or “Which new Meta ads did my rivals start?”

The connector is included in active Spy Plus, Agency and CompSpy AI Agency plans, including eligible trials that are still running. Each connection is tied to one signed-in person and one business account. The limit is 2,000 tool calls per connection per UTC day.

## Switch it on

1. After merging the changes, open the CompSpy project in Supabase and go to **SQL Editor → New query**. Paste and run [`supabase/migrations/20261201000000_mcp.sql`](../supabase/migrations/20261201000000_mcp.sql). It can be run again safely.
2. Confirm the Vercel deployment has the existing `SUPABASE_URL` and `SUPABASE_SECRET_KEY` variables. The connector uses those variables, the existing CompSpy login and its own OAuth tables.
3. Verify that `https://compspy.com/.well-known/oauth-protected-resource/mcp` and `https://compspy.com/.well-known/oauth-authorization-server` return JSON. A request to `https://compspy.com/mcp` without a token should return HTTP 401 and advertise the resource metadata in its `WWW-Authenticate` header.

To pause the connector, set `MCP_OFF=1` in Vercel and redeploy. The connector and its OAuth endpoints will return HTTP 503. Remove the variable and redeploy to resume service. Businesses can disconnect individual apps from CompSpy Settings.

## Test with MCP Inspector

1. Run `npx @modelcontextprotocol/inspector@latest`. Use the local address printed by Inspector.
2. Select **Streamable HTTP**, enter `https://compspy.com/mcp`, and follow Inspector’s OAuth connection prompts. Sign in to CompSpy, choose an eligible account and select **Allow**.
3. Run `list_projects` and copy one project ID into `get_rival_changes`. Try a project ID from a different account or a rival the project does not track. Expect a “not found” response.
4. Disconnect the app in CompSpy Settings, then try the same connection again. Expect an authentication error until you connect again.

## Test with Claude

1. In Claude, open **Settings → Connectors → Add custom connector**. Name it **CompSpy**, paste `https://compspy.com/mcp` and select **Connect**.
2. Sign in with your usual CompSpy login. Check the app name and return domain, choose your business account, and select **Allow**. If Claude shows a separate tool toggle, enable CompSpy for the conversation.
3. Ask for the sites in the connected account, then ask which rivals cut prices this week or started new Meta ads. Confirm the answer against CompSpy.
4. In CompSpy **Settings → Connect to Claude or ChatGPT**, check the last-used time and select **Disconnect**. Verify that Claude must connect again to read data.

Claude’s callback paths on `claude.ai` and `claude.com` are both accepted when registered by the client. [Claude setup guide](https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp)

## Test with ChatGPT

Open **ChatGPT Plugins**, select the plus button and choose **Add custom MCP server**. Enter **CompSpy** and the public connector URL, select OAuth and use dynamic client registration if prompted. Create and install the plugin, then select it in a conversation. Availability depends on ChatGPT account and workspace policies. The OAuth flow supports the stable ChatGPT callback and callback-ID-specific redirects. [ChatGPT setup guide](https://developers.openai.com/apps-sdk/deploy/connect-chatgpt) · [OAuth details](https://developers.openai.com/apps-sdk/build/auth)

## What the AI app can see

| Tool | Data from the selected account |
| --- | --- |
| `list_projects` | Websites, names, agency client labels, tracked rivals, plan and last report dates |
| `get_overview` | Saved dashboard facts, suggested actions and product matches |
| `get_rival_changes` | Saved changes on the project’s website and tracked rivals, filterable by date, host and change type |
| `get_price_comparison` | Saved product matches and price gaps |
| `get_rival_products` | Saved product names, prices, regular prices and stock for a tracked rival |
| `get_rival_ads` | Active Meta ads, public Ad Library links and recent ad changes |
| `get_reviews` | Saved ratings and review counts, rating changes and low-rating events |
| `get_ai_visibility` | Profile confirmation, files available from CompSpy, saved website checks and visibility score |
| `get_latest_report` | The latest saved report in plain text |

The connector reads data CompSpy already stores. AI visibility checks reflect the most recent stored observation of the website. The review tool excludes review text. The latest report can contain any text originally included in that report. Results are capped at 20 KB of JSON text. Lists and reports return a continuation offset when more content is available.

## Privacy note for legal review

The connector gives the AI app chosen by the business read-only access to that business’s own CompSpy data, including monitoring results for the websites and rivals in the approved account. A person must sign in and approve access for an account they belong to. They can revoke their connection at any time. Revocation stops future access through CompSpy. Data already sent to the AI app is subject to that app’s policies.
