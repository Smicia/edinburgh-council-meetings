"""Tests static/corrections.json's rules on real saved meetings, then builds whole sites with some: python3 testing/corrections.py"""
import copy, json, re, shutil, sys, tempfile, unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).parent.parent
sys.path.insert(0, str(HERE))
import build, corrections, minutes

OCT, DEC = 1139018, 1154624                          # the Full Councils of 29 October and 10 December 2026
SUMMER = "7 d) Motion by Councillor Burgess - Summerhall - referral from the Planning Committee"
raw = lambda i: build.load(HERE / f"data/meetings/{i}.json", {})
said = lambda i: build.load(HERE / f"data/minutes/{i}.json", {}).get("items") or []


def use(*rows):
    with mock.patch.object(build, "load", lambda p, d: list(rows) if p.name == "corrections.json" else json.loads(p.read_text("utf-8")) if p.exists() else d):
        return build.fixes(fresh=True)


def show(i, *rows, m=None, d=None):
    f = use(*rows)
    m, placed = f.meeting(m or raw(i), said(i) if d is None else d)
    return m, placed, f.state


def names(m, text):
    return [(m["people"][p][0], s, d) for it in m["items"] if it["text"] == text for p, s, d in it["sp"]]


class Renames(unittest.TestCase):
    def test_noticed_by_number_and_followed(self):
        before = {"ann old": {"id": "1", "name": "Ann Old"}, "bo same": {"id": "2", "name": "Bo Same"}}
        now = {"ann new": {"id": "1", "name": "Ann New"}, "bo same": {"id": "2", "name": "Bo Same"}, "cy next": {"id": "3", "name": "Cy Next"}}
        self.assertEqual(build.renames(before, now), {"Ann Old": "Ann New"})
        self.assertEqual(build.renames(now, now), {})
        with mock.patch.object(build, "load", lambda p, d: {"Ann First": "Ann Old"}):
            self.assertEqual(build.renames(before, now), {"Ann First": "Ann New", "Ann Old": "Ann New"})

    def test_earlier_speeches_go_to_the_new_name(self):
        f = use({"id": "a", "kind": "speech", "meeting": DEC, "at": 9714, "was": "Cllr Tim Pogson", "end": 9790})
        f.renamed, f.read = {"Tim Pogson": "Tim Newname"}, None
        f.known["tim pogson"] = "Tim Newname"
        m, _ = f.meeting(raw(DEC), [])
        self.assertIn(("Cllr Tim Newname", 9714, 76), names(m, SUMMER))
        self.assertNotIn("Cllr Tim Pogson", [n for n, _ in m["people"]])
        self.assertEqual(f.state["a"], "fits")      # a correction made under the old name still holds


class Leavers(unittest.TestCase):
    person = {"party": "Independent", "ward": "Leith", "photo": ""}

    def test_kept_when_they_leave(self):
        ann, bo = ({"id": i, "name": n, **self.person} for i, n in (("1", "Ann Gone"), ("2", "Bo Stays")))
        gone = build.keep({"ann gone": ann, "bo stays": bo}, {"bo stays": bo})
        self.assertEqual(gone["ann gone"], {**ann, "left": build.date.today().isoformat()})
        self.assertEqual(list(build.still_here(gone)), ["bo stays"])
        gone["ann gone"]["left"] = "2026-01-02"
        self.assertEqual(build.keep(gone, {"bo stays": bo}), gone)                       # the day doesn't move
        self.assertEqual(build.keep(gone, {"bo stays": bo, "ann gone": ann})["ann gone"], ann)      # and they can come back
        self.assertEqual(list(build.keep({"ann gone": ann}, {"ann new": {**ann, "name": "Ann New"}})), ["ann new"])     # renamed, not gone


