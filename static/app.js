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
/** Where a moment is watched: on its debate's own page if it has one, or in the whole meeting. The time goes after a #, so each page has one address for search engines */
const at = (meeting, s) => {
  const [page, first] = meeting.items.find(([, from, who, own]) => own && (s === from || s === own[1] || who.some(([, t]) => t === s)))?.[3] || [];
  return `${root}meetings/${meeting.path}/${page ? `${page}/` : ""}${page && s <= first ? "" : `#t=${s}`}`;
};
const plain = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’']/g, "");
const words = (s) => plain(s).split(/[^a-z0-9]+/).filter(Boolean);
/** A word without a simple ending, to compare with another: lane and lanes, cycle and cycling, policy and policies */
const stem = (w) => w.replace(/y$/, "i").replace(/^(.{3,}?)(?:ings?|es|e)$|^(.{2,}[^s])s$/, "$1$2");
/** How well a typed word matches some text: 2 for a whole word or its plural, 1 for the start of a word or another ending, 0 for neither. Every search uses this */
const fits = (w, text) => Math.max(0, ...words(text).map((x) => x.startsWith(w) + (stem(x) === stem(w))));
/** The same for an agenda item. Its original title isn't shown, so only a whole word there counts */
const fitsItem = (w, text) => fits(w, subject(text)) || +(fits(w, text) === 2);
/** One letter wrong, missing, extra or swapped */
const slip = (a, b) => {
  let n = 0;
  while (n < a.length && a[n] === b[n]) n++;
  const [x, y] = [a.slice(n), b.slice(n)];
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1) || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
};
/** "7 b) Motion by…" → ["7.2", "Motion by…"], the way the Council's papers number it */
const numbered = (text) => {
  const m = text.match(/^(\d+)\s*([a-z]{1,2})\)\s*(.+)$/i);
  if (m) return [`${m[1]}.${[...m[2].toLowerCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 96, 0)}`, m[3]];
  const w = text.match(/^(\d+)\s*([^\w\s(])\)\s*(.+)$/), after = w ? "{|}~\x7f€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ".indexOf(w[2]) : -1;   // past z, the webcast letters its items with whatever character code comes next
  if (w) return [after < 0 ? w[1] : `${w[1]}.${27 + after}`, w[3]];
  const n = text.match(/^(\d+(?:\.\d+)*)\.?\s+(.+)$/);
  return n ? [n[1], n[2]] : ["", text];
};
const face = (p, cls = "face") => {
  const box = el("span", { className: cls, ariaHidden: "true" });
  box.dataset.initials = p.name.split(/\s+/).map((w) => w[0]).filter((_, i, a) => !i || i === a.length - 1).join("");
  if (p.photo) box.append(el("img", { loading: "lazy", src: `${root}${p.folder || "faces"}/${p.slug}.jpg`, alt: "", width: 208, height: 322 }));
  return box;
};

/** Portraits, then words: one person, or a few overlapping */
const named = (people, ...text) => el("span", { className: "named" }, people.map((p) => face(p)), el("span", {}, ...text));

const still = (m, ...more) => el("span", { className: "still" }, m.pic ? el("img", { loading: "lazy", src: `${root}meetings/${m.path}/picture.jpg`, alt: "", width: 640, height: 360 }) : null, ...more);
/** A committee's latest meeting here, if it has any */
const latest = (index, c) => index.meetings.reduce((a, m) => m.title === c && (!a || m.when > a.when) ? m : a, null);

/** A dropdown whose choices can have a small picture and a few words under them: [value, picture, words]. Browsers that can't show those get the ordinary list */
const RICH = CSS.supports("appearance", "base-select");
const choose = (label, all, choices, onchange) => {
  const pick = el("select", { className: RICH ? "rich" : "", ariaLabel: label, onchange }, RICH ? el("button", { type: "button" }, el("selectedcontent")) : "", el("option", { value: "" }, all));
  pick.append(...choices.map(([value, picture, quiet]) => el("option", { value }, RICH ? [picture, el("span", {}, value, quiet ? el("span", { className: "quiet" }, quiet) : "")] : value)));
  return pick;
};
const committees = (names, onchange, role = () => "") => choose("Committee", "All committees", names.map((c) => [c, "", role(c) && el("b", {}, role(c))]), onchange);

// ---- the front page, meetings and search ----

/** Plainer names for the Council's standing items, the same as in build.py */
const HEADINGS = [["minutes?", "Minutes of earlier meetings"], ["order of business", "Running order"], 
  ["business bulletin", "News and updates"], ["rolling actions(?: log)?", "Progress on earlier decisions"], ["(?:forward )?work programme", "Reports due at later meetings"], ["motions", "Councillors’ proposals"],
  ["referral reports", "Reports from other committees"], ["including any notices of motion.*", "Urgent items"], ["resolution to consider in private", "What to discuss in private"], ["appointment of convener", "Choosing a chair"]]
  .map(([old, name]) => [new RegExp(`^${old}\\.?$`, "i"), name]);
/** Council words kept because people will meet them elsewhere, each with what it means. In a page they are the word and an "i", and only the "i" opens the meaning */
const TERMS = {
  deputation: ["Deputation", "People speaking to councillors for a group or organisation, about something on the agenda."],
  declaration: ["Declaration of interests", "Councillors must say if money, work, family or another connection could be seen to influence them on an item. They then normally leave while it’s decided."],
  amended: ["Amended", "Changed before it was approved. Councillors can suggest changes, called amendments."],
  noted: ["Noted", "Councillors took in the information. They may also have asked for more, or passed it to another committee."],
  replaced: ["Replaced", "Another councillor put forward their own proposal to take its place. Councillors approved that one, not the original."],
};
let meaning;
const term = (word) => {
  const [name, words] = TERMS[Object.keys(TERMS).find((k) => word.toLowerCase().startsWith(k))];
  if (!meaning) {
    meaning = el("div", { className: "meaning", popover: "auto" });
    document.body.append(meaning);
    addEventListener("scroll", () => meaning.hidePopover?.(), { passive: true, capture: true });
  }
  const b = el("button", { type: "button", className: "term", onclick: (e) => {
    e.stopPropagation();                            // not a click on the row or box it sits in
    meaning.replaceChildren(el("strong", {}, name), el("p", {}, words), el("button", { type: "button", ariaLabel: "Close", onclick: () => meaning.hidePopover() }, "×"));
    requestAnimationFrame(() => {
      const at = b.getBoundingClientRect(), w = meaning.offsetWidth, h = meaning.offsetHeight;
      meaning.style.left = `${Math.max(8, Math.min(at.left, document.documentElement.clientWidth - w - 8))}px`;
      meaning.style.top = `${at.bottom + 6 + h > innerHeight ? Math.max(8, at.top - h - 6) : at.bottom + 6}px`;
    });
  } }, el("span", { className: "i", ariaHidden: "true" }, "i"), el("span", { className: "unseen" }, `What “${name}” means`));
  b.popoverTargetElement = meaning;
  return [word.replace(/\S+$/, ""), el("span", { className: "last" }, word.match(/\S+$/)[0], b)];   // the "i" never starts a line on its own
};
/** A line of our own with its first term marked: pattern says which count there */
const marked = (text, pattern = /\b(?:amended|replaced)\b/i) => {
  const at = text.match(pattern);
  return at ? [text.slice(0, at.index), ...term(at[0]), text.slice(at.index + at[0].length)].filter(Boolean) : [text];
};
const STANDING = /^(?:deputations?|declarations? of interests?)(?=\.?$)/i;

/** "referral from the Planning Committee" → "Sent by the Planning Committee" */
const origin = (s) => (s[0].toUpperCase() + s.slice(1)).replace(/councillor|cllr/gi, "Councillor").replace(/^Referral from (?:the )?/i, "Sent by the ")
  .replace(/^Response to (?:an? )?motion by /i, "Follows a proposal by ").replace(/^Response to motions by /i, "Follows proposals by ").replace(/^Response to (?:an? )?motions?/i, "Follows an earlier proposal").replace(/^Motion by /i, "Proposed by ");

/** "Motion by Councillor Burgess - Summerhall - referral from the Planning Committee" → the subject, then who moved
    it and where it came from. The Council's "By Councillor…" items are all motions. Anything unexpected stays whole. */
const parts = (text) => {
  let title = numbered(text)[1], by = "", from = "";
  const mover = title.match(/^((?:emergency )?motion )?by (?:the )?((?:councillor|cllr|lord provost).*?)(?:\s+[-–—]\s*|\s*[–—]\s*|-\s+)(.+)$/i);
  if (mover) {
    by = `${/^emerg/i.test(title) ? "Urgent proposal" : "Proposed"} by ${mover[2].replace(/(?:councillor|cllr)(s?)/i, "Councillor$1").replace(/^lord/i, "the Lord")}`;
    title = mover[3];
  }
  const tail = title.match(/^(.*?)\s*[-–—]\s*((?:referral from|response to (?:a )?motions?|motion by|report by|application (?:no|for)\b)\b.*)$/i);
  if (tail?.[1].trim()) [title, from] = [tail[1].trim(), origin(tail[2])];
  if (/^leader.?s report/i.test(title)) [title, from] = ["Questions to the Council Leader", "Leader’s report"];
  title = HEADINGS.find(([old]) => old.test(title.trim()))?.[1] || title;
  return { title, by, from };
};
const subject = (text) => parts(text).title;
const rank = (label) => /^main/i.test(label) ? 0 : /^(append|annex)/i.test(label) ? 2 : 1;   // the main paper, then others, then annexes and appendices
/** What to call each paper. The Council's file names mostly repeat the item's title, so only what they add is kept. */
const papersOf = (it) => {
  const own = new Set(words(it.text)), used = {};
  const found = it.papers.map(([name, url]) => {
    const bare = name.replace(/^item\s+[\d.]+[a-z]?\s*[-–—:]?\s*|^\d+(?:\.\d+)+[a-z]?\s*[-–—:]?\s*|^\d+\s*(?:[-–—:]\s*|$)/i, "").replace(/^\([a-z]\)\s*[-–—]?\s*/i, "")
      .replace(/_/g, " ").replace(/(?:\s*[-–—]?\s*\b(?:v\d+(?:\.\d+)?|final|redacted))+$/i, "").replace(/\bCllrs?\b\.?/gi, (x) => /s\.?$/i.test(x) ? "Councillors" : "Councillor").replace(/\bNoR\b/, "Notice of Review").trim();
    const extra = bare.match(/\b(?:appendi(?:x|ces)\b|annex(?:es)?(?=\s+(?:\d|[a-z]\b)|$)|app(?:en)?\.?(?=\s*\d)).*/i)?.[0].replace(/^app(?:en)?\.?(?=\s*\d)\s*/i, "Appendix ").replace(/^(\w+ )0+(?=\d)/, "$1");
    const all = words(bare), repeats = all.filter((w) => own.has(w)).length >= all.length * 0.6;
    const adds = bare.split(/\s+[-–—]\s+/).filter((bit) => words(bit).some((w) => !own.has(w))).join(" - ");
    let label = extra || (repeats ? "" : /^[\d\s.]*(?:[a-z]{3,9}[\s\d.]*)?$/i.test(adds) && /\d/.test(adds) ? bare : adds);
    return { label, adds, url, name, passed: /\breferr(?:al|ed)\b|\bto F&R$/i.test(bare) };
  });
  const same = found.filter((p) => !p.label);       // named after the item itself: at most one of them is the main paper
  if (same.length > 1) {
    const reports = same.filter((p) => !p.passed);      // the report itself, rather than another committee passing it on
    for (const p of same) p.label = reports.length && p.passed ? "Report from the other committee" : reports.length === 1 ? "" : p.adds;
    same.filter((p) => !p.label).slice(1).forEach((p) => { p.label = `Paper ${found.indexOf(p) + 1}`; });
  }
  return found.map(({ label, url, name }) => {
    label = label ? label[0].toUpperCase() + label.slice(1) : it.papers.length > 1 ? "Main paper" : "Read the paper";
    used[label] = (used[label] || 0) + 1;
    return [used[label] > 1 ? `${label} (${used[label]})` : label, url, name];
  }).sort(([a], [b]) => rank(a) - rank(b) || (rank(a) === 2 ? a.localeCompare(b, "en", { numeric: true }) : 0));
};
const paperLink = ([text, href, title = ""]) => el("a", { href, title, target: "_blank", rel: "noopener" }, text);
/** On a councillor's motion, the main paper is the motion itself */
const motionOf = (it) => parts(it.text).by ? papersOf(it).find(([label]) => label === "Read the paper" || label === "Main paper") : null;
/** "Proposed by Councillor Steve Burgess", linked to the motion when it's published */
const byline = (it) => { const { by } = parts(it.text), paper = motionOf(it); return paper ? paperLink([by, paper[1], paper[2]]) : by; };
/** An item's other papers and planning application, on one line: past two, the rest wait behind a button */
const papersFor = (it) => {
  const motion = motionOf(it)?.[1], links = papersOf(it).filter(([, url]) => url !== motion).map(paperLink);
  if (it.plan) links.splice(1, 0, paperLink([`Planning application ${it.plan[0]}`, it.plan[1]]));
  const own = it.page ? el("a", { href: `${it.page}/` }, "Open this debate") : null;
  if (!links.length) return own && el("div", { className: "papers" }, own);
  const rest = links.length > 2 ? links.splice(1) : [];
  const more = rest.length ? el("button", { className: "unfold", ariaExpanded: "false", onclick: () => {
    const open = more.ariaExpanded === "false";
    more.ariaExpanded = String(open);
    more.textContent = open ? "Show fewer" : `${rest.length} more papers`;
    rest.forEach((x) => { x.hidden = !open; });
  } }, `${rest.length} more papers`) : null;
  rest.forEach((x) => { x.hidden = true; });
  return el("div", { className: "papers" }, links, rest, more, own);
};
const routine = /^(order of business|declarations? of interests?|deputations?|minutes?\b|(forward )?work programme|rolling actions|business bulletin|start of meeting|agenda reports pack|appointment of convener)/i;
const talk = (who) => who.reduce((n, [, , d]) => n + d, 0);

