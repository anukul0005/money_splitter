"""AI outing planner: "Dinner for 4 at SOCIAL Cyber Hub on Saturday",
"a cheap lunch near Nehru Place for 6", "bowling and dinner in Gurgaon
under ₹1,500 each". What going out somewhere will cost.

The trip planner's way (trip_planner.py), for an evening rather than a trip:
  1. understand - the AI reads the ask: what kind of outing, which places (if
                  named), the area, how many, the budget
  2. research   - in code, from real sources:
                    your own history  - what you paid per head at each place
                                        you've eaten at, and at other places
                                        (Places), your usual cab fare
                    the menus here    - the price lists (food_prices) for a
                                        named place
                    Google Places     - the place itself, or places of that
                                        kind in the area
                    Tavily web search - "cost for two" and entry fees, when
                                        a key is set
                    OSRM              - how far it is from where you start
  3. draft      - the AI writes 1-3 options (a named place: just it); every
                  price is "found" (a source id) or "estimate" (how worked out)
  4. budget     - plain Python adds it up, per person and for the group
Runs in a thread; each step is written to the plan as it happens.
"""
from __future__ import annotations

import json
import re
import threading
from datetime import datetime, timezone

import trip_planner as tp

CATEGORIES = ("food", "drinks", "entry", "activity", "transport", "other")
MAX_SEARCHES = 4

_SPEC = """You read a request to plan an outing - eating out, drinks, or going
somewhere (a movie, bowling, a museum, a mall) in a city - and return ONLY JSON:
{{
  "kind": "eat" | "drinks" | "visit" | "mixed",
  "places": [named places, exactly as written; [] if none named],
  "area": "the area or neighbourhood, e.g. Cyber Hub, Hauz Khas" or "",
  "city": "the city" (default "Delhi NCR" when none is said),
  "from": "where they set out from" or "",
  "people": number (default 2),
  "when": "when, as said" or "",
  "budget_per_person": number in rupees or null (a total budget: divide by people),
  "wants": "anything else that matters - veg, cuisine, cheap, fancy, kid friendly" or ""
}}
Today is {today}."""

_PLAN = """You plan an outing and what it will cost, from the facts given.
Return ONLY JSON:
{
  "title": "short title, e.g. Dinner at SOCIAL, Cyber Hub",
  "summary": "two sentences: what the plan is and the main cost",
  "options": [
    {
      "place": "the place's name", "area": "where it is",
      "why": "one line - why this place",
      "items": [
        {"what": "e.g. Food - 2 starters, 4 mains to share", "category": "food|drinks|entry|activity|transport|other",
         "cost": rupees, "per": "person" | "group",
         "source": "found" | "estimate", "source_id": "S3" (when found),
         "basis": "how an estimate was worked out, e.g. your average ₹780 a head here over 5 visits"}
      ]
    }
  ],
  "tips": ["short practical tips"],
  "assumptions": ["what you assumed"]
}
Rules:
- A place that was named: one option, that place. None named: 2 or 3 options from the
  places found (prefer ones the person has been to and liked to pay for, and ones that
  fit the budget), each a real place from the facts.
- Cost what they'd actually spend: food and drinks for the group size (what's ordered,
  from menu prices when given), entry or tickets, getting there and back (cab), tax and
  service charge (restaurants add ~5% GST and often 10% service charge on top of menu prices).
- "found" only when the number is in a source given (cite its id); otherwise "estimate"
  and say how - the person's own past spend per head at a place is the best guide.
- Keep each option's items short - 3 to 7 lines.
- Within the budget if there is one; say so in assumptions if it can't be."""


def _num(v) -> float | None:
    try:
        n = float(str(v).replace(",", "").replace("₹", "").strip())
        return n if n == n else None
    except (TypeError, ValueError):
        return None


def normalise_spec(raw: dict) -> dict:
    people = int(_num(raw.get("people")) or 2)
    places = [str(p).strip()[:120] for p in (raw.get("places") or []) if str(p).strip()][:3]
    kind = raw.get("kind") if raw.get("kind") in ("eat", "drinks", "visit", "mixed") else "eat"
    budget = _num(raw.get("budget_per_person"))
    return {"kind": kind, "places": places, "area": str(raw.get("area") or "")[:120].strip(),
            "city": str(raw.get("city") or "Delhi NCR")[:80].strip() or "Delhi NCR",
            "from": str(raw.get("from") or "")[:120].strip(), "people": max(1, min(people, 60)),
            "when": str(raw.get("when") or "")[:80].strip(),
            "budget_per_person": round(budget) if budget and budget > 0 else None,
            "wants": str(raw.get("wants") or "")[:200].strip()}


