import time
import timings
from fastapi import Depends
from auth import require_admin
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from contextlib import asynccontextmanager
from database import create_tables, get_settings
from routers import (
    groups, expenses, settlements, stats, users, payments, activity, recommend,
    food, knowledge_api, forecast, cron, receipts, push, loans, gmail_auth,
    credit_cards, payment_claims, nudges, ledger, drinks, tennis, bets, badminton, hockey, cricket, football, picks, recipes, ask, salary, discussions, lessons, gplaces, treats, notes, wellness,
    sync_reminder, onex, on_me, sql_lab, merchants, books, laptop, audiobook,
)


def _settle_existing_historical():
    """One-time migration: settle all expenses in already-historical groups."""
    from database import get_session_factory
    from models import Group
    from routers.groups import _settle_all_expenses
    db = get_session_factory()()
    try:
        for group in db.query(Group).filter(Group.is_historical == True).all():
            _settle_all_expenses(group, db)
        db.commit()
    finally:
        db.close()


@asynccontextmanager
async def lifespan(app: FastAPI):
    create_tables()
    try:
        _settle_existing_historical()
    except Exception as e:
        print(f"[warn] startup settle migration failed (non-fatal): {e}")
    # Expenses a previous process queued for LLM categorising but never
    # finished (a deploy or restart in between) - see expense_classifier.
    try:
        import expense_classifier
        expense_classifier.sweep()
    except Exception as e:
        print(f"[warn] pending categorisation sweep failed (non-fatal): {e}")
    # Once: learn payees from descriptions people wrote before the shared
    # merchant memory existed - see merchant_memory.backfill. In a thread:
    # it walks every described statement payment, which is not something
    # the app should wait on to start serving.
    def _merchant_backfill():
        try:
            import merchant_memory
            merchant_memory.backfill()
            merchant_memory.repair_autopay()
            merchant_memory.place_visits_once()
            import places
            places.tidy_once()
            import one_off
            one_off.overpay_to_loan()
            one_off.drop_duplicate_50()
            import card_details
            card_details.reparse_once()
        except Exception as e:
            print(f"[warn] merchant memory backfill failed (non-fatal): {e}")
    import threading
    threading.Thread(target=_merchant_backfill, daemon=True, name="merchant-backfill").start()
    # Betting analytics' Sets numbers - one pass over every tennis match.
    import tennis_sync
    threading.Thread(target=tennis_sync.warm_stats, daemon=True, name="tennis-stats").start()
    # The Live tab's ESPN matches and WTA points, ready before it's opened.
    import tennis_live
    threading.Thread(target=tennis_live.warm, daemon=True, name="tennis-live").start()
    import tennis_upcoming
    threading.Thread(target=tennis_upcoming.warm, daemon=True, name="tennis-upcoming").start()
    # Tennis news: the publishers' feeds read every 10 minutes, new stories pushed.
    import tennis_news
    threading.Thread(target=tennis_news.loop, daemon=True, name="tennis-news").start()
    # Badminton: BWF results from 2018 read in once (resumable), then kept current.
    import badminton
    threading.Thread(target=badminton.loop, daemon=True, name="badminton-sync").start()
    threading.Thread(target=badminton.keep_live, daemon=True, name="badminton-live").start()
    import badminton_model
    threading.Thread(target=badminton_model.loop, daemon=True, name="badminton-model").start()
    import tennis_model
    threading.Thread(target=tennis_model.loop, daemon=True, name="tennis-model").start()
    import hockey
    threading.Thread(target=hockey.keep_live, daemon=True, name="hockey-live").start()
    import cricket as cricket_espn
    threading.Thread(target=cricket_espn.keep_live, daemon=True, name="cricket-live").start()
    import cricket_upcoming
    threading.Thread(target=cricket_upcoming.loop, daemon=True, name="cricket-upcoming").start()
    import cricsheet
    threading.Thread(target=cricsheet.loop, daemon=True, name="cricsheet").start()
    threading.Thread(target=hockey.history_loop, daemon=True, name="hockey-history").start()
    import hockey_model
    threading.Thread(target=hockey_model.loop, daemon=True, name="hockey-model").start()
    import football
    import football_model
    threading.Thread(target=football.history_loop, daemon=True, name="football-history").start()
    threading.Thread(target=football.recent_loop, daemon=True, name="football-nations").start()
    threading.Thread(target=football_model.loop, daemon=True, name="football-model").start()
    import football_lineups
    threading.Thread(target=football_lineups.loop, daemon=True, name="football-lineups").start()
    import football_ml
    threading.Thread(target=football_ml.loop, daemon=True, name="football-ml").start()
    import football_news
    threading.Thread(target=football_news.loop, daemon=True, name="football-news").start()
    import football_ml_picks
    threading.Thread(target=football_ml_picks.loop, daemon=True, name="football-picks").start()
    # Woken after 12:30 IST with today's daily jobs not yet run (the cron
    # ping was refused, say)? Run them now - see routers/cron.py.
    cron.maybe_catch_up()
    yield


