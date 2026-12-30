#!/usr/bin/env python3
"""Builds the site: reads the official webcast library, saves one small file per meeting in data/,
and writes plain web pages into site/. Video is never copied; it plays from the official webcast.

    python3 build.py --new 24     read up to 24 meetings not saved yet, newest first, then write the pages
    python3 build.py --new 0      only write the pages again
"""
import argparse, html, json, re, shutil, subprocess, sys, tempfile, zlib, textwrap
import urllib.error, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from collections import Counter
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import corrections, minutes

HERE = Path(__file__).parent
DATA, STATIC, SITE = HERE / "data", HERE / "static", HERE / "site"
CASTS = "https://edinburgh.public-i.tv/core/portal/"
MEMBERS = "https://democracy.edinburgh.gov.uk/mgWebService.asmx/GetCouncillorsByWard"
OPEN_END = 9_000_000_000            # the webcast's "until the end" placeholder, in ms
SINCE = "2026-01-01"                # most committees start here; the pages say so too. Decisions do as well: before this they are only in PDF minutes
COUNCIL_SINCE = "2022-05-20"        # Full Council starts with the term elected in May 2022. Its first meeting, on the 19th, was adjourned after nine minutes
EXECUTIVE = [f"{c} Committee" for c in ("Policy and Sustainability", "Culture and Communities", "Education, Children and Families", "Finance and Resources",
                                        "Housing, Homelessness and Fair Work", "Transport and Environment")]   # these go back as far as Full Council. The same six are in app.js
MERGE_MS = 3000                     # one speech is often split by a caption; join gaps this small
NAME = "Edinburgh Council Meetings"
COUNCIL = {"@type": "GovernmentOrganization", "name": "City of Edinburgh Council", "url": "https://www.edinburgh.gov.uk/"}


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


# ---- what the site shows: data/ with static/corrections.json applied. Everything that writes a page or a picture reads through these ----

def fixes(fresh=False):
    """The corrections, read once. fresh: again, after new meetings have been read."""
    if fresh or not hasattr(fixes, "kept"):
        c = fixes.kept = corrections.Corrections(load(STATIC / "corrections.json", []), person_key, minutes.place)
        if c.rows:
            people = {person_key(n): (re.sub(r"^(?:Cllr|Councillor)\.? ", "", n), r) for f in (DATA / "meetings").glob("*.json") for n, r in load(f, {})["people"] if is_member(n) and not elsewhere(r)}
            people |= {k: (p["name"], p["party"]) for k, p in councillors_ever().items()}
            c.known, c.parties = {k: n for k, (n, _) in people.items()}, {k: r for k, (_, r) in people.items()}
        c.renamed = load(DATA / "renamed.json", {})
        c.known |= {person_key(old): new for old, new in c.renamed.items()}
    return fixes.kept


def renames(before, now):
    """{old name: new name} of every councillor the Council has renamed, kept for good so their earlier speeches and old address still lead to them. The Council's own number says it is the same person."""
    out, ids = load(DATA / "renamed.json", {}), {p["id"]: p["name"] for p in before.values() if p["id"]}
    for p in now.values():
        old, new = ids.get(p["id"], p["name"]), p["name"]
        if person_key(old) != person_key(new):
            out = {k: new if v == old else v for k, v in {**out, old: new}.items() if person_key(k) != person_key(new)}
            print("renamed:", old, "is now", new)
    return out


def keep(before, now):
    """The Council's new list, with anyone no longer on it kept as they were and marked with the day they left. Someone it has renamed is already there under their new name."""
    ids, today = {p["id"] for p in now.values()}, date.today().isoformat()
    return {**now, **{k: {**p, "left": p.get("left", today)} for k, p in before.items() if k not in now and not (p["id"] and p["id"] in ids)}}


def still_here(listed):
    return {k: p for k, p in listed.items() if "left" not in p}


def councillors_ever():
    """Everyone in data/councillors.json, those who have left included."""
    return fixes().roster(load(DATA / "councillors.json", {}))


def councillors_now():
    return still_here(councillors_ever())


def corrected(m):
    """(the meeting, {item: its minute}) for a saved meeting."""
    return fixes().meeting(m, load(DATA / "minutes" / f"{m['id']}.json", {}).get("items") or [])


def all_meetings():
    """Every saved meeting, newest first, with its decisions."""
    return [corrected(m) for m in sorted((load(p, {}) for p in (DATA / "meetings").glob("*.json")), key=lambda m: (m["when"], m["id"]), reverse=True)]


# ---- reading ----

def usual(title):
    """A few webcasts add to the committee's name: "(additional meeting)", or "Full Meeting Papers - " before it."""
    return next((c for c in EXECUTIVE if c in title), re.sub(r"^(City of Edinburgh Council) \(.*\)$", r"\1", title))


def library():
    """Every listed webcast, newest first."""
    page, out = fetch(CASTS + "webcasts").decode("utf-8", "replace"), {}
    for block in re.findall(r"<article.*?</article>", page, re.S):
        head = re.search(r'id="item_heading_(\d+)".*?<a[^>]*>(.*?)</a>', block, re.S)
        when = re.search(r"(\d{1,2})(?:st|nd|rd|th) (\w+) (\d{4}) at (\d{1,2}:\d\d[ap]m)", block)
        if head and when:
            d = datetime.strptime(" ".join(when.groups()), "%d %B %Y %I:%M%p")
            out[int(head[1])] = {"id": int(head[1]), "title": usual(clean(re.sub("<[^>]+>", "", head[2]))), "when": d.strftime("%Y-%m-%dT%H:%M")}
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
                "id": get("councillorid"),
                "name": re.sub(r"^(Councillor|Cllr) ", "", name), "party": get("politicalpartytitle"),
                "ward": re.sub(r"^Ward\s+\d+\s*-\s*", "", clean(clean(ward.findtext("wardtitle")))),
                "photo": photo if photo.startswith("https://democracy.edinburgh.gov.uk/") else ""}
    if len(out) < 50:                                # of 63 seats: a blank or partial list would show sitting councillors as former ones
        raise ValueError(f"only {len(out)} councillors listed")
    return out


def meeting(m):
    """One meeting's page: its streams, running order and who spoke when. None if there's no video yet."""
    page = fetch(f"{CASTS}webcast_interactive/{m['id']}").decode("utf-8", "replace")
    streams = sorted(set(re.findall(r'"(//[\w.-]+\.public-i\.tv/[^"\s]+\.m3u8)"', page)))
    hd = next((s for s in streams if "_hd.mp4/" in s), "")
    sd = next((s for s in streams if "_hd.mp4/" not in s), "")
    if not (hd or sd):
        return None
    try:
        seconds = stream_seconds("https:" + (hd or sd))
    except urllib.error.HTTPError as e:
        if e.code != 404:
            raise
        if not (hd and sd):                          # the page is still there but its video has gone, as for 31 August 2023
            return None
        hd, seconds = "", stream_seconds("https:" + sd)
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


def update(limit):
    try:
        roster = councillors()
        before = load(DATA / "councillors.json", {})
        if renamed := renames(before, roster):       # before the old names are overwritten
            write(DATA / "renamed.json", renamed)
        write(DATA / "councillors.json", keep(before, roster))
        portraits(roster)
    except Exception as e:
        print("councillor list not updated:", e, file=sys.stderr)
    today, soon = date.today().isoformat(), (date.today() - timedelta(days=3)).isoformat()
    done = 0
    try:
        listed = library()
    except Exception as e:                           # the rest still goes ahead; missing() says so at the end
        print("webcast list not read:", e, file=sys.stderr)
        return
    for m in listed:
        path = DATA / "meetings" / f"{m['id']}.json"
        if done >= limit or not (COUNCIL_SINCE if m["title"] in ("City of Edinburgh Council", *EXECUTIVE) else SINCE) <= m["when"][:10] <= today or (path.exists() and m["when"][:10] < soon):
            continue
        done += 1
        try:
            full = meeting(m)
            if full:
                write(path, full)
                pic = DATA / "pictures" / f"{m['id']}.jpg"
                if not pic.exists():
                    picture(corrected(full)[0], pic)
            print(m["id"], m["when"], m["title"], "" if full else "(no video yet)", flush=True)
        except Exception as e:
            print(m["id"], "failed:", e, file=sys.stderr)