# ── research ───────────────────────────────────────────────────────────────

def _squash(s: str) -> str:
    return re.sub(r"[^a-z0-9]", "", (s or "").lower())


def _hit(name: str, wanted: list[str]) -> bool:
    n = _squash(name)
    return any(len(_squash(w)) >= 4 and (_squash(w) in n or n in _squash(w)) for w in wanted)


def _menu_brief(menu: dict) -> str:
    """A menu, short: each section's price range and a few dishes with prices."""
    out = [f"{menu['place']} ({menu['area']}, {menu['city']}) - {menu['count']} dishes"
           f"{'' if menu.get('same_branch') else ' (another branch of the same place)'}"]
    for sec in menu["sections"][:12]:
        prices = [i["price"] for i in sec["items"] if i.get("price")]
        if not prices:
            continue
        some = ", ".join(f"{i['name']} ₹{round(i['price'])}" for i in sec["items"][:4] if i.get("price"))
        out.append(f"  {sec['name']}: ₹{round(min(prices))}-₹{round(max(prices))} ({some})")
    return "\n".join(out)


def research(db, caller, spec: dict, step) -> dict:
    from routers import gplaces
    sources: dict[str, dict] = {}
    found: dict = {"history": [], "other_places": [], "cab": None, "places": [], "legs": []}

    def add_source(title: str, url: str, text: str, kind: str) -> str:
        sid = f"S{len(sources) + 1}"
        sources[sid] = {"id": sid, "title": title[:150], "url": url, "text": text[:900], "kind": kind,
                        "checked": datetime.now(tp.IST).date().isoformat()}
        return sid

    # 1. what you've paid before
    step("Looking at what you've spent when you went out")
    try:
        from routers.food import my_places
        mine = my_places(db, caller)
    except Exception as e:
        print(f"[outing] my places: {e!r}")
        mine = []
    named = [p for p in mine if _hit(p["name"], spec["places"])] if spec["places"] else []
    near = [p for p in mine if spec["area"] and _squash(spec["area"]) in _squash(p["name"])]
    pick = (named + near + [p for p in mine if p not in named and p not in near])[:15]
    for p in pick:
        sid = add_source(f"Your visits: {p['name']}", "", (
            f"{p['visits']} visit(s), average bill ₹{p['avg_bill']}, average ₹{p['avg_per_head']} a head, "
            f"last {p['last_visit'] or '-'}"), "history")
        found["history"].append({**p, "source_id": sid})
    try:
        from routers.merchants import my_merchants
        ms = my_merchants(db, caller)
    except Exception as e:
        print(f"[outing] merchants: {e!r}")
        ms = []
    cabs = [m for m in ms if re.search(r"uber|ola|rapido|blu\s*smart|meru", m["name"], re.I)]
    if cabs:
        n = sum(m["payments"] for m in cabs)
        avg = round(sum(m["spent"] for m in cabs) / n) if n else 0
        sid = add_source("Your cab rides", "", f"{n} rides ({', '.join(m['name'] for m in cabs)}), "
                         f"average ₹{avg} a ride (your share)", "history")
        found["cab"] = {"rides": n, "avg": avg, "source_id": sid}
    if spec["kind"] in ("visit", "mixed"):
        for m in [m for m in ms if _hit(m["name"], spec["places"])][:5]:
            sid = add_source(f"Your spends: {m['name']}", "", f"{m['payments']} payment(s), "
                             f"₹{m['spent']} in all, average ₹{m['avg']}, last {m['last'] or '-'}", "history")
            found["other_places"].append({**m, "source_id": sid})

    # 2. the places: named ones, else places of that kind in the area
    where = spec["area"] or spec["city"]
    what = {"eat": "restaurants", "drinks": "bars", "visit": spec["wants"] or "things to do",
            "mixed": "restaurants"}[spec["kind"]]
    if spec["wants"] and spec["kind"] != "visit":
        what = f"{spec['wants']} {what}"
    queries = [f"{p} {where}" for p in spec["places"]] or [f"{what} in {where}"]
    step("Finding " + (", ".join(spec["places"]) if spec["places"] else f"places in {where}") + " on Google")
    for q in queries:
        try:
            hits, _ = gplaces._find(db, q, None)
        except Exception as e:
            print(f"[outing] google {q!r}: {e!r}")
            hits = []
        for h in hits[:1 if spec["places"] else 6]:
            entry = {"name": h["name"], "address": h["address"], "type": h.get("type"),
                     "lat": h.get("lat"), "lon": h.get("lon"), "place_id": h["place_id"]}
            menu = gplaces._menu(h["name"], h["address"])
            if menu:
                entry["menu_source"] = add_source(f"Menu: {menu['place']}, {menu['area']}", "", _menu_brief(menu), "menu")
                entry["menu_brief"] = _menu_brief(menu)
            found["places"].append(entry)

    # 3. the web: what it costs there
    if _has_web():
        step("Searching the web for prices")
        qs = [f"{p} {where} cost for two price" for p in spec["places"]] or \
             [f"{queries[0]} cost for two"] + [f"{p['name']} {where} price" for p in found["places"][:2]]
        if spec["kind"] in ("visit", "mixed") and spec["wants"]:
            qs.append(f"{spec['wants']} {where} ticket price")
        for q in qs[:MAX_SEARCHES]:
            for r in tp.web_search(q)[:3]:
                add_source(r["title"], r["url"], r["text"], "web")

    # 4. how far
    if spec["from"] and found["places"] and found["places"][0].get("lat"):
        step(f"Working out the ride from {spec['from']}")
        try:
            a = tp.geocode(spec["from"])
            p0 = found["places"][0]
            if a:
                legs = tp.road_legs([{**a, "name": spec["from"]}, {"lat": p0["lat"], "lon": p0["lon"], "name": p0["name"]}])
                found["legs"] = legs
        except Exception as e:
            print(f"[outing] road: {e!r}")
    found["sources"] = list(sources.values())
    return found


