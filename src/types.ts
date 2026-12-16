/** One product as seen on a rival's site at a point in time. */
export interface Product {
  /** Stable key: canonical product URL, or SKU when there is no URL. */
  id: string;
  name: string;
  url?: string;
  /** Current selling price. */
  price?: number;
  /** Regular price when the product is on sale. */
  regularPrice?: number;
  currency?: string;
  inStock?: boolean;
  /** Product picture URL from the shop's own feed. Used for the "new product" change only, never stored with the snapshot. */
  image?: string;
}

/** How products were found, so reports can say how complete the data is. */
export type ProductSource = "shopify" | "woocommerce" | "jsonld" | "none";

export interface WebsiteSnapshot {
  url: string;
  fetchedAt: string;
  ok: boolean;
  error?: string;
  title?: string;
  /** og:site_name, the shop's own name when it sets one. */
  siteName?: string;
  description?: string;
  headings: string[];
  /** Short promo phrases seen on the homepage (sales, discounts, free shipping). */
  promos: string[];
  /** Hash of the visible homepage text, to detect any change at all. */
  textHash?: string;
  /** Headings, menu, banners and short texts of the homepage, to say what changed (src/collect/page-outline.ts). */
  outline?: PageOutline;
  productSource: ProductSource;
  products: Product[];
}

export type PartKind = "heading" | "menu" | "banner" | "text" | "button";

/** One visible piece of the homepage. `s` is the section it sits in. */
export interface PagePart {
  k: PartKind;
  t: string;
  s: string;
}

export interface PageOutline {
  parts: PagePart[];
  /** Sections seen changing between two reads seconds apart (random products, rotating sliders): ignored. */
  volatile?: string[];
  /** Single texts seen changing between two reads, where their section is too big to ignore whole. */
  unstable?: string[];
}

/** One homepage part that was added (after only), removed (before only) or reworded (both). */
export interface PagePartChange {
  k: PartKind;
  before?: string;
  after?: string;
}

/** Everything collected about one business in one run. */
export interface CompanySnapshot {
  host: string;
  /** Display name: page title or host. */
  name: string;
  role: "self" | "rival";
  website: WebsiteSnapshot;
  ads?: AdsSnapshot;
  chatgptAds?: AdsSnapshot;
  /** Google Search, YouTube, Shopping and Maps ads (Ads Transparency Center data in BigQuery). Refreshed weekly. */
  googleAds?: AdsSnapshot;
  /** Microsoft Advertising ads on Bing, Copilot and partner sites (Microsoft Ad Library API). */
  bingAds?: AdsSnapshot;
  reviews?: ReviewsSnapshot;
  /** How ready the site is to be read and recommended by AI assistants. Rechecked weekly. */
  ai?: AiReadiness;
}

export type ShopPlatform = "woocommerce" | "wordpress" | "shopify" | "cloudcart" | "opencart" | "magento" | "prestashop" | "other";

export type AiCheckId =
  | "crawlers"
  | "no_js"
  | "product_schema"
  | "org_schema"
  | "llms_txt"
  | "ratings_schema"
  | "google_profile"
  | "sitemap"
  | "title_description"
  | "contacts"
  | "delivery_returns";

export interface AiCheck {
  id: AiCheckId;
  /** undefined: could not be checked this time, left out of the score. */
  ok: boolean | undefined;
  points: number;
  max: number;
  /** Short technical note, e.g. which bots robots.txt blocks. */
  detail?: string;
}

export interface AiReadiness {
  checkedAt: string;
  /** 0 to 100, over the checks that could be run. */
  score: number;
  platform: ShopPlatform;
  checks: AiCheck[];
  /** Facts read from the homepage, used to pre-fill the shop's AI profile in the app. */
  found?: AiFound;
}

export interface AiFound {
  name?: string;
  description?: string;
  phones: string[];
  emails: string[];
  /** Same-site pages, as absolute URLs. */
  links: { delivery?: string; returns?: string; about?: string; contact?: string; terms?: string };
  /** Facebook, Instagram, TikTok, YouTube, LinkedIn profiles linked from the homepage. */
  socials: string[];
}

export interface Review {
  /** Google's review resource name, used to spot new reviews between runs. */
  id: string;
  rating: number;
  /** Review text and author are shown in the current report only and are not saved between runs. */
  text?: string;
  author?: string;
  publishedAt?: string;
}

