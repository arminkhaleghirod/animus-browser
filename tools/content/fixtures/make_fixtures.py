"""Regenerates fixtures/data (good) and fixtures/bad (one broken rule per case). Run: python tools/content/fixtures/make_fixtures.py"""
import json, sys
from pathlib import Path
HERE = Path(__file__).resolve().parent
base = HERE / "data"
SRC = [{"title": "Fixture notes", "url": "https://fixture.invalid/notes", "site": "other"}]
FC = "Fixture's Creed"
BS = "Fixture's Creed: Brotherhood of Stubs"

def put(rel, doc):
    p = base / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")

put("entities/character/testa-fixturo.json", {
  "id": "testa-fixturo", "type": "character", "wiki_title": "Testa Fixturo", "name": "Testa Fixturo",
  "aliases": ["Fixturo the Elder"],
  "tagline": "Invented senator of the Fixture Republic",
  "summary": "Testa Fixturo is an invented senator who exists to exercise the content tools. She first appears in [[Fixture's Creed]]. Her life runs from the civil wars to the first emperor's death.",
  "canon": "canon", "tier": "A",
  "era": {"start": -49, "end": 14, "label": "Late Republic"},
  "facts": {
    "born": {"year": -49, "month": 3, "day": 15, "label": "15 March 49 BCE", "place": "Fixtureville"},
    "died": {"year": 14, "month": 8, "day": 19, "label": "19 August 14 CE", "place": "Fixtureville", "cause": "old age"},
    "gender": "female", "species": "human", "nationality": "Fixturan", "occupations": ["senator", "spymaster"],
    "affiliations": [{"group": "Order of Stubs", "role": "Grand Master", "from": -30, "to": 10}],
    "historical": False, "first_appearance": FC},
  "sections": [
    {"heading": "Early years", "media": [FC],
     "body": "Testa was born in [[Fixtureville]] while the civil wars were at their height. Her father, [[Mario Mockito]], raised her among the Stubs, and a tutor called [[Nonexistent Person]] taught her letters.\n\nBy sixteen she had joined the [[Order of Stubs]]."},
    {"heading": "Later life", "media": [FC],
     "body": "A decade later she held the [[Apple of Mocking]]. ||She dies of old age in Fixtureville||, and the Order buries her without ceremony.\n\nShe left a short will. ||@Fixture's Creed: Brotherhood of Stubs: Her ashes are scattered at the Café d'Épreuve||."},
    {"heading": "Reception in the Order", "media": [FC, BS],
     "body": "Opinion of her split along generational lines. ||@Fixture's Creed: Younger members revered her as a founder||, while ||@Fixture's Creed: Brotherhood of Stubs: older members blamed her for the schism||."}],
  "moments": [
    {"year": -49, "month": 3, "day": 15, "label": "15 March 49 BCE", "text": "Testa is born in Fixtureville to Mario Mockito.", "media": [FC], "place": "Fixtureville", "refs": ["Mario Mockito"]},
    {"year": -47, "circa": True, "label": "c. 47 BCE", "text": "She first handles the Apple of Mocking as a child.", "media": [FC], "refs": ["Apple of Mocking"]},
    {"year": 14, "month": 8, "day": 19, "label": "19 August 14 CE", "text": "Testa dies.", "media": [FC], "place": "Fixtureville", "spoiler": "major"}],
  "relations": [
    {"to": "Mario Mockito", "kind": "parent-of", "label": "son"},
    {"to": "Émile Fixtûro", "kind": "mentor-of", "label": "student", "note": "She trained him for two years."},
    {"to": "Émile Fixtûro", "kind": "ally-of", "label": "comrade"},
    {"to": "Order of Stubs", "kind": "leader-of", "label": "order", "from": -30, "until": 10},
    {"to": "Apple of Mocking", "kind": "owner-of", "label": "relic"},
    {"to": "Cafe d’Epreuve", "kind": "born-in", "label": "birthplace"},
    {"to": "Ghost Nobody", "kind": "friend-of"}],
  "appearances": [
    {"media": FC, "role": "protagonist", "note": "Leads the Fixtureville plot."},
    {"media": BS, "role": "cameo"}],
  "trivia": [{"text": "The name is a joke on test fixtures.", "kind": "development"}],
  "sources": SRC})

