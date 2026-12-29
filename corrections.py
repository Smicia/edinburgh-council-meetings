"""Corrections to what the site shows, from static/corrections.json. data/ always keeps what the Council's own sources
say. Here the two are put together, and each correction is checked against the source it was made for.

Each correction says what it was made for (`was`). If the source has changed since, the correction stops, so an old
one never covers a newer record. Anything hidden is the exception: it gives only a place and time, and stays hidden."""
import copy, difflib, re

NEAR = 30                                            # seconds: how far a hidden speech or item may move and still be found
WRONG = ("loose", "changed", "missing")              # states that need a person to look; "agrees" and "ended" only need tidying away
TEXT, WHOLE, TRUE = (lambda v: isinstance(v, str) and v.strip() != ""), (lambda v: type(v) is int and v >= 0), (lambda v: v is True)
MAYBE = lambda v: v is None or TEXT(v)
DAY = lambda v: TEXT(v) and bool(re.fullmatch(r"\d{4}-\d\d-\d\d", v))
RICH = lambda v: TEXT(v) and len(v) <= 600 and "\n" not in v and "](" not in re.sub(r"\]\(https://[^\s()]+\)", "", v)     # one paragraph, with **bold**, __italics__ and [links](https://…); app.js draws it
LINK = {"MSP": r"https://www\.parliament\.scot/msps/current-and-previous-msps/[\w'.-]+", "MP": r"https://members\.parliament\.uk/member/\d+"}      # each parliament's own page for a member
FIELDS = {                                           # what each kind must have, then what it may have
    "speech": ({"meeting": WHOLE, "at": WHOLE}, {"was": TEXT, "now": TEXT, "start": WHOLE, "end": WHOLE, "hide": TRUE, "secs": WHOLE}),
    "item": ({"meeting": WHOLE, "at": WHOLE}, {"was": TEXT, "title": TEXT, "start": WHOLE, "hide": TRUE, "nth": WHOLE}),
    "split": ({"meeting": WHOLE, "at": WHOLE, "inside": TEXT, "title": TEXT}, {"minute": WHOLE}),
    "decision": ({"meeting": WHOLE, "minute": WHOLE, "item": MAYBE}, {"was": MAYBE, "line": TEXT}),
    "name": ({"was": TEXT, "now": TEXT}, {}),
    "councillor": ({"councillor": WHOLE, "was": lambda v: details(v), "now": lambda v: details(v)}, {}),
    "also": ({"name": TEXT, "post": lambda v: v in ("the MSP", "an MSP", "the MP"), "area": TEXT, "link": TEXT}, {}),      # a councillor, past or present, elected to a parliament: "an MSP" for a region
    "front": ({"council": WHOLE, "debates": lambda v: isinstance(v, list) and 1 <= len(v) <= 5 and all(map(debate, v))}, {"until": DAY, "intro": RICH}),
    "notice": ({"text": RICH}, {"until": DAY}),
    "intro": ({"text": RICH}, {}),                   # Full Council's, kept until changed; another committee's goes with its meeting, in "front"
}
details = lambda v: isinstance(v, dict) and bool(v) and set(v) <= {"name", "party", "ward"} and all(map(TEXT, v.values()))
debate = lambda v: isinstance(v, dict) and {"meeting", "at", "item"} <= set(v) <= {"meeting", "at", "item", "title", "line", "speakers"} and WHOLE(v["meeting"]) and WHOLE(v["at"]) and TEXT(v["item"]) and \
    TEXT(v.get("title", "x")) and RICH(v.get("line", "x")) and isinstance(v.get("speakers", []), list) and all(map(TEXT, v.get("speakers", [])))


