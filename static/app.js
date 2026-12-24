"use strict";
const { root, kind, id } = document.body.dataset;
const main = document.getElementById("main");
const record = main.querySelector(".record");         // what the meeting decided, shown again under the player
main.querySelector(".text")?.remove();               // the plain version, for search engines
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
  const ask = () => fetch(path.startsWith("./") ? path : root + path);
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
const at = (meeting, s) => `${root}meetings/${meeting.path}/#t=${s}`;    // after a #, so each meeting has one address for search engines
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

/** "Motion by Councillor Burgess - Summerhall - referral from the Planning Committee" → the subject, then who moved
    it and where it came from. The Council's "By Councillor…" items are all motions. Anything unexpected stays whole. */
const parts = (text) => {
  let title = numbered(text)[1], by = "", from = "";
  const mover = title.match(/^((?:emergency )?motion )?by (?:the )?((?:councillor|cllr|lord provost).*?)(?:\s+[-–—]\s*|\s*[–—]\s*|-\s+)(.+)$/i);
  if (mover) {
    by = `${/^emerg/i.test(title) ? "Emergency motion" : "Motion"} by ${mover[2].replace(/councillor(s?)/i, "Cllr$1").replace(/^lord/i, "the Lord")}`;
    title = mover[3];
  }
  const tail = title.match(/^(.*?)\s*[-–—]\s*((?:referral from|response to (?:a )?motions?|motion by|report by|application (?:no|for)\b)\b.*)$/i);
  if (tail?.[1].trim()) [title, from] = [tail[1].trim(), tail[2][0].toUpperCase() + tail[2].slice(1).replace(/councillor/gi, "Cllr").replace(/Motion/g, "motion")];
  if (/^leader.?s report/i.test(title)) [title, from] = ["Questions to the Council Leader", "Leader’s report"];
  return { title, by, from };
};
const subject = (text) => parts(text).title;
const words = (s) => plain(s).split(/[^a-z0-9]+/).filter(Boolean);
const rank = (label) => /^main/i.test(label) ? 0 : /^append/i.test(label) ? 2 : 1;   // the main paper, then others, then appendices
/** What to call each paper. The Council's file names mostly repeat the item's title, so only what they add is kept. */
const papersOf = (it) => {
  const own = new Set(words(it.text)), used = {};
  return it.papers.map(([name, url]) => {
    const bare = name.replace(/^item\s+[\d.]+[a-z]?\s*[-–—:]?\s*|^\d+(?:\.\d+)+[a-z]?\s*[-–—:]?\s*|^\d+\s*(?:[-–—:]\s*|$)/i, "").replace(/^\([a-z]\)\s*[-–—]?\s*/i, "")
      .replace(/_/g, " ").replace(/(?:\s*[-–—]?\s*\b(?:v\d+(?:\.\d+)?|final|redacted))+$/i, "").replace(/\bNoR\b/, "Notice of Review").trim();
    const extra = bare.match(/\bappendi(?:x|ces)\b.*/i)?.[0], all = words(bare);
    const repeats = all.filter((w) => own.has(w)).length >= all.length * 0.6;
    const adds = bare.split(/\s+[-–—]\s+/).filter((bit) => words(bit).some((w) => !own.has(w))).join(" - ");
    let label = extra || (repeats ? "" : /^[\d\s.]*(?:[a-z]{3,9}[\s\d.]*)?$/i.test(adds) && /\d/.test(adds) ? bare : adds);
    label = label ? label[0].toUpperCase() + label.slice(1) : it.papers.length > 1 ? "Main paper" : "Read the paper";
    used[label] = (used[label] || 0) + 1;
    return [used[label] > 1 ? `${label} (${used[label]})` : label, url, name];
  }).sort(([a], [b]) => rank(a) - rank(b) || (rank(a) === 2 ? a.localeCompare(b, "en", { numeric: true }) : 0));
};
const paperLink = ([text, href, title = ""]) => el("a", { href, title, target: "_blank", rel: "noopener" }, text);
/** On a councillor's motion, the main paper is the motion itself */
const motionOf = (it) => parts(it.text).by ? papersOf(it).find(([label]) => label === "Read the paper" || label === "Main paper") : null;
/** "Motion by Cllr Burgess", linked to the motion when it's published */
const byline = (it) => { const { by } = parts(it.text), paper = motionOf(it); return paper ? paperLink([by, paper[1], paper[2]]) : by; };
/** An item's other papers and planning application */
const papersFor = (it) => {
  const link = paperLink, motion = motionOf(it)?.[1];
  const found = papersOf(it).filter(([, url]) => url !== motion), plan = it.plan ? link([`Planning application ${it.plan[0]}`, it.plan[1]]) : null;
  if (!found.length && !plan) return null;
  return el("div", { className: "papers" }, found.length && found[0][0] !== "Read the paper" ? el("strong", {}, "Papers") : null, found.map(link), plan);
};
const routine = /^(order of business|declarations? of interests?|deputations?|minutes?\b|(forward )?work programme|rolling actions|business bulletin|start of meeting|agenda reports pack|appointment of convener)/i;
const talk = (who) => who.reduce((n, [, , d]) => n + d, 0);

