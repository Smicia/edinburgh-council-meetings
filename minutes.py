"""What the Council's minutes say was decided on each item, with votes. Read from the Council's public committee
service and matched to the webcast's agenda. Nothing is worked out or summarised: the words are the minute's."""
import html, re, urllib.parse
import xml.etree.ElementTree as ET
from datetime import date, timedelta

BASE = "https://democracy.edinburgh.gov.uk/"


def ask(fetch, op, **params):
    raw = fetch(f"{BASE}mgWebService.asmx/{op}?{urllib.parse.urlencode(params)}", 10_000_000)
    if b"<!DOCTYPE" in raw or b"<!ENTITY" in raw:
        raise ValueError("unexpected reply")
    return ET.fromstring(raw)


def text(el, tag):
    return html.unescape(el.findtext(tag) or "").strip()


def norm(s):
    return re.sub(r"[^a-z0-9]+", " ", html.unescape(s or "").lower()).strip()


def committees(fetch):
    out = {}
    for c in ask(fetch, "GetCommittees", lCommitteeId=0, bIncludeWebMeetings="false").iter("committee"):
        cid, title = text(c, "committeeid"), norm(text(c, "committeetitle"))
        if cid.isdigit() and text(c, "committeedeleted") != "True" and not (text(c, "committeeexpired") == "True" and title in out):
            out[title] = int(cid)
    return out


def find(fetch, known, title, day):
    """The Council's number for the meeting of this committee on this day, or None."""
    cid = known.get(norm(title)) or known.get(norm(re.sub(r"\s*\(.*\)\s*$", "", title)))
    if not cid:
        return None
    d = date.fromisoformat(day)
    for m in ask(fetch, "GetMeetings", lCommitteeId=cid, sFromDate=f"{d:%d/%m/%Y}", sToDate=f"{d + timedelta(days=1):%d/%m/%Y}").iter("meeting"):
        if text(m, "meetingid").isdigit() and text(m, "meetingdate").startswith(f"{d:%d/%m/%Y}"):
            return int(text(m, "meetingid"))
    return None


def read(fetch, mid):
    """[{num, title, url, text, votes}] for each item with a decision."""
    out = []
    for it in ask(fetch, "GetMeeting", lMeetingId=mid).iter("agendaitem"):
        d, aid = decided(it.findtext("minutesnonemptyhtmlbody")), text(it, "agendaitemid")
        if d:
            out.append({"num": text(it, "fulldisplaynumberformat").rstrip("."), "title": text(it, "agendaitemtitle"),
                        "url": f"{BASE}mgAi.aspx?ID={aid}" if aid.isdigit() else "", **d})
    return out


def decided(minute):
    t = re.sub(r"\s+", " ", html.unescape(minute or ""))
    t = re.sub(r"(?i)<(br|/p|/div|/li|/tr|/h\d)[^>]*>", "\n", t)
    lines = [x for x in (re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", x))).strip() for x in t.split("\n")) if x]
    at = [n for n, x in enumerate(lines) if re.fullmatch(r"Decisions?:?", x, re.I)]
    if not at:
        return None
    words, votes, lists = [], [], []
    for x in lines[at[-1] + 1:]:
        if re.match(r"(Declarations? of (non-)?(financial )?interests?|Transparency statements?)\b.{0,30}$", x, re.I) or \
           re.match(r"(Councillor|Lord Provost|Bailie)\b.{0,60}\b(declared an? |made an? transparency)", x, re.I):
            break                                   # who declared an interest follows the decision
        if not re.match(r"\(?References?\b", x, re.I):
            words.append(re.sub(r"(\d) (st|nd|rd|th)\b", r"\1\2", x))
    for x in lines[:at[-1]]:
        n = re.match(r"\(?((?:For|Against) .{3,90}?|Abstentions?) ?[-–] ?(\d+)(?: votes?)?\.?$", x)
        who = re.match(r"\(?((?:For|Against) [^:]{3,90}|Abstentions?): ?(\S.*)$", x)
        if n:
            if not votes or lists[-1]:
                votes.append([]); lists.append([])
            votes[-1].append({"side": n[1], "n": int(n[2]), "names": ""})
        elif who and votes:
            lists[-1].append((who[1], re.sub(r"[ .)]+$", "", who[2])))
    for rows, named in zip(votes, lists):
        sides(rows, named)
    if any("XXX" in x for x in words):              # a template nobody filled in
        return None
    return {"text": words, "votes": votes} if words else None


def sides(rows, named):
    """Puts each list of names under its side: the same words, then near enough, then the only side with that many votes."""
    loose = lambda s: " ".join(w for w in norm(re.sub(r"\(.*?\)", " ", s)).split() if w != "the")
    size = lambda names: len([w for w in re.split(r",|\band\b", names) if w.strip(" .") not in ("", "Councillors")])
    for same in (lambda r, side, names: norm(r["side"]) == norm(side), lambda r, side, names: loose(r["side"]) == loose(side),
                 lambda r, side, names: r["n"] == size(names)):
        for side, names in named[:]:
            found = [r for r in rows if not r["names"] and same(r, side, names)]
            if len(found) == 1:
                found[0]["names"] = names
                named.remove((side, names))


def number(agenda):
    """The webcast's '7 b) …' is the Council's item 7.2."""
    m = re.match(r"\s*(\d+)\s*([a-z]{1,2})\)", agenda, re.I)
    if not m:
        return ""
    n = 0
    for c in m[2].lower():
        n = n * 26 + ord(c) - 96
    return f"{m[1]}.{n}"


def place(agendas, items):
    """{agenda text: its minute}. One minute never goes to two items: it stays with the closest, or with none if that isn't clear."""
    bare = lambda t: set(norm(re.sub(r"^\s*\d+(?:\.\d+)*\s*(?:[a-z]{1,2}\))?\.?\s*", "", t, flags=re.I)).split())
    out, by = {}, {}
    for a in dict.fromkeys(agendas):
        d = match(a, items)
        if d:
            by.setdefault(id(d), (d, []))[1].append(a)
    for d, found in by.values():
        if len(found) > 1:                          # "5. Minutes" is only the heading over "5 a) Minutes"
            found = [a for a in found if number(a)] or found
            close = lambda a: len(bare(a) & bare(d["title"])) / max(1, len(bare(a) | bare(d["title"])))
            best = max(map(close, found))
            found = [a for a in found if close(a) == best]
        if len(found) == 1:
            out[found[0]] = d
    return out


def match(agenda, items):
    """The minute for an agenda item. Minutes renumber and reword items, so a number counts only when the titles agree."""
    bare = lambda t: norm(re.sub(r"^\s*\d+(?:\.\d+)*\s*(?:[a-z]{1,2}\))?\.?\s*", "", t, flags=re.I))
    small = {"by", "councillor", "motion", "the", "of", "and", "to", "a", "in", "for", "from", "committee", "referral", "response"}
    words = lambda t: set(bare(t).split()) - small
    mine, key = words(agenda), number(agenda)
    alike = lambda i: len(mine & words(i["title"])) / max(1, len(mine | words(i["title"])))
    same = [i for i in items if key and i["num"] == key and alike(i) >= 0.3] or [i for i in items if bare(i["title"]) == bare(agenda)]
    if same:
        return same[0]
    close = sorted(((alike(i), n) for n, i in enumerate(items)), reverse=True)[:2]
    if close and close[0][0] >= 0.5 and len(mine & words(items[close[0][1]]["title"])) > 1 and (len(close) == 1 or close[0][0] - close[1][0] >= 0.1):
        return items[close[0][1]]
    return None