def _has_web() -> bool:
    from database import get_settings
    return bool(get_settings().tavily_api_key)


def facts(spec: dict, r: dict) -> str:
    out = [f"Outing: {spec['kind']} · {spec['people']} people · {spec['area'] or spec['city']}"
           + (f" · when: {spec['when']}" if spec["when"] else "")
           + (f" · budget ₹{spec['budget_per_person']} a person" if spec["budget_per_person"] else "")
           + (f" · wants: {spec['wants']}" if spec["wants"] else "")
           + (f" · named: {', '.join(spec['places'])}" if spec["places"] else "")]
    if r["places"]:
        out.append("Places found (Google):")
        for p in r["places"]:
            out.append(f"- {p['name']} - {p['address']}" + (f" [menu {p['menu_source']}]" if p.get("menu_source") else ""))
            if p.get("menu_brief"):
                out.append("  " + p["menu_brief"].replace("\n", "\n  "))
    if r["history"]:
        out.append("The person's own past spend where they've eaten (per head is their best guide):")
        out += [f"- {h['name']}: {h['visits']} visits, ₹{h['avg_per_head']} a head, bill ₹{h['avg_bill']} [{h['source_id']}]"
                for h in r["history"]]
    if r["other_places"]:
        out.append("Their past spend at places named:")
        out += [f"- {m['name']}: {m['payments']} payments, average ₹{m['avg']} [{m['source_id']}]" for m in r["other_places"]]
    if r["cab"]:
        out.append(f"Their cab rides: average ₹{r['cab']['avg']} a ride over {r['cab']['rides']} [{r['cab']['source_id']}]")
    if r["legs"]:
        out.append("By road: " + "; ".join(f"{l['from']} → {l['to']} {l['km']} km, ~{l['hours']} h" for l in r["legs"]))
    web = [s for s in r["sources"] if s["kind"] == "web"]
    if web:
        out.append("Web pages:")
        out += [f"[{s['id']}] {s['title']} - {s['text']}" for s in web]
    return "\n".join(out)