put("entities/character/mario-mockito.json", {
  "id": "mario-mockito", "type": "character", "wiki_title": "Mario Mockito", "name": "Mario Mockito",
  "tagline": "Invented merchant and father of Testa Fixturo",
  "summary": "Mario Mockito is an invented grain merchant. He raises [[Testa Fixturo]] in Fixtureville.",
  "canon": "canon", "tier": "B",
  "facts": {"died": {"year": -30, "label": "30 BCE", "killer": "Émile Fixtûro"}, "species": "human", "first_appearance": FC},
  "sections": [{"heading": "Trade", "media": [FC], "body": "Mario sold grain along the river. His daughter inherited the warehouse."}],
  "relations": [
    {"to": "Testa Fixturo", "kind": "child-of", "label": "father"},
    {"to": "Émile Fixtûro", "kind": "killed-by", "label": "killer", "spoiler": "major", "spoiler_media": FC}],
  "appearances": [{"media": FC, "role": "supporting"}],
  "sources": SRC})

put("entities/character/emile-fixturo.json", {
  "id": "emile-fixturo", "type": "character", "wiki_title": "Émile Fixtûro", "name": "Émile Fixtûro",
  "aliases": ["Emile"],
  "tagline": "Invented courier and student of Testa Fixturo",
  "summary": "Émile Fixtûro is an invented courier. He trains under [[Testa Fixturo]].",
  "canon": "canon", "tier": "C",
  "facts": {"species": "human", "first_appearance": FC},
  "sections": [{"heading": "Service", "media": [FC], "body": "Émile carried messages between the districts."}],
  "relations": [
    {"to": "Testa Fixturo", "kind": "student-of", "label": "mentor", "note": "Taught him to read cipher."},
    {"to": "Testa Fixturo", "kind": "ally-of", "label": "elder", "certainty": "inferred"},
    {"to": "Mario Mockito", "kind": "killed", "label": "victim", "note": "The killing happens on the warehouse stairs.", "spoiler": "major"}],
  "appearances": [{"media": FC, "role": "major"}],
  "sources": SRC})

put("entities/location/fixtureville.json", {
  "id": "fixtureville", "type": "location", "wiki_title": "Fixtureville", "name": "Fixtureville",
  "tagline": "Invented river city of the Fixture Republic",
  "summary": "Fixtureville is an invented city on the Fixture river. It is the seat of the [[Order of Stubs]].",
  "canon": "canon", "tier": "A",
  "facts": {"kind": "city", "real_world": False, "status": "ruined by 400 CE"},
  "sections": [{"heading": "Layout", "media": [FC], "body": "The city has three districts and one bridge. The Order meets in the lower district."}],
  "appearances": [{"media": FC, "role": "main-setting", "note": "Most of the plot happens here."}],
  "sources": SRC})

put("entities/faction/order-of-stubs.json", {
  "id": "order-of-stubs", "type": "faction", "wiki_title": "Order of Stubs", "name": "Order of Stubs",
  "aliases": ["The Stubs"],
  "tagline": "Invented secret society of fixture makers",
  "summary": "The Order of Stubs is an invented society based in [[Fixtureville]]. It trains couriers and keeps records.",
  "canon": "canon", "tier": "B",
  "facts": {"kind": "order", "founded": -300, "headquarters": "Fixtureville",
            "leaders": [{"who": "Testa Fixturo", "from": -30, "to": 10}],
            "creed": "Keep every record and answer to no senator."},
  "sections": [{"heading": "Structure", "media": [FC], "body": "A Grand Master leads three cells. New members work as couriers first."}],
  "relations": [{"to": "Fixtureville", "kind": "based-in"}],
  "appearances": [{"media": FC, "role": "major"}],
  "sources": SRC})

