"""Tests for the content toolchain. Run: python tools/content/test_tools.py   (or -m unittest)"""
from __future__ import annotations

import contextlib
import io
import json
import shutil
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import build_db  # noqa: E402
import infobox  # noqa: E402
import style_lint  # noqa: E402
import validate  # noqa: E402
from lorelib import load_type_overrides, norm, sort_key, split_scope  # noqa: E402
from refs import Registry, Resolver  # noqa: E402

FIX = HERE / "fixtures"
DATA = FIX / "data"
REG = FIX / "registry.jsonl"
FC = "fixture-s-creed"
BS = "fixture-s-creed-brotherhood-of-stubs"


def run(main, argv):
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        code = main(argv)
    return code, buf.getvalue()


def vrun(*paths, extra=()):
    return run(validate.main, [*map(str, paths), "--data", str(DATA), "--registry", str(REG), "--no-length", *extra])


def lrun(*paths):
    return run(style_lint.main, [*map(str, paths), "--data", str(DATA), "--registry", str(REG)])


class ResolverTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.r = Resolver(Registry.load(REG), {})

    def test_orders(self):
        r = self.r
        self.assertEqual(r.resolve("id:testa-fixturo").id, "testa-fixturo")
        self.assertIsNone(r.resolve("id:no-such-thing"))
        self.assertEqual(r.resolve("Testa Fixturo").via, "title")
        self.assertEqual(r.resolve("Fixturo").via, "redirect")
        self.assertEqual(r.resolve("emile fixturo").id, "emile-fixturo")          # diacritics and case
        self.assertEqual(r.resolve("cafe d\u2019epreuve").id, "cafe-d-epreuve")    # curly apostrophe, no accents
        self.assertEqual(r.resolve("Fixture\u2019s_Creed").id, FC)                 # underscore plus curly apostrophe
        self.assertEqual(r.resolve("twin NAME").id, "twin-b")                      # most inlinks wins
        self.assertEqual(r.resolve("Twin name").id, "twin-b")                      # exact title beats normalised
        self.assertEqual(r.resolve("Twin Name").id, "twin-a")
        self.assertIsNone(r.resolve("Nobody At All"))

    def test_authored_without_registry(self):
        from lorelib import Authored
        r = Resolver(Registry.load(REG), {"theory-x": Authored("theory-x", "theory", "The X theory")})
        self.assertEqual(r.resolve("theory-x").id, "theory-x")
        self.assertEqual(r.resolve("The X theory").id, "theory-x")
        self.assertEqual(r.resolve("id:theory-x").id, "theory-x")

    def test_scope_split_with_colon_titles(self):
        is_media = lambda t: t in ("Fixture's Creed", "Fixture's Creed: Brotherhood of Stubs")
        self.assertEqual(split_scope("@Fixture's Creed: Brotherhood of Stubs: Ashes", is_media),
                         ("Fixture's Creed: Brotherhood of Stubs", "Ashes"))
        self.assertEqual(split_scope("@Fixture's Creed: Ashes", is_media), ("Fixture's Creed", "Ashes"))
        self.assertEqual(split_scope("plain", is_media), (None, "plain"))

    def test_near(self):
        self.assertIn("Mario Mockito", self.r.near("Mario Mockitto"))


class GoodFixtureTests(unittest.TestCase):
    def test_validates_without_errors(self):
        code, out = vrun(DATA)
        self.assertEqual(code, 0, out)
        warns = [l for l in out.splitlines() if l.startswith("WARN")]
        allowed = ("Nonexistent Person", "Ghost Nobody")
        for w in warns:
            self.assertTrue(any(a in w for a in allowed), "unexpected warning: " + w)
        self.assertEqual(len(warns), 2, out)

    def test_lints_clean(self):
        code, out = lrun(DATA)
        self.assertEqual(code, 0, out)

    def test_quiet_and_json(self):
        code, out = vrun(DATA, extra=["--quiet"])
        self.assertNotIn("WARN", out)
        code, out = vrun(DATA, extra=["--json"])
        j = json.loads(out)
        self.assertEqual(j["errors"], 0)
        self.assertEqual(j["warnings"], 2)

    def test_length_warning(self):
        code, out = run(validate.main, [str(DATA / "entities/character/testa-fixturo.json"), "--data", str(DATA), "--registry", str(REG)])
        self.assertEqual(code, 0)
        self.assertIn("words of section prose", out)

    def test_subprocess_smoke(self):
        import subprocess
        for tool in ("validate.py", "style_lint.py"):
            p = subprocess.run([sys.executable, str(HERE / tool), str(DATA / "entities/character/mario-mockito.json"),
                                "--data", str(DATA), "--registry", str(REG)], capture_output=True, text=True, encoding="utf-8")
            self.assertEqual(p.returncode, 0, p.stdout + p.stderr)


class BadFixtureTests(unittest.TestCase):
    def test_cases(self):
        cases = json.loads((FIX / "bad" / "cases.json").read_text(encoding="utf-8"))
        self.assertGreater(len(cases), 60)
        for c in cases:
            with self.subTest(case=c["name"]):
                f = FIX / c["file"]
                if c["tool"] == "validate":
                    code, out = vrun(f)
                    lines = [l for l in out.splitlines() if l.startswith(c["level"])]
                    hit = [l for l in lines if f"  {c['expect']}  " in l and c["contains"].lower() in l.lower()]
                    self.assertTrue(hit, f"expected {c['level']} {c['expect']} containing {c['contains']!r}; got:\n{out}")
                    if c["level"] == "ERROR":
                        self.assertEqual(code, 1)
                else:
                    code, out = lrun(f)
                    if c["level"] == "CLEAN":
                        self.assertEqual(code, 0, out)
                    elif c["level"] == "EXEMPT":
                        self.assertEqual(code, 0, out)
                        self.assertIn("EXEMPT", out)
                        self.assertIn(c["contains"], out)
                    else:
                        self.assertEqual(code, 1, out)
                        self.assertTrue(any(f"  {c['contains']}  " in l and c["expect"] in l for l in out.splitlines()), out)


def irow(typ, tmpl=None, cats=(), era=(), subtype=None, **ib):
    """A small registry row for infobox tests."""
    return {"id": "x", "title": "X", "type": typ, "subtype": subtype, "infobox_template": tmpl, "infobox": dict(ib),
            "categories": list(cats), "era": list(era), "inlinks": 1}


KNOWN = {"Florence": "location", "Venice": "location", "Pope": "concept"}.get