def missing():
    """What the webcasts lack: recent meetings still not here after three days. Older ones aren't mentioned, so one lost video doesn't send an email every day."""
    first, last = ((date.today() - timedelta(days=n)).isoformat() for n in (10, 3))
    try:
        listed = library()
    except Exception as e:
        return [f"the webcast list couldn't be read: {e}"]
    if not listed:
        return ["the webcast list came back empty: the site may have changed"]
    return [f"{m['title']}, {m['when'][:10]}, has not been read: webcast {m['id']}" for m in listed
            if first <= m["when"][:10] <= last and not (DATA / "meetings" / f"{m['id']}.json").exists()]


def update_minutes(most=100):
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
            write(path, {"mid": mid, "asked": today.isoformat(), "items": minutes.read(fetch, mid) if mid and m["when"] >= SINCE else []})
        except Exception as e:
            failed += 1
            print("minutes", f.stem, "failed:", e, file=sys.stderr)
            if failed > 3:
                break


PROVOST = "https://www.edinburgh.gov.uk/lord-provost"
PAYMENTS = "https://www.edinburgh.gov.uk/downloads/download/13434/payments-to-elected-members"


def update_posts():
    """Reads every councillor's committees from the Council's committee service, longest-unread first in case it stops partway.
    Their Council pages say the same, but refuse GitHub's computers. Also who the Lord Provost is."""
    path, roster, today = DATA / "posts.json", still_here(load(DATA / "councillors.json", {})), date.today().isoformat()
    have = load(path, {"provost": "", "posts": {}})
    posts = {k: v for k, v in have["posts"].items() if k in roster}
    for key in sorted(roster, key=lambda k: posts.get(k, {}).get("asked", "")):
        try:
            rows = {minutes.text(c, "committeetitle"): minutes.text(c, "userrole") for c in
                    minutes.ask(fetch, "GetCommitteesByUser", lUserId=int(roster[key]["id"])).iter("committee") if minutes.text(c, "committeeexpired") != "True"}
            if "City of Edinburgh Council" not in rows:  # every councillor sits on it, so the reply wasn't read properly
                raise ValueError("no committees found")
            del rows["City of Edinburgh Council"]
            chairs = {t: role for t, role in rows.items() if role in ("Convener", "Vice-Convener", "Chair", "Vice-Chair")}
            posts[key] = {"asked": today, "chairs": [[role, t] for t, role in chairs.items()], "sits": [t for t in rows if t not in chairs]}
        except Exception as e:
            print("posts", key, "failed:", e, file=sys.stderr)
            if getattr(e, "code", 0) in (403, 429):     # turned away, so don't keep asking
                break
    provost = have["provost"]
    try:
        found = re.search(r"Councillor ([^<>.]{3,60}?) was elected as the \d+", clean(re.sub("<[^>]+>", " ", fetch(PROVOST).decode("utf-8", "replace"))))
        provost = person_key(found[1]) if found else provost
    except Exception as e:
        print("Lord Provost not checked:", e, file=sys.stderr)
    write(path, {"provost": provost, "posts": posts})


def full_names(text, whole):
    """The Council's "Councillor Burgess" or "Councillors Booth and Faccenda", with first names: whole is {surname: full name}. Unknown names stay as they are."""
    if not whole:
        return text
    plain = lambda s: s.lower().replace("’", "'")
    one = "|".join(sorted((re.escape(n).replace("'", "['’]") for n in whole), key=len, reverse=True))
    run = re.compile(rf"\b(?:Councillor|Cllr)(s?)\.? ((?:{one})\b(?:(?:, | and |, and )(?:{one})\b)*)", re.I)
    return run.sub(lambda m: f"Councillor{m[1]} " + re.sub(rf"\b(?:{one})\b", lambda n: whole[plain(n[0])], m[2], flags=re.I), text)


def side(party):
    """The group a councillor sits with."""
    return "Independent" if "independent" in party.lower() else "Scottish Labour" if "labour" in party.lower() else party


def leaders():
    """static/leaders.json, kept by hand as parties choose their own leaders. Leaves out anyone who has left the council or that party."""
    named, roster = load(STATIC / "leaders.json", {}), councillors_now()
    good = [person_key(n) for g, names in named["groups"].items() for n in names if side(roster.get(person_key(n), {}).get("party", "")) == g]
    return person_key(named["leader"]) if person_key(named["leader"]) in roster else "", good


def officers():
    """(Lord Provost, Depute Leader). The Lord Provost comes from the Council's page unless static/leaders.json says otherwise:
    {"was": who the page named, "now": who it is}, which stops once the page names someone new. The Depute Leader is only named by hand."""
    named, roster, auto = load(STATIC / "leaders.json", {}), councillors_now(), load(DATA / "posts.json", {}).get("provost", "")
    other, depute = named.get("provost"), person_key(named.get("depute", ""))
    provost = person_key(other["now"]) if other and person_key(other["was"]) == auto and person_key(other["now"]) in roster else auto
    return provost, depute if depute in roster else ""


def check_corrections():
    """Says which corrections no longer fit what the Council has published, by id only: this is read in a public log."""
    all_meetings()
    latest = latest_full_council()
    chosen_debates(latest)
    notice()
    fixes().intro()
    fixes().also()
    return fixes().wrong()


def depute_decided():
    """The latest meeting with a decision that seems to change the Depute Leader, by its webcast number, or 0."""
    said, change = re.compile(r"\b(?:depute|deputy) (?:council )?leader\b", re.I), re.compile(r"appoint|elect|replac|resign|in place of", re.I)
    return max((int(f.stem) for f in (DATA / "minutes").glob("*.json") for it in load(f, {}).get("items", []) for t in it.get("text", []) if said.search(t) and change.search(t)), default=0)


def check_leaders():
    """Says when static/leaders.json needs a look: someone has moved on, or the Council has put out a newer list to compare it with."""
    named, posts, wrong = load(STATIC / "leaders.json", {}), load(DATA / "posts.json", {}).get("posts", {}), []
    leader, good = leaders()
    wrong += [f"{n} has left the council or the {g} group" for g, names in named["groups"].items() for n in names if person_key(n) not in good]
    if posts and ["Convener", "Policy and Sustainability Committee"] not in posts.get(leader, {}).get("chairs", []):
        wrong.append(f"{named['leader']} no longer chairs Policy and Sustainability, as the Council Leader does")
    old = (date.today() - timedelta(days=14)).isoformat()
    if late := [k for k in still_here(load(DATA / "councillors.json", {})) if posts.get(k, {}).get("asked", "") < old]:
        wrong.append(f"committees not read for two weeks, for {len(late)} councillors: look for “posts” in the daily job's log")
    provost, depute = officers()
    if named.get("provost") and provost != person_key(named["provost"]["now"]):
        wrong.append("the Council’s page now names someone else as Lord Provost, or the councillor named here has left")
    if named.get("depute") and not depute:
        wrong.append(f"{named['depute']} has left the council")
    if (met := depute_decided()) > named["compared"].get("depute", 0):     # once checked, put the meeting's number there
        wrong.append(f"a decision at meeting {met} may change the Depute Leader")
    papers = [int(u.rsplit("=", 1)[1]) for f in (DATA / "meetings").glob("*.json") for it in load(f, {})["items"]
              if re.search(r"review of appointments to committees", it["text"], re.I) for t, u in it["papers"] if "Appendices" in t and re.search(r"=\d+$", u)]
    if max(papers, default=0) > named["compared"]["appointments"]:
        wrong.append(f"new appointments report: https://democracy.edinburgh.gov.uk/mgConvert2PDF.aspx?ID={max(papers)}")
    try:
        files = [int(n) for n in re.findall(r"/downloads/file/(\d+)/payments-to-councillors", fetch(PAYMENTS).decode("utf-8", "replace"))]
        if not files or files[0] != named["compared"]["payments"]:     # newest first
            wrong.append(f"new list of payments to councillors: {PAYMENTS}")
    except Exception as e:
        print("payments not checked:", e, file=sys.stderr)
    try:
        councillors()
    except Exception as e:
        wrong.append(f"the Council's list of councillors couldn't be used, so the last good one was kept: {e}")
    ids, late = check_corrections(), missing()
    if wrong or ids or late:
        sys.exit("\n".join((["Check these meetings:\n  " + "\n  ".join(late)] if late else []) + (["Check static/leaders.json, or what is named here:\n  " + "\n  ".join(wrong)] if wrong else []) + (["Check these corrections: " + ", ".join(ids)] if ids else [])))
    print("Leaders are up to date with the Council's lists, and every correction still fits.")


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