put("entities/artifact/mock-apple.json", {
  "id": "mock-apple", "type": "artifact", "wiki_title": "Apple of Mocking", "name": "Apple of Mocking",
  "tagline": "Invented relic that copies any voice",
  "summary": "The Apple of Mocking is an invented relic. It repeats whatever voice speaks near it.",
  "canon": "canon", "tier": "B",
  "facts": {"kind": "piece-of-eden", "powers": ["voice copying"], "status": "kept in Fixtureville"},
  "sections": [{"heading": "Properties", "media": [FC], "body": "The Apple glows when it hears a lie. Holders report headaches after a day."}],
  "moments": [
    {"year": -47, "month": 6, "label": "Summer 47 BCE", "text": "[[Mario Mockito]] finds the Apple in a grain cellar.", "media": [FC], "refs": ["Mario Mockito"]},
    {"year": 14, "label": "14 CE", "text": "The Apple passes to the Order of Stubs.", "media": [FC], "refs": ["Order of Stubs"], "place": "Fixtureville"}],
  "relations": [{"to": "Testa Fixturo", "kind": "owned-by", "label": "holder"}],
  "appearances": [{"media": FC, "role": "major"}],
  "sources": SRC})

put("entities/media/fixture-s-creed.json", {
  "id": "fixture-s-creed", "type": "media", "wiki_title": FC, "name": FC,
  "aliases": ["FC1"],
  "tagline": "Invented flagship game of the fixture series",
  "summary": "Fixture's Creed is an invented stealth game set in the Fixture Republic. It follows [[Testa Fixturo]] through the civil wars.",
  "canon": "canon", "tier": "A",
  "era": {"start": -49, "end": 14, "label": "Late Republic"},
  "facts": {
    "kind": "game", "released": {"year": 2009, "month": 11, "day": 17, "label": "17 November 2009"},
    "developer": "Fixture Studios", "publisher": "Fixture Publishing", "platforms": ["PC"],
    "setting": {"start": -49, "end": 14, "places": ["Fixtureville"]},
    "protagonists": ["Testa Fixturo"], "series_role": "mainline",
    "modern_day": {"extent": "moderate", "playable": True, "lead": "Mario Mockito", "note": "Present-day scenes frame the plot. The player controls a courier in a few short missions."},
    "play": {"style": "stealth-action", "structure": "Open city", "hours": {"story": 12, "everything": 25},
             "standalone": "It starts a new story and needs no earlier game.", "known_for": ["Rooftop chases", "Cipher puzzles"]},
    "reception": {"scores": [{"source": "Fixture Weekly", "platform": "PC", "score": "9/10"}], "sales": "One million in the first month",
                  "critics": "Reviewers praised the city and the writing. Several found the missions repetitive.",
                  "players": "Players liked the freedom of movement. Complaints centred on the ending.",
                  "standing": "Fans rank it near the top of the series."},
    "lore_notes": [
      {"kind": "introduced", "text": "It adds the Apple of Mocking and the Order of Stubs. ||The Order turns out to be a front for the senate||."},
      {"kind": "departure", "text": "The tone is lighter than the series norm.", "certainty": "inferred"}]},
  "sections": [{"heading": "Premise", "body": "The game opens in [[Fixtureville]] and follows one senator over six decades."}],
  "relations": [{"to": BS, "kind": "related-to", "label": "expansion"}],
  "appearances": [],
  "sources": SRC})

put("entities/media/fixture-s-creed-brotherhood-of-stubs.json", {
  "id": "fixture-s-creed-brotherhood-of-stubs", "type": "media", "wiki_title": BS, "name": BS,
  "tagline": "Invented expansion about the Order of Stubs",
  "summary": "Brotherhood of Stubs is an invented expansion. It continues the story of [[Fixture's Creed]].",
  "canon": "canon", "tier": "B",
  "facts": {
    "kind": "dlc", "released": {"year": 2010, "month": 3, "day": 2, "label": "2 March 2010"},
    "series_role": "expansion", "expands": FC,
    "modern_day": {"extent": "none", "playable": False, "note": "The expansion has no present-day scenes."},
    "play": {"style": "stealth-action", "standalone": "It needs the base game to run."},
    "reception": {"scores": [{"source": "Fixture Weekly", "score": "7/10"}],
                  "critics": "Reviewers called it short but polished.",
                  "players": "Players wanted more missions.", "standing": "Fans regard it as a pleasant extra."},
    "lore_notes": [{"kind": "canon-status", "text": "The expansion sits inside the main continuity."}]},
  "sections": [{"heading": "Premise", "body": "The expansion follows the Order after the senator's death."}],
  "sources": SRC})