app = FastAPI(title="Settle API", version="1.0.0", lifespan=lifespan)


@app.get("/admin/speed", response_model=dict)
def admin_speed(_=Depends(require_admin)):
    """Every endpoint's timings since the server started (timings.py)."""
    return timings.report()

settings = get_settings()
origins = [o.strip() for o in settings.allowed_origins.split(",")]

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def no_caching(request, call_next):
    """Never let one person's data be served to the next one.

    Identity used to travel in the URL (`?name=Utkarsh`), which meant every
    user fetched different URLs and a cache could not confuse them. Once
    identity moved into the Authorization header — which is the right place
    for it — everyone started requesting the *same* URLs, and a browser
    holding a cached /stats/overview/all from the previous account would
    happily hand it to the next one. That is why people saw someone else's
    groups and numbers until the page was refreshed.

    Every response here is personal and cheap to recompute, so none of it
    should ever be stored. `Vary` is belt and braces for any proxy in front
    of us that caches despite being told not to.
    """
    cron.maybe_catch_up()        # today's daily jobs, if due and not yet run
    t0 = time.perf_counter()
    response = await call_next(request)
    took = time.perf_counter() - t0
    route = request.scope.get("route")
    timings.record(f"{request.method} {getattr(route, 'path', None) or 'other'}", took)
    response.headers["Server-Timing"] = f"app;dur={took * 1000:.0f}"
    response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
    response.headers["Pragma"] = "no-cache"
    response.headers["Vary"] = "Authorization"
    return response

app.include_router(users.router)
app.include_router(groups.router)
app.include_router(expenses.router)
app.include_router(settlements.router)
app.include_router(stats.router)
app.include_router(salary.router)
app.include_router(discussions.router)
app.include_router(payments.router)
app.include_router(activity.router)
app.include_router(recommend.router)
app.include_router(food.router)
app.include_router(knowledge_api.router)
app.include_router(forecast.router)
app.include_router(cron.router)
app.include_router(receipts.router)
app.include_router(push.router)
app.include_router(loans.router)
app.include_router(gmail_auth.router)
app.include_router(credit_cards.router)
app.include_router(payment_claims.router)
app.include_router(nudges.router)
app.include_router(ledger.router)
app.include_router(drinks.router)
app.include_router(tennis.router)
app.include_router(bets.router)
app.include_router(badminton.router)
app.include_router(hockey.router)
app.include_router(cricket.router)
app.include_router(football.router)
app.include_router(picks.router)
app.include_router(recipes.router)
app.include_router(ask.router)
app.include_router(lessons.router)
app.include_router(gplaces.router)
app.include_router(merchants.router)
app.include_router(treats.router)
app.include_router(notes.router)
app.include_router(wellness.router)
app.include_router(sync_reminder.router)
app.include_router(onex.router)
app.include_router(on_me.router)
app.include_router(sql_lab.router)
app.include_router(books.router)
app.include_router(laptop.router)
app.include_router(audiobook.router)


@app.get("/health")
def health():
    return {"status": "ok"}