def clean_plan(raw: dict, sources: dict[str, dict], spec: dict) -> dict:
    options = []
    for o in (raw.get("options") or [])[:3]:
        items = []
        for it in (o.get("items") or [])[:10]:
            cost = _num(it.get("cost"))
            if cost is None or cost < 0:
                continue
            sid = str(it.get("source_id") or "").strip()
            found = it.get("source") == "found" and sid in sources
            items.append({"what": str(it.get("what") or "")[:160],
                          "category": it.get("category") if it.get("category") in CATEGORIES else "other",
                          "cost": round(cost), "per": "group" if it.get("per") == "group" else "person",
                          "source": "found" if found else "estimate", "source_id": sid if found else None,
                          "basis": str(it.get("basis") or "")[:240]})
        if items:
            options.append({"place": str(o.get("place") or "")[:140], "area": str(o.get("area") or "")[:120],
                            "why": str(o.get("why") or "")[:240], "items": items})
    if not options:
        raise ValueError("The AI didn't come back with a plan - try again, or name a place.")
    return {"title": str(raw.get("title") or "Outing plan")[:140], "summary": str(raw.get("summary") or "")[:600],
            "options": options, "tips": [str(x)[:240] for x in (raw.get("tips") or [])][:6],
            "assumptions": [str(x)[:240] for x in (raw.get("assumptions") or [])][:6]}


def work_out_budget(plan: dict, spec: dict) -> dict:
    """The money, in code - per option: each person's cost and the group's."""
    n = spec["people"]
    outs = []
    for o in plan["options"]:
        by_cat: dict[str, float] = {}
        total = found = 0.0
        for it in o["items"]:
            pp = it["cost"] if it["per"] == "person" else it["cost"] / n
            it["per_person"] = round(pp)
            by_cat[it["category"]] = by_cat.get(it["category"], 0) + pp
            total += pp
            found += pp if it["source"] == "found" else 0
        b = spec.get("budget_per_person")
        outs.append({"per_person": round(total), "group_total": round(total * n),
                     "by_category": {k: round(v) for k, v in by_cat.items()},
                     "over_by": round(total - b) if b and total > b else 0,
                     "found_share": round(100 * found / total) if total else 0})
    return {"people": n, "budget_per_person": spec.get("budget_per_person"), "options": outs}


# ── the run ────────────────────────────────────────────────────────────────

def start(plan_id: int) -> None:
    threading.Thread(target=_run, args=(plan_id,), daemon=True, name=f"outing-{plan_id}").start()


def _run(plan_id: int) -> None:
    from database import get_session_factory
    from models import OutingPlan, User
    db = get_session_factory()()
    plan = db.get(OutingPlan, plan_id)
    steps: list[dict] = []

    def step(text: str) -> None:
        steps.append({"at": datetime.now(timezone.utc).isoformat(), "text": text})
        plan.steps_json = json.dumps(steps)
        db.commit()

    try:
        caller = db.get(User, plan.user_id)
        parent = db.get(OutingPlan, plan.parent_id) if plan.parent_id else None
        today = datetime.now(tp.IST).date()
        step("Understanding the request")
        if parent and parent.spec_json:
            ask = (f"The outing so far (a spec):\n{parent.spec_json}\n\nChange asked for:\n{plan.prompt}\n"
                   "Return the whole updated spec - change only what's asked.")
        else:
            ask = f"Request:\n{plan.prompt}"
        spec = normalise_spec(tp._llm(_SPEC.format(today=today.isoformat()), ask, 1200, quick=True))
        plan.spec_json = json.dumps(spec)
        db.commit()

        old = json.loads(parent.research_json) if parent and parent.research_json else None
        same = old and parent and json.loads(parent.spec_json or "{}").get("places") == spec["places"] \
            and json.loads(parent.spec_json or "{}").get("area") == spec["area"]
        if same:
            step("Using what was found for the earlier plan")
            found = old
        else:
            found = research(db, caller, spec, step)
        plan.research_json = json.dumps(found)
        db.commit()

        step("Writing the plan")
        text = facts(spec, found)
        if parent and parent.plan_json:
            text += f"\n\nThe current plan (revise it - change what's asked, keep the rest):\n{parent.plan_json}" \
                    f"\n\nChange asked for: {plan.prompt}"
        sources = {s["id"]: s for s in found["sources"]}
        result = clean_plan(tp._llm(_PLAN, text, 6000), sources, spec)
        money = work_out_budget(result, spec)
        step("Adding it up")
        plan.plan_json, plan.budget_json = json.dumps(result), json.dumps(money)
        plan.status, plan.finished_at = "done", datetime.now(timezone.utc)
        step("Done")
    except Exception as e:
        print(f"[outing] plan {plan_id} failed: {e!r}")
        db.rollback()
        plan = db.get(OutingPlan, plan_id)
        plan.status, plan.finished_at = "failed", datetime.now(timezone.utc)
        plan.error = (str(e) if isinstance(e, ValueError) else "Something went wrong while planning - try again.")[:500]
        db.commit()
    finally:
        db.close()