put("entities/theory/theory-testa-mario-twins.json", {
  "id": "theory-testa-mario-twins", "type": "theory", "name": "Testa and Mario were twins",
  "tagline": "Fan reading that makes the senator and the merchant siblings",
  "summary": "Some fans argue that [[Testa Fixturo]] and [[Mario Mockito]] are twins and not parent and child. The game never says so.",
  "canon": "non-canon", "tier": "C",
  "facts": {"claim": "Testa and Mario were born on the same day.", "status": "open", "popularity": "fringe", "first_seen": "A fan forum in 2011"},
  "sections": [
    {"heading": "The theory", "body": "Fans point to the shared birth year in the records."},
    {"heading": "Evidence for", "body": "The two share a birthday in the game's codex."},
    {"heading": "Evidence against", "body": "The dialogue calls Mario her father in three scenes."},
    {"heading": "Where it stands", "body": "The developers have not commented. Most fans treat it as a joke."}],
  "relations": [{"to": "Testa Fixturo", "kind": "about"}, {"to": "Mario Mockito", "kind": "about"}],
  "sources": [{"title": "Fixture forum thread", "url": "https://fixture.invalid/forum/1", "site": "reddit"}]})

put("entities/thread/thread-mock-apple-chain.json", {
  "id": "thread-mock-apple-chain", "type": "thread", "name": "Chain of holders of the Apple",
  "tagline": "How the Apple of Mocking changes hands",
  "summary": "The thread follows the [[Apple of Mocking]] from a grain cellar to the Order. It covers sixty years.",
  "canon": "canon", "tier": "B",
  "facts": {"kind": "artifact", "premise": "The Apple moves from a merchant to a senator to a secret order.", "span": {"start": -47, "end": 14}},
  "sections": [{"heading": "Overview", "body": "Three holders keep the Apple over sixty years."}],
  "moments": [
    {"year": -47, "month": 6, "label": "Summer 47 BCE", "text": "Mario finds it.", "media": [FC], "refs": ["Mario Mockito", "Apple of Mocking"]},
    {"year": 14, "label": "14 CE", "text": "The Order takes it.", "media": [FC], "refs": ["Order of Stubs"]}],
  "sources": SRC})

def sec(title, date, year, places, featured, brief, body):
    return {"title": title, "date_label": date, "year": year, "places": places, "featured": featured, "brief": brief, "body": body}

put("tour/tour-fixture-s-creed.json", {
  "id": "tour-fixture-s-creed", "title": "The Fixtureville affair", "media": FC, "kind": "historical",
  "period_label": "Fixtureville, 49 BCE to 14 CE", "years": {"start": -49, "end": 14}, "released": "2009-11-17",
  "protagonists": ["Testa Fixturo"],
  "synopsis": "A senator grows up in a river city and joins a secret order. The chapter follows her from the civil wars to the end of her life.",
  "sections": [
    sec("A river birth", "Fixtureville, March 49 BCE", -49, ["Fixtureville"], ["Testa Fixturo", "Mario Mockito"],
        "Testa is born in the river city. Her father sells grain.",
        "Testa is born in [[Fixtureville]] on the fifteenth of March. [[Mario Mockito]] names her after a river god."),
    sec("The cellar", "Fixtureville, summer 47 BCE", -47, ["Fixtureville"], ["Mario Mockito", "Apple of Mocking"],
        "Mario finds a strange fruit in a cellar.",
        "Mario digs out the [[Apple of Mocking]] while clearing a flooded cellar. ||He sells it to the Order for a year of grain||. ||@Fixture's Creed: Brotherhood of Stubs: The Order later returns it||."),
    sec("The last winter", "Fixtureville, 14 CE", 14, ["Fixtureville", "Cafe d’Epreuve"], ["Testa Fixturo"],
        "Testa spends her last winter in the city.",
        "Testa winters in [[Fixtureville]]. ||She dies in her sleep in August||.")],
  "threads": ["id:thread-mock-apple-chain"], "sources": SRC})

put("tour/tour-fixture-isu-prologue.json", {
  "id": "tour-fixture-isu-prologue", "title": "Before the river", "media": FC, "kind": "isu",
  "period_label": "Deep past", "years": {"start": -75000, "end": -70000}, "released": "2009-11-17", "protagonists": [],
  "synopsis": "An invented prehistory chapter.", "sections": [sec("Old light", "Deep past", -75000, [], [], "A very old light.", "An old light burns over the river.")],
  "sources": SRC})