/** The latest Full Council: its longest debates, and the longest speeches in each */
function chamber({ people, meetings, front }) {
  const m = meetings.find((x) => x.id === front.id), url = `${root}meetings/${m.path}/`;
  const earlier = meetings.filter((x) => x.title === m.title && x.when < m.when).slice(0, 3);
  return el("section", { className: "chamber" },
    el("div", { className: "top" }, el("h1", { className: "unseen" }, "What councillors debated"),
      el("p", { className: "what" }, el("strong", {}, "Full Council"), " is when all of Edinburgh’s councillors meet to debate the city’s biggest issues, question the Council Leader and make major decisions, including the yearly budget."),
      el("a", { className: "go", href: url }, `Watch the ${day(m.when, { day: "numeric", month: "long" })} meeting`)),
    el("ul", { className: "debates" }, front.leads.map(({ item, start, still, who }, n) => {
      const [text, , all] = m.items[item];
      return el("li", {},
        el("a", { className: "lead", href: at(m, start) },
          el("span", { className: "still" }, el("img", { loading: n ? "lazy" : "eager", src: url + still, alt: "", width: 640, height: 360 }), el("span", { className: "length" }, lasts(talk(all)))),
          el("strong", {}, subject(text))),
        el("ul", { className: "speakers" }, who.slice(0, n ? 3 : 5).map(([p, t, d]) => el("li", {}, el("a", { href: at(m, t) }, face(people[p]), el("span", { className: "name" }, people[p].name), el("span", { className: "quiet" }, lasts(d)))))),
        el("a", { className: "whole", href: at(m, start) }, "Full debate"));
    })),
    earlier.length ? el("p", { className: "earlier" }, "Earlier Full Council meetings:", earlier.map((x) => el("a", { href: `${root}meetings/${x.path}/` }, day(x.when, { day: "numeric", month: "long", year: "numeric" })))) : null);
}

function card(m) {
  const topics = m.items.filter(([text, , who]) => who.length && !routine.test(numbered(text)[1])).sort((a, b) => talk(b[2]) - talk(a[2])).slice(0, 2);
  return el("li", {}, el("a", { className: "card", href: `${root}meetings/${m.path}/` },
    el("span", { className: "still" }, m.pic ? el("img", { loading: "lazy", src: `${root}meetings/${m.path}/picture.jpg`, alt: "", width: 640, height: 360 }) : null,
      el("span", { className: "length" }, lasts(m.secs))),
    el("strong", {}, m.title), el("span", { className: "quiet" }, day(m.when))),
    topics.length ? el("ul", { className: "topics" }, topics.map(([text, s]) => el("li", {}, el("a", { href: at(m, s) }, subject(text))))) : null);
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
  const title = subject(text);
  return el("li", {}, el("a", { className: "title", href: at(m, s) }, title),
    el("span", { className: "quiet" }, `${m.title}, ${day(m.when)}`),
    el("span", { className: "said" }, [...who].sort((a, b) => b[2] - a[2]).slice(0, 5).map(([p, t, d]) =>
      el("a", { href: at(m, t) }, index.people[p].name, el("span", { className: "quiet" }, ` ${lasts(d)}`)))));
}