class Speeches(unittest.TestCase):
    fix = {"id": "a", "kind": "speech", "meeting": DEC, "at": 9714, "was": "Cllr Tim Pogson"}

    def test_another_speaker(self):
        m, _, state = show(DEC, {**self.fix, "now": "Hal Osler"})
        self.assertIn(("Cllr Hal Osler", 9714, 82), names(m, SUMMER))
        self.assertEqual(state, {"a": "fits"})
        self.assertEqual(raw(DEC), json.loads((HERE / f"data/meetings/{DEC}.json").read_text()))

    def test_someone_new_to_the_meeting(self):
        there = {n for n, _ in raw(DEC)["people"]}
        new = next(p for p in build.councillors_now().values() if f"Cllr {p['name']}" not in there)
        m, _, state = show(DEC, {**self.fix, "now": new["name"]})
        self.assertIn([f"Cllr {new['name']}", new["party"]], m["people"])
        self.assertEqual(state["a"], "fits")

    def test_times(self):
        m, _, _ = show(DEC, {**self.fix, "start": 9720, "end": 9790})
        self.assertIn(("Cllr Tim Pogson", 9720, 70), names(m, SUMMER))

    def test_the_council_changed_its_record(self):
        m = raw(DEC)
        who = next(i for i, (n, _) in enumerate(m["people"]) if n == "Cllr Joanna Mowat")
        next(sp for it in m["items"] for sp in it["sp"] if sp[1] == 9714)[0] = who
        out, _, state = show(DEC, {**self.fix, "now": "Hal Osler"}, m=m)
        self.assertIn(("Cllr Joanna Mowat", 9714, 82), names(out, SUMMER))
        self.assertEqual(state["a"], "changed")
        self.assertEqual(show(DEC, {**self.fix, "now": "Joanna Mowat"}, m=m)[2]["a"], "agrees")

    def test_hidden_stays_hidden_and_unnamed(self):
        hide = {"id": "a", "kind": "speech", "meeting": DEC, "at": 9714, "secs": 82, "hide": True}
        m, _, state = show(DEC, hide)
        self.assertNotIn(9714, [s for _, s, _ in names(m, SUMMER)])
        self.assertEqual(state["a"], "fits")
        moved = raw(DEC)
        next(sp for it in moved["items"] for sp in it["sp"] if sp[1] == 9714)[1] = 9712    # just past the Lord Provost's one second at 9713
        m, _, state = show(DEC, hide, m=moved)
        self.assertEqual(state["a"], "loose")
        self.assertNotIn(9712, [s for _, s, _ in names(m, SUMMER)])
        self.assertIn(9713, [s for _, s, _ in names(m, SUMMER)])
        only = raw(DEC)                              # someone whose one speech is hidden is not named at all
        p = next(p for p, n in build.Counter(sp[0] for it in only["items"] for sp in it["sp"]).items() if n == 1)
        (at, secs), name = next(sp[1:] for it in only["items"] for sp in it["sp"] if sp[0] == p), only["people"][p][0]
        m, _, _ = show(DEC, {**hide, "at": at, "secs": secs})
        self.assertNotIn(name, json.dumps(m, ensure_ascii=False))
        self.assertEqual([n for t in m["items"] for n in names(m, t["text"]) if n[0] == "Cllr Steve Burgess"], [n for t in only["items"] for n in names(only, t["text"]) if n[0] == "Cllr Steve Burgess"])

    def test_not_there(self):
        self.assertEqual(show(DEC, {**self.fix, "at": 9715, "now": "Hal Osler"})[2]["a"], "missing")
        self.assertEqual(show(DEC, {**self.fix, "now": "Nobody Atall"})[2]["a"], "missing")