put("tour/tour-fixture-isu-many.json", {
  "id": "tour-fixture-isu-many", "title": "The first light", "kind": "isu",
  "period_label": "Deep past", "years": {"start": -75000, "end": -70000}, "protagonists": [],
  "synopsis": "An invented prehistory chapter that draws on several releases.",
  "sections": [sec("First light", "Deep past", -75000, [], [], "A very old light.",
                   "An old light burns over the river. ||@Fixture's Creed: The light is a signal fire lit by the Order||. ||@Fixture's Creed: Brotherhood of Stubs: A second fire answers it||.")],
  "sources": SRC})
put("tour/tour-fixture-modern-frame.json", {
  "id": "tour-fixture-modern-frame", "title": "Present-day frame", "media": FC, "kind": "modern",
  "period_label": "2012", "years": {"start": 2012, "end": 2013}, "released": "2009-11-17", "protagonists": [],
  "synopsis": "An invented modern chapter.", "sections": [sec("Frame", "2012", 2012, [], [], "A courier wakes.", "A courier wakes in a lab.")],
  "sources": SRC})
put("tour/tour-fixture-late-historical.json", {
  "id": "tour-fixture-late-historical", "title": "Late historical", "media": BS, "kind": "historical",
  "period_label": "2012", "years": {"start": 2012, "end": 2013}, "released": "2010-03-02", "protagonists": [],
  "synopsis": "An invented chapter sharing a year with the modern one.", "sections": [sec("Late", "2012", 2012, [], [], "Late events.", "The Order meets a final time.")],
  "sources": SRC})

def put_asset(eid, items):
    put(f"assets/{eid}.json", items)

put_asset("testa-fixturo", [
  {"path": "fixtures/testa-bust.jpg", "title": "Bust of Testa Fixturo", "author": "A. Fixture", "license": "CC BY-SA 4.0",
   "license_url": "https://creativecommons.org/licenses/by-sa/4.0/", "source_url": "https://fixture.invalid/commons/testa-bust",
   "width": 800, "height": 1200, "caption": "A marble bust."},
  {"path": "fixtures/testa-coin.png", "title": "Coin of Testa Fixturo", "author": "B. Fixture", "license": "CC0",
   "license_url": "https://creativecommons.org/publicdomain/zero/1.0/", "source_url": "https://fixture.invalid/commons/testa-coin",
   "width": 600, "height": 600, "caption": "A silver coin."}])
put_asset("fixture-tower", [
  {"path": "fixtures/tower.jpg", "title": "The Fixture Tower", "author": "C. Fixture", "license": "CC BY 4.0",
   "license_url": "https://creativecommons.org/licenses/by/4.0/", "source_url": "https://fixture.invalid/commons/tower",
   "width": 1600, "height": 900, "caption": "The tower at dusk."}])

# ============================================================================ bad fixtures
import copy
import shutil

BAD = HERE / "bad"
if BAD.exists():
    shutil.rmtree(BAD)
CASES = []


def load(rel):
    return json.loads((base / rel).read_text(encoding="utf-8"))


MARIO = load("entities/character/mario-mockito.json")
MEDIA = load("entities/media/fixture-s-creed.json")
THEORY = load("entities/theory/theory-testa-mario-twins.json")
THREAD = load("entities/thread/thread-mock-apple-chain.json")
CHAPTER = load("tour/tour-fixture-s-creed.json")
TESTA = load("entities/character/testa-fixturo.json")


