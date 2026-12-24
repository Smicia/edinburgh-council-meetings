"use strict";
const { root, kind, id } = document.body.dataset;
const main = document.getElementById("main");
const query = new URLSearchParams(location.search);

/** Makes an element. Text always goes in as text, never as HTML. */
function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k in node && k !== "list") node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false && x !== ""));
  return node;
}
const get = async (path) => {
  const ask = () => fetch(root + path);
  const r = await ask().then((x) => x.status >= 500 ? Promise.reject(x) : x).catch(() => new Promise((ok) => setTimeout(ok, 800)).then(ask));  // one quiet second try
  if (!r.ok) throw new Error(path);
  return r.json();
};
const day = (when, opts = { weekday: "short", day: "numeric", month: "long", year: "numeric" }) =>
  new Date(when).toLocaleDateString("en-GB", opts);
const clock = (s) => {
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(Math.floor(s) % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${x}` : `${m}:${x}`;
};
const lasts = (s) => {
  if (s < 60) return `${s} sec`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ""}`;
};
const at = (meeting, s) => `${root}m/${meeting}/?t=${s}`;
const plain = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’']/g, "");
/** "7 b) Motion by…" → ["7.2", "Motion by…"], the way the Council's papers number it */
const numbered = (text) => {
  const m = text.match(/^(\d+)\s*([a-z]{1,2})\)\s*(.+)$/i);
  if (m) return [`${m[1]}.${[...m[2].toLowerCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 96, 0)}`, m[3]];
  const n = text.match(/^(\d+(?:\.\d+)*)\.?\s+(.+)$/);
  return n ? [n[1], n[2]] : ["", text];
};
const face = (p, cls = "face") => {
  const box = el("span", { className: cls, ariaHidden: "true" });
  box.dataset.initials = p.name.split(/\s+/).map((w) => w[0]).filter((_, i, a) => !i || i === a.length - 1).join("");
  if (p.photo) box.append(el("img", { loading: "lazy", src: `${root}faces/${p.slug}.jpg`, alt: "", width: 208, height: 322 }));
  return box;
};

// ---- the front page, meetings and search ----

/** An item's subject, without who moved it or which committee sent it */
const subject = (text) => {
  const title = numbered(text)[1];
  const bare = title.replace(/^(?:(?:emergency )?motion )?by (?:the )?(?:councillor|cllr|lord provost)[^-–—]*?(?:-\w+)?\s*[-–—]\s*/i, "")
    .replace(/\s*[-–—]\s*(?:referral from|response to (?:a )?motions?|motion by|report by|application (?:no|for)\b)\b.*$/i, "").trim();
  return /^leader.?s report/i.test(bare) ? "Questions to the Council Leader" : bare || title;
};
const routine = /^(order of business|declarations? of interests?|deputations?|minutes?\b|(forward )?work programme|rolling actions|business bulletin|start of meeting|agenda reports pack|appointment of convener)/i;
const talk = (who) => who.reduce((n, [, , d]) => n + d, 0);

/** The latest Full Council: its longest debates, and the longest speeches in each */
function chamber({ people, meetings, front }) {
  const m = meetings.find((x) => x.id === front.id), url = `${root}m/${m.id}/`;
  const earlier = meetings.filter((x) => x.title === m.title && x.when < m.when).slice(0, 3);
  return el("section", { className: "chamber" },
    el("div", { className: "top" }, el("h1", { className: "unseen" }, "What councillors debated"),
      el("p", { className: "what" }, el("strong", {}, "Full Council"), " is when all of Edinburgh’s councillors meet to debate the city’s biggest issues, question the Council Leader and make major decisions, including the yearly budget."),
      el("a", { className: "go", href: url }, `Watch the ${day(m.when, { day: "numeric", month: "long" })} meeting`)),
    el("ul", { className: "debates" }, front.leads.map(({ item, start, still, who }, n) => {
      const [text, , all] = m.items[item];
      return el("li", {},
        el("a", { className: "lead", href: at(m.id, start) },
          el("span", { className: "still" }, el("img", { loading: n ? "lazy" : "eager", src: url + still, alt: "", width: 640, height: 360 }), el("span", { className: "length" }, lasts(talk(all)))),
          el("strong", {}, subject(text))),
        el("ul", { className: "speakers" }, who.slice(0, n ? 3 : 5).map(([p, t, d]) => el("li", {}, el("a", { href: at(m.id, t) }, face(people[p]), el("span", { className: "name" }, people[p].name), el("span", { className: "quiet" }, lasts(d)))))),
        el("a", { className: "whole", href: at(m.id, start) }, "Full debate"));
    })),
    earlier.length ? el("p", { className: "earlier" }, "Earlier Full Council meetings:", earlier.map((x) => el("a", { href: `${root}m/${x.id}/` }, day(x.when, { day: "numeric", month: "long", year: "numeric" })))) : null);
}