const watch = (m) => el("a", { className: "go", href: `${root}meetings/${m.path}/` }, `Watch the ${day(m.when, { day: "numeric", month: "long" })} meeting`);
/** Words written by hand, as page pieces: **bold**, __italics__ and [links](https://…), one inside another. Anything else stays as typed */
const MARKS = /\*\*(.+?)\*\*|__(.+?)__|\[([^\]]+)\]\((https:\/\/[^\s()]+)\)/;
function rich(text) {
  const m = MARKS.exec(text);
  if (!m) return [text];
  const [whole, bold, slant, words, href] = m, here = href?.startsWith(new URL(root, location.href).href);
  return [text.slice(0, m.index), bold ? el("strong", {}, rich(bold)) : slant ? el("em", {}, rich(slant)) : el("a", { href, ...(here ? {} : { target: "_blank", rel: "noopener" }) }, rich(words)), ...rich(text.slice(m.index + whole.length))];
}

/** A meeting's main debates, each with who spoke longest: the front page's, or a committee's latest meeting on its own */
function debates({ people, meetings }, top, leads) {
  const led = leads.length === 5;     // only Home has five, and its first is large
  return el("ul", { className: led ? "debates led" : "debates" }, leads.map(({ item, start, still, who, title, line }, n) => {
    const m = top, url = `${root}meetings/${m.path}/`;
    const [text, from] = m.items[item], end = m.items[item + 1]?.[1] ?? m.secs;     // timed as on the meeting's page, pauses and votes included
    const inside = ([, t]) => t >= from && t < end, mixed = m.items.some(([, , said], i) => i !== item && said.some(inside));
    const length = who.every(inside) && !mixed ? end - from : talk(m.items[item][2]);   // an item taken out of order, or with others taken during it: only how long people spoke
    return el("li", {},
      el("a", { className: "lead", href: at(m, start) },
        el("span", { className: "still" }, el("img", { loading: n ? "lazy" : "eager", src: url + still, alt: "", width: 640, height: 360 }), el("span", { className: "length" }, lasts(length))),
        el("strong", {}, title || subject(text))),
      line ? el("p", {}, rich(line)) : null,
      el("ul", { className: "speakers" }, who.slice(0, led && !n ? 5 : 3).map(([p, t, d]) => el("li", {}, el("a", { href: at(m, t) }, named([people[p]], people[p].name), el("span", { className: "quiet" }, lasts(d)))))),
      el("a", { className: "whole", href: at(m, start) }, "Full debate"));
  }));
}

/** The latest Full Council: its longest debates, and the longest speeches in each. Or another meeting's, with an introduction of its own */
function chamber({ people, meetings, front }) {
  const top = meetings.find((x) => x.id === front.id), full = top.title === "Full Council";
  const earlier = meetings.filter((x) => x.title === top.title && x.when < top.when).slice(0, 3);
  return el("section", { className: "chamber" },
    el("div", { className: "top" }, el("h1", { className: "unseen" }, "What councillors debated"),
      el("p", { className: "what" }, front.intro ? rich(front.intro) : full ? [el("strong", {}, "Full Council"), " is when all of Edinburgh’s councillors meet to debate the city’s biggest issues, question the Council Leader and make major decisions, including the yearly budget."] : [el("strong", {}, top.title), `, ${day(top.when, { day: "numeric", month: "long", year: "numeric" })}`]),
      watch(top)),
    debates({ people, meetings }, top, front.leads),
    earlier.length ? el("p", { className: "earlier" }, `Earlier ${top.title} meetings:`, earlier.map((x) => el("a", { href: `${root}meetings/${x.path}/` }, day(x.when, { day: "numeric", month: "long", year: "numeric" })))) : null);
}

function card(m, name = m.title, under = day(m.when)) {
  const topics = m.items.filter(([text, , who]) => who.length && !routine.test(numbered(text)[1])).sort((a, b) => talk(b[2]) - talk(a[2])).slice(0, 2);
  return el("li", {}, el("a", { className: "card", href: `${root}meetings/${m.path}/` },
    still(m,
      el("span", { className: "length" }, lasts(m.secs))),
    el("strong", {}, name), el("span", { className: "quiet" }, under)),
    topics.length ? el("ul", { className: "topics" }, topics.map(([text, s]) => el("li", {}, el("a", { href: at(m, s) }, subject(text))))) : null);
}

const month = (when) => day(when, { month: "long", year: "numeric" });
/** The end of a list: more of it, where this site starts, and where to find anything before that */
const ending = (more, { since, council, main }) => el("div", { className: "ending" }, more, el("p", { className: "quiet" }, `Full Council since ${month(council)}, the six main committees since ${month(main)}, and other meetings since ${month(since)}. For the rest, see the `,
  el("a", { href: "https://edinburgh.public-i.tv/core/portal/webcasts", target: "_blank", rel: "noopener" }, "official webcasts"), "."));
/** A page with nothing to show: a search without results, a wrong address or one that didn't load. What happened, what to do, then a way on */
const nothing = (heading, advice, ...more) => el("div", { className: "nothing" }, el("h1", {}, heading), el("p", {}, advice), ...more);
const onward = () => el("p", {}, el("a", { href: root }, "See the latest meetings"));

function listing(index) {
  const { meetings } = index;
  const grid = el("ul", { className: "grid" }), more = el("button", { className: "more", onclick: () => draw(12) }, "Show more meetings");
  const names = [...new Set(meetings.map((m) => m.title))].sort((a, b) => a.localeCompare(b));
  let shown = 0, chosen = meetings;
  const draw = (n) => {
    grid.append(...chosen.slice(shown, shown + n).map((m) => card(m)));
    shown += n;
    more.hidden = shown >= chosen.length;
  };
  const pick = committees(names, () => {
    chosen = pick.value ? meetings.filter((m) => m.title === pick.value) : meetings;
    shown = 0; grid.replaceChildren(); draw(12);
  });
  draw(12);
  if (index.notice) main.before(el("aside", { className: "notice", ariaLabel: "Notice" }, rich(index.notice)));
  return [index.front ? chamber(index) : null, el("div", { className: "bar" }, el(index.front ? "h2" : "h1", {}, "Meetings"), pick), grid, ending(more, index)];
}

