import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { NavLink, Route, Routes } from "react-router-dom";
import { api } from "./lib/api";
import AuthPage from "./pages/Auth";
import DashboardPage from "./pages/Dashboard";
import PortfolioPage from "./pages/Portfolio";
import SettingsPage from "./pages/Settings";
import CryptoPage from "./pages/Crypto";
import AlertsPage from "./pages/Alerts";
import AnalysisPage from "./pages/Analysis";
import IpoPage from "./pages/Ipo";
import FlagsPage from "./pages/Flags";
import NewsPage from "./pages/News";
import StartupsPage from "./pages/Startups";
import AssistantPage from "./pages/Assistant";
import PepitesPage from "./pages/Pepites";
import OpportunitesPage from "./pages/Opportunites";
import SimulateurPage from "./pages/Simulateur";
import ComptesPage from "./pages/Comptes";
import ConseilsPage from "./pages/Conseils";
import UpcomingPage, { UPCOMING } from "./pages/Upcoming";

const NAV = [
  { to: "/", label: "Dashboard", end: true },
  { to: "/conseils", label: "Conseils du jour" },
  { to: "/comptes", label: "Mes comptes" },
  { to: "/portefeuille", label: "Mon portefeuille" },
  { to: "/analyse", label: "Analyse des actions" },
  { to: "/pepites", label: "Pépites du marché" },
  { to: "/opportunites", label: "Opportunités du moment" },
  { to: "/simulateur", label: "Simulateur d'investissement" },
  { to: "/a-eviter", label: "Investissements à éviter" },
  { to: "/crypto", label: "Cryptomonnaies" },
  { to: "/ipo", label: "Futures IPO" },
  { to: "/actualites", label: "Actualités" },
  { to: "/startups", label: "Startups" },
  { to: "/alertes", label: "Alertes du marché", badge: "alerts" },
  { to: "/assistant", label: "Assistant IA" },
  ...UPCOMING.map((u) => ({ to: `/${u.slug}`, label: u.title, phase: u.phase })),
  { to: "/parametres", label: "Paramètres" },
];

export default function App() {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ["auth"], queryFn: () => api<{ needsSetup: boolean; loggedIn: boolean; email: string | null }>("/api/auth/status") });
  const [menuOpen, setMenuOpen] = useState(false);
  const unreadQ = useQuery({
    queryKey: ["alerts-unread"],
    queryFn: () => api<{ count: number }>("/api/alerts/unread"),
    refetchInterval: 5 * 60_000,
    enabled: !!status.data?.loggedIn,
  });
  const unread = unreadQ.data?.count ?? 0;
  const health = useQuery({ queryKey: ["health"], queryFn: () => api<{ version?: string }>("/api/health"), staleTime: Infinity });

  if (status.isLoading) return <div className="p-8 text-muted">Chargement…</div>;
  if (status.isError) return <div className="p-8 text-down">Serveur injoignable. Vérifie que l'application est démarrée.</div>;
  if (!status.data?.loggedIn) return <AuthPage needsSetup={!!status.data?.needsSetup} />;

  const logout = async () => {
    await api("/api/auth/logout", { method: "POST" });
    qc.clear();
    void status.refetch();
  };

  return (
    <div className="flex min-h-full">
      <aside className={`${menuOpen ? "fixed inset-0 z-30 block" : "hidden"} w-64 shrink-0 border-r border-line bg-panel md:static md:block`}>
        <div className="flex items-center justify-between px-5 py-5">
          <div>
            <div className="text-lg font-semibold">Invest Intelligence</div>
            <div className="text-xs text-muted">Usage personnel · pas un conseil en investissement</div>
          </div>
          <button className="md:hidden text-muted" onClick={() => setMenuOpen(false)} aria-label="Fermer le menu">✕</button>
        </div>
        <nav className="flex flex-col gap-0.5 px-3 pb-6">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={"end" in n ? n.end : false}
              onClick={() => setMenuOpen(false)}
              className={({ isActive }) =>
                `flex items-center justify-between rounded-lg px-3 py-2 text-sm ${isActive ? "bg-panel2 text-text" : "text-muted hover:bg-panel2 hover:text-text"}`
              }
            >
              <span>{n.label}</span>
              {"badge" in n && unread > 0 && <span className="rounded-full bg-down px-1.5 py-0.5 text-[10px] font-semibold text-white">{unread > 99 ? "99+" : unread}</span>}
              {"phase" in n && <span className="rounded bg-bg px-1.5 py-0.5 text-[10px] text-muted">P{n.phase}</span>}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-line px-5 py-4 text-xs text-muted">
          <div className="truncate">{status.data.email}</div>
          <button className="mt-2 underline hover:text-text" onClick={logout}>Se déconnecter</button>
          <div className="mt-2">Version {health.data?.version ?? "0.1 (ancienne)"}</div>
        </div>
      </aside>
      <main className="min-w-0 flex-1">
        <div className="flex items-center gap-3 border-b border-line px-4 py-3 md:hidden">
          <button className="btn-ghost" onClick={() => setMenuOpen(true)} aria-label="Ouvrir le menu">☰</button>
          <span className="font-semibold">Invest Intelligence</span>
        </div>
        <div className="mx-auto max-w-7xl p-4 md:p-6">
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/portefeuille" element={<PortfolioPage />} />
            <Route path="/parametres" element={<SettingsPage />} />
            <Route path="/analyse" element={<AnalysisPage />} />
            <Route path="/crypto" element={<CryptoPage />} />
            <Route path="/ipo" element={<IpoPage />} />
            <Route path="/a-eviter" element={<FlagsPage />} />
            <Route path="/actualites" element={<NewsPage />} />
            <Route path="/startups" element={<StartupsPage />} />
            <Route path="/alertes" element={<AlertsPage />} />
            <Route path="/assistant" element={<AssistantPage />} />
            <Route path="/pepites" element={<PepitesPage />} />
            <Route path="/opportunites" element={<OpportunitesPage />} />
            <Route path="/simulateur" element={<SimulateurPage />} />
            <Route path="/comptes" element={<ComptesPage />} />
            <Route path="/conseils" element={<ConseilsPage />} />
            {UPCOMING.map((u) => (
              <Route key={u.slug} path={`/${u.slug}`} element={<UpcomingPage item={u} />} />
            ))}
          </Routes>
          <footer className="mt-10 border-t border-line pt-4 text-xs text-muted">
            Informations à caractère général, pas un conseil en investissement. Les performances passées ne préjugent pas des performances futures. Risque de perte en capital.
          </footer>
        </div>
      </main>
    </div>
  );
}