class DateTests(unittest.TestCase):
    def d(self, text):
        r = infobox.parse_date(text)
        return None if r is None else (r["year"], r.get("month"), r.get("day"), bool(r.get("circa")), r["label"])

    def test_single_dates(self):
        self.assertEqual(self.d("24 June 1459"), (1459, 6, 24, False, "24 June 1459"))
        self.assertEqual(self.d("July 3, 1187"), (1187, 7, 3, False, "3 July 1187"))
        self.assertEqual(self.d("March 1717"), (1717, 3, None, False, "March 1717"))
        self.assertEqual(self.d("c. 1285 BCE"), (-1285, None, None, True, "c. 1285 BCE"))
        self.assertEqual(self.d("c.2306"), (2306, None, None, True, "c. 2306"))
        self.assertEqual(self.d("15 March 44 BCE"), (-44, 3, 15, False, "15 March 44 BCE"))
        self.assertEqual(self.d("886 CE"), (886, None, None, False, "886 CE"))
        self.assertEqual(self.d("75,000 BCE"), (-75000, None, None, False, "75,000 BCE"))
        self.assertEqual(self.d("2013-10-29"), (2013, 10, 29, False, "29 October 2013"))

    def test_refused(self):
        for bad in ("1790s", "845/848", "14th century", "Mid-19th century", "bef. 1791", "between 2011\u20132016", "1459?",
                    "30 February 1500", "c. 90s BCE", "5", "Unknown", "c.2306 Isu Era", "31 April 1200", "99999"):
            self.assertIsNone(infobox.parse_date(bad), bad)

    def test_ranges(self):
        def span(t):
            r = infobox.parse_span(t)
            return None if r is None else (r[0]["label"], r[1]["label"] if r[1] else None, r[2])
        self.assertEqual(span("7 June \u2013 15 July 1099"), ("7 June 1099", "15 July 1099", False))
        self.assertEqual(span("16\u201317 June 1429"), ("16 June 1429", "17 June 1429", False))
        self.assertEqual(span("May\u2013July 1755"), ("May 1755", "July 1755", False))
        self.assertEqual(span("427 BCE\u2013426 BCE"), ("427 BCE", "426 BCE", False))
        self.assertEqual(span("480-479 BCE"), ("480 BCE", "479 BCE", False))
        self.assertEqual(span("1757 - 1763"), ("1757", "1763", False))
        self.assertEqual(span("1770 \u2013 present"), ("1770", None, True))
        self.assertEqual(span("9 July 1702"), ("9 July 1702", None, False))
        self.assertIsNone(span("1763 - 1757"))
        self.assertIsNone(span("1 \u2013 2 \u2013 3"))
        self.assertIsNone(span("November 1919; January 1920"))