function results(index, q, areas) {
  const asked = words(q), begins = (w, name) => words(name).some((n) => n.startsWith(w));
  let people = asked.length ? index.people.filter((p) => asked.every((w) => begins(w, p.name))) : [];
  const hits = [];
  for (const m of asked.length ? index.meetings : []) {
    const where = `${m.title} ${m.title === "Full Council" ? "City of Edinburgh Council " : ""}${day(m.when)}`, there = asked.map((w) => fits(w, where));
    for (const [text, s, who] of m.items) {
      const said = who.filter(([p]) => asked.some((w) => begins(w, index.people[p].name)));
      const own = asked.map((w) => Math.max(fitsItem(w, text), ...said.map(([p]) => 2 * begins(w, index.people[p].name))));
      // something must match the item or a speaker, not only the committee's name
      if (own.some(Boolean) && own.every((n, i) => n || there[i])) hits.push({ m, text, s, who: said.length ? said : who, well: own.every((n, i) => Math.max(n, there[i]) === 2) });
    }
  }
  hits.sort((a, b) => b.well - a.well);             // "Bus" before "Business"; otherwise newest first
  const list = el("ol", { className: "hits" }), more = el("button", { className: "more", onclick: () => draw() }, "Show more results");
  let shown = 0;
  const draw = () => {
    list.append(...hits.slice(shown, shown + 40).map((h) => hit(index, h)));
    shown += 40;
    more.hidden = shown >= hits.length;
  };
  draw();
  const called = asked.length ? [...new Set(index.meetings.map((m) => m.title))].filter((t) => t !== "Full Council" && asked.every((w) => fits(w, t))).sort((a, b) => a.localeCompare(b)) : [];
  if (asked.length && !people.length && !hits.length && !called.length && !areas.length) people = index.people.filter((p) => asked.every((w) => begins(w, p.name) || words(p.name).slice(1).some((n) => w.length > 4 && w[0] === n[0] && slip(w, n))));   // a small slip in a surname
  if (!people.length && !hits.length && !called.length && !areas.length) return [nothing(`No results for “${q}”`, `Try another word for the same thing. Search covers the titles of agenda items and councillors’ names, not everything said in a meeting. It goes back to ${month(index.council)} for Full Council, ${month(index.main)} for the six main committees and ${month(index.since)} for other meetings.`, onward())];
  return [el("h1", {}, `Results for “${q}”`),
    ...areas,
    called.length ? el("ul", { className: "rows" }, called.map((t) => el("li", {}, el("a", { href: committeePage(t) }, el("strong", {}, t))))) : null,
    people.length ? el("ul", { className: "people" }, people.slice(0, 6).map(person)) : null,
    hits.length ? list : null, ending(more, index)];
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
const committeePage = (name) => `${root}committees/${wardSlug(name).replace(/^-|-$/g, "")}/`;

/** Finds wards by the name of a neighbourhood, or by their own: [{ ward, names, near }], best first. whole: only a name typed in full. Forgives a slip when nothing matches */
async function finder() {
  const [{ wards }, { places }] = await Promise.all([get("wards.json"), get("places.json")]);
  const bare = (t) => words(t).join(" ").replace(/^the /, "");
  const all = [...wards.map(([name], i) => ({ name, i, near: [], ward: true })), ...places.map(([name, i, ...near]) => ({ name, i, near }))].map((x) => ({ ...x, own: words(x.name) }));
  return (text, whole) => {
    const q = words(text), full = bare(text);
    if (full.length < 2) return [];
    const same = (x) => bare(x.name) === full || (x.ward && x.name.split(" / ").some((part) => bare(part) === full));
    const begins = (x) => q.every((w) => x.own.some((o) => o.startsWith(w)));
    let found = all.filter(same);
    if (!whole) {
      found.push(...all.filter((x) => !same(x) && begins(x)));
      if (!found.length) found = all.filter((x) => q.every((w) => x.own.some((o) => o.startsWith(w) || (w.length > 4 && w[0] === o[0] && slip(w, o)))));
    }
    const out = new Map();
    for (const x of found) {
      const at = out.get(x.i) || { ward: wards[x.i][0], names: [], near: [] };
      if (!x.ward) { if (x.name !== at.ward) at.names.push(x.name); at.near.push(...x.near.map((i) => wards[i][0]).filter((n) => !at.near.includes(n))); }
      out.set(x.i, at);
    }
    return [...out.values()];
  };
}
/** A ward someone found by place, with its councillors. A neighbourhood has no official edge, so one near a boundary names the ward next to it too */
const area = ({ ward, names, near }, people, card = person) => {
  const to = (w) => el("a", { href: `${root}councillors/?ward=${wardSlug(w)}` }, w), one = names.length === 1 && plain(names[0]) !== plain(ward);
  return el("section", { className: "area" }, el("h2", {}, one ? `${names[0]}: ` : "", to(ward), " ward"),
    one && near.length ? el("p", { className: "quiet" }, `${names[0]} is close to the edge of this ward, so part of it may be in `, near.flatMap((w, i) => [i ? " or " : "", to(w)]), ".") : !one && names.length ? el("p", { className: "quiet" }, `Includes ${names.slice(0, 6).join(", ")}`) : "",
    el("ul", { className: card === person ? "people" : "large" }, people.filter((p) => p.now && p.ward === ward).map((p) => card(p))));
};
/** For the main search: the councillors for a place typed in full. The search still works without it */
const around = async (q) => {
  try {
    const found = (await finder())(q, true);
    if (!found.length) return [];
    const people = (await get("councillors.json")).sort(bySurname);
    return found.slice(0, 2).map((x) => area(x, people));
  } catch { return []; }
};

const person = (p) => el("li", {}, el("a", { href: `${root}councillors/${p.slug}/` }, face(p),
  el("span", {}, el("strong", {}, p.name), el("span", { className: "quiet" }, [p.now ? p.ward : "Former councillor", p.party].filter(Boolean).join(", ")))));

/** Who holds which post. The pages still work without it. */
const posts = () => get("posts.json").catch(() => ({ groups: [], posts: {} }));
const PARTIES = [["Scottish National Party", "SNP", "#f5d90a"], ["Scottish Liberal Democrats", "Liberal Democrats", "#f79a1e"], ["Scottish Labour", "Labour", "#d3202f"], ["Scottish Green Party", "Greens", "#2f8f3e"], ["Scottish Conservatives", "Conservatives", "#1f6fc0"], ["Reform UK", "Reform UK", "#12b6cf"], ["Independent", "Independent", "#8a949b"]];
/** The group a councillor sits with: Labour and Co-operative members sit as Labour */
const group = (p) => /independent/i.test(p.party) ? "Independent" : /labour/i.test(p.party) ? "Scottish Labour" : p.party;
/** Only inside a sentence, as in "Leader of the SNP group". Everywhere else a party has its full name */
const short = (g) => PARTIES.find(([n]) => n === g)?.[1] || g;
const title = (g, n) => (g === "Scottish Green Party" ? "Co-convener" : "Leader") + (n > 1 ? "s" : "");
/** A ward's outline, cropped to fit */
const shape = (d) => {
  const n = d.match(/-?\d+(?:\.\d+)?/g).map(Number), x = n.filter((_, i) => i % 2 === 0), y = n.filter((_, i) => i % 2), left = Math.min(...x), top = Math.min(...y);
  return svg("svg", { class: "shape", viewBox: `${left - 20} ${top - 20} ${Math.max(...x) - left + 40} ${Math.max(...y) - top + 40}`, "aria-hidden": "true" }, svg("path", { d }));
};
const bySurname = (a, b) => a.name.split(" ").pop().localeCompare(b.name.split(" ").pop());
const link = (p) => el("a", { href: `${root}councillors/${p.slug}/` }, p.name);

/** A party's colour. Its name is always beside it, or read out */
const dot = (p) => { const d = el("span", { className: "dot", title: p.party }); d.style.background = PARTIES.find(([n]) => n === group(p))?.[2]; return d; };
/** Someone with a larger portrait: a few people at once, once a ward, an area or a name is chosen */
const about = (p, where, ...more) => [face(p), el("span", {}, el("strong", {}, p.name), where ? el("span", { className: "quiet" }, where) : "", el("span", { className: "quiet" }, dot(p), p.party), ...more)];
const large = (p, where = "") => el("li", {}, el("a", { href: `${root}councillors/${p.slug}/` }, about(p, where)));
const byName = (people, text) => { const q = words(text); return q.length && text.length > 1 ? people.filter((p) => q.every((w) => words(p.name).some((n) => n.startsWith(w)))) : []; };
const nowhere = (text) => /\d/.test(text) ? "Postcodes and street numbers aren’t covered. Try the name of your area." : `Nothing matches “${text}”. Try a bigger area nearby.`;
const everyone = (onclick) => el("button", { type: "button", className: "plain", onclick }, "Show everyone");

async function councillors() {
  const all = (await get("councillors.json")).sort(bySurname);
  const [{ wards }, lead, seekArea] = await Promise.all([get("wards.json"), posts(), finder().catch(() => () => [])]), current = all.filter((p) => p.now);
  const who = (slug) => current.find((p) => p.slug === slug);
  const seats = PARTIES.map(([name, brief, colour]) => ({ name, brief, colour, n: current.filter((p) => group(p) === name).length })).filter((g) => g.n).sort((a, b) => b.n - a.n);
  const list = el("div", { className: "found", ariaLive: "polite" });
  let ward = "", party = "";
  const only = (w, g) => { ward = w; party = g; seek.value = ""; show(); };
  const seek = el("input", { type: "search", ariaLabel: "Area or councillor’s name", placeholder: "Area or name", autocomplete: "off", spellcheck: false, oninput: () => { ward = party = ""; show(); if (matchMedia("(max-width: 40rem)").matches) picks.scrollIntoView({ block: "start" }); } });   // on a phone, clear of the keyboard
  const key = el("div", { className: "key", role: "group", ariaLabel: "Party" }, seats.map((g) => el("button", { type: "button", onclick: () => only("", party === g.name ? "" : g.name) }, dot({ party: g.name }), g.name, el("b", {}, String(g.n)))));
  const small = (p) => el("li", {}, el("a", { href: `${root}councillors/${p.slug}/` }, el("span", { className: "with" }, face(p), dot(p)), el("span", {}, p.name, el("span", { className: "unseen" }, `, ${p.party}`))));
  const onward = (place) => el("p", { className: "onward" }, el("a", { href: `${root}mps-and-msps/${place ? `?find=${encodeURIComponent(place)}` : ""}` }, place ? `See ${place}’s MP and MSPs` : "See Edinburgh’s MPs and MSPs"));
  const show = () => {
    const text = seek.value.trim(), q = text ? { find: text } : ward ? { ward: wardSlug(ward) } : party ? { party: wardSlug(party) } : null;
    history.replaceState(null, "", q ? `?${new URLSearchParams(q)}` : location.pathname);
    [...key.children].forEach((b, i) => b.setAttribute("aria-pressed", String(seats[i].name === party)));
    if (ward || text.length > 1) {                  // a neighbourhood, a ward or a name, as it's typed
      const people = text ? byName(current, text) : [], found = text ? seekArea(text).slice(0, 4) : [{ ward, names: [], near: [] }], one = found.length === 1 && found[0].names.length === 1 ? found[0].names[0] : "";
      return list.replaceChildren(el("p", {}, people.length || found.length ? "" : `${nowhere(text)} `, everyone(() => only("", ""))), people.length ? el("ul", { className: "large" }, people.map((p) => large(p, p.ward))) : "",
        ...found.map((x) => area(x, all, large)), found.length ? onward(one) : "");
    }
    list.replaceChildren(...(party ? [el("p", {}, everyone(() => only("", "")))] : []), el("div", { className: "byward" }, wards.map(([name, d]) => {
      const here = current.filter((p) => p.ward === name && (!party || group(p) === party));
      return here.length ? el("section", {}, el("h2", {}, el("button", { type: "button", onclick: () => { only(name, ""); picks.scrollIntoView({ block: "start" }); } }, shape(d), name)), el("ul", {}, here.map(small))) : "";
    })));
  };

  const most = seats[0].n > current.length / 2;
  const top = (p, role, what) => p ? el("li", {}, el("a", { href: `${root}councillors/${p.slug}/` }, face(p), el("span", {}, el("strong", {}, p.name), el("span", {}, role), el("span", { className: "quiet" }, `${p.party}. ${what}`)))) : null;
  const intro = el("details", { className: "runs extra" }, el("summary", {}, "Who runs the council?"), el("div", { className: "both" }, el("div", {},
    el("ul", { className: "people" }, top(who(lead.leader), "Leader of the Council", "Heads the party running the council"), top(who(lead.depute), "Depute Leader of the Council", "Stands in for the Council Leader"), top(who(lead.provost), "Lord Provost", "Chairs Full Council and represents the city")),
    el("p", {}, most ? `${seats[0].name} has a majority of the ${current.length} seats.` : `Edinburgh has ${current.length} councillors and no party has a majority, so decisions need support from more than one party.`)),
    el("div", {}, el("div", { className: "seats", ariaHidden: "true" }, seats.map((g) => { const s = el("span"); s.style.flexGrow = g.n; s.style.background = g.colour; return s; })),
    el("ul", { className: "groups" }, seats.map((g) => {
      const alone = g.name === "Independent";      // independents have no leader, so all are named
      const heads = alone ? current.filter((p) => group(p) === g.name) : lead.groups.map(who).filter((p) => p && group(p) === g.name);
      return el("li", {}, dot({ party: g.name }), el("button", { className: "plain", onclick: () => { only("", g.name); picks.scrollIntoView({ behavior: calm() ? "auto" : "smooth", block: "start" }); } }, g.name),
        el("b", {}, String(g.n)), el("span", { className: "quiet" }, heads.length ? named(heads, alone ? "" : `${title(g.name, heads.length)}: `, ...heads.flatMap((p, i) => [i ? (alone ? ", " : " and ") : "", link(p)])) : ""));
    })))));
  const picks = el("div", { className: "picks" }, seek);
  main.append(el("h1", {}, "Councillors"), el("p", { className: "does others-too" }, "Councillors decide how the Council runs schools, social care, roads, parking, bins and planning. You have three or four, for your ward. Health, benefits and most taxes are for ", el("a", { href: `${root}mps-and-msps/` }, "Edinburgh’s MPs and MSPs"), "."), lead.groups.length ? intro : "", picks, key, list);
  ward = wards.find(([n]) => wardSlug(n) === query.get("ward"))?.[0] || "";
  party = ward ? "" : seats.find((g) => wardSlug(g.name) === query.get("party"))?.name || "";
  if (!ward && !party) seek.value = (query.get("find") || "").slice(0, 60);
  show();
}

// the Council's executive committees. A councillor's page names their other posts at the top only if they have none here and lead nothing
const EXECUTIVE = ["Policy and Sustainability", "Culture and Communities", "Education, Children and Families", "Finance and Resources", "Housing, Homelessness and Fair Work", "Transport and Environment"].map((c) => `${c} Committee`);

const convenes = ([role, committee]) => `${role} of the ${committee}`;

async function councillor() {
  const [index, all, lead] = await Promise.all([get("index.json"), get("councillors.json"), posts()]);
  const p = all.find((x) => x.slug === id), n = index.people.findIndex((x) => x.slug === id), post = p.now ? lead.posts[id] : null;
  const heads = lead.groups.filter((s) => { const x = all.find((y) => y.slug === s); return x && group(x) === group(p); });
  const chairs = post?.chairs || [], first = [id === lead.leader && "Leader of the Council", id === lead.depute && "Depute Leader of the Council", id === lead.provost && "Lord Provost",
    lead.groups.includes(id) && `${title(group(p), 1)} of the ${short(group(p)).replace(/s$/, "")} group`,
    ...chairs.filter(([, c]) => EXECUTIVE.includes(c)).map(convenes)].filter(Boolean);
  const roles = !p.now ? [] : first.length ? first : chairs.map(convenes);
  const near = all.filter((x) => x.now && x.ward === p.ward && x.slug !== id).sort(bySurname), ward = p.ward ? el("a", { href: `${root}councillors/?ward=${wardSlug(p.ward)}` }, p.ward) : "";
  const until = p.left ? new Date(`${p.left}T12:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" }) : "";
  main.append(el("div", { className: p.now ? "who" : "who past" }, p.ward ? el("img", { className: "streets", src: `${root}streets/${wardSlug(p.ward)}.svg`, alt: "", width: 608, height: 190 }) : "", p.now || p.photo ? face(p, "face big") : "", el("div", {}, el("h1", {}, p.name),
    p.now ? el("p", { className: "quiet" }, ward, p.ward && p.party ? ", " : "", p.party) : [el("p", {}, "Former councillor", p.ward ? " for " : "", ward, until ? `, until ${until}` : ""), p.party ? el("p", { className: "quiet" }, p.party) : ""],
    roles.length ? el("ul", { className: "roles" }, roles.map((r) => el("li", {}, r))) : null,
    p.now && near.length ? el("p", { className: "quiet" }, "Also representing this ward: ", near.flatMap((x, i) => [i ? ", " : "", link(x)])) : null,
    post ? el("p", {}, el("a", { className: "quiet", href: `https://democracy.edinburgh.gov.uk/mgUserInfo.aspx?UID=${post.id}`, target: "_blank", rel: "noopener" }, "Contact details on the Council’s site")) : null)));
  if (p.also) main.append(el("p", { className: "also" }, `${p.name} is ${p.now ? "also" : "now"} `, el("a", { href: p.also[2], target: "_blank", rel: "noopener" }, `${p.also[0]} for ${p.also[1]}`), "."));
  const seats = post ? post.chairs.length + post.sits.length : 0;
  const places = post ? [...post.chairs, ...post.sits.map((c) => ["", c])].map(([role, c]) => ({ role, c, m: latest(index, c) })).sort((a, b) => !a.m - !b.m) : [];   // those with a meeting to watch come first
  const seat = ({ role, c, m }) => el("li", {}, el("a", { href: committeePage(c) },
    el("span", {}, el("strong", {}, c), role || !m ? el("span", { className: "quiet" }, role ? el("b", {}, role) : "", role && !m ? ". " : "", m ? "" : "No meetings on this site") : "")));
  if (seats) main.append(el("details", { className: "sits fold" }, el("summary", {}, `${p.name} is a member of ${seats === 1 ? "1 committee" : `${seats} committees`}`),
    el("ul", { className: "rows" }, places.map(seat))));

  const spoke = index.meetings.map((m) => ({ m, rows: m.items.flatMap(([text, , who]) => who.filter(([x]) => x === n).map(([, t, d]) => [text, t, d])) })).filter((x) => x.rows.length);
  let more = "";
  if (!spoke.length) main.append(el("p", {}, "No speeches in the meetings on this site yet."));
  else {
    const names = [...new Set(spoke.map((x) => x.m.title))].sort((a, b) => a.localeCompare(b)), box = el("div"); more = el("button", { className: "more", onclick: () => draw() }, "Show more meetings");
    let shown = 0, chosen = spoke, asked = [];
    const row = (m, [text, t, d]) => el("li", {}, el("a", { href: at(m, t) }, el("span", {}, subject(text)), el("span", { className: "quiet" }, lasts(d))));
    const whole = (m) => el("p", {}, el("a", { href: `${root}meetings/${m.path}/` }, "Watch the whole meeting"));
    const section = ({ m, rows }, i) => {             // the latest is open, with their five longest speeches. In a search, every meeting is, with all that matches
      if (asked.length) return el("details", { className: "spoke fold", open: true }, el("summary", {}, el("h3", {}, m.title, el("span", { className: "quiet" }, day(m.when)))), el("ul", {}, rows.map((r) => row(m, r))), whole(m));
      const usual = ([t]) => routine.test(numbered(t)[1]) || /^including any notices/i.test(numbered(t)[1]);
      const top = [...rows].sort((a, b) => usual(a) - usual(b) || b[2] - a[2]).slice(0, 5), rest = rows.filter((r) => !top.includes(r));
      return el("details", { className: "spoke fold", open: !shown && !i }, el("summary", {}, el("h3", {}, m.title, el("span", { className: "quiet" }, day(m.when)))),
        el("ul", {}, rows.filter((r) => top.includes(r)).map((r) => row(m, r))),
        rest.length ? el("details", { className: "extra" }, el("summary", {}, "Shorter speeches and routine business"), el("ul", {}, rest.map((r) => row(m, r)))) : null,
        whole(m));
    };
    const draw = () => { box.append(...chosen.slice(shown, shown + 5).map(section)); shown += 5; more.hidden = shown >= chosen.length; };
    const filter = () => {
      asked = words(seek.value);
      chosen = spoke.filter((x) => !pick.value || x.m.title === pick.value);
      if (asked.length) chosen = chosen.map(({ m, rows }) => ({ m, rows: rows.filter(([text]) => asked.every((w) => fitsItem(w, text))) })).filter((x) => x.rows.length);
      shown = 0; box.replaceChildren(chosen.length ? "" : el("p", {}, `Nothing matches “${seek.value.trim()}”.`)); draw();
    };
    const seek = el("input", { type: "search", ariaLabel: "Search what they spoke on", placeholder: "Search topics", autocomplete: "off", oninput: filter });
    const pick = committees(names, filter, (c) => post?.chairs.find(([, x]) => x === c)?.[0]);
    main.append(el("div", { className: "bar speeches" }, el("h2", {}, `What ${p.name} said in council`), el("div", { className: "picks" }, seek, names.length > 1 ? pick : null)), el("div", { className: "found", ariaLive: "polite" }, box));
    draw();
  }
  main.append(ending(more, index));
}

// ---- MPs and MSPs ----

/** Finds an area among [name, …] rows, best first. Forgives a slip when nothing matches, as finder() does */
const place = (rows, text) => {
  const q = words(text), full = q.join(" "), all = rows.map((x) => [x, words(x[0])]);
  for (const test of [(own) => own.join(" ") === full, (own) => q.every((w) => own.some((o) => o.startsWith(w))), (own) => q.every((w) => own.some((o) => w.length > 4 && w[0] === o[0] && slip(w, o)))]) {
    const hit = q.length && all.find(([, own]) => test(own));
    if (hit) return hit[0];
  }
  return null;
};
const PARLIAMENTS = {
  msp: ["Scottish Parliament", "Members of the Scottish Parliament (MSPs)", " decide on health, schools, transport, housing, policing and some taxes. You have eight: one for your constituency and seven for your region.", "You have one of these seven"],
  mp: ["UK Parliament", "Members of Parliament (MPs)", " decide on immigration, defence, foreign affairs, most benefits and most taxes. You have one, for your constituency.", "You have one of these five"],
};

/** One tab for each parliament: its map beside everyone in it. Choosing an area leaves only your own */
async function members() {
  const { people, maps, places } = await get("parliament.json");
  people.forEach((p) => Object.assign(p, { slug: p.photo, folder: "members" }));
  let now = query.get("parliament") === "uk" ? "mp" : "msp", on = "", areas = [];
  const seek = el("input", { type: "search", ariaLabel: "Area or name", placeholder: "Area or name", autocomplete: "off", spellcheck: false, value: (query.get("find") || "").slice(0, 60), oninput: () => typed() });
  const note = el("p", { className: "quiet", ariaLive: "polite" }), both = el("div", { className: "sides" }), left = el("div"), clear = () => { seek.value = ""; typed(); };
  // someone with a page here opens it, and the line there leads to Parliament. Anyone else has only their Parliament profile
  const card = (p) => { const li = el("li", {}, p.page ? el("a", { className: "ours", href: `${root}councillors/${p.page}/` }, about(p, p.area))
      : el("div", {}, about(p, p.area, el("a", { href: p.link, target: "_blank", rel: "noopener", ariaLabel: `Parliament profile: ${p.name}` }, "Parliament profile"))));
    if (p.post !== "region") for (const [when, lit] of [["mouseenter", true], ["mouseleave", false]]) li.addEventListener(when, () => areas.forEach((x) => x.classList.toggle("over", lit && x.dataset.area === p.area)));
    return li; };
  const draw = ({ size, areas: these, beyond }) => {
    const label = ([n, , [x, y], t]) => svg("text", { x, y, "data-area": n }, t.map((part, i) => svg("tspan", { x, dy: i ? 52 : t.length > 1 ? -10 : 14 }, part)));
    areas = [...these.map(([n, d]) => svg("path", { d, "data-area": n }, svg("title", {}, n))), ...these.map(label)];
    // the search does the same job for keyboards and screen readers, so the map is hidden from them. What lies beyond Edinburgh fades out: no name, and nothing to press
    const map = svg("svg", { viewBox: `0 0 ${size.join(" ")}`, class: "map", "aria-hidden": "true" }, beyond ? [svg("defs", {}, svg("radialGradient", { id: "fade", gradientUnits: "userSpaceOnUse", cx: 1250, cy: 700, r: 1120 }, svg("stop", { offset: ".55", "stop-color": "#e9edef" }), svg("stop", { offset: "1", "stop-color": "#fff" }))), svg("path", { d: beyond, class: "beyond" })] : [], areas);
    map.addEventListener("click", (e) => { const a = e.target.closest("[data-area]")?.dataset.area; if (a) { seek.value = ""; a === on ? typed() : show(a, `${a}. `); } });
    return map;
  };
  /** area: only its people and the region's. only: just these people. Neither: everyone */
  const show = (area, said, only) => {
    on = area;
    const q = new URLSearchParams({ ...(now === "mp" ? { parliament: "uk" } : {}), ...(seek.value.trim() ? { find: seek.value.trim() } : {}) });
    history.replaceState(null, "", String(q) ? `?${q}` : location.pathname);
    areas.forEach((x) => x.classList.toggle("on", x.dataset.area === area));
    note.replaceChildren(...[said, area || only ? everyone(clear) : ""].filter(Boolean));
    const some = area || only, side = (post, name, line) => {
      const here = people.filter((p) => p.post === post && (only ? only.includes(p) : !area || post === "region" || p.area === area));
      return here.length ? el("section", {}, el("h2", {}, name), only ? "" : el("p", { className: "quiet" }, line), el("ul", { className: some ? "large" : "lines" }, here.map(card))) : "";
    };
    both.className = `sides${some ? " few" : now === "mp" ? " one" : ""}`;
    both.replaceChildren(...(now === "mp" ? [side("mp", area ? "Constituency" : "Constituencies", area ? "Yours" : PARLIAMENTS.mp[3])]
      : [side("seat", area ? "Constituency" : "Constituencies", area ? "Yours" : PARLIAMENTS.msp[3]), side("region", "Region", "You have all seven")]).filter(Boolean));
  };
  const typed = () => {
    const text = seek.value.trim(), these = maps[now].areas.map(([n]) => n), hit = text.length > 1 ? place([...these.map((n, i) => [n, [i], [i]]), ...places], text) : null;
    const named = byName(people, text), here = named.filter((p) => (p.post === "mp") === (now === "mp"));
    const sure = named.some((p) => words(text).every((w) => words(p.name).includes(w))) && words(hit?.[0] || "").join() !== words(text).join();      // "Murray" is a person before it is Murrayfield
    if (hit && !sure) {
      const [first, ...near] = hit[now === "mp" ? 2 : 1].map((i) => these[i]);
      return show(first, `${hit[0] === first ? first : `${hit[0]} is in ${first}`}. ${near.length ? `It’s close to a boundary, so part of it may be in ${near.join(" or ")}. ` : ""}`);
    }
    if (named.length && !here.length) return swap(now === "mp" ? "msp" : "mp");      // their name is on the other tab
    show("", here.length ? "" : text.length > 1 ? nowhere(text) : el("span", { className: "tip" }, "Or press the map."), here.length ? here : null);
  };
  const tabs = Object.entries(PARLIAMENTS).map(([k, [name]]) => el("button", { type: "button", onclick: () => swap(k) }, name));
  const swap = (k) => {
    if (k !== now && !byName(people, seek.value.trim()).every((p) => (p.post === "mp") === (k === "mp"))) seek.value = "";      // a name belongs to one tab, an area to both
    now = k;
    tabs.forEach((b, i) => b.setAttribute("aria-pressed", String(Object.keys(PARLIAMENTS)[i] === k)));
    left.replaceChildren(el("p", { className: "does" }, el("strong", {}, PARLIAMENTS[k][1]), PARLIAMENTS[k][2]), draw(maps[k]), ...(k === "msp" ? [el("div", { className: "region" }, svg("svg", { viewBox: `0 0 ${maps.region.size.join(" ")}`, "aria-hidden": "true" }, maps.region.areas.map(([n, d]) => svg("path", { d, class: n.startsWith("Edinburgh ") ? "city" : "" }))),
      el("p", { className: "quiet" }, "The seven regional MSPs represent all of Edinburgh and beyond, across Edinburgh and Lothians East."))] : []));
    typed();
  };
  main.append(el("p", { className: "upto" }, el("a", { href: `${root}councillors/` }, "‹ Councillors")), el("h1", {}, "MPs and MSPs"), el("div", { className: "tabs", role: "group", ariaLabel: "Parliament" }, tabs),
    el("div", { className: "beside" }, left, el("div", {}, el("div", { className: "picks" }, seek), note, both)));
  swap(now);
}

// ---- one committee ----

async function committee() {
  const [index, all, { posts: held }, { name, leads, convener }] = await Promise.all([get("index.json"), get("councillors.json"), posts(), get("./committee.json")]);
  const rank = ({ role }) => /^vice/i.test(role) ? 1 : role ? 0 : 2;
  const seats = all.filter((p) => p.now && held[p.slug]).map((p) => ({ p, role: held[p.slug].chairs.find(([, c]) => c === name)?.[0] || "" }))
    .filter(({ p, role }) => role || held[p.slug].sits.includes(name)).sort((a, b) => rank(a) - rank(b) || bySurname(a.p, b.p));
  const led = seats.some((x) => x.role), [last, ...before] = index.meetings.filter((m) => m.title === name).sort((a, b) => b.when.localeCompare(a.when));
  const every = "Show all councillors", whole = el("button", { className: "more", ariaExpanded: "false", onclick: () => {   // only on narrow screens, where everyone would push the meeting out of view
    const open = panel.classList.toggle("open");
    whole.ariaExpanded = String(open);
    whole.textContent = open ? "Show fewer" : every;
  } }, every);
  const panel = el("div", { className: "who panel-of" }, el("h1", {}, name), last ? null : el("p", { className: "quiet" }, "No meetings on this site"),
    convener ? el("p", {}, el("strong", {}, convener), " ", el("b", {}, "Convener")) : null,   // from outside the Council, so without a page here
    seats.length ? el("h2", { className: "of" }, "Edinburgh councillors") : null,
    el("ul", { className: "people" }, seats.map(({ p, role }) => el("li", { className: role || !led ? "" : "member" }, el("a", { href: `${root}councillors/${p.slug}/` }, face(p),
      el("span", {}, el("strong", {}, p.name), role ? el("b", {}, role) : null, el("span", { className: "quiet" }, p.party)))))),
    led && seats.some((x) => !x.role) ? whole : null);
  main.append(panel);
  if (!last) return;
  main.append(el("section", { className: "chamber" }, el("div", { className: "top" }, el("h2", {}, "Latest meeting"), watch(last)),
    leads.length ? debates(index, last, leads) : el("a", { className: "lead alone", href: `${root}meetings/${last.path}/`, ariaLabel: "Watch the latest meeting" }, still(last, el("span", { className: "length" }, lasts(last.secs))))));
  const grid = el("ul", { className: "grid past" }), more = el("button", { className: "more", onclick: () => draw() }, "Show more meetings");
  let shown = 0;
  const draw = () => {
    grid.append(...before.slice(shown, shown + 8).map((m) => card(m, day(m.when), lasts(m.secs))));
    shown += 8;
    more.hidden = shown >= before.length;
  };
  draw();
  if (before.length) main.append(el("h2", {}, "Earlier meetings"), grid);
  main.append(ending(more, index));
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
const OPTION = /Mac/.test(navigator.platform) ? "Option" : "Alt";
const ICONS = { search: "M8.500 2a6.500 6.500 0 1 0 3.900 11.700l4.200 4.200 1.400-1.400-4.200-4.200A6.500 6.500 0 0 0 8.500 2zm0 2a4.500 4.500 0 1 1 0 9 4.500 4.500 0 0 1 0-9z", back: "M4 3h3v14H4zM17 3v14L7.500 10z", next: "M13 3h3v14h-3zM3 3v14l9.500-7z", play: "M5 3v14l12-7z", pause: "M5 3h4v14H5zM11 3h4v14h-4z", sound: "M3 7v6h3l5 4V3L6 7zM13 6.500v1.700a2 2 0 0 1 0 3.600v1.700a3.700 3.700 0 0 0 0-7z",
  muted: "M3 7v6h3l5 4V3L6 7zM13 8l1-1 1.500 1.500L17 7l1 1-1.500 1.500L18 11l-1 1-1.500-1.500L14 12l-1-1 1.500-1.500z", full: "M3 3h5v2H5v3H3zM12 3h5v5h-2V5h-3zM3 12h2v3h3v2H3zM15 12h2v5h-5v-2h3z" };

/** The video with its own bar: play, a scrubber, the time, speed, sound and full screen. where() is the place in the
    meeting, which runs ahead of the video while a jump is on its way; move() goes to a place without playing. */
function player(video, secs, where, move, only, step) {  // only: the first and last second of one debate; step(-1 or 1): to the speech before or after, while Option is held
  const button = (name, label, act) => el("button", { type: "button", ariaLabel: label, title: label, onclick: act }, icon(ICONS[name]));
  const become = (b, name, label) => { b.replaceChildren(icon(ICONS[name])); b.ariaLabel = b.title = label; };
  const toggle = () => { if (video.paused) video.play().catch(() => {}); else video.pause(); };
  const play = button("play", "Play", toggle), skip = (way, label, arrow) => el("button", { type: "button", className: "step", ariaLabel: label, title: step ? `${label} (${OPTION}: ${way < 0 ? "previous" : "next"} speech)` : label, onclick: (e) => { if (step && e.altKey) step(way); else move(begin + Math.min(length() - 1, Math.max(0, where() - begin + way * 30))); } },
    svg("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, svg("path", { d: arrow }), svg("text", { x: 12, y: 16, "font-size": 8.5, "font-weight": 700, "text-anchor": "middle" }, "30")), step ? icon(ICONS[way < 0 ? "back" : "next"]) : "");
  const sound = button("sound", "Mute", () => { video.muted = !video.muted; });
  sound.classList.add("sound");
  const full = button("full", "Full screen", () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (box.requestFullscreen) box.requestFullscreen().catch(() => {});
    else video.webkitEnterFullscreen?.();           // iPhones only offer their own
  });
  const speed = el("select", { ariaLabel: "Playback speed", title: "Playback speed", onchange: () => { video.defaultPlaybackRate = video.playbackRate = +speed.value; speed.blur(); } },
    [0.75, 1, 1.25, 1.5, 1.75, 2].map((n) => el("option", { value: n, selected: n === 1 }, `${n}×`)));
  const fill = el("span"), time = el("span", { className: "clock" });
  const scrub = el("div", { className: "scrub", role: "slider", tabIndex: 0, ariaLabel: only ? "Place in the debate" : "Place in the meeting" }, el("span", {}, fill)), spot = el("div", { className: "spot", hidden: true, ariaHidden: "true" });
  scrub.append(spot);
  const bar = el("div", { className: "controls" }, skip(-1, "Back 30 seconds", "M12 4V1L7.500 5l4.500 4V5.600a7.400 7.400 0 1 1-7.400 7.400H3a9 9 0 1 0 9-9z"), play, skip(1, "Forward 30 seconds", "M12 4V1l4.500 4L12 9V5.600a7.400 7.400 0 1 0 7.400 7.400H21a9 9 0 1 1-9-9z"), scrub, time, speed, sound, full), box = el("div", { className: "player awake" }, video, bar);
  let held = null, timer, parts = [];               // held: where the scrubber is being dragged to; parts: when each item or speech starts, and its name
  const begin = only ? only[0] : 0, length = () => only ? only[1] - begin : Number.isFinite(video.duration) && video.duration ? video.duration : secs;
  const draw = () => {
    const t = Math.min(length(), held ?? where() - begin);
    fill.style.width = `${(t / length()) * 100}%`;
    time.textContent = `${clock(t)} / ${clock(length())}`;
    Object.assign(scrub, { ariaValueMin: "0", ariaValueMax: String(Math.round(length())), ariaValueNow: String(Math.round(t)), ariaValueText: [time.textContent, during(t)].filter(Boolean).join(", ") });
  };
  const during = (t) => parts.findLast(([s]) => s <= t + begin)?.[1] || "";
  /** The bar is divided where each part starts. Parts too close together to tell apart share a division, but each is still named */
  const divide = () => {
    scrub.querySelectorAll("i").forEach((i) => i.remove());
    const wide = scrub.clientWidth;
    let last = 0;
    for (const [s] of parts) {
      const x = ((s - begin) / length()) * wide;
      if (x - last < 9 || wide - x < 9) continue;
      const i = el("i");
      i.style.left = `${last = x}px`;
      spot.before(i);
    }
  };
  const name = (x) => {                             // the time and what's on there, above the pointer
    const r = scrub.getBoundingClientRect(), at = Math.min(r.width, Math.max(0, x - r.left)), t = (at / r.width) * length();
    spot.hidden = false;
    spot.replaceChildren(el("b", {}, clock(t)), during(t));
    spot.style.left = `${Math.min(r.width - spot.offsetWidth, Math.max(0, at - spot.offsetWidth / 2))}px`;
  };
  const wake = () => { box.classList.add("awake"); clearTimeout(timer); timer = setTimeout(() => { if (held === null) box.classList.remove("awake"); }, 3000); };
  const place = (x) => { const r = scrub.firstChild.getBoundingClientRect(); held = Math.min(1, Math.max(0, (x - r.left) / r.width)) * length(); draw(); };
  scrub.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    try { scrub.setPointerCapture(e.pointerId); } catch { /* not a real pointer */ }
    place(e.clientX);
    name(e.clientX);
  });
  scrub.addEventListener("pointermove", (e) => { if (held !== null) place(e.clientX); if (held !== null || e.pointerType === "mouse") name(e.clientX); });
  scrub.addEventListener("pointerleave", () => { if (held === null) spot.hidden = true; });
  scrub.addEventListener("pointerup", () => { if (held !== null) { const t = held; held = null; move(t + begin); } spot.hidden = true; });   // the video moves once, on letting go
  scrub.addEventListener("pointercancel", () => { held = null; spot.hidden = true; draw(); });
  scrub.addEventListener("keydown", (e) => {
    const t = { ArrowRight: where() - begin + 5, ArrowLeft: where() - begin - 5, PageUp: where() - begin + 60, PageDown: where() - begin - 60, Home: 0, End: length() - 1 }[e.key];
    if (t !== undefined) { e.preventDefault(); move(begin + Math.min(length() - 1, Math.max(0, t))); }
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
  if (step) {                                       // holding Option turns the two skip buttons into previous and next speech
    const option = (e) => box.classList.toggle("by-speech", Boolean(e.altKey));
    for (const kind of ["keydown", "keyup", "pointermove"]) document.addEventListener(kind, option);
    addEventListener("blur", option);
  }
  new ResizeObserver(divide).observe(scrub);
  video.addEventListener("durationchange", divide);
  draw();
  return { box, draw, name: (all) => { parts = all; divide(); draw(); } };
}

/** The time in the address, as in #t=7995 */
const placed = () => +(location.hash.match(/^#t=(\d+)/)?.[1] || 0);

const portrait = (m, name, slug) => face({ name: name.replace(/^(?:Cllr|Councillor)\.? /, ""), slug, photo: m.faces.includes(slug) });

/** A debate the meeting left and came back to plays as one: a time with the other business taken out, and back again */
const shorter = (it, t) => (it.skips || []).reduce((n, [a, b]) => n - Math.max(0, Math.min(t, b) - a), t);
const longer = (it, t) => (it.skips || []).reduce((n, [a, b]) => n >= a ? n + b - a : n, t);
/** The roll call a speech is part of, as [from, to) */
/** The items taken before their turn, as when a debate follows the groups who came to speak on it: those outside the longest run in number order, with a lower number still to come */
const early = (items) => {
  const no = items.map((it) => parseInt(numbered(it.text)[0], 10) || 0), runs = [];
  no.forEach((n, i) => {
    if (n) runs[i] = runs.reduce((best, run) => no[run.at(-1)] <= n && run.length >= best.length ? [...run, i] : best, [i]);
  });
  const usual = new Set(runs.reduce((best, run) => run.length > best.length ? run : best, []));
  return new Set(items.filter((it, i) => no[i] && !usual.has(i) && no.some((n, j) => j > i && usual.has(j) && n < no[i])));
};

const rollOf = (it, i) => it.roll?.find(([a, b]) => i >= a && i < b);
/** One item of the running order, with who spoke on it: the same on a meeting's page and a debate's own. alone: a debate's own page, which names it already, so only the speeches, timed from the first */
function orderItem(m, it, end, go, alone, soon) {
  const rows = [];
  const [no] = numbered(it.text), { title, by } = parts(it.text), apart = !it.sp.length && motionOf(it);
  const head = [el("span", { className: "no" }, no), el("span", { className: "title" }, marked(title, STANDING), by && !apart ? el("span", { className: "by" }, byline(it)) : "", soon ? el("span", { className: "by" }, "Taken early") : "", it.decided && it.sp.length && (became(it.decided) || it.decided.votes.length || simply(it.decided) || withdrawn(it.decided)) ? el("span", { className: "tag" }, ({ amended: "Amended, then approved", changed: `Amended as ${it.decided.won?.by} proposed`, replaced: `Replaced by ${it.decided.won?.by}’s proposal`, instead: `${it.decided.won?.by}’s proposal approved instead`, kept: "Proposal to suspend a council rule rejected", same: "Approved" }[became(it.decided)] || (it.decided.votes.length ? "Decided by a vote" : simply(it.decided) || "Withdrawn"))) : ""), el("span", { className: "quiet" }, lasts(Math.max(1, end - it.s)))];
  const papers = alone ? null : papersFor(it);
  const li = el("li");
  if (!it.sp.length) {
    const plain = !STANDING.test(title), b = plain ? el("button", { className: "item" }, head) : el("div", { className: "item", tabIndex: -1 }, el("button", { className: "cover", ariaLabel: title }), head);   // a term is a button, and can't sit inside one
    li.onclick = (e) => { if (!e.target.closest("a, .verdict, summary, .papers button")) go(it.s, true); };   // anywhere on the row
    rows.push({ s: it.s, e: end, node: b, li, it });
    li.append(b, apart ? el("p", { className: "by apart" }, byline(it)) : "", papers || "");   // a link can't sit inside a button
    return { li, rows };
  }
  const box = alone ? null : el("details", {}, el("summary", { className: "item" }, head));
  const short = [];
  const list = el("ul", {}, it.sp.map(([p, s, d], i) => {
    const roll = alone && rollOf(it, i);
    if (roll) {                                     // a roll call is one row, not a row for each name
      if (i !== roll[0]) return "";
      const [, t, more] = it.sp[roll[1] - 1], b = el("button", { onclick: () => go(s, true) }, el("span", { className: "time" }, clock(shorter(it, s) - it.sp[0][1])), " ",
        el("strong", {}, "Vote"), " ", it.sp.slice(...roll).some(([p]) => m.who[p]) ? el("span", { className: "quiet" }, "Roll call") : "", " ", el("span", { className: "quiet long" }, lasts(t + more - s)));
      const row = el("li", {}, b);
      rows.push({ s, e: t + more, node: b, li, box, row, it });
      return row;
    }
    const [name, role] = m.people[p], slug = m.who[p];
    const b = el("button", { onclick: () => go(s, true) }, el("span", { className: "time" }, clock(alone ? shorter(it, s) - it.sp[0][1] : s)),
      " ", el("strong", {}, name), " ", role ? el("span", { className: "quiet" }, role) : "", " ", el("span", { className: "quiet long" }, lasts(d)));   // the length sits by the party, so names get the full width
    const row = el("li", {}, b, slug ? el("a", { className: "whose", href: `${root}councillors/${slug}/`, ariaLabel: `${name}’s page`, title: `${name}’s page` }, portrait(m, name, slug)) : "");   // the picture opens their page; the rest of the row plays
    // he chairs Full Council, so his are mostly "thank you"; anyone else's may matter
    if (d < 10 && name === "Councillor Robert Aldridge") { row.hidden = true; short.push(row); }
    rows.push({ s, e: s + d, node: b, li, box, row, it, p });
    return row;
  }));
  if (short.length === it.sp.length) short.splice(0).forEach((r) => { r.hidden = false; });
  if (short.length) list.append(el("li", {}, el("button", { className: "all", onclick: (e) => { short.forEach((r) => { r.hidden = false; }); e.currentTarget.parentElement.remove(); } }, "Show short remarks")));
  box?.append(papers || "", list);
  li.append(box || list);
  return { li, rows, box };
}

/** Under a debate's name: the meeting it was in, whose motion it is and its papers */
function origins(m, it, date) {
  const { by, from } = parts(it.text), motion = motionOf(it), name = by?.match(/^Proposed by Councillor (.+)$/)?.[1];
  const bare = (s) => plain(s).replace(/[^a-z0-9]/g, ""), slug = name && m.faces.find((s) => bare(s) === bare(name));
  return el("div", { className: "origins" },
    el("p", { className: "quiet" }, el("a", { href: `../#t=${it.sp[0][1]}` }, `${m.title}, ${date}`), from ? ` · ${from}` : ""),
    by ? el("div", { className: "mover" }, name ? named([{ name, slug, photo: slug }], el("strong", {}, `Councillor ${name}`), el("span", { className: "quiet" }, "Proposed this motion")) : el("span", {}, by),
      motion ? paperLink(["Read the motion", ...motion.slice(1)]) : null) : null, papersFor(it));
}

/** The amendment the minute says was approved, when it sets out who moved what */
const winner = ({ won, moved = [] }) => /^am/.test(won?.what || "") ? moved.find((p) => p.name === won.what) || (won.what === "amendment" && moved.filter((p) => /^am/.test(p.name)).length === 1 && moved.find((p) => /^am/.test(p.name))) || null : null;
/** A vote not to suspend a Standing Order for one item: "to allow discussion of Programme for Government", or "" unless the two proposals are "To suspend …" and exactly that with "not" */
const kept = ({ won, moved }) => {
  const [asked, against] = (moved || []).map((p) => p.text.join(" ").trim());
  if (moved?.length !== 2 || won?.by !== moved[1].by || won.changed || !/^am/.test(won.what) || against !== asked.replace(/^To suspend /, "To not suspend ") || against === asked) return "";
  const topic = asked.match(/^To suspend Standing Order [\d.]+ \(to allow discussion to take place\) during consideration of Item [\d.]+ on the agenda \((.+?)(?: [–-] referral from .+)?\)\.?$/)?.[1];
  return topic ? `to allow discussion of ${topic}` : "";
};
/** What became of the original, only as far as the minute says: "amended", "replaced", "instead" (another was approved), "kept" (a rule was not suspended), "same", or "" */
const became = (d) => {
  if (!d.won) return "";
  if (kept(d)) return "kept";
  if (!/^am/.test(d.won.what)) return d.moved && d.moved[0].by !== d.won.by ? "" : d.won.changed ? "amended" : "same";
  const text = winner(d)?.text.slice(0, 2).join(" ") || "";
  if (winner(d)?.became?.includes("instead") || /^(?:council )?(?:to )?deletes? (?:all of )?the motion\b.*(?:replace|insert)/i.test(text)) return "replaced";
  return /^(?:\d+\) )?(?:to )?(?:adds?|amends?)\b.*\b(?:motion|paragraph)/i.test(text) ? "changed" : "instead";
};
/** A decision on nobody's proposal, in a word: "Approved" if anything was approved or agreed, "Noted" if it was noted, perhaps with more asked for or passed on, or "" where either would mislead (put off, withdrawn, turned down) */
const simply = (d) => {
  const all = d.text.join(" "), points = d.text.map((p) => p.replace(/^\W*(?:\d+|[a-z])\s*\)\.?\s*/i, ""));
  if (d.won || d.votes.length || /\bwithdrawn\b|\bnot (?:be )?(?:progress|proceed|approv|agree)/i.test(all) || points.some((p) => /^To (?:defer|continue|refuse|reject|object|set aside)\b/i.test(p))) return "";
  if (points.some((p) => /^(?:To |The )?(?:also |further |formally )?(?:approves?|agrees?)\b(?! to (?:receive|note))|\band to (?:approve|agree)\b/i.test(p))) return "Approved";
  return points.some((p) => /^(?:To )?(?:also |further |otherwise |therefore )*notes?\b/i.test(p)) ? "Noted" : "";
};
const withdrawn = (d) => d.text.length === 1 && /^To note that the motion\b.*\bwithdrawn\.?$/i.test(d.text[0]);
const both = (names) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
/** What happened to the original proposal, in a sentence */
const result = (d) => {
  const { won, moved } = d, how = became(d);
  if (!won) return moved && d.votes.length ? "Decided by a vote. The minutes don’t say whose proposal was approved." : "";
  if (!moved) return `${/^am/.test(won.what) ? `Another proposal, by ${won.by},` : `${won.by}’s proposal`} was approved${won.changed ? ", after being amended" : ""}.`;
  const first = `${moved[0].by}’s proposal`, joined = [...new Set(moved.slice(1).filter((p) => p.became?.includes("joined")).map((p) => p.by))];
  return { amended: `${first} was amended${joined.length ? ` to take in changes from ${both(joined)}` : ""}, then approved.`, same: `${first} was approved as first proposed.`,
    replaced: `${first} was replaced by one from ${won.by}, which was approved.`, changed: `${first} was amended as ${won.by} proposed, then approved.`,
    kept: `A proposal to suspend a council rule, ${kept(d)}, was rejected.`,
    instead: `${won.by}’s proposal was approved instead of ${first}.` }[how] || `${won.by}’s proposal was approved.`;
};
/** One side of a vote: "For Amendment 1 (as adjusted)" → "Councillor Stephen Jenkinson’s proposal, as amended". Anything unexpected stays as the minute has it */
const sideName = (d, side) => {
  if (/^abstentions?$/i.test(side)) return "Abstained";
  const [, way, what, no = "", rest] = side.match(/^(for|against) (?:the )?(motion|amendment)( \d+)?\b(.*)$/i) || [];
  if (!what) return side;
  const amend = /^am/i.test(what), moved = d.moved || [], amendments = moved.filter((p) => /^am/.test(p.name));
  const mine = amend ? amendments.find((p) => p.name === `amendment${no}`) || (amendments.length === 1 ? amendments[0] : null) : moved.findLast((p) => !/^am/.test(p.name));
  const by = !amend && d.won?.what === "motion" ? d.won.by : mine?.by;
  const name = by ? `${by}’s proposal${amend && amendments.filter((p) => p.by === by).length > 1 ? no : ""}` : amend ? `other proposal${no}` : "main proposal";
  return `${/^ag/i.test(way) ? "Against " : ""}${name}`.replace(/^./, (c) => c.toUpperCase()) + rest.replace(/ \(?as adjusted\)?/i, ", as amended").replace(/ \(replacing the motion\)/i, "");
};
/** Who voted that way, and what the minute calls that side */
const voters = (r, name) => [r.names ? el("p", { className: "quiet" }, r.names) : null, name === r.side ? null : el("p", { className: "quiet" }, `In the minutes: “${r.side}”`)];
/** Some of the Council's own words, the first few paragraphs until asked for */
const wording = (paragraphs, most = 4) => {
  const text = el("div", { className: "minute" }, paragraphs.map((t, i) => el("p", { hidden: i >= most }, t)));
  if (paragraphs.length > most) text.append(el("button", { className: "plain", onclick: (e) => { for (const p of text.children) p.hidden = false; e.currentTarget.remove(); } }, "Show it all"));
  return text;
};
const tallies = (d) => d.votes.map((v, i) => {
  const most = Math.max(...v.map((r) => r.n));
  return el("div", { className: "tally" }, el("h3", {}, d.votes.length > 1 ? `Vote ${i + 1}` : "The vote"), v.map((r) => {
    const bar = el("span", { className: "amount" });
    bar.style.width = `${(r.n / most) * 100}%`;
    const name = sideName(d, r.side), head = [el("span", {}, name), el("b", {}, String(r.n)), bar];
    return r.names || name !== r.side ? el("details", {}, el("summary", {}, head), voters(r, name)) : el("div", { className: "side" }, head);
  }));
});
/** Each amendment: who proposed it, what the minute says became of it, and its words */
const movers = (d, names) => [...new Set(names)].filter((by) => by in (d.faces || {})).map((by) => ({ name: by.replace(/^Councillor /, ""), slug: d.faces[by], photo: d.faces[by] }));
const amendments = (d) => {
  const lost = (p) => d.won && d.votes.at(-1)?.some((r) => new RegExp(`^for (?:the )?${p.name}\\b(?! \\d)`, "i").test(r.side));
  const fate = (p) => p === winner(d) ? "Approved" : p.became?.includes("joined") && d.won?.what === "motion" ? "Added to the original" : p.became?.includes(winner(d)?.name) ? `Added to ${winner(d).by}’s proposal` : lost(p) ? "Not approved" : "";
  return el("div", { className: "amendments" }, d.moved.slice(1).map((p) => el("details", {}, el("summary", {}, named(movers(d, [p.by]), p.by), el("span", { className: p === winner(d) ? "fate won" : "fate" }, fate(p))), wording(p.text, 99))));
};
/** The steps of a decision: [short name, what it comes to in a few words, the whole of it, whose proposal it is] */
const steps = (d) => {
  const last = d.votes.at(-1)?.filter((r) => !/^abst/i.test(r.side)).map((r) => r.n).sort((a, b) => b - a), n = (d.moved?.length || 1) - 1, by = [...new Set(d.moved?.slice(1).map((p) => p.by))];
  return [d.moved && ["Original proposal", d.moved[0].by, () => wording(d.moved[0].text, 3), [d.moved[0].by]],
    n && [n > 1 ? "Changes put forward" : "Change put forward", by.length > 1 ? `By ${by.length} councillors` : by[0], () => amendments(d), by],
    d.votes.length && [d.votes.length > 1 ? `${d.votes.length} votes` : "Vote", `${last.join(" to ")}${d.votes.length > 1 ? " in the last" : ""}`, () => el("div", {}, tallies(d))],
    ["What was approved", d.won ? `${d.won.by}’s proposal${d.won.changed ? ", as amended" : kept(d) ? " not to suspend the rule" : ""}` : "", () => wording(d.text, 3), d.won ? [d.won.by] : []]].filter(Boolean);
};
const official = (d) => d.url ? el("p", {}, el("a", { className: "quiet", href: d.url, target: "_blank", rel: "noopener" }, "The Council’s official minutes")) : null;
const folded = (d) => el("div", { className: "folds" }, steps(d).map(([name, gist, body, by = []], i, all) => el("details", { className: i === all.length - 1 ? "final" : "" }, el("summary", {}, el("strong", {}, name), el("span", { className: "quiet" }, by.length ? named(movers(d, by), gist) : gist)), body())));
/** Why there is no decision to show. Minutes can take weeks, so an old meeting's are not promised */
const unheld = (when, what) => Date.now() - new Date(when.slice(0, 10)) < 120 * 864e5 ? `The ${what} will appear here once the Council publishes its minutes.` : `This site doesn’t have the ${what} from this meeting.`;
/** What a debate decided, whole, or on its own page folded away after what came of it */
const decision = (d, fold, when, council) => {
  if (!d) return el("p", { className: "pending" }, unheld(when, "decision"), council ? [" ", el("a", { href: council, target: "_blank", rel: "noopener" }, "See this meeting on the Council’s site")] : "");
  const head = el("h2", {}, "What was decided"), said = result(d), line = said ? el("p", { className: "result" }, marked(said)) : "";
  if (!said && !d.votes.length) return el("section", {}, head, wording(d.text), official(d));
  return fold ? el("section", {}, el("details", { className: "fold" }, el("summary", {}, head, line), folded(d), official(d))) : el("section", {}, head, line, folded(d), official(d));
};

let closing = false, address = "";                 // address: the moment on show, as Back would put an older one in the bar
/** After a decision's panel shuts: takes its step out of the history, and holds the page where it is */
const keep = (stepped) => {
  const settle = () => { history.replaceState(null, "", address || location.pathname); setTimeout(() => { closing = false; }, 100); };
  closing = true;
  if (!stepped) return settle();
  addEventListener("popstate", settle, { once: true });
  history.back();
};

/** A decision's line in the list: what became of the proposal, with the vote as tiny bars. It opens its steps in place or, on a phone, the whole decision under the video, which plays on */
function verdict(d, stage, mover) {
  const label = () => el("span", { className: "quiet" }, simply(d) ? marked(simply(d), /noted/i) : "What was decided"), minute = () => d.url ? el("a", { className: "quiet", href: d.url, target: "_blank", rel: "noopener" }, "The Council’s official minutes") : null;
  const first = d.text[0] || "", all = d.text.join(" "), last = d.votes.at(-1)?.filter((r) => !/^abst/i.test(r.side)).sort((a, b) => b.n - a.n);
  if (!last && !d.line && all.length < 170) return el("div", { className: "verdict" }, label(), all.length > 15 ? el("p", {}, all) : null, minute());   // a stub such as "To …" says nothing
  const { won } = d, from = d.moved?.[0].by || mover, how = became(d);
  const line = d.line || { amended: "Amended, then approved", same: "Approved as first proposed", replaced: `Replaced by ${won?.by}’s proposal`, changed: `Amended as ${won?.by} proposed`, instead: `${won?.by}’s proposal approved instead`, kept: "Rejected" }[how]
    || (won ? `${won.by}’s proposal approved` : last ? "Decided by a vote" : first.replace(/[:;]$/, ""));
  const bars = last && el("span", { className: "tiny" }, last.map((r) => {
    const bar = el("span", { className: "amount" });
    bar.style.width = `${(r.n / last[0].n) * 100}%`;
    return el("span", {}, el("span", { className: "unseen" }, `${sideName(d, r.side)}: `), el("span", {}, bar), el("b", {}, String(r.n)));
  }));
  const open = el("button", { className: "cover", ariaExpanded: "false", ariaLabel: `What was decided: ${how === "kept" && !d.line ? result(d) : line}` });
  const box = el("div", { className: won || last ? "gist told" : "gist", onclick: () => {
    if (!matchMedia("(max-width: 60rem) and (orientation: portrait), (max-width: 40rem)").matches) {
      const shut = box.nextSibling;
      open.ariaExpanded = String(!shut);
      if (shut) shut.remove(); else box.after(el("div", { className: "opened" }, folded(d), official(d)));
      return;
    }
    const all = decision(d), close = el("button", { onclick: () => panel.close() }, "Close"), away = () => { closing = true; stepped = false; panel.close(); };   // closing: before the change of address is noticed
    let stepped = true;                             // Back closes this rather than leaving the meeting
    history.pushState({ panel: true }, "", location.href);
    addEventListener("popstate", away);
    const panel = el("dialog", { className: "panel", tabIndex: -1, ariaLabel: "What was decided", onclose: () => { panel.remove(); removeEventListener("popstate", away); keep(stepped); document.documentElement.classList.remove("held"); open.focus({ preventScroll: true }); },
      onkeydown: (e) => { if (e.key === "Escape") panel.close(); } }, el("div", { className: "top" }, all.querySelector("h2"), close), all);
    panel.style.top = `${stage().getBoundingClientRect().bottom}px`;
    document.documentElement.classList.add("held");
    stage().after(panel);
    panel.show();
    panel.focus();                                  // not showModal: the video's buttons still work
  } }, open, el("span", {}, how && from ? el("span", { className: "quiet" }, how === "kept" ? `Proposal to suspend a council rule, ${kept(d)}` : `${from}’s proposal`) : label(), el("strong", {}, marked(line))), bars || "");
  return el("div", { className: "verdict" }, box);
}

/** The same subject at other meetings, from static/subjects.json */
const sameSubject = (m) => m.same ? el("section", { className: "others same" }, el("h2", {}, `More on ${m.about}`),
  el("ul", {}, m.same.map((x) => el("li", {}, el("a", { href: `${root}meetings/${x.path}` }, el("span", { className: "faces" }, x.who.map((w) => face(w))), el("strong", {}, x.title), el("span", { className: "quiet" }, day(x.when))))))) : "";
const otherDebates = (m) => el("section", { className: "others" }, el("h2", {}, m.others.length ? "More debates from this meeting" : "The rest of this meeting"),
  el("ul", {}, m.others.map((o) => el("li", {}, el("a", { href: `../${o.path}/` }, el("span", { className: "faces" }, o.who.slice(0, 3).map((w) => face({ ...w, photo: m.faces.includes(w.slug) }))), el("strong", {}, o.name)))),
    el("li", { className: "all-of-it" }, el("a", { href: "../" }, el("strong", {}, "Watch the whole meeting")))));

/** The row on at this second. For a short remark not on show: the speaker before it, or the item's first */
function rowAt(rows, t) {
  const row = rows.findLast((r) => r.s <= t);
  if (!row?.row?.hidden) return row;
  const shown = rows.filter((r) => r.box === row.box && !r.row.hidden);
  return shown.findLast((r) => r.s <= t) || shown[0];
}

/** A meeting, or one debate from it on a page of its own: then the player runs from its first speech to its last */
async function meeting() {
  const m = await get("./meeting.json"), one = m.debate ? m.items[0] : null, from = one ? one.sp[0][1] : 0, to = one ? one.end : m.secs;
  const video = el("video", { playsInline: true, preload: "metadata" });
  if (m.pic) video.poster = "picture.jpg";
  // Safari and recent Chrome play the stream, which starts anywhere at once; others get the whole-file version
  const file = (m.hd || m.sd).replace("vod-edge-01", "dl-edge-01").replace(/\/chunklist\.m3u8$/, "");
  video.append(el("source", { src: "video.m3u8", type: "application/vnd.apple.mpegurl" }), el("source", { src: file, type: "video/mp4" }));
  const label = el("button", { className: "topic", onclick: () => {      // to this speech in the running order
    scrollIn(lit.row && !lit.row.hidden ? lit.row : lit.li);
    lit.node.focus({ preventScroll: true });
  } });
  const note = el("p", { className: "quiet" }), speaker = el("div", { ariaLive: "polite" }, el("span", { className: "quiet about-it" }, "Press play or choose a speech"));
  const now = el("div", { className: "now", hidden: true }, one ? null : [el("h2", {}, label), note]);
  const showNow = ({ it, p }) => {                  // what's being discussed and who's speaking; the motion and papers are in the list
    const { title, from } = parts(it.text), origin = it.plan ? "" : from;
    label.textContent = title;
    note.textContent = origin;
    note.hidden = !origin;
    const topic = () => el("span", { className: "quiet about-it" }, title);      // on a phone, the line under the video says what it's about
    if (p === undefined) return speaker.replaceChildren(el("div", { className: "speaker about-it" }, el("span", {}, el("strong", {}, title))));
    const [name, role] = m.people[p], slug = m.who[p];
    const text = el("span", {}, el("strong", {}, name), role ? el("span", { className: "quiet role" }, role) : null, topic());
    speaker.replaceChildren(slug ? el("a", { className: "speaker", href: `${root}councillors/${slug}/` }, portrait(m, name, slug), text)
      : el("div", { className: "speaker" }, text));
  };
  const official = `https://edinburgh.public-i.tv/core/portal/webcast_interactive/${m.id}`;
  Object.assign(document.getElementById("official"), { href: official, textContent: "This meeting’s official webcast" });
  const date = day(m.when, { day: "numeric", month: "long", year: "numeric" });
  const send = async (words, s, page) => {                // the phone's own share sheet, or a copied link
    menu.hidden = true;
    share.setAttribute("aria-expanded", "false");
    const url = new URL(page ? `${page}/` : location.pathname, location.origin + location.pathname);
    if (s) url.hash = `t=${s}`;
    if (navigator.share && matchMedia("(pointer: coarse)").matches) return navigator.share({ title: words, text: words, url: url.href }).catch(() => {});
    try { await navigator.clipboard.writeText(url.href); share.textContent = "Link copied"; }
    catch { prompt("Copy this link", url.href); }
    setTimeout(() => { share.textContent = "Share"; }, 2000);
  };
  const choices = () => {                           // from what's playing now: the speech, the debate, the meeting
    const whole = one ? ["This debate", m.debate, `${m.debate}, ${m.title}, ${date}`, 0] : ["Whole meeting", `${m.title}, ${date}`, `${m.title}, ${date}`, 0];
    if (!lit) return [whole];
    const { it, p, s } = lit, topic = subject(it.text), name = p === undefined ? "" : m.people[p][0];
    return [name ? ["This speech", name, `${name} on ${topic}`, s] : null,
      one ? null : [new Set(it.sp.map(([x]) => x)).size > 1 ? "This debate" : "This item", topic, `${topic}, ${m.title}, ${date}`, it.page ? 0 : it.s, it.page], whole].filter(Boolean);
  };
  const menu = el("div", { className: "menu", id: "share-menu", hidden: true });
  const share = el("button", { ariaExpanded: "false", onclick: () => {
    const found = choices();
    if (found.length === 1) return send(found[0][2], 0);
    menu.replaceChildren(...found.map(([what, which, words, s, page]) => el("button", { onclick: () => { share.focus(); send(words, s, page); } }, el("strong", {}, what), el("span", { className: "quiet" }, which))));
    menu.hidden = !menu.hidden;
    share.setAttribute("aria-expanded", String(!menu.hidden));
  } }, "Share");
  share.setAttribute("aria-controls", "share-menu");
  const sharing = el("span", { className: "share" }, share, menu);
  const shut = () => { menu.hidden = true; share.setAttribute("aria-expanded", "false"); };
  document.addEventListener("pointerdown", (e) => { if (!sharing.contains(e.target)) shut(); });
  sharing.addEventListener("keydown", (e) => { if (e.key === "Escape" && !menu.hidden) { shut(); share.focus(); } });
  sharing.addEventListener("focusout", (e) => { if (e.relatedTarget && !sharing.contains(e.relatedTarget)) shut(); });

  let heading = null, over = false;                 // heading: a jump still on its way; over: a debate has reached its end
  const ready = new Promise((done) => (video.readyState ? done() : video.addEventListener("loadedmetadata", done, { once: true })));
  const go = async (s, play) => {
    // some phones share the canonical address instead of the one in the bar, which would lose the time. Search engines never get here with a #
    if (play || placed()) document.querySelector("link[rel=canonical]")?.remove();
    address = location.pathname + (s > from ? `#t=${s}` : "");
    history.replaceState(history.state, "", address);
    if (play) video.play().catch(() => {});         // inside the tap, or phones refuse
    heading = s; over = false;
    follow();                                       // marked at once, without waiting for the video
    screen.draw();
    await ready;
    if (heading === s) video.currentTime = s;
  };
  const on = (t) => one ? shorter(one, t) : t;      // where a moment is on the player's bar
  const screen = player(video, m.secs, () => on(Math.min(to, Math.max(from, heading ?? (video.currentTime || from)))), async (t) => {
    const s = one ? longer(one, t) : t;
    heading = s; over = false;
    video.removeAttribute("poster");
    follow();
    screen.draw();
    await ready;
    if (heading === s) video.currentTime = s;
  }, one ? [from, on(to)] : undefined, one ? undefined : (way) => {
    const t = heading ?? video.currentTime, shown = rows.filter((x) => !x.row?.hidden), n = shown.findLastIndex((x) => x.s <= t + 0.5);
    const next = shown[way > 0 ? n + 1 : n >= 0 && t - shown[n].s > 5 ? n : n - 1];   // back goes to the start of this speech first
    if (next) go(next.s, !video.paused);
  });
  screen.name(one ? one.sp.filter((_, i) => (rollOf(one, i)?.[0] ?? i) === i).map((x) => [on(x[1]), rollOf(one, one.sp.indexOf(x)) ? "Vote" : m.people[x[0]][0]]) : m.items.filter((it) => it.sp.length).map((it) => [it.s, parts(it.text).title]).sort((a, b) => a[0] - b[0]));

  const rows = [], groups = [], kept = new Set(), listed = [];
  let owed = null;                                  // on a phone, the item to open once they come back to the current speech
  const ahead = early(m.items);
  const order = el("ol", { className: "order" }, m.items.map((it, i) => {
    const made = orderItem(m, it, m.items[i + 1]?.s ?? to, go, Boolean(one), !one && ahead.has(it));
    rows.push(...made.rows);
    listed.push({ ...made, it });
    if (made.box) {
      groups.push(made.box);
      const name = made.box.firstChild, by = name.querySelector(".by");
      if (by) name.after(el("p", { className: "by apart under" }, byline(it)));   // on a phone the open name stays in view, so who moved it goes below
      name.addEventListener("click", (e) => {       // what someone opens themselves stays open
        if (e.target.closest("a")) return;
        if (made.box.open) kept.delete(made.box); else kept.add(made.box);
        if (made.box === owed) owed = null;
      });
    }
    if (it.decided && !one) {                       // each decision is in the list, under its item's name
      const line = verdict(it.decided, () => stage, parts(it.text).by.replace(/^.*? by /, ""));
      if (made.box) made.box.querySelector("ul").before(line); else made.li.append(line);
    }
    return made.li;
  }));

  const heads = [...record?.querySelectorAll("h3") || []];
  for (const it of m.items) {                       // under the player, each decision opens with what came of it, then the minutes' own words
    const said = it.decided && result(it.decided), head = said && heads.find((h) => h.textContent === parts(it.text).title);
    if (head) heads.splice(heads.indexOf(head), 1)[0].after(el("p", { className: "result" }, marked(said)));
  }

  let seeking = false;                              // while they search, the list stays as filtered and only the lit row follows the video
  const none = el("li", { className: "none", hidden: true }), seek = el("input", { type: "search", ariaLabel: "Search this meeting by topic or councillor", placeholder: "Topic or councillor", autocomplete: "off", spellcheck: false, oninput: () => {
    const asked = words(seek.value), was = seeking;
    seeking = asked.length > 0;
    let any = false;
    for (const { li, box, rows, it } of listed) {     // an item with every word in its title or its speakers' names; a name shows only what they said
      const by = (r, w) => r.p !== undefined && m.who[r.p] && words(m.people[r.p][0]).some((n) => n.startsWith(w)), titled = asked.map((w) => fitsItem(w, it.text));
      const theirs = rows.filter((r) => !r.row?.hidden && asked.some((w, i) => !titled[i] && by(r, w)));
      const hit = asked.every((w, i) => titled[i] || theirs.some((r) => by(r, w)));
      li.classList.toggle("off", !hit);
      rows.forEach((r) => r.row?.classList.toggle("off", hit && theirs.length > 0 && !theirs.includes(r)));
      li.classList.toggle("part", hit && theirs.length > 0);
      if (box) box.open = seeking ? theirs.length > 0 : box === lit?.box || kept.has(box);
      any ||= hit;
    }
    none.hidden = any;
    none.textContent = `Nothing in this meeting matches “${seek.value.trim()}”.`;
    order.classList.toggle("seeking", seeking);
    back.hidden = true;
    if (seeking) { if (phone.matches) { moving = Date.now() + 100; scrollTo({ top: scrollY + seek.parentElement.getBoundingClientRect().top - stage.offsetHeight, behavior: "instant" }); } else order.scrollTo({ top: 0 }); }
    else if (was && lit) { away = false; scrollIn(spot(), true); }
  } });
  // a link until it's pressed, so it isn't a second search box beside the site's own
  const ask = el("button", { type: "button", onclick: () => { ask.parentElement.classList.add("open"); seek.focus({ preventScroll: true }); } }, "Search this meeting");
  const shutSeek = () => { seek.value = ""; seek.dispatchEvent(new Event("input")); ask.parentElement.classList.remove("open"); };
  seek.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); shutSeek(); ask.focus({ preventScroll: true }); } });
  seek.addEventListener("blur", (e) => { if (!seek.value && e.relatedTarget?.parentElement !== ask.parentElement) shutSeek(); });
  if (!one) order.prepend(el("li", { className: "seek" }, icon(ICONS.search), ask, seek, el("button", { type: "button", className: "clear", onclick: () => { shutSeek(); ask.focus({ preventScroll: true }); } }, "Clear")), none);

  let lit = null;
  const follow = () => {
    const t = (heading ?? (video.currentTime || from)) + 0.5;
    const row = rowAt(rows, t);
    if (!row || row === lit) return;
    lit?.node.removeAttribute("aria-current");
    if (lit?.li !== row.li) { order.querySelector(".on")?.classList.remove("on"); row.li.classList.add("on"); }
    if (seeking) { /* nothing folds or opens */ }
    else if (phone.matches) {
      if (lit?.li !== row.li) { if (away && heading === null) owed = row.box || null; else unfold(row); }
      else if (heading !== null) unfold(row);
    } else if (row.box && lit?.box !== row.box) {
      const r = order.getBoundingClientRect(), seen = heading === null && Date.now() - browsed <= 8000 && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(".order li");
      still(seen || row.li, () => groups.forEach((g) => { g.open = g === row.box; }));   // while they look elsewhere, what they're reading holds still
    }
    row.node.setAttribute("aria-current", "true");
    showNow(row);
    now.hidden = Boolean(one);
    const first = !lit;
    lit = row;
    if (heading !== null) away = false;
    if (seeking) return;
    if (one && first && row.s === from && phone.matches) return;   // a debate opens at the top, with its name in view
    if (phone.matches ? !away && (heading !== null || Date.now() - browsed > 1500) : heading !== null || Date.now() - browsed > 8000) scrollIn(spot(), first);
    else if (phone.matches) look();
  };
  // on a phone the whole page scrolls, and it follows the speech until someone scrolls the speech out of sight
  let away = false, moving = 0;                     // moving: until when the page is scrolling by itself
  /** Items above fold or open without moving this one on screen */
  const still = (li, change) => {
    const was = li.getBoundingClientRect().top;
    change();
    if (li.checkVisibility()) (phone.matches ? window : order).scrollBy({ top: li.getBoundingClientRect().top - was, behavior: "instant" });
  };
  /** Opens this item and folds the one it followed, unless someone opened that themselves. What's on screen holds still. */
  const unfold = ({ box, li }) => {
    still(li, () => {
      groups.forEach((g) => { if (g !== box && !kept.has(g)) g.open = false; });
      if (box) box.open = true;
    });
    owed = null;
  };
  const under = (node) => { const g = node.closest("details[open]"); return stage.offsetHeight + (g && g !== node ? g.firstChild.offsetHeight : 0); };   // the foot of what stays at the top
  const gone = (node) => { const r = node.getBoundingClientRect(); return r.bottom < under(node) + 8 || r.top > innerHeight - 40; };
  let reading = null;                               // what's on screen while they are away from the current speech
  const spot = () => lit.row?.checkVisibility() ? lit.row : lit.li;
  const look = () => {
    if (!phone.matches || !lit || seeking) { back.hidden = true; return; }
    if (Date.now() < moving) return;
    const node = spot(), r = node.getBoundingClientRect(), up = r.bottom < under(node) + 8;
    away = Boolean(owed) || gone(node);
    reading = away ? document.elementFromPoint(innerWidth / 2, stage.offsetHeight + 90)?.closest(".order li") : null;
    back.hidden = !away;
    back.classList.toggle("up", up);
  };
  const home = () => {                              // back to the current speech, with its item open
    away = false;
    unfold(lit);
    scrollIn(spot());
  };
  let browsed = 0;                                  // when someone last moved the list themselves: it waits a moment before following again
  for (const name of ["wheel", "touchmove"]) order.addEventListener(name, () => { browsed = Date.now(); }, { passive: true });
  for (const name of ["wheel", "touchmove"]) addEventListener(name, () => { browsed = Date.now(); moving = 0; }, { passive: true });
  addEventListener("scroll", look, { passive: true });
  const scrollIn = (node, first) => {               // only the running order moves, clear of the item's name, which stays at the top on a phone
    if (phone.matches) {
      back.hidden = true;
      const quick = first || calm();
      moving = Date.now() + (quick ? 100 : 1200);
      setTimeout(() => {                            // a tap, such as Play straight after a jump, stops the scroll on a phone: go there at once instead
        if (!quick && moving && lit && spot() === node && gone(node)) scrollIn(node, true); else look();
      }, quick ? 150 : 1250);
      const top = under(node), card = !node.previousElementSibling && node.parentElement.previousElementSibling;   // an item's first speech leaves room for the decision above it
      const lead = card && card.matches(".verdict") ? Math.min(card.offsetHeight + 24, (innerHeight - top) * .6) : Math.min(110, (innerHeight - top) / 4);
      return scrollTo({ top: scrollY + node.getBoundingClientRect().top - top - lead, behavior: quick ? "auto" : "smooth" });
    }
    const card = !node.previousElementSibling && node.closest("details")?.querySelector(".verdict");   // an item's first speech leaves room for the decision above it
    const clear = Math.min(Math.max(order.clientHeight / 4, (node.closest("details")?.firstChild.offsetHeight || 0) + (card?.offsetHeight ? card.offsetHeight + 24 : 8)), order.clientHeight - node.offsetHeight - 8);
    if (order.scrollHeight > order.clientHeight + 4) order.scrollTo({ top: order.scrollTop + node.getBoundingClientRect().top - order.getBoundingClientRect().top - clear, behavior: first || calm() ? "auto" : "smooth" });
  };
  video.addEventListener("timeupdate", () => {
    const gap = one && heading === null && one.skips.find(([a, b]) => video.currentTime >= a && video.currentTime < b);
    if (gap) video.currentTime = heading = gap[1];
    follow();
    if (one && heading === null && !over && video.currentTime >= to) { over = true; video.pause(); }
  });
  video.addEventListener("seeked", () => { heading = null; follow(); });
  video.lastElementChild.addEventListener("error", () => {
    screen.box.replaceWith(el("p", { className: "sorry" }, "This video won’t play here. ", el("a", { href: official }, "Watch the official webcast")));
  });

  const phone = matchMedia("(max-width: 60rem) and (orientation: portrait), (max-width: 40rem)"), side = matchMedia("(max-height: 30rem)");   // the same as in style.css
  const back = el("button", { className: "back", hidden: true, onclick: home }, "Back to current speech");
  const strip = el("div", { className: "strip" }), stage = el("div", { className: "stage" }, screen.box, strip, back);
  const bar = el("div", { className: "bar" }, el("div", {}, el("h1", {}, m.debate || m.title), one ? origins(m, one, date) : el("p", { className: "quiet met-on" }, el("span", {}, day(m.when, { weekday: "long", day: "numeric", month: "long", year: "numeric" })), m.title === "Full Council" ? "" : el("a", { href: committeePage(m.title) }, "Councillors and other meetings")),
    one || !m.items.length || record || m.items.some((it) => it.decided) ? "" : el("p", { className: "quiet" }, unheld(m.when, "decisions"), m.council ? [" ", el("a", { href: m.council, target: "_blank", rel: "noopener" }, "See this meeting on the Council’s site")] : "")));
  const arrange = () => {                           // under the video on a phone, who is speaking and Share stay in view
    if (!phone.matches) document.querySelector(".panel")?.close();
    if (phone.matches || side.matches) strip.append(speaker, sharing); else { speaker.remove(); bar.append(sharing); }   // elsewhere the list shows who it is, with their picture
    if (lit && !seeking) scrollIn(away && reading || spot(), true);
  };
  main.append(el("div", { className: m.items.length ? "watch" : "watch alone" }, stage,
    el("div", { className: "about" }, bar, now, one ? el("div", { className: "after" }, decision(one.decided, true, m.when, m.council)) : ""),   // on a phone, above the list
    m.items.length ? order : null, one ? el("div", { className: "below after" }, sameSubject(m), otherDebates(m)) : el("div", { className: "below" }, record || "")));   // anything new under the video goes in .below: the list stays beside .watch only, and its grid has three rows
  const fit = () => order.style.setProperty("--above", `${Math.max(0, order.parentElement?.getBoundingClientRect().top || 0)}px`);   // the list reaches the foot of the screen, with the site's header on show or not
  addEventListener("scroll", fit, { passive: true });
  addEventListener("resize", fit);
  fit();
  new ResizeObserver(() => order.style.setProperty("--stage", `${stage.offsetHeight}px`)).observe(stage);
  arrange();
  side.addEventListener("change", arrange);
  let across = innerWidth, upright = phone.matches;
  addEventListener("resize", () => {                  // the phone was turned: keep the place
    if (innerWidth === across) return;
    across = innerWidth;
    moving = Date.now() + 1000;                     // the turn scrolls the page itself, which mustn't change what they were reading
    requestAnimationFrame(() => {
      if (upright && !phone.matches) scrollBy(0, stage.getBoundingClientRect().top);   // on its side the list scrolls, so the page goes back to the video
      upright = phone.matches;
      arrange();
    });
  });
  if (placed()) history.scrollRestoration = "manual";   // the page goes to the speech itself
  const open = (at) => {
    const t = m.items.find((it) => it.s === at && it.sp.length)?.sp[0][1] ?? at;   // a link to an item opens at its first speech, or the item before would still be lit
    const s = !one ? Math.min(t, Math.max(0, m.secs - 1)) : t >= from && t < to ? t : from; if (s) { video.removeAttribute("poster"); go(s, false); }
  };
  open(placed() || parseInt(query.get("t"), 10) || 0);   // search engines link to a moment with ?t=
  addEventListener("hashchange", () => { if (!closing) open(placed()); });  // a link to another moment, pasted while this meeting is open
}

// ---- start ----

function missing() {
  main.append(nothing("That page isn’t here", "The link may be wrong, or the meeting may not have been added yet.", onward()));
}

/** Says what went wrong and offers a way on */
function failed() {
  const webcast = kind === "meeting" ? `https://edinburgh.public-i.tv/core/portal/webcast_interactive/${id}` : "https://edinburgh.public-i.tv/core/portal/webcasts";
  document.title = navigator.onLine ? "Sorry, this page didn’t load" : "You’re offline";
  main.replaceChildren(nothing(navigator.onLine ? "Sorry, this page didn’t load" : "You’re offline",
    navigator.onLine ? "It’s probably a problem with this site, not you. Trying again often fixes it." : "Connect to the internet, then try again.",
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
      main.append(...(q ? results(index, q, await around(q)) : listing(index)).filter(Boolean));
    } else await { meeting, debate: meeting, committee, councillor, councillors, members, missing }[kind]();
  } catch (e) {
    console.error(e);
    failed();
  }
})();