// ---- councillors ----

const svg = (tag, attrs, ...kids) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...kids.flat());
  return node;
};
const wardSlug = (name) => plain(name).replace(/[^a-z0-9]+/g, "-");

const person = (p) => el("li", {}, el("a", { href: `${root}councillors/${p.slug}/` }, face(p),
  el("span", {}, el("strong", {}, p.name), el("span", { className: "quiet" }, [p.ward, p.party].filter(Boolean).join(", ")))));

/** Who holds which post. The pages still work without it. */
const posts = () => get("posts.json").catch(() => ({ groups: [], posts: {} }));
const PARTIES = [["Scottish National Party", "SNP", "#f5d90a"], ["Scottish Liberal Democrats", "Liberal Democrats", "#f79a1e"], ["Scottish Labour", "Labour", "#d3202f"], ["Scottish Green Party", "Greens", "#2f8f3e"], ["Scottish Conservatives", "Conservatives", "#1f6fc0"], ["Independent", "Independent", "#8a949b"]];
/** The group a councillor sits with: Labour and Co-operative members sit as Labour */
const group = (p) => /independent/i.test(p.party) ? "Independent" : /labour/i.test(p.party) ? "Scottish Labour" : p.party;
const short = (g) => PARTIES.find(([n]) => n === g)?.[1] || g;
const title = (g, n) => (g === "Scottish Green Party" ? "Co-convener" : "Leader") + (n > 1 ? "s" : "");
const bySurname = (a, b) => a.name.split(" ").pop().localeCompare(b.name.split(" ").pop());
const link = (p) => el("a", { href: `${root}councillors/${p.slug}/` }, p.name);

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
  const top = (p, role, what) => p ? el("li", {}, el("a", { href: `${root}councillors/${p.slug}/` }, face(p), el("span", {}, el("strong", {}, p.name), el("span", {}, role), el("span", { className: "quiet" }, `${short(group(p))}. ${what}`)))) : null;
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
  const near = all.filter((x) => x.now && x.ward === p.ward && x.slug !== id).sort(bySurname);
  main.append(el("div", { className: "who" }, face(p, "face big"), el("div", {}, el("h1", {}, p.name),
    el("p", { className: "quiet" }, p.ward ? el("a", { href: `${root}councillors/?ward=${wardSlug(p.ward)}` }, p.ward) : "", p.ward && p.party ? ", " : "", p.party),
    roles.length ? el("p", { className: "roles" }, roles.slice(0, id === lead.leader || id === lead.provost ? 1 : 2).join(". ")) : null,
    p.now && near.length ? el("p", { className: "quiet" }, "Also representing this ward: ", near.flatMap((x, i) => [i ? ", " : "", link(x)])) : null,
    post ? el("p", {}, el("a", { className: "quiet", href: `https://democracy.edinburgh.gov.uk/mgUserInfo.aspx?UID=${post.id}`, target: "_blank", rel: "noopener" }, "Contact details on the Council’s site")) : null)));
  const seats = post ? post.chairs.length + post.sits.length : 0;
  if (post && (post.sits.length || roles.length > 2)) main.append(el("details", { className: "sits fold" }, el("summary", {}, `${p.name} is a member of ${seats === 1 ? "1 committee" : `${seats} committees`}`),
    el("ul", {}, post.chairs.map(([r, c]) => el("li", {}, c, el("span", { className: "quiet" }, ` ${r}`))), post.sits.map((c) => el("li", {}, c)))));

  const spoke = index.meetings.map((m) => ({ m, rows: m.items.flatMap(([text, , who]) => who.filter(([x]) => x === n).map(([, t, d]) => [text, t, d])) })).filter((x) => x.rows.length);
  if (!spoke.length) main.append(el("p", {}, "No speeches in the meetings on this site yet."));
  else {
    const names = [...new Set(spoke.map((x) => x.m.title))].sort((a, b) => a.localeCompare(b)), box = el("div"), more = el("button", { className: "more", onclick: () => draw() }, "Show more");
    let shown = 0, chosen = spoke;
    const row = (m, [text, t, d]) => el("li", {}, el("a", { href: at(m, t) }, el("span", {}, subject(text)), el("span", { className: "quiet" }, lasts(d))));
    const section = ({ m, rows }, i) => {             // the latest is open, with their five longest speeches
      const usual = ([t]) => routine.test(numbered(t)[1]) || /^including any notices/i.test(numbered(t)[1]);
      const top = [...rows].sort((a, b) => usual(a) - usual(b) || b[2] - a[2]).slice(0, 5), rest = rows.filter((r) => !top.includes(r));
      return el("details", { className: "spoke fold", open: !shown && !i }, el("summary", {}, el("h3", {}, m.title, el("span", { className: "quiet" }, day(m.when)))),
        el("ul", {}, rows.filter((r) => top.includes(r)).map((r) => row(m, r))),
        rest.length ? el("details", { className: "extra" }, el("summary", {}, "Shorter speeches and routine business"), el("ul", {}, rest.map((r) => row(m, r)))) : null,
        el("p", {}, el("a", { href: `${root}meetings/${m.path}/` }, "Watch the whole meeting")));
    };
    const draw = () => { box.append(...chosen.slice(shown, shown + 5).map(section)); shown += 5; more.hidden = shown >= chosen.length; };
    const pick = el("select", { ariaLabel: "Committee", onchange: () => { chosen = pick.value ? spoke.filter((x) => x.m.title === pick.value) : spoke; shown = 0; box.replaceChildren(); draw(); } },
      el("option", { value: "" }, "All committees"), names.map((x) => el("option", { value: x }, x)));
    main.append(el("div", { className: "bar speeches" }, el("h2", {}, `What ${p.name} said in council`), names.length > 1 ? pick : null), box, more);
    draw();
  }
  main.append(before(index));
}