def subject(text):
    """An item's subject, without its number, who moved it or which committee sent it. The same rule as parts() in app.js."""
    title = re.sub(r"^(?:\d+\s*(?:[a-z]{1,2}|[^\w\s(])\)\s*|\d+(?:\.\d+)*\.?\s+)", "", text, flags=re.I)
    if m := re.match(r"(?:(?:emergency )?motion )?by (?:the )?(?:councillor|cllr|lord provost).*?(?:\s+[-–—]\s*|\s*[–—]\s*|-\s+)(.+)$", title, re.I):
        title = m[1]
    if (m := re.match(r"(.*?)\s*[-–—]\s*(?:referral from|response to (?:a )?motions?|motion by|report by|application (?:no|for)\b)\b.*$", title, re.I)) and m[1].strip():
        title = m[1].strip()
    return "Questions to the Council Leader" if re.match(r"leader.?s report", title, re.I) else title


# plainer names for the Council's standing items, the same as in app.js
HEADINGS = {"minutes?": "Minutes of earlier meetings", "order of business": "Running order", 
            "business bulletin": "News and updates", "rolling actions(?: log)?": "Progress on earlier decisions", "(?:forward )?work programme": "Reports due at later meetings", "motions": "Councillors’ proposals",
            "referral reports": "Reports from other committees", "including any notices of motion.*": "Urgent items", "resolution to consider in private": "What to discuss in private", "appointment of convener": "Choosing a chair"}


def heading(text):
    """What a page calls an item: subject() in plainer words. subject() itself still decides what is routine, and web addresses."""
    title = subject(text)
    return next((new for old, new in HEADINGS.items() if re.fullmatch(old + r"\.?", title.strip(), re.I)), title)


def conveners(m):
    """Which of a meeting's people is its convener, as the Council names them: the Lord Provost at Full Council. Nobody where it names none, such as
    the planning panels, which appoint one each time: a guess would hide someone who took part."""
    if m["title"] in ("City of Edinburgh Council", "Full Council"):
        named = {officers()[0]}
    else:
        named = {k for k, p in load(DATA / "posts.json", {}).get("posts", {}).items() for role, c in p["chairs"] if c == m["title"] and role in ("Convener", "Chair")}
    return {i for i, (name, _) in enumerate(m["people"]) if person_key(name) in named}


def debates(m, roster, most=5):
    """A meeting's main debates, for the front page or its committee's (four there), by rule rather than taste: the longest. Each is pictured with, and
    names first, the longest speech from a councillor not already pictured, or from anyone if all have been. The convener is left out."""
    items = joined(m["items"], anywhere=True)
    member = {i for i, (name, role) in enumerate(m["people"]) if person_key(name) in roster or (is_member(name) and not elsewhere(role))}
    chair = conveners(m)
    spoken = lambda i: sum(d for p, _, d in items[i]["sp"] if p in member)
    out, used = [], set()
    for i in sorted(range(len(items)), key=spoken, reverse=True):
        if len(out) == most:
            break
        if ROUTINE.match(re.sub(r"^\d+(?:\.\d+)*\.?\s*(?:[a-z]{1,2}\))?\s*", "", items[i]["text"], flags=re.I)):
            continue
        long = [sp for sp in items[i]["sp"] if sp[0] in member - chair and sp[2] >= 60]
        lead = max(long, key=lambda sp: (sp[0] not in used, sp[2]), default=None)
        if lead:
            used.add(lead[0])
            best = {}
            for sp in items[i]["sp"]:                # each councillor's longest speech here
                if sp[0] in member - chair and sp[2] >= 10 and sp[2] > best.get(sp[0], (0, 0, 0))[2]:
                    best[sp[0]] = sp
            out.append((i, lead, sorted(best.values(), key=lambda sp: (sp[0] != lead[0], -sp[2]))[:5]))
    # the Leader's report is nearly always the longest: it goes last, so one person doesn't always top the page
    return sorted(out, key=lambda x: bool(re.search(r"leader.?s report", items[x[0]]["text"], re.I)))


def latest_full_council():
    found = [m for p in (DATA / "meetings").glob("*.json") if (m := load(p, {})).get("title") == "City of Edinburgh Council" and any(it["sp"] for it in m["items"])]
    return corrected(max(found, key=lambda m: m["when"]))[0] if found else None


def latest_meetings():
    """Each committee's latest meeting, which leads its page. Full Council is on the front page instead."""
    latest = {}
    for m, _ in all_meetings():
        if m["title"] != "City of Edinburgh Council":
            latest[m["title"]] = max(latest.get(m["title"], m), m, key=lambda x: (x["when"], x["id"]))
    return latest


def notice():
    """The notice across the top of the front page, or ""."""
    return fixes().notice(date.today().isoformat())


def chosen_page(top):
    """The front page's correction, or None for the usual page."""
    return fixes().front(top["id"], date.today().isoformat()) if top else None


def chosen_debates(top):
    """The front page's debates picked by hand, all from one meeting, as [(meeting, item, lead speech, speeches, what was picked)], or None for the usual ones.
    One that can't be found gives its place to that meeting's next longest."""
    pick = chosen_page(top)
    if not pick:
        return None
    raw = load(DATA / "meetings" / f"{pick['debates'][0]['meeting']}.json", None)
    if not raw:
        fixes().says(pick, "missing")
        return None
    m, roster, out, used, taken = corrected(raw)[0], councillors_now(), [], set(), set()
    items = joined(m["items"], anywhere=True)
    for d in pick["debates"]:
        i = next((i for i, it in enumerate(items) if it["text"] == d["item"]), None)
        best = longest(m, items[i], roster) if i is not None else {}
        asked = [person_key(n) for n in d.get("speakers", [])]
        if not best or any(k not in best for k in asked):
            fixes().says(pick, "missing")
        if best:
            rest = sorted(best, key=lambda k: -best[k][2])
            lead = next((k for k in rest if k not in used), rest[0])
            order = [k for k in asked if k in best] or [lead, *(k for k in rest if k != lead)]
            used.add(order[0])
            taken.add(i)
            out.append((m, i, best[order[0]], [best[k] for k in order[:5]], d))
    out += [(m, i, lead, best, {}) for i, lead, best in debates(m, roster) if i not in taken]
    return out[:5] or None


def longest(m, it, roster):
    """{councillor: their longest speech on an item}, without the convener."""
    member = {i for i, (name, role) in enumerate(m["people"]) if person_key(name) in roster or (is_member(name) and not elsewhere(role))}
    chair, best = conveners(m), {}
    for sp in it["sp"]:
        key = person_key(m["people"][sp[0]][0])
        if sp[0] in member - chair and sp[2] >= 10 and sp[2] > best.get(key, (0, 0, 0))[2]:
            best[key] = sp
    return best


