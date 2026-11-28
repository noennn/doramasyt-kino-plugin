const BASE = "https://www.doramasyt.com";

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
    out.push({ id: slug, ref: slug, title, poster, kind });
  }
  if (out.length === 0) {
    const links = html.match(/https:\/\/www\.doramasyt\.com\/dorama\/[a-z0-9-]+/g) || [];
    for (const u of links) {
      const slug = u.split("/").pop();
      if (seen.has(slug)) continue;
      seen.add(slug);
      out.push({ id: slug, ref: slug, title: slug, kind: "series" });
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
    if (items.length) rows.push({ id: "doramas", title: "Doramas", items });
  } catch (e) {}
  try {
    const html = await fetchText("/peliculas");
    const items = parseCards(html).slice(0, 24);
    if (items.length) rows.push({ id: "peliculas", title: "Películas", items });
  } catch (e) {}
  return rows;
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

export async function episodes(ref) {
  const html = await fetchText("/dorama/" + encodeURIComponent(ref));
  const series = parseSeriesInfo(html, ref);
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

async function resolveServer(episodeUrl, srv) {
  const reproductorUrl = BASE + "/reproductor?video=" + srv.enc + "&player=" + encodeURIComponent(srv.name) + "&token=";
  const page = await kino.browser.capture(reproductorUrl, { timeoutMs: 18000 });
  const media = (page && page.media) ? page.media : [];
  if (!media.length) throw kino.error("timeout", "no media");
  const first = media[0];
  const stream = {
    url: first.url,
    headers: first.headers || {},
  };
  if (first.mime) stream.mime = first.mime;
  if (page.subtitles && page.subtitles.length) {
    stream.subtitles = page.subtitles.map((s) => ({ url: s.url, lang: "es" }));
  }
  return stream;
}

export async function resolve(ref) {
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
    return await resolveServer(episodeUrl, srv);
  }

  for (let i = 0; i < servers.length; i++) {
    try {
      const stream = await resolveServer(episodeUrl, servers[i]);
      const alternatives = servers
        .filter((s, idx) => idx !== i)
        .slice(0, 8)
        .map((s) => ({ label: s.name, ref: episodeUrl + "|" + s.id }));
      const ret = {
        url: stream.url,
        headers: stream.headers,
        label: servers[i].name,
        alternatives,
      };
      if (stream.mime) ret.mime = stream.mime;
      if (stream.subtitles) ret.subtitles = stream.subtitles;
      return ret;
    } catch (e) {
      if ((e.code === "blocked" || e.code === "timeout") && i < 2) continue;
      throw e;
    }
  }
  throw kino.error("unavailable", "no server answered");
}
