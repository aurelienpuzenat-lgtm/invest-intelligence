import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { fmtDate, fmtDateTime, fmtEur } from "../lib/format";

type ClassId = "actions" | "obligations" | "monetaire" | "crypto";
type Alloc = Partial<Record<ClassId, number>>;
interface Backtest { from: string; to: string; months: number; annualReturn: number; annualVolatility: number; maxDrawdown: number; worst12m: number; best12m: number; path: Array<{ day: string; value: number }> }
interface Projection { invested: number; p10: number; p50: number; p90: number; probLoss: number; fan: Array<{ year: number; invested: number; p10: number; p50: number; p90: number }> }
interface Profile { id: string; label: string; description: string; alloc: Alloc; error: string | null; backtest: Backtest | null; projection: Projection | null; warnings: string[] }
interface ClassInfo { id: ClassId; label: string; symbol: string | null; name: string | null; currency: string | null; fetchedAt: string | null; first: string | null; last: string | null; error: string | null }
interface Idea { name: string; symbol: string | null; share: number | null; why: string; from: string; link: string | null }
interface Ideas { actions: Idea[]; obligations: Idea[]; monetaire: Idea[]; crypto: Idea[]; ipo: Idea[]; startups: Idea[]; excluded: string[]; rules: string[] }
interface SimResponse {
  input: { amount: number; horizonYears: number; spreadMonths: number };
  ideas: Ideas | null;
  source: string; classes: ClassInfo[]; profiles: Profile[]; custom: Profile | null;
  current: { total: number; asOf: string; split: Record<string, number> } | null;
}

const CLASS: Record<ClassId | "autres", { label: string; color: string }> = {
  actions: { label: "Actions monde", color: "#4f8cff" },
  obligations: { label: "Obligations", color: "#22c55e" },
  monetaire: { label: "Monétaire / liquidités", color: "#a3a3a3" },
  crypto: { label: "Crypto", color: "#f59e0b" },
  autres: { label: "Autres", color: "#a855f7" },
};
const IDS: ClassId[] = ["actions", "obligations", "monetaire", "crypto"];
const pct = (v: number, d = 1) => `${v > 0 ? "+" : ""}${(v * 100).toLocaleString("fr-FR", { maximumFractionDigits: d })} %`;
const share = (v: number) => `${Math.round(v * 100)} %`;