def main_debates(m, whole, roster):
    """The Full Council debates that get a page of their own, as [(name, end of the address, item, who spoke, most first)]. whole is the meeting as the pages have it."""
    member = {i for i, w in enumerate(m["people"]) if person_key(w[0]) in roster or (is_member(w[0]) and not elsewhere(w[1]))}
    found = []
    for it in joined(whole["items"], anywhere=True):
        topic, by = subject(it["text"]), Counter()
        for p, _, d in it["sp"]:
            if p in member:
                by[p] += d
        if ROUTINE.match(topic) or "council leader" in topic.lower() or sum(by.values()) < 600 or sum(d >= 10 for d in by.values()) < 3:
            continue
        found.append((brief(topic), slug(brief(topic).lower()), played(it, member), [p for p, d in by.most_common() if d >= 10]))
    return found


def played(it, member):
    """A debate as its own page plays it. The meeting may leave it for other business: gaps over five minutes are skipped, and a stray minute filed far from the rest is dropped.
    skips are those gaps, roll the speeches [from, to) that are only a vote: councillors answering their names, or, when they vote by button, the clerk alone announcing it and the result."""
    parts = []
    for x in sorted(it["sp"], key=lambda x: x[1]):
        if not parts or x[1] - max(s + d for _, s, d in parts[-1]) > 300:
            parts.append([])
        parts[-1].append(x)
    parts = [b for b in parts if sum(d for _, _, d in b) >= 60] or parts
    sp, spans, roll, i = [x for b in parts for x in b], [[b[0][1], max(s + d for _, s, d in b)] for b in parts], [], 0
    while i < len(sp):
        j, names = i, set()
        while j < len(sp) and (sp[j][0] not in member or sp[j][2] <= 3):
            names |= {sp[j][0]} & member
            j += 1
        if len(names) >= 8:                          # starts where the clerk announced it, just before the first name
            roll.append([next((k for k in range(i, max(i - 4, -1), -1) if sp[k][0] not in member and sp[k][2] >= 15), i), j])
        else:
            j = i
            while j < len(sp) and sp[j][0] == sp[i][0] not in member and sp[j][2] <= 90:
                j += 1
            if j - i >= 2:                           # the minutes record a vote each time the clerk speaks more than once in a row
                roll.append([i, j])
        i = max(j, i + 1)
    return {**it, "sp": sp, "end": spans[-1][1], "length": sum(d for _, _, d in sp), "skips": [[a[1], b[0]] for a, b in zip(spans, spans[1:])], "roll": roll}


def front_pictures():
    """Stills of who leads each main debate, for the front page and each committee's. Only the front page's first is shown large."""
    top, roster = latest_full_council(), councillors_now()
    if not top or not shutil.which("ffmpeg"):
        return
    usual, keep = [], set()
    for m in [top, *latest_meetings().values()]:
        usual += [(m, lead, n if m is top else 1) for n, (_, lead, _) in enumerate(debates(m, roster, 5 if m is top else 4))]
    for m, lead, n in [(m, lead, n) for n, (m, _, lead, _, _) in enumerate(chosen_debates(top) or [])] + usual:   # the usual ones stay ready for when a choice ends
        path = DATA / "front" / f"{m['id']}-{lead[1]}.jpg"
        keep.add(path.name)
        if not path.exists():
            try:
                picture(m, path, lead, 640 if n else 1100)
            except Exception as e:
                print("front picture failed:", e, file=sys.stderr)
    for old in (DATA / "front").glob("*.jpg"):       # only what those pages use
        if old.name not in keep:
            old.unlink()


# ---- pictures for shared links ----

CARD = """<!DOCTYPE html><meta charset="utf-8"><style>
body { margin: 0; width: 1200px; height: 630px; overflow: hidden; background: #6b1d31; color: #fff; font: 700 100px/1.06 Inter, sans-serif; letter-spacing: -.02em; }
h1 { position: absolute; margin: 0; font: inherit; text-wrap: balance; }
img, svg, i, b { position: absolute; }
.map { fill: #7d2a40; stroke: #4c1121; stroke-width: 6; }
.face { left: 72px; top: 155px; width: 290px; height: 320px; object-fit: cover; border-radius: 14px; }
.still { right: 0; top: 0; width: 640px; height: 630px; object-fit: cover; }
.still + i { right: 0; top: 0; width: 642px; height: 630px; background: linear-gradient(90deg, #6b1d31, #6b1d3100 38%); }
.tag { left: 56px; top: 52px; padding: 13px 22px; border-radius: 8px; background: #ffd35c; color: #4c1121; font-size: 32px; line-height: 1.1; letter-spacing: 0; }
small { display: block; margin-top: 22px; color: #ffd35c; font-size: 40px; letter-spacing: 0; }
.play { right: 48px; bottom: 48px; width: 112px; }
</style>BODY<script>
const h = document.querySelector("h1");              // the largest size that fits
if (h) for (let n = +h.dataset.size; n > 36 && (h.scrollWidth > h.clientWidth || h.offsetHeight > h.dataset.tall); n -= 2) h.style.fontSize = n + "px";
if (h) h.style.top = h.dataset.middle - h.offsetHeight / 2 + "px";
</script>"""
PLAY = '<svg class="play" viewBox="0 0 100 100"><circle cx="50" cy="50" r="50" fill="#ffd35c"/><path d="M40 28L74 50L40 72z" fill="#4c1121"/></svg>'


def browser():
    mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    return shutil.which("google-chrome") or shutil.which("chromium") or (mac if Path(mac).exists() else None)


def draw(body, path, pictures={}):
    """One 1200 by 630 picture, drawn by a browser from a scrap of HTML."""
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
        d = Path(d)
        for name, source in pictures.items():
            shutil.copy(source, d / name)
        (d / "card.html").write_text(CARD.replace("BODY", body), "utf-8")
        subprocess.run([browser(), "--headless=new", f"--user-data-dir={d / 'profile'}", "--hide-scrollbars", "--force-device-scale-factor=1", "--window-size=1200,630",
                        f"--screenshot={d / 'card.png'}", (d / "card.html").as_uri()], check=True, timeout=60, capture_output=True)
        path.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(d / "card.png"), "-vf", "crop=1200:630:0:0", "-q:v", "4", "-map_metadata", "-1", str(path)], check=True, timeout=60)


def brief(title):
    """A topic short enough for a shared link: a planning application becomes its address."""
    title = re.sub(r"^(?:[a-z]\)\s*|petitions? for consideration\s*[-–—:]\s*|TRO[-/\w]*\s*[-–—]\s*(?:objection report,\s*)?)", "", title, flags=re.I)
    title = title[:1].upper() + title[1:]
    if place := re.match(r"(.+?),(?: New Town,)?\s*Edinburgh\s*(?:$|[(,]|[-–—] )", title):
        title = place[1]
    elif re.search(r"\bEH\d|application n(?:o|umber)\b", title, re.I):
        title = re.split(r",\s*Edinburgh\b|\s+\(|\s+[-–—]\s+(?=[A-Z][a-z])", title)[0]
    elif len(title) > 60:
        for mark in (r"\s+/\s+", r":\s+", r"\s+[-–—]\s+"):
            first = re.split(mark, title)[0]
            if first != title and len(first.split()) >= 3:
                title = first
                break
    return textwrap.shorten(title, 90, placeholder="…")


def topics(m, roster):
    """What councillors spoke about longest, by rule: [topic, their longest speech on it], without routine business or the Leader's questions."""
    member, out = {i for i, (name, role) in enumerate(m["people"]) if person_key(name) in roster or (is_member(name) and not elsewhere(role))}, {}
    for it in joined(m["items"], anywhere=True):
        name, said = subject(it["text"]), [sp for sp in it["sp"] if sp[0] in member and sp[2] >= 10]
        if said and not ROUTINE.match(name) and not re.match(r"questions to the council leader|including any notices|.*rolling actions|(?:[a-z]\)\s*)?late reports", name, re.I):
            out.setdefault(brief(name), []).extend(said)
    total = lambda t: sum(sp[2] for sp in out[t])
    return [[t, max(out[t], key=lambda sp: sp[2])] for t in sorted(out, key=total, reverse=True) if total(t) >= 60]