function card(m) {
  const topics = m.items.filter(([text, , who]) => who.length && !routine.test(numbered(text)[1])).sort((a, b) => talk(b[2]) - talk(a[2])).slice(0, 2);
  return el("li", {}, el("a", { className: "card", href: `${root}m/${m.id}/` },
    el("span", { className: "still" }, m.pic ? el("img", { loading: "lazy", src: `${root}m/${m.id}/picture.jpg`, alt: "", width: 640, height: 360 }) : null,
      el("span", { className: "length" }, lasts(m.secs))),
    el("strong", {}, m.title), el("span", { className: "quiet" }, day(m.when))),
    topics.length ? el("ul", { className: "topics" }, topics.map(([text, s]) => el("li", {}, el("a", { href: at(m.id, s) }, subject(text))))) : null);
}

const month = (when) => day(when, { month: "long", year: "numeric" });
/** Where this site starts, and where to find anything before that */
const before = ({ since }) => el("p", { className: "before quiet" }, `Meetings since ${month(since)}. For earlier ones, see the `,
  el("a", { href: "https://edinburgh.public-i.tv/core/portal/webcasts", target: "_blank", rel: "noopener" }, "official webcasts"), ".");

function listing(index) {
  const { meetings } = index;
  const grid = el("ul", { className: "grid" }), more = el("button", { className: "more", onclick: () => draw(12) }, "Show more");
  const names = [...new Set(meetings.map((m) => m.title))].sort((a, b) => a.localeCompare(b));
  let shown = 0, chosen = meetings;
  const draw = (n) => {
    grid.append(...chosen.slice(shown, shown + n).map(card));
    shown += n;
    more.hidden = shown >= chosen.length;
  };
  const pick = el("select", { ariaLabel: "Committee", onchange: () => {
    chosen = pick.value ? meetings.filter((m) => m.title === pick.value) : meetings;
    shown = 0; grid.replaceChildren(); draw(12);
  } }, el("option", { value: "" }, "All committees"), names.map((n) => el("option", { value: n }, n)));
  draw(12);
  return [index.front ? chamber(index) : null, el("div", { className: "bar" }, el(index.front ? "h2" : "h1", {}, "Meetings"), pick), grid, more, before(index)];
}

function results(index, q) {
  const words = plain(q).split(/[^a-z0-9]+/).filter(Boolean);
  const names = index.people.map((p) => plain(p.name));
  const people = words.length ? index.people.filter((_, i) => words.every((w) => names[i].split(/[^a-z0-9]+/).some((n) => n.startsWith(w)))) : [];
  const hits = [];
  for (const m of words.length ? index.meetings : []) {
    const where = plain(`${m.title} ${m.title === "Full Council" ? "City of Edinburgh Council " : ""}${day(m.when)}`);
    for (const [text, s, who] of m.items) {
      const said = who.filter(([p]) => words.some((w) => names[p].split(/[^a-z0-9]+/).some((n) => n.startsWith(w))));
      const hay = plain(text), rest = said.map(([p]) => names[p]).join(" ");
      // something must match the item or a speaker, not only the committee's name
      if (words.every((w) => `${hay} ${where} ${rest}`.includes(w)) && (said.length || words.some((w) => hay.includes(w)))) hits.push({ m, text, s, who: said.length ? said : who });
    }
  }
  const list = el("ol", { className: "hits" }), more = el("button", { className: "more", onclick: () => draw() }, "Show more");
  let shown = 0;
  const draw = () => {
    list.append(...hits.slice(shown, shown + 40).map((h) => hit(index, h)));
    shown += 40;
    more.hidden = shown >= hits.length;
  };
  draw();
  return [el("h1", {}, `Results for “${q}”`),
    people.length ? el("ul", { className: "people" }, people.slice(0, 6).map(person)) : null,
    hits.length ? list : people.length ? null : el("p", {}, "Nothing matches. Try fewer words, or a councillor’s surname."), more, before(index)];
}

