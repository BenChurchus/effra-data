"""
Generic data-quality guards against docs/players.json and docs/matches.json.
Not source-specific like test_spotcheck.py -- these should keep holding as
more sources get added.
"""
import json
from pathlib import Path

from build_site import as_int
from ingest import canonicalize_player_name

ROOT = Path(__file__).parent.parent


def load(name):
    with open(ROOT / "docs" / name, encoding="utf-8") as f:
        return json.load(f)


def test_player_aliases_are_canonicalized():
    assert canonicalize_player_name("Joe") == "Joe"
    # Davis and Joe are two different players -- must not be merged.
    assert canonicalize_player_name("  Davis ") == "Davis"
    assert canonicalize_player_name("George") == "Gman"
    assert canonicalize_player_name("G Man") == "Gman"
    assert canonicalize_player_name("Will Maidment") == "Bill"
    assert canonicalize_player_name("  will maidment  ") == "Bill"
    assert canonicalize_player_name("OG") == "OG"


def test_numeric_fields_are_coerced_to_ints():
    assert as_int("3") == 3
    assert as_int("0") == 0
    assert as_int("2.0") == 2
    assert as_int(None) == 0
    assert as_int("") == 0
    assert as_int("Gman") == 0


def test_no_whitespace_padded_player_names():
    players = load("players.json")
    bad = [p["name"] for p in players if p["name"] != p["name"].strip()]
    assert not bad, f"player names with stray whitespace: {bad}"


def test_no_case_or_whitespace_duplicate_players():
    players = load("players.json")
    seen = {}
    dupes = []
    for p in players:
        key = p["name"].strip().lower()
        if key in seen:
            dupes.append((seen[key], p["name"]))
        seen[key] = p["name"]
    assert not dupes, f"likely-duplicate player names (same after trim/lowercase): {dupes}"


def test_no_whitespace_padded_venues():
    matches = load("matches.json")
    bad = [(m["source"], m["gw"], m["venue"]) for m in matches
           if m["venue"] and m["venue"] != m["venue"].strip()]
    assert not bad, f"venues with stray whitespace: {bad}"


def test_match_goals_sum_matches_scoreline():
    matches = load("matches.json")
    mismatches = []
    for m in matches:
        t1 = sum(p["goals"] or 0 for p in m["team1_players"])
        t2 = sum(p["goals"] or 0 for p in m["team2_players"])
        if t1 != m["team1_goals"] or t2 != m["team2_goals"]:
            mismatches.append((m["source"], m["gw"], t1, m["team1_goals"], t2, m["team2_goals"]))
    assert not mismatches, f"per-player goals don't sum to scoreline: {mismatches}"


# (year, gw, (names...)) for accepted duplicates. These are slips in the
# 2024/25 source sheets: the same name typed on both teams. Can't be resolved
# from the data, so they're kept as recorded and flagged on the site.
KNOWN_DUPLICATES: set[tuple] = {
    (2024, 7, ("Jan",)),
    (2024, 9, ("Jay",)),
    (2024, 40, ("Joe",)),
    (2025, 5, ("LG",)),
    (2025, 24, ("Dave", "Gman")),
    (2025, 32, ("Bill",)),
}


def test_no_player_listed_twice_in_a_match():
    # Catches over-eager aliasing (two real people merged into one name) and
    # copy-paste duplicates. "OG" (own goal) rows are allowed on both sides.
    # Known, accepted cases are in KNOWN_DUPLICATES; anything new fails.
    dupes = []
    for m in load("matches.json"):
        names = [p["player"] for side in ("team1_players", "team2_players")
                 for p in m[side] if p["player"].strip().lower() not in {"og", "own goal"}]
        repeated = sorted({n for n in names if names.count(n) > 1})
        if repeated and (m.get("year"), m["gw"], tuple(repeated)) not in KNOWN_DUPLICATES:
            dupes.append((m.get("year"), m["gw"], repeated))
    assert not dupes, f"players listed twice in one match: {dupes}"


def test_venues_are_normalized():
    from ingest import normalize_venue
    assert normalize_venue("MILE END") == "Mile End"
    assert normalize_venue(" stockwell ") == "Stockwell"
    assert normalize_venue("VENUE") is None
    assert normalize_venue("") is None
    venues = {m["venue"] for m in load("matches.json") if m["venue"]}
    assert venues == {v.title() for v in venues}, venues
    assert "Venue" not in venues


def test_goals_only_layout_parses_both_teams():
    # 2024/25 scorecards are `Team1 | Goals | Team 2 | Goals | Venue`. A
    # fixed-column parser once dropped Team 2 and read its goals as assists.
    m = next(x for x in load("matches.json") if x["year"] == 2024 and x["gw"] == 10)
    assert (m["team1_result"], m["team1_goals"], m["team2_result"], m["team2_goals"]) == ("W", 8, "L", 6)
    assert m["tracked"] == ["goals"]
    t2 = {p["player"]: p["goals"] for p in m["team2_players"]}
    assert t2 == {"Joe": None, "LG": None, "Char": 2, "Leo": 2, "Will Mac": 2}
    assert all(p["assists"] is None for p in m["team1_players"] + m["team2_players"])


def test_every_match_has_a_result():
    missing = [(m["year"], m["gw"]) for m in load("matches.json") if not m["team1_result"] or not m["team2_result"]]
    assert not missing, missing