def cards(only=None):
    """The pictures shown with shared links: the site's own, one for each councillor, and one for each meeting."""
    if not browser() or not shutil.which("ffmpeg"):
        return
    size, _, wards = (load(STATIC / "wards.json", {})[k] for k in ("size", "credit", "wards"))
    area = lambda style, mine="": f'<svg class="map" viewBox="0 0 {size[0]} {size[1]}" style="{style}">' + "".join(f'<path d="{w[1]}" fill="{"#ffd35c" if slug(w[0].lower()) == mine else "#7d2a40"}"/>' for w in wards) + "</svg>"
    roster, jobs = councillors_now(), {}
    jobs["home.jpg"] = lambda path: draw(area("height:590px;top:20px;right:-250px") + '<h1 data-size="88" data-tall="560" data-middle="315" style="font-size:88px;left:64px;width:700px">Watch what Edinburgh’s councillors said</h1>', path)
    for key, p in roster.items():
        face = DATA / "portraits" / f"{slug(p.get('file', key))}.jpg"
        if face.exists():
            jobs[f"{slug(key)}.jpg"] = lambda path, p=p, face=face: draw('<img class="face" src="face.jpg">' + area("left:470px;top:30px;width:690px;height:570px", slug(p["ward"].lower())), path, {"face.jpg": face})
    for m, _ in all_meetings():
        def meeting_card(path, m=m):                 # its name, not a topic: a link to any debate or speech shows this too
            said, day = topics(m, roster), datetime.fromisoformat(m["when"])
            name = "Full Council" if m["title"] == "City of Edinburgh Council" else m["title"]
            mine = [sp for it in m["items"] for sp in it["sp"] if person_key(m["people"][sp[0]][0]) in roster]
            speech = said[0][1] if said else max(mine, key=lambda sp: sp[2], default=None)
            with tempfile.TemporaryDirectory() as d:
                still = Path(d) / "still.jpg"
                picture(m, still, speech, 1120)
                draw('<img class="still" src="still.jpg"><i></i>' + PLAY + '<b class="tag">Edinburgh Council</b>'
                     f'<h1 data-size="88" data-tall="400" data-middle="345" style="left:56px;width:540px">{html.escape(name).replace("Sub-", "Sub&#8209;")}<small>{day.day} {day:%B %Y}</small></h1>', path, {"still.jpg": still})
        jobs[f"{m['id']}.jpg"] = meeting_card
    for name, job in jobs.items():
        path = DATA / "cards" / name
        if path.exists() or (only and not only(name)):
            continue
        try:
            job(path)
        except Exception as e:
            print("card", name, "failed:", e, file=sys.stderr)
    for old in (DATA / "cards").glob("*.jpg"):
        if old.name not in jobs:
            old.unlink()


def headed(title):
    """A page's title for search results, which show about 60 letters: a long one gets a shorter ending."""
    return f"{title} | {NAME}" if len(title) + len(NAME) <= 62 else title if "Edinburgh" in title else f"{title} | Edinburgh"


def about_meeting(name, when, subjects):
    """What search results say under a meeting: as many of its main subjects as fit in about 155 letters."""
    start, out = f"Watch the {name} meeting of {when}", ""
    for n in range(1, len(subjects) + 1):
        longer = f"{start}, including {'; '.join(subjects[:n])}."
        if len(longer) > 155:
            break
        out = longer
    return out or f"{start}."


def film(m, name, about, here, picture):
    """The meeting's video as search engines read it, with a clip for each item councillors spoke on."""
    items, clips = joined(m["items"]), {}
    for it, after in zip(items, items[1:] + [{"s": m["secs"]}]):
        if it["sp"] and after["s"] - it["s"] >= 30 and not ROUTINE.match(subject(it["text"])):
            clips.setdefault(it["s"], {"@type": "Clip", "name": brief(subject(it["text"])), "startOffset": it["s"], "endOffset": after["s"], "url": f"{here}?t={it['s']}"})
    return {"@type": "VideoObject", "name": name, "description": about, "url": here, **({"thumbnailUrl": picture} if picture else {}),
            "uploadDate": datetime.fromisoformat(m["when"]).replace(tzinfo=ZoneInfo("Europe/London")).isoformat(), "duration": f"PT{m['secs']}S",
            "contentUrl": re.sub(r"/chunklist\.m3u8$", "", (m["hd"] or m["sd"]).replace("vod-edge-01", "dl-edge-01")),    # the whole file, as in app.js
            "publisher": COUNCIL, **({"hasPart": list(clips.values())} if clips else {})}


def decided(d, surnames):
    """A decision for the page: the minute's words and votes untouched, with whose proposal it says was approved, what was first proposed and each amendment to it."""
    won, moved, name = minutes.outcome(d["text"]), d.get("moved") or [], lambda by: full_names(by, surnames)
    first = moved[0] if moved else None
    if won and first and won["what"] == "motion" and won["by"].split()[-1] != first["by"].split()[-1]:
        first = {**first, "by": won["by"]} if len(moved) == 1 else first if first["name"] == "original" else None   # the Lord Provost moves some motions on others' behalf
    if first and re.match(r"To approve the (?:adjusted )?motion\b", first["text"][0], re.I):
        first = None                                 # says nothing of what the motion was
    tidy = lambda p: {**p, "by": name(p["by"])}
    return {**{k: d[k] for k in ("text", "votes", "url", "line") if k in d}, **({"won": {**won, "by": name(won["by"])}} if won else {}), **({"moved": [tidy(first), *map(tidy, moved[1:])]} if first else {})}


def record(m, placed, others=()):
    """Every decision the minutes give for this meeting, in the minutes' own words, with how each side voted. others: those on no item, after the rest."""
    esc, out = lambda s: html.escape(str(s), quote=True), []
    every = [(it["text"], d) for it in joined(m["items"], anywhere=True) if (d := placed.get(it["text"]))] + [(d["title"], d) for d in others]
    for text, d in every:
        votes = ["".join(f"<p>{esc(r['side'])}: {r['n']}{esc(' (' + r['names'] + ')') if r['names'] else ''}</p>" for r in rows) for rows in d["votes"]]
        out.append(f"<h3>{esc(heading(text))}</h3>" + "".join(f"<p>{esc(t)}</p>" for t in d["text"]) + "".join(f"<p><b>Vote{f' {n}' if len(votes) > 1 else ''}</b></p>{v}" for n, v in enumerate(votes, 1))
                   + (f'<p><a href="{esc(d["url"])}">The Council’s official minutes</a></p>' if d["url"] else ""))
    return f'<details class="record fold{" loose" if others else ""}"><summary><h2>All decisions{" and votes" if any(d["votes"] for _, d in every) else ""}</h2></summary>{"".join(out)}</details>' if out else ""


def forward(old, new):
    """A page at an old address that goes straight to the new one, at the same moment in the video. Does nothing if the old address is in use."""
    if (SITE / old).exists() or not (SITE / new).exists():
        return
    to = "../" * len(Path(old).parts) + new + "/"
    write(SITE / old / "index.html", f'<!DOCTYPE html><html lang="en-GB"><meta charset="utf-8"><meta name="robots" content="noindex"><title>{NAME}</title><link rel="canonical" href="{to}">'
          f'<script>location.replace("{to}" + location.search + location.hash)</script><noscript><meta http-equiv="refresh" content="0; url={to}"></noscript><p><a href="{to}">This page has moved</a></p></html>\n')


def forwards(paths, surnames):
    """Old links keep working when the Council renames a councillor, or a correction changes one's name or the title of a debate with its own page. Kept for as long as the correction is in the file."""
    for c in fixes().of("councillor"):
        if "name" in c["now"]:
            forward(f"councillors/{slug(person_key(c['was']['name']))}", f"councillors/{slug(person_key(c['now']['name']))}")
    for old, new in fixes().renamed.items():
        forward(f"councillors/{slug(person_key(old))}", f"councillors/{slug(person_key(new))}")
    for c in fixes().of("item"):
        if "title" in c and c["meeting"] in paths:
            meeting, end = f"meetings/{paths[c['meeting']]}", lambda t: slug(brief(subject(full_names(t, surnames))).lower())
            if end(c["was"]):
                forward(f"{meeting}/{end(c['was'])}", f"{meeting}/{end(c['title'])}")