export default function SimulateurPage() {
  const [amount, setAmount] = useState("5000");
  const [years, setYears] = useState("10");
  const [mode, setMode] = useState<"once" | "spread">("once");
  const [spread, setSpread] = useState("12");
  const [useCustom, setUseCustom] = useState(false);
  const [custom, setCustom] = useState<Record<ClassId, string>>({ actions: "60", obligations: "30", monetaire: "10", crypto: "0" });
  const [data, setData] = useState<SimResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [picked, setPicked] = useState("equilibree");

  const customTotal = IDS.reduce((s, k) => s + (Number(custom[k]) || 0), 0);
  const run = async () => {
    setErr(null);
    const a = Number(amount.replace(/\s/g, "").replace(",", "."));
    const y = Math.round(Number(years));
    if (!(a > 0)) return setErr("Indique un montant positif.");
    if (!(y >= 1 && y <= 40)) return setErr("Durée de 1 à 40 ans.");
    if (useCustom && customTotal !== 100) return setErr(`Ta répartition fait ${customTotal} % : elle doit faire 100 %.`);
    setBusy(true);
    try {
      setData(await api<SimResponse>("/api/simulator", {
        method: "POST",
        body: {
          amount: a, horizonYears: y, spreadMonths: mode === "once" ? 1 : Math.max(1, Math.min(120, Math.round(Number(spread) || 1))),
          custom: useCustom ? Object.fromEntries(IDS.map((k) => [k, Number(custom[k]) || 0])) : null,
        },
      }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const profiles = data ? [...data.profiles, ...(data.custom ? [data.custom] : [])] : [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Simulateur d'investissement</h1>
        <p className="max-w-3xl text-sm text-muted">
          Indique une somme et une durée. Le simulateur te montre ce qu'elle pourrait devenir selon 3 façons de la répartir, avec des exemples concrets.
          Ce sont des ordres de grandeur, pas des prévisions ni un conseil personnalisé.
        </p>
      </div>

      <div className="card border-warn/40 text-sm text-muted">
        <div className="text-xs font-medium text-warn">Avant d'investir</div>
        <ul className="mt-1 list-disc space-y-1 pl-4">
          <li>Garde de côté une épargne de précaution disponible à tout moment (souvent 3 à 6 mois de dépenses) : elle ne devrait pas être investie ici.</li>
          <li>N'investis en actions ou en crypto que de l'argent dont tu n'as pas besoin avant plusieurs années : une baisse peut durer longtemps.</li>
          <li>Les performances passées ne préjugent pas des performances futures. Risque de perte en capital.</li>
        </ul>
      </div>

      <div className="card space-y-4">
        <div className="flex flex-wrap items-end gap-4">
          <label className="text-sm">
            <span className="text-xs text-muted">Somme à investir (€)</span>
            <input className="input mt-1 w-40" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <label className="text-sm">
            <span className="text-xs text-muted">Durée de placement (années)</span>
            <input className="input mt-1 w-28" type="number" min={1} max={40} value={years} onChange={(e) => setYears(e.target.value)} />
          </label>
          <div className="text-sm">
            <span className="text-xs text-muted">Versement</span>
            <div className="mt-1 flex rounded-lg border border-line p-0.5">
              <button className={`rounded-md px-3 py-1.5 ${mode === "once" ? "bg-panel2" : "text-muted"}`} onClick={() => setMode("once")}>En une fois</button>
              <button className={`rounded-md px-3 py-1.5 ${mode === "spread" ? "bg-panel2" : "text-muted"}`} onClick={() => setMode("spread")}>Étalé chaque mois</button>
            </div>
          </div>
          {mode === "spread" && (
            <label className="text-sm">
              <span className="text-xs text-muted">Sur combien de mois</span>
              <input className="input mt-1 w-28" type="number" min={1} max={120} value={spread} onChange={(e) => setSpread(e.target.value)} />
            </label>
          )}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={useCustom} onChange={(e) => setUseCustom(e.target.checked)} />
          Tester aussi ma propre répartition
        </label>
        {useCustom && (
          <div className="flex flex-wrap items-end gap-3">
            {IDS.map((k) => (
              <label key={k} className="text-sm">
                <span className="text-xs text-muted">{CLASS[k].label} (%)</span>
                <input className="input mt-1 w-24" type="number" min={0} max={100} value={custom[k]} onChange={(e) => setCustom({ ...custom, [k]: e.target.value })} />
              </label>
            ))}
            <span className={`pb-2 text-xs ${customTotal === 100 ? "text-muted" : "text-down"}`}>Total : {customTotal} %</span>
          </div>
        )}
        <div className="flex items-center gap-3">
          <button className="btn" disabled={busy} onClick={() => void run()}>{busy ? "Calcul en cours…" : "Simuler"}</button>
          {err && <span className="text-sm text-down">{err}</span>}
        </div>
      </div>

      {data && (
        <>
          <div className="card space-y-4">
            <h2 className="text-lg font-semibold">
              Avec {fmtEur(data.input.amount, true)}{data.input.spreadMonths > 1 ? ` versés sur ${data.input.spreadMonths} mois` : ""}, dans {data.input.horizonYears} an{data.input.horizonYears > 1 ? "s" : ""}, tu pourrais avoir environ :
            </h2>
            <RangeChart profiles={profiles} invested={data.input.amount} picked={picked} onPick={setPicked} />
            <div className="grid gap-3 md:grid-cols-3">
              {profiles.map((p) => <SimpleCard key={p.id} p={p} active={p.id === picked} onPick={() => setPicked(p.id)} />)}
            </div>
            <p className="text-xs text-muted">Fourchette = 8 cas sur 10 si l'avenir ressemblait au passé. Ce ne sont pas des prévisions. Frais, impôts et inflation non déduits.</p>
          </div>

          {data.ideas && profiles.find((p) => p.id === picked) && (
            <Examples p={profiles.find((p) => p.id === picked)!} amount={data.input.amount} ideas={data.ideas} />
          )}

          <details className="card">
            <summary className="cursor-pointer text-sm font-medium">Voir les détails (chiffres du passé, ton portefeuille, sources)</summary>
            <div className="mt-4 space-y-4">
              <div className="grid gap-4 lg:grid-cols-3">
                {profiles.map((p) => <ProfileCard key={p.id} p={p} input={data.input} />)}
              </div>
              {data.current && <CurrentPortfolio current={data.current} amount={data.input.amount} profiles={profiles} />}
              <Sources classes={data.classes} source={data.source} />
            </div>
          </details>
        </>
      )}
    </div>
  );
}

const risk = (p: Profile) => {
  const dd = p.backtest?.maxDrawdown ?? 0;
  return dd > -0.12 ? { label: "Risque faible", cls: "bg-up/15 text-up" } : dd > -0.3 ? { label: "Risque moyen", cls: "bg-warn/15 text-warn" } : { label: "Risque élevé", cls: "bg-down/15 text-down" };
};

function SimpleCard({ p, active, onPick }: { p: Profile; active: boolean; onPick: () => void }) {
  const r = risk(p);
  return (
    <button className={`rounded-lg border p-3 text-left ${active ? "border-accent bg-panel2" : "border-line hover:bg-panel2"}`} onClick={onPick}>
      <div className="flex items-center justify-between">
        <span className="font-semibold">{p.label}</span>
        {p.projection && <span className={`rounded px-1.5 py-0.5 text-xs ${r.cls}`}>{r.label}</span>}
      </div>
      {p.error ? (
        <p className="mt-1 text-sm text-down">{p.error}</p>
      ) : p.projection && p.backtest ? (
        <>
          <p className="mt-1 text-sm">Entre <b>{fmtEur(p.projection.p10, true)}</b> et <b>{fmtEur(p.projection.p90, true)}</b>.</p>
          <p className="text-sm text-muted">Le plus probable : environ {fmtEur(p.projection.p50, true)}.</p>
          <p className="mt-1 text-xs text-muted">Dans le passé, elle a déjà baissé de {Math.abs(Math.round(p.backtest.maxDrawdown * 100))} % avant de remonter.</p>
        </>
      ) : null}
      <p className="mt-2 text-xs text-accent">{active ? "Exemple concret affiché ci-dessous ↓" : "Voir un exemple concret"}</p>
    </button>
  );
}

/** Un seul graphique : la fourchette de chaque répartition, la valeur la plus probable et la somme versée. */
function RangeChart({ profiles, invested, picked, onPick }: { profiles: Profile[]; invested: number; picked: string; onPick: (id: string) => void }) {
  const ok = profiles.filter((p) => p.projection);
  if (!ok.length) return null;
  const max = Math.max(...ok.map((p) => p.projection!.p90), invested) * 1.08;
  const W = 640, row = 34, left = 110, H = ok.length * row + 26;
  const x = (v: number) => left + (v / max) * (W - left - 10);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-3xl" role="img" aria-label="Fourchette de résultats par répartition">
      <line x1={x(invested)} x2={x(invested)} y1={4} y2={H - 18} stroke="#a3a3a3" strokeDasharray="4 3" />
      <text x={x(invested)} y={H - 4} fontSize={11} fill="#9ca3af" textAnchor="middle">somme versée {fmtEur(invested, true)}</text>
      {ok.map((p, i) => {
        const y = 10 + i * row;
        const pr = p.projection!;
        const on = p.id === picked;
        return (
          <g key={p.id} onClick={() => onPick(p.id)} style={{ cursor: "pointer" }}>
            <text x={0} y={y + 13} fontSize={13} fill={on ? "#e5e7eb" : "#9ca3af"} fontWeight={on ? 600 : 400}>{p.label}</text>
            <rect x={x(pr.p10)} y={y + 2} width={Math.max(2, x(pr.p90) - x(pr.p10))} height={16} rx={8} fill="#4f8cff" opacity={on ? 0.55 : 0.25} />
            <circle cx={x(pr.p50)} cy={y + 10} r={5} fill="#4f8cff" />
          </g>
        );
      })}
    </svg>
  );
}

function Examples({ p, amount, ideas }: { p: Profile; amount: number; ideas: Ideas }) {
  const groups: Array<{ id: ClassId; title: string; items: Idea[] }> = [
    { id: "actions", title: "Actions et ETF", items: ideas.actions },
    { id: "obligations", title: "Obligations", items: ideas.obligations },
    { id: "monetaire", title: "Épargne de court terme", items: ideas.monetaire },
    { id: "crypto", title: "Cryptomonnaies", items: ideas.crypto },
  ];
  const watch = [...ideas.ipo, ...ideas.startups];
  return (
    <div className="card space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Exemple concret pour la répartition « {p.label} »</h2>
        <p className="text-xs text-muted">Pistes à étudier tirées des rubriques de l'application, pas un conseil : vérifie chaque produit avant d'acheter.</p>
      </div>
      {groups.map((g) => {
        const part = (p.alloc[g.id] ?? 0) * amount;
        if (part <= 0) return null;
        return (
          <div key={g.id}>
            <div className="flex items-baseline justify-between border-b border-line pb-1">
              <span className="font-medium"><span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: CLASS[g.id].color }} />{g.title}</span>
              <span className="tabular-nums text-sm">{fmtEur(part, true)}</span>
            </div>
            <ul className="mt-1 space-y-1">
              {g.items.filter((i) => i.share).map((i) => (
                <li key={i.name} className="flex items-start justify-between gap-3 text-sm">
                  <div>
                    <span>{i.name}</span>{i.symbol && <span className="text-muted"> {i.symbol}</span>}
                    <div className="text-xs text-muted">
                      {i.why} {i.link ? <Link className="underline" to={i.link}>{i.from}</Link> : <span>{i.from}</span>}
                    </div>
                  </div>
                  <span className="whitespace-nowrap tabular-nums">{fmtEur(part * (i.share ?? 0), true)}</span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {watch.length > 0 && (
        <div>
          <div className="border-b border-line pb-1 font-medium">À surveiller (pas de montant : pas encore achetables en Bourse)</div>
          <ul className="mt-1 space-y-1 text-sm">
            {watch.map((i) => (
              <li key={i.name}>
                {i.name}{i.symbol && <span className="text-muted"> {i.symbol}</span>}
                <div className="text-xs text-muted">
                  {i.why}{" "}
                  {i.link?.startsWith("http") ? <a className="underline" href={i.link} target="_blank" rel="noreferrer noopener">{i.from}</a> : i.link ? <Link className="underline" to={i.link}>{i.from}</Link> : i.from}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      <details className="text-xs text-muted">
        <summary className="cursor-pointer">Comment cet exemple est construit</summary>
        <ul className="mt-1 list-disc space-y-0.5 pl-4">{ideas.rules.map((r) => <li key={r}>{r}</li>)}</ul>
        {ideas.excluded.length > 0 && <p className="mt-1">Écartés car signalés dans Investissements à éviter : {ideas.excluded.join(", ")}.</p>}
      </details>
    </div>
  );
}

function ProfileCard({ p, input }: { p: Profile; input: SimResponse["input"] }) {
  const proj = p.projection;
  const bt = p.backtest;
  return (
    <div className="card space-y-3">
      <div>
        <h2 className="text-lg font-semibold">{p.label}</h2>
        <p className="text-xs text-muted">{p.description}</p>
      </div>
      <AllocBar alloc={p.alloc} amount={input.amount} />
      {p.error ? (
        <p className="text-sm text-down">{p.error}</p>
      ) : proj && bt ? (
        <>
          <div className="rounded-lg border border-line p-3">
            <div className="text-xs text-muted">Dans {input.horizonYears} an{input.horizonYears > 1 ? "s" : ""}, pour {fmtEur(proj.invested, true)} versés{input.spreadMonths > 1 ? ` sur ${input.spreadMonths} mois` : ""} :</div>
            <div className="mt-1 text-sm">8 cas sur 10 entre <b>{fmtEur(proj.p10, true)}</b> et <b>{fmtEur(proj.p90, true)}</b></div>
            <div className="text-sm">Valeur médiane : <b>{fmtEur(proj.p50, true)}</b></div>
            <div className={`text-xs ${proj.probLoss > 0.2 ? "text-warn" : "text-muted"}`}>Probabilité de finir sous la somme versée : {Math.round(proj.probLoss * 100)} %</div>
          </div>
          <Fan proj={proj} />
          <div className="text-xs text-muted">
            <div className="font-medium text-text">Par le passé ({fmtDate(bt.from + "-01")} → {fmtDate(bt.to + "-01")}, rééquilibrage mensuel)</div>
            <div>Rendement moyen : {pct(bt.annualReturn)} par an · Variations (volatilité) : {(bt.annualVolatility * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} % par an</div>
            <div>Pire baisse depuis un sommet : <span className="text-down">{pct(bt.maxDrawdown, 0)}</span> · Pire année glissante : <span className="text-down">{pct(bt.worst12m, 0)}</span> · Meilleure : <span className="text-up">{pct(bt.best12m, 0)}</span></div>
          </div>
          {p.warnings.length > 0 && <ul className="list-disc space-y-0.5 pl-4 text-xs text-warn">{p.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
        </>
      ) : null}
    </div>
  );
}

function AllocBar({ alloc, amount }: { alloc: Alloc; amount: number }) {
  const parts = IDS.filter((k) => (alloc[k] ?? 0) > 0);
  return (
    <div>
      <div className="flex h-3 overflow-hidden rounded">
        {parts.map((k) => <div key={k} style={{ width: `${(alloc[k] ?? 0) * 100}%`, background: CLASS[k].color }} />)}
      </div>
      <ul className="mt-2 space-y-0.5 text-xs">
        {parts.map((k) => (
          <li key={k} className="flex justify-between">
            <span><span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: CLASS[k].color }} />{CLASS[k].label} · {share(alloc[k] ?? 0)}</span>
            <span className="tabular-nums">{fmtEur(amount * (alloc[k] ?? 0), true)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Fourchette année par année : bande 10 %–90 %, ligne médiane, et somme versée en pointillés. */
function Fan({ proj }: { proj: Projection }) {
  const W = 320, H = 120, P = 4;
  const data = proj.fan;
  const max = Math.max(...data.map((d) => d.p90), proj.invested) * 1.05;
  const x = (i: number) => P + (i / Math.max(1, data.length - 1)) * (W - 2 * P);
  const y = (v: number) => H - P - (v / max) * (H - 2 * P);
  const band = [...data.map((d, i) => `${x(i)},${y(d.p90)}`), ...[...data].reverse().map((d, i) => `${x(data.length - 1 - i)},${y(d.p10)}`)].join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Fourchette de valeur année par année">
      <polygon points={band} fill="#4f8cff" opacity={0.18} />
      <polyline points={data.map((d, i) => `${x(i)},${y(d.p50)}`).join(" ")} fill="none" stroke="#4f8cff" strokeWidth={2} />
      <polyline points={data.map((d, i) => `${x(i)},${y(d.invested)}`).join(" ")} fill="none" stroke="#a3a3a3" strokeWidth={1} strokeDasharray="4 3" />
      <text x={P} y={12} fontSize={9} fill="#9ca3af">An 1</text>
      <text x={W - P} y={12} fontSize={9} fill="#9ca3af" textAnchor="end">An {data.length}</text>
    </svg>
  );
}

function CurrentPortfolio({ current, amount, profiles }: { current: NonNullable<SimResponse["current"]>; amount: number; profiles: Profile[] }) {
  const keys = ["actions", "obligations", "monetaire", "crypto", "autres"] as const;
  const total = current.total;
  const after = (p: Profile) => {
    const t = total + amount;
    return Object.fromEntries(keys.map((k) => [k, ((current.split[k] ?? 0) + amount * ((p.alloc as Record<string, number>)[k] ?? 0)) / t]));
  };
  return (
    <div className="card overflow-x-auto">
      <h2 className="font-semibold">Avec ton portefeuille actuel</h2>
      <p className="text-xs text-muted">
        Tes comptes valent {fmtEur(total, true)} (calcul du {fmtDateTime(current.asOf)}). Voici la répartition globale aujourd'hui, et après l'ajout de {fmtEur(amount, true)} selon chaque répartition.
        Les actions et ETF de tes comptes sont comptés en « Actions monde », même s'ils sont plus concentrés.
      </p>
      <table className="data mt-2">
        <thead>
          <tr><th>Classe</th><th className="text-right">Aujourd'hui</th>{profiles.map((p) => <th key={p.id} className="text-right">Après · {p.label}</th>)}</tr>
        </thead>
        <tbody>
          {keys.map((k) => {
            const now = (current.split[k] ?? 0) / total;
            const afters = profiles.map((p) => after(p)[k] as number);
            if (now === 0 && afters.every((v) => v === 0)) return null;
            return (
              <tr key={k}>
                <td><span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: CLASS[k].color }} />{CLASS[k].label}</td>
                <td className="text-right tabular-nums">{share(now)}</td>
                {afters.map((v, i) => <td key={profiles[i]!.id} className="text-right tabular-nums">{share(v)}</td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Sources({ classes, source }: { classes: ClassInfo[]; source: string }) {
  return (
    <div className="card text-xs text-muted">
      <h2 className="text-sm font-semibold text-text">Données utilisées</h2>
      <ul className="mt-1 space-y-0.5">
        {classes.map((c) => (
          <li key={c.id}>
            <span className="text-text">{c.label}</span> :{" "}
            {c.symbol ? `${c.name} (${c.symbol}, ${c.currency}), cours de ${fmtDate(c.first)} à ${fmtDate(c.last)}, données du ${fmtDateTime(c.fetchedAt)}${c.currency !== "EUR" ? ". Attention : série en dollars, l'effet du taux de change euro/dollar est inclus" : ""}.` : <span className="text-down">indisponible ({c.error})</span>}
          </li>
        ))}
      </ul>
      <p className="mt-2">
        Source : {source}. Méthode : rendements mensuels réels de chaque classe ; pour le futur, 2 000 trajectoires obtenues en rejouant au hasard des périodes de 12 mois réellement observées.
        Frais, impôts et inflation non déduits. Ce n'est pas un conseil en investissement.
      </p>
    </div>
  );
}