def test_pages_load_versioned_assets():
    # Pages must reference ?v=<content hash> for every shared asset, matching
    # the file on disk, or a cached old script can break a new page.
    import re
    from build_site import ASSETS, DOCS, asset_version
    import gaffer_gate
    for path in (DOCS / "index.html", gaffer_gate.SOURCE):
        page = path.name
        html = path.read_text(encoding="utf-8")
        for name in ASSETS:
            refs = re.findall(rf'"{re.escape(name)}(\?v=[0-9a-f]+)?"', html)
            for ref in refs:
                assert ref == f"?v={asset_version(name)}", f"{page} loads stale/unversioned {name}{ref}"


def test_gaffer_room_is_encrypted():
    # The published page must not contain the master sheet in readable form.
    import gaffer_gate
    html = gaffer_gate.OUTPUT.read_text(encoding="utf-8")
    for leak in ("computeAwards", "Master sheet", "players-table", "Data Darling"):
        assert leak not in html, f"docs/master.html leaks {leak!r}"
    payload = gaffer_gate.read_payload(html)
    assert payload["iter"] >= 300_000


def test_gaffer_room_unlocks_with_password():
    import pytest
    import gaffer_gate
    password = gaffer_gate.read_password()
    if not password:
        pytest.skip("no gaffer password on this machine")
    payload = gaffer_gate.read_payload(gaffer_gate.OUTPUT.read_text(encoding="utf-8"))
    assert gaffer_gate.decrypt(payload, password) == gaffer_gate.SOURCE.read_text(encoding="utf-8")
    with pytest.raises(Exception):
        gaffer_gate.decrypt(payload, password + "x")


def test_gaffer_room_encryption_is_current():
    # The GitHub refresh can't re-encrypt (no password), so if shared code
    # changes, the encrypted page must have been rebuilt locally first.
    import re
    import gaffer_gate
    published = re.search(gaffer_gate.ASSET_META_RE, gaffer_gate.OUTPUT.read_text(encoding="utf-8")).group(1)
    expected = gaffer_gate.asset_refs(gaffer_gate.SOURCE.read_text(encoding="utf-8"))
    assert published == expected, "docs/master.html is encrypted from an older master sheet: run build_site.py with the gaffer password"


def test_accolades_parse_hand_typed_winners():
    from accolades import parse_winners, prize_kind
    assert parse_winners("Nairn (3.15) ") == (["Nairn"], "3.15")
    assert parse_winners("Bill + Kempy") == (["Bill", "Kempy"], "")
    assert parse_winners("Harry/Jez (80.77%)") == (["Harry", "Jez"], "80.77%")
    assert parse_winners("Joe, Crell, Gman, Char, Bill")[0] == ["Joe", "Crell", "Gman", "Char", "Bill"]
    assert parse_winners("George")[0] == ["Gman"]                     # alias applies
    assert parse_winners("Kempy (Medal) / Dave (Spoon)") == (["Kempy"], "vs Dave")
    assert parse_winners("N/A") == ([], "")
    assert prize_kind("Wooden spoon") == "booby" and prize_kind("Trophy") == "trophy" and prize_kind("Medal") == "medal"


def test_accolades_published():
    acc = load("accolades.json")
    assert acc, "no accolades published"
    seasons = {a["season"] for a in acc}
    assert {2024, 2025} <= seasons
    pairs = [a for a in acc if a["award"] == "Better Together" and a["season"] == 2025]
    assert pairs and pairs[0]["winners"] == ["Bill", "Kempy"]
    spoons = [a for a in acc if a["award"] == "Nemesis (spoon)"]
    assert {(a["season"], a["winners"][0]) for a in spoons} >= {(2025, "Harry"), (2024, "Dave")}


def test_no_blank_template_matches():
    # Upcoming gameweeks exist in the sheet as empty templates (0-0 'D');
    # they must not be published as real draws.
    empty = [(m["year"], m["gw"]) for m in load("matches.json") if not m["team1_players"] and not m["team2_players"]]
    assert not empty, f"blank template gameweeks published as matches: {empty}"


def test_meta_stamp_matches_published_data():
    """docs/meta.json's 'updated' stamp must describe the matches.json being published."""
    import hashlib
    import json
    docs = Path(__file__).resolve().parents[1] / "docs"
    meta = json.loads((docs / "meta.json").read_text(encoding="utf-8"))
    matches = json.loads((docs / "matches.json").read_text(encoding="utf-8"))
    digest = hashlib.sha256(json.dumps(matches, sort_keys=True).encode()).hexdigest()
    assert meta["matches_sha256"] == digest, "meta.json is stale: run build_site.py"
    assert meta["data_updated"]


def test_award_status_letters_are_not_winners():
    """The gaffer marks awards M/C/R (main/candidate/retired); an 'R' in a Winner column isn't a player."""
    from accolades import parse_winners
    for flag in ("R", "r", " M ", "C", "Retired"):
        assert parse_winners(flag) == ([], "")
    import json
    docs = Path(__file__).resolve().parents[1] / "docs"
    winners = {w for a in json.loads((docs / "accolades.json").read_text(encoding="utf-8")) for w in a["winners"]}
    assert not {w for w in winners if len(w) <= 1}, "single-letter 'winner' published"