def same_subject(meetings, paths, found_in, surnames, roster, person):
    """static/subjects.json, kept by hand as a rule would join debates that only sound alike: {a debate's page: its subject and the other times it came up, newest first}.
    Each is a meeting's address and the end its debate's own page has or would have. One too short for a page is linked to at its moment in the meeting."""
    by_path, out = {paths[m["id"]]: m for m in meetings}, {}
    for group in load(STATIC / "subjects.json", []):
        times = []
        for place in group["debates"]:
            path, _, end = place.partition("/")
            m = by_path.get(path)
            it = next((it for it in joined(m["items"], anywhere=True) if it["sp"] and slug(brief(subject(full_names(it["text"], surnames))).lower()) == end), None) if m else None
            if not it:
                print(f"static/subjects.json: nothing at {place}")
                continue
            own = any(e == end for _, e, _, _ in found_in.get(m["id"], []))
            best = longest(m, it, roster)
            times.append({"place": place, "title": m["title"], "when": m["when"], "path": f"{place}/" if own else f"{path}/#t={it['s']}", "who": [person(k) for k in sorted(best, key=lambda k: -best[k][2])[:4]]})
        times.sort(key=lambda x: x["when"], reverse=True)
        for x in times:
            if rest := [{k: v for k, v in y.items() if k != "place"} for y in times if y is not x]:
                out[x["place"]] = {"about": group["about"], "same": rest}
    return out


