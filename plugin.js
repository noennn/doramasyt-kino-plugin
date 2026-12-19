const BASE = "https://www.doramasyt.com";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const CAPTURE_MATCH = "m3u8|mpd|mp4|master\\.txt|videoplayback|/hls/|\\.ts(?:[?#]|$)";

function absUrl(u) {
  if (!u) return u;
  if (u.startsWith("http")) return u;
  return BASE + (u.startsWith("/") ? u : "/" + u);
}

async function fetchText(pathOrUrl) {
  const url = pathOrUrl.startsWith("http") ? pathOrUrl : BASE + pathOrUrl;
  const r = await kino.fetch(url, { maxBytes: 2000000, headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36", "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "Accept-Language": "es-ES,es;q=0.9,en;q=0.8" } });
  if (!r.ok) throw kino.error("unavailable", "http " + r.status);
  return r.text();
}

function parseCards(html) {
  const out = [];
  const seen = new Set();
  const blocks = html.match(/<li class="col mb-[0-9]+ ficha_efecto">[\s\S]*?<\/li>/g) || [];
  for (const block of blocks) {
    const hrefM = block.match(/href="(https:\/\/www\.doramasyt\.com\/dorama\/[^"]+)"/);
    if (!hrefM) continue;
    const url = hrefM[1];
    const slug = url.split("/").pop();
    if (seen.has(slug)) continue;
    seen.add(slug);
    const titleM = block.match(/<h3[^>]*>([^<]+)<\/h3>/);
    const title = titleM ? titleM[1].trim() : slug;
    const imgM = block.match(/data-src="([^"]+)"/);
    const poster = imgM ? imgM[1] : undefined;
    const typeM = block.match(/<span[^>]*>([^<]+)<\/span>/);
    const typeText = typeM ? typeM[1] : "";
    const kind = /pel[ií]cula/i.test(typeText) ? "movie" : "series";
    const item = { id: slug, ref: slug, title, poster, kind };
    if (kind === "series") item.open = { screen: { route: "dorama", args: { slug } } };
    out.push(item);
  }
  if (out.length === 0) {
    const links = html.match(/https:\/\/www\.doramasyt\.com\/dorama\/[a-z0-9-]+/g) || [];
    for (const u of links) {
      const slug = u.split("/").pop();
      if (seen.has(slug)) continue;
      seen.add(slug);
      out.push({ id: slug, ref: slug, title: slug, kind: "series", open: { screen: { route: "dorama", args: { slug } } } });
    }
  }
  return out;
}

export async function search(query) {
  const q = (query && typeof query === "object") ? (query.q || "") : query;
  if (!q || !String(q).trim()) return [];
  const html = await fetchText("/buscar?q=" + encodeURIComponent(q));
  return parseCards(html);
}

export async function home() {
  const rows = [];
  try {
    const html = await fetchText("/doramas");
    const items = parseCards(html).slice(0, 24);
    if (items.length) rows.push({ id: "doramas", title: "Doramas", ref: "/doramas", items });
  } catch (e) {}
  try {
    const html = await fetchText("/peliculas");
    const items = parseCards(html).slice(0, 24);
    if (items.length) rows.push({ id: "peliculas", title: "Películas", ref: "/peliculas", items });
  } catch (e) {}
  return rows;
}

export async function categories() {
  return [
    { id: "doramas", title: "Doramas", ref: "/doramas" },
    { id: "peliculas", title: "Películas", ref: "/peliculas" },
  ];
}

export async function browse(ref, cursor) {
  const base = (typeof ref === "string" && ref) ? ref : "/doramas";
  const p = cursor ? Math.max(1, parseInt(cursor)) : 1;
  const url = base + (base.indexOf("?") === -1 ? "?" : "&") + "p=" + p;
  const html = await fetchText(url);
  const items = parseCards(html);
  let next = null;
  const nums = Array.from(html.matchAll(/[?&]p=(\d+)/g)).map((x) => parseInt(x[1]));
  if (nums.length) {
    const max = Math.max.apply(null, nums);
    if (p < max) next = String(p + 1);
  }
  return { items, next };
}

