import { Suspense, lazy, useCallback, useEffect, useState } from 'react'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import BottomNav  from './components/BottomNav'
import Sidebar    from './components/Sidebar'
import PaymentClaimsInbox from './components/PaymentClaimsInbox'
import RememberPage from './components/RememberPage'
import NotificationLinks from './components/NotificationLinks'
import TopTint from './components/TopTint'
import AppUpdater from './components/AppUpdater'
import ConfirmHost from './components/ConfirmDialog'
import Home        from './pages/Home'
const Groups = page(() => import('./pages/Groups'))
const GroupDetail = page(() => import('./pages/GroupDetail'))
const AddExpense = page(() => import('./pages/AddExpense'))
const LedgerImport = page(() => import('./pages/LedgerImport'))
const MyBottles = page(() => import('./pages/MyBottles'))
const BettingAnalytics = page(() => import('./pages/BettingAnalytics'))
const Sports = page(() => import('./pages/Sports'))
const SportsCompetition = page(() => import('./pages/SportsCompetition'))
const MyBets = page(() => import('./pages/MyBets'))
const OnexAccount = page(() => import('./pages/OnexAccount'))
const PnlDashboard = page(() => import('./pages/PnlDashboard'))
const FootballTeams = page(() => import('./pages/FootballTeams'))
const FootballMatch = page(() => import('./pages/FootballMatch'))
const FootballGrades = page(() => import('./pages/FootballGrades'))
const TennisMatch = page(() => import('./pages/TennisMatch'))
const BadmintonMatch = page(() => import('./pages/BadmintonMatch'))
const HockeyMatch = page(() => import('./pages/HockeyMatch'))
const CricketMatch = page(() => import('./pages/CricketMatch'))
const CricketPlayer = page(() => import('./pages/CricketMatch'), 'CricketPlayer')
const TennisNews = page(() => import('./pages/TennisNews'))
const TennisArticle = page(() => import('./pages/TennisArticle'))
const NewGroup = page(() => import('./pages/NewGroup'))
const MonthlyGroup = page(() => import('./pages/MonthlyGroup'))
const EditGroup = page(() => import('./pages/EditGroup'))
const History = page(() => import('./pages/History'))
const SalaryDashboard = page(() => import('./pages/SalaryDashboard'))
const Discussions = page(() => import('./pages/Discussions'))
const DiscussionDetail = page(() => import('./pages/DiscussionDetail'))
const NoteDetail = page(() => import('./pages/NoteDetail'))
const MLAnalysis = page(() => import('./pages/MLAnalysis'))
const Insights = page(() => import('./pages/Insights'))
const CardBill = page(() => import('./pages/CardBill'))
const MyPlaces = page(() => import('./pages/MyPlaces'))
const Places = page(() => import('./pages/Places'))
const PlaceDetail = page(() => import('./pages/PlaceDetail'))
import Login       from './pages/Login'
const ResetPassword = page(() => import('./pages/ResetPassword'))
const AdminRecovery = page(() => import('./pages/AdminRecovery'))
const AdminCodes = page(() => import('./pages/AdminCodes'))
const AdminSpeed = page(() => import('./pages/AdminSpeed'))
const Loans = page(() => import('./pages/Loans'))
const CardsPage = page(() => import('./pages/Loans'), 'CardsPage')
const OnMe = page(() => import('./pages/OnMe'))
const SqlLab = page(() => import('./pages/SqlLab'))
const SqlLevel = page(() => import('./pages/SqlLab'), 'SqlLevel')
const SqlQuestion = page(() => import('./pages/SqlQuestion'))
const Wellness = page(() => import('./pages/Wellness'))
const Account = page(() => import('./pages/Account'))
const Lesson = page(() => import('./pages/Lesson'))
const Notifications = page(() => import('./pages/Notifications'))
const Balances = page(() => import('./pages/Balances'))
const MasterGroupDetail = page(() => import('./pages/MasterGroupDetail'))
const FriendDetail = page(() => import('./pages/FriendDetail'))
const Recommend = page(() => import('./pages/Recommend'))
const Books = page(() => import('./pages/Books'))
const BookReader = page(() => import('./pages/BookReader'))
const NarratorUsage = page(() => import('./pages/NarratorUsage'))
const BookAbout = page(() => import('./pages/BookAbout'))
const LaptopStudio = page(() => import('./pages/LaptopStudio'))
const Voices = page(() => import('./pages/Voices'))
import { UserContext, RefreshUserContext, isAdmin, isAnalyticsUser, hasBetAccess, hasHealthAccess } from './UserContext'
import { getMe, listUsersBasic } from './api'
import { setDirectory } from './utils/displayName'