class Items(unittest.TestCase):
    fix = {"id": "a", "kind": "item", "meeting": DEC, "at": 9620, "was": SUMMER}

    def test_title_keeps_its_decision(self):
        before = show(DEC)[1]
        m, placed, state = show(DEC, {**self.fix, "title": "Summerhall’s future"})
        self.assertEqual(placed.get("Summerhall’s future"), before.get(SUMMER))
        self.assertNotIn(SUMMER, [it["text"] for it in m["items"]])
        self.assertNotIn("source", json.dumps([list(it) for it in m["items"]]))
        self.assertEqual(state["a"], "fits")

    def test_start_takes_its_speeches(self):
        m, _, _ = show(DEC, {**self.fix, "start": 9700})
        self.assertNotIn(9633, [s for _, s, _ in names(m, SUMMER)])
        self.assertEqual(sum(len(it["sp"]) for it in m["items"]), sum(len(it["sp"]) for it in raw(DEC)["items"]))
        self.assertEqual(show(DEC, {**self.fix, "start": 20000})[2]["a"], "changed")

    def test_hidden(self):
        n = [it["text"] for it in raw(DEC)["items"] if it["s"] == 9620].index(SUMMER)
        m, placed, _ = show(DEC, {"id": "a", "kind": "item", "meeting": DEC, "at": 9620, "hide": True, "nth": n})
        self.assertNotIn(SUMMER, [it["text"] for it in m["items"]])
        before = show(DEC)[1]
        self.assertEqual({t: d["url"] for t, d in placed.items()}, {t: d["url"] for t, d in before.items() if t != SUMMER})   # its minute doesn't land on another item