function parseSeriesInfo(html, ref) {
  const titleM = html.match(/<h1[^>]*>([^<]+)<\/h1>/);
  const title = titleM ? titleM[1].trim() : ref;
  const posterM = html.match(/data-src="(https:\/\/www\.doramasyt\.com\/thumbs\/imagen\/[^"]+)"/);
  const poster = posterM ? posterM[1] : undefined;
  const ovM = html.match(/<p class="mb-2">([\s\S]*?)<\/p>/);
  const overview = ovM ? ovM[1].replace(/<[^>]+>/g, "").trim() : undefined;
  return { title, poster, overview };
}

function parseServers(html) {
  const out = [];
  const re = /data-player="([^"]+)"\s*\n\s*data-usa-api="1">\s*([^<]+)/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    out.push({ enc: m[1], name: m[2].trim() });
  }
  if (out.length === 0) {
    // fallback: data-player then name maybe on same/next lines
    const re2 = /data-player="([^"]+)"[^>]*data-usa-api="1"[^>]*>\s*([^<]+)/g;
    while ((m = re2.exec(html)) !== null) {
      out.push({ enc: m[1], name: m[2].trim() });
    }
  }
  // assign ids
  return out.map((s, i) => ({ id: String(i), enc: s.enc, name: s.name || ("Servidor " + (i + 1)) }));
}

async function withCast(series) {
  try {
    const meta = await kino.meta({ type: "series", title: series.title });
    const names = meta && Array.isArray(meta.cast) ? meta.cast.map((c) => c && c.name).filter(Boolean).slice(0, 5) : [];
    if (names.length) {
      series.overview = ((series.overview ? series.overview + " " : "") + "⭐ " + names.join(", ")).trim();
    }
  } catch (e) {}
  return series;
}

export async function details(ref) {
  const slug = String(ref || "").replace(/^https?:\/\/www\.doramasyt\.com\/dorama\//, "").replace(/^\//, "").split("/")[0];
  const html = await fetchText("/dorama/" + encodeURIComponent(slug));
  const series = await withCast(parseSeriesInfo(html, slug));
  const out = { title: series.title, poster: series.poster };
  if (series.overview) out.overview = series.overview;
  return out;
}

export async function screen({ route, args } = {}) {
  const p = (route && route.params) || {};
  const slug =
    p.slug || p.ref ||
    (p.args && (p.args.slug || p.args.ref)) ||
    (args && (args.slug || args.ref)) ||
    ((route && route.args && (route.args.slug || route.args.ref)) || "");
  const html = await fetchText("/dorama/" + encodeURIComponent(slug)).catch(() => "");
  const fallbackTitle = slug ? slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "DoramasYT";
  const info = await withCast(html ? parseSeriesInfo(html, slug) : { title: fallbackTitle, poster: undefined, overview: undefined });
  const children = [{ type: "Text", text: info.title, style: "h1" }];
  if (info.poster) children.push({ type: "Image", url: info.poster, width: 200, height: 320, borderRadius: "small" });
  children.push({
    type: "Button",
    label: "▶ Ver episodios",
    variant: "primary",
    onTap: { go: { title: { ref: slug, kind: "series", id: slug, title: info.title } } },
  });
  if (info.overview) children.push({ type: "Text", text: info.overview });
  return { type: "SingleChildScrollView", children: [{ type: "Column", padding: 16, gap: 12, children }] };
}

export async function screenEvent() {
  return null;
}

export async function episodes(ref) {
  const html = await fetchText("/dorama/" + encodeURIComponent(ref));
  const series = await withCast(parseSeriesInfo(html, ref));
  const tokenM = html.match(/csrf-token"\s+content="([^"]+)"/);
  const token = tokenM ? tokenM[1] : "";
  const ajaxM = html.match(/data-ajax="([^"]+)"/);
  if (!ajaxM) return { series, episodes: [] };
  const ajaxUrl = ajaxM[1];
  // first request
  let first = null;
  try {
    const r = await kino.fetch(ajaxUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json", "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36" },
      body: "_token=" + encodeURIComponent(token),
    });
    first = r.json();
  } catch (e) {
    return { series, episodes: [] };
  }
  const total = (first && first.eps) ? first.eps.length : 0;
  const perpage = (first && first.perpage) ? parseInt(first.perpage) : 50;
  const paginateUrl = (first && first.paginate_url) ? first.paginate_url : null;
  const out = [];
  if (paginateUrl) {
    const pages = Math.max(1, Math.ceil(total / perpage));
    for (let p = 1; p <= pages; p++) {
      try {
        const r = await kino.fetch(paginateUrl, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json", "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36" },
          body: "_token=" + encodeURIComponent(token) + "&p=" + p,
        });
        const page = r.json();
        const caps = (page && page.caps) ? page.caps : [];
        for (const c of caps) {
          out.push({
            season: 1,
            number: c.episodio,
            ref: c.url,
            title: "Capítulo " + c.episodio,
            still: c.thumb,
          });
        }
        if (caps.length < perpage) break;
      } catch (e) {
        break;
      }
    }
  }
  // fallback if no caps
  if (out.length === 0 && total > 0) {
    for (let i = 1; i <= total; i++) {
      out.push({ season: 1, number: i, ref: BASE + "/ver/" + ref + "-episodio-" + i, title: "Capítulo " + i });
    }
  }
  return { series, episodes: out };
}