function hit(index, { m, text, s, who }) {
  const [, title] = numbered(text);
  return el("li", {}, el("a", { className: "title", href: at(m.id, s) }, title),
    el("span", { className: "quiet" }, `${m.title}, ${day(m.when)}`),
    el("span", { className: "said" }, [...who].sort((a, b) => b[2] - a[2]).slice(0, 5).map(([p, t, d]) =>
      el("a", { href: at(m.id, t) }, index.people[p].name, el("span", { className: "quiet" }, ` ${lasts(d)}`)))));
}

// ---- councillors ----

const svg = (tag, attrs, ...kids) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...kids.flat());
  return node;
};
const wardSlug = (name) => plain(name).replace(/[^a-z0-9]+/g, "-");

const person = (p) => el("li", {}, el("a", { href: `${root}c/${p.slug}/` }, face(p),
  el("span", {}, el("strong", {}, p.name), el("span", { className: "quiet" }, [p.ward, p.party].filter(Boolean).join(", ")))));

/** Who holds which post. The pages still work without it. */
const posts = () => get("posts.json").catch(() => ({ groups: [], posts: {} }));
const PARTIES = [["Scottish National Party", "SNP", "#f5d90a"], ["Scottish Liberal Democrats", "Liberal Democrats", "#f79a1e"], ["Scottish Labour", "Labour", "#d3202f"], ["Scottish Green Party", "Greens", "#2f8f3e"], ["Scottish Conservatives", "Conservatives", "#1f6fc0"], ["Independent", "Independent", "#8a949b"]];
/** The group a councillor sits with: Labour and Co-operative members sit as Labour */
const group = (p) => /independent/i.test(p.party) ? "Independent" : /labour/i.test(p.party) ? "Scottish Labour" : p.party;
const short = (g) => PARTIES.find(([n]) => n === g)?.[1] || g;
const title = (g, n) => (g === "Scottish Green Party" ? "Co-convener" : "Leader") + (n > 1 ? "s" : "");
const bySurname = (a, b) => a.name.split(" ").pop().localeCompare(b.name.split(" ").pop());
const link = (p) => el("a", { href: `${root}c/${p.slug}/` }, p.name);