def case(name, tool, doc, expect, contains, level="ERROR", folder=None, fname=None, raw=None):
    """Write fixtures/bad/<name>/<folder>/<fname>.json and record what the tools must report."""
    t = doc.get("type") if isinstance(doc, dict) else "character"
    folder = folder or ("tour" if isinstance(doc, dict) and "type" not in doc else f"entities/{t}")
    fname = fname or (doc.get("id") if isinstance(doc, dict) else "x")
    p = BAD / name / folder / f"{fname}.json"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(raw if raw is not None else json.dumps(doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    CASES.append({"name": name, "tool": tool, "file": p.relative_to(HERE).as_posix(), "level": level, "expect": expect, "contains": contains})


def mut(base_doc, fn):
    d = copy.deepcopy(base_doc)
    fn(d)
    return d


def setp(path, value):
    def f(d):
        cur = d
        for k in path[:-1]:
            cur = cur[k]
        cur[path[-1]] = value
    return f


def delp(path):
    def f(d):
        cur = d
        for k in path[:-1]:
            cur = cur[k]
        del cur[path[-1]]
    return f


V = "validate"
case("bad-json", V, MARIO, "/", "invalid JSON", raw="{ \"id\": \n")
case("wrong-folder", V, MARIO, "/type", "belongs in data/entities/character", folder="entities/location")
case("id-mismatch", V, mut(MARIO, setp(["id"], "mario-mockitoo")), "/id", "does not match the file name", fname="mario-mockito")
case("missing-tier", V, mut(MARIO, delp(["tier"])), "/tier", "missing")
case("bad-canon", V, mut(MARIO, setp(["canon"], "official")), "/canon", "is not one of")
case("bad-tier", V, mut(MARIO, setp(["tier"], "D")), "/tier", "is not one of")
case("tagline-period", V, mut(MARIO, setp(["tagline"], "Invented merchant.")), "/tagline", "must not end with a period")
case("tagline-long", V, mut(MARIO, setp(["tagline"], "x" * 120)), "/tagline", "must be under 110")
case("summary-spoiler", V, mut(MARIO, setp(["summary"], "Mario is a merchant. ||He is killed by Emile||.")), "/summary", "spoiler markup is not allowed")
case("spoiler-unbalanced", V, mut(MARIO, setp(["sections", 0, "body"], "Mario sold grain. ||He is killed.")), "/sections/0/body", "unbalanced ||")
case("link-unclosed", V, mut(MARIO, setp(["sections", 0, "body"], "Mario sold grain to [[Testa Fixturo today.")), "/sections/0/body", "unclosed [[")
case("bold", V, mut(MARIO, setp(["sections", 0, "body"], "Mario sold **grain** daily.")), "/sections/0/body", "bold")
case("heading-md", V, mut(MARIO, setp(["sections", 0, "body"], "# Trade\n\nMario sold grain.")), "/sections/0/body", "headings")
case("list-md", V, mut(MARIO, setp(["sections", 0, "body"], "Mario sold:\n\n- grain\n- salt")), "/sections/0/body", "lists are not allowed")
case("html", V, mut(MARIO, setp(["sections", 0, "body"], "Mario sold <b>grain</b>.")), "/sections/0/body", "HTML")
case("table-md", V, mut(MARIO, setp(["sections", 0, "body"], "| a | b |\n|---|---|\n| 1 | 2 |")), "/sections/0/body", "tables")
case("self-link", V, mut(MARIO, setp(["summary"], "Mario Mockito is an invented merchant. [[Mario Mockito]] sells grain.")), "/summary", "own subject")
case("empty-sources", V, mut(MARIO, setp(["sources"], [])), "/sources", "at least one source")
case("bad-site", V, mut(MARIO, setp(["sources", 0, "site"], "blog")), "/sources/0/site", "is not one of")
case("bad-trivia-kind", V, mut(MARIO, setp(["trivia"], [{"text": "x", "kind": "gossip"}])), "/trivia/0/kind", "is not one of")
case("date-month13", V, mut(TESTA, setp(["facts", "born", "month"], 13)), "/facts/born/month", "1 to 12")
case("date-year-zero", V, mut(TESTA, setp(["facts", "born"], {"year": 0, "label": "0"})), "/facts/born/year", "year 0")
case("date-feb-30", V, mut(TESTA, setp(["facts", "born"], {"year": 1500, "month": 2, "day": 30, "label": "30 February 1500"})), "/facts/born/day", "only 29 days")
case("died-before-born", V, mut(TESTA, setp(["facts", "died", "year"], -60)), "/facts/died", "before born")
case("era-reversed", V, mut(TESTA, setp(["era"], {"start": 10, "end": -10, "label": "x"})), "/era", "after end")
case("relation-kind", V, mut(TESTA, setp(["relations", 0, "kind"], "friends-with")), "/relations/0/kind", "is not one of")
case("relation-self", V, mut(TESTA, setp(["relations", 0, "to"], "Testa Fixturo")), "/relations/0/to", "the entry itself")
case("role-appears-authored", V, mut(TESTA, setp(["appearances", 0, "role"], "appears")), "/appearances/0/role", "is not one of")
case("role-wrong-type", V, mut(TESTA, setp(["appearances", 0, "role"], "main-setting")), "/appearances/0/role", "is not one of")
case("moment-no-label", V, mut(TESTA, delp(["moments", 0, "label"])), "/moments/0/label", "label")
case("theory-order", V, mut(THEORY, lambda d: d["sections"].reverse()), "/sections", "theory sections must be exactly")
case("thread-no-premise", V, mut(THREAD, delp(["facts", "premise"])), "/facts/premise", "premise")
case("expands-self", V, mut(MEDIA, setp(["facts", "expands"], "Fixture's Creed")), "/facts/expands", "cannot expand itself")
case("modern-extent", V, mut(MEDIA, setp(["facts", "modern_day", "extent"], "lots")), "/facts/modern_day/extent", "is not one of")
case("modern-none-playable", V, mut(MEDIA, lambda d: d["facts"]["modern_day"].update(extent="none", playable=True)), "/facts/modern_day/playable", "none")
case("play-style", V, mut(MEDIA, setp(["facts", "play", "style"], "racing")), "/facts/play/style", "is not one of")
case("play-known-for", V, mut(MEDIA, setp(["facts", "play", "known_for"], list("abcdef"))), "/facts/play/known_for", "at most 5")
case("play-hours", V, mut(MEDIA, setp(["facts", "play", "hours"], {"story": -1, "everything": 10})), "/facts/play/hours/story", "positive")
case("play-no-standalone", V, mut(MEDIA, delp(["facts", "play", "standalone"])), "/facts/play/standalone", "standalone")
case("media-kind", V, mut(MEDIA, setp(["facts", "kind"], "videogame")), "/facts/kind", "is not one of")
case("lint-ok-format", V, mut(MARIO, setp(["lint_ok"], ["R2"])), "/lint_ok/0", "R2: reason")
case("chapter-bad-released", V, mut(CHAPTER, setp(["released"], "2009-13-45")), "/released", "not a valid ISO date")
case("chapter-no-brief", V, mut(CHAPTER, delp(["sections", 0, "brief"])), "/sections/0/brief", "brief")
case("chapter-bad-kind", V, mut(CHAPTER, setp(["kind"], "future")), "/kind", "is not one of")
case("chapter-years", V, mut(CHAPTER, setp(["years"], {"start": 10, "end": -10})), "/years", "after end")
ISU = load("tour/tour-fixture-isu-many.json")
ASSETS = json.loads((base / "assets/testa-fixturo.json").read_text(encoding="utf-8"))
case("isu-unscoped-spoiler", V, mut(ISU, setp(["sections", 0, "body"], "An old light burns. ||The light is a signal fire||.")), "/sections/0/body", "has no release")
case("chapter-no-media", V, mut(CHAPTER, delp(["media"])), "/media", "missing required field")
case("asset-not-a-list", V, {"path": "x.png"}, "/", "non-empty list", folder="assets", fname="testa-fixturo")
case("asset-abs-path", V, mut(ASSETS, setp([0, "path"], "C:/images/x.png")), "/0/path", "relative to the media folder", folder="assets", fname="testa-fixturo")
case("asset-dotdot", V, mut(ASSETS, setp([0, "path"], "../x.png")), "/0/path", "relative to the media folder", folder="assets", fname="testa-fixturo")
case("asset-no-author", V, mut(ASSETS, delp([0, "author"])), "/0/author", "missing required", folder="assets", fname="testa-fixturo")
case("asset-no-license", V, mut(ASSETS, delp([1, "license"])), "/1/license", "missing required", folder="assets", fname="testa-fixturo")
case("asset-bad-source", V, mut(ASSETS, setp([0, "source_url"], "commons.invalid/x")), "/0/source_url", "http", folder="assets", fname="testa-fixturo")
case("asset-bad-size", V, mut(ASSETS, setp([0, "width"], 0)), "/0/width", "positive integer", folder="assets", fname="testa-fixturo")
case("asset-dup-path", V, mut(ASSETS, setp([1, "path"], "fixtures/testa-bust.jpg")), "/1/path", "listed twice", folder="assets", fname="testa-fixturo")
case("asset-no-entity", V, ASSETS, "/", "no entity", level="WARN", folder="assets", fname="nobody-at-all")
# warnings
case("unscoped-multi", V, mut(TESTA, setp(["sections", 2, "body"], "Opinion split. ||Younger members revered her||.")), "/sections/2/body", "unscoped spoiler", level="WARN")
case("heading-by-game", V, mut(TESTA, setp(["sections", 0, "heading"], "In Assassin's Creed II")), "/sections/0/heading", "organised by product", level="WARN")
case("unresolved-near", V, mut(TESTA, setp(["relations", 0, "to"], "Mario Mockitto")), "/relations/0/to", 'nearest: "Mario Mockito"', level="WARN")
case("unresolved-link", V, mut(MARIO, setp(["sections", 0, "body"], "Mario sold grain to [[Testa Fixtura]].")), "/sections/0/body", 'nearest: "Testa Fixturo"', level="WARN")
case("spoiler-media-no-spoiler", V, mut(TESTA, setp(["sections", 0, "spoiler_media"], FC)), "/sections/0/spoiler_media", "no effect", level="WARN")
case("bad-scope", V, mut(TESTA, setp(["sections", 1, "body"], "She died. ||@Nonexistent Game: She dies of old age||.")), "/sections/1/body", "does not resolve to a release", level="WARN")

# lint cases: (name, text, rule)
L = "lint"
LINTS = [
    ("r1-dash", "He crossed the river \u2014 then he turned back.", "R1"),
    ("r1-range", "The war ran 1476-1499 in the records.", "R1"),
    ("r2-not-but", "He was not a soldier but a spy.", "R2"),
    ("r2-isnt-its", "It isn't loyalty, it's fear.", "R2"),
    ("r2-not-just", "She was not just a senator.", "R2"),
    ("r2-rather", "He chose the Order rather than the Crown.", "R2"),
    ("r3-shows", "The plan failed. This shows how weak it was.", "R3"),
    ("r4-lets", "Let's look at the plan.", "R4"),
    ("r4-worth", "It is worth noting that the plan failed.", "R4"),
    ("r5-triad", "She was swift, silent and deadly.", "R5"),
    ("r6-serves", "The tower serves as a prison.", "R6"),
    ("r6-features", "The game features a large city.", "R6"),
    ("r7-pivotal", "It was a pivotal battle.", "R7"),
    ("r8-vibrant", "It is a vibrant city.", "R8"),
    ("r8-highlight", "The report will highlight the loss.", "R8"),
    ("r9-associated", "He is associated with the Order.", "R9"),
    ("r10-ing", "He won the duel, highlighting his resolve.", "R10"),
    ("r11-curly", "He said it\u2019s fine.", "R11"),
    ("r11-emoji", "He won \U0001F600 the duel.", "R11"),
    ("r12-article", "This article covers his life.", "R12"),
    ("open-run", "The cat sat. The dog ran. The fox hid.", "OPEN"),
    ("q-long", 'He said "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen" once.', "Q-long"),
    ("q-count", 'He said "one two three four five six" once. She said "alpha beta gamma delta epsilon zeta" later.', "Q-count"),
]
for name, text, rule in LINTS:
    case("lint-" + name, L, mut(MARIO, setp(["sections", 0, "body"], text)), "/sections/0/body", rule, level="LINT")
# must stay clean
CLEAN = [
    ("plain-negation", "He did not return. The cellar was not locked."),
    ("link-title-with-banned-word", "Mario met [[Testa Fixturo|the senator]] in [[Fixtureville]]."),
]
for name, text in CLEAN:
    case("clean-" + name, L, mut(MARIO, setp(["sections", 0, "body"], text)), "", "", level="CLEAN")
case("lint-exempt", L, mut(MARIO, lambda d: (d["sections"][0].update(body="He was not a soldier but a spy."), d.update(lint_ok=["R2: quoted from a primary source"]))), "", "R2", level="EXEMPT")

(BAD / "cases.json").write_text(json.dumps(CASES, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
print(f"wrote good fixtures and {len(CASES)} bad cases")