function unpack(p, a, c, k) {
  while (c--) {
    if (k[c]) {
      p = p.replace(new RegExp("\\b" + c.toString(a) + "\\b", "g"), k[c]);
    }
  }
  return p;
}

async function fetchEmbedHtml(url) {
  const r = await kino.fetch(url, { maxBytes: 2000000, headers: { "User-Agent": UA, "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "Accept-Language": "es-ES,es;q=0.9,en;q=0.8" } });
  if (!r.ok) throw kino.error("unavailable", "embed http " + r.status);
  return r.text();
}

function rot13(s) {
  return s.replace(/[a-zA-Z]/g, (c) => {
    const o = c.charCodeAt(0);
    const b = o <= 90 ? 65 : 97;
    return String.fromCharCode(((o - b + 13) % 26) + b);
  });
}

function b64utf8(s) {
  const bin = atob(s);
  try { return decodeURIComponent(escape(bin)); } catch (e) { return bin; }
}

function voeDecode(raw) {
  let obf = raw;
  try {
    const d = JSON.parse(raw);
    if (Array.isArray(d) && typeof d[0] === "string") obf = d[0];
    else return d;
  } catch (e) {}
  let s = rot13(obf);
  const pats = ["@$", "^^", "~@", "%?", "*~", "!!", "#&"];
  for (const p of pats) s = s.split(p).join("");
  s = b64utf8(s);
  s = Array.from(s).map((c) => String.fromCharCode(c.charCodeAt(0) - 3)).join("");
  s = s.split("").reverse().join("");
  s = b64utf8(s);
  try { return JSON.parse(s); } catch (e) { return s; }
}

async function voeExtract(embedUrl) {
  let html = null;
  if (kino.browser && typeof kino.browser.page === "function") {
    try {
      const page = await kino.browser.page(embedUrl, { waitFor: "", timeoutMs: 20000 });
      if (page && page.html) html = page.html;
    } catch (e) {}
  }
  if (!html) {
    try { html = await fetchEmbedHtml(embedUrl); } catch (e) {}
  }
  if (!html) return null;
  const redir = html.match(/window\.location(?:\.href)?\s*=\s*["']([^"']+)["']/i) || html.match(/window\.location\.replace\(\s*["']([^"']+)["']/i);
  if (redir && !/<script[^>]*type="application\/json"/i.test(html)) {
    let target = redir[1];
    if (target.indexOf("//") === 0) target = "https:" + target;
    if (target.indexOf("http") !== 0) target = "https://voe.sx/" + target.replace(/^\/+/, "");
    try { html = await fetchEmbedHtml(target); } catch (e) {}
  }
  let raw = null;
  const m = html.match(/<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/i);
  if (m) raw = m[1].trim();
  else {
    const m2 = html.match(/\["([^"]{40,})"\]/);
    if (m2) raw = '["' + m2[1] + '"]';
  }
  if (!raw) return null;
  const data = voeDecode(raw);
  if (data && typeof data === "object") {
    const u = data.source || data.direct_access_url || (data.sources && data.sources[0] && data.sources[0].url);
    if (u) return { url: u, headers: { "Referer": embedUrl, "User-Agent": UA } };
  }
  return null;
}

async function okExtract(embedUrl) {
  const html = await fetchEmbedHtml(embedUrl);
  const text = String(html || "")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\\u0026/g, "&")
    .replace(/\\\//g, "/")
    .replace(/\\"/g, '"');
  const m = text.match(/"hlsManifestUrl"\s*:\s*"(https?:\/\/[^"]+)"/i);
  if (m) return { url: m[1], mime: "application/vnd.apple.mpegurl", headers: { "Referer": embedUrl, "User-Agent": UA } };
  const m2 = text.match(/(https?:\/\/[^\s"'<>]+\.m3u8\?[^\s"'<>]*cmd=videoPlayerCdn[^\s"'<>]*)/i);
  if (m2) return { url: m2[1], mime: "application/vnd.apple.mpegurl", headers: { "Referer": embedUrl, "User-Agent": UA } };
  return null;
}

async function directExtract(name, embedUrl) {
  const n = (name || "").toLowerCase();
  const host = ((String(embedUrl || "").match(/https?:\/\/([^/]+)/i) || [])[1] || "").toLowerCase();
  if (host.indexOf("ok.ru") !== -1) return await okExtract(embedUrl);
  if (n.indexOf("voe") !== -1) return await voeExtract(embedUrl);
  if (n.indexOf("mp4upload") !== -1) {
    const html = await fetchEmbedHtml(embedUrl);
    const m = html.match(/src:\s*"(https:\/\/[^"]+\.mp4[^"]*)"/) || html.match(/src="(https:\/\/[^"]+\.mp4[^"]*)"/);
    if (m) return { url: m[1], headers: { "Referer": "https://www.mp4upload.com/", "User-Agent": UA } };
  }
  if (n.indexOf("mixdrop") !== -1) {
    const html = await fetchEmbedHtml(embedUrl);
    const packed = html.match(/\}\('([^']*)',(\d+),(\d+),'([^']*)'\.split\('\|'\)/);
    if (packed) {
      const out = unpack(packed[1], parseInt(packed[2]), parseInt(packed[3]), packed[4].split("|"));
      const w = out.match(/MDCore\.wurl="([^"]+)"/);
      if (w) {
        let u = w[1];
        if (u.indexOf("//") === 0) u = "https:" + u;
        return { url: u, headers: { "Referer": "https://mixdrop.top/", "User-Agent": UA } };
      }
    }
  }
  return null;
}

function mediaScore(item) {
  const u = ((item && item.url) || "").toLowerCase();
  if (u.indexOf("master.m3u8") !== -1) return 0;
  if (u.indexOf(".m3u8") !== -1) return 1;
  if (u.indexOf(".mpd") !== -1) return 2;
  if (u.indexOf("master.txt") !== -1 || u.indexOf("videoplayback") !== -1 || u.indexOf("/hls/") !== -1) return 3;
  if (u.indexOf(".mp4") !== -1) return 4;
  if (u.indexOf(".ts") !== -1) return 5;
  return 6;
}

function mediaStream(page) {
  const media = (page && page.media) ? page.media : [];
  if (!media.length) throw kino.error("timeout", "no media");
  const first = media.slice().sort((a, b) => mediaScore(a) - mediaScore(b))[0];
  const stream = { url: first.url, headers: first.headers || {} };
  if (first.mime) stream.mime = first.mime;
  if (page.subtitles && page.subtitles.length) {
    stream.subtitles = page.subtitles.map((s) => ({ url: s.url, lang: "es" }));
  }
  return stream;
}

function deadEmbed(url) {
  return /\/\/(www\.)?(uqload\.to|luluvdo\.com|mixdrop\.is|listeamed\.net|swhoi\.com)\//i.test(url);
}

async function reproductorIframe(srv) {
  const url = BASE + "/reproductor?video=" + srv.enc + "&player=" + encodeURIComponent(srv.name) + "&token=";
  try {
    const html = await fetchEmbedHtml(url);
    const m = html.match(/<iframe[^>]+src="([^"]+)"/i);
    if (m) {
      let src = m[1];
      if (src.indexOf("//") === 0) src = "https:" + src;
      else if (src.indexOf("/") === 0) src = BASE + src;
      return { url, iframe: src };
    }
  } catch (e) {}
  return { url, iframe: "" };
}

async function resolveServer(srv, deadline) {
  const repro = await reproductorIframe(srv);
  if (repro.iframe) {
    let directErr = null;
    try {
      const direct = await directExtract(srv.name, repro.iframe);
      if (direct) return direct;
    } catch (e) { directErr = e; }
    if (deadEmbed(repro.iframe)) throw kino.error("unavailable", "dead embed host");
    if (directErr) throw kino.error("unavailable", "embed fetch failed");
    const left = Math.max(1000, Math.min(25000, deadline - Date.now()));
    try {
      return mediaStream(await kino.browser.capture(repro.iframe, { timeoutMs: left, match: CAPTURE_MATCH, headers: { "Referer": repro.url } }));
    } catch (e) {
      if (e.code !== "blocked" && e.code !== "unavailable") throw e;
    }
  }
  const left2 = Math.max(1000, Math.min(25000, deadline - Date.now()));
  return mediaStream(await kino.browser.capture(repro.url, { timeoutMs: left2, match: CAPTURE_MATCH }));
}

export async function resolve(ref) {
  const deadline = Date.now() + 70000;
  let chosen = null;
  let episodeUrl = ref;
  if (typeof ref === "string" && ref.indexOf("|") !== -1) {
    const idx = ref.indexOf("|");
    episodeUrl = ref.slice(0, idx);
    chosen = ref.slice(idx + 1);
  }
  if (typeof episodeUrl === "string" && !episodeUrl.startsWith("http")) {
    const epData = await episodes(episodeUrl);
    const eps = (epData && epData.episodes) ? epData.episodes : [];
    if (!eps.length) throw kino.error("unavailable", "no episodes");
    episodeUrl = eps[0].ref;
  }

  const html = await fetchText(episodeUrl);
  const servers = parseServers(html);
  if (!servers.length) throw kino.error("unavailable", "no servers");

  if (chosen !== null) {
    const srv = servers[parseInt(chosen)] || servers[0];
    return await resolveServer(srv, deadline);
  }

  const priority = (s) => {
    const n = (s.name || "").toLowerCase();
    if (n.indexOf("ok") !== -1) return 0;
    if (n.indexOf("filemoon") !== -1) return 1;
    if (n.indexOf("voe") !== -1) return 2;
    if (n.indexOf("mp4upload") !== -1) return 3;
    if (n.indexOf("mixdrop") !== -1) return 4;
    if (n.indexOf("listeamed") !== -1) return 5;
    if (n.indexOf("doodstream") !== -1) return 6;
    if (n.indexOf("swhoi") !== -1) return 7;
    if (n.indexOf("uqload") !== -1) return 8;
    if (n.indexOf("luluvdo") !== -1) return 9;
    return 10;
  };
  const ordered = servers.slice().sort((a, b) => priority(a) - priority(b));

  for (let i = 0; i < ordered.length; i++) {
    if (Date.now() >= deadline) break;
    try {
      const stream = await resolveServer(ordered[i], deadline);
      const alternatives = servers
        .filter((s) => s.id !== ordered[i].id)
        .slice(0, 8)
        .map((s) => ({ label: s.name, ref: episodeUrl + "|" + s.id }));
      const ret = {
        url: stream.url,
        headers: stream.headers,
        label: ordered[i].name,
        alternatives,
      };
      if (stream.mime) ret.mime = stream.mime;
      if (stream.subtitles) ret.subtitles = stream.subtitles;
      return ret;
    } catch (e) {
      if (e.code === "blocked" || e.code === "timeout" || e.code === "unavailable" || e.code === "busy" || e.code === "rate_limited") continue;
      throw e;
    }
  }
  throw kino.error("unavailable", "no server answered");
}