export interface ReviewsSnapshot {
  status: "ok" | "skipped" | "not_found" | "error";
  error?: string;
  fetchedAt: string;
  placeId?: string;
  placeName?: string;
  address?: string;
  mapsUrl?: string;
  rating?: number;
  count?: number;
  /** Up to 5 reviews Google returns (newest first). */
  recent: Review[];
}

export type AdSource = "meta" | "chatgpt" | "google" | "bing";

/** One ad from a public ad repository. */
export interface Ad {
  /** Defaults to Meta for older records. */
  source?: AdSource;
  id: string;
  pageName: string;
  /** Day the ad started running, YYYY-MM-DD. */
  startedAt?: string;
  /** Day the ad stopped running, YYYY-MM-DD. */
  endedAt?: string;
  advertiser?: string;
  payer?: string;
  targeting?: string[];
  reachByCountry?: Record<string, number>;
  text?: string;
  title?: string;
  /** Domain or caption shown under the ad, e.g. "shoes.bg". Google ads: the ad's topic. */
  caption?: string;
  /** Google ads: text, image or video (Google publishes no ad text in its data). */
  format?: "text" | "image" | "video";
  platforms: string[];
  /** Public Ad Library link (never the API's snapshot link, which carries our token). */
  libraryUrl: string;
}

export interface AdsSnapshot {
  /** "skipped" when no token is set up, so reports can say ads were not checked. */
  status: "ok" | "skipped" | "error";
  error?: string;
  fetchedAt: string;
  /** Pages or advertisers the ads were matched to. */
  pages: string[];
  active: Ad[];
}

export interface Snapshot {
  version: 1;
  createdAt: string;
  self: CompanySnapshot;
  rivals: CompanySnapshot[];
}

export type ChangeKind =
  | "price_down"
  | "price_up"
  | "sale_started"
  | "sale_ended"
  | "product_added"
  | "product_removed"
  | "out_of_stock"
  | "back_in_stock"
  | "promo_added"
  | "promo_removed"
  | "title_changed"
  | "description_changed"
  | "homepage_changed"
  | "ad_started"
  | "ad_stopped"
  | "rating_changed"
  | "reviews_added"
  | "bad_review";

export interface Change {
  kind: ChangeKind;
  /** Ad source. Older ad changes default to Meta. */
  source?: AdSource;
  host: string;
  productName?: string;
  url?: string;
  before?: string | number;
  after?: string | number;
  /** Relative price change, e.g. -0.15 for 15% cheaper. */
  pct?: number;
  /** homepage_changed: what exactly changed on the page. Older records have none. */
  parts?: PagePartChange[];
  /** homepage_changed: further changed parts not listed. */
  more?: number;
  /** ad_started/ad_stopped: the small facts shown when the change is opened in the app (no images are stored). */
  ad?: AdDetail;
  /** product_added: small facts shown when the change is opened in the app. The picture stays on the rival's site (we keep its link only). */
  product?: ProductDetail;
}

/** What the app shows for a new product besides its name, price and link. */
export interface ProductDetail {
  image?: string;
  regularPrice?: number;
  inStock?: boolean;
}

/** What the app shows for one ad change besides its text. The picture or video stays in the public ad library. */
export interface AdDetail {
  title?: string;
  caption?: string;
  format?: Ad["format"];
  platforms?: string[];
  startedAt?: string;
}

export interface Action {
  /** Higher first. */
  priority: number;
  /** What we saw (checked) and what to do about it. Never a guess presented as a fact. */
  text: string;
  /** Where the fact comes from and when it was checked, e.g. "сайтът на shop.bg, проверено на 23.11.2026". */
  source?: string;
  /** A public link to the evidence (product page, Ad Library, Google Maps). */
  url?: string;
  /** Something inferred that we can't check, shown labelled as an assumption. */
  assumption?: string;
}

/** White-label settings for agencies. */
export interface Branding {
  name: string;
  logoUrl?: string;
  /** Main colour (headings, header band). */
  ink: string;
  /** Highlight colour. */
  accent: string;
  paper: string;
  footer?: string;
  /** Who the report is prepared for, e.g. the agency's client. */
  preparedFor?: string;
}