def faults(rows):
    """What is wrong with how the file is written, by number only. A badly written file stops the build, so the site stays as it was."""
    if not isinstance(rows, list):
        return ["not a list"]
    out, seen = [], set()
    for n, c in enumerate(rows, 1):
        name = c.get("id") if isinstance(c, dict) and TEXT(c.get("id")) else f"number {n}"
        must, may = FIELDS.get(c.get("kind"), (None, None)) if isinstance(c, dict) else (None, None)
        if must is None or name in seen or not TEXT(c.get("id")):
            out.append(f"{name}: no such kind, no id, or an id used twice")
            continue
        seen.add(name)
        body = {k: v for k, v in c.items() if k not in ("id", "kind")}
        if bad := [k for k in must if k not in body or not must[k](body[k])] + [k for k in body if k not in must and not (k in may and may[k](body[k]))]:
            out.append(f"{name}: {', '.join(bad)}")
        elif body.get("hide") and set(body) - {"meeting", "at", "nth", "secs", "hide"}:
            out.append(f"{name}: anything hidden gives only where it is, as this file is public")
        elif body.get("hide") and c["kind"] == "speech" and "secs" not in body:
            out.append(f"{name}: secs")
        elif c["kind"] == "decision" and body["item"] is None and set(body) - {"meeting", "minute", "item"}:
            out.append(f"{name}: anything hidden gives only where it is, as this file is public")
        elif c["kind"] == "decision" and body["item"] is not None and "was" not in body:
            out.append(f"{name}: was")
        elif c["kind"] in ("speech", "item") and not body.get("hide") and ("was" not in body or not set(body) & {"now", "title", "start", "end"}):
            out.append(f"{name}: needs what it was, and a change")
        elif c["kind"] == "councillor" and set(body["was"]) != set(body["now"]):
            out.append(f"{name}: was and now")
        elif c["kind"] == "also" and not re.fullmatch(LINK[body["post"].split()[1]], body["link"]):
            out.append(f"{name}: link")
        elif c["kind"] == "also" and any(x["kind"] == "also" and x.get("name") == body["name"] for x in rows[:n - 1] if isinstance(x, dict) and "kind" in x):
            out.append(f"{name}: a second for one person")
        elif c["kind"] == "front" and len({d["meeting"] for d in body["debates"]}) > 1:
            out.append(f"{name}: debates from more than one meeting")
        elif c["kind"] in ("front", "notice", "intro") and any(x["kind"] == c["kind"] for x in rows[:n - 1] if isinstance(x, dict) and "kind" in x):
            out.append(f"{name}: a second {c['kind']}")
    return out


def number(url):
    """The Council's own number for a minute."""
    m = re.search(r"[?&]ID=(\d+)", url or "")
    return int(m[1]) if m else None


def blank(d):
    """A form the Council hasn't filled in: "To approve the minute of … as a correct record", or an item called "None"."""
    return d["title"].strip() in ("", "None") or any(re.search(r"(?:^To|\bof|\bactions) …", t) for t in d["text"])