class InfoboxTests(unittest.TestCase):
    def facts(self, row, known=KNOWN):
        return infobox.facts_from_infobox(row, known)

    def test_character_dates_refs_and_places(self):
        f = self.facts(irow(
            "character", "character infobox",
            birth="24 June 1459<ref name=\"Birth\">''[[Assassin's Creed II]]'' \u2013 [[The Birth of an Assassin]]</ref><br>[[Florence]], [[Republic of Florence]]",
            death="30 November 1524 {{c|aged 65}}<ref name=\"E\">''[[Encyclopedia]]''</ref><br>Florence, Republic of Florence",
            species="[[Human]]", voice="[[Roger Craig Smith]]"))
        self.assertEqual(f["born"], {"year": 1459, "month": 6, "day": 24, "label": "24 June 1459", "place": "Florence"})
        self.assertEqual(f["died"], {"year": 1524, "month": 11, "day": 30, "label": "30 November 1524", "place": "Florence"})  # plain name, known page
        self.assertEqual((f["species"], f["voice"]), ("human", "Roger Craig Smith"))
        self.assertNotIn("<", json.dumps(f))

    def test_character_ugly_dates(self):
        f = self.facts(irow("character", "character infobox",
                            birth="c. 525 BCE<br />[[Sanctuary of Eleusis|Eleusis]], [[Attika]], [[Greece]]",
                            death="1669 (aged 38-39)<br>{{Wiki|Dari\u00e9n Province|Dari\u00e9n}}, {{Wiki|New Spain}}"))
        self.assertEqual(f["born"], {"year": -525, "circa": True, "label": "c. 525 BCE", "place": "Sanctuary of Eleusis"})
        self.assertEqual(f["died"], {"year": 1669, "label": "1669"})            # place is only external pages: left out
        for text in ("1790s", "c. 90s BCE<br>[[Rome]]", "845/848<br>[[Wessex]]", "between 2011\u20132016",
                     "c.2306 [[Isu Era|IE]] (c.75,000 BCE)<br>[[X]]", "1480 {{c|disputed}}<br>[[Rome]]"):
            self.assertNotIn("born", self.facts(irow("character", "character infobox", birth=text)), text)
        self.assertEqual(self.facts(irow("character", "character infobox", birth="[[Arkadia]], [[Greece]]")), {})   # place without a date
        f = self.facts(irow("character", "character infobox", birth="1500", death="1400"))     # born after died: both dropped
        self.assertNotIn("born", f)
        self.assertNotIn("died", f)

    def test_affiliations_nested_and_piped(self):
        f = self.facts(irow(
            "character", "character infobox",
            affiliates="*[[House of Auditore]]\n*[[Assassins]]\n**[[Italian Brotherhood of Assassins|Italian Brotherhood]]\n***[[Assassin Council]]\n"
                       "**[[Spanish Brotherhood of Assassins|Spanish Brotherhood]]<ref name=\"A\">''[[X]]''</ref>\n*[[Thief|Italian Thieves Guild]]\n"
                       "*Athenian aristocracy\n*{{Wiki|Hohenstaufen}}\n*[[Jackdaw]] crew"))
        self.assertEqual([a["group"] for a in f["affiliations"]],
                         ["House of Auditore", "Assassins", "Italian Brotherhood of Assassins", "Assassin Council", "Spanish Brotherhood of Assassins"])

    def test_species_and_voice(self):
        sp = lambda v: self.facts(irow("character", "character infobox", species=v)).get("species")
        self.assertEqual(sp("[[Isu]]<ref name=\"J\" />"), "isu")
        self.assertEqual(sp("[[Human]] {{c|[[Hybrid]]}}"), "hybrid")
        self.assertEqual(sp("[[Human]] {{c|[[Sage]]}}"), "human")
        self.assertIsNone(sp("[[Dwarf|Dwarves]]"))
        vc = lambda v: self.facts(irow("character", "character infobox", voice=v)).get("voice")
        self.assertEqual(vc("[[A One]]<br>B Two"), "A One, B Two")
        self.assertIsNone(vc("EN: [[A One]]<br>FR: [[B Two]]"))

    def test_era_from_dates_then_categories(self):
        p = infobox.record_profile(irow("character", "character infobox", cats=["1459 births", "1498 deaths"], birth="1458"))
        self.assertEqual((p["era_start"], p["era_end"]), (1458, 1498))               # parsed date wins, category fills the gap
        p = infobox.record_profile(irow("character", None, cats=["1225 BCE deaths", "1285 BCE births"]))
        self.assertEqual((p["era_start"], p["era_end"]), (-1285, -1225))
        p = infobox.record_profile(irow("character", None, cats=["1630s births", "Isu Era births", "1635 births", "1640 births"]))
        self.assertEqual((p["era_start"], p["era_end"]), (None, None))               # two different birth years: refuse

    def test_character_tagline_never_gives_the_ending(self):
        p = infobox.record_profile(irow("character", "character infobox", birth="1459<br>[[Florence]]", death="1498<br>[[Florence]]"))
        self.assertEqual(p["tagline"], "Born 1459, Florence")
        self.assertNotIn("1498", p["tagline"])
        self.assertIsNone(infobox.record_profile(irow("character", "character infobox", species="[[Human]]"))["tagline"])

    def test_location(self):
        f = self.facts(irow("location", "landmarks infobox", location="[[Antico District]], [[Rome]], [[Italy]]", dateconstructed="82 CE",
                            datedestroyed="1796"))
        self.assertEqual((f["kind"], f["parent"], f["status"]), ("landmark", "Antico District", "Destroyed in 1796"))
        p = infobox.record_profile(irow("location", "landmark infobox", location="Chichen Itza, [[Mexico]]", dateconstructed="800 - 1100 AD"))
        self.assertEqual(p["facts"]["parent"], "Mexico")
        self.assertEqual((p["era_start"], p["era_end"]), (800, None))
        self.assertEqual(self.facts(irow("location", "location infobox", state="[[Spain|Kingdom of Spain]]"))["parent"], "Spain")
        self.assertNotIn("parent", self.facts(irow("location", "location infobox", state="Ancient [[Anatolia]]")))
        self.assertEqual(self.facts(irow("location", "landmark infobox", location="Rich District, Venice"))["parent"], "Venice")
        self.assertEqual(self.facts(irow("location", None, era=["Landmarks"])), {"kind": "landmark"})
        self.assertEqual(self.facts(irow("location", None, cats=["Cities in Italy"])), {"kind": "city"})
        self.assertEqual(self.facts(irow("location", "country infobox", region="[[Europe|Southern Europe]]"))["kind"], "country")
        self.assertNotIn("status", self.facts(irow("location", "landmark infobox", dateconstructed="408 BCE, reconstructed in 110 CE")))
        self.assertIsNone(infobox.record_profile(irow("location", "landmark infobox", dateconstructed="408 BCE, reconstructed in 110 CE"))["era_start"])

    def test_faction(self):
        f = self.facts(irow("faction", "faction infobox", headquarters="[[Venice]] {{c|1269-1324}}<br>[[Monteriggioni]] {{c|1324-1500}}",
                            leader="[[Mentor]]", formed="c. 1129", collapsed="2000", parent="[[Templars]]"))
        self.assertNotIn("headquarters", f)                                          # several seats: no single answer
        self.assertEqual(f["leaders"], [{"who": "Mentor"}])
        self.assertEqual((f["founded"]["year"], f["founded"]["circa"], f["dissolved"]["year"], f["parent"]), (1129, True, 2000, "Templars"))
        f = self.facts(irow("faction", "faction infobox", headquarters="[[Alhambra Music Hall]] {{c|until 1868}}", parent="{{Wiki|A}}, {{Wiki|B}}",
                            leader="*[[Grand Master of the Templar Order|Grand Master]]\n*Pope\n*[[Assassins|Hidden Ones]]\n*Somebody Unknown"))
        self.assertNotIn("headquarters", f)                                          # an annotation may limit it in time
        self.assertNotIn("parent", f)
        self.assertEqual([x["who"] for x in f["leaders"]], ["Grand Master of the Templar Order", "Pope"])
        p = infobox.record_profile(irow("faction", "faction infobox", headquarters="[[Rome]]", active="46 BCE \u2013 c. 476 CE"))
        self.assertEqual((p["era_start"], p["era_end"]), (-46, 476))
        self.assertEqual(p["tagline"], "Headquarters: Rome")
        r = self.facts(irow("faction", "regime infobox", capital="[[Buenos Aires]]", date_founded="618", date_dissolved="907"))
        self.assertEqual((r["kind"], r["headquarters"], r["founded"]["year"], r["dissolved"]["year"]), ("government", "Buenos Aires", 618, 907))

    def test_artifact(self):
        f = self.facts(irow("artifact", "item infobox", type="[[Piece of Eden]] ([[Apples of Eden|Apple]])", created="[[Isu]]",
                            powers="*Illusion projection\n*Mind control<ref name=\"x\">''[[Y]]''</ref>\n*Opening the [[Vatican Vault]]",
                            current="Destroyed", destroyed="15 November 2017<ref>''[[Z]]''</ref>"))
        self.assertEqual(f, {"kind": "piece-of-eden", "made_by": "Isu", "powers": ["Illusion projection", "Mind control", "Opening the Vatican Vault"],
                             "status": "Destroyed (15 November 2017)"})
        f = self.facts(irow("artifact", "item infobox", type="[[Pieces of Eden|Isu technology]]", created="[[Isu]] {{c|possibly [[Consus]]}}",
                            powers="'''Separate:'''\n*Illusion projection\n'''Combined:'''\n*Seeing the past"))
        self.assertEqual(f, {"kind": "isu-technology"})                              # grouped powers and an unsure maker are dropped
        self.assertEqual(self.facts(irow("artifact", None, cats=["Pieces of Eden"])), {"kind": "piece-of-eden"})

    def test_event(self):
        f = self.facts(irow("event", "battle infobox", date="16\u201317 June 1429", place="[[Beaugency]], [[Kingdom of France]]",
                            result="French victory", conflict="[[Hundred Years' War]]"))
        self.assertEqual((f["start"]["label"], f["end"]["label"], f["place"], f["outcome"], f["part_of"]),
                         ("16 June 1429", "17 June 1429", "Beaugency", "French victory", "Hundred Years' War"))
        f = self.facts(irow("event", "war infobox", begin="9 July 1702", end="11 July 1715", place="[[Europe]], [[North America]]",
                            result="Treaties of Utrecht, Rastatt, Baden: Austria, Great Britain and the Dutch Republic recognise Philip"))
        self.assertEqual((f["start"]["year"], f["end"]["year"]), (1702, 1715))
        self.assertNotIn("place", f)                                                 # a war's place is a list of regions
        self.assertNotIn("outcome", f)                                               # long results are prose
        f = self.facts(irow("event", "battle infobox", date="5 October 1795", end="5 October 1795",
                            place="Europe, Egypt, Middle East, Atlantic Ocean", result="*Death of [[Cesare Borgia]]"))
        self.assertEqual(list(f), ["start"])                                         # same-day end, a list of places, a result that names a death
        f = self.facts(irow("event", "battle infobox", date="May\u2013September 751<ref name=\"W\"/>", end="9 July 1755"))
        self.assertEqual((f["start"]["label"], f["end"]["label"]), ("May 751 CE", "September 751 CE"))
        p = infobox.record_profile(irow("event", "event infobox", date="1757 - 1763", place="[[Frontier]], [[United States]]"))
        self.assertEqual((p["era_start"], p["era_end"], p["tagline"]), (1757, 1763, "Event, Frontier, 1757"))

    def test_media(self):
        f = self.facts(irow("media", "game infobox", subtype="game", Released="*July 7, 2014 {{C|{{Wiki|Oceania}}}}\n*August 21, 2014",
                            Developer="[[Ubisoft]]<br>GREE<br>PlayNext", Publisher="Ubisoft",
                            Platform="*{{Wiki|Android (operating system)|Android}}\n*{{Wiki|iOS}}"))
        self.assertEqual(f, {"kind": "game", "released": {"year": 2014, "month": 7, "day": 7, "label": "7 July 2014"},
                             "developer": "Ubisoft, GREE, PlayNext", "publisher": "Ubisoft", "platforms": ["Android", "iOS"]})
        f = self.facts(irow("media", "dlc infobox", subtype="dlc", Release="'''PS3'''\n*February 20, 2013\n'''Switch'''\n*May 22, 2019",
                            **{"Affiliated Title": "''[[Assassin's Creed III]]''",
                               "Publisher": "[[France|FR]]: Hachette<br>[[United States|US]]: [[Titan Books]]"}))
        self.assertEqual((f["kind"], f["released"]["label"], f["expands"]), ("dlc", "20 February 2013", "Assassin's Creed III"))
        self.assertNotIn("publisher", f)                                             # region-split values are dropped
        pd = {"publication date": "18 December 2018<ref name=\"p\">[https://x.invalid/a A]</ref><br />"}
        self.assertEqual(self.facts(irow("media", "comic issue infobox", subtype="comic", **pd))["released"]["year"], 2018)
        self.assertEqual(self.facts(irow("media", "podcast infobox", subtype="other"))["kind"], "audio")
        self.assertEqual(self.facts(irow("media", "board game infobox", subtype="other"))["kind"], "tabletop")
        self.assertEqual(self.facts(irow("media", None, subtype="dlc")), {"kind": "dlc"})
        self.assertEqual(infobox.record_profile(irow("media", "game infobox", subtype="game", Released="2013"))["tagline"], "Game released 2013")

    def test_concept_and_empty(self):
        self.assertEqual(self.facts(irow("concept")), {})
        self.assertEqual(self.facts(irow("character")), {})
        self.assertEqual(infobox.record_profile({"type": "character"})["facts"], {})   # a bare row

    def test_every_record_fact_passes_the_validator_shapes(self):
        """Facts from the infobox must be acceptable to the same checks authored facts get."""
        rows = [irow("character", "character infobox", birth="c. 525 BCE<br>[[Attika]]", death="1669 (aged 38-39)", species="[[Isu]]",
                     affiliates="*[[Assassins]]"),
                irow("faction", "faction infobox", formed="1 November 1478", collapsed="15 July 1834", headquarters="[[Rome]]", leader="[[Mentor]]"),
                irow("event", "battle infobox", date="7 June \u2013 15 July 1099", place="[[Jerusalem]]", result="Crusader victory"),
                irow("location", "landmark infobox", location="[[Paris]]", dateconstructed="1546"),
                irow("artifact", "item infobox", type="[[Piece of Eden]]", powers="*Mind control"),
                irow("media", "game infobox", subtype="game", Released="December 5, 2013", Platform="Android, iOS")]
        reg = Registry.load(REG)
        for r in rows:
            doc = {"type": r["type"], "facts": infobox.facts_from_infobox(r)}
            v = validate.Validator(DATA / "entities" / r["type"] / "x.json", validate.Ctx(Resolver(reg, {}), DATA, no_length=True))
            v.etype = r["type"]
            v.facts(doc, r["type"])
            self.assertEqual([f.line() for f in v.f if f.level == "ERROR"], [], r["type"])