async function councillors() {
  const all = (await get("councillors.json")).sort(bySurname);
  const [{ size, wards }, lead] = await Promise.all([get("wards.json"), posts()]), current = all.filter((p) => p.now);
  const who = (slug) => current.find((p) => p.slug === slug);
  const seats = PARTIES.map(([name, brief, colour]) => ({ name, brief, colour, n: current.filter((p) => group(p) === name).length })).filter((g) => g.n).sort((a, b) => b.n - a.n);
  const list = el("ul", { className: "people" }), areas = wards.map(([name, d]) => svg("path", { d, "data-ward": name }, svg("title", {}, name)));
  const labels = wards.map(([name, , [x, y]]) => svg("text", { x, y }, name.split(" / ").map((part, i, a) => svg("tspan", { x, dy: i ? 48 : a.length > 1 ? -8 : 16 }, part + (i < a.length - 1 ? " /" : "")))));
  const ward = el("select", { ariaLabel: "Ward", onchange: () => show() }, el("option", { value: "" }, "All wards"), wards.map(([n]) => el("option", { value: n }, n)));
  const party = el("select", { ariaLabel: "Party", onchange: () => show() }, el("option", { value: "" }, "All parties"), seats.map((g) => el("option", { value: g.name }, g.name)));
  const show = () => {
    const q = new URLSearchParams();
    if (ward.value) q.set("ward", wardSlug(ward.value));
    if (party.value) q.set("party", wardSlug(party.value));
    history.replaceState(null, "", String(q) ? `?${q}` : location.pathname);
    areas.forEach((x) => x.classList.toggle("on", x.dataset.ward === ward.value));
    const found = current.filter((p) => (!ward.value || p.ward === ward.value) && (!party.value || group(p) === party.value));
    list.replaceChildren(...(found.length ? found.map(person) : [el("li", {}, `${short(party.value)} has no councillors in this ward.`)]));
  };
  // the menu does the same job for keyboards and screen readers, so the map is hidden from them
  const map = svg("svg", { viewBox: `0 0 ${size.join(" ")}`, class: "map", "aria-hidden": "true" }, areas, labels);
  map.addEventListener("click", (e) => { const w = e.target.closest("[data-ward]")?.dataset.ward; if (w) { ward.value = w === ward.value ? "" : w; show(); } });

  const most = seats[0].n > current.length / 2;
  const top = (p, role, what) => p ? el("li", {}, el("a", { href: `${root}c/${p.slug}/` }, face(p), el("span", {}, el("strong", {}, p.name), el("span", {}, role), el("span", { className: "quiet" }, `${short(group(p))}. ${what}`)))) : null;
  const intro = el("details", { className: "runs fold" }, el("summary", {}, "Who runs the council?"), el("div", { className: "both" }, el("div", {},
    el("ul", { className: "people" }, top(who(lead.leader), "Council Leader", "Heads the party running the council"), top(who(lead.provost), "Lord Provost", "Chairs Full Council and represents the city")),
    el("p", {}, most ? `${seats[0].name} has a majority of the ${current.length} seats.` : `Edinburgh has ${current.length} councillors and no party has a majority, so decisions need support from more than one party.`)),
    el("div", {}, el("div", { className: "seats", ariaHidden: "true" }, seats.map((g) => { const s = el("span"); s.style.flexGrow = g.n; s.style.background = g.colour; return s; })),
    el("ul", { className: "groups" }, seats.map((g) => {
      const alone = g.name === "Independent", dot = el("span", { className: "dot" });      // independents have no leader, so all are named
      const heads = alone ? current.filter((p) => group(p) === g.name) : lead.groups.map(who).filter((p) => p && group(p) === g.name);
      dot.style.background = g.colour;
      return el("li", {}, dot, el("button", { className: "plain", onclick: () => { party.value = g.name; ward.value = ""; show(); picks.scrollIntoView({ behavior: calm() ? "auto" : "smooth", block: "start" }); } }, g.name),
        el("b", {}, String(g.n)), el("span", { className: "quiet" }, heads.length ? [alone ? "" : `${title(g.name, heads.length)}: `, ...heads.flatMap((p, i) => [i ? (alone ? ", " : " and ") : "", link(p)])] : ""));
    })))));
  const picks = el("div", { className: "picks" }, ward, party);
  main.append(el("h1", {}, "Councillors"), lead.groups.length ? intro : "", el("div", { className: "wards" }, map, el("div", {}, picks, list)));
  ward.value = wards.find(([n]) => wardSlug(n) === query.get("ward"))?.[0] || "";
  party.value = seats.find((g) => wardSlug(g.name) === query.get("party"))?.name || "";
  show();
}