class Corrections:
    """key: turns a name into the form the site compares names by. known: {key: name} of every councillor, past or present, and parties: {key: party}. others: {meeting: its decisions under no item}. Both are filled in once the councillors are read, as is renamed: {old name: new name} of those the Council has renamed."""

    def __init__(self, rows, key, place):
        if wrong := faults(rows):
            raise ValueError("static/corrections.json: " + "; ".join(wrong))
        self.rows, self.key, self.place, self.known, self.parties, self.renamed, self.state, self.others, self.read = rows, key, place, {}, {}, {}, {}, {}, None

    def of(self, kind, **where):
        return [c for c in self.rows if c["kind"] == kind and all(c.get(k) == v for k, v in where.items())]

    def says(self, c, state):
        """Keeps the most serious thing said about a correction."""
        order = ("agrees", "fits", "ended", "loose", "changed", "missing")
        self.state[c["id"]] = max(state, self.state.get(c["id"], "agrees"), key=order.index)

    def wrong(self):
        """The ids of corrections that need a person to look. One that nothing asked about points to a meeting that isn't there."""
        return [c["id"] for c in self.rows if self.state.get(c["id"], "missing") in WRONG]

    # ---- people ----

    def roster(self, raw):
        """{key: councillor} with corrected details. file: what their portrait and committees are saved under, which never changes."""
        out = {k: {**p} for k, p in raw.items()}
        for c in self.of("councillor"):
            k = next((k for k, p in raw.items() if str(p["id"]) == str(c["councillor"])), None)
            if k is None:
                self.says(c, "missing")
                continue
            p = raw[k]
            if all(p[f] == v for f, v in c["now"].items()):
                self.says(c, "agrees")
            elif any(p[f] != v for f, v in c["was"].items()):
                self.says(c, "changed")
            else:
                self.says(c, "fits")
                fixed = {**out.pop(k), **c["now"]}
                new = self.key(fixed["name"])
                out[new] = {**fixed, **({"file": k} if new != k else {})}
        return {k: out[k] for k in sorted(out, key=lambda k: list(raw).index(out[k].get("file", k)))}

    def names(self):
        """[(what is written, the councillor it means)] still worth reading that way. Worked out once."""
        if self.read is not None:
            return self.read
        out = [(c["was"]["name"], c["now"]["name"], None) for c in self.of("councillor") if "name" in c["now"] and self.state.get(c["id"]) == "fits"]
        ends = {part for n in self.known.values() for part in (self.key(n), self.key(n).partition(" ")[2], self.key(n).split()[-1])}
        for c in self.of("name"):
            if self.key(c["now"]) not in self.known:
                self.says(c, "missing")
            elif self.key(c["was"]) in ends:        # someone really has that name
                self.says(c, "changed")
            else:
                self.says(c, "agrees")               # until it is found somewhere
                out.append((c["was"], self.known[self.key(c["now"])], c))
        out += [(old, new, None) for old, new in self.renamed.items()]
        self.read = out
        return out

    def also(self):
        """{key: [post, area, link]} for each councillor, past or present, who is an MP or MSP. It stays until removed by hand."""
        out, moved = {}, {self.key(was): self.key(now) for was, now, c in self.names() if not c}
        for c in self.of("also"):
            k = self.key(c["name"])
            k = moved.get(k, k)
            self.says(c, "fits" if k in self.known else "missing")
            if k in self.known:
                out[k] = [c["post"], c["area"], c["link"]]
        return out

    def surnames(self):
        """{misspelling: full name}, for names inside titles and proposals."""
        return {was.lower().replace("’", "'"): now for was, now, c in self.names() if c}

    def reads(self, text):
        """A list of voters, or who moved something, with misspelt councillors put right."""
        for was, now, c in self.names() if text else ():
            forms = {now, now.partition(" ")[2] or now, now.split()[-1]}
            best = now if self.key(now.split()[0]) in self.key(was).split() else max(forms - {now} or forms, key=lambda f: difflib.SequenceMatcher(None, f.lower(), was.lower()).ratio())
            text, n = re.subn(rf"(?<![\w’'-]){re.escape(was)}(?![\w-])", lambda _: best, text)
            if n and c:
                self.says(c, "fits")
        return text

    # ---- meetings ----

    def under_none(self, raw, minutes, placed, hidden=()):
        """Keeps the decisions on no item, listed after the rest. Never one taken off by hand, one whose item is hidden, or one the Council keeps confidential."""
        off = {c["minute"] for c in self.of("decision", meeting=raw["id"], item=None)}
        gone = {id(d) for d in [*placed.values(), *hidden]}
        self.others[raw["id"]] = [d for d in minutes if id(d) not in gone and number(d["url"]) not in off and not re.match(r"As detailed in the Confidential Schedule", " ".join(d["text"]), re.I)]

    def meeting(self, raw, minutes):
        """A saved meeting as the site should show it, and {item: its minute}. Neither of the things given is changed."""
        minutes = [d for d in minutes if not blank(d)]
        mine = [c for c in self.rows if c.get("meeting") == raw["id"]]
        placed = self.place([it["text"] for it in raw["items"]], minutes)
        everywhere = self.names()
        if not mine and not everywhere:
            self.under_none(raw, minutes, placed)
            return raw, placed
        m = copy.deepcopy(raw)
        for person in m["people"]:
            for was, now, c in everywhere:
                if self.key(person[0]) == self.key(was):
                    person[0] = f"Cllr {now}"
                    if c:
                        self.says(c, "fits")
        if everywhere:
            minutes, back = copy.deepcopy(minutes), {id(d): n for n, d in enumerate(minutes)}
            placed = {t: minutes[back[id(d)]] for t, d in placed.items()}
            for d in minutes:
                for r in (r for rows in d["votes"] for r in rows):
                    r["names"] = self.reads(r["names"])
                for p in d.get("moved") or []:
                    p["by"] = self.reads(p["by"])
                for text in d["text"]:               # the minute's own words stay as they are, but a name in them still counts as found
                    self.reads(text)
        if not mine:
            self.under_none(raw, minutes, placed)
            return m, placed
        items = [{**it, "source": it["text"]} for it in m["items"]]
        for c in mine:
            if c["kind"] == "speech":
                self.speech(c, m, items)
        for c in mine:                               # before any title changes, as titles are what they are found by
            if c["kind"] == "decision":
                self.decision(c, placed, items, minutes, [x["title"] for x in mine if x["kind"] == "split"])
        extra = {}                                   # {new item: its minute}
        for c in sorted((c for c in mine if c["kind"] == "split"), key=lambda c: -c["at"]):
            self.split(c, items, placed, extra, minutes)
        found = [(c, self.item(c, items)) for c in mine if c["kind"] == "item"]
        for c, those in found:
            for it in those:
                if "title" in c:
                    it["text"] = c["title"]
            if those and "start" in c:
                self.move(c, items, those[0])
        gone = [it for c, those in found if c.get("hide") for it in those]
        items = [it for it in items if not any(it is x for x in gone)]
        out = {}
        for it in items:
            if d := placed.get(it["source"]) or extra.get(it["source"]):
                if not any(d is x for x in out.values()):
                    out[it["text"]] = d
        self.under_none(raw, minutes, out, [d for it in gone if (d := placed.get(it["source"]) or extra.get(it["source"]))])
        m["items"] = [{k: v for k, v in it.items() if k != "source"} for it in items]
        used = list(dict.fromkeys(sp[0] for it in m["items"] for sp in it["sp"]))      # nobody is named who no longer speaks
        if len(used) < len(m["people"]):
            for it in m["items"]:
                it["sp"] = [[used.index(p), s, d] for p, s, d in it["sp"]]
            m["people"] = [m["people"][p] for p in used]
        return m, out

    def speech(self, c, m, items):
        every = [(it, sp) for it in items for sp in it["sp"]]
        exact = [x for x in every if x[1][1] == c["at"]]
        if c.get("hide"):                            # its length tells it from a short remark beside it
            off = lambda x: abs(x[1][1] - c["at"]) + abs(x[1][2] - c["secs"])
            exact = [x for x in exact if not off(x)]
            near = exact or sorted((x for x in every if abs(x[1][1] - c["at"]) <= NEAR), key=off)[:1]
            self.says(c, "fits" if exact else "loose" if near else "missing")
            for it, sp in near:
                it["sp"] = [x for x in it["sp"] if x is not sp]
            return
        if not exact:
            return self.says(c, "missing")
        it, sp = exact[0]
        said, same = m["people"][sp[0]][0], lambda a, b: self.key(self.known.get(self.key(a), a)) == self.key(self.known.get(self.key(b), b))
        if "now" in c and same(said, c["now"]) and not {"start", "end"} & set(c):
            return self.says(c, "agrees")
        if not same(said, c["was"]):
            return self.says(c, "changed")
        if "now" in c:
            there = next((n for n, (name, _) in enumerate(m["people"]) if same(name, c["now"])), None)
            if there is None:
                if self.key(c["now"]) not in self.known:
                    return self.says(c, "missing")
                m["people"].append([f"Cllr {self.known[self.key(c['now'])]}", self.parties.get(self.key(c["now"]), "")])
                there = len(m["people"]) - 1
        start, end = c.get("start", sp[1]), c.get("end", sp[1] + sp[2])
        if not start < end <= m["secs"]:
            return self.says(c, "missing")
        if "now" in c:
            sp[0] = there
        sp[1:] = [start, end - start]
        it["sp"].sort(key=lambda x: x[1])
        self.says(c, "fits")

    def decision(self, c, placed, items, minutes, new):
        d = next((d for d in minutes if number(d["url"]) == c["minute"]), None)
        now = next((t for t, x in placed.items() if x is d), None) if d else None
        if not d:
            return self.says(c, "missing")
        if c["item"] is not None:
            if c["item"] not in new and not any(it["source"] == c["item"] for it in items):
                return self.says(c, "missing")
            if now == c["item"] and "line" not in c:
                return self.says(c, "agrees")
            if now != c["was"]:
                return self.says(c, "changed")
        placed.pop(now, None)
        if c["item"] is not None:
            placed[c["item"]] = {**d, "line": c["line"]} if "line" in c else d
        self.says(c, "fits")

    def split(self, c, items, placed, extra, minutes):
        ends = [it["s"] for it in items[1:]] + [float("inf")]
        at = next((n for n, it in enumerate(items) if it["source"] == c["inside"] and it["s"] < c["at"] < ends[n]), None)
        if at is None:
            return self.says(c, "agrees" if any(abs(it["s"] - c["at"]) <= 5 for it in items) else "missing")
        d = next((d for d in minutes if number(d["url"]) == c["minute"]), None) if "minute" in c else placed.pop(c["title"], None)
        if "minute" in c:
            if not d:
                return self.says(c, "missing")
            for t in [t for t, x in placed.items() if x is d]:
                del placed[t]
        old = items[at]
        fresh = {"text": c["title"], "s": c["at"], "papers": [], "sp": [sp for sp in old["sp"] if sp[1] >= c["at"]], "source": f"new {c['id']}"}
        old["sp"] = [sp for sp in old["sp"] if sp[1] < c["at"]]
        items.insert(at + 1, fresh)
        if d:
            extra[fresh["source"]] = d
        self.says(c, "fits")

    def item(self, c, items):
        """The items a correction is about: every time the webcast lists it, as the site shows those as one."""
        if c.get("hide"):
            by = {}
            for it in items:
                by.setdefault(it["s"], []).append(it)
            s = min(by, key=lambda s: abs(s - c["at"]), default=None)
            if s is None or abs(s - c["at"]) > NEAR or c.get("nth", 0) >= len(by[s]):
                self.says(c, "missing")
                return []
            self.says(c, "fits" if s == c["at"] else "loose")
            return [it for it in items if it["source"] == by[s][c.get("nth", 0)]["source"]]
        first = next((it for it in items if it["source"] == c["was"] and it["s"] == c["at"]), None)
        if not first:
            here = [it["source"] for it in items if it["s"] == c["at"]]
            self.says(c, "agrees" if c.get("title") in here else "changed" if here else "missing")
            return []
        self.says(c, "fits")
        return [first, *(it for it in items if it["source"] == c["was"] and it is not first)]

    def move(self, c, items, it):
        """A new start for an item. Speeches on the wrong side of it go with the item they now fall in."""
        n = next(n for n, x in enumerate(items) if x is it)
        if (n and c["start"] <= items[n - 1]["s"]) or (n + 1 < len(items) and c["start"] >= items[n + 1]["s"]):
            return self.says(c, "changed")
        it["s"] = c["start"]
        if n:
            both = items[n - 1]["sp"] + it["sp"]
            items[n - 1]["sp"], it["sp"] = [sp for sp in both if sp[1] < c["start"]], [sp for sp in both if sp[1] >= c["start"]]

    # ---- the front page ----

    def front(self, latest, today):
        """The debates picked for the front page, or None for the usual ones. It ends by itself at the next Full Council, or after its last day."""
        out = None
        for c in self.of("front"):
            if c["council"] != latest or c.get("until", today) < today:
                self.says(c, "ended")
            else:
                self.says(c, "fits")
                out = c
        return out

    def notice(self, today):
        """The notice across the top of the front page, or "". It ends by itself after its last day."""
        out = ""
        for c in self.of("notice"):
            self.says(c, "ended" if c.get("until", today) < today else "fits")
            out = c["text"] if c.get("until", today) >= today else out
        return out

    def intro(self):
        """Full Council's introduction on the front page, or "" for the usual one."""
        out = ""
        for c in self.of("intro"):
            self.says(c, "fits")
            out = c["text"]
        return out