class Decisions(unittest.TestCase):
    """Four decisions of 29 October are on no item, among them the North Edinburgh Childcare vote."""

    def setUp(self):
        _, placed, _ = show(OCT)
        self.vote = next(d for d in said(OCT) if "North Edinburgh Childcare Closure" in d["title"])
        self.num, self.placed = corrections.number(self.vote["url"]), placed
        self.assertFalse(any(d["url"] == self.vote["url"] for d in placed.values()))
        self.free = next(it["text"] for it in raw(OCT)["items"] if it["text"] not in placed and it["sp"])

    def test_put_on_an_item(self):
        fix = {"id": "a", "kind": "decision", "meeting": OCT, "minute": self.num, "item": self.free, "was": None}
        _, placed, state = show(OCT, fix)
        self.assertEqual(placed[self.free], self.vote)
        self.assertEqual({t: d for t, d in placed.items() if t != self.free}, self.placed)
        self.assertEqual(state["a"], "fits")
        self.assertEqual(show(OCT, {**fix, "line": "Agreed by 48 votes to 10"})[1][self.free]["line"], "Agreed by 48 votes to 10")
        self.assertEqual(show(OCT, {**fix, "was": "Something else"})[2]["a"], "changed")

    def test_taken_off(self):
        t, d = next(iter(self.placed.items()))
        n = corrections.number(d["url"])
        self.assertNotIn(t, show(OCT, {"id": "a", "kind": "decision", "meeting": OCT, "minute": n, "item": None})[1])
        self.assertEqual(show(OCT, {"id": "a", "kind": "decision", "meeting": OCT, "minute": n, "item": t, "was": t})[2]["a"], "agrees")

    def others(self, *rows, i=OCT, d=None):
        f = use(*rows)
        f.meeting(raw(i), said(i) if d is None else d)
        return [corrections.number(x["url"]) for x in f.others[i]]

    def test_on_no_item(self):
        """Listed after the rest, unless it is put on an item, taken off, on a hidden item, confidential or blank."""
        self.assertIn(self.num, self.others())
        self.assertFalse([x for x in use().others.get(OCT, []) if "Confidential Schedule" in x["text"][0]])
        self.assertEqual(len(self.others()), 4)
        self.assertNotIn(self.num, self.others({"id": "a", "kind": "decision", "meeting": OCT, "minute": self.num, "item": self.free, "was": None}))
        self.assertNotIn(self.num, self.others({"id": "a", "kind": "decision", "meeting": OCT, "minute": self.num, "item": None}))
        t, d = next(iter(self.placed.items()))
        it = next(it for it in raw(OCT)["items"] if it["text"] == t)
        nth = [x["text"] for x in raw(OCT)["items"] if x["s"] == it["s"]].index(t)
        hide = {"id": "a", "kind": "item", "meeting": OCT, "at": it["s"], "hide": True, "nth": nth}
        self.assertNotIn(corrections.number(d["url"]), self.others(hide))
        over = {"id": "a", "kind": "decision", "meeting": OCT, "minute": self.num, "item": t, "was": None}
        self.assertIn(corrections.number(d["url"]), self.others(over))        # the one it replaced
        form = {**self.vote, "text": ["To approve the minute of the Regulatory Committee of … as a correct record."]}
        self.assertEqual(self.others(d=[form]), [])

    def test_new_item_with_it(self):
        it = max(raw(OCT)["items"], key=lambda it: len(it["sp"]))
        at = it["sp"][len(it["sp"]) // 2][1]
        m, placed, state = show(OCT, {"id": "a", "kind": "split", "meeting": OCT, "inside": it["text"], "at": at, "title": "North Edinburgh Childcare", "minute": self.num})
        self.assertEqual(placed["North Edinburgh Childcare"], self.vote)
        self.assertEqual(len(names(m, it["text"])) + len(names(m, "North Edinburgh Childcare")), len(names(raw(OCT), it["text"])))
        self.assertTrue(all(s >= at for _, s, _ in names(m, "North Edinburgh Childcare")))
        self.assertEqual(state["a"], "fits")


class Names(unittest.TestCase):
    def test_misspelt_in_the_minutes(self):
        _, placed, state = show(OCT, {"id": "a", "kind": "name", "was": "Elliot", "now": "Ruth Elliott"})
        self.assertEqual(state["a"], "fits")
        names_ = " ".join(r["names"] for d in placed.values() for v in d["votes"] for r in v)
        self.assertIn("Elliott", names_)
        self.assertIsNone(re.search(r"\bElliot\b", names_))
        self.assertEqual([d["text"] for d in placed.values()], [d["text"] for d in show(OCT)[1].values()])           # the minute's own words are never touched
        self.assertEqual([r["n"] for d in placed.values() for v in d["votes"] for r in v], [r["n"] for d in show(OCT)[1].values() for v in d["votes"] for r in v])

    def test_double_name(self):
        _, placed, _ = show(OCT, {"id": "a", "kind": "name", "was": "McNeese-Meechan", "now": "Amy McNeese-Mechan"})
        text = json.dumps([d["votes"] for d in placed.values()], ensure_ascii=False)
        self.assertIn("McNeese-Mechan", text)
        self.assertNotIn("Meechan", text)

    def test_a_real_councillors_name_is_left(self):
        self.assertEqual(show(OCT, {"id": "a", "kind": "name", "was": "Lang", "now": "Ruth Elliott"})[2]["a"], "changed")

    def test_details(self):
        f = use({"id": "a", "kind": "councillor", "councillor": 115, "was": {"party": "Scottish Liberal Democrats"}, "now": {"party": "Independent"}})
        self.assertEqual(build.councillors_now()["kevin lang"]["party"], "Independent")
        self.assertEqual(f.state["a"], "fits")
        f = use({"id": "a", "kind": "councillor", "councillor": 115, "was": {"party": "Scottish Labour"}, "now": {"party": "Independent"}})
        self.assertEqual((build.councillors_now()["kevin lang"]["party"], f.state["a"]), ("Scottish Liberal Democrats", "changed"))


class File(unittest.TestCase):
    def test_the_one_in_use(self):
        self.assertEqual(corrections.faults(json.loads((HERE / "static/corrections.json").read_text())), [])

    def test_hidden_things_are_never_described(self):
        for extra in ({"was": "Someone"}, {"title": "x"}):
            self.assertTrue(corrections.faults([{"id": "a", "kind": "item", "meeting": 1, "at": 1, "hide": True, **extra}]))
        self.assertTrue(corrections.faults([{"id": "a", "kind": "decision", "meeting": 1, "minute": 1, "item": None, "was": "x"}]))

    def test_nothing_unknown(self):
        good = {"id": "a", "kind": "name", "was": "x", "now": "y"}
        self.assertEqual(corrections.faults([good]), [])
        for bad in ({**good, "reason": "because"}, {**good, "kind": "other"}, {**good, "now": 3}, "x", {**good, "id": ""}):
            self.assertTrue(corrections.faults([bad]))
        self.assertTrue(corrections.faults([good, good]))
        with self.assertRaises(ValueError):
            corrections.Corrections([{**good, "reason": "because"}], build.person_key, minutes.place)

    def test_a_meeting_that_isnt_there(self):
        f = use({"id": "a", "kind": "speech", "meeting": 5, "at": 5, "secs": 5, "hide": True})
        self.assertEqual(f.wrong(), ["a"])


class Leaders(unittest.TestCase):
    def test_a_new_depute_leader(self):
        d = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (d / "minutes").mkdir()
        with mock.patch.object(build, "DATA", d):
            for text, found in (("To thank the Depute Leader for the update.", 0), ("To appoint Councillor Osler to the Pensions Committee.", 0),
                                ("To appoint Councillor Osler as Deputy Council Leader.", 7), ("To appoint Councillor Osler as Depute Leader of the Council.", 7)):
                (d / "minutes/7.json").write_text(json.dumps({"items": [{"text": [text]}]}))
                self.assertEqual(build.depute_decided(), found, text)


class Sites(unittest.TestCase):
    """Whole builds, in a throwaway copy."""

    def make(self, rows, leaders={}):
        d = Path(self.enterContext(tempfile.TemporaryDirectory()))
        shutil.copytree(HERE / "static", d / "static")
        (d / "static/corrections.json").write_text(json.dumps(rows))
        if leaders:
            (d / "static/leaders.json").write_text(json.dumps({**json.loads((HERE / "static/leaders.json").read_text()), **leaders}))
        with mock.patch.multiple(build, STATIC=d / "static", SITE=d / "site"), mock.patch("builtins.print"):
            self.fixes = build.fixes(fresh=True)
            build.pages("https://example.test/")
        return d / "site"

    def front(self, *debates, **more):
        top = build.latest_full_council()["id"]
        return {"id": "f", "kind": "front", "council": top, "debates": list(debates), **more}

    def test_one_of_each(self):
        child = next(d for d in said(OCT) if "North Edinburgh Childcare Closure" in d["title"])
        it = max(raw(OCT)["items"], key=lambda it: len(it["sp"]))
        only = raw(DEC)
        p = next(p for p, n in build.Counter(sp[0] for x in only["items"] for sp in x["sp"]).items() if n == 1)
        (at, secs), name = next(sp[1:] for x in only["items"] for sp in x["sp"] if sp[0] == p), only["people"][p][0]
        site = self.make([
            {"id": "a", "kind": "speech", "meeting": DEC, "at": 9714, "was": "Cllr Tim Pogson", "now": "Hal Osler"},
            {"id": "b", "kind": "speech", "meeting": DEC, "at": at, "secs": secs, "hide": True},
            {"id": "c", "kind": "item", "meeting": DEC, "at": 9620, "was": SUMMER, "title": "Summerhall’s future"},
            {"id": "d", "kind": "split", "meeting": OCT, "inside": it["text"], "at": it["sp"][len(it["sp"]) // 2][1], "title": "North Edinburgh Childcare", "minute": corrections.number(child["url"])},
            {"id": "e", "kind": "name", "was": "Elliot", "now": "Ruth Elliott"},
            {"id": "g", "kind": "councillor", "councillor": 115, "was": {"name": "Kevin Lang"}, "now": {"name": "Kevin Langley"}},
        ], {"depute": "Mandy Watt", "provost": {"was": "Robert Aldridge", "now": "Hal Osler"}})
        self.assertEqual(self.fixes.wrong(), [])
        self.assertFalse((site / "corrections.json").exists())
        index = json.loads((site / "index.json").read_text())
        titles = [t for m in index["meetings"] for t, *_ in m["items"]]
        self.assertIn("Summerhall’s future", titles)
        self.assertNotIn(SUMMER, titles)
        self.assertIn("North Edinburgh Childcare", titles)
        meeting = json.loads((site / "meetings/2026-12-10-full-council/meeting.json").read_text())
        self.assertNotIn(name, [n for n, _ in meeting["people"]])
        self.assertTrue((site / "councillors/kevin-langley/index.html").exists())
        self.assertTrue((site / "faces/kevin-langley.jpg").exists())
        self.assertIn('"../../councillors/kevin-langley/"', (site / "councillors/kevin-lang/index.html").read_text())     # old links still work
        new = next(p.name for p in (site / "meetings/2026-12-10-full-council").iterdir() if p.is_dir() and p.name.startswith("summerhall-s"))
        self.assertIn(f"/{new}/", (site / "meetings/2026-12-10-full-council/summerhall/index.html").read_text())
        self.assertNotIn("/councillors/kevin-lang/", (site / "sitemap.xml").read_text())
        posts = json.loads((site / "posts.json").read_text())
        self.assertEqual((posts["depute"], posts["provost"]), ("mandy-watt", "hal-osler"))
        self.assertTrue(posts["posts"]["kevin-langley"]["chairs"] or posts["posts"]["kevin-langley"]["sits"])

    def test_a_councillor_leaves(self):
        before = build.load(HERE / "data/councillors.json", {})
        after = build.keep(before, {k: p for k, p in build.still_here(before).items() if k != "kevin lang"})
        real = build.load
        with mock.patch.object(build, "load", lambda p, d: after if p.name == "councillors.json" else real(p, d)):
            site = self.make([])
        people = {p["name"]: p for p in json.loads((site / "councillors.json").read_text())}
        self.assertEqual([people["Kevin Lang"][k] for k in ("now", "ward", "party", "photo")], [0, "Almond", "Scottish Liberal Democrats", 1])
        self.assertEqual((people["Kate Campbell"]["now"], people["Kate Campbell"]["ward"]), (0, "Portobello / Craigmillar"))
        self.assertIn("Former councillor for Almond, Scottish Liberal Democrats", (site / "councillors/kevin-lang/index.html").read_text())
        self.assertNotIn("Former", (site / "councillors/hal-osler/index.html").read_text())
        self.assertNotIn("kevin-lang", json.loads((site / "posts.json").read_text())["posts"])

    def test_also_an_mp_or_msp(self):
        old = next(p["name"] for p in json.loads((self.make([]) / "councillors.json").read_text()) if not p["now"])
        page = lambda site, name: (site / "councillors" / build.slug(build.person_key(name)) / "index.html").read_text()
        rows = [{"id": "a", "kind": "also", "name": "Hal Osler", "post": "an MSP", "area": "Somewhere & Beyond", "link": "https://www.parliament.scot/msps/current-and-previous-msps/hal-o'sler"},
                {"id": "b", "kind": "also", "name": old, "post": "the MP", "area": "Elsewhere", "link": "https://members.parliament.uk/member/12"}]
        site = self.make(rows)
        self.assertIn("Hal Osler is also <a", page(site, "Hal Osler"))
        self.assertIn(f"{old} is now <a", page(site, old))
        self.assertEqual({p["name"]: p["also"][1] for p in json.loads((site / "councillors.json").read_text()) if "also" in p}, {"Hal Osler": "Somewhere & Beyond", old: "Elsewhere"})
        self.assertEqual((self.fixes.state["a"], self.fixes.wrong()), ("fits", []))
        lang = next(c for c in build.load(HERE / "data/councillors.json", {}).values() if c["name"] == "Kevin Lang")            # follows a corrected name
        site = self.make([{**rows[0], "name": "Kevin Lang"}, {"id": "c", "kind": "councillor", "councillor": int(lang["id"]), "was": {"name": "Kevin Lang"}, "now": {"name": "Kevin Langley"}}])
        self.assertIn("Kevin Langley is also <a", page(site, "Kevin Langley"))
        self.make([{**rows[0], "name": "No Such Person"}])
        self.assertEqual(self.fixes.wrong(), ["a"])
        for bad in ({"post": "MSP"}, {"post": "the MP"}, {"link": "https://example.org/"}, {"link": "https://www.parliament.scot.example.org/msps/current-and-previous-msps/x"}, {"area": ""}, {"why": "x"}):
            self.assertTrue(corrections.faults([{**rows[0], **bad}]))
        self.assertTrue(corrections.faults([rows[0], {**rows[0], "id": "z"}]))

    def test_front_page(self):
        usual = json.loads((self.make([]) / "index.json").read_text())["front"]
        picked = {"meeting": DEC, "at": 9620, "item": SUMMER, "title": "Summerhall’s future", "line": "Councillors **disagreed**", "speakers": ["Hal Osler", "Steve Burgess"]}
        index = json.loads((self.make([self.front(picked), {"id": "i", "kind": "intro", "text": "**Full Council** in brief"}]) / "index.json").read_text())
        leads = index["front"]["leads"]
        self.assertEqual(index["front"]["intro"], "**Full Council** in brief")
        self.assertEqual((len(leads), leads[0]["title"], leads[0]["line"]), (5, "Summerhall’s future", "Councillors **disagreed**"))
        self.assertEqual([index["people"][p]["name"] for p, _, _ in leads[0]["who"]], ["Hal Osler", "Steve Burgess"])
        self.assertEqual(len({x["item"] for x in leads}), 5)
        self.assertEqual(self.fixes.wrong(), [])
        for ended in (self.front(picked, until="2026-01-01"), {**self.front(picked), "council": OCT}):
            self.assertEqual(json.loads((self.make([ended]) / "index.json").read_text())["front"], usual)
            self.assertEqual((self.fixes.state["f"], self.fixes.wrong()), ("ended", []))
        gone = json.loads((self.make([self.front({**picked, "item": "No such debate"})]) / "index.json").read_text())["front"]
        self.assertEqual([x["item"] for x in gone["leads"]], [x["item"] for x in usual["leads"]])
        self.assertEqual(self.fixes.wrong(), ["f"])

    def test_another_meetings_front_page(self):
        roster = build.councillors_now()
        m, found = next((m, d) for m, _ in build.all_meetings() if m["title"] != "City of Edinburgh Council" and 0 < len(d := build.debates(m, roster)) < 5)
        it = build.joined(m["items"], anywhere=True)[found[0][0]]
        pick = {"meeting": m["id"], "at": it["s"], "item": it["text"]}
        front = json.loads((self.make([self.front(pick, intro="About [this](https://example.org/)"), {"id": "i", "kind": "intro", "text": "Not here"}]) / "index.json").read_text())["front"]
        self.assertEqual((front["id"], front["intro"], len(front["leads"])), (m["id"], "About [this](https://example.org/)", len(found)))     # fewer than five: only its own
        self.assertEqual(self.fixes.wrong(), [])
        self.assertTrue(corrections.faults([self.front(pick, {"meeting": DEC, "at": 9620, "item": SUMMER})]))       # never two meetings
        json.loads((self.make([self.front({**pick, "meeting": 5})]) / "index.json").read_text())                     # a meeting that isn't there: the usual page
        self.assertEqual(self.fixes.wrong(), ["f"])

    def test_full_council_introduction_lasts(self):
        intro = {"id": "i", "kind": "intro", "text": "**Full Council** in brief"}
        for rows in ([intro], [intro, self.front({"meeting": DEC, "at": 9620, "item": SUMMER}, until="2026-01-01")]):       # whatever happens to the debates
            self.assertEqual(json.loads((self.make(rows) / "index.json").read_text())["front"]["intro"], intro["text"])
            self.assertEqual(self.fixes.wrong(), [])
        self.assertTrue(corrections.faults([intro, {**intro, "id": "j"}]))

    def test_notice(self):
        note = {"id": "n", "kind": "notice", "text": "**Some** videos __aren’t__ playing. [More](https://example.org/a_b)"}
        self.assertEqual(json.loads((self.make([note]) / "index.json").read_text())["notice"], note["text"])
        self.assertEqual(self.fixes.wrong(), [])
        self.assertNotIn("notice", json.loads((self.make([{**note, "until": "2026-01-01"}]) / "index.json").read_text()))
        self.assertEqual((self.fixes.state["n"], self.fixes.wrong()), ("ended", []))
        for bad in ({"text": ""}, {"text": "a\nb"}, {"text": "[x](javascript:alert(1))"}, {"text": "[x](http://example.org)"}, {"text": "x" * 601}, {"until": "soon"}):
            self.assertTrue(corrections.faults([{**note, **bad}]))
        self.assertTrue(corrections.faults([note, {**note, "id": "o"}]))


if __name__ == "__main__":
    unittest.main()
