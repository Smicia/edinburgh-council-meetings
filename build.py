#!/usr/bin/env python3
"""Builds the site: reads the official webcast library, saves one small file per meeting in data/,
and writes plain web pages into site/. Video is never copied; it plays from the official webcast.

    python3 build.py --new 24     read up to 24 meetings not saved yet, newest first, then write the pages
    python3 build.py --new 0      only write the pages again
"""
import argparse, html, json, re, shutil, subprocess, sys, tempfile, time, zlib
import urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from collections import Counter
from datetime import date, datetime, timedelta
from pathlib import Path

import minutes

HERE = Path(__file__).parent
DATA, STATIC, SITE = HERE / "data", HERE / "static", HERE / "site"
CASTS = "https://edinburgh.public-i.tv/core/portal/"
MEMBERS = "https://democracy.edinburgh.gov.uk/mgWebService.asmx/GetCouncillorsByWard"
OPEN_END = 9_000_000_000            # the webcast's "until the end" placeholder, in ms
SINCE = "2026-01-01"                # the site starts here; the pages say so too
MERGE_MS = 3000                     # one speech is often split by a caption; join gaps this small
NAME = "Edinburgh Council Meetings"


def fetch(url, limit=8_000_000):
    if not url.startswith("https://"):
        raise ValueError("https only")
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; council-viewer/1.0)"})
    with urllib.request.urlopen(req, timeout=60) as r:
        body = r.read(limit + 1)
    if len(body) > limit:
        raise ValueError("reply too large")
    return body


def clean(s):
    return re.sub(r"\s+", " ", html.unescape(s or "")).strip()


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, separators=(",", ":")), "utf-8")
    tmp.replace(path)


def load(path, default):
    return json.loads(path.read_text("utf-8")) if path.exists() else default


# ---- reading ----

def library():
    """Every listed webcast, newest first."""
    page, out = fetch(CASTS + "webcasts").decode("utf-8", "replace"), {}
    for block in re.findall(r"<article.*?</article>", page, re.S):
        head = re.search(r'id="item_heading_(\d+)".*?<a[^>]*>(.*?)</a>', block, re.S)
        when = re.search(r"(\d{1,2})(?:st|nd|rd|th) (\w+) (\d{4}) at (\d{1,2}:\d\d[ap]m)", block)
        if head and when:
            d = datetime.strptime(" ".join(when.groups()), "%d %B %Y %I:%M%p")
            out[int(head[1])] = {"id": int(head[1]), "title": clean(re.sub("<[^>]+>", "", head[2])), "when": d.strftime("%Y-%m-%dT%H:%M")}
    return sorted(out.values(), key=lambda m: (m["when"], m["id"]), reverse=True)


def person_key(name):
    s = re.sub(r"[^\w\s'-]", " ", name.lower().replace("’", "'"))
    s = re.sub(r"\s+", " ", s).strip()
    return re.sub(r"^(?:(?:the|rt hon|lord provost|depute provost|provost|bailie|councillor|cllr|dr|mr|mrs|ms|miss) )+", "", s)


def slug(key):
    return re.sub(r"[^a-z0-9]+", "-", key).strip("-")


def is_member(name):
    return bool(re.match(r"(?:the )?(?:rt hon )?(?:cllr|councillor|bailie|lord provost|depute provost)\b", name, re.I))


def elsewhere(role):
    """A guest from another council, such as at a joint committee."""
    return bool(re.search(r"\bcouncil$", role, re.I)) and "edinburgh" not in role.lower()


def councillors():
    raw = fetch(MEMBERS)
    if b"<!DOCTYPE" in raw or b"<!ENTITY" in raw:
        raise ValueError("unexpected reply")
    out = {}
    for ward in ET.fromstring(raw).iter("ward"):
        for c in ward.iter("councillor"):
            get = lambda tag: clean(clean(c.findtext(tag)))
            photo = get("photobigurl").replace("http://", "https://")
            name = get("fullusername")
            out[person_key(name)] = {
                "name": re.sub(r"^(Councillor|Cllr) ", "", name), "party": get("politicalpartytitle"),
                "ward": re.sub(r"^Ward\s+\d+\s*-\s*", "", clean(clean(ward.findtext("wardtitle")))),
                "photo": photo if photo.startswith("https://democracy.edinburgh.gov.uk/") else ""}
    return out