def _reg_row(i, title, typ, **kw):
    r = {"id": i, "title": title, "type": typ, "subtype": None, "infobox_template": None, "infobox": {}, "categories": [], "inlinks": 3,
         "outlinks": [], "length": 500, "image": None, "redirects": [], "url": "https://fixture.invalid/wiki/" + title.replace(" ", "_"),
         "era": [], "class_rule": "x", "appearances": []}
    r.update(kw)
    return r


class PointedRecordTests(unittest.TestCase):
    """Pages of another registry type become records only when authored content points at them."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="animus-pointed-"))
        data = cls.tmp / "data"
        shutil.copytree(DATA, data)
        reg = cls.tmp / "registry.jsonl"
        rows = REG.read_text(encoding="utf-8").splitlines()
        extra = [_reg_row("fixture-blade", "Fixture Blade", "item", infobox_template="item infobox",
                          infobox={"type": "[[Piece of Eden]]", "created": "[[Isu]]"}, appearances=["fixture-s-creed"], inlinks=200),
                 _reg_row("fixture-idea", "Fixture Idea", "other"), _reg_row("fixture-era", "Fixture Era", "timeline"),
                 _reg_row("fixture-db", "Database: Fixture", "database"), _reg_row("fixture-studio", "Fixture Studio", "realworld"),
                 _reg_row("unpointed-item", "Unpointed Item", "item"), _reg_row("forced-thing", "Forced Thing", "item"),
                 _reg_row("fixture-moment", "Fixture Moment", "memory", appearances=["fixture-s-creed"])]
        reg.write_text("\n".join(rows + [json.dumps(r, ensure_ascii=False) for r in extra]) + "\n", encoding="utf-8")
        p = data / "entities/character/mario-mockito.json"
        d = json.loads(p.read_text(encoding="utf-8"))
        d["sections"][0]["body"] += " He sold a [[Fixture Blade]] and talked at the [[Fixture Studio]]."
        d["relations"].append({"to": "Fixture Idea", "kind": "ally-of"})
        p.write_text(json.dumps(d, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        p = data / "entities/character/testa-fixturo.json"
        d = json.loads(p.read_text(encoding="utf-8"))
        d["moments"][0]["refs"].append("Fixture Moment")
        p.write_text(json.dumps(d, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        p = data / "tour/tour-fixture-s-creed.json"
        d = json.loads(p.read_text(encoding="utf-8"))
        d["sections"][0]["places"].append("Database: Fixture")
        d["sections"][1]["featured"].append("Fixture Era")
        d["sections"][2]["featured"].append("Forced Thing")
        p.write_text(json.dumps(d, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        cls.ov = cls.tmp / "overrides.json"
        cls.ov.write_text(json.dumps({"Forced Thing": "concept", "Not A Page": "concept", "Fixture Idea": "wizard"}), encoding="utf-8")
        cls.out = cls.tmp / "p.db"
        code, cls.text = run(build_db.main, ["--data", str(data), "--registry", str(reg), "--out", str(cls.out), "--records", "--overrides", str(cls.ov)])
        assert code == 0, cls.text
        cls.db = sqlite3.connect(cls.out)

    @classmethod
    def tearDownClass(cls):
        cls.db.close()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def row(self, i):
        return self.db.execute("select type, subtype, status, tier, facts, wiki_title from entity where id=?", (i,)).fetchone()

    def test_mapping(self):
        t, sub, st, tier, facts, wt = self.row("fixture-blade")
        self.assertEqual((t, sub, st, tier, wt), ("artifact", "piece-of-eden", "record", 3, "Fixture Blade"))        # item -> artifact, tier from inlinks
        self.assertEqual(json.loads(facts)["kind"], "piece-of-eden")                                       # artifact extractor applies
        self.assertEqual(self.row("fixture-idea")[:3], ("concept", None, "record"))                         # other -> concept
        self.assertEqual(self.row("fixture-era")[:3], ("concept", None, "record"))                          # timeline -> concept
        self.assertEqual(self.row("fixture-db")[:3], ("concept", "database", "record"))                     # database -> concept/database
        self.assertEqual(self.row("fixture-moment")[:3], ("event", "memory", "record"))                     # memory -> event/memory
        self.assertEqual(self.db.execute("select media_id, role from appearance where entity_id='fixture-blade'").fetchall(), [(FC, "appears")])

    def test_only_what_is_pointed_at(self):
        self.assertIsNone(self.row("unpointed-item"))
        self.assertIsNone(self.row("fixture-studio"))                                                       # realworld stays out

    def test_links_resolve(self):
        body = json.loads(self.db.execute("select sections from entity where id='mario-mockito'").fetchone()[0])[0]["body"]
        self.assertIn("[[fixture-blade|Fixture Blade]]", body)
        self.assertIn("[[?Fixture Studio|Fixture Studio]]", body)
        self.assertEqual(self.db.execute("select count(*) from relation where kind='ally-of' and (src='fixture-idea' or dst='fixture-idea')").fetchone()[0], 1)
        self.assertIn(("fixture-moment",), self.db.execute("select entity_id from moment_ref").fetchall())
        refs = {r[0] for r in self.db.execute("select entity_id from tour_ref")}
        self.assertTrue({"fixture-db", "fixture-era"} <= refs)

    def test_overrides_file(self):
        self.assertEqual(self.row("forced-thing")[:3], ("concept", None, "record"))                         # forced type, reached via a tour section
        self.assertEqual(self.row("fixture-idea")[0], "concept")                                            # an invalid forced type is ignored

    def test_seed_overrides_and_registry(self):
        ov = load_type_overrides()
        self.assertEqual(ov["Hidden Blade"], "artifact")
        self.assertEqual(ov["Animus"], "concept")
        self.assertGreaterEqual(len(ov), 10)
        reg = Registry({"a": {"id": "a", "title": "Hidden Blade", "type": "item", "redirects": []}})
        self.assertEqual(reg.entries["a"]["type"], "artifact")                                              # default overrides apply
        self.assertEqual(Registry({"a": {"id": "a", "title": "Hidden Blade", "type": "item", "redirects": []}}, overrides={}).entries["a"]["type"], "item")

    def test_validator_accepts_overridden_folder(self):
        def types(overrides):
            reg = Registry.load(REG, overrides=overrides)
            v = validate.Validator(DATA / "entities/artifact/mock-apple.json", validate.Ctx(Resolver(reg, {}), DATA, no_length=True))
            doc = json.loads((DATA / "entities/artifact/mock-apple.json").read_text(encoding="utf-8"))
            v.entity(doc)
            return [f.message for f in v.f if f.pointer == "/type"]
        self.assertEqual(types({}), [])
        self.assertEqual(types({"Mock Apple": "artifact", "Apple of Mocking": "artifact"}), [])
        self.assertTrue(types({"Mock Apple": "artifact", "Apple of Mocking": "concept"}))                  # a mismatch is still reported



class BuildTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="animus-test-"))
        cls.plain = cls.tmp / "plain.db"
        cls.rec = cls.tmp / "rec.db"
        for out, extra in ((cls.plain, ["--wave", "7"]), (cls.rec, ["--records"])):
            code, text = run(build_db.main, ["--data", str(DATA), "--registry", str(REG), "--out", str(out), *extra])
            assert code == 0, text
            if out is cls.plain:
                cls.report = text
        cls.db = sqlite3.connect(cls.plain)
        cls.rdb = sqlite3.connect(cls.rec)

    @classmethod
    def tearDownClass(cls):
        cls.db.close()
        cls.rdb.close()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def q(self, sql, *a, db=None):
        return (db or self.db).execute(sql, a).fetchall()

    def one(self, sql, *a, db=None):
        return (db or self.db).execute(sql, a).fetchone()[0]

    def test_counts(self):
        c = lambda t, db=None: self.one(f"select count(*) from {t}", db=db)
        self.assertEqual(c("entity"), 10)
        self.assertEqual(c("entity", self.rdb), 16)          # + 6 record pages (the memory page is skipped)
        self.assertEqual(c("tour_chapter"), 5)
        self.assertEqual(c("tour_section"), 7)
        self.assertEqual(c("appearance"), 7)
        self.assertEqual(c("moment"), 7)
        self.assertEqual(c("relation"), 10)
        self.assertEqual(c("relation", self.rdb), 11)         # the born-in relation to the Cafe now has a target
        self.assertEqual(self.one("select count(*) from entity where status='record'", db=self.rdb), 6)
        self.assertEqual(self.one("select count(*) from search"), 10 + 7)
        self.assertIn("2 relations (target not in database)", self.report)
        self.assertIn("Nonexistent Person", self.report)
        self.assertIn("merged 5 duplicate relations", self.report)

    def test_meta(self):
        m = dict(self.q("select key, value from meta"))
        self.assertEqual(m["schema_version"], "1")
        self.assertEqual(m["content_wave"], "7")
        self.assertEqual(m["entity_count"], "10")
        self.assertEqual(m["full_count"], "10")
        self.assertEqual(m["record_count"], "0")
        mr = dict(self.q("select key, value from meta", db=self.rdb))
        self.assertEqual((mr["entity_count"], mr["full_count"], mr["record_count"]), ("16", "10", "6"))
        self.assertEqual(self.one("select wave from entity where id='testa-fixturo'"), 7)

    def test_schema_is_exact(self):
        expect = sqlite3.connect(":memory:")
        expect.executescript((HERE / "schema.sql").read_text(encoding="utf-8"))
        want = {r[0]: r[1] for r in expect.execute("select name, sql from sqlite_master where name not like 'sqlite_%' and name not like 'search_%'")}
        got = {r[0]: r[1] for r in self.db.execute("select name, sql from sqlite_master where name not like 'sqlite_%' and name not like 'search_%'")}
        self.assertEqual(want, got)

    def test_link_rewriting(self):
        secs = json.loads(self.one("select sections from entity where id='testa-fixturo'"))
        body = secs[0]["body"]
        self.assertIn("[[fixtureville|Fixtureville]]", body)                       # [[Target]] gets its text
        self.assertIn("[[mario-mockito|Mario Mockito]]", body)
        self.assertIn("[[?Nonexistent Person|Nonexistent Person]]", body)           # no entity
        self.assertIn("[[fixture-s-creed|Fixture's Creed]]", self.one("select summary from entity where id='testa-fixturo'"))
        shown = self.one("select summary from entity where id='mario-mockito'")
        self.assertIn("[[testa-fixturo|Testa Fixturo]]", shown)

    def test_page_without_entity_stays_unresolved_until_records(self):
        # Cafe d'Epreuve is a registry page with no authored file: unresolved link in plain build, resolved with --records
        ch = self.one("select featured from tour_section where id='tour-fixture-s-creed#03'")
        self.assertEqual(json.loads(ch), [{"id": "testa-fixturo", "name": "Testa Fixturo"}])
        places = json.loads(self.one("select places from tour_section where id='tour-fixture-s-creed#03'"))
        self.assertEqual(places[0]["id"], "fixtureville")
        self.assertNotIn("id", places[1])
        places_r = json.loads(self.one("select places from tour_section where id='tour-fixture-s-creed#03'", db=self.rdb))
        self.assertEqual(places_r[1], {"id": "cafe-d-epreuve", "name": "Caf\u00e9 d'\u00c9preuve"})

    def test_spoiler_scoping(self):
        secs = json.loads(self.one("select sections from entity where id='testa-fixturo'"))
        later = secs[1]["body"]
        self.assertIn(f"||@{FC}: She dies of old age in Fixtureville||", later)    # section media
        self.assertIn(f"||@{BS}: Her ashes are scattered at the Caf\u00e9 d'\u00c9preuve||", later)  # explicit, title has a colon
        both = secs[2]["body"]
        self.assertIn(f"||@{FC}: Younger members revered her as a founder||", both)
        self.assertIn(f"||@{BS}: older members blamed her for the schism||", both)
        tour = self.one("select body from tour_section where id='tour-fixture-s-creed#02'")  # chapter media default and explicit
        self.assertIn(f"||@{FC}: He sells it to the Order for a year of grain||", tour)
        self.assertIn(f"||@{BS}: The Order later returns it||", tour)
        # whole-item spoilers fall back to first_appearance
        sm = self.q("select spoiler, spoiler_media from moment where owner_id='testa-fixturo' and spoiler='major'")
        self.assertEqual(sm, [("major", FC)])
        self.assertEqual(self.q("select spoiler, spoiler_media from relation where src='emile-fixturo' and dst='mario-mockito'"), [("major", FC)])

    def test_relations_canonical_and_merged(self):
        rows = self.q("select src,dst,kind,src_label,dst_label,note from relation where kind='child-of'")
        self.assertEqual(rows, [("mario-mockito", "testa-fixturo", "child-of", "son", "father", None)])  # parent-of flipped, both labels kept
        rows = self.q("select src,dst,kind,src_label,dst_label,note from relation where kind='mentor-of'")
        self.assertEqual(rows, [("testa-fixturo", "emile-fixturo", "mentor-of", "mentor", "student", "Taught him to read cipher.")])
        # symmetric kinds are stored with src < dst, and labels follow the swap
        r = self.q("select src,dst,src_label,dst_label,certainty from relation where kind='ally-of'")
        self.assertEqual(r, [("emile-fixturo", "testa-fixturo", "comrade", "elder", "inferred")])
        self.assertIn("certainty differs", self.report)
        # killed-by flipped into killed
        r = self.q("select src,dst,kind,src_label,dst_label,spoiler from relation where kind='killed'")
        self.assertEqual(r, [("emile-fixturo", "mario-mockito", "killed", "killer", "victim", "major")])
        self.assertEqual(self.one("select count(*) from relation where kind in ('parent-of','killed-by','student-of','owned-by')"), 0)
        r = self.q("select src,dst,dst_label from relation where kind='owner-of'")
        self.assertEqual(r, [("testa-fixturo", "mock-apple", "relic")])
        # a dropped relation to a page with no entity returns once --records adds one
        self.assertEqual(self.one("select count(*) from relation where kind='born-in'"), 0)
        self.assertEqual(self.one("select count(*) from relation where kind='born-in' and dst='cafe-d-epreuve'", db=self.rdb), 1)
        r = self.q("select from_year, until_year from relation where kind='leader-of'")
        self.assertEqual(r, [(-30, 10)])

    def test_moments(self):
        rows = self.q("select seq, sort_key, label, circa, media_id, place_id from moment where owner_id='testa-fixturo' order by seq")
        self.assertEqual(rows[0][0], 0)
        self.assertAlmostEqual(rows[0][1], -49 + 2 / 12 + 14 / 372)
        self.assertAlmostEqual(sort_key(-47), -47.0)
        self.assertEqual(rows[1][3], 1)
        self.assertEqual(rows[0][4:], (FC, "fixtureville"))
        refs = {r[0] for r in self.q("select entity_id from moment_ref join moment on moment.id = moment_id where owner_id='testa-fixturo' and seq=0")}
        self.assertEqual(refs, {"testa-fixturo", "fixtureville", "mario-mockito"})
        t = self.q("select owner_id, year from moment where sort_key < 0 order by sort_key")
        self.assertEqual(t[:3], [("testa-fixturo", -49), ("testa-fixturo", -47), ("mock-apple", -47)])
        self.assertEqual(self.one("select count(*) from moment where sort_key is null"), 0)

    def test_appearances(self):
        r = self.q("select entity_id, media_id, role from appearance where entity_id='fixtureville'")
        self.assertEqual(r, [("fixtureville", FC, "main-setting")])
        self.assertEqual(self.one("select count(*) from appearance where media_id=?", BS), 1)

    def test_tour(self):
        order = [r[0] for r in self.q("select id from tour_chapter order by chrono_sort, id")]
        self.assertEqual(order, ["tour-fixture-isu-many", "tour-fixture-isu-prologue", "tour-fixture-s-creed", "tour-fixture-late-historical", "tour-fixture-modern-frame"])
        rel = self.one("select release_sort from tour_chapter where id='tour-fixture-s-creed'")
        self.assertAlmostEqual(rel, 2009 + 10 / 12 + 16 / 372)
        self.assertEqual([r[0] for r in self.q("select id from tour_section where chapter_id='tour-fixture-s-creed' order by seq")],
                         ["tour-fixture-s-creed#01", "tour-fixture-s-creed#02", "tour-fixture-s-creed#03"])
        refs = {r[0] for r in self.q("select entity_id from tour_ref where section_id='tour-fixture-s-creed#01'")}
        self.assertEqual(refs, {"testa-fixturo", "mario-mockito", "fixtureville"})
        self.assertEqual(json.loads(self.one("select threads from tour_chapter where id='tour-fixture-s-creed'")), ["thread-mock-apple-chain"])
        self.assertEqual(self.one("select media_id from tour_chapter where id='tour-fixture-s-creed'"), FC)
        self.assertEqual(json.loads(self.one("select protagonists from tour_chapter where id='tour-fixture-s-creed'")),
                         [{"id": "testa-fixturo", "name": "Testa Fixturo"}])
        self.assertEqual(self.one("select section_count from tour_chapter where id='tour-fixture-s-creed'"), 3)

    def test_facts_references(self):
        f = json.loads(self.one("select facts from entity where id=?", BS))
        self.assertEqual(f["expands"], {"id": FC, "name": "Fixture's Creed"})
        f = json.loads(self.one("select facts from entity where id=?", FC))
        self.assertEqual(f["modern_day"]["lead"], {"id": "mario-mockito", "name": "Mario Mockito"})
        self.assertEqual(f["protagonists"], [{"id": "testa-fixturo", "name": "Testa Fixturo"}])
        self.assertEqual(f["setting"]["places"], [{"id": "fixtureville", "name": "Fixtureville"}])
        self.assertEqual(f["play"]["hours"], {"story": 12, "everything": 25})
        self.assertIn("critics", f["reception"])
        self.assertEqual(self.one("select subtype from entity where id=?", FC), "game")
        t = json.loads(self.one("select facts from entity where id='testa-fixturo'"))
        self.assertEqual(t["born"]["place"], {"id": "fixtureville", "name": "Fixtureville"})
        self.assertEqual(t["affiliations"][0]["group"], {"id": "order-of-stubs", "name": "Order of Stubs"})
        self.assertEqual(t["first_appearance"], {"id": FC, "name": "Fixture's Creed"})
        self.assertEqual(json.loads(self.one("select facts from entity where id='mario-mockito'"))["died"]["killer"],
                         {"id": "emile-fixturo", "name": "\u00c9mile Fixt\u00fbro"})

    def test_entity_columns(self):
        r = self.q("select tier, era_start, era_end, era_label, sort_name, status, wiki_title, wiki_url from entity where id='emile-fixturo'")
        self.assertEqual(r, [(4, None, None, None, "emile fixturo", "full", "\u00c9mile Fixt\u00fbro", "https://fixture.invalid/wiki/\u00c9mile_Fixt\u00fbro")])
        self.assertEqual(self.one("select tier from entity where id='testa-fixturo'"), 2)
        self.assertEqual(self.one("select era_label from entity where id='testa-fixturo'"), "Late Republic")
        self.assertEqual(self.one("select sort_name from entity where id=?", BS), "fixture's creed: brotherhood of stubs")
        img = json.loads(self.one("select image from entity where id='testa-fixturo'"))
        self.assertEqual(img, {"kind": "wiki", "url": "https://img.invalid/testa-thumb.png", "credit": "Assassin's Creed Wiki",
                               "source_url": "https://fixture.invalid/wiki/Testa_Fixturo"})
        self.assertIsNone(self.one("select image from entity where id='mario-mockito'"))
        self.assertIsNone(self.one("select subtype from entity where id='testa-fixturo'"))
        self.assertEqual(self.one("select subtype from entity where id='thread-mock-apple-chain'"), "artifact")

    def test_records(self):
        r = self.q("select type, tier, status, facts, sections, wiki_title, wiki_url, image is not null from entity where id='nobody-recorded'", db=self.rdb)
        self.assertEqual(r, [("character", 4, "record", "{}", "[]", "Nobody Recorded", "https://fixture.invalid/wiki/Nobody_Recorded", 1)])
        self.assertEqual(self.one("select count(*) from entity where id='some-memory'", db=self.rdb), 0)  # not a lore type
        self.assertEqual(self.one("select count(*) from entity where id='twin-a'", db=self.rdb), 1)

    def test_aliases(self):
        n = {r[0] for r in self.q("select norm from alias where entity_id='emile-fixturo'")}
        self.assertEqual(n, {"emile fixturo", "emile"})
        kinds = dict(self.q("select norm, kind from alias where entity_id='testa-fixturo'"))
        self.assertEqual(kinds["testa fixturo"], "name")
        self.assertEqual(kinds["fixturo the elder"], "alias")
        self.assertEqual(kinds["t. fixturo"], "redirect")
        cafe = {r[0] for r in self.q("select norm from alias where entity_id='cafe-d-epreuve'", db=self.rdb)}
        self.assertIn("cafe d'epreuve", cafe)

    def test_mentions_and_inlinks(self):
        prose = self.q("select dst, weight from mention where src='testa-fixturo' and origin='prose' order by dst")
        self.assertIn(("mario-mockito", 1), prose)
        self.assertNotIn("testa-fixturo", [p[0] for p in prose])
        wiki = {r[0] for r in self.q("select dst from mention where src='testa-fixturo' and origin='wiki'")}
        self.assertEqual(wiki, {"mario-mockito", "order-of-stubs", "fixtureville", "mock-apple"})  # nobody-recorded has no entity in the plain build
        wiki_r = {r[0] for r in self.q("select dst from mention where src='testa-fixturo' and origin='wiki'", db=self.rdb)}
        self.assertIn("nobody-recorded", wiki_r)
        self.assertEqual(self.one("select inlinks from entity where id='testa-fixturo'"),
                         self.one("select count(distinct src) from mention where dst='testa-fixturo'"))
        self.assertGreaterEqual(self.one("select inlinks from entity where id='testa-fixturo'"), 5)

    def test_fts(self):
        ids = lambda term, db=None: {r[0] for r in (db or self.db).execute("select id from search where search match ?", (term,))}
        self.assertIn("emile-fixturo", ids("emile"))              # no accent in the query
        self.assertIn("emile-fixturo", ids("\u00c9mile"))         # accent in the query
        self.assertIn("emile-fixturo", ids("fixturo"))            # accent stripped from the indexed word
        self.assertIn("testa-fixturo", ids("senator"))
        self.assertIn("tour-fixture-s-creed#02", ids("cellar"))
        self.assertNotIn("[[", " ".join(r[0] for r in self.q("select body from search")))
        self.assertNotIn("||", " ".join(r[0] for r in self.q("select body from search")))
        self.assertIn("testa-fixturo", ids("fix*"))
        self.assertEqual(self.one("select kind from search where id='tour-fixture-s-creed#01'"), "tour")

    def test_record_facts_appearances_image_tier(self):
        e = self.q("select tier, status, subtype, era_start, era_end, tagline, image from entity where id='cristina-fixturo'", db=self.rdb)[0]
        self.assertEqual(e[:6], (3, "record", None, 1459, 1498, "Born 1459, Fixtureville"))        # 160 inlinks: tier 3
        self.assertEqual(json.loads(e[6])["url"], "https://img.invalid/cristina-thumb.png")
        f = json.loads(self.one("select facts from entity where id='cristina-fixturo'", db=self.rdb))
        place = {"id": "fixtureville", "name": "Fixtureville"}
        self.assertEqual(f["born"], {"year": 1459, "label": "1459", "place": place})
        self.assertEqual(f["died"], {"year": 1498, "label": "1498", "place": place})
        self.assertEqual(f["voice"], "Amber Fixturo")
        self.assertEqual(f["affiliations"], [{"group": {"id": "order-of-stubs", "name": "Order of Stubs"}},
                                             {"group": {"id": "nobody-recorded", "name": "Nobody Recorded"}}])
        apps = self.q("select media_id, role, note from appearance where entity_id='cristina-fixturo' order by media_id", db=self.rdb)
        self.assertEqual(apps, [(FC, "appears", None), (BS, "appears", None)])      # not the memory page, not the character page, no duplicate
        self.assertEqual(self.one("select tier from entity where id='fixture-tower'", db=self.rdb), 4)
        self.assertEqual(self.one("select count(*) from appearance where role='appears'"), 0)       # the plain build has no records

    def test_record_location(self):
        r = self.q("select subtype, tagline, era_start, era_end, facts from entity where id='fixture-tower'", db=self.rdb)[0]
        self.assertEqual(r[:4], ("landmark", "Landmark, Fixtureville", 1200, 1500))
        self.assertEqual(json.loads(r[4]), {"kind": "landmark", "parent": {"id": "fixtureville", "name": "Fixtureville"}, "status": "Destroyed in 1500"})

    def test_authored_entries_untouched_by_records(self):
        cols = "id,type,subtype,name,tagline,summary,canon,tier,era_start,era_end,era_label,facts,sections,trivia,image,sources,wiki_title,wiki_url,word_count"
        for eid in ("testa-fixturo", "mario-mockito", "fixture-s-creed", "order-of-stubs"):
            a = self.q(f"select {cols} from entity where id=?", eid)
            b = self.q(f"select {cols} from entity where id=?", eid, db=self.rdb)
            self.assertEqual(a, b, eid)
            self.assertEqual(self.one("select status from entity where id=?", eid, db=self.rdb), "full")
        self.assertEqual(self.q("select count(*) from appearance where entity_id='testa-fixturo' and role='appears'", db=self.rdb), [(0,)])

    def test_fts_keeps_spoilers_out_of_body(self):
        body = lambda i: self.one("select body from search where id=?", i)
        secret = lambda i: self.one("select secret from search where id=?", i)
        b, s_ = body("testa-fixturo"), secret("testa-fixturo")
        for phrase in ("old age", "ashes are scattered", "Younger members revered", "older members blamed", "Testa dies"):
            self.assertNotIn(phrase, b, phrase)
            self.assertIn(phrase, s_, phrase)
        self.assertIn("born in", b)                                    # ordinary text stays searchable
        self.assertIn("buries her without ceremony", b)                # text around a span stays in body
        self.assertIn("Testa is born in Fixtureville", b)              # a moment with no spoiler
        self.assertNotIn("@", s_)                                      # the @media-id: prefix is not indexed
        self.assertNotIn("||", b + s_)
        self.assertNotIn("[[", b + s_)
        # prose facts are indexed and classified like any other prose
        fb, fs = body(FC), secret(FC)
        self.assertIn("repetitive", fb)                                # reception.critics
        self.assertIn("Complaints centred on the ending", fb)          # reception.players
        self.assertIn("lighter than the series norm", fb)              # lore_notes
        self.assertIn("front for the senate", fs)
        self.assertNotIn("front for the senate", fb)
        self.assertIn("cellar", body("mock-apple"))                    # moment text
        self.assertIn("born on the same day", body("theory-testa-mario-twins"))      # theory claim
        self.assertIn("moves from a merchant", body("thread-mock-apple-chain"))      # thread premise
        self.assertIn("Keep every record", body("order-of-stubs"))                   # faction creed
        # tour rows classify inline spans the same way
        tb, ts = body("tour-fixture-s-creed#02"), secret("tour-fixture-s-creed#02")
        self.assertIn("flooded cellar", tb)
        self.assertNotIn("year of grain", tb)
        self.assertIn("year of grain", ts)
        self.assertIn("returns it", ts)

    def test_fts_queries_by_clearance(self):
        def ids(q):
            return {r[0] for r in self.db.execute("select id from search where search match ?", (q,))}
        self.assertIn("testa-fixturo", ids('"old age"'))                                   # unqualified: everything
        self.assertNotIn("testa-fixturo", ids('- secret : "old age"'))                     # not cleared: secret excluded
        self.assertNotIn("testa-fixturo", ids('{name aliases tagline body} : "old age"'))
        self.assertIn("testa-fixturo", ids('secret : "old age"'))
        self.assertIn("testa-fixturo", ids("- secret : fixtureville"))                     # ordinary words still found
        self.assertNotIn("tour-fixture-s-creed#02", ids("- secret : grain"))
        self.assertIn("tour-fixture-s-creed#02", ids("grain"))
        self.assertNotIn("fixture-s-creed", ids("- secret : senate"))
        self.assertIn("fixture-s-creed", ids("secret : senate"))

    def test_assets(self):
        rows = self.q("select entity_id, path, title, author, license, license_url, source_url, width, height, caption, sort from asset order by entity_id, sort")
        self.assertEqual(len(rows), 2)                                                      # fixture-tower is a record: skipped without --records
        self.assertEqual(rows[0], ("testa-fixturo", "fixtures/testa-bust.jpg", "Bust of Testa Fixturo", "A. Fixture", "CC BY-SA 4.0",
                                   "https://creativecommons.org/licenses/by-sa/4.0/", "https://fixture.invalid/commons/testa-bust", 800, 1200, "A marble bust.", 0))
        self.assertEqual((rows[1][1], rows[1][10]), ("fixtures/testa-coin.png", 1))
        self.assertIn("fixture-tower.json", self.report)                                    # the skipped file is reported
        self.assertEqual(json.loads(self.one("select image from entity where id='testa-fixturo'"))["kind"], "wiki")   # a registry image is kept
        self.assertEqual(self.one("select count(*) from asset", db=self.rdb), 3)
        im = json.loads(self.one("select image from entity where id='fixture-tower'", db=self.rdb))   # no registry image: first asset is the image
        self.assertEqual(im, {"kind": "commons", "url": "fixtures/tower.jpg", "credit": "C. Fixture, CC BY 4.0",
                              "source_url": "https://fixture.invalid/commons/tower", "license": "CC BY 4.0"})

    def test_asset_file_errors_stop_the_build(self):
        tmp = self.tmp / "bad-assets"
        shutil.copytree(DATA, tmp)
        p = tmp / "assets/testa-fixturo.json"
        items = json.loads(p.read_text(encoding="utf-8"))
        del items[0]["author"]
        p.write_text(json.dumps(items, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        with contextlib.redirect_stdout(io.StringIO()) as buf, contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit):
                build_db.main(["--data", str(tmp), "--registry", str(REG), "--out", str(self.tmp / "never2.db")])
        self.assertIn("/0/author", buf.getvalue())

    def test_isu_chapter_without_media(self):
        r = self.q("select media_id, released, kind, release_sort from tour_chapter where id='tour-fixture-isu-many'")
        self.assertEqual(r, [(None, None, "isu", 0.0)])
        body = self.one("select body from tour_section where id='tour-fixture-isu-many#01'")
        self.assertIn(f"||@{FC}: The light is a signal fire lit by the Order||", body)
        self.assertIn(f"||@{BS}: A second fire answers it||", body)
        self.assertNotIn("unknown", body)
        # the validator accepts it, and still accepts an isu chapter that keeps its media
        for name in ("tour-fixture-isu-many", "tour-fixture-isu-prologue"):
            code, out = vrun(DATA / "tour" / f"{name}.json")
            self.assertEqual(code, 0, out)

    def test_build_refuses_on_errors(self):
        tmp = self.tmp / "bad-data"
        shutil.copytree(DATA, tmp)
        p = tmp / "entities/character/mario-mockito.json"
        d = json.loads(p.read_text(encoding="utf-8"))
        d["tier"] = "Z"
        p.write_text(json.dumps(d, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        out = self.tmp / "never.db"
        with contextlib.redirect_stdout(io.StringIO()) as buf, contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit) as cm:
                build_db.main(["--data", str(tmp), "--registry", str(REG), "--out", str(out)])
        self.assertEqual(cm.exception.code, 1)
        self.assertIn("/tier", buf.getvalue())
        self.assertFalse(out.exists())


if __name__ == "__main__":
    unittest.main(verbosity=1)