// ---- one meeting ----

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const icon = (d) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", d);
  svg.append(path);
  return svg;
};
const ICONS = { play: "M5 3v14l12-7z", pause: "M5 3h4v14H5zM11 3h4v14h-4z", sound: "M3 7v6h3l5 4V3L6 7zM13 6.500v1.700a2 2 0 0 1 0 3.600v1.700a3.700 3.700 0 0 0 0-7z",
  muted: "M3 7v6h3l5 4V3L6 7zM13 8l1-1 1.500 1.500L17 7l1 1-1.500 1.500L18 11l-1 1-1.500-1.500L14 12l-1-1 1.500-1.500z", full: "M3 3h5v2H5v3H3zM12 3h5v5h-2V5h-3zM3 12h2v3h3v2H3zM15 12h2v5h-5v-2h3z" };

/** The video with its own bar: play, a scrubber, the time, speed, sound and full screen. where() is the place in the
    meeting, which runs ahead of the video while a jump is on its way; move() goes to a place without playing. */
function player(video, secs, where, move) {
  const button = (name, label, act) => el("button", { type: "button", ariaLabel: label, title: label, onclick: act }, icon(ICONS[name]));
  const become = (b, name, label) => { b.replaceChildren(icon(ICONS[name])); b.ariaLabel = b.title = label; };
  const toggle = () => { if (video.paused) video.play().catch(() => {}); else video.pause(); };
  const play = button("play", "Play", toggle), sound = button("sound", "Mute", () => { video.muted = !video.muted; });
  const full = button("full", "Full screen", () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (box.requestFullscreen) box.requestFullscreen().catch(() => {});
    else video.webkitEnterFullscreen?.();           // iPhones only offer their own
  });
  const speed = el("select", { ariaLabel: "Playback speed", title: "Playback speed", onchange: () => { video.defaultPlaybackRate = video.playbackRate = +speed.value; speed.blur(); } },
    [0.75, 1, 1.25, 1.5, 1.75, 2].map((n) => el("option", { value: n, selected: n === 1 }, `${n}×`)));
  const fill = el("span"), time = el("span", { className: "clock" });
  const scrub = el("div", { className: "scrub", role: "slider", tabIndex: 0, ariaLabel: "Place in the meeting" }, el("span", {}, fill));
  const bar = el("div", { className: "controls" }, play, scrub, time, speed, sound, full), box = el("div", { className: "player awake" }, video, bar);
  let held = null, timer;                           // where the scrubber is being dragged to
  const length = () => Number.isFinite(video.duration) && video.duration ? video.duration : secs;
  const draw = () => {
    const t = Math.min(length(), held ?? where());
    fill.style.width = `${(t / length()) * 100}%`;
    time.textContent = `${clock(t)} / ${clock(length())}`;
    Object.assign(scrub, { ariaValueMin: "0", ariaValueMax: String(Math.round(length())), ariaValueNow: String(Math.round(t)), ariaValueText: time.textContent });
  };
  const wake = () => { box.classList.add("awake"); clearTimeout(timer); timer = setTimeout(() => { if (held === null) box.classList.remove("awake"); }, 3000); };
  const place = (x) => { const r = scrub.firstChild.getBoundingClientRect(); held = Math.min(1, Math.max(0, (x - r.left) / r.width)) * length(); draw(); };
  scrub.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    try { scrub.setPointerCapture(e.pointerId); } catch { /* not a real pointer */ }
    place(e.clientX);
  });
  scrub.addEventListener("pointermove", (e) => { if (held !== null) place(e.clientX); });
  scrub.addEventListener("pointerup", () => { if (held !== null) { const t = held; held = null; move(t); } });   // the video moves once, on letting go
  scrub.addEventListener("pointercancel", () => { held = null; draw(); });
  scrub.addEventListener("keydown", (e) => {
    const t = { ArrowRight: where() + 5, ArrowLeft: where() - 5, PageUp: where() + 60, PageDown: where() - 60, Home: 0, End: length() - 1 }[e.key];
    if (t !== undefined) { e.preventDefault(); move(Math.min(length() - 1, Math.max(0, t))); }
  });
  let asleep = false;                               // on a phone, the first tap only brings the bar back
  box.addEventListener("pointerdown", () => { asleep = !box.classList.contains("awake") && !video.paused; wake(); });
  box.addEventListener("pointermove", wake);
  box.addEventListener("keydown", wake);
  video.addEventListener("click", (e) => { if (e.pointerType !== "touch" || !asleep) toggle(); });
  for (const name of ["timeupdate", "seeking", "seeked", "durationchange"]) video.addEventListener(name, draw);
  video.addEventListener("play", () => { box.classList.add("playing"); become(play, "pause", "Pause"); wake(); });
  video.addEventListener("pause", () => { box.classList.remove("playing"); become(play, "play", "Play"); });
  video.addEventListener("volumechange", () => become(sound, video.muted ? "muted" : "sound", video.muted ? "Unmute" : "Mute"));
  video.addEventListener("ratechange", () => { speed.value = video.playbackRate; });
  video.addEventListener("waiting", () => box.classList.add("loading"));
  for (const name of ["playing", "canplay", "seeked", "pause"]) video.addEventListener(name, () => box.classList.remove("loading"));
  document.addEventListener("fullscreenchange", () => { full.ariaLabel = full.title = document.fullscreenElement ? "Leave full screen" : "Full screen"; });
  draw();
  return { box, draw };
}