def meeting(m):
    """One meeting's page: its streams, running order and who spoke when. None if there's no video yet."""
    page = fetch(f"{CASTS}webcast_interactive/{m['id']}").decode("utf-8", "replace")
    streams = sorted(set(re.findall(r'"(//[\w.-]+\.public-i\.tv/[^"\s]+\.m3u8)"', page)))
    hd = next((s for s in streams if "_hd.mp4/" in s), "")
    sd = next((s for s in streams if "_hd.mp4/" not in s), "")
    if not (hd or sd):
        return None
    seconds = stream_seconds("https:" + (hd or sd))
    if seconds < 60:
        return None
    names = {}
    panel = page[page.find('id="Webcast_speakers"'):] if 'id="Webcast_speakers"' in page else ""
    parts = re.split(r'<div id="speaker_(\d+)"', panel)[1:]
    for sid, block in zip(parts[::2], parts[1::2]):
        n = re.search(r'class="speaker_name[^"]*">\s*<a[^>]*>([^<]*)<', block)
        role = re.search(r'class="speaker_organisation[^"]*">\s*([^<]*?)\s*<', block)
        if n:
            names[sid] = [clean(n[1]), clean(role[1]) if role else ""]
    found = re.search(r"^\s*var timeline\s*=\s*(\[.*\]);\s*$", page, re.M)
    items, last = [], None
    for e in json.loads(found[1]) if found else []:
        try:
            a, b = int(e["time"]), int(e["etime"])
        except (KeyError, TypeError, ValueError):
            continue
        b = min(b, seconds * 1000) if b < OPEN_END else seconds * 1000
        if e.get("type") == "agenda" and clean(e.get("text")):
            papers = [[clean(r.get("activity_title"))[:200] or "Paper", r["link_url"]] for r in e.get("related") or []
                      if str(r.get("link_url") or "").startswith("https://")]
            items.append({"text": clean(e["text"]), "s": a // 1000, "papers": papers[:12], "sp": []})
            last = None
        elif e.get("type") == "profile" and e.get("profile") in names and b > a:
            if not items:
                items.append({"text": "Start of meeting", "s": 0, "papers": [], "sp": []})
            if last and last[0] == e["profile"] and a - last[2] <= MERGE_MS:
                last[2] = max(last[2], b)
            else:
                last = [e["profile"], a, b]
                items[-1]["sp"].append(last)
    items = tidy(items)
    used = list(dict.fromkeys(sp[0] for it in items for sp in it["sp"]))
    for it in items:
        it["sp"] = [[used.index(p), a // 1000, max(1, round((b - a) / 1000))] for p, a, b in it["sp"]]
    return {**m, "secs": seconds, "hd": hd and "https:" + hd, "sd": sd and "https:" + sd, "people": [names[i] for i in used], "items": items}


def tidy(items):
    """Drops empty repeats: a heading listed twice, seconds apart, with nobody speaking and no papers."""
    title = lambda it: re.sub(r"^\d+(?:\.\d+)*\.?\s*(?:[a-z]\)\s*)?", "", it["text"], flags=re.I).lower()
    out = []
    for i, it in enumerate(items):
        near = [title(x) for x in items[max(0, i - 1):i] + items[i + 1:i + 2]]
        brief = i + 1 < len(items) and items[i + 1]["s"] - it["s"] < 5
        if not (brief and not it["sp"] and not it["papers"] and title(it) in near):
            out.append(it)
    return out


def stream_seconds(url):
    return int(sum(float(x) for x in re.findall(r"#EXTINF:([\d.]+)", fetch(url).decode("utf-8", "replace"))))


def picture(m, path, speech=None, width=640):
    """A small still from a speech (else the meeting's longest, or a third of the way in), made from one stream chunk."""
    longest = speech or max((sp for it in m["items"] for sp in it["sp"]), key=lambda sp: sp[2], default=None)
    at, url, run = (longest[1] + min(20, longest[2] // 2)) if longest else m["secs"] // 3, m["hd"] or m["sd"], 0
    chunk = None
    for length, name in re.findall(r"#EXTINF:([\d.]+),[^\n]*\n([^\n]+)", fetch(url).decode("utf-8", "replace")):
        run += float(length)
        if run > at:
            chunk = urllib.parse.urljoin(url, name.strip())
            break
    if not chunk or not chunk.startswith("https://") or not shutil.which("ffmpeg"):
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(suffix=".ts") as f:
        f.write(fetch(chunk, 40_000_000)); f.flush()
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-protocol_whitelist", "file", "-i", f.name, "-frames:v", "1", "-vf", f"scale={width}:-2",
                        "-q:v", "6", "-map_metadata", "-1", str(path)], check=False, timeout=60)


def shrink(raw, path, width):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile() as f:
        f.write(raw); f.flush()
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-protocol_whitelist", "file", "-i", f.name, "-frames:v", "1", "-vf", f"scale={width}:-2",
                        "-q:v", "4", "-map_metadata", "-1", str(path)], check=False, timeout=60)


def portraits(roster):
    """Small copies of the councillors' portraits: the Council's site refuses a page that asks for them all at once."""
    for key, p in roster.items():
        path = DATA / "portraits" / f"{slug(key)}.jpg"
        if p["photo"] and not path.exists() and shutil.which("ffmpeg"):
            try:
                shrink(fetch(p["photo"], 10_000_000), path, 208)
            except Exception as e:
                print("portrait", key, "failed:", e, file=sys.stderr)
            time.sleep(.5)


def update(limit):
    try:
        roster = councillors()
        write(DATA / "councillors.json", roster)
        portraits(roster)
    except Exception as e:
        print("councillor list not updated:", e, file=sys.stderr)
    today, soon = date.today().isoformat(), (date.today() - timedelta(days=3)).isoformat()
    done = failed = 0
    for m in library():
        path = DATA / "meetings" / f"{m['id']}.json"
        if done >= limit or not SINCE <= m["when"][:10] <= today or (path.exists() and m["when"][:10] < soon):
            continue
        done += 1
        try:
            full = meeting(m)
            if full:
                write(path, full)
                pic = DATA / "pictures" / f"{m['id']}.jpg"
                if not pic.exists():
                    picture(full, pic)
            print(m["id"], m["when"], m["title"], "" if full else "(no video yet)", flush=True)
        except Exception as e:
            failed += 1
            print(m["id"], "failed:", e, file=sys.stderr)
        time.sleep(1)
    if done and failed == done:
        sys.exit("Every meeting failed: the webcast site may have changed.")


def update_minutes(most=40):
    """Looks for minutes of saved meetings, which come out weeks later: every other day until found, for 200 days."""
    today, known, asked, failed = date.today(), None, 0, 0
    for f in sorted((DATA / "meetings").glob("*.json"), key=lambda p: int(p.stem), reverse=True):
        path = DATA / "minutes" / f.name
        have = load(path, {})
        m = load(f, {})
        if asked >= most:
            break
        if have.get("items") or not m["items"] or (have and (today - date.fromisoformat(have["asked"])).days < 2) or \
           (have and (today - date.fromisoformat(m["when"][:10])).days > 200):
            continue
        asked += 1
        try:
            if known is None:
                known = minutes.committees(fetch)
            mid = have.get("mid") or minutes.find(fetch, known, m["title"], m["when"][:10])
            write(path, {"mid": mid, "asked": today.isoformat(), "items": minutes.read(fetch, mid) if mid else []})
        except Exception as e:
            failed += 1
            print("minutes", f.stem, "failed:", e, file=sys.stderr)
            if failed > 3:
                break
        time.sleep(1)


PLAN = re.compile(r"\b\d{2}/\d{5}/[A-Z]+\b")


def application(pdf):
    """The planning application a report links to, if it links to exactly one."""
    parts = [pdf]
    for m in re.finditer(rb"/ObjStm.{0,300}?stream\r?\n", pdf, re.S):
        try:
            parts.append(zlib.decompressobj().decompress(pdf[m.end():], 5_000_000))
        except zlib.error:
            pass
    keys = {k for p in parts for k in re.findall(rb"citydev-portal\.edinburgh\.gov\.uk/idoxpa-web/applicationDetails\.do\?[^\s()<>]*?keyVal=([A-Z0-9]+)", p)}
    return f"https://citydev-portal.edinburgh.gov.uk/idoxpa-web/applicationDetails.do?activeTab=summary&keyVal={keys.pop().decode()}" if len(keys) == 1 else ""


def update_planning(most=30):
    """Finds each planning item's official application from the Council's own report: a reference alone can't be linked to.
    Only for the last month's meetings, as each report is a large file."""
    path = DATA / "planning.json"
    known, asked, month = load(path, {}), 0, (date.today() - timedelta(days=30)).isoformat()
    for f in sorted((DATA / "meetings").glob("*.json"), key=lambda p: int(p.stem), reverse=True):
        m = load(f, {})
        for it in m["items"] if m["when"] >= month else []:
            refs = set(PLAN.findall(it["text"]))
            papers = [u for _, u in it["papers"] if u.startswith("https://democracy.edinburgh.gov.uk/")]
            if len(refs) != 1 or len(papers) != 1 or refs & set(known) or asked >= most:
                continue
            asked += 1
            try:
                known[refs.pop()] = application(fetch(papers[0], 40_000_000))
            except Exception as e:
                print("planning report failed:", papers[0], e, file=sys.stderr)
            time.sleep(1)
    write(path, known)


# ---- writing ----

def joined(items, anywhere=False):
    """The webcast lists an item again when a meeting returns to it. Join the repeats that follow each other, or all of them."""
    out, last = [], {}
    for it in items:
        key = " ".join(it["text"].lower().split())
        old = last.get(key)
        if old and (anywhere or old is out[-1]):
            old["sp"] = old["sp"] + it["sp"]
            old["papers"] = old["papers"] + [p for p in it["papers"] if p not in old["papers"]]
        else:
            last[key] = {**it}
            out.append(last[key])
    return out


ROUTINE = re.compile(r"order of business|declarations? of interests?|deputations?|minutes?\b|(?:forward )?work programme|rolling actions|business bulletin|start of meeting|agenda reports pack|appointment of convener", re.I)


def debates(m, roster):
    """The front page's debates, by rule rather than taste: the longest, each led by the longest speech
    from a councillor not already shown. Whoever speaks on the most items is chairing, so doesn't lead one."""
    items = joined(m["items"], anywhere=True)
    member = {i for i, (name, _) in enumerate(m["people"]) if person_key(name) in roster or is_member(name)}
    on = Counter(p for it in items for p in {p for p, _, _ in it["sp"]} & member)
    chair = on.most_common(1)[0][0] if on else None
    spoken = lambda i: sum(d for p, _, d in items[i]["sp"] if p in member)
    out, used = [], {chair}
    for i in sorted(range(len(items)), key=spoken, reverse=True):
        if len(out) == 5:
            break
        if ROUTINE.match(re.sub(r"^\d+(?:\.\d+)*\.?\s*(?:[a-z]{1,2}\))?\s*", "", items[i]["text"], flags=re.I)):
            continue
        lead = max((sp for sp in items[i]["sp"] if sp[0] in member - used and sp[2] >= 60), key=lambda sp: sp[2], default=None)
        if lead:
            used.add(lead[0])
            best = {}
            for sp in items[i]["sp"]:                # each councillor's longest speech here, longest first
                if sp[0] in member and sp[0] != chair and sp[2] >= 10 and sp[2] > best.get(sp[0], (0, 0, 0))[2]:
                    best[sp[0]] = sp
            out.append((i, lead, sorted(best.values(), key=lambda sp: -sp[2])[:5]))
    # the Leader's report is nearly always the longest: it goes last, so one person doesn't always top the page
    return sorted(out, key=lambda x: bool(re.search(r"leader.?s report", items[x[0]]["text"], re.I)))


def latest_full_council():
    found = [m for p in (DATA / "meetings").glob("*.json") if (m := load(p, {})).get("title") == "City of Edinburgh Council" and any(it["sp"] for it in m["items"])]
    return max(found, key=lambda m: m["when"], default=None)


def front_pictures():
    m = latest_full_council()
    if not m or not shutil.which("ffmpeg"):
        return
    keep = set()
    for n, (_, lead, _) in enumerate(debates(m, load(DATA / "councillors.json", {}))):
        path = DATA / "front" / f"{m['id']}-{lead[1]}.jpg"
        keep.add(path.name)
        if not path.exists():
            try:
                picture(m, path, lead, 640 if n else 1100)
            except Exception as e:
                print("front picture failed:", e, file=sys.stderr)
    for old in (DATA / "front").glob("*.jpg"):       # only the latest Full Council is on the front page
        if old.name not in keep:
            old.unlink()


def pages(address):
    esc = lambda s: html.escape(str(s), quote=True)
    if SITE.exists():
        shutil.rmtree(SITE)
    shutil.copytree(STATIC, SITE, ignore=shutil.ignore_patterns("page.html", ".DS_Store"))
    shell = (STATIC / "page.html").read_text("utf-8")

    def page(path, kind, title, about, root, image="", ident=""):
        extra = f'<meta property="og:image" content="{esc(address + image)}">' if address and image else ""
        out = shell
        for k, v in {"KIND": kind, "TITLE": title, "ABOUT": about, "ROOT": root, "ID": ident}.items():
            out = out.replace("{{" + k + "}}", esc(v))
        write(SITE / path / "index.html", out.replace("{{EXTRA}}", extra))

    roster, seen = load(DATA / "councillors.json", {}), {}
    meetings = sorted((load(p, {}) for p in (DATA / "meetings").glob("*.json")), key=lambda m: (m["when"], m["id"]), reverse=True)
    index, order, planning = [], [], load(DATA / "planning.json", {})
    for m in meetings:
        who = []
        for name, role in m["people"]:
            key = person_key(name)
            if key in roster or (is_member(name) and not elsewhere(role)):
                if key not in seen:
                    r = roster.get(key, {})
                    seen[key] = {"slug": slug(key), "name": r.get("name") or re.sub(r"^(?:Cllr|Councillor)\.? ", "", name),
                                 "party": r.get("party") or role, "ward": r.get("ward", ""), "photo": r.get("photo", "")}
                    order.append(key)
                who.append(order.index(key))
            else:
                who.append(-1)
        rows = []
        for it in joined(m["items"], anywhere=True):  # one search result for each item
            by = {}
            for p, s, d in it["sp"]:
                if who[p] >= 0:
                    t = by.setdefault(who[p], [who[p], s, 0, 0])
                    if d > t[3]:
                        t[1], t[3] = s, d            # link to their longest speech on the item
                    t[2] += d
            rows.append([it["text"], it["s"], [t[:3] for t in by.values() if t[2] >= 10]])
        index.append({"id": m["id"], "title": m["title"], "when": m["when"], "secs": m["secs"], "items": rows})
        pic = DATA / "pictures" / f"{m['id']}.jpg"
        has = pic.exists()
        index[-1]["pic"] = int(has)
        out = {**m, "pic": int(has), "who": [seen[order[w]]["slug"] if w >= 0 else "" for w in who]}
        found = load(DATA / "minutes" / f"{m['id']}.json", {}).get("items") or []
        placed = minutes.place([it["text"] for it in m["items"]], found)
        plan = lambda text: next(([r, planning[r]] for r in PLAN.findall(text) if planning.get(r)), None)
        out["items"] = [{**it, **({"plan": p} if (p := plan(it["text"])) else {}), **({"decided": {k: d[k] for k in ("text", "votes", "url")}} if (d := placed.get(it["text"])) else {})}
                        for it in joined(m["items"])]
        write(SITE / "m" / str(m["id"]) / "meeting.json", out)
        if has:
            shutil.copy(pic, SITE / "m" / str(m["id"]) / "picture.jpg")
        lines = ["#EXTM3U"]                          # lets the player pick a quality to suit the connection
        for url, rate in ((m["sd"], 900000), (m["hd"], 2600000)):
            if url:
                lines += [f"#EXT-X-STREAM-INF:BANDWIDTH={rate}", url]
        write(SITE / "m" / str(m["id"]) / "video.m3u8", "\n".join(lines) + "\n")
        day = datetime.fromisoformat(m["when"])
        page(f"m/{m['id']}", "meeting", m["title"], f"{day:%A} {day.day} {day:%B %Y}", "../../", f"m/{m['id']}/picture.jpg" if has else "", m["id"])
    for f in (DATA / "portraits").glob("*.jpg"):
        (SITE / "faces").mkdir(exist_ok=True)
        shutil.copy(f, SITE / "faces" / f.name)
    has_face = lambda s: int((SITE / "faces" / f"{s}.jpg").exists())
    people = [seen[k] for k in order]
    for p in people:
        p["photo"] = has_face(p["slug"])
    front, top = None, latest_full_council()
    if top:
        leads = []
        shown = joined(top["items"], anywhere=True)
        person = lambda p: order.index(person_key(top["people"][p][0]))
        for i, (_, s, _), best in debates(top, roster):
            still = DATA / "front" / f"{top['id']}-{s}.jpg"
            if still.exists():
                shutil.copy(still, SITE / "m" / str(top["id"]) / f"{s}.jpg")
            leads.append({"item": i, "start": min(t for _, t, _ in shown[i]["sp"]), "still": f"{s}.jpg" if still.exists() else "picture.jpg",
                          "who": [[person(p), t, d] for p, t, d in best]})
        front = {"id": top["id"], "leads": leads} if leads else None
    write(SITE / "index.json", {"people": people, "meetings": index, "front": front, "since": SINCE})
    for k, p in roster.items():                      # current councillors get a page even before they've spoken
        if k not in seen:
            people.append({"slug": slug(k), **p, "photo": has_face(slug(k))})
    write(SITE / "councillors.json", [{**p, "now": int(person_key(p["name"]) in roster)} for p in people])
    for p in people:
        page(f"c/{p['slug']}", "councillor", p["name"], "Speeches at Edinburgh council meetings", "../../", "", p["slug"])
    page(".", "home", NAME, "Watch and search City of Edinburgh Council meetings", "./")
    page("councillors", "councillors", "Councillors", "City of Edinburgh councillors and what they've said", "../")
    page("404", "missing", "Page not found", "This page isn't here", address or "/")
    (SITE / "404" / "index.html").rename(SITE / "404.html")
    (SITE / "404").rmdir()
    (SITE / ".nojekyll").touch()
    print(f"{len(meetings)} meetings, {len(people)} councillors, index {(SITE / 'index.json').stat().st_size // 1024} KB")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--new", type=int, default=24)
    ap.add_argument("--address", default="", help="the site's web address, for link previews")
    a = ap.parse_args()
    if a.new:
        update(a.new)
        update_minutes()
        update_planning()
        front_pictures()
    pages(a.address.rstrip("/") + "/" if a.address else "")