// Each page is its own file, fetched the first time it's opened - the app
// starts on Home and Login alone instead of every page at once. After a
// deploy the old files are gone; a page that fails to load reloads the app
// once to pick up the new ones.
function page(load, name = 'default') {
  return lazy(() => load().then((m) => {
    sessionStorage.removeItem('chunk-reload')
    return { default: m[name] }
  }).catch((e) => {
    if (!sessionStorage.getItem('chunk-reload')) {
      sessionStorage.setItem('chunk-reload', '1')
      window.location.reload()
      return new Promise(() => {})
    }
    throw e
  }))
}
const Loading = () => <p className="p-6 text-sm text-gray-400">Loading…</p>

const SESSION_KEY = 'splitter_session_v2'

function getStoredUser() {
  try {
    const s = localStorage.getItem(SESSION_KEY)
    if (!s) return null
    const u = JSON.parse(s)
    // A session without a token can't authorise anything, so treat it as
    // signed out. Sessions saved before tokens existed land here and are
    // asked to sign in again, rather than showing an app where every
    // request fails.
    return u?.name && u?.token ? u : null
  } catch { return null }
}

export default function App() {
  const [user, setUser] = useState(getStoredUser)

  // The saved session is a snapshot from sign-in; re-read the account on
  // load (and on demand) so anything changed since - full access unlocked,
  // say - shows without signing out and back in.
  const refreshUser = useCallback(async () => {
    const stored = getStoredUser()
    if (!stored) return
    try {
      const { data } = await getMe()
      const merged = { ...stored, ...data, token: stored.token }
      localStorage.setItem(SESSION_KEY, JSON.stringify(merged))
      setUser(merged)
    } catch { /* offline or signed out - keep what we have */ }
  }, [])
  useEffect(() => { refreshUser() }, [refreshUser])

  // Everyone's full name, so screens show "Ajay" rather than the username
  // "Ajay1969" (utils/displayName). Re-rendering once it's in shows them.
  const [, setNamesLoaded] = useState(0)
  useEffect(() => {
    if (!user?.token) return
    listUsersBasic().then((r) => { setDirectory(r.data); setNamesLoaded((n) => n + 1) }).catch(() => {})
  }, [user?.token])

  const handleLogout = () => {
    localStorage.clear()
    window.location.reload()
  }

  // Logged out, the only routed page is the password reset — everything else
  // falls through to the login screen.
  if (!user) {
    return (
      <BrowserRouter>
        <Suspense fallback={<Loading />}><Routes>
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/admin-recovery" element={<AdminRecovery />} />
          <Route path="*" element={<Login onLogin={setUser} />} />
        </Routes></Suspense>
      </BrowserRouter>
    )
  }

  return (
    <UserContext.Provider value={user}>
    <RefreshUserContext.Provider value={refreshUser}>
      <BrowserRouter>
        {/* Keyed on who is signed in, so switching accounts throws the whole
            tree away and rebuilds it. Belt and braces next to the server's
            no-store headers: nothing rendered for the previous person can
            survive into the next person's session. */}
        {/* On phones the app is exactly the visible screen tall and only the
            content area scrolls - the page itself never does, so the bottom
            nav is an ordinary block under it with nothing for Safari to
            reposition. Both earlier fixes moved with the page and floated:
            position:fixed pins to iOS's layout viewport, which drifts from
            the visible screen (keyboard, collapsing toolbars), and
            position:sticky lagged mid-screen during momentum scrolling.
            Desktop keeps normal page scrolling. */}
        <TopTint />
        <AppUpdater />
        <ConfirmHost />
        <div key={user.name} className="flex h-[100dvh] overflow-hidden md:h-auto md:min-h-dvh md:overflow-visible bg-canvas">
          {/* Desktop sidebar */}
          <Sidebar user={user} onLogout={handleLogout} />

          {/* Main content — offset by sidebar width on desktop */}
          <div className="flex-1 min-w-0 md:ml-56 flex flex-col min-h-0 md:min-h-dvh">
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain md:overflow-visible">
            <div className="max-w-4xl mx-auto w-full">
              {/* Above every page, so "did this payment arrive?" can't be
                  missed whichever screen the payee happens to be on. */}
              <PaymentClaimsInbox />
              <RememberPage />
              <NotificationLinks />
              <Suspense fallback={<Loading />}><Routes>
                <Route path="/"           element={<Home />} />
                <Route path="/groups"     element={<Groups />} />
                <Route path="/groups/new"     element={<NewGroup />} />
                <Route path="/groups/monthly" element={<MonthlyGroup />} />
                <Route path="/groups/:id" element={<GroupDetail />} />
                <Route path="/groups/:id/edit" element={<EditGroup />} />
                <Route path="/groups/:id/ledger" element={<LedgerImport />} />
                <Route path="/add"        element={<AddExpense />} />
                <Route path="/recommend"  element={<Recommend />} />
                <Route path="/history"    element={<History />} />
                <Route path="/salary"     element={<SalaryDashboard />} />
                <Route path="/discuss"    element={<Discussions />} />
                <Route path="/discuss/:id" element={<DiscussionDetail />} />
                <Route path="/notes/:id"  element={<NoteDetail />} />
                <Route path="/ml-analysis" element={<MLAnalysis />} />
                <Route path="/insights" element={<Insights />} />
                <Route path="/credit-cards/card/:id" element={<CardBill />} />
                <Route path="/food/places" element={<MyPlaces />} />
                <Route path="/places" element={<Places />} />
                <Route path="/books" element={<Books />} />
                <Route path="/books/usage" element={<NarratorUsage />} />
                <Route path="/books/laptop" element={<LaptopStudio />} />
                <Route path="/books/voices" element={<Voices />} />
                <Route path="/books/:id/about" element={<BookAbout />} />
                <Route path="/books/:id" element={<BookReader />} />
                <Route path="/places/:pid" element={<PlaceDetail />} />
                <Route path="/places/name/:name" element={<PlaceDetail />} />
                <Route path="/drinks/bottles" element={<MyBottles />} />
                <Route path="/master/:key" element={<MasterGroupDetail />} />
                <Route path="/friends/:name" element={<FriendDetail />} />
                <Route path="/account" element={<Account />} />
                <Route path="/lessons/:slug" element={<Lesson />} />
                <Route path="/loans" element={<Loans />} />
                <Route path="/cards" element={<CardsPage />} />
                <Route path="/on-me" element={<OnMe />} />
                <Route path="/sql-lab" element={<SqlLab />} />
                <Route path="/sql-lab/level/:n" element={<SqlLevel />} />
                <Route path="/sql-lab/q/:qid" element={<SqlQuestion />} />
                {hasHealthAccess(user) && <Route path="/wellness" element={<Wellness />} />}
                <Route path="/notifications" element={<Notifications />} />
                <Route path="/balances/:kind" element={<Balances />} />
                {/* Admin-only: the route simply does not exist for others */}
                {isAdmin(user) && (
                  <>
                    <Route path="/admin/codes" element={<AdminCodes />} />
                    <Route path="/admin/speed" element={<AdminSpeed />} />
                  </>
                )}
                {isAnalyticsUser(user) && (
                  <>
                    <Route path="/betting" element={<BettingAnalytics />} />
                    <Route path="/sports" element={<Sports />} />
                    <Route path="/sports/competition" element={<SportsCompetition />} />
                    <Route path="/betting/match" element={<TennisMatch />} />
                    <Route path="/betting/badminton-match" element={<BadmintonMatch />} />
                    {hasBetAccess(user) && <Route path="/my-bets" element={<MyBets />} />}
                    {hasBetAccess(user) && <Route path="/1x" element={<OnexAccount />} />}
                    <Route path="/betting/pnl" element={<PnlDashboard />} />
                    <Route path="/football/teams" element={<FootballTeams />} />
                    <Route path="/football/match" element={<FootballMatch />} />
                    <Route path="/hockey/match" element={<HockeyMatch />} />
                    <Route path="/cricket/match" element={<CricketMatch />} />
                    <Route path="/cricket/player/:id" element={<CricketPlayer />} />
                    <Route path="/football/grades" element={<FootballGrades />} />
                  </>
                )}
                {/* Sports news: badminton for everyone, tennis and football for the sports people (the server decides) */}
                <Route path="/tennis/news" element={<TennisNews />} />
                <Route path="/tennis/news/:id" element={<TennisArticle />} />
              </Routes></Suspense>
            </div>
            </div>

            {/* Mobile bottom nav - the last block of the screen-tall column,
                below the scrolling content (see the comment above). */}
            <BottomNav user={user} onLogout={handleLogout} />
          </div>
        </div>
      </BrowserRouter>
    </RefreshUserContext.Provider>
    </UserContext.Provider>
  )
}