def pages(address):
    esc = lambda s: html.escape(str(s), quote=True)
    if SITE.exists():
        shutil.rmtree(SITE)
    shutil.copytree(STATIC, SITE, ignore=shutil.ignore_patterns("page.html", "leaders.json", "corrections.json", "subjects.json", ".DS_Store"))
    shell = (STATIC / "page.html").read_text("utf-8")

    places = []                                      # every page's address, for the sitemap

    def page(path, kind, title, about, root, image="", ident="", text="", share=None, facts=(), trail=(), changed=""):
        """share is the title and line under a shared link's picture; text is what search engines and people without JavaScript read; app.js replaces it with the full page.
        facts and trail (the pages above this one) are the same things as structured data; changed is the day it last did."""
        place = "" if path == "." else f"{path}/"
        extra = f'<meta property="og:image" content="{esc(address + image)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image">' if address and image else ""
        if address and kind != "missing":            # no og:url: some apps would share it and lose a speech's #t=. app.js takes the canonical link away once a time is chosen
            places.append((address + place, changed))
            extra = f'<link rel="canonical" href="{esc(address + place)}">' + extra
            steps = [*trail, (title.split(" | ")[0], place)]
            crumbs = [{"@type": "BreadcrumbList", "itemListElement": [{"@type": "ListItem", "position": n, "name": name, "item": address + to} for n, (name, to) in enumerate(steps, 1)]}] if trail else []
            if graph := [*facts, *crumbs]:
                extra += '<script type="application/ld+json">' + json.dumps({"@context": "https://schema.org", "@graph": graph}, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c") + "</script>"
        out = shell
        for k, v in {"KIND": kind, "TITLE": title, "ABOUT": about, "ROOT": root, "ID": ident, "SHARE": (share or [title])[0], "LINE": share[1] if share else about}.items():
            out = out.replace("{{" + k + "}}", esc(v))
        write(SITE / path / "index.html", out.replace("{{EXTRA}}", extra).replace("{{TEXT}}", f'<div class="text">{text}</div>' if text else ""))

    link = lambda where, words: f'<a href="{esc(where)}">{esc(words)}</a>'
    listed = lambda rows: "<ul>" + "".join(f"<li>{r}</li>" for r in rows) + "</ul>"
    date = lambda when: f"{(d := datetime.fromisoformat(when)).day} {d:%B %Y}"

    ever, seen = councillors_ever(), {}
    roster = still_here(ever)
    every = all_meetings()
    meetings, minuted = [m for m, _ in every], {m["id"]: d for m, d in every}
    saved_as = {slug(k): slug(p.get("file", k)) for k, p in ever.items()}      # a corrected name keeps its portrait
    portrait = lambda s: DATA / "portraits" / f"{saved_as.get(s, s)}.jpg"
    index, order, planning = [], [], load(DATA / "planning.json", {})
    paths, ready, found_in = {}, [], {}
    for m in sorted(meetings, key=lambda m: (m["when"], m["id"])):   # the date and committee; a clash adds the start time
        name = "Full Council" if m["title"] == "City of Edinburgh Council" else m["title"]
        path = f"{m['when'][:10]}-{slug(name.lower())}"
        for more in (m["when"][11:16].replace(":", ""), m["id"]):
            path = f"{path}-{more}" if path in paths.values() else path
        paths[m["id"]] = path
    surnames = {}                                    # only those that one councillor has
    for name in {p["name"] for p in roster.values()} | {re.sub(r"^(?:Cllr|Councillor)\.? ", "", n) for m in meetings for n, r in m["people"] if is_member(n) and not elsewhere(r) and person_key(n) not in roster}:
        first, _, rest = name.partition(" ")
        for last in {rest.lower().replace("’", "'"), name.split()[-1].lower().replace("’", "'"), name.split()[-1].split("-")[-1].lower().replace("’", "'")} if rest else ():   # some had one surname, and now have two
            surnames.setdefault(last, set()).add(name)
    for old, new in fixes().renamed.items():
        surnames.setdefault(old.split()[-1].lower().replace("’", "'"), set()).add(new)
    surnames = {k: v.pop() for k, v in surnames.items() if len(v) == 1} | fixes().surnames()
    for m in meetings:
        full = m["title"] == "City of Edinburgh Council"
        m["title"] = "Full Council" if full else m["title"]   # what the pages call it; data/ keeps the Council's name
        who = []
        for name, role in m["people"]:
            key = person_key(name)
            if key in roster or (is_member(name) and not elsewhere(role)):
                if key not in seen:
                    r = ever.get(key, {})
                    seen[key] = {"slug": slug(key), "name": r.get("name") or re.sub(r"^(?:Cllr|Councillor)\.? ", "", name),
                                 "party": r.get("party") or role, "ward": r.get("ward", ""), "photo": r.get("photo", ""), "now": int(key in roster), **({"left": r["left"]} if r.get("left") else {})}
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
            rows.append([full_names(it["text"], surnames), it["s"], [t[:3] for t in by.values() if t[2] >= 10]])
        index.append({"id": m["id"], "path": paths[m["id"]], "title": m["title"], "when": m["when"], "secs": m["secs"], "items": rows})
        pic = DATA / "pictures" / f"{m['id']}.jpg"
        has = pic.exists()
        index[-1]["pic"] = int(has)
        out = {**m, "pic": int(has), "who": [seen[order[w]]["slug"] if w >= 0 else "" for w in who]}
        out["people"] = [[re.sub(r"^Cllr\.? ", "Councillor ", n), r] for n, r in m["people"]]
        out["faces"] = sorted({w for w in out["who"] if w and portrait(w).exists()})
        placed = minuted[m["id"]]
        plan = lambda text: next(([r, planning[r]] for r in PLAN.findall(text) if planning.get(r)), None)
        out["items"] = [{**it, **({"plan": p} if (p := plan(it["text"])) else {}), **({"decided": decided(d, surnames)} if (d := placed.get(it["text"])) else {})}
                        for it in joined(m["items"])]
        for it in out["items"]:
            it["text"] = full_names(it["text"], surnames)
            if d := it.get("decided"):               # whose portrait goes by each proposal: "" for a councillor without one, nobody else
                keys = {p["by"]: person_key(p["by"]) for p in [*d.get("moved", []), *([d["won"]] if d.get("won") else [])]}
                d["faces"] = {by: slug(k) if portrait(slug(k)).exists() else "" for by, k in keys.items() if k in roster or k in seen}
        here = SITE / "meetings" / paths[m["id"]]
        if not placed and (mid := load(DATA / "minutes" / f"{m['id']}.json", {}).get("mid")):
            out["council"] = f"https://democracy.edinburgh.gov.uk/ieListDocuments.aspx?MId={mid}"
        if full:                                     # main debates get a page of their own
            found = found_in[m["id"]] = main_debates(m, out, roster)
            own = {it["text"]: [end, it["sp"][0][1]] for _, end, it, _ in found}
            for row in rows:                         # so that links from elsewhere open it: its address, and where it starts
                row += [own[row[0]]] if row[0] in own else []
            out["items"] = [{**it, **({"page": own[it["text"]][0]} if it["text"] in own else {})} for it in out["items"]]
        write(here / "meeting.json", out)
        if has:
            shutil.copy(pic, here / "picture.jpg")
        lines = ["#EXTM3U"]                          # lets the player pick a quality to suit the connection
        for url, rate in ((m["sd"], 900000), (m["hd"], 2600000)):
            if url:
                lines += [f"#EXT-X-STREAM-INF:BANDWIDTH={rate}", url]
        write(here / "video.m3u8", "\n".join(lines) + "\n")
        day = datetime.fromisoformat(m["when"])
        ready.append((m, f"{day:%A} {day.day} {day:%B %Y}", rows, has, placed))
    for f in (DATA / "portraits").glob("*.jpg"):
        (SITE / "faces").mkdir(exist_ok=True)
        shutil.copy(f, SITE / "faces" / f.name)
    for new, old in saved_as.items():
        if new != old and portrait(new).exists():
            (SITE / "faces" / f"{old}.jpg").rename(SITE / "faces" / f"{new}.jpg")
    if (DATA / "cards").exists():
        shutil.copytree(DATA / "cards", SITE / "cards")
    card = lambda name: f"cards/{name}.jpg" if (SITE / "cards" / f"{name}.jpg").exists() else "cards/home.jpg" if (SITE / "cards" / "home.jpg").exists() else ""
    has_face = lambda s: int((SITE / "faces" / f"{s}.jpg").exists())
    people = [seen[k] for k in order]
    for p in people:
        p["photo"] = has_face(p["slug"])

    def shown(m, i, lead, best, asked):         # one main debate as the pages use it, with its still beside its meeting
        still = DATA / "front" / f"{m['id']}-{lead[1]}.jpg"
        if still.exists():
            shutil.copy(still, SITE / "meetings" / paths[m["id"]] / f"{lead[1]}.jpg")
        return {"item": i, "start": min(t for _, t, _ in joined(m["items"], anywhere=True)[i]["sp"]), "still": f"{lead[1]}.jpg" if still.exists() else "picture.jpg",
                "who": [[order.index(person_key(m["people"][p][0])), t, d] for p, t, d in best], **{k: asked[k] for k in ("title", "line") if k in asked}}

    front, top = None, latest_full_council()
    if top:
        picked, usual = chosen_debates(top), debates(top, roster)
        leads = [shown(*x) for x in picked or [(top, i, lead, best, {}) for i, lead, best in usual]]
        on, lasting = picked[0][0] if picked else top, fixes().intro()
        intro = lasting if on["title"] == top["title"] else chosen_page(top).get("intro")
        front = {"id": on["id"], "leads": leads, **({"intro": intro} if intro else {})} if leads else None
    note = notice()
    write(SITE / "index.json", {"people": people, "meetings": index, "front": front, **({"notice": note} if note else {}), "since": SINCE, "council": COUNCIL_SINCE,
                                "main": min((m["when"][:10] for m in meetings if m["title"] in EXECUTIVE), default=SINCE)})   # read newest first, so this is true while older ones are still being added
    for k, p in roster.items():                      # current councillors get a page even before they've spoken
        if k not in seen:
            people.append({"slug": slug(k), **p, "photo": has_face(slug(k)), "now": 1})
    also = fixes().also()                            # councillors, past or present, who are an MP or MSP
    write(SITE / "councillors.json", [{**p, **({"also": also[k]} if (k := person_key(p["name"])) in also else {})} for p in people])
    held, (leader, groups), (provost, depute) = load(DATA / "posts.json", {}), leaders(), officers()
    write(SITE / "posts.json", {"leader": slug(leader), "provost": slug(provost), **({"depute": slug(depute)} if depute else {}), "groups": [slug(k) for k in groups],
                                "posts": {slug(k): {"id": p.get("id", ""), **{x: held.get("posts", {}).get(p.get("file", k), {}).get(x, []) for x in ("chairs", "sits")}} for k, p in roster.items()}})
    related = same_subject(meetings, paths, found_in, surnames, roster, lambda k: {"name": seen[k]["name"], "slug": slug(k), "photo": has_face(slug(k))})
    spoke = {}                                       # each councillor's meetings, newest first
    latest = {}                                      # when each councillor's page last changed
    for m, when, rows, has, placed in ready:
        path, title = f"meetings/{paths[m['id']]}", f"{m['title']}, {date(m['when'])}"
        told = topics(m, roster)
        said = [(t, s, who) for t, s, who, *_ in rows if who and not ROUTINE.match(subject(t))]
        main = list(dict.fromkeys(subject(t) for t, _, _ in sorted(said, key=lambda r: -sum(d for _, _, d in r[2]))))[:3]
        items = [link(f"#t={s}", heading(t)) + (": " + ", ".join(link(f"../../councillors/{people[p]['slug']}/", people[p]["name"]) for p, _, _ in who) if who else "") for t, s, who, *_ in rows]
        for t, _, who in said:
            for p, s, _ in who:
                latest.setdefault(people[p]["slug"], m["when"][:10])
                spoke.setdefault(people[p]["slug"], {}).setdefault((path, title), []).append(link(f"../../{path}/#t={s}", heading(t)))
        if found := found_in.get(m["id"]):
            whole = load(SITE / path / "meeting.json", {})
            mid = load(DATA / "minutes" / f"{m['id']}.json", {}).get("mid")
            for name, end, it, spoken in found:
                there = f"{path}/{end}"
                dec = it.get("decided")
                others = [{"name": n, "path": e, "who": [{"slug": whole["who"][p], "name": re.sub(r"^(?:Cllr|Councillor)\.? ", "", m["people"][p][0])} for p in w[:4]]} for n, e, _, w in found if e != end]
                write(SITE / there / "meeting.json", {**whole, "debate": name, "others": others, "items": [it], "faces": sorted({*whole["faces"], *(p["slug"] for p in people if p["photo"] and p["name"] in it["text"])}), **related.get(there.removeprefix("meetings/"), {}),
                                                        **({"council": f"https://democracy.edinburgh.gov.uk/ieListDocuments.aspx?MId={mid}"} if mid and not dec else {})})
                shutil.copy(SITE / path / "video.m3u8", SITE / there / "video.m3u8")
                if has:
                    shutil.copy(SITE / path / "picture.jpg", SITE / there / "picture.jpg")
                who = listed(link(f"#t={max((sp for sp in it['sp'] if sp[0] == p), key=lambda sp: sp[2])[1]}", whole["people"][p][0]) + f", {esc(m['people'][p][1])}" for p in spoken)
                votes = "".join("<h3>Vote</h3>" + listed(f"{esc(r['side'])}: {r['n']}" for r in v) for v in dec["votes"]) if dec else ""
                page(there, "debate", f"{name}, Edinburgh Council, {date(m['when'])} | {NAME}", f"Watch Edinburgh councillors debate {name} at Full Council on {date(m['when'])}" + (", and see what was decided." if dec else "."), "../../../",
                     card(m["id"]), m["id"], f"<h1>{esc(name)}</h1><p>{link('../', title)}</p>" + (f"<h2>What was decided</h2>{''.join(f'<p>{esc(t)}</p>' for t in dec['text'])}{votes}" if dec else "") + f"<h2>Who spoke</h2>{who}",
                     (name, f"Edinburgh Full Council, {date(m['when'])}. {len(spoken)} councillors spoke."))
        about, here = about_meeting(m["title"], date(m["when"]), [brief(t) for t in main]), f"{address}{path}/"
        named = ("Edinburgh " if m["title"] == "Full Council" else "") + title
        picture_at = here + "picture.jpg" if has else address + card(m["id"]) if card(m["id"]) else ""
        read = load(DATA / "minutes" / f"{m['id']}.json", {}).get("asked", "") if placed else ""
        page(path, "meeting", headed(title), about, "../../",
             card(m["id"]), m["id"], f"<h1>{esc(m['title'])}</h1><p>{when}</p>" + (listed(items) if items else "") + record(m, placed, fixes().others[m["id"]]),
             (named, f"Debates include {' and '.join(t for t, _ in told[:2])}.".replace("….", "…") if told else f"Watch the meeting of {when}."),
             [film(m, named, about, here, picture_at)] if address else (), [(NAME, "")], max(m["when"][:10], read))
    for p in people:
        part = ", ".join(x for x in (p.get("ward"), p.get("party")) if x)
        post = also.get(person_key(p["name"]))
        text = f"<h1>{esc(p['name'])}</h1><p>{'' if p['now'] else 'Former councillor for ' if p['ward'] else 'Former councillor, '}{esc(part)}</p>" + (f"<p>{esc(p['name'])} is {'also' if person_key(p['name']) in roster else 'now'} {link(post[2], f'{post[0]} for {post[1]}')}.</p>" if post else "") + "".join(f"<h2>{link(f'../../{path}/', title)}</h2>{listed(said)}" for (path, title), said in list(spoke.get(p["slug"], {}).items())[:20])
        sitting, face = person_key(p["name"]) in roster, SITE / "faces" / f"{p['slug']}.jpg"
        role = "Edinburgh councillor" if sitting else "former Edinburgh councillor"
        person = {"@type": "Person", "name": p["name"], "url": f"{address}councillors/{p['slug']}/", **({"image": f"{address}faces/{p['slug']}.jpg"} if face.exists() else {}),
                  **({"jobTitle": f"Councillor for {p['ward']}" if p.get("ward") else "Councillor", "worksFor": COUNCIL} if sitting else {}),
                  **({"affiliation": {"@type": "Organization", "name": p["party"]}} if p.get("party") else {})}
        page(f"councillors/{p['slug']}", "councillor", headed(f"{p['name']}, {role}"),
             f"Watch what {p['name']}{f' ({part})' if part else ''} has said at City of Edinburgh Council meetings.", "../../", card(p["slug"]), p["slug"], text,
             (f"{p['name']}, {role}", f"{part}. Watch their speeches." if part else "Watch their speeches."),
             [{"@type": "ProfilePage", "mainEntity": person}], [(NAME, ""), ("Councillors", "councillors/")], latest.get(p["slug"], ""))
    page(".", "home", NAME, "Watch City of Edinburgh Council meetings and find what councillors said, by topic, councillor or committee.", "./", card("home"),
         share=(NAME, "Search any topic or councillor and go straight to the speech."),
         text=f"<h1>{NAME}</h1><p>Watch City of Edinburgh Council meetings and find what councillors said.</p>" + listed(link(f"meetings/{paths[m['id']]}/", f"{m['title']}, {date(m['when'])}") for m in meetings),
         facts=[{"@type": "WebSite", "name": NAME, "url": address}], changed=meetings[0]["when"][:10] if meetings else "")
    page("councillors", "councillors", f"Councillors | {NAME}", "Edinburgh's councillors by ward and party, who runs the council, and what each has said at meetings.", "../", card("home"),
         share=("Edinburgh’s councillors", "Find your councillors by ward or party, and watch what each has said."),
         text="<h1>Councillors</h1>" + listed(link(f"{p['slug']}/", p["name"]) + f", {esc(p.get('ward', ''))}, {esc(p.get('party', ''))}" for p in people if person_key(p["name"]) in roster), trail=[(NAME, "")])
    held_by = load(STATIC / "parliament.json", {})
    for p in held_by["people"]:                      # a page here only for those who are or were councillors
        if "page" in p and not (SITE / "councillors" / p["page"] / "index.html").exists():
            del p["page"]
    write(SITE / "parliament.json", held_by)
    page("mps-and-msps", "members", f"MPs and MSPs | {NAME}", "Edinburgh's Members of Parliament and Members of the Scottish Parliament, by area.", "../", card("home"),
         share=("Edinburgh’s MPs and MSPs", "Find who represents your area in both parliaments."),
         text="<h1>MPs and MSPs</h1>" + "".join(f"<h2>{h}</h2>" + listed(link(f"../councillors/{p['page']}/" if "page" in p else p["link"], p["name"]) + f", {esc(p['area'])}, {esc(p['party'])}" for p in held_by["people"] if p["post"] in posts)
                                                for h, posts in (("Members of the Scottish Parliament (MSPs)", ("seat", "region")), ("Members of Parliament (MPs)", ("mp",)))),
         trail=[(NAME, ""), ("Councillors", "councillors/")])
    sits = load(SITE / "posts.json", {})["posts"]
    newest, outside = latest_meetings(), load(STATIC / "leaders.json", {}).get("outside", {})
    for name in sorted({c for v in sits.values() for c in [*v["sits"], *(c for _, c in v["chairs"])]} | set(newest)):   # every committee a councillor sits on, or with a meeting here
        place, last = "committees/" + slug(re.sub("[’']", "", name.lower())), newest.get(name)    # as committeePage() in app.js
        seated = [(p, next((r for r, c in sits[p["slug"]]["chairs"] if c == name), "")) for p in people if p["slug"] in sits and name in [*sits[p["slug"]]["sits"], *(c for _, c in sits[p["slug"]]["chairs"])]]
        held_here = [m for m in meetings if m["title"] == name]
        write(SITE / place / "committee.json", {"name": name, "leads": [shown(last, *x, {}) for x in debates(last, roster, 4)] if last else [], **({"convener": outside[name]} if name in outside else {})})
        page(place, "committee", headed(name), f"The Edinburgh councillors on {name}" + (", its latest meeting and those before." if last else "."), "../../", card("home"), "",
             f"<h1>{esc(name)}</h1>" + (f"<p>Convener: {esc(outside[name])}</p>" if name in outside else "") + ("<h2>Edinburgh councillors</h2>" + listed(link(f"../../councillors/{p['slug']}/", p["name"]) + (f", {role}" if role else "") for p, role in seated) if seated else "")
             + ("<h2>Meetings</h2>" + listed(link(f"../../meetings/{paths[m['id']]}/", date(m["when"])) for m in held_here) if held_here else ""),
             (f"{name}, Edinburgh", "Its Edinburgh councillors, and the latest meeting." if last else "Its Edinburgh councillors."), trail=[(NAME, "")], changed=last["when"][:10] if last else "")
    page("404", "missing", "Page not found", "This page isn't here", address or "/")
    (SITE / "404" / "index.html").rename(SITE / "404.html")
    (SITE / "404").rmdir()
    forwards(paths, surnames)
    (SITE / ".nojekyll").touch()
    if places:
        write(SITE / "sitemap.xml", '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + "".join(f"<url><loc>{esc(u)}</loc>{f'<lastmod>{when}</lastmod>' if when else ''}</url>\n" for u, when in places) + "</urlset>\n")
    print(f"{len(meetings)} meetings, {len(people)} councillors, index {(SITE / 'index.json').stat().st_size // 1024} KB")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--new", type=int, default=24)
    ap.add_argument("--address", default="", help="the site's web address, for link previews")
    ap.add_argument("--check-leaders", action="store_true", help="only say whether static/leaders.json needs a look")
    a = ap.parse_args()
    if a.check_leaders:
        sys.exit(check_leaders())
    if a.new:
        update(a.new)
        update_minutes()
        fixes(fresh=True)
        update_planning()
        update_posts()
        front_pictures()
        cards()
    pages(a.address.rstrip("/") + "/" if a.address else "")