async function councillor() {
  const [index, all, lead] = await Promise.all([get("index.json"), get("councillors.json"), posts()]);
  const p = all.find((x) => x.slug === id), n = index.people.findIndex((x) => x.slug === id), post = lead.posts[id];
  const heads = lead.groups.filter((s) => { const x = all.find((y) => y.slug === s); return x && group(x) === group(p); });
  const roles = [id === lead.leader && "Council Leader", id === lead.provost && "Lord Provost",
    lead.groups.includes(id) && `${title(group(p), 1)} of the ${short(group(p)).replace(/s$/, "")} group`,
    ...(post?.chairs || []).map(([r, c]) => `${r}, ${c}`)].filter(Boolean);
  main.append(el("div", { className: "who" }, face(p, "face big"), el("div", {}, el("h1", {}, p.name),
    el("p", { className: "quiet" }, p.ward ? el("a", { href: `${root}councillors/?ward=${wardSlug(p.ward)}` }, p.ward) : "", p.ward && p.party ? ", " : "", p.party),
    roles.length ? el("p", { className: "roles" }, roles.slice(0, id === lead.leader || id === lead.provost ? 1 : 2).join(". ")) : null,
    post ? el("p", {}, el("a", { className: "quiet", href: `https://democracy.edinburgh.gov.uk/mgUserInfo.aspx?UID=${post.id}`, target: "_blank", rel: "noopener" }, "Contact details on the Council’s site")) : null)));
  if (post && (post.sits.length || roles.length > 2)) main.append(el("details", { className: "sits fold" }, el("summary", {}, "Committees"),
    el("ul", {}, post.chairs.map(([r, c]) => el("li", {}, c, el("span", { className: "quiet" }, ` ${r}`))), post.sits.map((c) => el("li", {}, c)))));

  const spoke = index.meetings.map((m) => ({ m, rows: m.items.flatMap(([text, , who]) => who.filter(([x]) => x === n).map(([, t, d]) => [text, t, d])) })).filter((x) => x.rows.length);
  if (!spoke.length) main.append(el("p", {}, "No speeches in the meetings on this site yet."));
  else {
    const names = [...new Set(spoke.map((x) => x.m.title))].sort((a, b) => a.localeCompare(b)), box = el("div"), more = el("button", { className: "more", onclick: () => draw() }, "Show more");
    let shown = 0, chosen = spoke;
    const row = (m, [text, t, d]) => el("li", {}, el("a", { href: at(m.id, t) }, el("span", {}, subject(text)), el("span", { className: "quiet" }, lasts(d))));
    const section = ({ m, rows }) => {
      const usual = rows.filter(([t]) => routine.test(numbered(t)[1]) || /^including any notices/i.test(numbered(t)[1])), debated = rows.filter((r) => !usual.includes(r));
      return el("section", { className: "spoke" }, el("h3", {}, el("a", { href: `${root}m/${m.id}/` }, m.title), el("span", { className: "quiet" }, day(m.when))),
        debated.length ? el("ul", {}, debated.map((r) => row(m, r))) : null,
        usual.length ? el("details", { className: "extra" }, el("summary", {}, "Routine business"), el("ul", {}, usual.map((r) => row(m, r)))) : null);
    };
    const draw = () => { box.append(...chosen.slice(shown, shown + 5).map(section)); shown += 5; more.hidden = shown >= chosen.length; };
    const pick = el("select", { ariaLabel: "Committee", onchange: () => { chosen = pick.value ? spoke.filter((x) => x.m.title === pick.value) : spoke; shown = 0; box.replaceChildren(); draw(); } },
      el("option", { value: "" }, "All committees"), names.map((x) => el("option", { value: x }, x)));
    main.append(el("div", { className: "bar speeches" }, el("h2", {}, "Speeches"), names.length > 1 ? pick : null), box, more);
    draw();
  }
  const near = all.filter((x) => x.now && x.ward === p.ward && x.slug !== id).sort(bySurname);
  if (p.now && near.length) main.append(el("section", {}, el("h2", {}, `Also representing ${p.ward}`), el("ul", { className: "people" }, near.map(person))));
  main.append(before(index));
}

// ---- one meeting ----

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