/** The time in the address, as in #t=7995 */
const placed = () => +(location.hash.match(/^#t=(\d+)/)?.[1] || 0);

async function meeting() {
  const m = await get("./meeting.json");
  const video = el("video", { playsInline: true, preload: "metadata" });
  if (m.pic) video.poster = "picture.jpg";
  // Safari and recent Chrome play the stream, which starts anywhere at once; others get the whole-file version
  const file = (m.hd || m.sd).replace("vod-edge-01", "dl-edge-01").replace(/\/chunklist\.m3u8$/, "");
  video.append(el("source", { src: "video.m3u8", type: "application/vnd.apple.mpegurl" }), el("source", { src: file, type: "video/mp4" }));
  const label = el("button", { className: "topic", onclick: () => {      // to this speech in the running order
    const node = lit.row && !lit.row.hidden ? lit.row : lit.li;
    if (order.scrollHeight > order.clientHeight + 4) scrollIn(node);
    else scrollTo({ top: scrollY + node.getBoundingClientRect().top - video.offsetHeight - 8, behavior: calm() ? "auto" : "smooth" });
    lit.node.focus({ preventScroll: true });
  } });
  const note = el("p", { className: "quiet" }), speaker = el("div", { ariaLive: "polite" }), papers = el("div");
  const now = el("div", { className: "now", hidden: true }, el("h2", {}, label), note, speaker, papers);
  const showNow = ({ it, p }) => {                  // what's being discussed, who's speaking and the papers
    const { title, by, from } = parts(it.text), origin = it.plan ? "" : from;
    label.textContent = title;
    note.replaceChildren(byline(it), by && origin ? ". " : "", origin);
    note.hidden = !by && !origin;
    papers.replaceChildren(papersFor(it) || "");
    if (p === undefined) return speaker.replaceChildren();
    const [name, role] = m.people[p], slug = m.who[p];
    const text = el("span", {}, el("strong", {}, name), role ? el("span", { className: "quiet" }, role) : null);
    speaker.replaceChildren(slug ? el("a", { className: "speaker", href: `${root}councillors/${slug}/` }, face({ name: name.replace(/^(?:Cllr|Councillor)\.? /, ""), slug, photo: m.faces.includes(slug) }), text)
      : el("div", { className: "speaker" }, text));
  };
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
  const date = day(m.when, { day: "numeric", month: "long", year: "numeric" });
  const send = async (words, s) => {                // the phone's own share sheet, or a copied link
    menu.hidden = true;
    share.setAttribute("aria-expanded", "false");
    const url = new URL(location.pathname, location.origin);
    if (s) url.hash = `t=${s}`;
    if (navigator.share && matchMedia("(pointer: coarse)").matches) return navigator.share({ title: words, text: words, url: url.href }).catch(() => {});
    try { await navigator.clipboard.writeText(url.href); share.textContent = "Link copied"; }
    catch { prompt("Copy this link", url.href); }
    setTimeout(() => { share.textContent = "Share"; }, 2000);
  };
  const choices = () => {                           // from what's playing now: the speech, the debate, the meeting
    const whole = ["Whole meeting", `${m.title}, ${date}`, `${m.title}, ${date}`, 0];
    if (!lit) return [whole];
    const { it, p, s } = lit, topic = subject(it.text), name = p === undefined ? "" : m.people[p][0];
    return [name ? ["This speech", name, `${name} on ${topic}`, s] : null,
      [new Set(it.sp.map(([x]) => x)).size > 1 ? "This debate" : "This item", topic, `${topic}, ${m.title}, ${date}`, it.s], whole].filter(Boolean);
  };
  const menu = el("div", { className: "menu", id: "share-menu", hidden: true });
  const share = el("button", { ariaExpanded: "false", onclick: () => {
    const found = choices();
    if (found.length === 1) return send(found[0][2], 0);
    menu.replaceChildren(...found.map(([what, which, words, s]) => el("button", { onclick: () => { share.focus(); send(words, s); } }, el("strong", {}, what), el("span", { className: "quiet" }, which))));
    menu.hidden = !menu.hidden;
    share.setAttribute("aria-expanded", String(!menu.hidden));
  } }, "Share");
  share.setAttribute("aria-controls", "share-menu");
  const sharing = el("span", { className: "share" }, share, menu);
  const shut = () => { menu.hidden = true; share.setAttribute("aria-expanded", "false"); };
  document.addEventListener("pointerdown", (e) => { if (!sharing.contains(e.target)) shut(); });
  sharing.addEventListener("keydown", (e) => { if (e.key === "Escape" && !menu.hidden) { shut(); share.focus(); } });
  sharing.addEventListener("focusout", (e) => { if (e.relatedTarget && !sharing.contains(e.relatedTarget)) shut(); });

  let heading = null;                               // a jump still on its way
  const ready = new Promise((done) => (video.readyState ? done() : video.addEventListener("loadedmetadata", done, { once: true })));
  const go = async (s, play) => {
    // some phones share the canonical address instead of the one in the bar, which would lose the time. Search engines never get here with a #
    if (play || placed()) document.querySelector("link[rel=canonical]")?.remove();
    history.replaceState(null, "", location.pathname + (s ? `#t=${s}` : ""));
    if (play) video.play().catch(() => {});         // inside the tap, or phones refuse
    heading = s;
    follow();                                       // marked at once, without waiting for the video
    screen.draw();
    await ready;
    if (heading === s) video.currentTime = s;
  };
  const screen = player(video, m.secs, () => heading ?? video.currentTime, async (s) => {
    heading = s;
    video.removeAttribute("poster");
    follow();
    screen.draw();
    await ready;
    if (heading === s) video.currentTime = s;
  });

  const rows = [], groups = [];
  const order = el("ol", { className: "order" }, m.items.map((it, i) => {
    const [no] = numbered(it.text), { title, by } = parts(it.text), apart = !it.sp.length && motionOf(it), end = m.items[i + 1]?.s ?? m.secs;
    const head = [el("span", { className: "no" }, no), el("span", { className: "title" }, title, by && !apart ? el("span", { className: "by" }, byline(it)) : "", it.decided ? el("span", { className: "tag" }, it.decided.votes.length ? "Vote" : "Decided") : ""), el("span", { className: "quiet" }, lasts(Math.max(1, end - it.s)))];
    const papers = papersFor(it);
    const li = el("li");
    if (!it.sp.length) {
      const b = el("button", { className: "item", onclick: () => go(it.s, true) }, head);
      rows.push({ s: it.s, e: end, node: b, li, it });
      li.append(b, apart ? el("p", { className: "by apart" }, byline(it)) : "", papers || "");   // a link can't sit inside a button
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
      rows.push({ s, e: s + d, node: b, li, box, row, it, p });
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
    const t = (heading ?? video.currentTime) + 0.5;
    let row = rows.findLast((r) => r.s <= t);
    if (row?.row?.hidden) {                         // a short remark not on show: stay with the speaker before it, or go to the item's first
      const shown = rows.filter((r) => r.box === row.box && !r.row.hidden);
      row = shown.findLast((r) => r.s <= t) || shown[0];
    }
    if (!row || row === lit) return;
    lit?.node.removeAttribute("aria-current");
    if (lit?.li !== row.li) { order.querySelector(".on")?.classList.remove("on"); row.li.classList.add("on"); showOutcome(row.it.decided); }
    if (row.box && lit?.box !== row.box) groups.forEach((g) => { g.open = g === row.box; });
    row.node.setAttribute("aria-current", "true");
    showNow(row);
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
    screen.box.replaceWith(el("p", { className: "sorry" }, "This video won’t play here. ", el("a", { href: official }, "Watch the official webcast")));
  });

  main.append(el("div", { className: m.items.length ? "watch" : "watch alone" },
    el("div", { className: "stage" }, screen.box),
    el("div", { className: "about" }, el("div", { className: "bar" }, el("div", {}, el("h1", {}, m.title), el("p", { className: "quiet" }, day(m.when, { weekday: "long", day: "numeric", month: "long", year: "numeric" }))), sharing),
      now, outcome),
    m.items.length ? order : null));
  if (record) main.append(record);
  const open = (t) => { const s = Math.min(t, Math.max(0, m.secs - 1)); if (s) { video.removeAttribute("poster"); go(s, false); } };
  open(placed() || parseInt(query.get("t"), 10) || 0);   // search engines link to a moment with ?t=
  addEventListener("hashchange", () => open(placed()));  // a link to another moment, pasted while this meeting is open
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