async function meeting() {
  const m = await get(`m/${id}/meeting.json`);
  const video = el("video", { controls: true, playsInline: true, preload: "metadata" });
  if (m.pic) video.poster = "picture.jpg";
  // Safari and recent Chrome play the stream, which starts anywhere at once; others get the whole-file version
  const file = (m.hd || m.sd).replace("vod-edge-01", "dl-edge-01").replace(/\/chunklist\.m3u8$/, "");
  video.append(el("source", { src: "video.m3u8", type: "application/vnd.apple.mpegurl" }), el("source", { src: file, type: "video/mp4" }));
  const label = el("button", { onclick: () => {      // to this speech in the running order
    const node = lit.row && !lit.row.hidden ? lit.row : lit.li;
    if (order.scrollHeight > order.clientHeight + 4) scrollIn(node);
    else scrollTo({ top: scrollY + node.getBoundingClientRect().top - video.offsetHeight - 8, behavior: calm() ? "auto" : "smooth" });
    lit.node.focus({ preventScroll: true });
  } });
  const now = el("p", { className: "now", ariaLive: "polite", hidden: true }, label);
  const official = `https://edinburgh.public-i.tv/core/portal/webcast_interactive/${m.id}`;
  const outcome = el("details", { className: "outcome fold", hidden: true, open: matchMedia("(min-width: 60.01rem)").matches });
  const showOutcome = (d) => {                      // the minute's own words
    outcome.hidden = !d;
    if (!d) return outcome.replaceChildren();
    const text = el("div", { className: "minute" }, d.text.map((t) => el("p", {}, t)));
    outcome.replaceChildren(...[el("summary", {}, el("h2", {}, "What was decided")), text,
      d.text.length > 4 ? el("button", { className: "plain", onclick: (e) => { text.classList.add("all"); e.currentTarget.remove(); } }, "Show it all") : null,
      ...d.votes.map((v, i) => el("div", { className: "vote" }, el("h3", {}, d.votes.length > 1 ? `Vote ${i + 1}` : "Vote"),
        v.map((r) => r.names ? el("details", {}, el("summary", {}, el("span", {}, r.side), el("b", {}, String(r.n))), el("p", { className: "quiet" }, r.names))
          : el("div", { className: "side" }, el("span", {}, r.side), el("b", {}, String(r.n)))))),
      d.url ? el("p", {}, el("a", { className: "quiet", href: d.url, target: "_blank", rel: "noopener" }, "The Council’s minute")) : null].filter(Boolean));
  };
  Object.assign(document.getElementById("official"), { href: official, textContent: "This meeting’s official webcast" });
  let from = 0;                                     // where the shared link starts
  const share = el("button", { onclick: async () => {
    const url = new URL(location.pathname, location.origin);
    if (from) url.searchParams.set("t", from);
    if (navigator.share && matchMedia("(pointer: coarse)").matches) return navigator.share({ title: document.title, url: url.href }).catch(() => {});
    try { await navigator.clipboard.writeText(url.href); share.textContent = "Link copied"; }
    catch { prompt("Copy this link", url.href); }
    setTimeout(() => { share.textContent = "Share"; }, 2000);
  } }, "Share");

  let heading = null;                               // a jump still on its way
  const ready = new Promise((done) => (video.readyState ? done() : video.addEventListener("loadedmetadata", done, { once: true })));
  const go = async (s, play) => {
    from = s;
    history.replaceState(null, "", s ? `?t=${s}` : location.pathname);
    if (play) video.play().catch(() => {});         // inside the tap, or phones refuse
    heading = s;
    follow();                                       // marked at once, without waiting for the video
    await ready;
    if (heading === s) video.currentTime = s;
  };

  const rows = [], groups = [];
  const order = el("ol", { className: "order" }, m.items.map((it, i) => {
    const [no, title] = numbered(it.text), end = m.items[i + 1]?.s ?? m.secs;
    const head = [el("span", { className: "no" }, no), el("span", { className: "title" }, title, it.decided ? el("span", { className: "tag" }, it.decided.votes.length ? "Vote" : "Decided") : ""), el("span", { className: "quiet" }, lasts(Math.max(1, end - it.s)))];
    const links = [...it.papers, ...(it.plan ? [[`Planning application ${it.plan[0]}`, it.plan[1]]] : [])];
    const papers = links.length ? el("p", { className: "papers" }, links.map(([t, u]) => el("a", { href: u, target: "_blank", rel: "noopener" }, t))) : null;
    const li = el("li");
    if (!it.sp.length) {
      const b = el("button", { className: "item", onclick: () => go(it.s, true) }, head);
      rows.push({ s: it.s, e: end, node: b, li, label: title, decided: it.decided });
      li.append(b, papers || "");
      return li;
    }
    const box = el("details", {}, el("summary", { className: "item" }, head));
    const short = [];
    const list = el("ul", {}, it.sp.map(([p, s, d]) => {
      const [name, role] = m.people[p];
      const b = el("button", { onclick: () => go(s, true) }, el("span", { className: "time" }, clock(s)),
        el("span", {}, el("strong", {}, name), role ? el("span", { className: "quiet" }, ` ${role}`) : ""), el("span", { className: "quiet" }, lasts(d)));
      const row = el("li", {}, b);
      if (d < 10) { row.hidden = true; short.push(row); }
      rows.push({ s, e: s + d, node: b, li, box, row, label: `${name}, ${title}`, decided: it.decided });
      return row;
    }));
    if (short.length === it.sp.length) short.splice(0).forEach((r) => { r.hidden = false; });
    if (short.length) list.append(el("li", {}, el("button", { className: "all", onclick: (e) => { short.forEach((r) => { r.hidden = false; }); e.currentTarget.parentElement.remove(); } }, "Show short remarks")));
    groups.push(box);
    box.append(papers || "", list);
    li.append(box);
    return li;
  }));

  let lit = null;
  const follow = () => {
    const t = (heading ?? video.currentTime) + 0.5, row = rows.findLast((r) => r.s <= t);
    if (!row || row === lit) return;
    lit?.node.removeAttribute("aria-current");
    if (lit?.li !== row.li) { order.querySelector(".on")?.classList.remove("on"); row.li.classList.add("on"); showOutcome(row.decided); }
    if (row.box && lit?.box !== row.box) groups.forEach((g) => { g.open = g === row.box; });
    row.node.setAttribute("aria-current", "true");
    label.textContent = row.label;
    now.hidden = false;
    scrollIn(row.row && !row.row.hidden ? row.row : row.li, !lit);
    lit = row;
  };
  const scrollIn = (node, first) => {                      // only the running order moves, and only where it scrolls by itself
    if (order.scrollHeight > order.clientHeight + 4) order.scrollTo({ top: order.scrollTop + node.getBoundingClientRect().top - order.getBoundingClientRect().top - order.clientHeight / 4, behavior: first || calm() ? "auto" : "smooth" });
  };
  video.addEventListener("timeupdate", follow);
  video.addEventListener("seeked", () => { heading = null; follow(); });
  video.lastElementChild.addEventListener("error", () => {
    video.replaceWith(el("p", { className: "sorry" }, "This video won’t play here. ", el("a", { href: official }, "Watch the official webcast")));
  });

  main.append(el("div", { className: m.items.length ? "watch" : "watch alone" },
    el("div", { className: "stage" }, video),
    el("div", { className: "about" }, el("div", { className: "bar" }, el("div", {}, el("h1", {}, m.title), el("p", { className: "quiet" }, day(m.when, { weekday: "long", day: "numeric", month: "long", year: "numeric" }))), share),
      now, outcome),
    m.items.length ? order : null));
  const start = Math.min(Math.max(0, parseInt(query.get("t"), 10) || 0), Math.max(0, m.secs - 1));
  if (start) { video.removeAttribute("poster"); go(start, false); }
}

// ---- start ----

function missing() {
  main.append(el("h1", {}, "That page isn’t here"), el("p", {}, "The link may be wrong, or the meeting may not have been added yet."), el("p", {}, el("a", { href: root }, "See the latest meetings")));
}

/** Says what went wrong and offers a way on */
function failed() {
  const webcast = kind === "meeting" ? `https://edinburgh.public-i.tv/core/portal/webcast_interactive/${id}` : "https://edinburgh.public-i.tv/core/portal/webcasts";
  document.title = navigator.onLine ? "Sorry, this page didn’t load" : "You’re offline";
  main.replaceChildren(el("div", { className: "failed" },
    el("h1", {}, navigator.onLine ? "Sorry, this page didn’t load" : "You’re offline"),
    el("p", {}, navigator.onLine ? "It’s probably a problem with this site, not you. Trying again often fixes it." : "Connect to the internet, then try again."),
    el("button", { className: "go", onclick: () => location.reload() }, "Try again"),
    navigator.onLine ? el("p", {}, "Still not working? ", el("a", { href: webcast }, kind === "meeting" ? "Watch this meeting on the Council’s webcast site" : "Watch meetings on the Council’s webcast site"), ".") : null));
}

const box = document.querySelector("header input"), find = document.querySelector(".find");
find.addEventListener("click", () => {
  const open = document.body.classList.toggle("finding");
  find.setAttribute("aria-expanded", open);
  if (open) box.focus();                            // inside the tap, so phones show the keyboard
});
(async () => {
  try {
    if (kind === "home") {
      const index = await get("index.json"), q = (query.get("q") || "").trim().slice(0, 100);
      box.value = q;
      if (q) document.title = `${q} | ${document.title}`;
      main.append(...(q ? results(index, q) : listing(index)).filter(Boolean));
    } else await { meeting, councillor, councillors, missing }[kind]();
  } catch (e) {
    console.error(e);
    failed();
  }
})();
